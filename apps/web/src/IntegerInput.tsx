import { useState } from "react";
// Keep the in-progress string so backspace and a leading minus survive a render.
export function IntegerInput({
  id,
  value,
  min,
  max,
  change,
  optional = false,
}: {
  id: string;
  value?: number;
  min: number;
  max: number;
  change: (value: number | undefined) => void;
  optional?: boolean;
}) {
  const [text, set] = useState<string | null>(null);
  const display = text ?? (Number.isFinite(value) ? String(value) : "");
  return (
    <input
      id={id}
      type="text"
      inputMode={min < 0 ? "text" : "numeric"}
      required={!optional}
      pattern={min < 0 ? "-?[0-9]+" : "[0-9]+"}
      value={display}
      onChange={(e) => {
        const input = e.currentTarget,
          raw = input.value;
        set(raw);
        const num = /^-?\d+$/.test(raw) ? Number(raw) : NaN;
        const valid = num >= min && num <= max;
        input.setCustomValidity(
          valid || (!raw && optional) ? "" : `Enter a whole number between ${min} and ${max}`,
        );
        change(!raw && optional ? undefined : valid ? num : NaN);
      }}
      onBlur={() => {
        if (Number.isFinite(value)) set(null);
      }}
    />
  );
}
