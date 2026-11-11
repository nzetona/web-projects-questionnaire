import { isBillingFrequency, isBillingParty, isPricingMethod } from "@/features/estimates/money";
import { requireActiveSession } from "@/server/auth/access";
import { addEstimateLine, type EstimateLineInput } from "@/server/staff/estimate";

function actor(session: { user: { id: string; role?: string | null } }) {
  return {
    id: session.user.id,
    role: session.user.role === "admin" ? ("admin" as const) : ("staff" as const),
  };
}

function status(kind: "forbidden" | "not_found" | "invalid" | "conflict") {
  if (kind === "forbidden") return 403;
  if (kind === "not_found") return 404;
  if (kind === "conflict") return 409;
  return 422;
}

function optionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function readEstimateInput(body: unknown): EstimateLineInput | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.description !== "string" || typeof record.showOnProposal !== "boolean") return null;
  if (!isPricingMethod(record.pricingMethod) || !isBillingFrequency(record.billingFrequency) || !isBillingParty(record.billingParty)) {
    return null;
  }
  const hours = optionalText(record.hours);
  const hourlyRate = optionalText(record.hourlyRate);
  const amount = optionalText(record.amount);
  const internalNotes = optionalText(record.internalNotes);
  const questionId = optionalText(record.questionId);
  const catalogItemId = optionalText(record.catalogItemId);
  if (
    (hours === undefined && record.hours !== undefined) ||
    (hourlyRate === undefined && record.hourlyRate !== undefined) ||
    (amount === undefined && record.amount !== undefined) ||
    (internalNotes === undefined && record.internalNotes !== undefined) ||
    (questionId === undefined && record.questionId !== undefined) ||
    (catalogItemId === undefined && record.catalogItemId !== undefined)
  ) {
    return null;
  }
  return {
    description: record.description,
    pricingMethod: record.pricingMethod,
    hours,
    hourlyRate,
    amount,
    billingFrequency: record.billingFrequency,
    billingParty: record.billingParty,
    showOnProposal: record.showOnProposal,
    internalNotes,
    questionId,
    catalogItemId,
  };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const input = readEstimateInput(await request.json().catch(() => null));
  if (!input) return Response.json({ error: "invalid", reason: "pricing_invalid" }, { status: 422 });

  const { id } = await params;
  const result = await addEstimateLine(actor(session), id, input);
  if (result.kind !== "ok") {
    return Response.json(
      "reason" in result && result.reason ? { error: result.kind, reason: result.reason } : { error: result.kind },
      { status: status(result.kind) },
    );
  }
  return Response.json({ line: result.line }, { headers: { "Cache-Control": "private, no-store" } });
}
