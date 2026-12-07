import { isBillingFrequency, isBillingParty, isPricingMethod } from "@/features/estimates/money";
import { requireActiveSession } from "@/server/auth/access";
import { deleteCatalogItem, updateCatalogItem, type CatalogInput } from "@/server/staff/catalog";

function readInput(body: unknown): CatalogInput | null {
  if (!body || typeof body !== "object") return null;
  const row = body as Record<string, unknown>;
  if (typeof row.internalName !== "string" || typeof row.descriptionEn !== "string" || typeof row.descriptionAr !== "string") return null;
  if (row.serviceIds !== undefined && (!Array.isArray(row.serviceIds) || row.serviceIds.some((item) => typeof item !== "string"))) return null;
  if (typeof row.active !== "boolean" || typeof row.showOnProposal !== "boolean") return null;
  if (!isPricingMethod(row.pricingMethod) || !isBillingFrequency(row.billingFrequency) || !isBillingParty(row.billingParty)) return null;
  const optional = (value: unknown) => (value === undefined || value === null ? null : typeof value === "string" ? value : undefined);
  const defaultHours = optional(row.defaultHours);
  const hourlyRateOverride = optional(row.hourlyRateOverride);
  const fixedAmount = optional(row.fixedAmount);
  const internalNotes = optional(row.internalNotes);
  if ([defaultHours, hourlyRateOverride, fixedAmount, internalNotes].some((item) => item === undefined)) return null;
  return {
    internalName: row.internalName,
    descriptionEn: row.descriptionEn,
    descriptionAr: row.descriptionAr,
    serviceIds: row.serviceIds ?? [],
    active: row.active,
    pricingMethod: row.pricingMethod,
    defaultHours,
    hourlyRateOverride,
    fixedAmount,
    billingFrequency: row.billingFrequency,
    billingParty: row.billingParty,
    showOnProposal: row.showOnProposal,
    internalNotes,
  };
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const rawBody = await request.json().catch(() => null);
  const input = readInput(rawBody);
  if (!input) return Response.json({ error: "invalid" }, { status: 422 });
  const expectedRevision =
    rawBody && typeof rawBody === "object" && typeof (rawBody as Record<string, unknown>).expectedRevision === "number"
      ? (rawBody as Record<string, unknown>).expectedRevision as number
      : undefined;
  const { id } = await params;
  const result = await updateCatalogItem(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    input,
    expectedRevision,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "conflict") return Response.json({ error: "conflict", reason: result.reason }, { status: 409 });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });
  const { id } = await params;
  const result = await deleteCatalogItem(
    { id: session.user.id, role: "admin" },
    id,
  );
  if (result.kind === "forbidden") {
    return Response.json({ error: "deletion_disabled", message: "Catalog item permanent deletion is disabled." }, { status: 405 });
  }
  return Response.json({ error: "deletion_disabled" }, { status: 405 });
}
