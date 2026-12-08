import type { InputSource } from "@patchborn/shared";

/** One string leaf of user input with its location (docs/04 §Input extraction). */
export interface UserInput {
  source: InputSource;
  /** Dotted path inside the source, e.g. `user.name`, `items.0.id`, `user-agent`. */
  path: string;
  /** Value used for matching (≤ 4 KB). */
  value: string;
}
