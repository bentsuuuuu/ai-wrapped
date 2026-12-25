// --theme and --variant. A payload with an unknown theme still renders (as
// Classic); a person who types one wants to know.

import { CLASSIC, lookOf, THEME_IDS, type Look, type ThemeId, type Variant } from "../shared/themes";

const VARIANTS = ["light", "dark"] as const satisfies readonly Variant[];

export interface ThemeFlags {
  theme?: ThemeId;
  variant?: Variant;
}

const oneOf = <T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined => {
  if (value === undefined) return undefined;
  const found = allowed.find((id) => id === value);
  if (!found) throw new Error(`Unknown ${name} ${JSON.stringify(value)}. Use one of: ${allowed.join(", ")}.`);
  return found;
};

const lookFor = (theme: ThemeId, variant: Variant): Look => {
  if (theme === CLASSIC.theme && variant === "light") throw new Error("Classic is dark only. Leave out --variant light, or pick another theme.");
  return lookOf(theme, variant);
};

/** The flags as typed (undefined when absent, "" without a value), checked. */
export const parseThemeFlags = (theme: string | undefined, variant: string | undefined): ThemeFlags => {
  const flags = { theme: oneOf("theme", theme, THEME_IDS), variant: oneOf("variant", variant, VARIANTS) };
  if (flags.theme && flags.variant) lookFor(flags.theme, flags.variant);
  return flags;
};

/** The look to use: the flags win over the notes file, whose own values may be anything. */
export const resolveLook = (flags: ThemeFlags, notes: { theme?: unknown; variant?: unknown } = {}): Look => {
  // The variant of the notes belongs to the theme of the notes.
  if (flags.theme) return lookFor(flags.theme, flags.variant ?? (flags.theme === CLASSIC.theme ? "dark" : "light"));
  if (!flags.variant) return lookOf(notes.theme, notes.variant);
  const theme = THEME_IDS.find((id) => id === notes.theme);
  if (!theme) throw new Error(`--variant needs a theme: add --theme (${THEME_IDS.join(", ")}) or a "theme" in the notes file.`);
  return lookFor(theme, flags.variant);
};
