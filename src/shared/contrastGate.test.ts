import { expect, test } from "bun:test";
import { lookVars } from "../wrapped/look";
import { BADGE_TINT, cardColors, cardInk } from "./cardStyle";
import { contrast, inkOn, mix } from "./contrast";
import type { SharePayload } from "./shareData";
import { CLASSIC } from "./themes";
import { LOOKS } from "./themes.generated";

const BODY = 4.5;
const LARGE = 3;

test("Classic is exempt from the gate", () => {
  expect(LOOKS).not.toContain(CLASSIC);
  expect(LOOKS.some((look) => look.theme === "classic")).toBe(false);
});

for (const look of LOOKS) {
  test(`${look.name} ${look.variant} is readable`, () => {
    const { base, text, card } = look;
    const palettes = look.palettes ?? [];
    expect(palettes).toHaveLength(3);
    const vars = lookVars(look);
    const failures: string[] = [];
    const check = (pair: string, fg: string, bg: string, min: number) => {
      const ratio = contrast(fg, bg);
      // Not `ratio < min`: NaN from a bad colour must fail too.
      if (!(ratio >= min)) failures.push(`${pair}: ${fg} on ${bg} is ${ratio.toFixed(3)}, needs ${min}`);
    };

    check("text on base (solid button)", text, base, BODY);
    for (const palette of palettes) {
      const backdrops = [base, ...palette.colors.map((c) => mix(c, base, look.intensity))];
      for (const backdrop of backdrops) {
        const panel = mix(look.surface, backdrop, look.panelAlpha);
        check(`${palette.id}: text on backdrop`, text, backdrop, BODY);
        check(`${palette.id}: accent on backdrop`, palette.accent, backdrop, LARGE);
        for (const ink of ["text", "muted", "faint"] as const) check(`${palette.id}: ${ink} on panel`, look[ink], panel, BODY);
        for (const name of ["--w-good", "--w-warn"]) check(`${palette.id}: ${name} on panel`, vars[name] ?? "", panel, BODY);
      }
      check(`${palette.id}: label on accent`, inkOn(palette.accent, look), palette.accent, BODY);
      check(`${palette.id}: soft on base`, palette.soft, base, BODY);
    }
    check("root accent on base", palettes[0]?.accent ?? "", base, BODY);
    const face = mix(card.face, card.base, card.faceAlpha);
    check("card strong text on face", card.strong, face, BODY);
    const { badge, rarity, name } = cardColors({} as SharePayload, look);
    check("card type on its badge", badge, mix(badge, face, BADGE_TINT), BODY);
    check("card rarity on face", rarity, face, BODY);
    check("card name on face", name, face, BODY);
    check("card labels on face", look.muted, face, BODY);
    check("card rank number on face", card.accent, face, BODY);
    // The faintest labels, drawn at half opacity in Classic.
    check("card small text on face", mix(card.text, face, Number(cardInk(look, 0.5).match(/([\d.]+)\)$/)?.[1])), face, BODY);
    expect(look.titleGradient).toHaveLength(2);
    for (const end of look.titleGradient ?? []) check("title gradient on card face", end, face, LARGE);

    expect(failures).toEqual([]);
  });
}
