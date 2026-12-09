import { readFile } from "node:fs/promises";
import path from "node:path";
import { guard } from "../_lib.js";

export const dynamic = "force-dynamic";
export function GET(request) {
  const name = new URL(request.url).searchParams.get("name");
  return guard(
    async () =>
      new Response(
        await readFile(path.join(process.cwd(), "..", "fixtures", "files", name), "utf8"),
      ),
  );
}
