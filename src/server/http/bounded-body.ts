export type BoundedBody =
  | { kind: "ok"; text: string; bytes: number }
  | { kind: "too_large" }
  | { kind: "invalid" };

export async function readBoundedBody(request: Request, maxBytes: number): Promise<BoundedBody> {
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader !== null) {
    const length = Number(lengthHeader);
    if (!Number.isFinite(length) || length < 0) return { kind: "invalid" };
    if (length > maxBytes) return { kind: "too_large" };
  }

  const body = request.body;
  if (!body) return { kind: "ok", text: "", bytes: 0 };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel("too_large").catch(() => undefined);
        return { kind: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel("invalid").catch(() => undefined);
    return { kind: "invalid" };
  }

  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { kind: "ok", text: new TextDecoder("utf-8", { fatal: true }).decode(buffer), bytes };
  } catch {
    return { kind: "invalid" };
  }
}
