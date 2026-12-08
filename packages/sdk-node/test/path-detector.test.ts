import { describe, expect, it } from "vitest";
import { pathDetector } from "../src/detectors/path.js";

const check = (path: string, value: string, paths?: string[]) =>
  pathDetector.check({ kind: "path", paths: paths ?? [path], op: "readFile" }, [
    { source: "query", path: "name", value },
  ]);

describe("path detector: docs/05 vectors", () => {
  it.each<[string, string, false | string, string?]>([
    ["/app/uploads/cat.png", "cat.png", false],
    ["/app/uploads/../../etc/passwd", "../../etc/passwd", "PATH_ESCAPE", "critical"],
    ["/etc/passwd", "/etc/passwd", "PATH_ABSOLUTE", "critical"],
    ["/app/uploads/a/../../secret", "a/../../secret", "PATH_ESCAPE", "high"],
    ["/app/uploads/report..pdf", "report..pdf", false],
    // path.join / path.resolve normalize the ".." away
    ["/app/private/canary.txt", "../private/canary.txt", "PATH_ESCAPE", "high"],
    ["/home/app/.env", "../../.env", "PATH_ESCAPE", "critical"],
    ["/app/uploads/x\u0000.png", "x\u0000.png", "PATH_NUL"],
    ["C:\\app\\uploads\\..\\..\\win.ini", "..\\..\\win.ini", "PATH_ESCAPE"],
    ["/app/uploads/etc/passwd", "/etc/passwd", false], // joined under the base: harmless
    ["/app/uploads/2024/report.pdf", "2024/report.pdf", false],
    ["/app/uploads/..", "..", "PATH_ESCAPE"],
    ["/home/u/.ssh/id_rsa", "/home/u/.ssh/id_rsa", "PATH_ABSOLUTE", "critical"],
  ])("%s  ←  %s", (path, value, reason, severity) => {
    const r = check(path, value);
    if (reason === false) expect(r).toBeNull();
    else {
      expect(r?.reason).toBe(reason);
      if (severity) expect(r?.severity).toBe(severity);
    }
  });

  it("checks both paths of copy/rename", () => {
    expect(
      check("", "../../etc/cron.d/x", ["/app/uploads/a.txt", "/app/uploads/../../etc/cron.d/x"])
        ?.reason,
    ).toBe("PATH_ESCAPE");
  });

  it("does not match an unrelated tail", () => {
    expect(check("/app/uploads/logo.png", "../../etc/passwd")).toBeNull();
  });
});
