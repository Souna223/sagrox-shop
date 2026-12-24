import Stripe from "stripe";

let client: Stripe | null = null;

export function stripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY?.trim();
}

/**
 * Chave publicável lida em runtime no servidor (nunca NEXT_PUBLIC_), usada pelo
 * Payment Element. Só é aceita se casar com o modo da chave secreta.
 */
export function getStripePublishableKey(): string | null {
  const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY?.trim();
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const secretMode = /^(?:sk|rk)_(test|live)_/.exec(secretKey ?? "")?.[1];
  const publishableMode = /^pk_(test|live)_/.exec(publishableKey ?? "")?.[1];

  if (!publishableKey || !publishableMode || !secretMode || publishableMode !== secretMode) {
    console.warn(
      "[stripe] STRIPE_PUBLISHABLE_KEY ausente ou com modo diferente de STRIPE_SECRET_KEY; usando a página hospedada da Stripe.",
    );
    return null;
  }
  return publishableKey;
}

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("STRIPE_SECRET_KEY não configurada.");
  client ??= new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000 });
  return client;
}

/** Valor em centavos, como a Stripe exige para BRL. */
export function toCents(value: unknown): number {
  return Math.round(Number(value) * 100);
}

/**
 * Impede que o cliente ainda pague uma sessão aberta.
 * Retorna false quando a sessão já foi concluída (há ou pode haver pagamento).
 */
export async function expireStripeSession(sessionId: string): Promise<boolean> {
  const stripe = getStripe();
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return true;
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeInvalidRequestError)) throw error;
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    return session.status === "expired";
  }
}

type RefundablePayment = {
  gateway: string;
  gatewayTransactionId: string | null;
  amount: unknown;
};

/** Devolve o dinheiro no gateway. Lança erro (com texto para o admin) se não conseguir. */
export async function refundAtGateway(orderId: string, payment: RefundablePayment): Promise<string | null> {
  if (payment.gateway !== "STRIPE") {
    throw new Error("Este pedido foi pago pela Appmax. Faça o reembolso no painel da Appmax.");
  }
  if (toCents(payment.amount) === 0) return null;
  if (!payment.gatewayTransactionId) {
    throw new Error("Pagamento da Stripe não encontrado. Faça o reembolso no painel da Stripe.");
  }

  try {
    const refund = await getStripe().refunds.create(
      { payment_intent: payment.gatewayTransactionId, metadata: { orderId } },
      { idempotencyKey: `refund_${orderId}` },
    );
    if (refund.status === "failed" || refund.status === "canceled") {
      throw new Error(`Reembolso com status ${refund.status}.`);
    }
    return refund.id;
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError && error.code === "charge_already_refunded") return null;
    console.error(`[stripe] Falha ao reembolsar o pedido ${orderId}:`, error);
    throw new Error("A Stripe não aceitou o reembolso. Confira o pagamento no painel da Stripe.");
  }
}
