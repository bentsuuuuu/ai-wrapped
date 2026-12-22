import { expect, test } from "bun:test";
import { encodeShareData } from "./shareData";
import { convertInput } from "./wrappedInput";

const NOW = new Date("2026-01-15T12:00:00Z");

// Share links are stored under a digest of this string, so it must stay byte-identical.
for (const example of ["full", "chatgpt-partial"]) {
  test(`the encoded payload does not change: ${example}`, async () => {
    const input = await Bun.file(new URL(`../site/public/examples/${example}.json`, import.meta.url)).json();
    expect(encodeShareData(convertInput(input, NOW).payload!)).toMatchSnapshot();
  });
}
