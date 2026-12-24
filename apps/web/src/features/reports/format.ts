/**
 * Display only. The server sends conversionBps (an integer, 1% = 100 bps) or null when nothing was created.
 * The text is built from the integer's digits, so no float is involved: 4000 → "40.00%", 5 → "0.05%".
 */
export function formatConversionBps(bps: number | null): string {
  if (bps === null || !Number.isInteger(bps) || bps < 0) return "—";
  const digits = String(bps).padStart(3, "0");
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  return `${whole}.${fraction}%`;
}
