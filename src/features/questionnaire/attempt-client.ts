"use client";

import type { Answers, Definition, Locale } from "./types";

export type AttemptScope =
  | { kind: "general" }
  | { kind: "service"; serviceId: string; serviceSlug?: string };

export const DEFAULT_ATTEMPT_SCOPE: AttemptScope = { kind: "general" };

export function attemptStorageKey(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): string {
  return scope.kind === "service"
    ? `questionnaire-attempt:service:${scope.serviceId}`
    : "questionnaire-attempt:general";
}

type ServerVisit = {
  versionId: string;
  lockedServiceId?: string | null;
  definition: Definition;
};

export type SavedReceipt = {
  publicReference: string;
  grant: string;
};

export type DraftProgress = {
  versionId: string;
  answers: Answers;
  stepIndex: number;
  reviewing: boolean;
  locale: Locale;
};

export type AttemptSession = ServerVisit & {
  receipt: SavedReceipt | null;
};

type StoredAttempt = {
  secret: string;
  publicReference?: string;
  grant?: string;
  draft?: DraftProgress;
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDraftField(value: unknown): DraftProgress | undefined {
  if (!isPlainRecord(value)) return undefined;
  if (typeof value.versionId !== "string" || value.versionId.length === 0) return undefined;
  if (!isPlainRecord(value.answers)) return undefined;
  const stepIndex = typeof value.stepIndex === "number" && Number.isInteger(value.stepIndex) && value.stepIndex >= 0
    ? value.stepIndex
    : 0;
  const reviewing = value.reviewing === true;
  const locale: Locale = value.locale === "ar" ? "ar" : "en";
  return {
    versionId: value.versionId,
    answers: value.answers as Answers,
    stepIndex,
    reviewing,
    locale,
  };
}

function readStored(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): StoredAttempt | null {
  try {
    const raw = sessionStorage.getItem(attemptStorageKey(scope));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed) || typeof parsed.secret !== "string" || parsed.secret.length === 0) return null;
    return {
      secret: parsed.secret,
      publicReference: typeof parsed.publicReference === "string" ? parsed.publicReference : undefined,
      grant: typeof parsed.grant === "string" ? parsed.grant : undefined,
      draft: readDraftField(parsed.draft),
    };
  } catch {
    return null;
  }
}

function writeStored(stored: StoredAttempt, scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE) {
  try {
    sessionStorage.setItem(attemptStorageKey(scope), JSON.stringify(stored));
  } catch {
    // Ignore storage quota or private mode failures; submission state stays in memory.
  }
}

export function readAttemptSecret(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): string | null {
  return readStored(scope)?.secret ?? null;
}

export function readReceipt(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): SavedReceipt | null {
  const stored = readStored(scope);
  if (!stored?.publicReference || !stored.grant) return null;
  return { publicReference: stored.publicReference, grant: stored.grant };
}

export function writeReceipt(
  publicReference: string,
  grant: string,
  scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE,
) {
  const stored = readStored(scope);
  if (!stored) return;
  writeStored({ ...stored, publicReference, grant }, scope);
}

export function readDraftState(
  versionId: string,
  scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE,
): DraftProgress | null {
  const draft = readStored(scope)?.draft;
  if (!draft || draft.versionId !== versionId) return null;
  return draft;
}

export function writeDraftState(
  draft: DraftProgress,
  scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE,
) {
  const stored = readStored(scope);
  if (!stored) return;
  writeStored({ ...stored, draft }, scope);
}

function writeSecret(secret: string, scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE) {
  writeStored({ secret }, scope);
}

function clearScope(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE) {
  try {
    sessionStorage.removeItem(attemptStorageKey(scope));
  } catch {
    // Ignore storage removal errors.
  }
}

/** Drop the current scoped tab attempt (including a saved receipt) and open a new one. */
export async function beginNewAttempt(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): Promise<AttemptSession> {
  clearScope(scope);
  pendingByScope.delete(attemptStorageKey(scope));
  return resolveAttempt(scope);
}

function bodyHasSecret(value: ServerVisit): value is ServerVisit & { secret: string } {
  return "secret" in value && typeof value.secret === "string" && value.secret.length > 0;
}

function isServerVisit(value: unknown): value is ServerVisit {
  if (!value || typeof value !== "object") return false;
  const record = value as ServerVisit;
  return (
    typeof record.versionId === "string" &&
    typeof record.definition?.id === "string" &&
    Array.isArray(record.definition.steps) &&
    Array.isArray(record.definition.questions)
  );
}

async function resume(secret: string, scope: AttemptScope): Promise<ServerVisit | null> {
  const expectedServiceId = scope.kind === "service" ? scope.serviceId : null;
  const response = await fetch("/api/attempts/resume", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Questionnaire-Attempt": secret,
    },
    body: JSON.stringify({ expectedServiceId }),
    cache: "no-store",
  });
  if (response.status === 404 || response.status === 409) return null;
  if (!response.ok) throw new Error("resume_failed");
  const body: unknown = await response.json();
  if (!isServerVisit(body)) throw new Error("resume_failed");
  if ((body.lockedServiceId ?? null) !== expectedServiceId) return null;
  return body;
}

async function issue(scope: AttemptScope): Promise<ServerVisit & { secret: string }> {
  const payload =
    scope.kind === "service" && scope.serviceSlug
      ? JSON.stringify({ serviceSlug: scope.serviceSlug })
      : undefined;
  const response = await fetch("/api/attempts", {
    method: "POST",
    ...(payload
      ? {
          headers: { "Content-Type": "application/json" },
          body: payload,
        }
      : {}),
    cache: "no-store",
  });
  if (response.status === 404) {
    const errorBody = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (errorBody?.error === "service_unavailable") {
      throw new Error("service_unavailable");
    }
  }
  if (!response.ok) throw new Error("issue_failed");
  const body: unknown = await response.json();
  if (!isServerVisit(body) || !bodyHasSecret(body)) throw new Error("issue_failed");
  return {
    secret: body.secret,
    versionId: body.versionId,
    lockedServiceId: body.lockedServiceId ?? null,
    definition: body.definition,
  };
}

const pendingByScope = new Map<string, Promise<AttemptSession>>();

export function resolveAttempt(scope: AttemptScope = DEFAULT_ATTEMPT_SCOPE): Promise<AttemptSession> {
  const key = attemptStorageKey(scope);
  const existing = pendingByScope.get(key);
  if (existing) return existing;

  const task = openAttempt(scope).catch((error: unknown) => {
    pendingByScope.delete(key);
    throw error;
  });
  pendingByScope.set(key, task);
  return task;
}

export async function resumeExistingAttempt(scope: AttemptScope): Promise<AttemptSession | null> {
  const existing = readAttemptSecret(scope);
  if (!existing) return null;
  const resumed = await resume(existing, scope);
  if (resumed) return { ...resumed, receipt: readReceipt(scope) };
  clearScope(scope);
  return null;
}

async function openAttempt(scope: AttemptScope): Promise<AttemptSession> {
  const existing = readAttemptSecret(scope);
  if (existing) {
    const resumed = await resume(existing, scope);
    if (resumed) return { ...resumed, receipt: readReceipt(scope) };
    clearScope(scope);
  }
  const issued = await issue(scope);
  writeSecret(issued.secret, scope);
  return {
    versionId: issued.versionId,
    lockedServiceId: issued.lockedServiceId ?? null,
    definition: issued.definition,
    receipt: null,
  };
}
