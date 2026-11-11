import {
  BILLING_FREQUENCIES,
  BILLING_PARTIES,
  isBillingFrequency,
  isBillingParty,
  partyTotals,
  type BillingFrequency,
  type BillingParty,
  type FrozenEstimateLine,
  type PartyTotals,
} from "../estimates/money.ts";

export type ProposalLineInput = FrozenEstimateLine;

export type ProposalSource = {
  locale: "en" | "ar";
  clientName: string;
  reference: string;
  lines: ProposalLineInput[];
};

export type ProposalCharge = {
  description: string;
  price: string;
  frequency: BillingFrequency;
  frequencyLabel: string;
  party: BillingParty;
  partyLabel: string;
};

export type ProposalTotal = {
  cadence: BillingFrequency;
  cadenceLabel: string;
  party: BillingParty;
  partyLabel: string;
  currency: "AED";
  amount: string;
};

export type ProposalDocument = {
  locale: "en" | "ar";
  direction: "ltr" | "rtl";
  title: string;
  header: string;
  footer: string;
  clientName: string;
  reference: string;
  deliverables: ProposalCharge[];
  scope: string;
  timeline: string;
  providerCharges: ProposalCharge[];
  exclusionsEmpty: string;
  terms: string;
  totals: ProposalTotal[];
  labels: {
    client: string;
    reference: string;
    deliverables: string;
    price: string;
    frequency: string;
    party: string;
    scope: string;
    timeline: string;
    exclusions: string;
    terms: string;
    totals: string;
    providerDirect: string;
  };
};

const chrome = {
  en: {
    title: "Proposal",
    header: "Effective — proposal",
    footer: "Placeholder footer. The final design will replace this template.",
    unnamed: "Unnamed",
    client: "Client",
    reference: "Reference",
    deliverables: "Deliverables",
    price: "Price",
    frequency: "Billing",
    party: "Paid to",
    scope: "Scope",
    scopeEmpty: "No deliverables are listed yet.",
    timeline: "Timeline",
    timelineBody: "The timeline will be confirmed separately.",
    exclusions: "Payable directly to provider",
    exclusionsEmpty: "None.",
    terms: "Terms",
    termsBody: "Placeholder terms. Approved wording will replace this template.",
    totals: "Totals",
    frequencyLabel: { once: "One-time", monthly: "Monthly", yearly: "Yearly" },
    partyLabel: { effective: "Payable to Effective", provider: "Payable directly to provider" },
    providerDirect: "Payable directly to provider",
  },
  ar: {
    title: "عرض السعر",
    header: "إفكتف — عرض السعر",
    footer: "تذييل مؤقت. التصميم النهائي سيستبدل هذا القالب.",
    unnamed: "بدون اسم",
    client: "العميل",
    reference: "المرجع",
    deliverables: "الأعمال",
    price: "السعر",
    frequency: "الفوترة",
    party: "يُدفع إلى",
    scope: "نطاق العمل",
    scopeEmpty: "لم تُحدَّد أعمال بعد.",
    timeline: "المدة",
    timelineBody: "تُحدَّد المدة لاحقًا.",
    exclusions: "مستحق مباشرة للمزوّد",
    exclusionsEmpty: "لا يوجد.",
    terms: "الشروط",
    termsBody: "شروط مؤقتة. النص المعتمد سيحل محل هذا القالب.",
    totals: "الإجماليات",
    frequencyLabel: { once: "مرة واحدة", monthly: "شهري", yearly: "سنوي" },
    partyLabel: { effective: "يُدفع لإفكتف", provider: "مستحق مباشرة للمزوّد" },
    providerDirect: "مستحق مباشرة للمزوّد",
  },
} as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function chargeFrom(value: unknown, fallbackParty: BillingParty, locale: "en" | "ar"): ProposalCharge | null {
  const row = asRecord(value);
  if (!row || typeof row.description !== "string" || typeof row.price !== "string") return null;
  const labels = chrome[locale];
  const frequency = isBillingFrequency(row.frequency) ? row.frequency : "once";
  const party = isBillingParty(row.party) ? row.party : fallbackParty;
  return {
    description: row.description,
    price: row.price,
    frequency,
    frequencyLabel: typeof row.frequencyLabel === "string" ? row.frequencyLabel : labels.frequencyLabel[frequency],
    party,
    partyLabel: typeof row.partyLabel === "string" ? row.partyLabel : labels.partyLabel[party],
  };
}

function totalFrom(value: unknown, locale: "en" | "ar"): ProposalTotal | null {
  const row = asRecord(value);
  if (!row || typeof row.amount !== "string") return null;
  const labels = chrome[locale];
  const cadence = isBillingFrequency(row.cadence) ? row.cadence : "once";
  const party = isBillingParty(row.party) ? row.party : "effective";
  const currency = row.currency === "AED" ? "AED" : null;
  if (!currency) return null;
  return {
    cadence,
    cadenceLabel: typeof row.cadenceLabel === "string" ? row.cadenceLabel : labels.frequencyLabel[cadence],
    party,
    partyLabel: typeof row.partyLabel === "string" ? row.partyLabel : labels.partyLabel[party],
    currency,
    amount: row.amount,
  };
}

export function readProposalDocument(value: unknown): ProposalDocument | null {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    const row = asRecord(parsed);
    if (!row) return null;
    if (row.locale !== "en" && row.locale !== "ar") return null;
    if (row.direction !== "ltr" && row.direction !== "rtl") return null;
    if (typeof row.clientName !== "string" || typeof row.reference !== "string") return null;
    if (!Array.isArray(row.deliverables) || !Array.isArray(row.totals)) return null;
    const locale = row.locale;
    const deliverables = row.deliverables.flatMap((item) => chargeFrom(item, "effective", locale) ?? []);
    const providerSource = Array.isArray(row.providerCharges)
      ? row.providerCharges
      : Array.isArray(row.exclusions)
        ? row.exclusions
        : null;
    if (!providerSource) return null;
    const providerCharges = providerSource.flatMap((item) => chargeFrom(item, "provider", locale) ?? []);
    const totals = row.totals.flatMap((item) => totalFrom(item, locale) ?? []);
    if (deliverables.length !== row.deliverables.length || providerCharges.length !== providerSource.length) return null;
    if (totals.length !== row.totals.length) return null;
    const labels = asRecord(row.labels);
    const fallback = chrome[locale];
    return {
      locale,
      direction: row.direction,
      title: typeof row.title === "string" ? row.title : fallback.title,
      header: typeof row.header === "string" ? row.header : fallback.header,
      footer: typeof row.footer === "string" ? row.footer : fallback.footer,
      clientName: row.clientName,
      reference: row.reference,
      deliverables,
      scope: typeof row.scope === "string" ? row.scope : fallback.scopeEmpty,
      timeline: typeof row.timeline === "string" ? row.timeline : fallback.timelineBody,
      providerCharges,
      exclusionsEmpty: typeof row.exclusionsEmpty === "string" ? row.exclusionsEmpty : fallback.exclusionsEmpty,
      terms: typeof row.terms === "string" ? row.terms : fallback.termsBody,
      totals,
      labels: {
        client: typeof labels?.client === "string" ? labels.client : fallback.client,
        reference: typeof labels?.reference === "string" ? labels.reference : fallback.reference,
        deliverables: typeof labels?.deliverables === "string" ? labels.deliverables : fallback.deliverables,
        price: typeof labels?.price === "string" ? labels.price : fallback.price,
        frequency: typeof labels?.frequency === "string" ? labels.frequency : fallback.frequency,
        party: typeof labels?.party === "string" ? labels.party : fallback.party,
        scope: typeof labels?.scope === "string" ? labels.scope : fallback.scope,
        timeline: typeof labels?.timeline === "string" ? labels.timeline : fallback.timeline,
        exclusions: typeof labels?.exclusions === "string" ? labels.exclusions : fallback.exclusions,
        terms: typeof labels?.terms === "string" ? labels.terms : fallback.terms,
        totals: typeof labels?.totals === "string" ? labels.totals : fallback.totals,
        providerDirect: typeof labels?.providerDirect === "string" ? labels.providerDirect : fallback.providerDirect,
      },
    };
  } catch {
    return null;
  }
}

function charge(line: ProposalLineInput, locale: "en" | "ar"): ProposalCharge {
  const labels = chrome[locale];
  return {
    description: line.description,
    price: line.amount,
    frequency: line.billingFrequency,
    frequencyLabel: labels.frequencyLabel[line.billingFrequency],
    party: line.billingParty,
    partyLabel: labels.partyLabel[line.billingParty],
  };
}

export function proposalTotals(totals: PartyTotals, locale: "en" | "ar"): ProposalTotal[] {
  const labels = chrome[locale];
  return BILLING_PARTIES.flatMap((party) =>
    BILLING_FREQUENCIES.map((frequency) => ({
      cadence: frequency,
      cadenceLabel: labels.frequencyLabel[frequency],
      party,
      partyLabel: labels.partyLabel[party],
      currency: "AED" as const,
      amount: totals[party][frequency],
    })),
  );
}

export function clientChargeKey(document: ProposalDocument): string {
  const charges = [...document.deliverables, ...document.providerCharges].map((line) => ({
    description: line.description,
    price: line.price,
    frequency: line.frequency,
    party: line.party,
  }));
  return JSON.stringify(charges);
}

export function buildProposalDocument(source: ProposalSource): ProposalDocument {
  const labels = chrome[source.locale];
  const visible = source.lines.filter((line) => line.showOnProposal);
  const deliverables = visible.filter((line) => line.billingParty === "effective").map((line) => charge(line, source.locale));
  const providerCharges = visible.filter((line) => line.billingParty === "provider").map((line) => charge(line, source.locale));
  const totals = partyTotals(visible);

  return {
    locale: source.locale,
    direction: source.locale === "ar" ? "rtl" : "ltr",
    title: labels.title,
    header: labels.header,
    footer: labels.footer,
    clientName: source.clientName.trim() || labels.unnamed,
    reference: source.reference,
    deliverables,
    scope: deliverables.length > 0 ? deliverables.map((line) => line.description).join("\n") : labels.scopeEmpty,
    timeline: labels.timelineBody,
    providerCharges,
    exclusionsEmpty: labels.exclusionsEmpty,
    terms: labels.termsBody,
    totals: proposalTotals(totals, source.locale),
    labels: {
      client: labels.client,
      reference: labels.reference,
      deliverables: labels.deliverables,
      price: labels.price,
      frequency: labels.frequency,
      party: labels.party,
      scope: labels.scope,
      timeline: labels.timeline,
      exclusions: labels.exclusions,
      terms: labels.terms,
      totals: labels.totals,
      providerDirect: labels.providerDirect,
    },
  };
}
