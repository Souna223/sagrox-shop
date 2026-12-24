"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { preconnect } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Loader2,
  Lock,
  MapPin,
  ShoppingBag,
  Ticket,
  X,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LAST_ORDER_KEY } from "@/lib/constants";
import { useCartStore, getCartItemSubtotal, getCartItemUnitPrice } from "@/lib/store/cart-store";
import { formatBRL, formatCPF } from "@/lib/format";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n/provider";
import { fmt } from "@/lib/i18n/dictionaries";
import { trackClient, getAttribution } from "@/lib/client-tracking";
import { isValidCPF } from "@/lib/br";
import { CheckoutPayment, preloadStripe } from "@/components/storefront/checkout-payment";

type CheckoutUser = {
  id: string;
  name?: string | null;
  email?: string | null;
};

type ShippingOption = {
  code: string;
  service: string;
  price: number;
  deliveryDays: number;
};

type AppliedCoupon = {
  code: string;
  discount: number;
  freeShipping: boolean;
};

type CartItem = ReturnType<typeof useCartStore.getState>["items"][number];

type CheckoutFormProps = {
  user: CheckoutUser | null;
  cancelled?: boolean;
  stripePublishableKey: string | null;
};

type Step = "identification" | "delivery" | "payment";

type PaymentSession = {
  orderId: string;
  clientSecret: string;
  publishableKey: string;
  payloadKey: string;
  createdAt: number;
};

const SESSION_REUSE_MS = 50 * 60 * 1000;
const CART_STORAGE_KEY = "wbsite-cart";

function cartSignature(items: CartItem[]): string {
  return JSON.stringify(
    items.map((i) => ({
      kind: i.kind ?? "product",
      productId: i.productId,
      variationId: i.variationId ?? null,
      quantity: i.quantity,
    })),
  );
}

export function CheckoutForm({ user, cancelled = false, stripePublishableKey }: CheckoutFormProps) {
  const { t } = useI18n();
  const items = useCartStore((s) => s.items);

  const [step, setStep] = useState<Step>("identification");
  const itemsRef = useRef(items);
  const currentCartSignature = cartSignature(items);
  const cartSignatureRef = useRef(currentCartSignature);
  const [paymentSession, setPaymentSession] = useState<PaymentSession | null>(null);
  const sessionRef = useRef<PaymentSession | null>(null);
  const creatingRef = useRef(false);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);

  useEffect(() => {
    if (itemsRef.current.length > 0) {
      trackClient("BEGIN_CHECKOUT", {
        value: itemsRef.current.reduce((s, i) => s + getCartItemSubtotal(i), 0),
        contentIds: itemsRef.current.map((i) => i.productId),
        contents: itemsRef.current.map((i) => ({ id: i.productId, quantity: i.quantity })),
      });
    }
  }, []);

  // Se o carrinho mudar (inclusive em outra aba) enquanto o pagamento está aberto,
  // o total da sessão Stripe deixa de corresponder e é preciso refazer o pedido.
  useEffect(() => {
    if (step !== "payment") {
      cartSignatureRef.current = currentCartSignature;
      return;
    }
    if (currentCartSignature !== cartSignatureRef.current) {
      cartSignatureRef.current = currentCartSignature;
      sessionRef.current = null;
      setPaymentSession(null);
      setStep("delivery");
    }
  }, [step, currentCartSignature]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== CART_STORAGE_KEY || step !== "payment") return;
      void Promise.resolve(useCartStore.persist.rehydrate()).catch(() => {});
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [step]);

  const previousStepRef = useRef(step);
  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [step]);

  // Aquece a conexão e o Stripe.js antes de abrir o passo de pagamento.
  useEffect(() => {
    if (!stripePublishableKey) return;
    preconnect("https://js.stripe.com");
    preconnect("https://api.stripe.com");
    preloadStripe(stripePublishableKey);
  }, [stripePublishableKey]);

  const [email, setEmail] = useState(user?.email ?? "");
  const [name, setName] = useState(user?.name ?? "");
  const [cpf, setCpf] = useState("");
  const [cpfTouched, setCpfTouched] = useState(false);
  const [phone, setPhone] = useState("");

  const [zip, setZip] = useState("");
  const [street, setStreet] = useState("");
  const [number, setNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [lookingUpCep, setLookingUpCep] = useState(false);
  const [shippingOptions, setShippingOptions] = useState<ShippingOption[]>([]);
  const [loadingShipping, setLoadingShipping] = useState(false);
  const [shippingCode, setShippingCode] = useState<string | null>(null);

  const [couponCode, setCouponCode] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCoupon | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(cancelled);

  const subtotal = items.reduce((sum, i) => sum + getCartItemSubtotal(i), 0);
  const selectedShipping = shippingOptions.find((o) => o.code === shippingCode) ?? null;
  const shippingFee =
    shippingCode && shippingOptions.length > 0
      ? appliedCoupon?.freeShipping || selectedShipping?.price === 0
        ? 0
        : selectedShipping?.price ?? 0
      : 0;
  const discount = appliedCoupon?.discount ?? 0;
  const total = Math.max(0, subtotal - discount + shippingFee);

  const cpfDigits = cpf.replace(/\D/g, "");
  const cpfValid = isValidCPF(cpfDigits);
  const canIdentification =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && name.trim().length >= 3 && cpfValid;
  const canDelivery = !!shippingCode && zip.length === 8 && street && number && neighborhood && city && state;

  const totalRef = useRef(total);
  useEffect(() => {
    totalRef.current = total;
  }, [total]);

  useEffect(() => {
    if (step === "payment") {
      trackClient("ADD_PAYMENT_INFO", {
        value: totalRef.current,
        contentIds: items.map((i) => i.productId),
        contents: items.map((i) => ({ id: i.productId, quantity: i.quantity })),
      });
    }
  }, [step, items]);

  // Ao voltar da Stripe pelo botão do navegador, a página pode reaparecer congelada no "Processando".
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      creatingRef.current = false;
      setSubmitting(false);
      setConfirmingPayment(false);
      setNotice(true);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const lookupCep = async () => {
    const digits = zip.replace(/\D/g, "");
    if (digits.length !== 8) {
      toast.error(t.checkout.invalidCep);
      return;
    }
    setLookingUpCep(true);
    try {
      const res = await fetch(`/api/cep?cep=${digits}`);
      const json = await res.json();
      if (!json.ok) {
        toast.error(json.error ?? t.checkout.cepNotFound);
        return;
      }
      const a = json.data;
      setStreet(a.street ?? "");
      setNeighborhood(a.neighborhood ?? "");
      setCity(a.city ?? "");
      setState(a.state ?? "");
      setComplement(a.complement ?? "");
      await loadShipping(a.zip);
    } catch {
      toast.error(t.checkout.errorLookingCep);
    } finally {
      setLookingUpCep(false);
    }
  };

  const loadShipping = async (cepDigits: string) => {
    setLoadingShipping(true);
    setShippingOptions([]);
    setShippingCode(null);
    try {
      const res = await fetch("/api/shipping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cep: cepDigits,
          items: items.map((i) => ({
            kind: i.kind ?? "product",
            productId: i.productId,
            variationId: i.variationId ?? null,
            quantity: i.quantity,
          })),
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        toast.error(json.error ?? t.checkout.shippingError);
        return;
      }
      setShippingOptions(json.data);
      setShippingCode(json.data[0]?.code ?? null);
    } catch {
      toast.error(t.checkout.errorCalculatingShipping);
    } finally {
      setLoadingShipping(false);
    }
  };

  const applyCoupon = async () => {
    if (!couponCode.trim()) return;
    setValidatingCoupon(true);
    try {
      const res = await fetch("/api/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: couponCode.trim(), subtotal }),
      });
      const json = await res.json();
      if (!json.ok) {
        toast.error(json.error ?? t.checkout.couponInvalid);
        return;
      }
      setAppliedCoupon(json.data);
      toast.success(fmt(t.checkout.couponApplied, { code: json.data.code }));
    } catch {
      toast.error(t.checkout.errorValidatingCoupon);
    } finally {
      setValidatingCoupon(false);
    }
  };

  const placeOrder = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setSubmitting(true);
    setError(null);
    let redirecting = false;
    try {
      const qs = new URLSearchParams(window.location.search);
      const { utm } = getAttribution(qs);
      const payload = {
        email: email.trim().toLowerCase(),
        customerName: name.trim(),
        cpf: cpf.replace(/\D/g, "") || undefined,
        phone: phone.replace(/\D/g, "") || undefined,
        items: items.map((i) => ({
          kind: i.kind ?? "product",
          productId: i.productId,
          variationId: i.variationId ?? null,
          quantity: i.quantity,
        })),
        shippingAddress: {
          zip: zip.replace(/\D/g, ""),
          street: street.trim(),
          number: number.trim(),
          complement: complement.trim() || undefined,
          neighborhood: neighborhood.trim(),
          city: city.trim(),
          state: state.trim().toUpperCase(),
        },
        shippingService: shippingCode ?? undefined,
        couponCode: appliedCoupon?.code,
        previousOrderId: sessionRef.current?.orderId ?? localStorage.getItem(LAST_ORDER_KEY) ?? undefined,
        sessionId: localStorage.getItem("wbsite.session-id") ?? undefined,
        utmSource: utm.utm_source ?? undefined,
        utmMedium: utm.utm_medium ?? undefined,
        utmCampaign: utm.utm_campaign ?? undefined,
        utmTerm: utm.utm_term ?? undefined,
        utmContent: utm.utm_content ?? undefined,
      };

      // O previousOrderId não faz parte da comparação: voltar ao pagamento sem mudar dados reusa a sessão.
      const payloadKey = JSON.stringify({ ...payload, previousOrderId: undefined });
      const active = sessionRef.current;
      if (active && active.payloadKey === payloadKey && Date.now() - active.createdAt < SESSION_REUSE_MS) {
        setStep("payment");
        return;
      }

      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error ?? t.checkout.orderError);
        return;
      }

      // O carrinho só é esvaziado depois do pagamento, porque o cliente pode voltar da Stripe.
      localStorage.setItem(LAST_ORDER_KEY, json.data.orderId);

      // Sem chave publicável, a API devolve a URL da página hospedada da Stripe.
      if (json.data.url) {
        redirecting = true;
        window.location.assign(json.data.url);
        return;
      }
      if (typeof json.data.clientSecret !== "string" || typeof json.data.publishableKey !== "string") {
        setError(t.checkout.orderError);
        return;
      }

      const nextSession: PaymentSession = {
        orderId: json.data.orderId,
        clientSecret: json.data.clientSecret,
        publishableKey: json.data.publishableKey,
        payloadKey,
        createdAt: Date.now(),
      };
      sessionRef.current = nextSession;
      setPaymentSession(nextSession);
      setStep("payment");
    } catch {
      setError(t.checkout.connectionError);
    } finally {
      // Durante o redirecionamento mantém o botão ocupado para não criar outro pedido.
      if (!redirecting) {
        creatingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 py-24 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-muted">
          <ShoppingBag className="size-10 text-muted-foreground" />
        </div>
        <h1 className="text-2xl font-bold">{t.checkout.emptyCart}</h1>
        <Button render={<Link href="/produtos" />}>{t.checkout.goToStore}</Button>
      </div>
    );
  }

  const steps: { id: Step; label: string }[] = [
    { id: "identification", label: t.checkout.identification },
    { id: "delivery", label: t.checkout.delivery },
    { id: "payment", label: t.checkout.payment },
  ];

  const stepIndex = steps.findIndex((s) => s.id === step);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold sm:text-3xl">{t.checkout.checkout}</h1>

      <ol className="mb-6 flex items-center gap-1 sm:gap-3">
        {steps.map((s, i) => (
          <li key={s.id} className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <span
              aria-current={i === stepIndex ? "step" : undefined}
              title={s.label}
              className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                i <= stepIndex ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              {i < stepIndex ? <Check className="size-4" /> : i + 1}
            </span>
            <span
              className={`whitespace-nowrap text-xs sm:text-sm ${
                i <= stepIndex ? "font-semibold" : "text-muted-foreground"
              }`}
            >
              {s.label}
            </span>
            {i < steps.length - 1 ? <div className="mx-0.5 h-px w-3 bg-border sm:mx-1 sm:w-10" /> : null}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px] lg:gap-8">
        <div className="order-2 min-w-0 lg:order-1">
          {error ? (
            <div className="mb-4 flex items-start justify-between rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label={t.checkout.close}>
                <X className="size-4" />
              </button>
            </div>
          ) : null}

          {notice ? (
            <div className="mb-4 flex items-start justify-between rounded-2xl border border-primary/30 bg-primary/5 p-4 text-sm text-foreground">
              <span>{t.checkout.paymentCancelled}</span>
              <button type="button" onClick={() => setNotice(false)} aria-label={t.checkout.close}>
                <X className="size-4" />
              </button>
            </div>
          ) : null}

          {step === "identification" ? (
            <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-bold">{t.checkout.identification}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="checkout-email" className="mb-1.5 block text-sm font-medium">
                    {t.checkout.email}
                  </label>
                  <Input
                    id="checkout-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.checkout.yourEmail}
                    className="h-11"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="checkout-name" className="mb-1.5 block text-sm font-medium">
                    {t.checkout.fullName}
                  </label>
                  <Input
                    id="checkout-name"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t.checkout.yourName}
                    className="h-11"
                  />
                </div>
                <div>
                  <label htmlFor="checkout-cpf" className="mb-1.5 block text-sm font-medium">
                    {t.checkout.cpf}
                  </label>
                  <Input
                    id="checkout-cpf"
                    autoComplete="off"
                    value={cpf}
                    onChange={(e) => setCpf(formatCPF(e.target.value.replace(/\D/g, "").slice(0, 11)))}
                    onBlur={() => setCpfTouched(true)}
                    placeholder="000.000.000-00"
                    inputMode="numeric"
                    aria-invalid={cpfTouched && !cpfValid}
                    className="h-11"
                  />
                  {cpfTouched && !cpfValid ? (
                    <p className="mt-1 text-xs text-destructive">{t.checkout.invalidCpf}</p>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="checkout-phone" className="mb-1.5 block text-sm font-medium">
                    {t.checkout.phone}
                  </label>
                  <Input
                    id="checkout-phone"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    inputMode="tel"
                    className="h-11"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  className="h-12 w-full sm:w-auto"
                  onClick={() => setStep("delivery")}
                  disabled={!canIdentification || validatingCoupon || lookingUpCep || loadingShipping}
                >
                  {t.checkout.continue} <ArrowRight className="ml-2 size-4" />
                </Button>
              </div>
            </section>
          ) : null}

          {step === "delivery" ? (
            <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
              <fieldset disabled={submitting} className="m-0 min-w-0 space-y-5 border-0 p-0">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold">{t.checkout.deliveryAddress}</h2>
                  <Button variant="ghost" size="sm" onClick={() => setStep("identification")}>
                    <ArrowLeft className="mr-1 size-4" /> {t.checkout.back}
                  </Button>
                </div>

                <div>
                  <label htmlFor="checkout-zip" className="mb-1.5 block text-sm font-medium">
                    {t.checkout.zip}
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="checkout-zip"
                      autoComplete="postal-code"
                      value={zip}
                      onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 8))}
                      placeholder="00000000"
                      inputMode="numeric"
                      className="h-11"
                    />
                    <Button
                      variant="secondary"
                      className="h-11"
                      onClick={lookupCep}
                      disabled={lookingUpCep || zip.replace(/\D/g, "").length !== 8}
                    >
                      {lookingUpCep ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
                      {t.checkout.search}
                    </Button>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="checkout-street" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.street}
                    </label>
                    <Input
                      id="checkout-street"
                      autoComplete="address-line1"
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      className="h-11"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-number" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.number}
                    </label>
                    <Input
                      id="checkout-number"
                      autoComplete="off"
                      value={number}
                      onChange={(e) => setNumber(e.target.value)}
                      className="h-11"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-complement" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.complement}
                    </label>
                    <Input
                      id="checkout-complement"
                      autoComplete="address-line2"
                      value={complement}
                      onChange={(e) => setComplement(e.target.value)}
                      className="h-11"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-neighborhood" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.neighborhood}
                    </label>
                    <Input
                      id="checkout-neighborhood"
                      autoComplete="address-level3"
                      value={neighborhood}
                      onChange={(e) => setNeighborhood(e.target.value)}
                      className="h-11"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-city" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.city}
                    </label>
                    <Input
                      id="checkout-city"
                      autoComplete="address-level2"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="h-11"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="checkout-state" className="mb-1.5 block text-sm font-medium">
                      {t.checkout.state}
                    </label>
                    <Input
                      id="checkout-state"
                      autoComplete="address-level1"
                      value={state}
                      onChange={(e) => setState(e.target.value.toUpperCase().slice(0, 2))}
                      placeholder={t.checkout.ufPlaceholder}
                      className="h-11"
                    />
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <Truck className="size-4 text-primary" /> {t.checkout.deliveryOptions}
                  </h3>
                  {loadingShipping ? (
                    <div className="flex items-center gap-2 rounded-xl border border-border p-4 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" /> {t.checkout.calculatingShipping}
                    </div>
                  ) : shippingOptions.length === 0 ? (
                    <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">
                      {t.checkout.searchCepForOptions}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {shippingOptions.map((o) => (
                        <label
                          key={o.code}
                          className={`flex cursor-pointer items-center justify-between rounded-xl border p-4 transition-colors ${
                            shippingCode === o.code ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <span
                              className={`flex size-4 items-center justify-center rounded-full border ${
                                shippingCode === o.code ? "border-primary" : "border-input"
                              }`}
                            >
                              {shippingCode === o.code ? <span className="size-2 rounded-full bg-primary" /> : null}
                            </span>
                            <span>
                              <span className="block text-sm font-medium">{o.service}</span>
                              <span className="block text-xs text-muted-foreground">
                                {fmt(t.checkout.estimatedDays, { n: o.deliveryDays })}
                              </span>
                            </span>
                          </span>
                          <input
                            type="radio"
                            name="shipping"
                            className="sr-only"
                            checked={shippingCode === o.code}
                            onChange={() => setShippingCode(o.code)}
                          />
                          <span className="text-sm font-bold">
                            {o.price === 0 ? t.checkout.free : formatBRL(o.price)}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <Button
                    className="h-12 w-full sm:w-auto"
                    onClick={placeOrder}
                    disabled={!canDelivery || submitting || validatingCoupon || lookingUpCep || loadingShipping}
                  >
                    {submitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                    {submitting ? t.checkout.processingOrder : t.checkout.continue}
                    {submitting ? null : <ArrowRight className="ml-2 size-4" />}
                  </Button>
                </div>
              </fieldset>
            </section>
          ) : null}

          {step === "payment" ? (
            <section className="space-y-5 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">{t.checkout.paymentMethod}</h2>
                <Button variant="ghost" size="sm" onClick={() => setStep("delivery")} disabled={confirmingPayment}>
                  <ArrowLeft className="mr-1 size-4" /> {t.checkout.back}
                </Button>
              </div>

              <div className="flex items-center gap-3 rounded-xl bg-muted/50 p-4 text-sm">
                <Lock className="size-5 shrink-0 text-primary" />
                <p className="text-muted-foreground">{t.checkout.secureStripePayment}</p>
              </div>

              {paymentSession ? (
                <CheckoutPayment
                  clientSecret={paymentSession.clientSecret}
                  publishableKey={paymentSession.publishableKey}
                  onConfirmingChange={setConfirmingPayment}
                />
              ) : null}

              <p className="text-center text-xs text-muted-foreground">{t.checkout.agreeTerms}</p>
            </section>
          ) : null}
        </div>

        <OrderSummary
          items={items}
          subtotal={subtotal}
          discount={discount}
          shippingFee={shippingFee}
          total={total}
          hasShipping={shippingCode !== null}
          couponEditable={step !== "payment" && !submitting}
          appliedCoupon={appliedCoupon}
          couponCode={couponCode}
          onCouponCodeChange={setCouponCode}
          onApplyCoupon={applyCoupon}
          onRemoveCoupon={() => {
            setAppliedCoupon(null);
            setCouponCode("");
          }}
          validatingCoupon={validatingCoupon}
          open={summaryOpen}
          onToggleOpen={() => setSummaryOpen((v) => !v)}
        />
      </div>
    </div>
  );
}

function OrderSummary({
  items,
  subtotal,
  discount,
  shippingFee,
  total,
  hasShipping,
  couponEditable,
  appliedCoupon,
  couponCode,
  onCouponCodeChange,
  onApplyCoupon,
  onRemoveCoupon,
  validatingCoupon,
  open,
  onToggleOpen,
}: {
  items: CartItem[];
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  hasShipping: boolean;
  couponEditable: boolean;
  appliedCoupon: AppliedCoupon | null;
  couponCode: string;
  onCouponCodeChange: (value: string) => void;
  onApplyCoupon: () => void;
  onRemoveCoupon: () => void;
  validatingCoupon: boolean;
  open: boolean;
  onToggleOpen: () => void;
}) {
  const { t } = useI18n();
  const count = items.reduce((s, i) => s + i.quantity, 0);

  const couponValue = appliedCoupon
    ? appliedCoupon.freeShipping
      ? t.checkout.freeShippingValue
      : `-${formatBRL(appliedCoupon.discount)}`
    : null;

  return (
    <aside className="order-1 h-fit rounded-2xl border border-border bg-card p-5 shadow-sm lg:order-2 lg:sticky lg:top-24">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left lg:hidden"
        aria-expanded={open}
        onClick={onToggleOpen}
      >
        <span className="font-semibold">{t.checkout.orderSummary}</span>
        <span className="flex items-center gap-2 font-bold">
          {formatBRL(total)}
          <ChevronDown className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      <h2 className="hidden text-lg font-bold lg:block">{t.checkout.orderSummary}</h2>

      <div className={`${open ? "mt-4 block" : "hidden"} lg:mt-4 lg:block`}>
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={`${item.productId}:${item.variationId ?? ""}`} className="flex gap-3">
              <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                {item.image ? (
                  <Image src={item.image} alt={item.name} fill className="object-cover" sizes="56px" unoptimized />
                ) : null}
                <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-foreground text-[10px] font-bold text-background">
                  {item.quantity}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm">{item.name}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBRL(getCartItemUnitPrice(item))}
                  {item.kind === "product" && getCartItemUnitPrice(item) < item.price ? " / un." : ""}
                </p>
              </div>
              <p className="text-sm font-semibold">{formatBRL(getCartItemSubtotal(item))}</p>
            </li>
          ))}
        </ul>

        <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{fmt(t.checkout.subtotalItems, { n: count })}</dt>
            <dd className="font-semibold">{formatBRL(subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t.checkout.discount}</dt>
            <dd className={discount > 0 ? "font-semibold text-primary" : "text-muted-foreground"}>
              {discount > 0 ? `-${formatBRL(discount)}` : "—"}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t.checkout.shipping}</dt>
            <dd className="font-semibold">{hasShipping ? (shippingFee === 0 ? t.checkout.free : formatBRL(shippingFee)) : "—"}</dd>
          </div>
          <div className="flex justify-between border-t border-border pt-3 text-base">
            <dt className="font-bold">{t.checkout.total}</dt>
            <dd className="text-xl font-bold">{formatBRL(total)}</dd>
          </div>
        </dl>

        <div className="mt-4">
          {appliedCoupon ? (
            <div className="flex items-center justify-between rounded-lg border border-primary/20 bg-primary/10 px-3 py-2 text-sm text-primary">
              <span className="flex items-center gap-2 font-semibold">
                <Ticket className="size-4" /> {appliedCoupon.code}
              </span>
              <span className="flex items-center gap-2">
                {couponValue}
                {couponEditable ? (
                  <button
                    type="button"
                    onClick={onRemoveCoupon}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={t.checkout.removeCoupon}
                  >
                    <X className="size-4" />
                  </button>
                ) : null}
              </span>
            </div>
          ) : couponEditable ? (
            <div className="space-y-1.5">
              <label htmlFor="checkout-coupon" className="flex items-center gap-2 text-sm font-semibold">
                <Ticket className="size-4 text-primary" /> {t.checkout.coupon}
              </label>
              <div className="flex gap-2">
                <Input
                  id="checkout-coupon"
                  autoComplete="off"
                  value={couponCode}
                  onChange={(e) => onCouponCodeChange(e.target.value.toUpperCase())}
                  placeholder={t.checkout.couponPlaceholder}
                  className="h-11"
                />
                <Button
                  variant="secondary"
                  className="h-11"
                  onClick={onApplyCoupon}
                  disabled={validatingCoupon || !couponCode.trim()}
                >
                  {validatingCoupon ? <Loader2 className="size-4 animate-spin" /> : t.checkout.apply}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
