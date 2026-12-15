// Number helpers shared by the analysis modules, matching what pandas/Python do.

/** Python's round(x, nd): exact ties go to the even digit (JS toFixed rounds them up). */
export function pyRound(x: number, nd = 2): number {
  if (!Number.isFinite(x) || x === 0) return x; // keeps -0, like Python
  const f = 10 ** nd;
  const y = x * f;
  // An exact tie needs x to be a multiple of 2^-(nd+1); then x * f is exact too.
  if (Number.isInteger(x * 2 ** (nd + 1)) && Math.abs(y % 1) === 0.5) {
    const lo = Math.floor(y);
    return (lo % 2 === 0 ? lo : lo + 1) / f;
  }
  return Number(x.toFixed(nd));
}

/** pd.to_numeric(errors="coerce") for the values a statement line can hold: NaN when not a number. */
export function toNum(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !value.trim()) return NaN;
  return Number(value);
}

export const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: number[]): number => sum(xs) / xs.length;
