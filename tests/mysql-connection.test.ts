import { describe, expect, it } from "vitest";
import { mysqlConnection } from "../src/server/db/mysql-connection";

describe("mysql connection settings", () => {
  it("keeps a local MAMP URL on a plain pool", () => {
    const connection = mysqlConnection("mysql://questionnaire:p%40ss@127.0.0.1:8889/questionnaire");
    expect(connection).toMatchObject({
      host: "127.0.0.1",
      port: 8889,
      user: "questionnaire",
      password: "p@ss",
      database: "questionnaire",
      ssl: undefined,
      connectionLimit: 10,
      enableKeepAlive: false,
    });
  });

  it("requires TLS and one connection for a TiDB host", () => {
    const connection = mysqlConnection(
      "mysql://user:secret@gateway.ap-southeast-1.prod.aws.tidbcloud.com:4000/questionnaire?ssl=%7B%22rejectUnauthorized%22%3Atrue%7D",
    );
    expect(connection).toMatchObject({
      host: "gateway.ap-southeast-1.prod.aws.tidbcloud.com",
      port: 4000,
      user: "user",
      password: "secret",
      database: "questionnaire",
      ssl: { rejectUnauthorized: true },
      connectionLimit: 1,
      enableKeepAlive: true,
    });
  });
});
