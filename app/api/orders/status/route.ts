import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { PAYMENT_STATUS, PAYMENT_METHOD, ORDER_STATUS } from "@/lib/constants";
import type { PaymentStatus, PaymentMethod, OrderStatus } from "@/generated/prisma/enums";

export async function GET(request: NextRequest) {
  const orderId = (request.nextUrl.searchParams.get("order") ?? "").trim();
  if (!orderId || /^\d+$/.test(orderId)) {
    return Response.json({ error: "Pedido não encontrado." }, { status: 404 });
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      total: true,
      items: {
        select: { id: true, productId: true, kitId: true, quantity: true, unitPrice: true },
      },
      payments: {
        select: {
          status: true,
          method: true,
        },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  if (!order) {
    return Response.json({ error: "Pedido não encontrado." }, { status: 404 });
  }

  const payment = order.payments[0];

  return Response.json({
    orderStatus: order.status,
    orderStatusLabel: ORDER_STATUS[order.status as OrderStatus],
    paymentStatus: payment?.status ?? "PENDING",
    paymentStatusLabel: PAYMENT_STATUS[payment?.status as PaymentStatus] ?? PAYMENT_STATUS.PENDING,
    paymentMethod: payment?.method ?? null,
    paymentMethodLabel: payment?.method
      ? (PAYMENT_METHOD[payment.method as PaymentMethod] ?? payment.method)
      : null,
    total: Number(order.total),
    contentIds: order.items
      .map((i) => i.productId ?? i.kitId)
      .filter((id): id is string => !!id),
    contents: order.items.map((i) => ({
      id: i.productId ?? i.kitId ?? "",
      quantity: i.quantity,
      price: Number(i.unitPrice),
    })),
  });
}
