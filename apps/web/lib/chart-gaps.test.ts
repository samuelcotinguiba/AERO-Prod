import { describe, expect, it } from "vitest";
import { withGaps } from "./chart-gaps";

describe("chart gaps", () => {
  it("breaks the line where samples are missing, never in a regular series", () => {
    const min = 60_000;
    const regular = [0, 1, 2, 3, 4].map((i) => ({ t: i * min, v: i }));
    expect(withGaps(regular)).toEqual(regular);
    const gap = [0, 1, 2, 3, 200, 201].map((i) => ({ t: i * min, v: 1 }));
    const out = withGaps(gap);
    expect(out).toHaveLength(7);
    expect(out[4]).toEqual({ t: 101.5 * min, v: null });
  });
});
