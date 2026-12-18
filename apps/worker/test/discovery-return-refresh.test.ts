import { describe, expect, it } from "vitest";
import { canRefreshDiscoveryOnReturn, discoveryFreshUntil } from "../web/src/shell/discoveryReturnRefresh";

describe("Discovery refresh on return", () => {
  it("honors the response deadline and coalesces focus/visibility while a read is pending", () => {
    const read = { pending: false, freshUntil: discoveryFreshUntil(0, 61_000) };
    expect(canRefreshDiscoveryOnReturn(read, 60_999, "visible")).toBe(false);
    expect(canRefreshDiscoveryOnReturn(read, 61_000, "hidden")).toBe(false);
    expect(canRefreshDiscoveryOnReturn(read, 61_000, "visible")).toBe(true);
    read.pending = true;
    expect(canRefreshDiscoveryOnReturn(read, 61_000, "visible")).toBe(false);
  });

  it("bounds retries after no-store and failed reads", () => {
    expect(discoveryFreshUntil(5_000)).toBe(65_000);
  });
});
