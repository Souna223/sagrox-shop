import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getProductDetail, getRelatedProducts, incrementProductView } from "@/lib/products";
import { ProductDetail } from "@/components/storefront/product-detail";
import { ProductDescriptionTabs } from "@/components/storefront/product-detail";
import { ProductReviewForm } from "@/components/storefront/product-review-form";
import { ProductCard } from "@/components/storefront/product-card";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { getDictionary } from "@/lib/i18n/server";
import { getSessionUser } from "@/lib/api";
import { getSettings } from "@/lib/settings";
import { getShippingMethods } from "@/lib/shipping-methods";

import Link from "next/link";

type PageProps = {
  params: Promise<{ slug: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const t = await getDictionary();
  const product = await prisma.product.findFirst({
    where: { slug, status: "ACTIVE", visibility: "VISIBLE" },
    select: { name: true, shortDescription: true, seoTitle: true, seoDescription: true },
  });
  if (!product) return { title: t.productDetail.productNotFound };
  return {
    title: product.seoTitle ?? product.name,
    description: product.seoDescription ?? product.shortDescription ?? undefined,
  };
}

export default async function ProductPage({ params }: PageProps) {
  const { slug } = await params;
  const t = await getDictionary();
  const sessionUser = await getSessionUser();

  const [product, related, settings] = await Promise.all([
    getProductDetail(slug),
    prisma.product.findFirst({
      where: { slug, status: "ACTIVE", visibility: "VISIBLE" },
      select: { id: true, categoryId: true, tags: true },
    }),
    getSettings(),
  ]);

  if (!product) notFound();
  incrementProductView(slug);

  let deliveryEstimate: string | null = null;
  if (settings.shippingEnabled) {
    if (product.freeShipping) {
      deliveryEstimate = String(settings.freeShippingDeliveryDays);
    } else {
      const methods = await getShippingMethods();
      const activeDays = methods.filter((m) => m.active).map((m) => m.deliveryDays);
      if (activeDays.length > 0) {
        const min = Math.min(...activeDays);
        const max = Math.max(...activeDays);
        deliveryEstimate = min === max ? String(min) : `${min} a ${max}`;
      }
    }
  }

  const relatedProducts = related
    ? await getRelatedProducts(related.id, related.categoryId, related.tags, 4)
    : [];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <Breadcrumb className="mb-6">
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link href="/" />}>{t.account.home}</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbLink render={<Link href="/produtos" />}>{t.catalog.productsTitle}</BreadcrumbLink>
          </BreadcrumbItem>
          {product.category ? (
            <>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbLink render={<Link href={`/categoria/${product.category.slug}`} />}>
                  {product.category.name}
                </BreadcrumbLink>
              </BreadcrumbItem>
            </>
          ) : null}
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>{product.name}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <ProductDetail product={product} deliveryEstimate={deliveryEstimate} />
      <ProductDescriptionTabs product={product} />

      <div id="review-form" className="mt-12 scroll-mt-24 rounded-xl border p-6">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-xl font-bold">{t.productDetail.addReview}</h2>
        </div>
        {sessionUser ? (
          <ProductReviewForm productSlug={product.slug} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {t.productDetail.loginToReview}{" "}
            <Link href="/login" className="font-medium text-primary underline">
              {t.productDetail.reviewLogin}
            </Link>
          </p>
        )}
      </div>

      {relatedProducts.length > 0 ? (
        <section className="mt-16">
          <div className="mb-6 flex items-center justify-between">
            <h2 className="text-xl font-bold sm:text-2xl">{t.productDetail.relatedProducts}</h2>
            <Link
              href={`/categoria/${product.category?.slug ?? "produtos"}`}
              className="text-sm font-medium text-primary hover:underline"
            >
              {t.productDetail.seeMore}
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {relatedProducts.map((relatedProduct) => (
              <ProductCard key={relatedProduct.id} product={relatedProduct} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
