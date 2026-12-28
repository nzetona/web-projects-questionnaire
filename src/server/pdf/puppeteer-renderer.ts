import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Browser } from "puppeteer-core";
import type { ProposalDocument } from "../../features/proposals/document.ts";
import type { PdfRenderer } from "./renderer.ts";
import { renderProposalHtml } from "./proposal-template.ts";
import { createRenderSlot, runBounded, type Closable } from "./render-slot.ts";
import { renderQuestionnaireHtml, type TemplateFonts } from "./template.ts";
import type { QuestionnairePdfDocument } from "./document.ts";

const renderSlot = createRenderSlot(2, 8);
const RENDER_TIMEOUT_MS = 20_000;
const CLEANUP_MS = 2_000;

type OwnedBrowser = Browser & Closable;

async function fontUrl(packageName: string, fileName: string): Promise<string> {
  const filePath = path.join(process.cwd(), "node_modules", packageName, "files", fileName);
  const bytes = await readFile(filePath);
  return `data:font/woff;base64,${bytes.toString("base64")}`;
}

let cachedFonts: Promise<TemplateFonts> | null = null;

export function questionnaireFonts(): Promise<TemplateFonts> {
  if (!cachedFonts) {
    cachedFonts = Promise.all([
      fontUrl("@fontsource/noto-sans", "noto-sans-latin-400-normal.woff"),
      fontUrl("@fontsource/noto-naskh-arabic", "noto-naskh-arabic-arabic-400-normal.woff"),
    ])
      .then(([sans, arabic]) => ({ sans, arabic }))
      .catch((error: unknown) => {
        cachedFonts = null;
        throw error;
      });
  }
  return cachedFonts;
}

async function launchBrowser(): Promise<Browser> {
  if (process.env.VERCEL) {
    const [{ default: chromium }, { default: puppeteerCore }] = await Promise.all([
      import("@sparticuz/chromium"),
      import("puppeteer-core"),
    ]);
    chromium.setGraphicsMode = false;
    const browser = await puppeteerCore.launch({
      args: chromium.args,
      executablePath: await chromium.executablePath(),
      headless: true,
    });
    return browser;
  }
  const { default: puppeteer } = await import("puppeteer");
  return puppeteer.launch({ headless: true });
}

function ownedBrowser(browser: Browser): OwnedBrowser {
  const owned = browser as OwnedBrowser;
  owned.forceClose = () => {
    browser.process()?.kill("SIGKILL");
  };
  owned.waitStopped = () =>
    new Promise<void>((resolve) => {
      const proc = browser.process();
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) {
        resolve();
        return;
      }
      proc.once("exit", () => resolve());
    });
  return owned;
}

export class PuppeteerPdfRenderer implements PdfRenderer {
  async render(html: string): Promise<Uint8Array> {
    return runBounded({
      slot: renderSlot,
      timeoutMs: RENDER_TIMEOUT_MS,
      cleanupMs: CLEANUP_MS,
      start: async () => ownedBrowser(await launchBrowser()),
      run: async (browser) => {
        const page = await browser.newPage();
        try {
          await page.setContent(html, { waitUntil: "load", timeout: 15_000 });
          return await page.pdf({
            format: "A4",
            printBackground: true,
            preferCSSPageSize: true,
          });
        } finally {
          await page.close();
        }
      },
    });
  }
}

export async function renderQuestionnairePdf(
  document: QuestionnairePdfDocument,
  renderer: PdfRenderer = new PuppeteerPdfRenderer(),
): Promise<Uint8Array> {
  const html = renderQuestionnaireHtml(document, await questionnaireFonts());
  return renderer.render(html);
}

export async function renderProposalPdf(
  document: ProposalDocument,
  renderer: PdfRenderer = new PuppeteerPdfRenderer(),
): Promise<Uint8Array> {
  const html = renderProposalHtml(document, await questionnaireFonts());
  return renderer.render(html);
}
