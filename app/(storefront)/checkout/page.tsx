import type { Metadata } from "next";
import { getSessionUser } from "@/lib/api";
import { CheckoutForm } from "@/components/storefront/checkout-form";
import { getDictionary } from "@/lib/i18n/server";
import { getStripePublishableKey } from "@/lib/stripe";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return {
    title: t.pages.checkoutTitle,
    description: t.pages.checkoutDescription,
  };
}

type PageProps = {
  searchParams: Promise<{ cancelado?: string }>;
};

export default async function CheckoutPage({ searchParams }: PageProps) {
  const { cancelado } = await searchParams;
  const user = await getSessionUser();

  return (
    <CheckoutForm
      user={user ? { id: user.id, name: user.name, email: user.email } : null}
      cancelled={cancelado === "1"}
      stripePublishableKey={getStripePublishableKey()}
    />
  );
}
