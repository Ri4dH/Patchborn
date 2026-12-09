import type { DetectorId } from "@patchborn/shared";

/** Fix playbooks (docs/07 §Fix playbooks): the safe pattern the agent must use. */
export const PLAYBOOKS: Record<DetectorId, string> = {
  sql_injection: `# Playbook: SQL injection

## Values (WHERE, INSERT, UPDATE)
Use parameterized queries: \`$1, $2\` placeholders for \`pg\`, \`?\` for \`mysql2\`, or the ORM's
bound parameters. Pass user input only in the values array. Never build SQL with template
strings or concatenation, and never escape by hand.

## Identifiers (ORDER BY, column or table names)
Identifiers cannot be parameters. Map user input through an explicit allowlist object
(\`const SORTS = { name: "name", created: "created_at" } as const\`) and fall back to a default
for anything else. Use \`pg-format\`'s \`%I\` only if it is already a dependency.

## Test
Replay the recorded payload against the vulnerable route or function and assert the query
no longer changes structure (e.g. the request succeeds with default ordering or returns 400,
and no extra statement runs). \`@patchborn/testing\`'s \`recordDetections\` can assert zero
detections.
`,
  shell_injection: `# Playbook: Shell injection

Replace \`exec\` / \`execSync\` / \`shell: true\` with \`execFile\` or \`spawn\` and an argument
array, so no shell parses user input. Validate arguments against an allowlist or a strict
regex. Put \`--\` before user-supplied positional arguments so they cannot become options.

## Test
Replay the recorded payload; assert the command is not executed with extra commands (e.g.
the marker output is absent) and that valid input still works.
`,
  path_traversal: `# Playbook: Path traversal

\`\`\`ts
const base = path.resolve(UPLOAD_DIR);
const p = path.resolve(base, input);
if (p !== base && !p.startsWith(base + path.sep)) throw new Error("invalid path");
\`\`\`
Reject absolute input and NUL bytes. Prefer looking files up by ID instead of by name.

## Test
Replay the recorded payload; assert a 400/404 and that the file outside the base directory
is not read. Keep a test for a valid file name.
`,
  ssrf: `# Playbook: Server-side request forgery

Parse the URL with \`new URL()\`; enforce an \`https:\` (or \`http:\`) scheme and a host allowlist
from configuration. Disable redirects (\`redirect: "manual"\` / \`"error"\`) or re-validate every
hop. Never fetch a user-supplied host directly.

## Test
Replay the recorded payload (an internal / metadata address); assert the request is refused
without an outbound call, and that an allowlisted URL still works.
`,
  nosql_injection: `# Playbook: NoSQL injection (MongoDB)

User input reached a query filter as an *object* with \`$\` operators (e.g. \`{"$ne": null}\`),
so an attacker can change what the query matches. Make every value that comes from the
request a scalar of the expected type before it goes into a filter:
\`String(req.body.email)\`, \`Number(req.query.page)\`, or validate with a schema (zod/joi) that
rejects objects. Never pass \`req.body\` / \`req.query\` (or parts of them) as a filter or update
directly. Never build \`$where\` / \`$function\` / \`$accumulator\` from user input. If the app
needs user-chosen operators, map them through an allowlist (\`{ gt: "$gt" }\`) on the server.

## Test
Replay the recorded payload as the same request field (an object such as
\`{"$ne": null}\`); assert the query matches nothing it should not (or the request is
rejected), and that a normal scalar value still works.
`,
  prompt_injection: `# Playbook: Prompt injection (tool-using AI feature)

Request text that tries to give the model new instructions reached a model call that can use
tools. You cannot make the model ignore such text reliably, so make the tools safe:
- Authorize every tool call on the server with the *requesting user's* permissions; the
  model is never an authorization boundary. A tool must not do anything the user could not
  do directly.
- Validate tool arguments against an allowlist / schema; reject anything else.
- Require explicit user confirmation for destructive or money-moving tools.
- Keep user text out of the system prompt; pass it as user content, clearly delimited.
- Do not let tool results or user text trigger outbound requests to arbitrary hosts.

## Test
Replay the recorded message; assert that the tool the attacker tried to drive is not
executed with elevated rights (it is refused or requires confirmation), and that a
normal message still works.
`,
};
