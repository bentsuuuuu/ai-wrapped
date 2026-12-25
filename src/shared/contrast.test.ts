import { expect, test } from "bun:test";
import { contrast, readable } from "./contrast";

test("readable keeps a colour that already reads", () => {
  expect(readable("#c6e84b", "#0e0d13", "#f6f4fb", 4.5)).toBe("#c6e84b");
});

test("readable turns a near-white mark into the ink", () => {
  expect(readable("#e8e8e8", "#fcfaf7", "#20242b")).toBe("#20242b");
});

test("readable darkens a colour only as far as needed", () => {
  const color = readable("#ff9a85", "#fcfaf7", "#20242b", 4.5);
  expect(color).not.toBe("#20242b");
  expect(contrast(color, "#fcfaf7")).toBeGreaterThanOrEqual(4.5);
  expect(contrast(color, "#fcfaf7")).toBeLessThan(6);
});
