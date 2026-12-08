import { type Db, listMyMemberships, withUser } from "@patchborn/db";
import type { FastifyRequest } from "fastify";
import type { SessionResolver } from "../auth.js";
import { ApiError } from "../errors.js";

/** Authenticated dashboard principal: user + selected org + role. */
export interface DashboardPrincipal {
  userId: string;
  email: string;
  orgId: string;
  role: "owner" | "admin" | "member";
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Resolves the session and org for a dashboard request (docs/06 §Dashboard API). Mutations
 * must come from the dashboard origin (CSRF, docs/09); the org comes from `x-org-id` or the
 * user's first membership and must be one the user belongs to.
 */
export async function dashboardPrincipal(
  req: FastifyRequest,
  db: Db,
  sessions: SessionResolver,
  dashboardOrigin: string,
): Promise<DashboardPrincipal> {
  if (!SAFE_METHODS.has(req.method)) {
    const origin = req.headers.origin;
    if (origin !== dashboardOrigin)
      throw new ApiError("forbidden", "cross-origin request rejected");
  }
  const user = await sessions.resolve(req.headers);
  if (!user) throw new ApiError("invalid_token", "sign in required");
  const memberships = await withUser(db, user.userId, (tx) => listMyMemberships(tx, user.userId));
  const wanted =
    typeof req.headers["x-org-id"] === "string" ? req.headers["x-org-id"] : memberships[0]?.orgId;
  const m = memberships.find((x) => x.orgId === wanted);
  if (!m) throw new ApiError("forbidden", "not a member of this organization");
  return {
    userId: user.userId,
    email: user.email,
    orgId: m.orgId,
    role: m.role as DashboardPrincipal["role"],
  };
}

/** Throws 403 unless the principal is an owner or admin. */
export function requireAdmin(p: DashboardPrincipal): void {
  if (p.role !== "owner" && p.role !== "admin")
    throw new ApiError("forbidden", "admin role required");
}
