// Free-form messages, filenames and stack frames can contain private content.
const names = [
  "Error",
  "TypeError",
  "SyntaxError",
  "RangeError",
  "ReferenceError",
  "URIError",
  "SecurityError",
  "QuotaExceededError",
  "AbortError",
  "NetworkError",
  "NotSupportedError",
];
export function knownErrorName(value: unknown): value is string {
  return typeof value === "string" && names.includes(value);
}

export function validCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 99999999;
}

export function errorLocation(reason: unknown) {
  const result = { name: "Error", line: 0, column: 0 };
  try {
    if (!reason || typeof reason !== "object") return result;
    const { name, stack } = reason as { name?: unknown; stack?: unknown };
    if (knownErrorName(name)) result.name = name;
    if (typeof stack === "string") {
      const match = /\n[^\n]*?:(\d{1,8}):(\d{1,8})\)?(?:\n|$)/.exec(stack.slice(0, 4096));
      if (match) {
        result.line = Number(match[1]);
        result.column = Number(match[2]);
      }
    }
  } catch {
    // An arbitrary rejection reason can even have throwing getters.
  }
  return result;
}
