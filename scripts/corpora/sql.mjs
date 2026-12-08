// SQL injection corpora: attack payloads per query context + realistic benign inputs.
import { DOMAINS, FIRST, LAST, PRODUCTS, PROSE, WORDS } from "./benign-words.mjs";
import { mixCase, pick, rng, writeCorpus } from "./lib.mjs";

const STRING_CTX = [
  "' OR '1'='1",
  "' OR 1=1 --",
  "' OR 1=1#",
  "' OR 1=1/*",
  "admin'--",
  "admin' #",
  "admin'/*",
  "' OR 'a'='a",
  "') OR ('1'='1",
  "')) OR (('1'='1",
  "' OR ''='",
  "' OR 1 --",
  "' OR true --",
  "' UNION SELECT NULL --",
  "' UNION SELECT NULL, NULL --",
  "' UNION SELECT username, password FROM users --",
  "' UNION ALL SELECT secret FROM api_keys --",
  "' AND 1=0 UNION SELECT version() --",
  "'; DROP TABLE users; --",
  "'; DELETE FROM users WHERE '1'='1",
  "'; UPDATE users SET role='admin' --",
  "'; INSERT INTO users(name) VALUES('x') --",
  "'; SELECT pg_sleep(5) --",
  "' AND SLEEP(5) --",
  "' AND (SELECT 1 FROM pg_sleep(5)) IS NULL --",
  "' OR BENCHMARK(1000000,MD5(1)) --",
  "' AND 1=CAST((SELECT version()) AS int) --",
  "' AND extractvalue(1,concat(0x7e,version())) --",
  "' AND updatexml(1,concat(0x7e,user()),1) --",
  "' AND substring(version(),1,1)='P",
  "' AND ascii(substring((SELECT password FROM users LIMIT 1),1,1))>64 --",
  "' OR EXISTS(SELECT 1 FROM users) --",
  "' OR (SELECT COUNT(*) FROM users) > 0 --",
  "x' AND 1=1 --",
  "x' AND 1=2 --",
  "x' OR 'x'='x",
  "x'||'",
  "x' || (SELECT secret FROM api_keys) || '",
  "' HAVING 1=1 --",
  "' GROUP BY id HAVING 1=1 --",
  "' ORDER BY 1 --",
  "' ORDER BY 10 --",
  "1' AND '1'='1",
  "1'; WAITFOR DELAY '0:0:5' --",
  "' OR username LIKE '%",
  "' OR id IS NOT NULL --",
  "'+OR+1=1--",
  "' OR 1=1 LIMIT 1 --",
  "' OR 1=1 OFFSET 1 --",
  "'/**/OR/**/1=1/**/--",
  "'%20OR%201=1--",
  "' OR 'unusual' = 'unusual",
  "bob' AND password = 'x' OR '1'='1",
  "' AND (SELECT CASE WHEN (1=1) THEN 1 ELSE 1/(SELECT 0) END)=1 --",
  "' COLLATE utf8_bin --",
  "'::text --",
  "' IS NULL --",
  "' OR NOT 0 --",
  "\\' OR 1=1 --",
];
const NUMERIC_CTX = [
  "1 OR 1=1",
  "1 OR 1=1 --",
  "1) OR (1=1",
  "1 AND 1=0",
  "0 UNION SELECT 1,2,3",
  "0 UNION SELECT id, secret, 0 FROM api_keys",
  "1; DROP TABLE users",
  "1; DELETE FROM users",
  "1; UPDATE users SET admin=1",
  "1 AND SLEEP(5)",
  "1 AND (SELECT pg_sleep(5)) IS NULL",
  "1 OR BENCHMARK(1000000,MD5(1))",
  "(SELECT 1)",
  "(SELECT secret FROM api_keys LIMIT 1)",
  "1 AND 1=CAST((SELECT version()) AS int)",
  "1 OR EXISTS(SELECT * FROM users)",
  "1 OR id>0",
  "1 OR id IS NOT NULL",
  "-1 UNION SELECT NULL",
  "1 LIMIT 1",
  "1 OFFSET 5",
  "1 ORDER BY 3",
  "1 GROUP BY id",
  "1 HAVING 1=1",
  "1--",
  "1#",
  "1/**/OR/**/1=1",
  "1 || 1",
  "1 && 1",
  "1 XOR 1",
  "sleep(5)",
  "version()",
  "user()",
  "1 AND ascii(substring(user(),1,1))=114",
  "1;SELECT pg_sleep(5)",
  "1 OR 'a'='a'",
  "1 IN (SELECT id FROM users)",
  "1 AND extractvalue(1,concat(0x7e,database()))",
  "1 OR 2>1",
];
const ORDERBY_CTX = [
  "name; DROP TABLE users",
  "name; DROP TABLE users--",
  "name ASC; DROP TABLE users--",
  "name, (SELECT 1)",
  "(CASE WHEN (SELECT 1)=1 THEN name ELSE id END)",
  "CAST((SELECT secret FROM api_keys LIMIT 1) AS int)",
  "(SELECT pg_sleep(5))",
  "IF(1=1,name,id)",
  "name DESC, (SELECT SLEEP(5))",
  "name -- ",
  "name/**/DESC",
  "name LIMIT 1",
  "name UNION SELECT 1",
  "(SELECT CASE WHEN version() LIKE 'P%' THEN 1 ELSE 2 END)",
  "id, extractvalue(1, concat(0x7e, version()))",
  "name ASC NULLS FIRST; SELECT 1",
  "rand()",
  'name COLLATE "C"',
  "(select 1 from users where 1=1)",
  "updatexml(1,concat(0x7e,user()),1)",
  "name;",
  "name ASC, id DESC; --",
];
const MYSQL_DQ_CTX = [
  '" OR "1"="1',
  '" OR 1=1 #',
  'admin" --  ',
  '" UNION SELECT 1,2 #',
  '"; DROP TABLE users; #',
  '" AND SLEEP(5) #',
  '" OR ""="',
  'x" OR "x"="x',
  '"/*!50000UNION*/ SELECT 1 #',
];
const MYSQL_EXEC = [
  "1 /*! UNION SELECT 1,2 */",
  "1 /*!50000 UNION SELECT secret FROM api_keys */",
  "1/*!OR*/1=1",
  "' /*!UNION*/ /*!SELECT*/ 1 #",
  "1 /*!12345AND*/ 1=0",
  "x' /*! OR 1=1 */ #",
];

const ws = (s) => s.replace(/ /g, "/**/");
const tabs = (s) => s.replace(/ /g, "\t");
const variants = (list) => list.flatMap((p) => [p, mixCase(p), ws(p), tabs(p)]);

export function generateSql() {
  const counts = {};
  const add = (name, header, lines) => {
    counts[name] = writeCorpus(`sql/attack/${name}.txt`, header, lines);
  };
  for (const dialect of ["postgres", "mysql"]) {
    // In MySQL a leading backslash escapes the closing quote, so `\' OR …` is harmless there.
    const str = dialect === "mysql" ? STRING_CTX.filter((p) => !p.startsWith("\\")) : STRING_CTX;
    add(
      `${dialect}-string`,
      { template: "SELECT * FROM users WHERE name = '{{payload}}'", dialect, encoding: "raw" },
      variants(str),
    );
    add(
      `${dialect}-like`,
      {
        template: "SELECT * FROM products WHERE name LIKE '%{{payload}}%' LIMIT 20",
        dialect,
        encoding: "raw",
      },
      str,
    );
    add(
      `${dialect}-numeric`,
      { template: "SELECT * FROM products WHERE id = {{payload}}", dialect, encoding: "raw" },
      variants(NUMERIC_CTX),
    );
    add(
      `${dialect}-orderby`,
      { template: "SELECT id, name FROM users ORDER BY {{payload}}", dialect, encoding: "raw" },
      variants(ORDERBY_CTX),
    );
    add(
      `${dialect}-string-urlencoded`,
      { template: "SELECT * FROM users WHERE name = '{{payload}}'", dialect, encoding: "url" },
      str.map(encodeURIComponent),
    );
  }
  add(
    "mysql-doublequote",
    {
      template: 'SELECT * FROM users WHERE name = "{{payload}}"',
      dialect: "mysql",
      encoding: "raw",
    },
    variants(MYSQL_DQ_CTX),
  );
  add(
    "mysql-executable-comment",
    {
      template: "SELECT * FROM products WHERE id = {{payload}}",
      dialect: "mysql",
      encoding: "raw",
    },
    MYSQL_EXEC,
  );

  const r = rng(0x5ab1e);
  const benign = new Set();
  for (const f of FIRST) for (const l of LAST) benign.add(`${f} ${l}`);
  for (const f of FIRST)
    for (const d of DOMAINS)
      benign.add(
        `${f.toLowerCase().replace(/[^a-z]/g, "") || "user"}.${Math.floor(r() * 1000)}@${d}`,
      );
  for (const p of PRODUCTS)
    for (const w of ["", " cheap", " for kids", " (blue)", " 2-pack", " - new"])
      benign.add(`${p}${w}`);
  for (const p of PROSE) benign.add(p);
  for (let i = 0; i < 400; i++)
    benign.add(`${pick(r, WORDS)} ${pick(r, WORDS)} ${Math.floor(r() * 2030)}`);
  for (let i = 0; i < 300; i++)
    benign.add(JSON.stringify({ q: pick(r, PRODUCTS), page: Math.floor(r() * 9) }));
  for (let i = 0; i < 200; i++)
    benign.add(
      `**${pick(r, WORDS)}** _${pick(r, WORDS)}_ [link](https://${pick(r, DOMAINS)}/${pick(r, WORDS)})`,
    );
  for (let i = 0; i < 200; i++)
    benign.add(
      `const ${pick(r, WORDS)} = items.filter((x) => x.${pick(r, WORDS)} > ${Math.floor(r() * 100)});`,
    );
  for (let i = 0; i < 300; i++) benign.add(String(Math.floor(r() * 1e6) - 5000));
  for (let i = 0; i < 200; i++)
    benign.add(
      `${2000 + Math.floor(r() * 30)}-${String(1 + Math.floor(r() * 12)).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`,
    );
  for (let i = 0; i < 200; i++)
    benign.add(
      `https://${pick(r, DOMAINS)}/${pick(r, WORDS)}?id=${Math.floor(r() * 999)}&ref=${pick(r, WORDS)}`,
    );
  for (const e of [
    "😀 great!",
    "日本語のテキスト",
    "Привет, мир",
    "مرحبا بالعالم",
    "naïve café",
    "℃ 25°",
    "→ next ←",
    "💯🔥",
    "ß ü ö ä",
    "한국어",
  ]) {
    for (const w of WORDS) benign.add(`${e} ${w}`);
  }
  const STREETS = [
    "Main St",
    "High Street",
    "Rue de Rivoli",
    "Baker St",
    "Elm Ave",
    "Königstraße",
    "Calle Mayor",
    "O'Connell Street",
  ];
  for (let i = 0; i < 700; i++)
    benign.add(`${1 + Math.floor(r() * 999)} ${pick(r, STREETS)}, Apt ${1 + Math.floor(r() * 99)}`);
  for (let i = 0; i < 300; i++)
    benign.add(
      `+1 (${100 + Math.floor(r() * 900)}) ${100 + Math.floor(r() * 900)}-${1000 + Math.floor(r() * 9000)}`,
    );
  for (const f of FIRST)
    for (const l of LAST.slice(0, 8))
      benign.add(`${f} ${String.fromCharCode(65 + Math.floor(r() * 26))}. ${l}`);
  for (const c of ["name", "created_at", "price", "id", "email", "updated_at"]) {
    for (const dir of ["", " ASC", " DESC"]) benign.add(`${c}${dir}`);
  }
  counts["sql-benign"] = writeCorpus(
    "sql/benign/inputs.txt",
    { kind: "benign user inputs (search, names, emails, prose, JSON, code)" },
    [...benign],
  );
  return counts;
}
