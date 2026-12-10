# Managed Agents definitions

Version-controlled agent and environment configs for the fix pipeline (docs/07), synced
with the Anthropic CLI (`ant` ≥ 1.30) — never created from application code.

```bash
ant auth login                      # or set ANTHROPIC_API_KEY for the Patchborn workspace
scripts/agents-apply.sh             # dry run: prints the plan, changes nothing
scripts/agents-apply.sh --yes       # apply; writes/updates claude-lock.json
```

Then pin the versions the worker uses (deliberate rollouts, docs/07):

```bash
node scripts/agents-env.mjs         # prints FIXER_AGENT_ID/VERSION, VERIFIER_…, FIX_ENVIRONMENT_ID
```

and set those in the worker's secrets. Changing a prompt = edit the file, re-apply (new
version), run the fix-agent eval (`tests/fix-eval`), then bump the pinned version.

`claude-lock.json` records your organization and workspace ids, so it is gitignored in this
public repository. Commit it in your own deployment repository.
