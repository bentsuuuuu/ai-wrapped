// The look of the final collectible card (summary slide and link preview),
// picked from the results: the prompting portrait's mood if there is one,
// else the coding rhythm (peak hour), else the main agent. Rarity grows with
// how much was done. Same inputs, same card, on the page and on the server.

import { codingStatus } from "./buildPayload";
import { alpha, mix, readable } from "./contrast";
import { knows, type PortraitMood, type SharePayload } from "./shareData";
import { CLASSIC, type Look } from "./themes";

export type CardTypeId = PortraitMood | "nightOwl" | "earlyBird" | "morning" | "afternoon" | "evening" | "builder";

export interface CardStyle {
  type: CardTypeId;
  /** Neon frame colours: main, second, highlight. */
  colors: [string, string, string];
  /** 1 (common) to 5 (legendary). */
  rarity: 1 | 2 | 3 | 4 | 5;
  /** Card name: the portrait or archetype (the type badge already says the rhythm). */
  name: string | null;
}

export const CARD_COLORS: Record<CardTypeId, [string, string, string]> = {
  calm: ["#5eead4", "#93c5fd", "#c4b5fd"],
  focused: ["#38bdf8", "#818cf8", "#e0f2fe"],
  curious: ["#a78bfa", "#f0abfc", "#67e8f9"],
  playful: ["#f472b6", "#facc15", "#4ade80"],
  intense: ["#f43f5e", "#f97316", "#facc15"],
  chaotic: ["#22c55e", "#e11d48", "#a855f7"],
  warm: ["#fb923c", "#fbbf24", "#f472b6"],
  bold: ["#e11d48", "#7c3aed", "#06b6d4"],
  nightOwl: ["#8b5cf6", "#22d3ee", "#f472b6"],
  earlyBird: ["#f59e0b", "#fb7185", "#fde047"],
  morning: ["#34d399", "#a3e635", "#22d3ee"],
  afternoon: ["#60a5fa", "#a78bfa", "#34d399"],
  evening: ["#f97316", "#ec4899", "#8b5cf6"],
  builder: ["#c4b5fd", "#5ee38f", "#4b86ff"],
};

/** Peak coding hour, when hours are known. */
const peakHour = (data: SharePayload): number | null => {
  if (!knows(data, "hours")) return null;
  const peak = data.hourlyBreakdown.reduce<SharePayload["hourlyBreakdown"][number] | null>(
    (best, row) => (!best || row.tokens > best.tokens ? row : best),
    null,
  );
  return peak && peak.tokens > 0 ? peak.hour : null;
};

/** How much was done, on a 1–5 scale (tokens if known, else conversations, messages or days). */
const rarityOf = (data: SharePayload): CardStyle["rarity"] => {
  const steps = (value: number, cuts: number[]) => (1 + cuts.filter((cut) => value >= cut).length) as CardStyle["rarity"];
  if (knows(data, "tokens") && data.totalTokens > 0) return steps(data.totalTokens, [5e6, 1e8, 1e9, 1e10]);
  if (data.totalMessages) return steps(data.totalMessages, [200, 1000, 5000, 20000]);
  if (knows(data, "sessions") && data.totalSessions > 0) return steps(data.totalSessions, [30, 150, 600, 2500]);
  if (knows(data, "activeDays") && data.activeDays > 0) return steps(data.activeDays, [14, 60, 150, 250]);
  return 1;
};

export const cardStyle = (data: SharePayload): CardStyle => {
  const portrait = data.recap?.portrait;
  const hour = peakHour(data);
  const type: CardTypeId = portrait?.mood ?? (hour !== null ? codingStatus(hour).id : "builder");
  const name = portrait?.name ?? data.recap?.archetype?.name ?? null;
  return { type, colors: CARD_COLORS[type], rarity: rarityOf(data), name };
};

export interface CardColors {
  /** Frame and glow: main, second, highlight. */
  frame: readonly [string, string, string];
  /** Title gradient stops. */
  title: readonly string[];
  /** Type badge, rarity with its stars, and the card's name. */
  badge: string;
  rarity: string;
  name: string;
}

/** How strongly the type badge is filled with its own colour. */
export const BADGE_TINT = 0.16;

/** Colour fields behind the card: centre x, centre y and radius, in % of its width and height. */
export const CARD_FIELDS = [[18, 22, 55], [85, 18, 50], [62, 92, 55], [8, 95, 45]] as const;

/** The card's colours: from its type in Classic, from the Theme otherwise. */
export const cardColors = (data: SharePayload, look: Look): CardColors => {
  if (!look.frame || !look.titleGradient) {
    const [c1, c2, c3] = cardStyle(data).colors;
    return { frame: [c1, c2, c3], title: [c1, c3, c2], badge: c1, rarity: c3, name: c3 };
  }
  const { accent, face, strong, text } = look.card;
  return { frame: look.frame, title: look.titleGradient, badge: readable(accent, mix(accent, face, BADGE_TINT), text, 4.6), rarity: strong, name: strong };
};

/** Card text at an opacity, for canvas and SVG. Small text under 0.65 is below 4.5:1 on a Theme's face. */
export const cardInk = (look: Look, opacity: number): string => alpha(look.card.text, look === CLASSIC ? opacity : Math.max(opacity, 0.65));

/** English labels (the server card; the page uses its translations). */
export const CARD_TYPE_LABELS: Record<CardTypeId, string> = {
  calm: "Calm",
  focused: "Focused",
  curious: "Curious",
  playful: "Playful",
  intense: "Intense",
  chaotic: "Chaotic",
  warm: "Warm",
  bold: "Bold",
  nightOwl: "Night Owl",
  earlyBird: "Early Bird",
  morning: "Morning Grinder",
  afternoon: "Afternoon Builder",
  evening: "Evening Hacker",
  builder: "Builder",
};
export const RARITY_LABELS = ["Common", "Uncommon", "Rare", "Epic", "Legendary"] as const;
