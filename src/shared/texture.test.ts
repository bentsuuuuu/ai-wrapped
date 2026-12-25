import { expect, test } from "bun:test";
import { textureBlend, textureTile } from "./texture";
import { CLASSIC } from "./themes";
import { LOOKS } from "./themes.generated";

test("Classic has no texture", () => {
  expect(textureTile(CLASSIC)).toBeNull();
  expect(textureBlend(CLASSIC)).toBe("normal");
});

for (const look of LOOKS) {
  test(`${look.name} ${look.variant}: the tile comes from the Look's own texture`, () => {
    const tile = textureTile(look);
    if (look.texture === "none") return expect(tile).toBeNull();
    const svg = decodeURIComponent(tile!.href.replace("data:image/svg+xml,", ""));
    expect(svg).toContain(`width='${tile!.size}' height='${tile!.size}'`);
    if (look.texture === "grain") {
      expect(look.textureValue).toContain(tile!.href);
      expect(textureBlend(look)).toBe("normal");
    } else {
      expect(svg).toContain(look.textureValue.match(/#[0-9a-f]{6}/)![0]);
      expect(look.textureValue).toContain(`${tile!.size}px ${tile!.size}px`);
      expect(textureBlend(look)).toBe(look.variant === "light" ? "darken" : "lighten");
    }
  });
}
