import type { Metadata } from "next";
import { LegalPage, type LegalSection } from "@/components/storefront/legal-page";
import { getDictionary } from "@/lib/i18n/server";
import { getSettings } from "@/lib/settings";
import { formatCPForCNPJ } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return {
    title: t.pages.termsTitle,
    description: t.pages.termsDescription,
  };
}

export default async function TermsOfUsePage() {
  const t = await getDictionary();
  const settings = await getSettings();
  const sellerDocument = settings.sellerDocument.replace(/\D/g, "");

  const sellerSection: LegalSection | null =
    settings.sellerName || sellerDocument || settings.address || settings.email
      ? {
          title: "Identificação do vendedor",
          paragraphs: [
            ...(settings.sellerName ? [`Nome do vendedor ou razão social: ${settings.sellerName}.`] : []),
            ...(sellerDocument ? [`CPF ou CNPJ: ${formatCPForCNPJ(sellerDocument)}.`] : []),
            ...(settings.address ? [`Endereço: ${settings.address}.`] : []),
            ...(settings.email ? [`E-mail: ${settings.email}.`] : []),
          ],
        }
      : null;

  const sections = [
    ...((t.pages.termsSections as unknown as LegalSection[]) ?? []),
    ...(sellerSection ? [sellerSection] : []),
  ];

  return (
    <LegalPage
      title={t.pages.termsTitle}
      description={t.pages.termsDescription}
      updated={t.pages.termsUpdated}
      sections={sections}
    />
  );
}
