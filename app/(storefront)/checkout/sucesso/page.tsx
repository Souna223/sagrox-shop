import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { CheckCircle2, Home, Package, Clock, Mail } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { fulfillStripeSession } from "@/lib/stripe-checkout";
import { formatBRL } from "@/lib/format";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "@/lib/constants";
import { Button } from "@/components/ui/button";
import { OrderStatusPoller } from "@/components/storefront/order-status-poller";
import { getDictionary } from "@/lib/i18n/server";
import { fmt } from "@/lib/i18n/dictionaries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return {
    title: t.pages.orderConfirmedTitle,
    robots: { index: false, follow: false },
  };
}

type PageProps = {
  searchParams: Promise<{ order?: string; session_id?: string }>;
};

export default async function CheckoutSuccessPage({ searchParams }: PageProps) {
  const { order, session_id: sessionId } = await searchParams;
  const t = await getDictionary();

  const orderId = typeof order === "string" ? order.trim() : "";
  const isPlainNumber = /^\d+$/.test(orderId);

  // O aviso da Stripe pode atrasar, então confirma aqui também antes de mostrar a página.
  if (orderId && !isPlainNumber && typeof sessionId === "string") {
    const pending = await prisma.payment.findFirst({
      where: { orderId, gateway: "STRIPE", gatewayOrderId: sessionId, status: { not: "APPROVED" } },
      select: { id: true },
    });
    if (pending) {
      await fulfillStripeSession(sessionId).catch((error) => {
        console.error(`[stripe] Falha ao confirmar a sessão ${sessionId}:`, error);
      });
    }
  }

  const data =
    orderId && !isPlainNumber
      ? await prisma.order.findUnique({
          where: { id: orderId },
          select: {
            id: true,
            number: true,
            customerName: true,
            email: true,
            status: true,
            paymentStatus: true,
            paymentMethod: true,
            subtotal: true,
            discount: true,
            shippingFee: true,
            total: true,
            installments: true,
            shippingService: true,
            shippingEstimateDays: true,
            shippingAddress: true,
            items: { select: { productId: true, kitId: true, name: true, sku: true, imageUrl: true, quantity: true, unitPrice: true, totalPrice: true } },
            payments: { select: { status: true, method: true }, orderBy: { createdAt: "desc" }, take: 1 },
            createdAt: true,
          },
        })
      : null;

  if (!data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <div className="rounded-2xl border bg-card p-8 text-center shadow-sm">
          <div className="flex flex-col items-center text-center">
            <div className="flex size-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Package className="size-9" />
            </div>
            <h1 className="mt-4 text-2xl font-bold sm:text-3xl">Pedido não encontrado</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Não encontramos este pedido. Verifique o link ou fale conosco se precisar de ajuda.
            </p>
            <div className="mt-6 flex flex-col items-center gap-3">
              <Button size="lg" render={<Link href="/" />}>
                <Home className="size-4" /> Voltar à loja
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const address = (data.shippingAddress ?? {}) as {
    street?: string;
    number?: string;
    complement?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    zip?: string;
  };

  const payment = data.payments[0];
  const isPaid = payment?.status === "APPROVED";
  const isWaiting = payment?.status === "PENDING" || payment?.status === "PROCESSING";
  const paymentStatusLabel = payment ? PAYMENT_STATUS[payment.status as keyof typeof PAYMENT_STATUS] : PAYMENT_STATUS.PENDING;

  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <div className="flex flex-col items-center text-center">
        <div
          className={`flex size-16 items-center justify-center rounded-full ${
            isPaid
              ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950/40"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {isPaid ? <CheckCircle2 className="size-9" /> : <Clock className="size-9" />}
        </div>
        <h1 className="mt-4 text-2xl font-bold sm:text-3xl">
          {isPaid ? t.success.paymentConfirmed : isWaiting ? t.success.waitingPayment : t.success.notPaid}
        </h1>
        {isPaid ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {fmt(t.success.thanks, { name: data.customerName, number: data.number })}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {fmt(t.success.confirmationSent, { email: data.email })}
            </p>
          </>
        ) : isWaiting ? (
          <p className="mt-2 text-sm text-muted-foreground">{t.success.waitingPaymentHint}</p>
        ) : null}
      </div>

      <div className="mt-8 rounded-xl border">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div>
            <p className="text-xs text-muted-foreground">{t.success.orderLabel}</p>
            <p className="font-bold">#{data.number}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t.success.paymentStatus}</p>
            <p className="font-bold">
              {paymentStatusLabel}
              {payment?.method ? ` • ${PAYMENT_METHOD[payment.method as keyof typeof PAYMENT_METHOD]}` : ""}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t.success.date}</p>
            <p className="font-bold">
              {new Date(data.createdAt).toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
        </div>

        <div className="border-b p-4">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Package className="size-4" /> {t.success.products}
          </h2>
          <ul className="space-y-3">
            {data.items.map((item) => (
              <li key={item.sku} className="flex items-center gap-3">
                <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                  {item.imageUrl ? (
                    <Image src={item.imageUrl} alt={item.name} fill className="object-cover" sizes="56px" unoptimized />
                  ) : null}
                </div>
                <div className="flex-1">
                  <p className="text-sm font-medium">{item.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.quantity}x {formatBRL(item.unitPrice)}
                  </p>
                </div>
                <p className="text-sm font-semibold">{formatBRL(item.totalPrice)}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="grid gap-6 border-b p-4 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Package className="size-4" /> {t.success.delivery}
            </h2>
            <p className="text-sm text-muted-foreground">
              {data.shippingService}
              {data.shippingEstimateDays
                ? ` — ${fmt(t.success.estimatedDays, { n: data.shippingEstimateDays ?? 0 })}`
                : ""}
            </p>
            <p className="mt-2 text-sm">
              {address.street}, {address.number}
              {address.complement ? ` — ${address.complement}` : ""}
              <br />
              {address.neighborhood} — {address.city}/{address.state}
              <br />
              {fmt(t.account.cepLabel, { zip: address.zip ?? "" })}
            </p>
          </div>
          <div>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Clock className="size-4" /> {t.success.payment}
            </h2>
            <OrderStatusPoller
              key={payment?.status}
              orderId={data.id}
              orderNumber={data.number}
              initial={{
                orderStatus: data.status,
                orderStatusLabel: "",
                paymentStatus: payment?.status ?? "PENDING",
                paymentStatusLabel: paymentStatusLabel,
                paymentMethod: payment?.method ?? null,
                paymentMethodLabel: payment?.method
                  ? (PAYMENT_METHOD[payment.method as keyof typeof PAYMENT_METHOD] ?? payment.method)
                  : null,
                total: Number(data.total),
                contentIds: data.items.map((i) => i.productId ?? i.kitId).filter((id): id is string => !!id),
                contents: data.items.map((i) => ({
                  id: i.productId ?? i.kitId ?? "",
                  quantity: i.quantity,
                  price: Number(i.unitPrice),
                })),
              }}
            />
          </div>
        </div>

        <dl className="space-y-2 p-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t.success.subtotal}</dt>
            <dd>{formatBRL(data.subtotal)}</dd>
          </div>
          {Number(data.discount) > 0 ? (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t.success.discount}</dt>
              <dd className="text-emerald-600">-{formatBRL(data.discount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t.success.shipping}</dt>
            <dd>{Number(data.shippingFee) === 0 ? t.success.free : formatBRL(data.shippingFee)}</dd>
          </div>
          <div className="flex justify-between border-t pt-2 text-base">
            <dt className="font-bold">{t.success.total}</dt>
            <dd className="text-xl font-bold">{formatBRL(data.total)}</dd>
          </div>
        </dl>
      </div>

      <div className="mt-8 flex flex-col items-center gap-3">
        <Button size="lg" render={<Link href="/" />}>
          <Home className="size-4" /> {t.success.backToStore}
        </Button>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Mail className="size-3.5" /> {t.success.questionsContact}
        </p>
      </div>
    </div>
  );
}
