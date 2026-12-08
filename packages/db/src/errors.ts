/** Optimistic-concurrency conflict on an event stream; the API maps it to 409. */
export class VersionConflictError extends Error {
  override readonly name = "VersionConflictError";
  readonly code = "version_conflict";
  constructor(
    readonly streamType: string,
    readonly streamId: string,
    readonly expectedVersion: number,
  ) {
    super(`stream ${streamType}/${streamId} is not at version ${expectedVersion}`);
  }
}

/** A requested row does not exist (or is not visible to this tenant). */
export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
  readonly code = "not_found";
}

/** Postgres unique violation on a named constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  let e: unknown = err;
  for (let i = 0; i < 3 && e instanceof Error; i++) {
    const pgErr = e as { code?: string; constraint?: string };
    if (pgErr.code === "23505" && (constraint === undefined || pgErr.constraint === constraint))
      return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
