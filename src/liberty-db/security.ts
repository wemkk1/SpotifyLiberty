import { DEFAULT_APPEARANCE, type AppearanceSettings } from "./types";

export function safeAppearance(input: Partial<AppearanceSettings> | undefined): AppearanceSettings {
  const d = DEFAULT_APPEARANCE;
  const p = input ?? {};
  const number = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  const color = (key: keyof typeof d.palette) => {
    const value = p.palette?.[key];
    return typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value) ? value : d.palette[key];
  };
  return {
    interfaceStyle: p.interfaceStyle === "expressive" ? "expressive" : "classic",
    palette: { bg: color("bg"), surface: color("surface"), text: color("text"), subtext: color("subtext"), accent: color("accent") },
    fontPreset: p.fontPreset && ["default","unbounded","google-sans-flex","rubik","inter","lato","minecraft-pixel","jetbrains-mono","custom"].includes(p.fontPreset) ? p.fontPreset : d.fontPreset,
    themePreset: p.themePreset && ["spotify-default","amoled-dark","midnight-blue","graphite","warm-charcoal","light","new-year","custom"].includes(p.themePreset) ? p.themePreset : d.themePreset,
    customFontName: typeof p.customFontName === "string" ? p.customFontName.slice(0,128) : null,
    customFontKey: typeof p.customFontKey === "string" && /^font_[a-z0-9]+$/.test(p.customFontKey) ? p.customFontKey : null,
    fontSizePx: number(p.fontSizePx,12,18,d.fontSizePx),
    fontWeight: number(p.fontWeight,100,900,d.fontWeight),
    smoothTransitions: p.smoothTransitions !== false,
    backdropBlur: p.backdropBlur !== false,
    disableAllEffects: p.disableAllEffects === true,
    snow: {
      enabled: p.snow?.enabled === true,
      intensity: number(p.snow?.intensity,5,180,d.snow.intensity),
      size: number(p.snow?.size,1,7,d.snow.size),
      speed: number(p.snow?.speed,0.3,3,d.snow.speed),
      opacity: number(p.snow?.opacity,0.05,1,d.snow.opacity),
    },
  };
}

export async function boundedText(url: string, limit: number): Promise<string> {
  const response = await fetch(url, {
    credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(20000),
  });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return result + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new Error("Превышен размер ответа");
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}
