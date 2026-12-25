import { lookOf, type Look } from "@shared/themes";

/** In the opened link: the look from --theme, as "bentsu-dark". It stays there, so a reload keeps it, until another look is picked. */
export const LOOK_PARAM = "theme";

/** The look to start with: the link's, else the one picked last; null lets the data decide. */
export const startLook = (search: string, saved: string | null): Look | null => {
  const id = new URLSearchParams(search).get(LOOK_PARAM) ?? saved;
  if (id === null) return null;
  const [theme, variant] = id.split("-");
  return lookOf(theme, variant);
};
