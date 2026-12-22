import { expect, test } from "bun:test";
import { convertInput } from "../src/shared/wrappedInput";
import { cardSvg } from "./ogCard";

const NOW = new Date("2026-01-15T12:00:00Z");

// chatgpt-partial has no token counts, so it takes the "known numbers only" branch.
for (const example of ["full", "chatgpt-partial"]) {
  test(`the Classic card does not change: ${example}`, async () => {
    const input = await Bun.file(new URL(`../src/site/public/examples/${example}.json`, import.meta.url)).json();
    expect(cardSvg(convertInput(input, NOW).payload!, 500)).toMatchSnapshot();
  });
}
