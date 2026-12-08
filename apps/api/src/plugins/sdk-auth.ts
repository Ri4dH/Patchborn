import { createHash } from "node:crypto";
import { type Db, lookupSdkToken, type TokenPrincipal, withAnonymous } from "@patchborn/db";
import { isSdkToken } from "@patchborn/shared";
import type { FastifyRequest } from "fastify";
import { ApiError } from "../errors.js";

const TTL_MS = 60_000;

/**
 * SDK token authentication (docs/06 §SDK endpoints). Lookups are cached for 60 s by token
 * hash, so a revoked token stops working within a minute.
 */
export class SdkAuth {
  private readonly cache = new Map<string, { principal: TokenPrincipal | null; until: number }>();

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  async authenticate(req: FastifyRequest): Promise<TokenPrincipal> {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!isSdkToken(token)) throw new ApiError("invalid_token", "missing or malformed SDK token");
    const key = createHash("sha256").update(token).digest("hex");
    const t = this.now();
    const hit = this.cache.get(key);
    let principal: TokenPrincipal | null;
    if (hit && hit.until > t) principal = hit.principal;
    else {
      principal = await withAnonymous(this.db, (tx) => lookupSdkToken(tx, token));
      this.cache.set(key, { principal, until: t + TTL_MS });
      if (this.cache.size > 10_000) this.cache.clear();
    }
    if (!principal) throw new ApiError("invalid_token", "unknown or revoked SDK token");
    return principal;
  }
}
