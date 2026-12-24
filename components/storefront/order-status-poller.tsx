"use client";

import { useEffect, useState, useRef } from "react";
import { Loader2, CheckCircle2, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { fireClientAdEvent } from "@/lib/client-ads";
import { LAST_ORDER_KEY } from "@/lib/constants";
import { useCartStore } from "@/lib/store/cart-store";

type StatusData = {
  orderStatus: string;
  orderStatusLabel: string;
  paymentStatus: string;
  paymentStatusLabel: string;
  paymentMethod: string | null;
  paymentMethodLabel: string | null;
  total?: number;
  contentIds?: string[] | null;
  contents?: { id: string; quantity?: number; price?: number }[] | null;
};

const TERMINAL_STATUSES = new Set(["APPROVED", "CANCELLED", "REFUNDED", "FAILED"]);
const POLL_INTERVAL = 3000;
const MAX_POLLS = 120; // 6 minutes max

type Props = {
  orderId: string;
  orderNumber: number;
  initial: StatusData;
};

export function OrderStatusPoller({ orderId, orderNumber, initial }: Props) {
  const [data, setData] = useState<StatusData>(initial);
  const router = useRouter();
  const clearCart = useCartStore((s) => s.clear);
  const pollCount = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (TERMINAL_STATUSES.has(initial.paymentStatus)) return;

    timerRef.current = setInterval(async () => {
      pollCount.current += 1;
      if (pollCount.current > MAX_POLLS) {
        if (timerRef.current) clearInterval(timerRef.current);
        return;
      }
      try {
        const res = await fetch(`/api/orders/status?order=${encodeURIComponent(orderId)}`);
        if (!res.ok) return;
        const json = (await res.json()) as StatusData;
        setData(json);
        if (TERMINAL_STATUSES.has(json.paymentStatus)) {
          if (timerRef.current) clearInterval(timerRef.current);
          router.refresh();
        }
      } catch {
        // retry on next interval
      }
    }, POLL_INTERVAL);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [orderId, initial.paymentStatus, router]);

  const isApproved = data.paymentStatus === "APPROVED";
  const isFailed =
    data.paymentStatus === "CANCELLED" || data.paymentStatus === "REFUNDED" || data.paymentStatus === "FAILED";
  const isPending = data.paymentStatus === "PENDING";
  const isProcessing = data.paymentStatus === "PROCESSING";

  // Esvazia o carrinho só depois do pagamento, e só o carrinho deste pedido.
  useEffect(() => {
    if (isApproved && localStorage.getItem(LAST_ORDER_KEY) === orderId) {
      localStorage.removeItem(LAST_ORDER_KEY);
      clearCart();
    }
  }, [isApproved, orderId, clearCart]);

  const purchaseFiredRef = useRef(false);
  useEffect(() => {
    if (isApproved && !purchaseFiredRef.current) {
      purchaseFiredRef.current = true;
      fireClientAdEvent("PURCHASE", {
        value: data.total,
        contentIds: data.contentIds,
        contents: data.contents,
      }, `purchase_${orderNumber}`);
    }
  }, [isApproved, data.total, data.contentIds, data.contents, orderNumber]);

  return (
    <div className="space-y-3">
      {/* Status badge */}
      {isApproved && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
          <CheckCircle2 className="size-4" />
          Pagamento confirmado!
        </div>
      )}
      {isFailed && (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-950/30 dark:text-red-400">
          <XCircle className="size-4" />
          Pagamento não confirmado.
        </div>
      )}
      {isPending && (
        <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
          <Loader2 className="size-4 animate-spin" />
          Aguardando a confirmação do pagamento...
        </div>
      )}
      {isProcessing && (
        <div className="flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-700 dark:bg-blue-950/30 dark:text-blue-400">
          <Loader2 className="size-4 animate-spin" />
          Processando pagamento...
        </div>
      )}

      {/* Status text */}
      <p className="text-sm text-muted-foreground">
        Status: <strong>{data.paymentStatusLabel}</strong>
      </p>
    </div>
  );
}
