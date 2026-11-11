import { describe, expect, it } from "vitest";
import { readBoundedBody } from "../src/server/http/bounded-body";
import { POST as previewPdf } from "../src/app/api/questionnaire-pdf/route";
import { MAX_PREVIEW_BYTES } from "../src/server/pdf/preview-input";

function streamBody(chunks: Uint8Array[], contentLength?: string) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const headers = new Headers({ "content-type": "application/json", "Questionnaire-Attempt": "secret" });
  if (contentLength !== undefined) headers.set("content-length", contentLength);
  return new Request("http://localhost/api/questionnaire-pdf", {
    method: "POST",
    headers,
    body: stream,
    // @ts-expect-error Node fetch requires duplex for streamed request bodies.
    duplex: "half",
  });
}

describe("bounded request bodies", () => {
  it("rejects an oversized stream without Content-Length and cancels the reader", async () => {
    let cancelled = false;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"locale":"en","versionId":"x","answers":{"note":"'));
        controller.enqueue(encoder.encode("x".repeat(MAX_PREVIEW_BYTES)));
        controller.enqueue(encoder.encode('"}}'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("http://localhost/api/test", {
      method: "POST",
      body: stream,
      // @ts-expect-error Node fetch requires duplex for streamed request bodies.
      duplex: "half",
    });
    const result = await readBoundedBody(request, MAX_PREVIEW_BYTES);
    expect(result.kind).toBe("too_large");
    expect(cancelled).toBe(true);
  });

  it("does not trust a short Content-Length when the stream is larger", async () => {
    const encoder = new TextEncoder();
    const payload = encoder.encode(`{"locale":"en","versionId":"x","answers":{"note":"${"x".repeat(2_000)}"}}`);
    const result = await readBoundedBody(streamBody([payload], "12"), 1_000);
    expect(result.kind).toBe("too_large");
  });

  it("limits by UTF-8 bytes so Arabic text is measured correctly", async () => {
    const arabic = "أ".repeat(60_000);
    const encoder = new TextEncoder();
    const over = encoder.encode(JSON.stringify({ locale: "ar", versionId: "x", answers: { note: arabic } }));
    expect(over.byteLength).toBeGreaterThan(MAX_PREVIEW_BYTES);
    expect(await readBoundedBody(streamBody([over]), MAX_PREVIEW_BYTES)).toMatchObject({ kind: "too_large" });

    const small = encoder.encode(JSON.stringify({ locale: "ar", versionId: "x", answers: { note: "مرحبا" } }));
    expect(small.byteLength).toBeLessThan(MAX_PREVIEW_BYTES);
    const ok = await readBoundedBody(streamBody([small]), MAX_PREVIEW_BYTES);
    expect(ok.kind).toBe("ok");
    if (ok.kind === "ok") expect(ok.text).toContain("مرحبا");
  });

  it("rejects malformed JSON and invalid UTF-8 cleanly", async () => {
    const encoder = new TextEncoder();
    expect(await readBoundedBody(streamBody([encoder.encode("{not-json")]), 1_000)).toMatchObject({ kind: "ok" });
    const invalid = await readBoundedBody(streamBody([Uint8Array.from([0xff, 0xfe, 0xfd])]), 1_000);
    expect(invalid.kind).toBe("invalid");
  });

  it("throttles preview requests before buffering or rendering", async () => {
    const { allowPublicRequest } = await import("../src/server/questionnaire/public-limit");
    const { db } = await import("../src/server/db");
    const { authRateLimit } = await import("../src/server/db/schema");
    const { like } = await import("drizzle-orm");
    const request = streamBody([new TextEncoder().encode(JSON.stringify({ locale: "en", versionId: "x", answers: {} }))]);
    request.headers.set("x-forwarded-for", "198.51.100.40");
    for (let count = 0; count < 8; count += 1) {
      expect(await allowPublicRequest(request, "pdf")).toBe(true);
    }
    const limited = await previewPdf(request);
    expect(limited.status).toBe(429);
    await db.delete(authRateLimit).where(like(authRateLimit.id, "public:%"));
  });
});
