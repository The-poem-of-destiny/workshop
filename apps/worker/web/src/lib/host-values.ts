import { hasOwn } from "@workshop/domain";
import { isRecord } from "./isRecord";

type Guard<T> = (value: unknown) => value is T;

export const text = (value: unknown) => typeof value === "string";
export const bool = (value: unknown) => typeof value === "boolean";

export function optional<T>(check: Guard<T>): Guard<T | undefined> {
  return (value): value is T | undefined => value === undefined || check(value);
}

export function nullable<T>(check: Guard<T>): Guard<T | null> {
  return (value): value is T | null => value === null || check(value);
}

export function list<T>(check: Guard<T>, max = Infinity): Guard<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.length <= max && value.every(check);
}

export function member<T extends string>(values: Record<T, true>): Guard<T> {
  return (value): value is T => text(value) && hasOwn(values, value);
}

export function shape<T>(fields: { [K in keyof T]-?: Guard<T[K]> }): Guard<T> {
  const checks = Object.entries<Guard<unknown>>(fields);
  return (value): value is T => isRecord(value) && checks.every(([name, check]) => check(value[name]));
}

export const strings = list(text);
export const maybeText = optional(text);
export const nullableText = nullable(text);
