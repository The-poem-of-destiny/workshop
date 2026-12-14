export function projectDate(value: string | null | undefined): { full: string; short: string } {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return { full: "日期未知", short: "日期未知" };
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const short = `${month}-${day}`;
  return { full: `${date.getFullYear()}-${short}`, short };
}
