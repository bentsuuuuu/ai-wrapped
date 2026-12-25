import { lazy, Suspense, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { SceneBackground } from "@shared/shareData";
import { backdropIntensity, CLASSIC, type Look, type Variant } from "@shared/themes";
import { runSceneShader, type SceneShaderId } from "./sceneShader";
import { STORY_PALETTES } from "./palettes";

/** Colours a background is drawn with: four Story Palette colours + accent. */
export interface ScenePalette {
  colors: [string, string, string, string];
  accent: string;
}

// Each background is its own chunk, loaded when its story comes near.
const Strands = lazy(() => import("./rb/Strands"));
const Heatwave = lazy(() => import("./rb/Heatwave"));
const LightTunnel = lazy(() => import("./rb/LightTunnel"));
const SideRays = lazy(() => import("./rb/SideRays"));
const SlicedWaves = lazy(() => import("./rb/SlicedWaves"));
const LineSpiral = lazy(() => import("./rb/LineSpiral"));
const CrystalizedBall = lazy(() => import("./rb/CrystalizedBall"));
const LetterGlitch = lazy(() => import("./rb/LetterGlitch"));
const FaultyTerminal = lazy(() => import("./rb/FaultyTerminal"));
const Threads = lazy(() => import("./rb/Threads"));
const Iridescence = lazy(() => import("./rb/Iridescence"));
const Aurora = lazy(() => import("./rb/Aurora"));
const Plasma = lazy(() => import("./rb/Plasma"));
const Prism = lazy(() => import("./rb/Prism"));
const Galaxy = lazy(() => import("./rb/Galaxy"));
const DarkVeil = lazy(() => import("./rb/DarkVeil"));

const ShaderScene = ({ id, palette, look, radius }: { id: SceneShaderId; palette: ScenePalette; look: Look; radius?: number }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const key = palette.colors.join();
  const light = look.variant === "light";
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    return runSceneShader(canvas, id, { colors: palette.colors, base: look.base, light, matte: look !== CLASSIC, radius }) ?? undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, key, look, radius]);
  return <canvas ref={ref} className="absolute inset-0 block h-full w-full" />;
};

const Blueprint = ({ palette }: { palette: ScenePalette }) => (
  <div
    className="w-blueprint absolute inset-0"
    style={{ "--bp-a": palette.colors[0], "--bp-b": palette.colors[2] } as CSSProperties}
  />
);

/** Where a background centres itself, in units of the screen's short side from the middle (y up). */
export type SceneCenter = [x: number, y: number];

const render = (id: SceneBackground, p: ScenePalette, look: Look, center?: SceneCenter): ReactNode => {
  const [c0, c1, c2, c3] = p.colors;
  const lightMode = look.variant === "light";
  // Thin marks on paper: the pale palette colours would turn grey or vanish there.
  const mark = (color: string) => (lightMode ? p.accent : color);
  switch (id) {
    case "strands":
      return <Strands colors={[c0, c1, p.accent, c3, c2]} speed={0.75} lightMode={lightMode} />;
    case "heatwave":
      return <Heatwave colors={[c0, c2, c1, c3, p.accent]} backgroundColor={look.base} grain={lightMode ? 0.08 : undefined} />;
    case "light-tunnel":
      return (
        <LightTunnel
          cableColor={mark(c2)}
          pulseColor={mark(c3)}
          tunnelColor={c0}
          centerX={center?.[0] ?? 0}
          centerY={center?.[1] ?? 0}
          // A gentle sway only: a strong bend moves the vanishing point off the focal logo.
          bend={0.08}
          mouseStrength={0.05}
          lightMode={lightMode}
        />
      );
    case "side-rays":
      return <SideRays rayColor1={c1} rayColor2={c0} lightMode={lightMode} />;
    case "sliced-waves":
      return <SlicedWaves color1={c0} color2={c1} color3={c2} lightMode={lightMode} brightness={look === CLASSIC || lightMode ? undefined : 0.85} />;
    case "line-spiral":
      return <LineSpiral colors={lightMode ? [p.accent] : [c3, c2, c0]} lightMode={lightMode} />;
    case "halo":
      return <ShaderScene id="halo" palette={p} look={look} radius={0.2} />;
    case "lanes":
      return <ShaderScene id="lanes" palette={p} look={look} />;
    case "blueprint":
      return <Blueprint palette={p} />;
    // Clicks and taps move between stories, so click effects stay off.
    case "letter-glitch":
      return <LetterGlitch glitchColors={[c0, c1, c2, p.accent]} baseColor={mark(c3)} backgroundColor={look.base} clickEffect="none" centerFade={0.35} lightMode={lightMode} />;
    case "faulty-terminal":
      return <FaultyTerminal tint={p.accent} glyphs="characters" scale={1.4} brightness={0.7} clickEffect="none" lightMode={lightMode} />;
    case "threads":
      return <Threads color={c3} accentColor={c1} amplitude={1.2} brightness={lightMode ? 2 : undefined} />;
    case "iridescence":
      // The rainbow film has hues of its own (green and red over a brown), so a Theme blends its colours instead.
      return look === CLASSIC ? (
        <Iridescence color={c2} brightness={0.9} clickSwirl={false} />
      ) : (
        <Iridescence palette={[c0, c1, c2]} brightness={1} sheen={0} clickSwirl={false} />
      );
    case "aurora":
      return <Aurora colorStops={[c0, c1, c2]} amplitude={1.1} lightMode={lightMode} />;
    case "plasma":
      return <Plasma color={c0} brightness={0.9} lightMode={lightMode} />;
    case "prism":
      return <Prism colors={[c0, c1, c2, c3]} animationType="rotate" glow={1} lightMode={lightMode} />;
    case "galaxy":
      return <Galaxy starColors={lightMode ? [p.accent] : [c3, c1, p.accent]} backgroundColor={look.base} clickWarp={false} lightMode={lightMode} />;
    case "dark-veil":
      return <DarkVeil color={c0} lightMode={lightMode} />;
  }
};

/** One story's full-bleed background. */
export const SceneBackdrop = ({ id, palette, look, center }: { id: SceneBackground; palette: ScenePalette; look: Look; center?: SceneCenter }) => (
  <div className="absolute inset-0" style={{ background: look.base }}>
    {look === CLASSIC ? (
      <Suspense fallback={null}>{render(id, palette, look, center)}</Suspense>
    ) : (
      // The strength the contrast checks passed. Not on .w-scene, whose opacity deck transitions animate.
      <div className="w-scene-ink absolute inset-0" style={{ opacity: backdropIntensity(look, id) }}>
        <Suspense fallback={null}>{render(id, palette, look, center)}</Suspense>
      </div>
    )}
  </div>
);

/** The glass ball from the summary story (sized by its parent). */
export const CrystalBall = ({ color, theme }: { color: string; theme: Variant }) => (
  <Suspense fallback={null}>
    <CrystalizedBall
      color={color}
      theme={theme}
      haze={0.6}
      flares={0.05}
      fill={0}
      speed={0.25}
      size={0.76}
      sparks={0.5}
      depth={0.55}
      dustSpeed={0.9}
      hoverStrength={0.8}
      motion="fall"
      glow={0.65}
      crackle={0}
      particleCount={12500}
      twinkle={0.35}
      sway={0.55}
    />
  </Suspense>
);

/** Background for loading and error screens. */
export const IdleBackdrop = () => {
  const t = STORY_PALETTES.prism;
  return (
    <div className="w-scenes" aria-hidden="true">
      <div className="w-scene" style={{ opacity: 1 }}>
        <SceneBackdrop id="strands" palette={{ colors: [t.hex[0], t.hex[1], t.hex[2], t.hex[3]], accent: t.accent }} look={CLASSIC} />
      </div>
    </div>
  );
};
