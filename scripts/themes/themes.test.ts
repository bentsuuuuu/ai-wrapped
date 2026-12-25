import { expect, test } from "bun:test";
import { THEME_IDS } from "../../src/shared/themes";
import { LOOKS } from "../../src/shared/themes.generated";
import { render } from "../build-themes";
import { buildLooks } from "./looks";

test("the committed looks match the token snapshots", async () => {
  const file = await Bun.file(new URL("../../src/shared/themes.generated.ts", import.meta.url)).text();
  expect(render(buildLooks())).toBe(file);
});

test("every theme but Classic has a light and a dark look, in order", () => {
  expect(LOOKS.map((l) => `${l.theme}/${l.variant}`)).toEqual(
    THEME_IDS.filter((id) => id !== "classic").flatMap((id) => [`${id}/light`, `${id}/dark`]),
  );
});

test("generated colours are plain hex", () => {
  const NOT_COLOURS = new Set(["theme", "name", "variant", "fontDisplay", "fontText", "texture", "textureValue", "id"]);
  const colours: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") colours.push(value);
    else if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) if (!NOT_COLOURS.has(key)) walk(child);
  };
  walk(LOOKS);
  expect(colours.length).toBeGreaterThan(0);
  expect(colours.filter((c) => !/^#[0-9a-f]{6}$/.test(c))).toEqual([]);
});
