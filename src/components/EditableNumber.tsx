import React, { useEffect, useState } from "react";

interface EditableNumberProps {
  value: number;
  min: number;
  max: number;
  multiplier?: number;
  decimals?: number;
  suffix?: string;
  onCommit: (nextValue: number) => void;
  disabled?: boolean;
  className?: string;
}

export const EditableNumber: React.FC<EditableNumberProps> = ({
  value,
  min,
  max,
  multiplier = 1,
  decimals = 0,
  suffix = "",
  onCommit,
  disabled = false,
  className = "",
}) => {
  const formatDisplay = (v: number) => {
    const scaled = v * multiplier;
    return decimals > 0 ? scaled.toFixed(decimals) : String(Math.round(scaled));
  };

  const [draft, setDraft] = useState<string>(() => formatDisplay(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(formatDisplay(value));
    }
  }, [value, multiplier, decimals, focused]);

  const commit = () => {
    setFocused(false);
    const cleaned = draft.replace(/[^\d.-]/g, "");
    const parsed = parseFloat(cleaned);
    if (Number.isNaN(parsed)) {
      setDraft(formatDisplay(value));
      return;
    }
    const raw = parsed / multiplier;
    const clamped = Math.max(min, Math.min(max, raw));
    onCommit(clamped);
    setDraft(formatDisplay(clamped));
  };

  return (
    <span
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center gap-0.5 ${className}`}
    >
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={draft}
        onFocus={(e) => {
          setFocused(true);
          e.target.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            setDraft(formatDisplay(value));
            setFocused(false);
            e.currentTarget.blur();
          }
        }}
        className="w-10 rounded border border-[#2c2c34] bg-[#16161a] px-1 py-0.5 text-right font-mono text-[10px] text-zinc-100 focus:border-[#5a9ca8] focus:outline-none disabled:opacity-40"
      />
      {suffix && (
        <span className="font-mono text-[10px] text-zinc-400 select-none">
          {suffix}
        </span>
      )}
    </span>
  );
};
