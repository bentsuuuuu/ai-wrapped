import { expect, test } from "bun:test";
import { backdropIntensity, CLASSIC, lookFields, lookOf, withLook } from "./themes";
import { LOOKS } from "./themes.generated";

test("anything unknown is Classic", () => {
  for (const [theme, variant] of [[undefined, undefined], ["classic", "light"], ["nope", "dark"], [7, {}], ["__proto__", "light"], ["bentsu", "sepia"], [undefined, "light"], [["bentsu"], "light"]]) {
    expect(lookOf(theme, variant)).toBe(CLASSIC);
  }
});

test("every themed look is found by its ids, and light is the default variant", () => {
  for (const look of LOOKS) {
    expect(lookOf(look.theme, look.variant)).toBe(look);
    expect(lookFields(look)).toEqual({ theme: look.theme, variant: look.variant });
  }
  expect(lookOf("bentsu", undefined).variant).toBe("light");
  expect(lookFields(CLASSIC)).toEqual({});
});

test("withLook sets, replaces and removes the fields", () => {
  const bentsu = lookOf("bentsu", "dark");
  const plain = { aiw: 1 };
  expect(withLook(plain, bentsu)).toEqual({ aiw: 1, theme: "bentsu", variant: "dark" } as typeof plain);
  expect(withLook({ aiw: 1, theme: "pigrabb" }, bentsu)).toEqual({ aiw: 1, theme: "bentsu", variant: "dark" } as { aiw: number; theme: string });
  expect(Object.keys(withLook({ aiw: 1, theme: "bentsu", variant: "dark" }, CLASSIC))).toEqual(["aiw"]);
  expect(plain).toEqual({ aiw: 1 });
});

test("faint backdrops are raised on themed looks only, and stay dimmed where contrast needs it", () => {
  const light = lookOf("bentsu", "light");
  for (const look of LOOKS) expect([backdropIntensity(look, "galaxy"), backdropIntensity(look, "letter-glitch")]).toEqual([1, 1]);
  expect(backdropIntensity(lookOf("bensiriz", "dark"), "light-tunnel")).toBe(0.7);
  expect(backdropIntensity(light, "light-tunnel")).toBeCloseTo(0.7 * 0.8);
  expect(backdropIntensity(light, "aurora")).toBe(light.intensity);
  for (const id of ["galaxy", "light-tunnel", "aurora"] as const) expect(backdropIntensity(CLASSIC, id)).toBe(1);
});
