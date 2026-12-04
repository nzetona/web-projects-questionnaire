import type { QuestionnairePdfDocument } from "./document.ts";

export type TemplateFonts = {
  sans: string;
  arabic: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function textBlock(value: string): string {
  return escapeHtml(value).replaceAll("\n", "<br>");
}

export function renderQuestionnaireHtml(
  document: QuestionnairePdfDocument,
  fonts: TemplateFonts,
): string {
  const rows = document.rows
    .map(
      (row) => `<section class="row">
        <h2>${escapeHtml(row.label)}</h2>
        <p>${textBlock(row.value)}</p>
        ${row.notice ? `<p class="notice">${escapeHtml(row.notice)}</p>` : ""}
      </section>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${document.locale}" dir="${document.direction}">
  <head>
    <meta charset="utf-8">
    <title>${escapeHtml(document.title)}</title>
    <style>
      @font-face {
        font-family: "Noto Sans";
        src: url("${fonts.sans}") format("woff");
        font-weight: 400;
        font-style: normal;
      }
      @font-face {
        font-family: "Noto Naskh Arabic";
        src: url("${fonts.arabic}") format("woff");
        font-weight: 400;
        font-style: normal;
      }
      @page { margin: 18mm 16mm 20mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        color: #171717;
        font-family: ${document.direction === "rtl" ? '"Noto Naskh Arabic", "Noto Sans"' : '"Noto Sans", "Noto Naskh Arabic"'}, sans-serif;
        font-size: 12pt;
        line-height: 1.55;
      }
      header, footer {
        font-size: 10pt;
        color: #525252;
      }
      header {
        border-bottom: 1px solid #d4d4d4;
        padding-bottom: 8px;
        margin-bottom: 18px;
      }
      h1 { font-size: 18pt; margin: 0 0 16px; }
      .row {
        break-inside: avoid;
        margin: 0 0 14px;
      }
      h2 { font-size: 11pt; margin: 0 0 4px; }
      p { margin: 0; white-space: normal; overflow-wrap: anywhere; }
      .notice { margin-top: 4px; color: #525252; font-size: 10pt; }
      footer {
        margin-top: 24px;
        border-top: 1px solid #d4d4d4;
        padding-top: 8px;
      }
    </style>
  </head>
  <body>
    <header>${escapeHtml(document.header)}</header>
    <h1>${escapeHtml(document.title)}</h1>
    ${rows}
    <footer>${escapeHtml(document.footer)}</footer>
  </body>
</html>`;
}
