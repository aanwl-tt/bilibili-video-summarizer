import { it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { getMixinKey, signWbi } from "../src/services/wbi";
it("signs the exact outgoing timestamp and filtered parameters", () => {
  vi.spyOn(Date, "now").mockReturnValue(1702204169000);
  try {
    const img = "7cd084941338484aae1ad9425b84077c",
      sub = "4932caff0ff746eab6f01bf08b70ac45";
    const signed = signWbi({ foo: "a!'()*b", bar: 2 }, img, sub);
    const expected = createHash("md5")
      .update(`bar=2&foo=ab&wts=1702204169${getMixinKey(img, sub)}`)
      .digest("hex");
    expect(signed.w_rid).toBe(expected);
    expect(signed.foo).toBe("ab");
    expect(getMixinKey(img, sub)).toBe("ea1db124af3c7062474693fa704f4ff8");
  } finally {
    vi.restoreAllMocks();
  }
});
