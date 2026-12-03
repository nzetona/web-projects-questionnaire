import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { BlobNotFoundError, del, get, put } from "@vercel/blob";

export interface ProposalStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  read(key: string): Promise<Uint8Array | null>;
  remove(key: string): Promise<void>;
}

const legacyKey = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;
const uniqueKey = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/;

export function proposalStorageKey(submissionId: string, revisionId: string, objectId = randomUUID()): string {
  return `${submissionId}/${revisionId}/${objectId}.pdf`;
}

function resolveKey(root: string, key: string): string | null {
  if (!legacyKey.test(key) && !uniqueKey.test(key)) return null;
  const directory = path.resolve(root);
  const file = path.resolve(directory, key);
  if (file !== path.join(directory, key)) return null;
  return file;
}

function blobToken(): string {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  return token;
}

export function blobProposalStorage(): ProposalStorage {
  return {
    async put(key, bytes) {
      if (!uniqueKey.test(key)) throw new Error("Invalid proposal storage key");
      await put(key, Buffer.from(bytes), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: "application/pdf",
        token: blobToken(),
      });
    },
    async read(key) {
      if (!legacyKey.test(key) && !uniqueKey.test(key)) return null;
      try {
        const result = await get(key, { access: "private", token: blobToken() });
        if (!result || result.statusCode !== 200 || !result.stream) return null;
        return new Uint8Array(await new Response(result.stream).arrayBuffer());
      } catch (error) {
        if (error instanceof BlobNotFoundError) return null;
        throw error;
      }
    },
    async remove(key) {
      if (!uniqueKey.test(key)) return;
      try {
        await del(key, { token: blobToken() });
      } catch (error) {
        if (error instanceof BlobNotFoundError) return;
        throw error;
      }
    },
  };
}

export function proposalStorage(): ProposalStorage {
  if (process.env.BLOB_READ_WRITE_TOKEN) return blobProposalStorage();
  return localProposalStorage();
}

export function localProposalStorage(
  root = process.env.PROPOSAL_STORAGE_DIR || path.join(process.cwd(), "storage", "proposals"),
): ProposalStorage {
  return {
    async put(key, bytes) {
      const file = uniqueKey.test(key) ? resolveKey(root, key) : null;
      if (!file) throw new Error("Invalid proposal storage key");
      await mkdir(/*turbopackIgnore: true*/ path.dirname(file), { recursive: true });
      await writeFile(/*turbopackIgnore: true*/ file, bytes, { flag: "wx" });
    },
    async read(key) {
      const file = resolveKey(root, key);
      if (!file) return null;
      try {
        return await readFile(/*turbopackIgnore: true*/ file);
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      }
    },
    async remove(key) {
      const file = uniqueKey.test(key) ? resolveKey(root, key) : null;
      if (!file) return;
      await rm(/*turbopackIgnore: true*/ file, { force: true });
    },
  };
}
