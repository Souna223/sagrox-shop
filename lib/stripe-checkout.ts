import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { SITE_URL } from "@/lib/constants";
import { OrderStatusConflictError, updateOrderStatus } from "@/lib/admin-orders";
import { expireStripeSession, getStripe, getStripePublishableKey, toCents } from "@/lib/stripe";
import { sendOrderStatusEmail } from "@/lib/mail";
import { recordEvent } from "@/lib/tracking";
import type { OrderStatus, PaymentMethod, PaymentStatus } from "@/generated/prisma/enums";

const STRIPE_ACTOR = { id: "stripe", name: "Stripe" };
const UNPAID_ORDER: OrderStatus[] = ["PENDING", "AWAITING_PAYMENT"];
const UNPAID_PAYMENT: PaymentStatus[] = ["PENDING", "PROCESSING"];
const SESSION_MINUTES = 60;
const PIX_OPTIONS = { pix: { expires_after_seconds: 30 * 60 } };

function publicImage(url: string | null): string[] | undefined {
  if (!url || url.length > 2000) return undefined;
  const absolute = url.startsWith("/") ? `${SITE_URL}${url}` : url;
  return absolute.startsWith("https://") ? [encodeURI(decodeURI(absolute))] : undefined;
}

export type StripeSessionResult =
  | { url: string }
  | { clientSecret: string; publishableKey: string };

/** Cria a sessão da Stripe para um pedido já salvo: Payment Element ou página hospedada. */
export async function createStripeSession(orderId: string): Promise<StripeSessionResult> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      number: true,
      email: true,
      total: true,
      shippingFee: true,
      couponCode: true,
      items: { select: { name: true, quantity: true, unitPrice: true, imageUrl: true } },
      payments: { select: { id: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const payment = order?.payments[0];
  if (!order || !payment) throw new Error("Pedido não encontrado.");

  const stripe = getStripe();
  const totalCents = toCents(order.total);
  const metadata = { orderId: order.id, orderNumber: String(order.number) };

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = order.items.map((item) => ({
    quantity: item.quantity,
    price_data: {
      currency: "brl",
      unit_amount: toCents(item.unitPrice),
      product_data: { name: item.name.slice(0, 250), images: publicImage(item.imageUrl) },
    },
  }));

  const shippingCents = toCents(order.shippingFee);
  if (shippingCents > 0) {
    lineItems.push({
      quantity: 1,
      price_data: { currency: "brl", unit_amount: shippingCents, product_data: { name: "Frete" } },
    });
  }

  // O desconto é a diferença até o total salvo, para nunca haver um centavo a mais ou a menos.
  const linesCents = lineItems.reduce((sum, l) => sum + (l.price_data?.unit_amount ?? 0) * (l.quantity ?? 1), 0);
  const discountCents = linesCents - totalCents;
  if (discountCents < 0) throw new Error("Total do pedido não confere com os itens.");

  let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
  if (discountCents > 0) {
    const coupon = await stripe.coupons.create(
      {
        amount_off: discountCents,
        currency: "brl",
        duration: "once",
        max_redemptions: 1,
        name: (order.couponCode ? `Cupom ${order.couponCode}` : "Desconto").slice(0, 40),
        metadata,
      },
      { idempotencyKey: `coupon_${order.id}` },
    );
    discounts = [{ coupon: coupon.id }];
  }

  const publishableKey = getStripePublishableKey();
  const elementsMode = publishableKey !== null;
  const keySuffix = elementsMode ? "_elements" : "";

  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    locale: "pt-BR",
    adaptive_pricing: { enabled: false },
    customer_email: order.email,
    client_reference_id: order.id,
    metadata,
    payment_intent_data: { metadata, description: `Pedido #${order.number}` },
    line_items: lineItems,
    discounts,
    expires_at: Math.floor(Date.now() / 1000) + SESSION_MINUTES * 60,
    ...(elementsMode
      ? {
          ui_mode: "elements" as const,
          return_url: `${SITE_URL}/checkout/sucesso?order=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
        }
      : {
          success_url: `${SITE_URL}/checkout/sucesso?order=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${SITE_URL}/checkout?cancelado=1`,
        }),
  };

  const session = await stripe.checkout.sessions
    .create(
      { ...params, payment_method_options: PIX_OPTIONS },
      { idempotencyKey: `session${keySuffix}_${order.id}` },
    )
    .catch((error) => {
      // Enquanto o Pix não estiver ativo na conta, a Stripe pode recusar a opção: segue só com cartão.
      if (!(error instanceof Stripe.errors.StripeInvalidRequestError) || !error.param?.startsWith("payment_method_options")) {
        throw error;
      }
      return stripe.checkout.sessions.create(params, { idempotencyKey: `session_nopix${keySuffix}_${order.id}` });
    });

  if (
    session.amount_total !== totalCents ||
    session.currency !== "brl" ||
    (elementsMode ? !session.client_secret : !session.url)
  ) {
    await expireStripeSession(session.id).catch(() => false);
    throw new Error(
      `Sessão ${session.id} não confere com o pedido #${order.number}: ${session.amount_total} x ${totalCents}.`,
    );
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: { gateway: "STRIPE", gatewayOrderId: session.id, status: "PENDING" },
  });

  if (elementsMode && publishableKey && session.client_secret) {
    return { clientSecret: session.client_secret, publishableKey };
  }
  return { url: session.url! };
}

/** Cancela um pedido que ainda não foi pago e devolve o estoque. Pode ser chamado mais de uma vez. */
export async function cancelUnpaidOrder(
  orderId: string,
  reason: string,
  paymentStatus: "CANCELLED" | "FAILED" = "CANCELLED",
  ip?: string | null,
): Promise<void> {
  try {
    await updateOrderStatus({
      orderId,
      status: "CANCELLED",
      onlyFrom: UNPAID_ORDER,
      cancelledReason: reason,
      actor: STRIPE_ACTOR,
      ip,
      skipGateway: true,
    });
  } catch (error) {
    if (error instanceof OrderStatusConflictError) return;
    throw error;
  }
  await prisma.payment.updateMany({
    where: { orderId, status: { in: UNPAID_PAYMENT } },
    data: { status: paymentStatus },
  });
}

/**
 * O cliente voltou da Stripe e vai tentar de novo: libera o estoque do pedido anterior.
 * Só cancela se a Stripe garantir que aquela sessão não pode mais ser paga.
 */
export async function releasePreviousOrder(orderId: string, ip?: string | null): Promise<void> {
  const payment = await prisma.payment.findFirst({
    where: { orderId, gateway: "STRIPE", status: "PENDING", order: { status: { in: UNPAID_ORDER } } },
    select: { gatewayOrderId: true },
  });
  if (!payment?.gatewayOrderId) return;
  if (!(await expireStripeSession(payment.gatewayOrderId))) return;
  await cancelUnpaidOrder(orderId, "Cliente voltou da página de pagamento e refez o pedido.", "CANCELLED", ip);
}

async function appendOrderNote(orderId: string, note: string): Promise<void> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { notes: true } });
  if (!order || order.notes?.includes(note)) return;
  await prisma.order.update({
    where: { id: orderId },
    data: { notes: order.notes ? `${order.notes}\n${note}` : note },
  });
}

function paymentDetails(session: Stripe.Checkout.Session): {
  paymentIntentId: string | null;
  method: PaymentMethod | null;
  cardBrand: string | null;
  cardLast4: string | null;
} {
  const intent = session.payment_intent;
  if (!intent || typeof intent === "string") {
    return { paymentIntentId: intent ?? null, method: null, cardBrand: null, cardLast4: null };
  }
  const charge = intent.latest_charge;
  const details = charge && typeof charge !== "string" ? charge.payment_method_details : null;
  const card = details?.card;
  let method: PaymentMethod | null = null;
  if (details?.type === "pix") method = "PIX";
  else if (card) method = card.funding === "debit" ? "DEBIT_CARD" : "CREDIT_CARD";
  return { paymentIntentId: intent.id, method, cardBrand: card?.brand ?? null, cardLast4: card?.last4 ?? null };
}

/**
 * Marca o pedido como pago, só depois de confirmar na Stripe que o dinheiro entrou.
 * O webhook e a página de sucesso chamam esta função, às vezes ao mesmo tempo: só quem
 * muda o pedido para PAID envia o e-mail e registra a venda.
 */
export async function fulfillStripeSession(sessionId: string): Promise<void> {
  const session = await getStripe().checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent.latest_charge"],
  });

  const free = session.payment_status === "no_payment_required" && session.status === "complete";
  if (session.payment_status !== "paid" && !free) return;

  const payment = await prisma.payment.findFirst({
    where: { gateway: "STRIPE", gatewayOrderId: session.id },
    include: {
      order: { select: { id: true, number: true, status: true, total: true, sessionId: true, userId: true } },
    },
  });
  if (!payment) {
    console.error(`[stripe] Sessão paga ${session.id} sem pedido na loja. Confira no painel da Stripe.`);
    return;
  }

  const { order } = payment;
  if (
    session.metadata?.orderId !== order.id ||
    session.currency !== "brl" ||
    session.amount_total !== toCents(order.total)
  ) {
    console.error(`[stripe] Sessão ${session.id} não confere com o pedido #${order.number}. Pedido não marcado como pago.`);
    return;
  }

  const details = paymentDetails(session);
  await prisma.payment.updateMany({
    where: { id: payment.id, status: { notIn: ["APPROVED", "REFUNDED", "CHARGEBACK"] } },
    data: {
      status: "APPROVED",
      paidAt: new Date(),
      gatewayTransactionId: details.paymentIntentId,
      method: details.method,
      cardBrand: details.cardBrand,
      cardLast4: details.cardLast4,
    },
  });

  try {
    await updateOrderStatus({ orderId: order.id, status: "PAID", onlyFrom: UNPAID_ORDER, actor: STRIPE_ACTOR });
  } catch (error) {
    if (!(error instanceof OrderStatusConflictError)) throw error;
    // Outra chamada já marcou como pago, ou o pedido foi cancelado antes do pagamento.
    if (error.currentStatus === "CANCELLED") {
      const current = await prisma.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
      if (current?.status !== "APPROVED") return;
      await appendOrderNote(
        order.id,
        `ATENÇÃO: pago na Stripe depois do cancelamento (${session.id}). Reembolse no painel da Stripe ou combine o envio com o cliente.`,
      );
      await prisma.order.update({ where: { id: order.id }, data: { paymentStatus: "APPROVED" } });
      console.error(`[stripe] Pedido #${order.number} foi pago depois de cancelado. Reembolso manual necessário.`);
    }
    return;
  }

  if (details.method) {
    await prisma.order.update({ where: { id: order.id }, data: { paymentMethod: details.method } });
  }
  await recordEvent({
    eventType: "PURCHASE",
    eventName: "checkout",
    sessionId: order.sessionId,
    userId: order.userId,
    orderId: order.id,
    value: Number(order.total),
    metadata: { paymentMethod: details.method },
  });
  await sendOrderStatusEmail(order.id, "paid");
}

/** A sessão venceu ou o pagamento falhou: cancela o pedido se ele ainda não foi pago. */
export async function handleUnpaidStripeSession(sessionId: string, failed: boolean): Promise<void> {
  const payment = await prisma.payment.findFirst({
    where: { gateway: "STRIPE", gatewayOrderId: sessionId },
    select: { orderId: true, status: true },
  });
  if (!payment || payment.status === "APPROVED") return;
  await cancelUnpaidOrder(
    payment.orderId,
    failed ? "Pagamento não aprovado na Stripe." : "Prazo de pagamento encerrado.",
    failed ? "FAILED" : "CANCELLED",
  );
}

/** Reembolso total feito na Stripe (pelo painel ou pelo admin da loja). */
export async function handleStripeRefund(charge: Stripe.Charge): Promise<void> {
  const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!charge.refunded || !intentId) return;

  const payment = await prisma.payment.findFirst({
    where: { gateway: "STRIPE", gatewayTransactionId: intentId },
    include: { order: { select: { id: true, status: true } } },
  });
  if (!payment) return;

  if (payment.order.status !== "REFUNDED") {
    const refundable: OrderStatus[] = ["PAID", "PROCESSING", "DELIVERED", "COMPLETED", "REFUND_REQUESTED"];
    try {
      await updateOrderStatus({
        orderId: payment.order.id,
        status: "REFUNDED",
        onlyFrom: refundable,
        actor: STRIPE_ACTOR,
        skipGateway: true,
      });
    } catch (error) {
      if (!(error instanceof OrderStatusConflictError)) throw error;
      // Enviado ou cancelado: o status do pedido fica como está, mas o admin vê que o dinheiro voltou.
      if (error.currentStatus !== "REFUNDED") {
        await prisma.order.update({ where: { id: payment.order.id }, data: { paymentStatus: "REFUNDED" } });
        await appendOrderNote(payment.order.id, `Pagamento reembolsado na Stripe (${intentId}).`);
      }
    }
  }
  await prisma.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED" } });
}
