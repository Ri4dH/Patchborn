import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../lib/diff";

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
 keep
-old
+new
diff --git a/test/a.test.ts b/test/a.test.ts
new file mode 100644
--- /dev/null
+++ b/test/a.test.ts
@@ -0,0 +1 @@
+it("x", () => {});
`;

describe("parseUnifiedDiff", () => {
  it("splits files and classifies lines without the git headers", () => {
    const files = parseUnifiedDiff(PATCH);
    expect(files.map((f) => [f.path, f.added, f.removed])).toEqual([
      ["src/a.ts", 1, 1],
      ["test/a.test.ts", 1, 0],
    ]);
    expect(files[0]?.lines.map((l) => l.kind)).toEqual(["hunk", "context", "del", "add"]);
  });

  it("returns nothing for text that is not a diff", () => {
    expect(parseUnifiedDiff("<script>alert(1)</script>")).toEqual([]);
  });
});
