import { formatAed } from "../../features/estimates/money.ts";
import type { ProposalDocument } from "../../features/proposals/document.ts";

export type ProposalTemplateFonts = {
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

function chargeRow(line: ProposalDocument["deliverables"][number]): string {
  return `<tr class="proposal-deliverable" data-frequency="${escapeHtml(line.frequency)}" data-party="${escapeHtml(line.party)}">
        <td>${textBlock(line.description)}</td>
        <td>${escapeHtml(line.frequencyLabel)}</td>
        <td>${escapeHtml(line.partyLabel)}</td>
        <td class="price">${escapeHtml(formatAed(line.price))}</td>
      </tr>`;
}

function totalBlock(document: ProposalDocument, party: "effective" | "provider"): string {
  const totals = document.totals.filter((total) => total.party === party);
  if (totals.length === 0) return "";
  const heading = totals[0]?.partyLabel ?? "";
  const rows = totals
    .map(
      (total) =>
        `<p class="proposal-total" data-total-party="${escapeHtml(total.party)}" data-total-frequency="${escapeHtml(total.cadence)}">${escapeHtml(total.cadenceLabel)} · ${escapeHtml(formatAed(total.amount))}</p>`,
    )
    .join("");
  return `<h3>${escapeHtml(heading)}</h3>${rows}`;
}

export function renderProposalHtml(document: ProposalDocument, fonts: ProposalTemplateFonts): string {
  const deliverables = document.deliverables.map((line) => chargeRow(line)).join("");
  const exclusions =
    document.providerCharges.length === 0
      ? `<p>${escapeHtml(document.exclusionsEmpty)}</p>`
      : `<table><tbody>${document.providerCharges.map((line) => chargeRow(line)).join("")}</tbody></table>`;
  const totals = `${totalBlock(document, "effective")}${totalBlock(document, "provider")}`;

  return `<!doctype html>
<html lang="${document.locale}" dir="${document.direction}" data-document="proposal">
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
      header, footer { font-size: 10pt; color: #525252; }
      header { border-bottom: 1px solid #d4d4d4; padding-bottom: 8px; margin-bottom: 18px; }
      h1 { font-size: 18pt; margin: 0 0 16px; }
      h2 { font-size: 11pt; margin: 18px 0 6px; }
      p { margin: 0 0 8px; overflow-wrap: anywhere; }
      table { width: 100%; border-collapse: collapse; }
      td { padding: 6px 0; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
      .price, .proposal-total { font-variant-numeric: tabular-nums; }
      .price { text-align: end; white-space: nowrap; }
      .proposal-block { break-inside: avoid; }
      footer { margin-top: 24px; border-top: 1px solid #d4d4d4; padding-top: 8px; }
    </style>
  </head>
  <body>
    <header>${escapeHtml(document.header)}</header>
    <h1>${escapeHtml(document.title)}</h1>
    <p><strong>${escapeHtml(document.labels.client)}</strong> ${escapeHtml(document.clientName)}</p>
    <p><strong>${escapeHtml(document.labels.reference)}</strong> ${escapeHtml(document.reference)}</p>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.deliverables)}</h2>
      <table>
        <tbody>${deliverables}</tbody>
      </table>
    </section>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.scope)}</h2>
      <p>${textBlock(document.scope)}</p>
    </section>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.timeline)}</h2>
      <p>${escapeHtml(document.timeline)}</p>
    </section>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.exclusions)}</h2>
      ${exclusions}
    </section>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.terms)}</h2>
      <p>${textBlock(document.terms)}</p>
    </section>
    <section class="proposal-block">
      <h2>${escapeHtml(document.labels.totals)}</h2>
      ${totals}
    </section>
    <footer>${escapeHtml(document.footer)}</footer>
  </body>
</html>`;
}
