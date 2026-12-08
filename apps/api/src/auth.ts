import type { IncomingHttpHeaders } from "node:http";
import { createOrg, type Db, schema, withOrg } from "@patchborn/db";
import { newId, ulid } from "@patchborn/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";

export interface AuthOptions {
  db: Db;
  /** ≥ 32 random chars; signs session cookies. */
  secret: string;
  /** Public origin users see (the dashboard, which proxies /api/* to this API; ADR-0012). */
  baseURL: string;
  github: { clientId: string; clientSecret: string } | null;
  /** Email + password sign-in: tests and local development only, never production. */
  allowPassword: boolean;
}

/**
 * Better Auth with GitHub OAuth (docs/03). Users, sessions and accounts live in the auth
 * tables (owner role, not tenant data). A personal org is created at sign-up so the user
 * lands on "create your first app" (docs/02 F1).
 */
export function createAuth(o: AuthOptions) {
  return betterAuth({
    database: drizzleAdapter(o.db, {
      provider: "pg",
      usePlural: true,
      schema: {
        users: schema.users,
        sessions: schema.sessions,
        accounts: schema.accounts,
        verifications: schema.verifications,
      },
    }),
    secret: o.secret,
    baseURL: o.baseURL,
    basePath: "/api/auth",
    trustedOrigins: [o.baseURL],
    emailAndPassword: { enabled: o.allowPassword },
    socialProviders: o.github
      ? { github: { clientId: o.github.clientId, clientSecret: o.github.clientSecret } }
      : {},
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    advanced: {
      useSecureCookies: o.baseURL.startsWith("https://"),
      database: { generateId: ({ model }) => (model === "user" ? newId("usr") : ulid()) },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const orgId = newId("org");
            await withOrg(o.db, { orgId, userId: user.id }, (tx) =>
              createOrg(tx, {
                orgId,
                name: `${user.name || user.email.split("@")[0] || "My"}'s org`,
                userId: user.id,
              }),
            );
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Who is calling the dashboard API. */
export interface SessionUser {
  userId: string;
  email: string;
  /** When the session was created (fresh-session checks for admin actions). */
  sessionCreatedAt: Date;
}

/** Resolves the session from request headers (Better Auth in production, a fake in tests). */
export interface SessionResolver {
  resolve(headers: IncomingHttpHeaders): Promise<SessionUser | null>;
}

export class BetterAuthSessions implements SessionResolver {
  constructor(private readonly auth: Auth) {}

  async resolve(headers: IncomingHttpHeaders): Promise<SessionUser | null> {
    const s = await this.auth.api.getSession({ headers: fromNodeHeaders(headers) });
    return s
      ? { userId: s.user.id, email: s.user.email, sessionCreatedAt: new Date(s.session.createdAt) }
      : null;
  }
}
