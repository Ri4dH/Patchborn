import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND } from "@patchborn/shared";
import { originals } from "../util/originals.js";
import type { SignedSdkConfig } from "./verify.js";

/**
 * Last good signed config on disk for fast cold starts (docs/04 §Config poller). The file
 * is re-verified on load, so tampering only falls back to defaults.
 */
export class ConfigCache {
  readonly file: string;

  constructor(token: string, dir: string = tmpdir()) {
    const id = createHash("sha256").update(token).digest("hex").slice(0, 16);
    this.file = join(dir, `${BRAND.name.toLowerCase()}-${id}.json`);
  }

  /** Sync read; called once at startup only. */
  load(): unknown {
    try {
      if (!originals.existsSync(this.file)) return null;
      return JSON.parse(originals.readFileSync(this.file, "utf8")) as unknown;
    } catch {
      return null;
    }
  }

  async save(signed: SignedSdkConfig): Promise<void> {
    const tmp = `${this.file}.${process.pid}.tmp`;
    await originals.writeFile(tmp, JSON.stringify(signed), { mode: 0o600 });
    await originals.rename(tmp, this.file);
  }
}
