import { type ChangeEvent, useState } from "react";

const defaultDays = 30;

export function useRecommendationDuration() {
  const [value, setValue] = useState(String(defaultDays));
  const days = Number(value);
  const valid = Number.isInteger(days) && days >= 1 && days <= 90;
  return {
    days,
    valid,
    dirty: days !== defaultDays,
    reset: () => setValue(String(defaultDays)),
    input: {
      type: "number",
      inputMode: "numeric" as const,
      min: 1,
      max: 90,
      required: true,
      value,
      "aria-invalid": !valid,
      onChange: (event: ChangeEvent<HTMLInputElement>) => setValue(event.currentTarget.value),
    },
  };
}
