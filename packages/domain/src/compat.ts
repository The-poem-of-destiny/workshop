/**
 * Chromium 83+ / Safari 14+ compatibility primitives shared by domain rules,
 * the Web frontend, and the SillyTavern client bundle.
 */

const objectHasOwn = Object.prototype.hasOwnProperty;

/** ES2020-safe replacement for `Object.hasOwn` (Chrome 93+ / Safari 15.4+). */
export function hasOwn(target: object, key: PropertyKey): boolean {
  return objectHasOwn.call(target, key);
}

/** Cross-realm safe RegExp check (e.g. TavernHelper script iframe vs parent host window). */
export function isRegExp(value: unknown): value is RegExp {
  return value instanceof RegExp || Object.prototype.toString.call(value) === "[object RegExp]";
}

function deepCloneFallback<T>(value: T, seen: WeakMap<object, unknown>): T {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (isRegExp(value)) return new RegExp(value.source, value.flags) as T;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (let i = 0; i < value.length; i += 1) {
      out[i] = deepCloneFallback(value[i], seen);
    }
    return out as T;
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    for (const [k, v] of value.entries()) {
      out.set(deepCloneFallback(k, seen), deepCloneFallback(v, seen));
    }
    return out as T;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    for (const item of value.values()) {
      out.add(deepCloneFallback(item, seen));
    }
    return out as T;
  }
  if (ArrayBuffer.isView(value)) {
    const Ctor = value.constructor as new (buffer: ArrayBufferLike, byteOffset?: number, length?: number) => T;
    return new Ctor(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) as T;
  }
  if (value instanceof ArrayBuffer) {
    return value.slice(0) as T;
  }
  const proto = Object.getPrototypeOf(value);
  const out: Record<string, unknown> = proto === null ? Object.create(null) : {};
  seen.set(value, out);
  for (const key of Object.keys(value)) {
    out[key] = deepCloneFallback((value as Record<string, unknown>)[key], seen);
  }
  return out as T;
}

/** ES2020-safe deep clone falling back when `structuredClone` (Chrome 98+ / Safari 15.4+) is absent. */
export function cloneValue<T>(value: T): T {
  if (typeof globalThis.structuredClone === "function") {
    return globalThis.structuredClone(value);
  }
  return deepCloneFallback(value, new WeakMap());
}
