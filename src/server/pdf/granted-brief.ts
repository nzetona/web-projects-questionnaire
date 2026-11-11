import { buildQuestionnaireDocument } from "./document.ts";
import { PuppeteerPdfRenderer, renderQuestionnairePdf } from "./puppeteer-renderer.ts";
import type { PdfRenderer } from "./renderer.ts";
import { loadGrantedBrief } from "../questionnaire/save.ts";

export async function renderGrantedQuestionnaire(grant: string, renderer: PdfRenderer = new PuppeteerPdfRenderer()) {
  const saved = await loadGrantedBrief(grant);
  if (!saved) return { kind: "unknown" as const };
  try {
    const document = buildQuestionnaireDocument(saved.definition, saved.answers, saved.locale);
    const pdf = await renderQuestionnairePdf(document, renderer);
    return { kind: "ok" as const, pdf, reference: saved.publicReference };
  } catch {
    return { kind: "failed" as const, reference: saved.publicReference };
  }
}
