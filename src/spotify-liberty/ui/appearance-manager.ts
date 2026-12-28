import type { AppearanceSettings, FontPresetId, ThemePalette, ThemePresetId } from "../../liberty-db/types";

const FONT_LINK_ID = "spotify-liberty-google-font";
const THEME_STYLE_ID = "spotify-liberty-appearance-vars";
const FONT_DB_NAME = "SpotifyLibertyFontDB";
const FONT_STORE = "custom_fonts";

export interface FontPresetMeta {
  id: FontPresetId;
  label: string;
  cssFamily: string;
  googleSpec: string | null;
  supportedWeights: number[];
  cyrillic: "full" | "fallback";
  licenseNote: string;
}

export const FONT_PRESETS: readonly FontPresetMeta[] = [
  {
    id: "default",
    label: "Стандартный Spotify",
    cssFamily: "",
    googleSpec: null,
    supportedWeights: [400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Встроенный шрифт Spotify Mix UI",
  },
  {
    id: "unbounded",
    label: "Unbounded",
    cssFamily: '"Unbounded"',
    googleSpec: "Unbounded:wght@300;400;500;600;700",
    supportedWeights: [300, 400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Google Fonts • SIL OFL 1.1 • Полная кириллица",
  },
  {
    id: "google-sans-flex",
    label: "Google Sans Flex",
    cssFamily: '"Google Sans Flex"',
    googleSpec: "Google+Sans+Flex:wght@300;400;500;600;700",
    supportedWeights: [300, 400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Google Fonts • Open Font License • Кириллица и латиница",
  },
  {
    id: "rubik",
    label: "Rubik",
    cssFamily: '"Rubik"',
    googleSpec: "Rubik:wght@300;400;500;600;700",
    supportedWeights: [300, 400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Google Fonts • SIL OFL 1.1 • Полная кириллица",
  },
  {
    id: "inter",
    label: "Inter",
    cssFamily: '"Inter"',
    googleSpec: "Inter:wght@300;400;500;600;700",
    supportedWeights: [300, 400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Google Fonts • SIL OFL 1.1 • Полная кириллица",
  },
  {
    id: "lato",
    label: "Lato",
    cssFamily: '"Lato"',
    googleSpec: "Lato:wght@300;400;700",
    supportedWeights: [300, 400, 700],
    cyrillic: "fallback",
    licenseNote: "Google Fonts • SIL OFL 1.1 • Латиница/цифры (кириллица через системный резерв)",
  },
  {
    id: "minecraft-pixel",
    label: "Minecraft (пиксельный Press Start 2P)",
    cssFamily: '"Press Start 2P"',
    googleSpec: "Press+Start+2P",
    supportedWeights: [400],
    cyrillic: "full",
    licenseNote:
      "SIL OFL 1.1 (кириллица) • Оригинальный шрифт Mojang Minecraft несвободен — загрузите свой .ttf/.woff2 ниже при необходимости",
  },
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    cssFamily: '"JetBrains Mono"',
    googleSpec: "JetBrains+Mono:wght@300;400;500;600;700",
    supportedWeights: [300, 400, 500, 600, 700],
    cyrillic: "full",
    licenseNote: "Google Fonts • SIL OFL 1.1 • Полная кириллица",
  },
];

export interface ThemePresetMeta {
  id: ThemePresetId;
  label: string;
  palette: ThemePalette;
}

export const THEME_PRESETS: readonly ThemePresetMeta[] = [
  {
    id: "spotify-default",
    label: "Spotify Стандарт",
    palette: { bg: "#121212", surface: "#181818", text: "#ffffff", subtext: "#b3b3b3", accent: "#1db954" },
  },
  {
    id: "amoled-dark",
    label: "AMOLED Чёрная",
    palette: { bg: "#000000", surface: "#0e0e10", text: "#ffffff", subtext: "#a1a1aa", accent: "#22c55e" },
  },
  {
    id: "midnight-blue",
    label: "Полуночный синий",
    palette: { bg: "#0b1220", surface: "#131e33", text: "#f1f5f9", subtext: "#94a3b8", accent: "#38bdf8" },
  },
  {
    id: "graphite",
    label: "Графит",
    palette: { bg: "#1a1c20", surface: "#24272e", text: "#f3f4f6", subtext: "#9ca3af", accent: "#a78bfa" },
  },
  {
    id: "warm-charcoal",
    label: "Тёплый уголь",
    palette: { bg: "#181311", surface: "#241d19", text: "#faf5f0", subtext: "#c2ab9b", accent: "#f59e0b" },
  },
  {
    id: "light",
    label: "Светлая",
    palette: { bg: "#f4f5f7", surface: "#ffffff", text: "#111827", subtext: "#4b5563", accent: "#15803d" },
  },
  {
    id: "new-year",
    label: "Новогодняя",
    palette: { bg: "#0c1a16", surface: "#142821", text: "#f6f1e4", subtext: "#b4c4b8", accent: "#f2b84b" },
  },
];

export const ACCENT_SWATCHES = [
  "#1db954",
  "#38bdf8",
  "#8b5cf6",
  "#f43f5e",
  "#f59e0b",
  "#14b8a6",
  "#ec4899",
  "#ef4444",
];

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test((hex || "").trim());
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [29, 185, 84];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/**
 * Computes WCAG 2.1 contrast ratio between two #RRGGBB colors (1.0 .. 21.0).
 */
export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexToRgb(hexA));
  const l2 = relativeLuminance(hexToRgb(hexB));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export function pickReadableForeground(bgHex: string): string {
  const whiteRatio = computeContrastRatio(bgHex, "#ffffff");
  const blackRatio = computeContrastRatio(bgHex, "#000000");
  return blackRatio >= whiteRatio ? "#000000" : "#ffffff";
}

function adjustHexBrightness(hex: string, delta: number): string {
  const [r, g, b] = hexToRgb(hex);
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, "0");
  return `#${toHex(r + delta)}${toHex(g + delta)}${toHex(b + delta)}`;
}

// --- Custom User Font Storage (IndexedDB + FontFace API) ---

let fontDbPromise: Promise<IDBDatabase> | null = null;
function openFontDb(): Promise<IDBDatabase> {
  if (!fontDbPromise) {
    fontDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(FONT_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(FONT_STORE)) {
          req.result.createObjectStore(FONT_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return fontDbPromise;
}

export async function importCustomFontFile(): Promise<{ key: string; name: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".woff2,.woff,.ttf,font/woff2,font/woff,font/ttf";
    input.style.display = "none";
    document.body.appendChild(input);

    input.addEventListener("cancel", () => {
      input.remove();
      resolve(null);
    });

    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) {
        resolve(null);
        return;
      }
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      if (file.size > 12 * 1024 * 1024 || !["woff2", "woff", "ttf"].includes(ext)) {
        resolve(null);
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        const key = `font_${Date.now().toString(36)}`;
        const name = file.name.replace(/\.[^.]+$/, "").trim() || "CustomFont";
        const db = await openFontDb();
        await new Promise<void>((res, rej) => {
          const tx = db.transaction(FONT_STORE, "readwrite");
          tx.objectStore(FONT_STORE).put({ key, name, buffer: buf });
          tx.oncomplete = () => res();
          tx.onerror = () => rej(tx.error);
        });
        await registerCustomFontFace(key);
        resolve({ key, name });
      } catch {
        resolve(null);
      }
    });

    input.click();
  });
}

async function registerCustomFontFace(key: string): Promise<boolean> {
  try {
    const db = await openFontDb();
    const rec = await new Promise<{ key: string; name: string; buffer: ArrayBuffer } | null>((res, rej) => {
      const tx = db.transaction(FONT_STORE, "readonly");
      const req = tx.objectStore(FONT_STORE).get(key);
      req.onsuccess = () => res((req.result as { key: string; name: string; buffer: ArrayBuffer }) ?? null);
      req.onerror = () => rej(req.error);
    });
    if (!rec?.buffer || typeof FontFace === "undefined") return false;
    const face = new FontFace("SpotifyLibertyCustomFont", rec.buffer);
    await face.load();
    document.fonts.add(face);
    return true;
  } catch {
    return false;
  }
}

export function getPresetById(id: FontPresetId): FontPresetMeta | undefined {
  return FONT_PRESETS.find((f) => f.id === id);
}

/**
 * Applies centralized theme palette, accent color, font family/size/weight, and effect classes
 * safely across SpotifyLiberty UI and compatible Spotify theme variables without breaking Spotify icons.
 */
export class AppearanceManager {
  private loadedCustomKey: string | null = null;

  async apply(settings: AppearanceSettings): Promise<void> {
    if (typeof document === "undefined") return;

    // 1. Effects flags
    const noTransitions = settings.disableAllEffects || !settings.smoothTransitions;
    const noBlur = settings.disableAllEffects || !settings.backdropBlur;
    document.body.classList.toggle("sl-no-transitions", noTransitions);
    document.body.classList.toggle("sl-no-blur", noBlur);
    document.body.classList.toggle("sl-m3e", settings.interfaceStyle === "expressive");

    // 2. Load Google Font or Custom FontFace
    let activeFontStack = "";
    const existingLink = document.getElementById(FONT_LINK_ID) as HTMLLinkElement | null;

    if (settings.fontPreset === "custom" && settings.customFontKey) {
      if (this.loadedCustomKey !== settings.customFontKey) {
        await registerCustomFontFace(settings.customFontKey);
        this.loadedCustomKey = settings.customFontKey;
      }
      activeFontStack = '"SpotifyLibertyCustomFont", "Spotify Mix UI", system-ui, sans-serif';
      existingLink?.remove();
    } else {
      const preset = getPresetById(settings.fontPreset);
      if (preset?.googleSpec) {
        const href = `https://fonts.googleapis.com/css2?family=${preset.googleSpec}&display=swap`;
        if (!existingLink || existingLink.href !== href) {
          existingLink?.remove();
          const link = document.createElement("link");
          link.id = FONT_LINK_ID;
          link.rel = "stylesheet";
          link.href = href;
          document.head.appendChild(link);
        }
        activeFontStack = `${preset.cssFamily}, "Spotify Mix UI", system-ui, -apple-system, sans-serif`;
      } else {
        existingLink?.remove();
      }
    }

    // 3. Centralized Theme & Accent CSS Variables
    const isDefaultSpotify =
      settings.themePreset === "spotify-default" &&
      settings.palette.bg.toLowerCase() === "#121212" &&
      settings.palette.surface.toLowerCase() === "#181818" &&
      settings.palette.text.toLowerCase() === "#ffffff" &&
      settings.palette.subtext.toLowerCase() === "#b3b3b3" &&
      settings.palette.accent.toLowerCase() === "#1db954";

    let styleEl = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
    if (isDefaultSpotify && !activeFontStack && settings.fontSizePx === 14 && settings.fontWeight === 400) {
      styleEl?.remove();
      return;
    }

    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = THEME_STYLE_ID;
      document.head.appendChild(styleEl);
    }

    const p = settings.palette;
    const accentHover = adjustHexBrightness(p.accent, 18);
    const accentFg = pickReadableForeground(p.accent);
    const [ar, ag, ab] = hexToRgb(p.accent);
    const [br, bg, bb] = hexToRgb(p.bg);
    const [sr, sg, sb] = hexToRgb(p.surface);
    const [tr, tg, tb] = hexToRgb(p.text);

    const fontCss = activeFontStack
      ? `
      :root {
        --sl-font-family: ${activeFontStack};
        --encore-body-font-stack: ${activeFontStack};
        --encore-title-font-stack: ${activeFontStack};
        --font-family: ${activeFontStack};
      }
      body, .sl-overlay, .sl-lyrics-container {
        font-family: var(--sl-font-family);
        font-size: ${settings.fontSizePx}px;
        font-weight: ${settings.fontWeight};
      }
      /* Preserve Spotify SVG icons & icon classes untouched */
      svg, [class*="icon"], [data-encore-id="icon"] {
        font-family: initial;
      }
    `
      : `
      .sl-overlay, .sl-lyrics-container {
        font-size: ${settings.fontSizePx}px;
        font-weight: ${settings.fontWeight};
      }
    `;

    const paletteCss = isDefaultSpotify
      ? `
      :root {
        --sl-bg: ${p.bg};
        --sl-surface: ${p.surface};
        --sl-text: ${p.text};
        --sl-subtext: ${p.subtext};
        --sl-accent: ${p.accent};
        --sl-accent-hover: ${accentHover};
        --sl-accent-fg: ${accentFg};
      }
    `
      : `
      :root, .encore-dark-theme, .encore-layout-themes {
        --sl-bg: ${p.bg};
        --sl-surface: ${p.surface};
        --sl-text: ${p.text};
        --sl-subtext: ${p.subtext};
        --sl-accent: ${p.accent};
        --sl-accent-hover: ${accentHover};
        --sl-accent-fg: ${accentFg};
        --spice-main: ${p.bg} !important;
        --spice-rgb-main: ${br}, ${bg}, ${bb} !important;
        --spice-card: ${p.surface} !important;
        --spice-rgb-card: ${sr}, ${sg}, ${sb} !important;
        --spice-sidebar: ${p.bg} !important;
        --spice-player: ${p.surface} !important;
        --spice-text: ${p.text} !important;
        --spice-rgb-text: ${tr}, ${tg}, ${tb} !important;
        --spice-subtext: ${p.subtext} !important;
        --spice-button: ${p.accent} !important;
        --spice-button-active: ${accentHover} !important;
        --spice-tab-active: ${p.surface} !important;
        --background-base: ${p.bg} !important;
        --background-elevated-base: ${p.surface} !important;
        --text-base: ${p.text} !important;
        --text-subdued: ${p.subtext} !important;
        --text-bright-accent: ${p.accent} !important;
        --essential-bright-accent: ${p.accent} !important;
        --progress-bar-active-fg-color: ${p.accent} !important;
      }
      .encore-bright-accent-set {
        --background-base: ${p.accent} !important;
        --background-highlight: ${accentHover} !important;
        --background-press: ${p.accent} !important;
        --text-base: ${accentFg} !important;
      }
      .x-progressBar-fillColor {
        background-color: ${p.accent} !important;
      }
      ::selection {
        background: rgba(${ar}, ${ag}, ${ab}, 0.35);
        color: ${p.text};
      }
    `;

    styleEl.textContent = `${paletteCss}\n${fontCss}`;
  }

  destroy(): void {
    document.getElementById(FONT_LINK_ID)?.remove();
    document.getElementById(THEME_STYLE_ID)?.remove();
    document.body.classList.remove("sl-no-transitions", "sl-no-blur", "sl-m3e");
  }
}
