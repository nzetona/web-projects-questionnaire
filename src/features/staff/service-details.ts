import {
  isValidServiceSlug,
  slugifyServiceName,
  type ServiceSlugRecord,
} from "../questionnaire/slugs";
import type { Localized } from "../questionnaire/types";
import type { QuestionnaireV2, ServiceDefinition } from "../questionnaire/v2";
import { addService } from "./questionnaire-edit";

export type ServiceDetailsInput = {
  label: Localized;
  description: Localized;
  slug: string;
  active: boolean;
  companyId: string;
};

export type ServiceDetailsValidationField =
  | "label.en"
  | "label.ar"
  | "description.en"
  | "description.ar"
  | "slug";

export type ServiceDetailsCommitResult =
  | {
      ok: true;
      changed: boolean;
      serviceId: string;
      slug: string;
      definition: QuestionnaireV2;
    }
  | {
      ok: false;
      field: ServiceDetailsValidationField;
      code:
        | "required"
        | "slug_invalid"
        | "slug_duplicate"
        | "slug_reserved";
    };

export function validateServiceSlugInput(
  rawSlug: string,
  options: {
    creating: boolean;
    serviceId: string | null;
    services: readonly ServiceDefinition[];
    slugRecords: readonly ServiceSlugRecord[];
  },
): "slug_invalid" | "slug_duplicate" | "slug_reserved" | null {
  const trimmed = rawSlug.trim();
  if (!trimmed) {
    return options.creating ? null : "slug_invalid";
  }
  if (!isValidServiceSlug(trimmed)) return "slug_invalid";
  const duplicateInDraft = options.services.some(
    (item) => item.id !== options.serviceId && item.slug === trimmed,
  );
  if (duplicateInDraft) return "slug_duplicate";
  const reservedOwner = options.slugRecords.find(
    (record) => record.slug === trimmed && record.serviceId !== options.serviceId,
  );
  if (reservedOwner) return "slug_reserved";
  return null;
}

export function isServiceDetailsDirty(
  definition: QuestionnaireV2,
  params: { creating: boolean; serviceId: string | null },
  input: ServiceDetailsInput,
): boolean {
  if (params.creating) {
    return Boolean(
      input.label.en.trim() ||
        input.label.ar.trim() ||
        input.description.en.trim() ||
        input.description.ar.trim() ||
        input.slug.trim() ||
        input.companyId,
    );
  }
  const existing = params.serviceId
    ? definition.services.find((item) => item.id === params.serviceId)
    : null;
  if (!existing) return false;
  const existingCompanyId =
    definition.systemBindings.companyNameQuestionId[existing.id] ?? "";
  return (
    existing.label.en !== input.label.en ||
    existing.label.ar !== input.label.ar ||
    existing.description.en !== input.description.en ||
    existing.description.ar !== input.description.ar ||
    (existing.slug ?? "") !== input.slug.trim() ||
    existing.active !== input.active ||
    existingCompanyId !== input.companyId
  );
}

export function applyServiceDetailsToDefinition(
  definition: QuestionnaireV2,
  params: {
    creating: boolean;
    serviceId: string | null;
    slugRecords: readonly ServiceSlugRecord[];
    reservedSlugs: Iterable<string>;
  },
  input: ServiceDetailsInput,
): ServiceDetailsCommitResult {
  if (!input.label.en.trim()) {
    return { ok: false, field: "label.en", code: "required" };
  }
  if (!input.label.ar.trim()) {
    return { ok: false, field: "label.ar", code: "required" };
  }
  if (!input.description.en.trim()) {
    return { ok: false, field: "description.en", code: "required" };
  }
  if (!input.description.ar.trim()) {
    return { ok: false, field: "description.ar", code: "required" };
  }

  const slugError = validateServiceSlugInput(input.slug, {
    creating: params.creating,
    serviceId: params.serviceId,
    services: definition.services,
    slugRecords: params.slugRecords,
  });
  if (slugError) {
    return { ok: false, field: "slug", code: slugError };
  }

  const reserved = new Set(params.reservedSlugs);
  const candidateSlug =
    input.slug.trim() || slugifyServiceName(input.label.en, reserved);
  const resolvedSlugError = validateServiceSlugInput(candidateSlug, {
    creating: false,
    serviceId: params.serviceId,
    services: definition.services,
    slugRecords: params.slugRecords,
  });
  if (resolvedSlugError) {
    return { ok: false, field: "slug", code: resolvedSlugError };
  }

  if (params.creating) {
    const next = addService(
      definition,
      { en: input.label.en, ar: input.label.ar },
      { en: input.description.en, ar: input.description.ar },
      { slug: candidateSlug, reservedSlugs: reserved },
    );
    const created = next.services[next.services.length - 1];
    if (!created) {
      return { ok: false, field: "label.en", code: "required" };
    }
    if (input.companyId) {
      next.systemBindings.companyNameQuestionId[created.id] = input.companyId;
    }
    return {
      ok: true,
      changed: true,
      serviceId: created.id,
      slug: candidateSlug,
      definition: next,
    };
  }

  const existing = params.serviceId
    ? definition.services.find((item) => item.id === params.serviceId)
    : null;
  if (!existing) {
    return { ok: false, field: "label.en", code: "required" };
  }

  const dirty = isServiceDetailsDirty(
    definition,
    { creating: false, serviceId: existing.id },
    { ...input, slug: candidateSlug },
  );
  if (!dirty) {
    return {
      ok: true,
      changed: false,
      serviceId: existing.id,
      slug: candidateSlug,
      definition,
    };
  }

  const companyNameQuestionId = {
    ...definition.systemBindings.companyNameQuestionId,
  };
  if (input.companyId) companyNameQuestionId[existing.id] = input.companyId;
  else delete companyNameQuestionId[existing.id];

  const next: QuestionnaireV2 = {
    ...definition,
    services: definition.services.map((item) =>
      item.id === existing.id
        ? {
            ...item,
            slug: candidateSlug,
            label: { en: input.label.en, ar: input.label.ar },
            description: { en: input.description.en, ar: input.description.ar },
            active: input.active,
          }
        : item,
    ),
    systemBindings: {
      ...definition.systemBindings,
      companyNameQuestionId,
    },
  };
  return {
    ok: true,
    changed: true,
    serviceId: existing.id,
    slug: candidateSlug,
    definition: next,
  };
}
