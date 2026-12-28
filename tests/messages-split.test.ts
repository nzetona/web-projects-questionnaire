import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import arForm from "../src/messages/form/ar.json";
import enForm from "../src/messages/form/en.json";
import arStaff from "../src/messages/ar.json";
import enStaff from "../src/messages/en.json";

describe("message bundle split", () => {
  it("keeps public form bundles isolated from staff translations", () => {
    expect(Object.keys(enForm)).toEqual(["form"]);
    expect(Object.keys(arForm)).toEqual(["form"]);
    expect(Object.keys(enForm.form).sort()).toEqual(Object.keys(arForm.form).sort());

    expect(Object.keys(enStaff)).toEqual(["staff"]);
    expect(Object.keys(arStaff)).toEqual(["staff"]);
    expect(Object.keys(enStaff.staff).sort()).toEqual(Object.keys(arStaff.staff).sort());

    const enFormBytes = statSync(path.join(process.cwd(), "src/messages/form/en.json")).size;
    const arFormBytes = statSync(path.join(process.cwd(), "src/messages/form/ar.json")).size;
    expect(enFormBytes).toBeLessThan(6 * 1024);
    expect(arFormBytes).toBeLessThan(6 * 1024);

    const chromeSource = readFileSync(
      path.join(process.cwd(), "src/features/questionnaire/chrome.tsx"),
      "utf8",
    );
    expect(chromeSource).toContain("@/messages/form/en.json");
    expect(chromeSource).toContain("@/messages/form/ar.json");
    expect(chromeSource).not.toContain("@/messages/en.json");
    expect(chromeSource).not.toContain("@/messages/ar.json");
  });
});
