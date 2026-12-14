const UNKNOWN_DATE = { full: "日期未知", short: "日期未知" };

export function projectDate(value: string | null | undefined): { full: string; short: string } {
  if (!value) return UNKNOWN_DATE;

  // Validate the source day before applying any offset: Date can roll February 30 into March.
  const dayPart = value.slice(0, 10);
  const calendar = new Date(dayPart);
  if (Number.isNaN(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== dayPart) return UNKNOWN_DATE;
  // A bare calendar date is not a midnight UTC instant.
  if (value === dayPart) return { full: dayPart, short: dayPart.slice(5) };

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const short = `${month}-${day}`;
  return { full: `${date.getFullYear()}-${short}`, short };
}
