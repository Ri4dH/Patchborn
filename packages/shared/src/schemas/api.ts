import { z } from "zod";

export const API_ERROR_CODES = [
  "invalid_token",
  "forbidden",
  "not_found",
  "version_conflict",
  "state_conflict",
  "plan_limit",
  "payload_too_large",
  "validation_failed",
  "rate_limited",
  "internal",
] as const;
export const ApiErrorCode = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof ApiErrorCode>;

/** Error body for every API error response (docs/10 §Error codes). */
export const ApiErrorBody = z.object({
  error: z.object({
    code: ApiErrorCode,
    message: z.string(),
    requestId: z.string(),
    /** Present for 422 validation_failed. */
    issues: z
      .array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }))
      .optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
