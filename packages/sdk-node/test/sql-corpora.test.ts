import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { type SqlOperation, sqlDetector } from "../src/detectors/sql.js";
import { extractInputs } from "../src/inputs/extract.js";
import { readCorpora } from "./helpers/corpora.js";
import { mysqlEscape, pgEscape } from "./helpers/sql-escape.js";

function inputsFor(value: string) {
  return extractInputs({
    url: "/",
    headers: {},
    query: { q: value },
  } as unknown as IncomingMessage);
}

function detect(dialect: SqlOperation["dialect"], text: string, value: string): boolean {
  return sqlDetector.check({ kind: "sql", dialect, text }, inputsFor(value)) !== null;
}

const attackFiles = readCorpora("sql/attack");
const benign = readCorpora("sql/benign").flatMap((f) => f.lines);

describe("SQL attack corpus: 100% recall (docs/11)", () => {
  it("has at least 300 attack payloads", () => {
    expect(attackFiles.reduce((n, f) => n + f.lines.length, 0)).toBeGreaterThanOrEqual(300);
  });

  it.each(attackFiles.map((f) => [f.name, f] as const))("%s", (_name, file) => {
    const { template, dialect, encoding } = file.header;
    expect(template && (dialect === "postgres" || dialect === "mysql")).toBeTruthy();
    const missed = file.lines.filter((payload) => {
      const inQuery = encoding === "url" ? decodeURIComponent(payload) : payload;
      const text = (template as string).replace("{{payload}}", inQuery);
      return !detect(dialect as SqlOperation["dialect"], text, payload);
    });
    expect(missed).toEqual([]);
  });
});

const SORT_COLUMNS = /^(?:name|created_at|price|id|email|updated_at)(?: (?:ASC|DESC))?$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;

/** Safe ways real apps put a benign value into SQL. */
function safeQueries(v: string): [SqlOperation["dialect"], string][] {
  const q: [SqlOperation["dialect"], string][] = [
    ["postgres", `SELECT id, name FROM users WHERE name = '${pgEscape(v)}' LIMIT 20`],
    ["postgres", `SELECT * FROM products WHERE name ILIKE '%${pgEscape(v)}%'`],
    ["postgres", "SELECT id, name FROM users WHERE name = $1 AND org_id = $2"],
    ["mysql", `SELECT id, name FROM users WHERE name = '${mysqlEscape(v)}' LIMIT 20`],
    ["mysql", `INSERT INTO notes (body, author) VALUES ('${mysqlEscape(v)}', 'system')`],
    ["mysql", "SELECT * FROM products WHERE name LIKE ? ORDER BY id"],
  ];
  if (NUMBER.test(v))
    q.push(
      ["postgres", `SELECT * FROM products WHERE id = ${v}`],
      ["mysql", `SELECT * FROM t LIMIT ${v}`],
    );
  if (SORT_COLUMNS.test(v)) q.push(["postgres", `SELECT * FROM users ORDER BY ${v}`]);
  return q;
}

/**
 * Query shapes ORMs and query builders generate (Drizzle, Knex, Prisma, Sequelize, TypeORM):
 * quoted identifiers, RETURNING, JSON operators, CTEs, upserts, casts. Values are either bound
 * parameters or escaped literals, as the library would produce them.
 */
function ormQueries(v: string): [SqlOperation["dialect"], string][] {
  const pgJson = pgEscape(JSON.stringify({ tag: v }));
  return [
    ["postgres", 'select "id", "name", "email" from "users" where "users"."email" = $1 limit $2'],
    [
      "postgres",
      `select "users".* from "users" where "name" ilike '%${pgEscape(v)}%' order by "created_at" desc limit 20`,
    ],
    [
      "postgres",
      'SELECT "public"."User"."id", "public"."User"."name" FROM "public"."User" WHERE "public"."User"."name" = $1 OFFSET $2',
    ],
    [
      "postgres",
      `INSERT INTO "notes" ("id","body","createdAt") VALUES (DEFAULT,'${pgEscape(v)}','2026-12-12 10:00:00.000 +00:00') RETURNING "id","body","createdAt"`,
    ],
    ["postgres", `SELECT * FROM "events" WHERE "data" @> '${pgJson}'::jsonb ORDER BY "id" DESC`],
    [
      "postgres",
      `SELECT "e"."id" FROM "events" "e" WHERE "e"."data"->>'tag' = '${pgEscape(v)}' AND "e"."deleted_at" IS NULL`,
    ],
    [
      "postgres",
      "WITH x AS (SELECT $1::text AS v) INSERT INTO tags (name) SELECT v FROM x ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id",
    ],
    [
      "postgres",
      `UPDATE "users" SET "bio" = '${pgEscape(v)}', "updated_at" = now() WHERE "id" = $1`,
    ],
    [
      "postgres",
      'SELECT "User"."id" AS "User_id" FROM "users" "User" WHERE ("User"."name" = $1) LIMIT 10',
    ],
    [
      "mysql",
      `SELECT \`id\`, \`name\` FROM \`users\` AS \`User\` WHERE \`User\`.\`name\` = '${mysqlEscape(v)}' LIMIT 1;`,
    ],
    [
      "mysql",
      `select \`products\`.* from \`products\` where \`name\` like '%${mysqlEscape(v)}%' order by \`id\` asc`,
    ],
    ["mysql", `SELECT * FROM events WHERE JSON_EXTRACT(data, '$.tag') = '${mysqlEscape(v)}'`],
    [
      "mysql",
      `INSERT INTO \`notes\` (\`body\`) VALUES ('${mysqlEscape(v)}') ON DUPLICATE KEY UPDATE \`body\` = VALUES(\`body\`)`,
    ],
    ["mysql", "SELECT `id`, `name` FROM `users` WHERE `org_id` = ? AND `name` IN (?, ?, ?)"],
  ];
}

describe("SQL benign corpus: 0 false positives (docs/11)", () => {
  it("has at least 5000 benign inputs", () => {
    expect(benign.length).toBeGreaterThanOrEqual(5000);
  });

  it("never flags benign inputs used safely", () => {
    const flagged: string[] = [];
    for (const v of benign) {
      for (const [dialect, text] of [...safeQueries(v), ...ormQueries(v)]) {
        if (detect(dialect, text, v)) flagged.push(`${dialect}: ${v}  →  ${text}`);
      }
    }
    expect(flagged).toEqual([]);
  });
});
