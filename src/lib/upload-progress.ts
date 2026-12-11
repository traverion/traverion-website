/** A 0–100 percent, only when the transport reported a real byte ratio. */
export function measuredUploadPercent(ratio: number): number | null {
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return null;
  return Math.round(ratio * 100);
}
