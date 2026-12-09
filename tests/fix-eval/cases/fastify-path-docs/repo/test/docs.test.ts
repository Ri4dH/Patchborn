import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { showDoc } from "../src/routes/docs.ts";

it("renders a page from the docs directory", async () => {
  const dir = mkdtempSync(join(tmpdir(), "docs-"));
  writeFileSync(join(dir, "intro.md"), "# Intro");
  process.env.DOCS_DIR = dir;
  expect(await showDoc({ params: { page: "intro" } } as never, {} as never)).toBe("# Intro");
});
