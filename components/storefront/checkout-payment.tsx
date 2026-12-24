"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadStripe, type Appearance, type Stripe, type StripePaymentElementOptions } from "@stripe/stripe-js";
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements,
  type StripeCheckoutElementsValue,
} from "@stripe/react-stripe-js/checkout";
import { useTheme } from "next-themes";
import { Lock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/provider";
import { fmt } from "@/lib/i18n/dictionaries";

// Cache fora do render para não recarregar o Stripe.js a cada renderização.
const stripePromises = new Map<string, Promise<Stripe | null>>();

function getStripePromise(publishableKey: string): Promise<Stripe | null> {
  let promise = stripePromises.get(publishableKey);
  if (!promise) {
    promise = loadStripe(publishableKey);
    // Sem este handler a rejeição fica sem tratamento; o mapa é limpo para nova tentativa.
    promise.catch(() => {
      if (stripePromises.get(publishableKey) === promise) {
        stripePromises.delete(publishableKey);
      }
    });
    stripePromises.set(publishableKey, promise);
  }
  return promise;
}

export function preloadStripe(publishableKey: string): void {
  getStripePromise(publishableKey);
}

const PAYMENT_ELEMENT_OPTIONS = {
  paymentMethodOrder: ["pix", "card"],
  layout: "accordion",
} satisfies StripePaymentElementOptions;

const FONTS = [{ cssSrc: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" }];

const SHARED_VARIABLES = {
  fontFamily: '"Inter", system-ui, sans-serif',
  fontSizeBase: "16px",
  borderRadius: "12px",
  buttonBorderRadius: "12px",
  colorDanger: "#e7000b",
};

const SHARED_INPUT_RULES = {
  padding: "12px 14px",
  lineHeight: "20px",
  fontSize: "16px",
};

const LIGHT_APPEARANCE: Appearance = {
  theme: "flat",
  variables: {
    ...SHARED_VARIABLES,
    colorPrimary: "#af1865",
    colorBackground: "#ffffff",
    colorText: "#341723",
    colorTextSecondary: "#856873",
    colorTextPlaceholder: "#856873",
    inputColorBorder: "#ead9de",
    accessibleColorOnColorPrimary: "#ffffff",
    accessibleColorOnColorBackground: "#341723",
  },
  rules: {
    ".Input": {
      ...SHARED_INPUT_RULES,
      border: "1px solid #ead9de",
      backgroundColor: "#ffffff",
      color: "#341723",
    },
    ".Input:focus": { borderColor: "#af1865" },
    ".AccordionItem": { borderColor: "#ead9de" },
    ".AccordionItem:hover": { backgroundColor: "#feedf2" },
    ".Tab": { borderColor: "#ead9de" },
    ".Tab:hover": { backgroundColor: "#feedf2" },
    ".Tab--selected": { backgroundColor: "#feedf2", color: "#af1865" },
    ".Block": { backgroundColor: "#feedf2", borderColor: "#ead9de" },
  },
};

const DARK_APPEARANCE: Appearance = {
  theme: "night",
  variables: {
    ...SHARED_VARIABLES,
    colorPrimary: "#dc87a5",
    colorBackground: "#2b1920",
    colorText: "#f8eff2",
    colorTextSecondary: "#b0a0a5",
    colorTextPlaceholder: "#b0a0a5",
    inputColorBorder: "rgba(248, 239, 242, 0.18)",
    accessibleColorOnColorPrimary: "#240e17",
    accessibleColorOnColorBackground: "#f8eff2",
    accessibleColorOnColorDanger: "#f8eff2",
  },
  rules: {
    ".Input": {
      ...SHARED_INPUT_RULES,
      border: "1px solid rgba(248, 239, 242, 0.18)",
      backgroundColor: "#2b1920",
      color: "#f8eff2",
    },
    ".Input:focus": { borderColor: "#dc87a5" },
    ".AccordionItem": { borderColor: "rgba(248, 239, 242, 0.18)" },
    ".AccordionItem:hover": { backgroundColor: "rgba(220, 135, 165, 0.14)" },
    ".Tab": { borderColor: "rgba(248, 239, 242, 0.18)" },
    ".Tab:hover": { backgroundColor: "rgba(220, 135, 165, 0.14)" },
    ".Tab--selected": { backgroundColor: "rgba(220, 135, 165, 0.14)", color: "#dc87a5" },
    ".Block": { backgroundColor: "rgba(220, 135, 165, 0.14)", borderColor: "rgba(248, 239, 242, 0.18)" },
  },
};

type CheckoutPaymentProps = {
  clientSecret: string;
  publishableKey: string;
  onConfirmingChange?: (confirming: boolean) => void;
};

export function CheckoutPayment({ clientSecret, publishableKey, onConfirmingChange }: CheckoutPaymentProps) {
  const { resolvedTheme } = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [stripe, setStripe] = useState(() => getStripePromise(publishableKey));

  const appearance = resolvedTheme === "dark" ? DARK_APPEARANCE : LIGHT_APPEARANCE;
  const options = useMemo(
    () => ({
      clientSecret,
      elementsOptions: { appearance, fonts: FONTS, loader: "never" as const },
    }),
    [clientSecret, appearance],
  );

  const retry = () => {
    stripePromises.delete(publishableKey);
    setStripe(getStripePromise(publishableKey));
    setAttempt((n) => n + 1);
  };

  return (
    <CheckoutElementsProvider key={attempt} stripe={stripe} options={options}>
      <CheckoutElementsContent onRetry={retry} onConfirmingChange={onConfirmingChange} />
    </CheckoutElementsProvider>
  );
}

function CheckoutElementsContent({
  onRetry,
  onConfirmingChange,
}: {
  onRetry: () => void;
  onConfirmingChange?: (confirming: boolean) => void;
}) {
  const { t } = useI18n();
  const checkout = useCheckoutElements();
  const [ready, setReady] = useState(false);
  const [elementLoadError, setElementLoadError] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  const onLoadError = useCallback(() => setElementLoadError(true), []);

  // Se o Payment Element não avisar que terminou, libera o pagamento após 10s.
  useEffect(() => {
    if (checkout.type !== "success" || ready || elementLoadError) return;
    const timer = setTimeout(() => setReady(true), 10_000);
    return () => clearTimeout(timer);
  }, [checkout.type, ready, elementLoadError]);

  if (checkout.type === "error" || elementLoadError) {
    return (
      <div className="space-y-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 text-sm" role="alert">
        <p className="text-destructive">{t.checkout.paymentLoadError}</p>
        <Button type="button" variant="outline" className="h-11" onClick={onRetry}>
          <RotateCcw className="mr-2 size-4" /> {t.checkout.retry}
        </Button>
      </div>
    );
  }

  return (
    <div className="grid">
      {ready ? null : (
        <div
          className="[grid-area:1/1] self-start space-y-4 rounded-2xl border border-border bg-muted/30 p-5"
          role="status"
          aria-busy="true"
        >
          <span className="sr-only">{t.checkout.loadingPayment}</span>
          <div className="h-14 animate-pulse rounded-xl bg-muted" />
          <div className="h-14 animate-pulse rounded-xl bg-muted" />
          <div className="h-14 animate-pulse rounded-xl bg-muted" />
          <div className="h-12 animate-pulse rounded-xl bg-muted" />
        </div>
      )}
      <div
        inert={!ready}
        className={`[grid-area:1/1] min-w-0 transition-opacity duration-200 motion-reduce:transition-none ${
          ready ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {checkout.type === "success" ? (
          <PaymentForm
            checkout={checkout.checkout}
            ready={ready}
            onReady={onReady}
            onLoadError={onLoadError}
            onConfirmingChange={onConfirmingChange}
          />
        ) : null}
      </div>
    </div>
  );
}

function PaymentForm({
  checkout,
  ready,
  onReady,
  onLoadError,
  onConfirmingChange,
}: {
  checkout: StripeCheckoutElementsValue;
  ready: boolean;
  onReady: () => void;
  onLoadError: () => void;
  onConfirmingChange?: (confirming: boolean) => void;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    onConfirmingChange?.(confirming);
    return () => onConfirmingChange?.(false);
  }, [confirming, onConfirmingChange]);

  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setConfirming(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const pay = async () => {
    if (confirming || !ready) return;
    setConfirming(true);
    setError(null);
    try {
      const result = await checkout.confirm();
      if (result.type === "error") {
        setError(result.error.message || t.checkout.paymentError);
        setConfirming(false);
      }
      // Em caso de sucesso a Stripe redireciona para o return_url da sessão.
    } catch {
      setError(t.checkout.paymentError);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-5">
      <PaymentElement options={PAYMENT_ELEMENT_OPTIONS} onReady={onReady} onLoadError={onLoadError} />

      {error ? (
        <p className="rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <Button
        type="button"
        size="lg"
        className="h-12 w-full"
        onClick={pay}
        disabled={confirming || !ready}
      >
        {confirming ? (
          <span className="flex items-center justify-center gap-2">
            <Lock className="size-4" /> {t.checkout.confirmingPayment}
          </span>
        ) : (
          fmt(t.checkout.payTotal, { total: checkout.total.total.amount })
        )}
      </Button>
    </div>
  );
}
