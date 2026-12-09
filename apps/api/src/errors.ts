import { NotFoundError, VersionConflictError } from "@patchborn/db";
import type { ApiErrorBody, ApiErrorCode } from "@patchborn/shared/schemas";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

const STATUS: Record<ApiErrorCode, number> = {
  invalid_token: 401,
  forbidden: 403,
  not_found: 404,
  version_conflict: 409,
  state_conflict: 409,
  plan_limit: 402,
  payload_too_large: 413,
  validation_failed: 422,
  rate_limited: 429,
  internal: 500,
};

/** An error with an API error code (docs/10 §Error codes). */
export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

function body(
  code: ApiErrorCode,
  message: string,
  requestId: string,
  issues?: ApiErrorBody["error"]["issues"],
): ApiErrorBody {
  return { error: { code, message, requestId, ...(issues ? { issues } : {}) } };
}

/** Maps every thrown error to the API error body; never leaks internals for 500s. */
export function errorHandler(
  err: FastifyError | Error,
  req: FastifyRequest,
  reply: FastifyReply,
): void {
  const id = req.id;
  if (err instanceof ApiError) {
    if (err.retryAfterSec !== undefined)
      void reply.header("retry-after", String(err.retryAfterSec));
    void reply.status(STATUS[err.code]).send(body(err.code, err.message, id));
    return;
  }
  if (err instanceof ZodError) {
    const issues = err.issues.slice(0, 50).map((i) => ({
      path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)),
      message: i.message,
    }));
    void reply.status(422).send(body("validation_failed", "request failed validation", id, issues));
    return;
  }
  if (err instanceof VersionConflictError) {
    void reply
      .status(409)
      .send(body("version_conflict", "the resource changed; reload and retry", id));
    return;
  }
  if (err instanceof NotFoundError) {
    void reply.status(404).send(body("not_found", "not found", id));
    return;
  }
  const status = (err as FastifyError).statusCode;
  if (status === 413) {
    void reply.status(413).send(body("payload_too_large", "payload too large", id));
    return;
  }
  if (status !== undefined && status >= 400 && status < 500) {
    void reply.status(422).send(body("validation_failed", err.message, id));
    return;
  }
  req.log.error({ err }, "unhandled error");
  void reply.status(500).send(body("internal", "internal error", id));
}
