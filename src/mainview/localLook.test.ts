import { expect, test } from "bun:test";
import { localLink } from "../bun/local";
import { CLASSIC, lookOf } from "../shared/themes";
import { startLook } from "./localLook";

test("the look in the link beats the remembered one, which beats the data", () => {
  expect(startLook("?repos=show&theme=bentsu-dark", "pigrabb-light")).toBe(lookOf("bentsu", "dark"));
  expect(startLook("?theme=classic-dark", "pigrabb-light")).toBe(CLASSIC);
  expect(startLook("?repos=show", "pigrabb-light")).toBe(lookOf("pigrabb", "light"));
  expect(startLook("", null)).toBeNull();
});

test("a broken value from either place is Classic", () => {
  expect(startLook("?theme=%3Cscript%3E", null)).toBe(CLASSIC);
  expect(startLook("", "junk")).toBe(CLASSIC);
});

test("the link the CLI opens carries --theme to the page, and nothing without it", () => {
  for (const look of [lookOf("bentsu", "dark"), CLASSIC]) {
    expect(startLook(new URL(localLink(4747, "k", true, look)).search, "pigrabb-light")).toBe(look);
  }
  expect(localLink(4747, "k", true)).toBe("http://127.0.0.1:4747/?key=k&repos=show");
  expect(localLink(4747, "k", false, lookOf("bentsu", "dark"))).toBe("http://127.0.0.1:4747/?key=k&repos=hide&theme=bentsu-dark");
});
