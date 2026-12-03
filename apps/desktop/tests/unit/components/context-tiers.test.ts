import { describe, expect, it } from "vitest";
import {
  clampContextTier,
  contextTierLabel,
  contextTiersFor,
} from "@prompthub/shared/utils/context-tiers";

describe("context tiers", () => {
  it("offers standard tiers up to the engine window", () => {
    expect(contextTiersFor(32768)).toEqual([8192, 16384, 32768]);
    expect(contextTiersFor(131072)).toEqual([8192, 16384, 32768, 65536, 131072]);
  });

  it("keeps a non-standard engine maximum reachable", () => {
    expect(contextTiersFor(24000)).toEqual([8192, 16384, 24000]);
    expect(contextTierLabel(24000)).toBe("23K");
  });

  it("clamps a stored tier when the engine window shrinks", () => {
    expect(clampContextTier(32768, 16384)).toBe(16384);
    expect(clampContextTier(16384, 32768)).toBe(16384);
    expect(clampContextTier(8192, 4096)).toBe(4096);
  });
});
