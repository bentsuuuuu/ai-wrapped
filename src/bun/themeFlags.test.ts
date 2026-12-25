import { expect, test } from "bun:test";
import { CLASSIC, lookOf } from "../shared/themes";
import { parseThemeFlags, resolveLook } from "./themeFlags";

const look = (theme?: string, variant?: string, notes?: { theme?: unknown; variant?: unknown }) => resolveLook(parseThemeFlags(theme, variant), notes);
const NOTES = { theme: "bentsu", variant: "dark" };

test("the flags win over the notes file", () => {
  expect(look("pigrabb", "dark", { theme: "bentsu", variant: "light" })).toBe(lookOf("pigrabb", "dark"));
  expect(look(undefined, undefined, NOTES)).toBe(lookOf("bentsu", "dark"));
});

test("--theme alone is light, also when the notes have a variant", () => {
  expect(look("bensiriz")).toBe(lookOf("bensiriz", "light"));
  expect(look("bensiriz", undefined, NOTES)).toBe(lookOf("bensiriz", "light"));
});

test("--variant alone applies to the theme of the notes", () => {
  expect(look(undefined, "light", NOTES)).toBe(lookOf("bentsu", "light"));
  expect(look(undefined, "dark", { theme: "classic" })).toBe(CLASSIC);
});

test("--variant without a valid theme is an error", () => {
  for (const notes of [undefined, {}, { variant: "light" }, { theme: "nope" }, { theme: 7 }]) {
    expect(() => look(undefined, "dark", notes)).toThrow("--variant needs a theme: add --theme (classic, bensiriz, bentsu, pigrabb)");
  }
});

test("--theme classic removes the theme of the notes", () => {
  expect(look("classic", undefined, NOTES)).toBe(CLASSIC);
  expect(look("classic", "dark", NOTES)).toBe(CLASSIC);
});

test("classic with light is an error, wherever classic comes from", () => {
  expect(() => parseThemeFlags("classic", "light")).toThrow("Classic is dark only");
  expect(() => look(undefined, "light", { theme: "classic" })).toThrow("Classic is dark only");
});

test("an unknown or missing value names the valid ones", () => {
  for (const value of ["nope", "", "Bentsu", "__proto__"]) {
    expect(() => parseThemeFlags(value, undefined)).toThrow("Use one of: classic, bensiriz, bentsu, pigrabb.");
    expect(() => parseThemeFlags("bentsu", value)).toThrow("Use one of: light, dark.");
  }
});

test("a wrong theme in the notes alone still renders, as Classic", () => {
  expect(look(undefined, undefined, { theme: "nope", variant: 3 })).toBe(CLASSIC);
});
