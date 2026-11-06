import { describe, expect, it } from "vitest";
import { parseEnvPositiveInt } from "../src/envParse.ts";

describe("parseEnvPositiveInt", () => {
  it("returns fallback for NaN and non-positive values", () => {
    expect(parseEnvPositiveInt("not-a-number", 4000)).toBe(4000);
    expect(parseEnvPositiveInt("-1", 4000)).toBe(4000);
    expect(parseEnvPositiveInt("0", 4000)).toBe(4000);
  });

  it("parses valid integers", () => {
    expect(parseEnvPositiveInt("8000", 4000)).toBe(8000);
  });
});
