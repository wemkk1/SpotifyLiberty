import type { AudioQualityPreference, AudioQualityTier, AudioSourceVariant, LibertyTrackRecord } from "./types";

const TIER_RANK: Record<AudioQualityTier, number> = {
  low: 1,
  standard: 2,
  high: 3,
  lossless: 4,
};

export const QUALITY_LABELS: Record<AudioQualityPreference, string> = {
  auto: "Авто (лучшее доступное)",
  lossless: "Lossless (FLAC / WAV)",
  high: "Высокое (320 kbps)",
  standard: "Стандартное (160–256 kbps)",
  low: "Экономное (≤ 128 kbps)",
};

export interface SelectedAudioSource {
  variant: AudioSourceVariant;
  requested: AudioQualityPreference;
  exactMatch: boolean;
  reason: string;
  availableCount: number;
}

export function inferFormatFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (pathname.endsWith(".flac")) return "FLAC";
    if (pathname.endsWith(".wav")) return "WAV";
    if (pathname.endsWith(".ogg") || pathname.endsWith(".opus")) return "OGG";
    if (pathname.endsWith(".m4a") || pathname.endsWith(".aac")) return "M4A";
    if (pathname.endsWith(".mp3")) return "MP3";
  } catch {
    // ignore
  }
  return "AUDIO";
}

export function inferTier(format: string, bitrateKbps: number | null): AudioQualityTier {
  const f = format.toUpperCase();
  if (f === "FLAC" || f === "WAV" || f === "ALAC") return "lossless";
  if (bitrateKbps !== null) {
    if (bitrateKbps >= 256) return "high";
    if (bitrateKbps >= 160) return "standard";
    return "low";
  }
  return "high";
}

export function formatVariantLabel(v: Pick<AudioSourceVariant, "format" | "bitrateKbps" | "sampleRateHz" | "confirmed">): string {
  const parts: string[] = [v.format.toUpperCase()];
  if (v.bitrateKbps) parts.push(`${v.bitrateKbps} kbps`);
  if (v.sampleRateHz) parts.push(`${(v.sampleRateHz / 1000).toFixed(1).replace(/\.0$/, "")} kHz`);
  if (!v.confirmed && !v.bitrateKbps) parts.push("параметры не подтверждены");
  return parts.join(" • ");
}

/**
 * Returns all normalized HTTPS audio source variants for a record.
 */
export function getAvailableSourcesForRecord(record: LibertyTrackRecord): AudioSourceVariant[] {
  if (record.sourceType !== "https_url") {
    const ext = record.fileName?.split(".").pop()?.toUpperCase() || "LOCAL";
    const tier = inferTier(ext, null);
    return [
      {
        id: "local_primary",
        url: "local://file",
        format: ext,
        bitrateKbps: null,
        sampleRateHz: null,
        qualityTier: tier,
        confirmed: false,
        label: `Локальный файл (${ext})`,
      },
    ];
  }

  if (Array.isArray(record.sources) && record.sources.length > 0) {
    return record.sources;
  }

  if (record.audioUrl) {
    const format = inferFormatFromUrl(record.audioUrl);
    const tier = inferTier(format, null);
    return [
      {
        id: "primary",
        url: record.audioUrl,
        format,
        bitrateKbps: null,
        sampleRateHz: null,
        qualityTier: tier,
        confirmed: false,
        label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false }),
      },
    ];
  }

  return [];
}

/**
 * Selects the best existing source variant according to preference ("auto" | "lossless" | "high" | "standard" | "low").
 * Never fabricates nonexistent quality tiers — always returns an actual available source and explains any fallback.
 */
export function selectAudioSourceVariant(
  sources: readonly AudioSourceVariant[],
  preference: AudioQualityPreference
): SelectedAudioSource | null {
  if (sources.length === 0) return null;

  const sortedDesc = [...sources].sort((a, b) => {
    const rDiff = TIER_RANK[b.qualityTier] - TIER_RANK[a.qualityTier];
    if (rDiff !== 0) return rDiff;
    return (b.bitrateKbps ?? 0) - (a.bitrateKbps ?? 0);
  });

  if (preference === "auto") {
    const best = sortedDesc[0];
    return {
      variant: best,
      requested: preference,
      exactMatch: true,
      reason: `Автовыбор: ${best.label}`,
      availableCount: sources.length,
    };
  }

  const exact = sortedDesc.find((s) => s.qualityTier === preference);
  if (exact) {
    return {
      variant: exact,
      requested: preference,
      exactMatch: true,
      reason: `Выбрано запрошенное качество: ${exact.label}`,
      availableCount: sources.length,
    };
  }

  // Fallback: prefer closest lower tier, otherwise lowest available tier above it
  const targetRank = TIER_RANK[preference];
  const lower = sortedDesc.find((s) => TIER_RANK[s.qualityTier] < targetRank);
  const chosen = lower ?? sortedDesc[sortedDesc.length - 1];

  const reason =
    sources.length === 1
      ? `Запрошено «${QUALITY_LABELS[preference]}», но у трека доступен один источник: ${chosen.label}`
      : `Запрошено «${QUALITY_LABELS[preference]}» (недоступно) — применён ближайший вариант: ${chosen.label}`;

  return {
    variant: chosen,
    requested: preference,
    exactMatch: false,
    reason,
    availableCount: sources.length,
  };
}
