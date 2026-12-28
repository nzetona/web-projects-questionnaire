import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("email-worker script env loading", () => {
  it("runs cleanly when .env.local does not exist", () => {
    const sandbox = mkdtempSync(path.join(tmpdir(), "email-worker-no-env-"));
    try {
      const scriptsDir = path.join(sandbox, "scripts");
      mkdirSync(scriptsDir);
      copyFileSync(path.resolve("package.json"), path.join(sandbox, "package.json"));
      copyFileSync(path.resolve("scripts/email-worker.mts"), path.join(scriptsDir, "email-worker.mts"));
      symlinkSync(path.resolve("src"), path.join(sandbox, "src"), "dir");
      symlinkSync(path.resolve("node_modules"), path.join(sandbox, "node_modules"), "dir");

      const output = execFileSync(
        process.execPath,
        ["--disable-warning=ExperimentalWarning", "--experimental-strip-types", path.join(scriptsDir, "email-worker.mts")],
        {
          cwd: sandbox,
          env: {
            ...process.env,
            NODE_ENV: "production",
            VITEST: "",
            DATABASE_URL: process.env.DATABASE_URL ?? "mysql://user:pass@127.0.0.1:3306/unused",
            EMAIL_MODE: "disabled",
          },
          encoding: "utf8",
        },
      );
      expect(output).toContain("Email is disabled.");
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
