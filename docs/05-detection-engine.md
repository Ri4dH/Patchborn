# 05 — Detection Engine

All detectors live in `packages/sdk-node/src/detectors/` and are **pure functions**:

```ts
interface Detector<Op> {
  id: DetectorId;                                   // "sql_injection" | "shell_injection" | ...
  check(op: Op, inputs: readonly UserInput[]): DetectionResult | null;
}
```

They have no I/O, no globals, and are exhaustively tested with corpora (§11). The
`@patchborn/testing` package re-uses them as the oracle for replay tests.

## Core principle: "user input changed the structure"

Benign apps put user input **inside a single value slot** (a string literal, a number, a
filename, a hostname from an allowlist). An attack makes user input **cross a boundary**
(close a quote, add a keyword, start a new command, walk out of a directory, point a
request at an internal host).

Every detector follows the same shape:

1. **Fast filter:** does any input string appear verbatim in the operation?
   (`op.includes(value)`, min length 1, skip if the value is empty). If no → `null`.
   Properly escaped/parameterized input usually does not appear verbatim, so safe code
   exits here.
2. **Structural check:** tokenize the operation; check whether each occurrence of the
   input is contained in exactly one "value" token.
3. **Noise filter:** ignore occurrences that are a single harmless token (e.g. the input
   `"select"` matching a keyword, or `"5"` matching a number).

`DetectionResult` contains `detector`, `severity`, `confidence`, `input` (source, path,
value), `operationSnippet` (redacted window ±80 chars around the occurrence), `reason`
(machine code, e.g. `SQL_TOKEN_SPAN`, `SHELL_METACHAR`, `PATH_ESCAPE`, `SSRF_PRIVATE_IP`).

---

## SQL injection

### Lexers
`lexers/sql-postgres.ts` and `lexers/sql-mysql.ts` produce tokens with `[start, end)`
spans:

`keyword_or_identifier | quoted_identifier | string | number | operator | punctuation
| comment | placeholder | whitespace | unknown`

Postgres specifics: `'…'` with `''` escape; `E'…'` with backslash escapes; dollar-quoted
`$tag$…$tag$`; `"identifier"`; `--` and nested `/* */` comments; `$1` placeholders;
`::` casts.

MySQL specifics: `'…'` and `"…"` strings with backslash escapes and doubled quotes;
`` `identifier` ``; `#`, `-- ` and `/* */` comments (including `/*! … */` executable
comments → treat as **code**, not comment); `?` placeholders.

Lexers must never throw; unknown bytes become `unknown` tokens.

### Algorithm
```
for each input u where text.includes(u.value):
  for each occurrence [s, e) of u.value in text (max 5 occurrences):
    covering = tokens overlapping [s, e) excluding whitespace
    if covering.length == 1:
      t = covering[0]
      if t.type in {string, quoted_identifier} and s > t.start and e < t.end: safe
         # strictly inside the literal: did not touch the quotes
      if t.type in {number, keyword_or_identifier} and s == t.start and e == t.end
         and u.value matches /^[\w.$-]+$/: safe     # single bare value token
    if covering includes a comment token or a string token boundary
       or covering.length > 1: → DETECT (reason SQL_TOKEN_SPAN, severity critical)
```
Confidence `high` when the occurrence contains a quote, comment marker, `;`, or a SQL
keyword token; `medium` otherwise.

### Test vectors (minimum; full corpora in `tests/corpora/sql/`)
| Query (built by concatenation) | Input | Expected |
|---|---|---|
| `SELECT * FROM users WHERE name = 'bob'` | `bob` | safe |
| `SELECT * FROM users WHERE name = 'O''Brien'` | `O'Brien` (escaped, not verbatim) | safe |
| `SELECT * FROM users WHERE name = '' OR 1=1 --'` | `' OR 1=1 --` | **detect** |
| `SELECT * FROM users WHERE id = 1 OR 1=1` | `1 OR 1=1` | **detect** |
| `SELECT * FROM users WHERE id = 42` | `42` | safe |
| `SELECT * FROM t ORDER BY name` | `name` | safe (single identifier) |
| `SELECT * FROM t ORDER BY name; DROP TABLE t` | `name; DROP TABLE t` | **detect** |
| `SELECT * FROM t WHERE a = $1` | anything | safe (not verbatim) |
| `SELECT * FROM t WHERE note = $$hi$$` | `hi` | safe |
| `SELECT 1 /*! UNION SELECT pw */` (mysql) | `UNION SELECT pw` | **detect** |
| `SELECT * FROM users` | `users` | safe (coincidental identifier) |

---

## Shell injection

### Lexer (`lexers/posix-shell.ts`)
Tokens: `word` (with quote-state segments), `operator` (`; | & && || > >> < << ( ) \n`),
`substitution` (`$(…)`, `` `…` ``, `${…}`, `$VAR`), `comment` (`#` at word start),
`whitespace`.

### Algorithm
- Occurrence spans more than one word or touches an operator / substitution → detect.
- Occurrence within one word:
  - Inside single quotes and contains no `'` → safe.
  - Inside double quotes: detect if it contains `$(`, `` ` ``, `${`, or unescaped `"`.
  - Unquoted: detect if it contains any of `` ;|&<>()$`\n*?[]{}~ `` or whitespace,
    or starts with `-` and is a whole word (argument injection → `medium` confidence).
- Severity `critical`.

### Test vectors
| Command | Input | Expected |
|---|---|---|
| `convert img.png out.jpg` | `img.png` | safe |
| `convert img.png; rm -rf / out.jpg` | `img.png; rm -rf /` | **detect** |
| `ping -c 1 '8.8.8.8'` | `8.8.8.8` | safe |
| `ping -c 1 $(whoami)` | `$(whoami)` | **detect** |
| `git log "--author=$(id)"` | `--author=$(id)` | **detect** |
| `ls 'a'\''b'` | `a'\''b` (not verbatim) | safe |
| `tar -czf out.tgz --checkpoint-action=exec=sh` | `--checkpoint-action=exec=sh` | **detect** (medium) |

---

## Path traversal

Operation: absolute or relative path string (Buffers decoded as UTF-8; `URL` objects
converted with `fileURLToPath`).

Detect when an input occurrence in the path:
1. contains a `..` path segment (`../`, `..\`, trailing `..`), **or**
2. contains a NUL byte, **or**
3. is itself an absolute path (`/…`, `C:\…`, `\\server\…`) and the operation path starts
   with it (user controls the whole path).

Severity `critical` if the resolved path matches the sensitive list (`/etc/passwd`,
`/etc/shadow`, `/proc/self/environ`, `**/.env*`, `**/.ssh/**`, `**/.aws/**`,
`**/.git/config`, `**/id_rsa*`), else `high`.

Noise filter: inputs that are a single safe filename segment (`/^[\w.-]+$/` and not `..`)
are always safe.

| Path | Input | Expected |
|---|---|---|
| `/app/uploads/cat.png` | `cat.png` | safe |
| `/app/uploads/../../etc/passwd` | `../../etc/passwd` | **detect (critical)** |
| `/etc/passwd` | `/etc/passwd` | **detect (critical)** |
| `/app/uploads/a%2F..%2F..%2Fsecret` (decoded variant) | `a/../../secret` | **detect** |
| `/app/uploads/report..pdf` | `report..pdf` | safe (not a segment) |

---

**Known limitation: a bare `..`.** An input made only of `..` segments (`..`, `../`,
`../..`) leaves nothing of itself in the normalized path, so the detector cannot tell whether
that input reached a given `fs` call, and does not flag it. Flagging it would block every file
operation in a request that carries `?x=..`, including the app's own template and module
reads. The reach is limited: it names the base folder's ancestors themselves, never a file in
them (a file name in the input is matched as usual). Apps that pass user input to
`readdir`, `rm` or `stat` should still validate it. Checked bypass vectors:
`packages/sdk-node/test/bypass-vectors.test.ts`.

## SSRF

### At request creation
Parse the URL with WHATWG `URL` (normalizes decimal/octal/hex IP forms, IPv6, IDNA).
The host is **user-influenced** if any input:
- equals or contains the parsed hostname (case-insensitive), or
- is a full URL whose parsed hostname equals the request hostname, or
- forms the URL prefix up to and including the host (`input` is `"http://evil"` etc.).

If user-influenced and the hostname is an IP literal → check immediately. If it is a name
→ defer to the connect-time guard (§04). Hosts in `config.ssrfAllowlist` are skipped.

### Private / forbidden ranges
IPv4: `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12,
192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/4, 240.0.0.0/4`.
IPv6: `::/128, ::1/128, fc00::/7, fe80::/10, ::ffff:0:0/96` (check the embedded IPv4),
`64:ff9b::/96` (embedded IPv4), `fd00:ec2::254`.
Names: `localhost`, `*.localhost`, `metadata.google.internal`, `metadata`.

Severity `critical` for cloud-metadata addresses (`169.254.169.254`, `fd00:ec2::254`,
`metadata.google.internal`), else `high`.

| Request URL | Input | Resolution | Expected |
|---|---|---|---|
| `https://api.stripe.com/v1` | none | — | safe (not user-influenced) |
| `http://169.254.169.254/latest/meta-data` | full URL | literal | **detect (critical)** |
| `http://2130706433/` | full URL | → 127.0.0.1 | **detect** |
| `https://img.example.com/a.png` | `https://img.example.com/a.png` | public IP | safe |
| `http://rebind.attacker.test/` | full URL | → 10.0.0.5 at connect | **detect** |
| `https://hooks.partner.com/x` (allowlisted) | full URL | — | safe |

---

## Argument injection (M6.5, monitor-only, ADR-0030)
`execFile`/`spawn` **without** a shell cannot be shell-injected, but a request value can
still become an *option* (`git log --output=/tmp/x`, `ssh -oProxyCommand=…`,
`tar --checkpoint-action=exec=…`) or choose the program. Reported as `shell_injection` /
`ARG_INJECTION` when the value starts with `-` (negative numbers excepted) and lands
before any `--`, or equals the program name; known command-running options rate `high`.
Never blocks (`MONITOR_ONLY_REASONS`), not even through a virtual patch.

## Later detectors (design notes only)

- **NoSQL (MongoDB): implemented in M6.3 (ADR-0028).** Request values that are *objects*
  with `$` keys (`{"password": {"$ne": null}}`, qs `?a[$ne]=x`, JSON text parsed by the
  app) are collected per request. A `mongodb` Collection call (find, findOne, count*,
  distinct, update*, replaceOne, delete*, findOneAnd*, aggregate `$match`) whose filter or
  update contains one, by reference or canonical JSON, is `NOSQL_OPERATOR`. Request text
  inside `$where` / `$function` / `$accumulator` is `NOSQL_WHERE`. Operator objects the app
  builds from scalar input are never flagged.
- **Prototype pollution:** inputs with `__proto__`, `constructor.prototype` paths when
  merged by known deep-merge utilities; monitor-only.
- **Prompt injection (AI features): implemented in M6.4 (ADR-0029), monitor-only.** Hook `@anthropic-ai/sdk` and `openai` create calls;
  when user input flows into a request that also defines tools, flag known injection
  patterns; send sampled, redacted cases to an offline cloud classifier. Monitor-only.

## Adding a detector — checklist
1. Pure function + lexer (if needed) with ≥ 30 attack and ≥ 100 benign vectors.
2. Property test: parameterized / escaped usage is never flagged.
3. Sink wrapper(s) with fail-open tests.
4. Fix-agent playbook entry (`docs/07` §Fix playbooks).
5. Benchmarks within budget.
