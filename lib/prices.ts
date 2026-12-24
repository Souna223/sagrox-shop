export type PriceInfo = {
  price: number;
  compareAtPrice?: number | null;
  discountPercent: number;
  hasDiscount: boolean;
};

export function calcPriceInfo(price: number, compareAtPrice?: number | null): PriceInfo {
  const hasDiscount = !!compareAtPrice && compareAtPrice > price && price > 0;
  const discountPercent = hasDiscount ? Math.round(((compareAtPrice! - price) / compareAtPrice!) * 100) : 0;

  return {
    price,
    compareAtPrice: compareAtPrice ?? null,
    discountPercent,
    hasDiscount,
  };
}

export function applyCouponDiscount(
  subtotal: number,
  coupon: { type: "PERCENT" | "FIXED" | "FREE_SHIPPING"; value: number; maxDiscount?: number | null },
): { discount: number; freeShipping: boolean } {
  if (coupon.type === "PERCENT") {
    let discount = (subtotal * coupon.value) / 100;
    if (coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
    return { discount: Math.min(discount, subtotal), freeShipping: false };
  }
  if (coupon.type === "FIXED") {
    return { discount: Math.min(coupon.value, subtotal), freeShipping: false };
  }
  return { discount: 0, freeShipping: true };
}

export function round(value: number, precision = 2): number {
  const factor = 10 ** precision;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export type QuantityPriceTier = { minQuantity: number; discountPercent: number };

export function getTierUnitPrice(
  price: number,
  quantity: number,
  tiers: QuantityPriceTier[] | null | undefined,
): number {
  if (!tiers || tiers.length === 0 || quantity < 2) return price;
  let best: QuantityPriceTier | null = null;
  for (const tier of tiers) {
    if (quantity >= tier.minQuantity && (!best || tier.discountPercent > best.discountPercent)) {
      best = tier;
    }
  }
  return best ? round(price * (1 - best.discountPercent / 100)) : price;
}
