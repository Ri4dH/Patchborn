import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Verifies `X-Hub-Signature-256` over the raw body (constant-time). */
export function verifyWebhookSignature(
  secret: string,
  rawBody: Buffer | string,
  header: string | undefined,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`,
  );
  const got = Buffer.from(header);
  return got.length === expected.length && timingSafeEqual(got, expected);
}

const Repo = z.object({ full_name: z.string(), default_branch: z.string().optional() });

/** Payload fields Patchborn uses, per event (docs/06 §Webhooks). Unknown fields are ignored. */
export const WebhookPayloads = {
  installation: z.object({ action: z.string(), installation: z.object({ id: z.number().int() }) }),
  installation_repositories: z.object({
    action: z.string(),
    installation: z.object({ id: z.number().int() }),
    repositories_removed: z.array(z.object({ full_name: z.string() })).default([]),
  }),
  pull_request: z.object({
    action: z.string(),
    pull_request: z.object({
      number: z.number().int(),
      merged: z.boolean().nullable().optional(),
      merge_commit_sha: z.string().nullable().optional(),
      head: z.object({ ref: z.string() }),
      base: z.object({ ref: z.string() }),
    }),
    repository: Repo,
  }),
  push: z.object({ ref: z.string(), after: z.string(), repository: Repo }),
} as const;
export type WebhookEvent = keyof typeof WebhookPayloads;
