import { expect } from "vitest";

/** golden/README.md "Comparison rule": same shape and key order; strings and integers exactly; floats to 2 decimal places. */
export function expectParity(got: unknown, want: unknown, path = "$"): void {
  if (typeof want === "number" && typeof got === "number") {
    if (Number.isInteger(want) && Number.isInteger(got)) return expect(got + 0, path).toBe(want + 0); // -0 and 0 are the same amount
    return expect(Math.abs(got - want), `${path}: ${got} vs ${want}`).toBeLessThan(0.0051);
  }
  if (Array.isArray(want)) {
    expect(Array.isArray(got) && got.length, path).toBe(want.length);
    return want.forEach((w, i) => expectParity((got as unknown[])[i], w, `${path}[${i}]`));
  }
  if (want && typeof want === "object") {
    expect(Object.keys(got as object), path).toEqual(Object.keys(want));
    return Object.entries(want).forEach(([k, w]) => expectParity((got as Record<string, unknown>)[k], w, `${path}.${k}`));
  }
  expect(got, path).toBe(want);
}

/** Same shape, key order, strings and numbers exactly (the Python-derived edge cases run the same IEEE arithmetic); -0 equals 0. */
export function expectExact(got: unknown, want: unknown, path = "$"): void {
  if (typeof want === "number") return expect(typeof got === "number" ? got + 0 : got, path).toBe(want + 0);
  if (Array.isArray(want)) {
    expect(Array.isArray(got) && got.length, path).toBe(want.length);
    return want.forEach((w, i) => expectExact((got as unknown[])[i], w, `${path}[${i}]`));
  }
  if (want && typeof want === "object") {
    expect(got && typeof got === "object" ? Object.keys(got) : got, path).toEqual(Object.keys(want));
    return Object.entries(want).forEach(([k, w]) => expectExact((got as Record<string, unknown>)[k], w, `${path}.${k}`));
  }
  expect(got, path).toBe(want);
}
