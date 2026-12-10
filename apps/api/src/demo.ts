import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createApp,
  createSdkToken,
  type Db,
  getAppSettings,
  linkRepository,
  listApps,
  listMyMemberships,
  recordAutoFixConsent,
  schema,
  updateAppSettings,
  withOrg,
  withSystem,
  withUser,
} from "@patchborn/db";
import { DEMO_LOGIN } from "@patchborn/shared";
import { eq } from "drizzle-orm";
import type { createAuth } from "./auth.js";
import { generateSigningKey } from "./signing.js";

/**
 * Demo mode (`DEMO_MODE=true`, docker compose): a local, single-user instance that works
 * without any account or API key (ADR-0033). Never expose a demo instance: its user and
 * password are public and its secrets are generated at boot.
 */
export const DEMO = {
  ...DEMO_LOGIN,
  name: "Demo",
  appName: "vulnerable-express",
  repo: "demo/vulnerable-express",
} as const;

/** Fills secrets a demo needs and the operator did not set; returns the generated public key. */
export function demoEnvDefaults(env: NodeJS.ProcessEnv): { publicKeyBase64: string | null } {
  if (env.DEMO_MODE !== "true") return { publicKeyBase64: null };
  env.IP_SALT_SECRET ||= randomBytes(32).toString("hex");
  env.BETTER_AUTH_SECRET ||= randomBytes(32).toString("hex");
  env.AUTH_ALLOW_PASSWORD = "true";
  if (env.CONFIG_SIGNING_KEY) return { publicKeyBase64: null };
  const key = generateSigningKey();
  env.CONFIG_SIGNING_KEY = key.privatePem;
  env.CONFIG_SIGNING_KID = "demo";
  return { publicKeyBase64: key.publicKeyBase64 };
}

/**
 * Creates (or reuses) the demo user, org, app and a linked demo repository with auto-fix on
 * and consent recorded, issues a fresh SDK token, and writes the token and the config
 * public key for the example app to `dir`.
 */
export async function bootstrapDemo(
  db: Db,
  auth: ReturnType<typeof createAuth>,
  dir: string,
  publicKey: { kid: string; base64: string },
): Promise<void> {
  try {
    await auth.api.signUpEmail({
      body: { email: DEMO.email, password: DEMO.password, name: DEMO.name },
    });
  } catch {
    // already signed up on an earlier boot
  }
  const [user] = await withSystem(db, (tx) =>
    tx.select().from(schema.users).where(eq(schema.users.email, DEMO.email)),
  );
  if (!user) throw new Error("demo user could not be created");
  const [membership] = await withUser(db, user.id, (tx) => listMyMemberships(tx, user.id));
  if (!membership) throw new Error("demo user has no organization");
  const scope = { orgId: membership.orgId, userId: user.id };
  const token = await withOrg(db, scope, async (tx) => {
    let app = (await listApps(tx)).find((a) => a.name === DEMO.appName);
    let environmentId: string;
    if (!app) {
      const created = await createApp(tx, {
        orgId: scope.orgId,
        name: DEMO.appName,
        framework: "express",
        environments: ["production"],
      });
      app = created.app;
      environmentId = (created.environments[0] as { id: string }).id;
    } else {
      const [env] = await tx
        .select()
        .from(schema.environments)
        .where(eq(schema.environments.appId, app.id));
      environmentId = env?.id as string;
    }
    // a demo "repository": the worker serves the example app's own source (DemoGitHubApp)
    await linkRepository(tx, app.id, {
      installationId: 1,
      fullName: DEMO.repo,
      defaultBranch: "main",
    });
    const { modes } = await getAppSettings(tx, app.id);
    await updateAppSettings(tx, app.id, {
      autoFix: true,
      maxConcurrentFixes: 5, // one per demo attack, so every recorded fix shows up at once
      modes: {
        ...modes,
        sql_injection: "block",
        shell_injection: "block",
        path_traversal: "block",
        ssrf: "block",
      },
    });
    await recordAutoFixConsent(tx, app.id, user.id, new Date());
    return (await createSdkToken(tx, { orgId: scope.orgId, environmentId, kind: "test" })).token;
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "sdk-token"), token, { mode: 0o644 });
  writeFileSync(join(dir, "config-public-key"), `${publicKey.kid}:${publicKey.base64}`, {
    mode: 0o644,
  });
}
