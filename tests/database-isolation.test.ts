import { describe, expect, it } from "vitest";
import { assertIsolatedDatabase, mysqlTarget, sameDatabase } from "../src/server/db/isolation";

describe("test database isolation", () => {
  it("refuses the application database and a database whose name does not end in _test", () => {
    const application = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire";
    const isolated = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire_test";
    expect(sameDatabase(mysqlTarget(application), mysqlTarget(isolated))).toBe(false);
    const previousDatabase = process.env.DATABASE_URL;
    const previousTest = process.env.TEST_DATABASE_URL;
    const previousApplication = process.env.APPLICATION_DATABASE_URL;
    process.env.TEST_DATABASE_URL = isolated;
    process.env.APPLICATION_DATABASE_URL = application;
    expect(() => assertIsolatedDatabase(application)).toThrow(/TEST_DATABASE_URL|application database/);
    const copy = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire_copy";
    process.env.TEST_DATABASE_URL = copy;
    expect(() => assertIsolatedDatabase(copy)).toThrow(/_test/);
    process.env.DATABASE_URL = previousDatabase;
    process.env.TEST_DATABASE_URL = previousTest;
    process.env.APPLICATION_DATABASE_URL = previousApplication;
  });
});
