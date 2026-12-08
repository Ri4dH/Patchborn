/**
 * Function patching helpers. Wrappers keep the original's `name`, `length` and own
 * properties (e.g. `util.promisify.custom` on `child_process.exec`) and are marked so a
 * second SDK copy (dual CJS/ESM package) never double-wraps.
 */

const ORIGINAL = Symbol.for("patchborn.original");

/** Any callable, as seen by a wrapper. Concrete functions are cast to this at patch sites. */
export type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

/** Returns the unwrapped original of a patched function (or the function itself). */
export function unwrap<F extends AnyFunction>(fn: F): F {
  const original = (fn as unknown as Record<symbol, unknown>)[ORIGINAL];
  return typeof original === "function" ? (original as F) : fn;
}

/** True if `fn` is a Patchborn wrapper. */
export function isWrapped(fn: unknown): boolean {
  return typeof fn === "function" && ORIGINAL in fn;
}

/** Copies identity-relevant properties from `original` to `wrapper` and marks it. */
export function inheritIdentity<F extends AnyFunction>(wrapper: F, original: F): F {
  for (const key of Reflect.ownKeys(original)) {
    if (
      key === "length" ||
      key === "name" ||
      key === "prototype" ||
      key === "arguments" ||
      key === "caller"
    ) {
      continue;
    }
    if (Object.hasOwn(wrapper, key)) continue;
    const desc = Object.getOwnPropertyDescriptor(original, key);
    if (desc) Object.defineProperty(wrapper, key, desc);
  }
  Object.defineProperty(wrapper, "name", { value: original.name, configurable: true });
  Object.defineProperty(wrapper, "length", { value: original.length, configurable: true });
  if (Object.hasOwn(original, "prototype")) {
    Object.defineProperty(wrapper, "prototype", {
      value: (original as { prototype: unknown }).prototype,
      writable: true,
    });
  }
  Object.defineProperty(wrapper, ORIGINAL, { value: original, enumerable: false });
  return wrapper;
}

/**
 * Replaces `target[name]` with `factory(original)`. Returns false (and changes nothing) if
 * the property is not a function or is already wrapped.
 */
export function wrapMethod<T extends object>(
  target: T,
  name: string,
  factory: (original: AnyFunction) => AnyFunction,
): boolean {
  const record = target as Record<string, unknown>;
  const original = record[name];
  if (typeof original !== "function" || isWrapped(original)) return false;
  const fn = original as AnyFunction;
  const wrapper = inheritIdentity(factory(fn), fn);
  const desc = Object.getOwnPropertyDescriptor(target, name);
  if (desc === undefined) {
    // inherited method: define an own property shadowing it
    Object.defineProperty(target, name, {
      value: wrapper,
      writable: true,
      enumerable: false,
      configurable: true,
    });
    return true;
  }
  if (desc.get || desc.set) return false; // accessors are never patched
  if (!desc.configurable && !desc.writable) return false;
  if (desc.configurable) {
    Object.defineProperty(target, name, { ...desc, value: wrapper });
  } else {
    record[name] = wrapper;
  }
  return true;
}
