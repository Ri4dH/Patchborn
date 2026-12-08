# ADR-0007: Shell detector judges whole shell words

- Status: accepted
- Date: 2026-12-08

## Context
docs/05 gives per-quote rules for shell input ("inside single quotes and contains no `'`
→ safe", "unquoted: detect if it contains any of ``;|&<>()$`\n*?[]{}~`"). The required
property "correctly escaped input is never flagged" fails with these rules: the standard
escape for an apostrophe inside single quotes is `'\''`, so the input `x'` is quoted as
`'x'\'''` and appears verbatim across the closing quote. The occurrence touches a quote,
yet the command's structure is unchanged.

## Decision
The detector (`packages/sdk-node/src/detectors/shell.ts`) lexes the command and checks the
tokens the occurrence covers:
1. Any **operator, comment, unquoted whitespace** → `SHELL_METACHAR`; any
   **substitution** (`$(…)`, backticks, `${…}`, `$VAR`) → `SHELL_SUBSTITUTION`.
2. Inside **double quotes**, the covered part must not contain `$(`, a backtick or `${`.
3. In **unquoted** parts, the covered text must not contain glob/brace/tilde characters
   (`*?[]{}~`).
4. Otherwise the input stays inside one shell word and adds no expansion → safe, even if
   it touches quote characters. Breaking out of quotes always needs whitespace, an operator
   or a substitution to do harm, and those are caught by rule 1.
5. An input that is exactly one whole word and starts with `-` → `ARG_INJECTION`
   (`medium`), as docs/05 specifies.
Plain words (`^[\w.,:@%+=/-]+$`, not starting with `-`) skip lexing entirely.

## Consequences
- All docs/05 vectors and the shell corpora pass; escaped input (single and double
  quotes) is never flagged (property test).
- An input that only unbalances quotes (syntax error, no injection) is not flagged.
