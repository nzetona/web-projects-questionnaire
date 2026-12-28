export const INBOX_STAGES = [
  "New Discovery",
  "Call Scheduled",
  "Proposal Sent",
  "Onboarded",
] as const;

export type InboxStage = (typeof INBOX_STAGES)[number];

export type StageBadgeVariant = "info" | "warning" | "success";

export function stageBadgeVariant(stage: InboxStage): StageBadgeVariant {
  switch (stage) {
    case "New Discovery":
      return "info";
    case "Call Scheduled":
      return "warning";
    case "Proposal Sent":
    case "Onboarded":
      return "success";
  }
}

export type InboxRow = {
  id: string;
  publicReference: string;
  locale: "en" | "ar";
  serviceId: string;
  stage: InboxStage;
  ownerId: string | null;
  ownerName: string | null;
  createdAt: string;
  contactName: string;
  contactEmail: string;
  projectName: string;
};

export type InboxFilters = {
  q: string;
  stage: string;
  serviceId: string;
  owner: string;
};

export type InboxCounts = {
  serviceId: Record<string, number>;
  locale: { en: number; ar: number };
  stage: Record<InboxStage, number>;
};

export function emptyInboxFilters(): InboxFilters {
  return { q: "", stage: "", serviceId: "", owner: "" };
}

export function inboxCounts(rows: InboxRow[]): InboxCounts {
  const counts: InboxCounts = {
    serviceId: {},
    locale: { en: 0, ar: 0 },
    stage: {
      "New Discovery": 0,
      "Call Scheduled": 0,
      "Proposal Sent": 0,
      Onboarded: 0,
    },
  };
  for (const row of rows) {
    counts.serviceId[row.serviceId] = (counts.serviceId[row.serviceId] ?? 0) + 1;
    counts.locale[row.locale] += 1;
    counts.stage[row.stage] += 1;
  }
  return counts;
}

export function filterInboxRows(rows: InboxRow[], filters: InboxFilters): InboxRow[] {
  const query = filters.q.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.stage && row.stage !== filters.stage) return false;
    if (filters.serviceId && row.serviceId !== filters.serviceId) return false;
    if (filters.owner === "unassigned" && row.ownerId) return false;
    if (filters.owner && filters.owner !== "unassigned" && row.ownerId !== filters.owner) return false;
    if (!query) return true;
    const fields = [row.publicReference, row.projectName, row.contactName, row.contactEmail]
      .filter(Boolean)
      .map((field) => field.toLowerCase());
    const haystack = fields.join(" ");
    if (haystack.includes(query)) return true;
    const words = query.split(/\s+/).filter(Boolean);
    if (words.length > 1 && words.every((word) => haystack.includes(word))) {
      return true;
    }
    return false;
  });
}
