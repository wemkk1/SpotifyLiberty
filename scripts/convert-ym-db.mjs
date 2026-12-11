/**
 * Standalone conversion pipeline: converts matched YM Liberty progress data
 * into a clean SpotifyLibertyDB v2 repository (Spotify Track ID only — no YM IDs in working list.json).
 *
 * Usage:
 *   node scripts/convert-ym-db.mjs <spotify-match-progress.json> <output-dir>
 */
import fs from "node:fs";
import path from "node:path";

const progressFile = process.argv[2];
const outDir = process.argv[3];

if (!progressFile || !outDir) {
  console.error("Usage: node scripts/convert-ym-db.mjs <progress.json> <outDir>");
  process.exit(1);
}

const CONFIRMED_AUDIO_SPECS = {
  // Empirically probed MP3 frame headers (bitrate & sample rate)
  "5p2uCis4ErCQcVJbSXYnw9": { format: "MP3", bitrateKbps: 320, sampleRateHz: 44100, qualityTier: "high", confirmed: true },
  "33OCMBzyKH1hOz6QikVZbx": { format: "MP3", bitrateKbps: 320, sampleRateHz: 44100, qualityTier: "high", confirmed: true },
};

function inferFormat(url) {
  const lower = String(url || "").toLowerCase();
  if (lower.endsWith(".flac")) return "FLAC";
  if (lower.endsWith(".wav")) return "WAV";
  if (lower.endsWith(".ogg") || lower.endsWith(".opus")) return "OGG";
  if (lower.endsWith(".m4a")) return "M4A";
  return "MP3";
}

function buildSourceVariant(spId, url) {
  const spec = CONFIRMED_AUDIO_SPECS[spId];
  if (spec) {
    return {
      id: "primary",
      url,
      format: spec.format,
      bitrateKbps: spec.bitrateKbps,
      sampleRateHz: spec.sampleRateHz,
      qualityTier: spec.qualityTier,
      confirmed: true,
      label: `${spec.format} • ${spec.bitrateKbps} kbps • ${(spec.sampleRateHz / 1000).toFixed(1).replace(/\.0$/, "")} kHz`,
    };
  }
  const format = inferFormat(url);
  const qualityTier = format === "FLAC" || format === "WAV" ? "lossless" : "high";
  return {
    id: "primary",
    url,
    format,
    bitrateKbps: null,
    sampleRateHz: null,
    qualityTier,
    confirmed: false,
    label: `${format} • параметры не подтверждены`,
  };
}

const progress = JSON.parse(fs.readFileSync(progressFile, "utf8"));
const entries = Object.values(progress.results || {});
const generatedAt = new Date().toISOString();

const activeTracks = {};
const ambiguousList = [];
const notFoundList = [];
const errorList = [];

let verifiedSourceCount = 0;

for (const item of entries) {
  const src = item.sourceMeta || {};
  if (item.status === "verified" && Array.isArray(item.verifiedTracks) && item.verifiedTracks.length > 0) {
    verifiedSourceCount++;
    for (const vt of item.verifiedTracks) {
      const sp = vt.track;
      if (!sp?.id || !/^[A-Za-z0-9]{22}$/.test(sp.id)) continue;

      const prev = activeTracks[sp.id];
      if (prev && prev.verification.score > vt.score) continue;

      const variant = buildSourceVariant(sp.id, item.audioUrl);

      // Working SpotifyLibertyDB v2 entry — strictly Spotify Track ID, NO yandexTrackId!
      activeTracks[sp.id] = {
        spotifyTrackId: sp.id,
        spotifyUri: `spotify:track:${sp.id}`,
        title: sp.title || src.title || "",
        artists: Array.isArray(sp.artists) && sp.artists.length ? sp.artists : (src.artists || []),
        album: sp.album || src.album || null,
        version: src.version || "Оригинал",
        durationMs: sp.durationMs ?? src.durationMs ?? null,
        audioUrl: item.audioUrl,
        sources: [variant],
        lyrics: null,
        origin: "ym-liberty-db",
        verification: {
          status: "verified",
          score: vt.score,
          checkedAt: generatedAt,
          reason: vt.reason || item.reason,
        },
      };
    }
  } else if (item.status === "ambiguous") {
    ambiguousList.push({
      title: src.title || "",
      artists: src.artists || [],
      album: src.album || null,
      version: src.version || null,
      durationMs: src.durationMs ?? null,
      audioUrl: item.audioUrl,
      origin: "ym-liberty-db",
      status: "ambiguous",
      reason: item.reason,
      candidates: (item.candidates || []).map((c) => ({
        spotifyTrackId: c.track.id,
        spotifyUri: `spotify:track:${c.track.id}`,
        title: c.track.title,
        artists: c.track.artists,
        album: c.track.album,
        durationMs: c.track.durationMs,
        explicit: c.track.explicit,
        score: c.score,
        versionConflict: Boolean(c.versionConflict),
        reason: c.reason,
      })),
    });
  } else if (item.status === "not_found") {
    notFoundList.push({
      title: src.title || "",
      artists: src.artists || [],
      album: src.album || null,
      version: src.version || null,
      durationMs: src.durationMs ?? null,
      audioUrl: item.audioUrl,
      origin: "ym-liberty-db",
      status: "not_found",
      reason: item.reason,
    });
  } else {
    errorList.push({
      title: src.title || "",
      artists: src.artists || [],
      audioUrl: item.audioUrl,
      origin: "ym-liberty-db",
      status: "error",
      reason: item.reason,
    });
  }
}

const sortedTracks = {};
for (const k of Object.keys(activeTracks).sort()) {
  sortedTracks[k] = activeTracks[k];
}

const stats = {
  sourceTotal: progress.total || entries.length,
  processed: entries.length,
  verifiedSourceTracks: verifiedSourceCount,
  activeSpotifyIds: Object.keys(sortedTracks).length,
  ambiguous: ambiguousList.length,
  notFound: notFoundList.length,
  errors: errorList.length,
};

const listJson = {
  schemaVersion: 2,
  dbName: "SpotifyLibertyDB",
  generatedAt,
  sourceAttribution: {
    name: "YM Liberty DB",
    repository: "https://github.com/gagayhhad-tech/ym-liberty-db",
    referenceClient: "https://github.com/gagayhhad-tech/YandexMusicLiberty",
    license: "MIT",
  },
  stats,
  tracks: sortedTracks,
};

const unmatchedJson = {
  schemaVersion: 2,
  dbName: "SpotifyLibertyDB-Unmatched",
  generatedAt,
  stats: {
    ambiguous: ambiguousList.length,
    notFound: notFoundList.length,
    errors: errorList.length,
  },
  ambiguous: ambiguousList,
  notFound: notFoundList,
  errors: errorList,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "list.json"), JSON.stringify(listJson, null, 2), "utf8");
fs.writeFileSync(path.join(outDir, "unmatched.json"), JSON.stringify(unmatchedJson, null, 2), "utf8");

const readme = `# SpotifyLibertyDB

Централизованная база проверенных сопоставлений **Spotify Track ID → источник оригинального аудио** (\`schemaVersion: 2\`, без сторонних YM/Yandex ID в рабочей базе) для расширения [SpotifyLiberty](https://github.com/wemkk1/SpotifyLiberty).

## Статистика (\`${generatedAt}\`)

| Показатель | Количество |
|---|---|
| Исходных записей при конвертации | ${stats.sourceTotal} |
| Подтверждённых сопоставлений (исходных треков) | ${stats.verifiedSourceTracks} |
| Активных проверенных Spotify Track ID в \`list.json\` | ${stats.activeSpotifyIds} |
| Неоднозначных кандидатов (\`unmatched.json\`) | ${stats.ambiguous} |
| Не найдено в каталоге Spotify (\`unmatched.json\`) | ${stats.notFound} |
| Ошибок обработки | ${stats.errors} |

## Формат \`list.json\` (\`schemaVersion: 2\`)

- Основной индекс — \`tracks["<spotifyTrackId>"]\`.
- Поле \`sources\` содержит массив доступных вариантов качества (\`format\`, \`bitrateKbps\`, \`sampleRateHz\`, \`qualityTier\`, \`confirmed\`). Параметры битрейта и частоты указываются только при фактической проверке заголовков; для непроверенных файлов \`confirmed: false\`.
- Необязательное поле \`lyrics\` поддерживает \`{ url, format: "lrc" | "json" | "text", offsetMs }\` для текстов, синхронизированных с оригинальной записью.
- Промежуточные ID исходных каталогов используются только на этапе конвертации (\`scripts/convert-ym-db.mjs\`) и не хранятся в рабочей базе.

## Атрибуция и лицензия

- Репозиторий содержит только метаданные и ссылки на источники аудио.
- Атрибуция исходного каталога: [gagayhhad-tech/ym-liberty-db](https://github.com/gagayhhad-tech/ym-liberty-db) / [gagayhhad-tech/YandexMusicLiberty](https://github.com/gagayhhad-tech/YandexMusicLiberty) (MIT License).
`;

fs.writeFileSync(path.join(outDir, "README.md"), readme, "utf8");
console.log("Converted SpotifyLibertyDB v2 (no YM IDs):", JSON.stringify(stats, null, 2));
