import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { fulfillStripeSession, handleStripeRefund, handleUnpaidStripeSession } from "@/lib/stripe-checkout";

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error("[stripe] STRIPE_WEBHOOK_SECRET não configurada.");
    return new Response("Webhook não configurado.", { status: 500 });
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("Assinatura ausente.", { status: 400 });

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return new Response("Assinatura inválida.", { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await fulfillStripeSession(event.data.object.id);
        break;
      case "checkout.session.expired":
        await handleUnpaidStripeSession(event.data.object.id, false);
        break;
      case "checkout.session.async_payment_failed":
        await handleUnpaidStripeSession(event.data.object.id, true);
        break;
      case "charge.refunded":
        await handleStripeRefund(event.data.object);
        break;
    }
  } catch (error) {
    // Com 500, a Stripe envia o evento de novo mais tarde.
    console.error(`[stripe] Falha ao processar ${event.type} (${event.id}):`, error);
    return new Response("Falha ao processar.", { status: 500 });
  }

  return Response.json({ received: true });
}
