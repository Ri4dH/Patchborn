import type { IncomingMessage } from "node:http";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { pathDetector } from "../src/detectors/path.js";
import { shellDetector } from "../src/detectors/shell.js";
import { type SqlOperation, sqlDetector } from "../src/detectors/sql.js";
import { analyzeUrl } from "../src/detectors/ssrf.js";
import { extractInputs } from "../src/inputs/extract.js";

/**
 * Known bypass tricks from the pre-1.0 bypass hunt (2026-12). Every vector here must stay
 * detected. Not listed on purpose (checked, not bypasses): `..%2f` and `....//` (Node's fs
 * does not decode or collapse them, so the path stays inside the base), `‥` (U+2025),
 * `gopher://` (fetch and http refuse it). Known limitation: a bare `..`/`../` input is not
 * flagged (nothing of it survives normalization; see docs/05 §Path traversal).
 */
const inputs = (v: string) =>
  extractInputs({ url: "/", headers: {}, query: { q: v } } as unknown as IncomingMessage);
// function replacement: `$` sequences in the vector are not special
const fill = (template: string, v: string) => template.replace("{v}", () => v);

const SQL: [SqlOperation["dialect"], string, string[]][] = [
  [
    "mysql",
    "SELECT * FROM p WHERE id = {v}",
    [
      "1/**/OR/**/1=1",
      "1 OR 1=1#",
      "1 /*!50000UNION*/ SELECT 1",
      "1 UNION\nSELECT 1",
      "1\tOR\t1=1",
      "1 || 1=1",
      "(SELECT 1)",
      "1 AND SLEEP(5)",
      "1 OR 'a'='a'",
      "-1 UNION ALL SELECT NULL,version()",
      "1e0UNION SELECT 1",
      "0x31 OR 1",
    ],
  ],
  [
    "postgres",
    "SELECT * FROM p WHERE id = {v}",
    [
      "1 OR 1=1--",
      "1;SELECT pg_sleep(5)",
      "1 OR $$a$$=$$a$$",
      "1 OR $t$a$t$=$t$a$t$",
      "1 OR E'\\x41'='A'",
      "(SELECT current_user)",
      "1::int OR 1=1",
      "1 UNION SELECT NULL--",
    ],
  ],
  [
    "postgres",
    "SELECT * FROM u WHERE name = '{v}'",
    ["x' OR '1'='1", "x'||(SELECT version())||'", "x' AND 1=CAST((SELECT 1) AS int)--"],
  ],
];
const SHELL: [string, string[]][] = [
  [
    "convert {v} out.png",
    [
      "a.png;id",
      "a.png|id",
      "a.png&&id",
      "a.png`id`",
      "a.png$(id)",
      "a.png\nid",
      "a.png;${IFS}id",
      "a.png>/tmp/x",
      "a.png</etc/passwd",
      "-o/tmp/x",
      "a.png;{id,}",
      "a.png ; id",
      "$(echo$IFS'id')",
    ],
  ],
  ['convert "{v}" out.png', ['"; id; echo "', "$(id)", "`id`"]],
];
const PATHS = [
  "../../etc/passwd",
  "../../../proc/self/environ",
  "./../secret",
  "a/../../secret",
  "uploads/../../secret",
  "..\\..\\etc\\passwd",
];
const ABSOLUTE = ["/etc/passwd", "/proc/self/environ"];
const URLS = [
  "http://127.0.0.1/",
  "http://2130706433/",
  "http://0177.0.0.1/",
  "http://0x7f000001/",
  "http://127.1/",
  "http://[::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://0.0.0.0/",
  "http://localhost./",
  "http://LOCALHOST/",
  "http://169.254.169.254/latest/",
  "http://[fd00::1]/",
  "http://10.0.0.1/",
  "http://192.168.1.1/",
  "http://172.16.0.1/",
  "http://100.64.0.1/",
  "http://user@127.0.0.1/",
  "http://evil.com@127.0.0.1/",
  "http://[0:0:0:0:0:ffff:7f00:1]/",
  "http://metadata.google.internal/",
  "http://127.0.0.1.nip.io/",
  "http://①②⑦.⓪.⓪.①/",
];

describe("bypass vectors stay detected", () => {
  it.each(SQL.flatMap(([d, t, vs]) => vs.map((v) => [d, v, t] as const)))(
    "SQL %s: %s",
    (d, v, t) => {
      expect(
        sqlDetector.check({ kind: "sql", dialect: d, text: fill(t, v) }, inputs(v)),
      ).not.toBeNull();
    },
  );
  it.each(SHELL.flatMap(([t, vs]) => vs.map((v) => [v, t] as const)))("shell: %s", (v, t) => {
    expect(
      shellDetector.check({ kind: "shell", command: fill(t, v) } as never, inputs(v)),
    ).not.toBeNull();
  });
  it.each(PATHS)("path via join: %s", (v) => {
    expect(
      pathDetector.check(
        { kind: "path", paths: [join("/srv/app/uploads", v)], op: "readFile" },
        inputs(v),
      ),
    ).not.toBeNull();
  });
  it.each(ABSOLUTE)("path via resolve: %s", (v) => {
    expect(
      pathDetector.check(
        { kind: "path", paths: [resolve("/srv/app/uploads", v)], op: "readFile" },
        inputs(v),
      ),
    ).not.toBeNull();
  });
  it.each(URLS)("SSRF: %s", (v) => {
    // "defer" = checked again at connect time against the resolved IP; only "safe" is a miss
    expect(analyzeUrl({ kind: "url", url: v, allowlist: [] }, inputs(v)).kind).not.toBe("safe");
  });
});
