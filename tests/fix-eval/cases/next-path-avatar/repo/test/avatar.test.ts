import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { GET } from "../app/api/avatar/route.ts";

it("serves a user's avatar", async () => {
  const dir = mkdtempSync(join(tmpdir(), "avatars-"));
  writeFileSync(join(dir, "ada.png"), "PNGDATA");
  process.env.AVATAR_DIR = dir;
  const res = await GET(new Request("http://localhost/api/avatar?user=ada"));
  expect(await res.text()).toBe("PNGDATA");
});
