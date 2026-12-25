import { expect, test } from "bun:test";
import { CLASSIC, lookOf } from "./themes";

test("anything unknown is Classic", () => {
  for (const [theme, variant] of [[undefined, undefined], ["classic", "light"], ["nope", "dark"], [7, {}], ["__proto__", "light"]]) {
    expect(lookOf(theme, variant)).toBe(CLASSIC);
  }
});
