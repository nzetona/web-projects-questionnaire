import { describe, expect, it } from "vitest";
import { assertIsolatedDatabase, mysqlTarget, sameDatabase } from "../src/server/db/isolation";

describe("test database isolation", () => {
  it("normalizes loopback and uppercase hostnames", () => {
    expect(mysqlTarget("mysql://u:p@LOCALHOST:3306/app_test")).toEqual({
      host: "localhost",
      port: "3306",
      database: "app_test",
    });
    expect(mysqlTarget("mysql://u:p@127.0.0.1:8889/app_test")).toEqual({
      host: "localhost",
      port: "8889",
      database: "app_test",
    });
    expect(mysqlTarget("mysql://u:p@[::1]:8889/app_test")).toEqual({
      host: "localhost",
      port: "8889",
      database: "app_test",
    });
    expect(
      sameDatabase(
        mysqlTarget("mysql://u:p@127.0.0.1:8889/questionnaire"),
        mysqlTarget("mysql://u:p@localhost:8889/questionnaire"),
      ),
    ).toBe(true);
    expect(
      sameDatabase(
        mysqlTarget("mysql://u:p@[::1]:8889/questionnaire"),
        mysqlTarget("mysql://u:p@LOCALHOST:8889/questionnaire"),
      ),
    ).toBe(true);
  });

  it("refuses the application database and a database whose name does not end in _test", () => {
    const application = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire";
    const isolated = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire_test";
    expect(sameDatabase(mysqlTarget(application), mysqlTarget(isolated))).toBe(false);
    const previousDatabase = process.env.DATABASE_URL;
    const previousTest = process.env.TEST_DATABASE_URL;
    const previousApplication = process.env.APPLICATION_DATABASE_URL;
    try {
      process.env.TEST_DATABASE_URL = isolated;
      process.env.APPLICATION_DATABASE_URL = application;
      expect(() => assertIsolatedDatabase(application)).toThrow(/TEST_DATABASE_URL|application database/);
      expect(() =>
        assertIsolatedDatabase("mysql://questionnaire:secret@localhost:8889/questionnaire_test"),
      ).not.toThrow();
      process.env.APPLICATION_DATABASE_URL = "mysql://questionnaire:secret@[::1]:8889/questionnaire_test";
      expect(() => assertIsolatedDatabase(isolated)).toThrow(/application database/);
      const copy = "mysql://questionnaire:secret@127.0.0.1:8889/questionnaire_copy";
      process.env.TEST_DATABASE_URL = copy;
      expect(() => assertIsolatedDatabase(copy)).toThrow(/_test/);
    } finally {
      process.env.DATABASE_URL = previousDatabase;
      process.env.TEST_DATABASE_URL = previousTest;
      process.env.APPLICATION_DATABASE_URL = previousApplication;
    }
  });

  it("enforces isolation when NODE_ENV is test even without VITEST", () => {
    const env = process.env as Record<string, string | undefined>;
    const previousVitest = env.VITEST;
    const previousNodeEnv = env.NODE_ENV;
    const previousTest = env.TEST_DATABASE_URL;
    const previousApplication = env.APPLICATION_DATABASE_URL;
    try {
      delete env.VITEST;
      env.NODE_ENV = "test";
      env.TEST_DATABASE_URL = "mysql://u:p@127.0.0.1:8889/app_test";
      env.APPLICATION_DATABASE_URL = "mysql://u:p@localhost:8889/app_test";
      expect(() => assertIsolatedDatabase("mysql://u:p@[::1]:8889/app_test")).toThrow(
        /application database/,
      );
    } finally {
      if (previousVitest === undefined) delete env.VITEST;
      else env.VITEST = previousVitest;
      if (previousNodeEnv === undefined) delete env.NODE_ENV;
      else env.NODE_ENV = previousNodeEnv;
      if (previousTest === undefined) delete env.TEST_DATABASE_URL;
      else env.TEST_DATABASE_URL = previousTest;
      if (previousApplication === undefined) delete env.APPLICATION_DATABASE_URL;
      else env.APPLICATION_DATABASE_URL = previousApplication;
    }
  });
});
