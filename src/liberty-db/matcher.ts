import {
  extractVersionTags,
  normalizeArtistCanonical,
  normalizeBaseTitle,
  parseSpotifyTrackInput,
  splitArtists,
} from "./parser";
import type { LibertyTrackRecord, MatchCandidate, PlaybackTrackMeta } from "./types";

/**
 * Finds an active replacement strictly by explicit Spotify Track ID.
 * - Never matches by yandexTrackId.
 * - Never auto-replaces records marked as "mismatch".
 * - Never performs fuzzy text-based automatic matching.
 */
export function findExplicitReplacement(
  records: readonly LibertyTrackRecord[],
  spotifyIdOrUri: string | null | undefined,
  globalEnabled: boolean
): LibertyTrackRecord | null {
  if (!globalEnabled || !spotifyIdOrUri) return null;
  const parsed = parseSpotifyTrackInput(spotifyIdOrUri);
  if (!parsed) return null;

  for (const record of records) {
    if (
      record.spotifyTrackId === parsed.id &&
      record.replacementEnabled &&
      record.spotifyMatchStatus !== "mismatch"
    ) {
      return record;
    }
  }
  return null;
}

function tokenJaccard(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const setA = new Set(a.split(" ").filter(Boolean));
  const setB = new Set(b.split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Suggests candidate records for a currently playing Spotify track by title + artist,
 * preserving version distinctions. These are ONLY suggestions for explicit user confirmation.
 */
export function findMatchSuggestions(
  records: readonly LibertyTrackRecord[],
  currentTrack: PlaybackTrackMeta,
  limit = 5
): MatchCandidate[] {
  const targetTitle = normalizeBaseTitle(currentTrack.title || "");
  const targetArtists = splitArtists(currentTrack.artist || "").map(normalizeArtistCanonical).filter(Boolean);
  const targetVersionTags = new Set(extractVersionTags(currentTrack.title || ""));
  if (!targetTitle) return [];

  const targetSpotifyId = currentTrack.spotifyTrackId
    ? parseSpotifyTrackInput(currentTrack.spotifyTrackId)?.id ?? null
    : currentTrack.spotifyUri
      ? parseSpotifyTrackInput(currentTrack.spotifyUri)?.id ?? null
      : null;

  const candidates: MatchCandidate[] = [];

  for (const record of records) {
    if (targetSpotifyId && record.spotifyTrackId === targetSpotifyId) continue;

    const recTitle = normalizeBaseTitle(record.title || "");
    const recArtists = splitArtists(record.artist || "").map(normalizeArtistCanonical).filter(Boolean);
    if (!recTitle) continue;

    const titleScore = tokenJaccard(targetTitle, recTitle);
    if (titleScore < 0.5) continue;

    let artistScore = 0;
    if (targetArtists.length > 0 && recArtists.length > 0) {
      let bestSum = 0;
      for (const ta of targetArtists) {
        let best = 0;
        for (const ra of recArtists) {
          best = Math.max(best, ta === ra ? 1 : tokenJaccard(ta, ra));
        }
        bestSum += best;
      }
      artistScore = bestSum / targetArtists.length;
    }

    const recTags = new Set(extractVersionTags(record.title || "", record.version));
    const versionConflict =
      targetVersionTags.has("remix") !== recTags.has("remix") ||
      targetVersionTags.has("live") !== recTags.has("live") ||
      targetVersionTags.has("acoustic") !== recTags.has("acoustic") ||
      targetVersionTags.has("instrumental") !== recTags.has("instrumental");

    let score = targetArtists.length > 0 && recArtists.length > 0
      ? titleScore * 0.65 + artistScore * 0.35
      : titleScore * 0.65;

    if (versionConflict) score *= 0.6;

    if (score >= 0.5) {
      const reason = versionConflict
        ? "Похожее название, но разные версии (проверьте оригинал/ремикс/live)"
        : titleScore === 1 && artistScore >= 0.9
          ? "Точное совпадение названия и исполнителя"
          : artistScore >= 0.5
            ? "Похожее название и исполнитель"
            : "Похожее название (требуется проверка исполнителя)";
      candidates.push({ record, score: Math.round(score * 100) / 100, reason });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, limit);
}
