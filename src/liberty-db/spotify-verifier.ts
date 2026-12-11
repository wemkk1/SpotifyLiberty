import {
  extractVersionTags,
  isYandexTrackId,
  normalizeArtistCanonical,
  normalizeBaseTitle,
  parseSpotifyTrackInput,
  splitArtists,
} from "./parser";
import type {
  LibertyTrackRecord,
  SourceTrackMeta,
  SpotifyMatchStatus,
  SpotifyTrackCandidate,
  SpotifyTrackMeta,
  VersionTag,
} from "./types";

const HARD_VERSION_TAGS: readonly VersionTag[] = [
  "remix",
  "live",
  "acoustic",
  "instrumental",
  "slowed",
  "sped_up",
];

export interface SpotifyCatalogClient {
  getTrackById(spotifyTrackId: string, signal?: AbortSignal): Promise<SpotifyTrackMeta | null>;
  searchTracks(query: string, limit?: number, signal?: AbortSignal): Promise<SpotifyTrackMeta[]>;
}

export interface YandexMetadataClient {
  getTrackMeta(yandexTrackId: string, signal?: AbortSignal): Promise<SourceTrackMeta | null>;
}

export interface VerificationResult {
  spotifyTrackId: string | null;
  spotifyUri: string | null;
  spotifyMatchStatus: SpotifyMatchStatus;
  spotifyMatchReason: string;
  spotifyMatchCheckedAt: string;
  spotifyMatchManuallyConfirmed: boolean;
  spotifyMatchCandidates: SpotifyTrackCandidate[];
  sourceMeta: SourceTrackMeta | null;
  spotifyMeta: SpotifyTrackMeta | null;
  /** Optional enriched display fields if record had placeholder title */
  enrichedTitle?: string;
  enrichedArtist?: string;
  enrichedAlbum?: string | null;
  enrichedDurationMs?: number | null;
  enrichedIsrc?: string | null;
}

export interface RecheckBatchStats {
  total: number;
  processed: number;
  verified: number;
  ambiguous: number;
  notFound: number;
  mismatch: number;
  errors: number;
  cancelled: boolean;
}

export class RateLimitError extends Error {
  retryAfterMs: number;
  constructor(message: string, retryAfterMs = 2000) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

function tokenJaccard(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const setA = new Set(a.split(" ").filter(Boolean));
  const setB = new Set(b.split(" ").filter(Boolean));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function computeArtistSimilarity(sourceArtists: string[], spotifyArtists: string[]): number {
  const sCanon = sourceArtists.map(normalizeArtistCanonical).filter(Boolean);
  const tCanon = spotifyArtists.map(normalizeArtistCanonical).filter(Boolean);
  if (sCanon.length === 0 || tCanon.length === 0) return 0;

  let matched = 0;
  for (const sa of sCanon) {
    let best = 0;
    for (const ta of tCanon) {
      if (sa === ta) {
        best = 1;
        break;
      }
      best = Math.max(best, tokenJaccard(sa, ta));
    }
    matched += best;
  }

  // Symmetric recall + precision
  let matchedRev = 0;
  for (const ta of tCanon) {
    let best = 0;
    for (const sa of sCanon) {
      if (ta === sa) {
        best = 1;
        break;
      }
      best = Math.max(best, tokenJaccard(ta, sa));
    }
    matchedRev += best;
  }

  const recall = matched / sCanon.length;
  const precision = matchedRev / tCanon.length;
  return recall * 0.65 + precision * 0.35;
}

/**
 * Evaluates how well a Spotify catalog track matches a source track,
 * preserving distinctions between original, remix, live, remaster, clean, and explicit.
 */
export function evaluateSpotifyCandidate(
  source: SourceTrackMeta,
  candidate: SpotifyTrackMeta
): SpotifyTrackCandidate {
  const srcBase = normalizeBaseTitle(source.title);
  const candBase = normalizeBaseTitle(candidate.title);
  const titleSim = tokenJaccard(srcBase, candBase);
  const artistSim = computeArtistSimilarity(source.artists, candidate.artists);

  const srcTags = new Set(extractVersionTags(source.title, source.version, source.explicit));
  const candTags = new Set(extractVersionTags(candidate.title, null, candidate.explicit));

  // Hard version conflict check: remix/live/acoustic/instrumental/slowed/sped_up MUST match
  const conflictingTags: VersionTag[] = [];
  for (const tag of HARD_VERSION_TAGS) {
    if (srcTags.has(tag) !== candTags.has(tag)) {
      conflictingTags.push(tag);
    }
  }
  const versionConflict = conflictingTags.length > 0;

  // Remaster difference is softer (warning, blocks blind auto-confirm unless ISRC matches)
  const remasterDiff = srcTags.has("remaster") !== candTags.has("remaster");
  const radioEditDiff = srcTags.has("radio_edit") !== candTags.has("radio_edit");

  // Detect explicit/original source -> clean/censored Spotify replacement pair
  const isReplacementVersionPair =
    !versionConflict &&
    ((srcTags.has("explicit") && !candTags.has("explicit")) ||
      candTags.has("clean") ||
      (source.explicit === true && candidate.explicit === false));

  // ISRC match
  const isrcMatch = Boolean(
    source.isrc &&
      candidate.isrc &&
      source.isrc.trim().toUpperCase() === candidate.isrc.trim().toUpperCase()
  );

  // Duration comparison
  let durationDeltaSec: number | null = null;
  let durationBonus = 0;
  if (source.durationMs && candidate.durationMs && source.durationMs > 0 && candidate.durationMs > 0) {
    durationDeltaSec = Math.abs(source.durationMs - candidate.durationMs) / 1000;
    if (durationDeltaSec <= 5) {
      durationBonus = 0.15;
    } else if (durationDeltaSec <= 15) {
      durationBonus = 0.05;
    } else if (durationDeltaSec > 30) {
      durationBonus = -0.25;
    }
  }

  let score = titleSim * 0.48 + artistSim * 0.37 + durationBonus;
  if (isrcMatch) {
    score = Math.min(1, score + 0.35);
  }
  if (versionConflict) {
    score = Math.max(0, score - 0.45);
  } else if (remasterDiff || radioEditDiff) {
    score = Math.max(0, score - 0.1);
  }

  score = Math.max(0, Math.min(1, Math.round(score * 1000) / 1000));

  const reasons: string[] = [];
  if (isrcMatch) reasons.push("совпадение ISRC");
  if (titleSim >= 0.95) reasons.push("точное название");
  else if (titleSim >= 0.6) reasons.push("похожее название");
  else reasons.push("слабое совпадение названия");

  if (artistSim >= 0.85) reasons.push("исполнители совпадают");
  else if (artistSim >= 0.4) reasons.push("частичное совпадение исполнителей");
  else reasons.push("исполнители не совпадают");

  if (durationDeltaSec !== null) {
    reasons.push(`разница длительности ${Math.round(durationDeltaSec)} с`);
  }
  if (versionConflict) {
    reasons.push(`конфликт версий (${conflictingTags.join(", ")})`);
  } else if (remasterDiff) {
    reasons.push("различие remaster");
  } else if (radioEditDiff) {
    reasons.push("различие radio edit");
  } else if (isReplacementVersionPair) {
    reasons.push("оригинал → clean/цензурированная версия Spotify");
  }

  return {
    track: candidate,
    score,
    reason: reasons.join("; "),
    versionConflict,
    isReplacementVersionPair,
  };
}

function hasSufficientSourceMeta(meta: SourceTrackMeta): boolean {
  const title = (meta.title || "").trim();
  if (!title || /^Яндекс ID\s+\d+$/i.test(title) || title === "Без названия") {
    return false;
  }
  return meta.artists.filter(Boolean).length > 0;
}

function buildSourceMetaFromRecord(record: LibertyTrackRecord): SourceTrackMeta {
  if (record.sourceMeta && hasSufficientSourceMeta(record.sourceMeta)) {
    return { ...record.sourceMeta };
  }
  return {
    title: record.title,
    artists: splitArtists(record.artist),
    album: record.album,
    durationMs: record.durationMs,
    isrc: record.isrc,
    version: record.version || null,
    explicit: null,
  };
}

async function withRetries<T>(
  fn: () => Promise<T>,
  signal?: AbortSignal,
  maxRetries = 2
): Promise<T> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) {
      throw new DOMException("Операция отменена", "AbortError");
    }
    try {
      return await fn();
    } catch (err: unknown) {
      if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      const delayMs =
        err instanceof RateLimitError ? Math.min(err.retryAfterMs, 10000) : 600 * (attempt + 1);
      attempt++;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(new DOMException("Операция отменена", "AbortError"));
          },
          { once: true }
        );
      });
    }
  }
}

/**
 * Verifies a single LibertyDB record against the Spotify catalog:
 * 1. Enriches source metadata from Yandex Music (if yandexTrackId exists and metadata is missing).
 * 2. If spotifyTrackId is already set, verifies its existence and metadata consistency.
 * 3. Otherwise searches Spotify catalog, evaluates candidates with version preservation,
 *    auto-confirms ONLY unambiguous high-confidence matches, and stores candidates for manual confirmation.
 */
export async function verifyTrackRecordAgainstSpotify(
  record: LibertyTrackRecord,
  spotifyClient: SpotifyCatalogClient,
  yandexClient?: YandexMetadataClient | null,
  signal?: AbortSignal
): Promise<VerificationResult> {
  const checkedAt = new Date().toISOString();
  let sourceMeta = buildSourceMetaFromRecord(record);
  let enrichedTitle: string | undefined;
  let enrichedArtist: string | undefined;
  let enrichedAlbum: string | null | undefined;
  let enrichedDurationMs: number | null | undefined;
  let enrichedIsrc: string | null | undefined;

  // Step 1: Enrich source metadata from Yandex Music if available and needed
  if (
    record.yandexTrackId &&
    yandexClient &&
    (!hasSufficientSourceMeta(sourceMeta) || !sourceMeta.durationMs || !sourceMeta.album)
  ) {
    try {
      const ymMeta = await withRetries(
        () => yandexClient.getTrackMeta(record.yandexTrackId!, signal),
        signal,
        1
      );
      if (ymMeta && ymMeta.title) {
        sourceMeta = {
          title: hasSufficientSourceMeta(sourceMeta) ? sourceMeta.title : ymMeta.title,
          artists: sourceMeta.artists.length > 0 ? sourceMeta.artists : ymMeta.artists,
          album: sourceMeta.album || ymMeta.album,
          durationMs: sourceMeta.durationMs || ymMeta.durationMs,
          isrc: sourceMeta.isrc || ymMeta.isrc,
          version: sourceMeta.version || ymMeta.version,
          explicit: sourceMeta.explicit ?? ymMeta.explicit,
        };
        if (/^Яндекс ID\s+\d+$/i.test(record.title) || !record.title.trim()) {
          enrichedTitle = ymMeta.title;
        }
        if (!record.artist.trim() && ymMeta.artists.length > 0) {
          enrichedArtist = ymMeta.artists.join(", ");
        }
        if (!record.album && ymMeta.album) enrichedAlbum = ymMeta.album;
        if (!record.durationMs && ymMeta.durationMs) enrichedDurationMs = ymMeta.durationMs;
        if (!record.isrc && ymMeta.isrc) enrichedIsrc = ymMeta.isrc;
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      // Non-fatal: continue with whatever metadata we have
    }
  }

  // Guard: detect Yandex ID accidentally placed in spotifyTrackId
  if (
    record.spotifyTrackId &&
    (isYandexTrackId(record.spotifyTrackId) ||
      (record.yandexTrackId && record.spotifyTrackId === record.yandexTrackId) ||
      !parseSpotifyTrackInput(record.spotifyTrackId))
  ) {
    return {
      spotifyTrackId: null,
      spotifyUri: null,
      spotifyMatchStatus: "mismatch",
      spotifyMatchReason:
        "В поле Spotify Track ID обнаружен некорректный или Яндекс ID — поле очищено, требуется сопоставление.",
      spotifyMatchCheckedAt: checkedAt,
      spotifyMatchManuallyConfirmed: false,
      spotifyMatchCandidates: [],
      sourceMeta,
      spotifyMeta: null,
      enrichedTitle,
      enrichedArtist,
      enrichedAlbum,
      enrichedDurationMs,
      enrichedIsrc,
    };
  }

  // Step 2: If Spotify Track ID is already assigned, verify it actually exists & matches metadata
  if (record.spotifyTrackId) {
    try {
      const existingSpotify = await withRetries(
        () => spotifyClient.getTrackById(record.spotifyTrackId!, signal),
        signal
      );

      if (!existingSpotify) {
        return {
          spotifyTrackId: record.spotifyTrackId,
          spotifyUri: `spotify:track:${record.spotifyTrackId}`,
          spotifyMatchStatus: "mismatch",
          spotifyMatchReason: `Трек Spotify с ID ${record.spotifyTrackId} не найден в каталоге Spotify.`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: false,
          spotifyMatchCandidates: [],
          sourceMeta,
          spotifyMeta: null,
          enrichedTitle,
          enrichedArtist,
          enrichedAlbum,
          enrichedDurationMs,
          enrichedIsrc,
        };
      }

      if (!hasSufficientSourceMeta(sourceMeta)) {
        // User manually linked a track without local metadata: populate from Spotify if manually confirmed
        return {
          spotifyTrackId: existingSpotify.id,
          spotifyUri: existingSpotify.uri,
          spotifyMatchStatus: record.spotifyMatchManuallyConfirmed ? "verified" : "unverified",
          spotifyMatchReason: record.spotifyMatchManuallyConfirmed
            ? `Подтверждено вручную: ${existingSpotify.artists.join(", ")} — ${existingSpotify.title}`
            : `ID существует (${existingSpotify.artists.join(", ")} — ${existingSpotify.title}), но недостаточно метаданных источника для автопроверки.`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
          spotifyMatchCandidates: [],
          sourceMeta,
          spotifyMeta: existingSpotify,
          enrichedTitle,
          enrichedArtist,
          enrichedAlbum,
          enrichedDurationMs,
          enrichedIsrc,
        };
      }

      const evalRes = evaluateSpotifyCandidate(sourceMeta, existingSpotify);
      const isStrongMatch = !evalRes.versionConflict && evalRes.score >= 0.72;

      if (isStrongMatch) {
        return {
          spotifyTrackId: existingSpotify.id,
          spotifyUri: existingSpotify.uri,
          spotifyMatchStatus: "verified",
          spotifyMatchReason: `Проверено (${Math.round(evalRes.score * 100)}%): ${evalRes.reason}`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
          spotifyMatchCandidates: [evalRes],
          sourceMeta,
          spotifyMeta: existingSpotify,
          enrichedTitle,
          enrichedArtist,
          enrichedAlbum,
          enrichedDurationMs,
          enrichedIsrc,
        };
      }

      if (record.spotifyMatchManuallyConfirmed) {
        return {
          spotifyTrackId: existingSpotify.id,
          spotifyUri: existingSpotify.uri,
          spotifyMatchStatus: "verified",
          spotifyMatchReason: `Подтверждено вручную (трек существует в Spotify: ${existingSpotify.artists.join(", ")} — ${existingSpotify.title}; примечание: ${evalRes.reason})`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: true,
          spotifyMatchCandidates: [evalRes],
          sourceMeta,
          spotifyMeta: existingSpotify,
          enrichedTitle,
          enrichedArtist,
          enrichedAlbum,
          enrichedDurationMs,
          enrichedIsrc,
        };
      }

      // Assigned Spotify ID does NOT match source metadata -> mark mismatch & search candidates
      const searchCandidates = await searchAndRankCandidates(sourceMeta, spotifyClient, signal);
      return {
        spotifyTrackId: record.spotifyTrackId,
        spotifyUri: `spotify:track:${record.spotifyTrackId}`,
        spotifyMatchStatus: "mismatch",
        spotifyMatchReason: `Несовпадение метаданных: в Spotify указан «${existingSpotify.artists.join(", ")} — ${existingSpotify.title}» (${evalRes.reason}).`,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: searchCandidates,
        sourceMeta,
        spotifyMeta: existingSpotify,
        enrichedTitle,
        enrichedArtist,
        enrichedAlbum,
        enrichedDurationMs,
        enrichedIsrc,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      return {
        spotifyTrackId: record.spotifyTrackId,
        spotifyUri: record.spotifyUri,
        spotifyMatchStatus: "error",
        spotifyMatchReason: `Ошибка проверки Spotify ID: ${err instanceof Error ? err.message : String(err)}`,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
        spotifyMatchCandidates: record.spotifyMatchCandidates,
        sourceMeta,
        spotifyMeta: record.spotifyMeta,
        enrichedTitle,
        enrichedArtist,
        enrichedAlbum,
        enrichedDurationMs,
        enrichedIsrc,
      };
    }
  }

  // Step 3: No Spotify Track ID yet -> search Spotify catalog if we have enough metadata
  if (!hasSufficientSourceMeta(sourceMeta)) {
    return {
      spotifyTrackId: null,
      spotifyUri: null,
      spotifyMatchStatus: "unverified",
      spotifyMatchReason:
        "Недостаточно метаданных (название и исполнитель) для поиска в Spotify. Заполните поля вручную или проверьте доступность метаданных.",
      spotifyMatchCheckedAt: checkedAt,
      spotifyMatchManuallyConfirmed: false,
      spotifyMatchCandidates: [],
      sourceMeta,
      spotifyMeta: null,
      enrichedTitle,
      enrichedArtist,
      enrichedAlbum,
      enrichedDurationMs,
      enrichedIsrc,
    };
  }

  try {
    const ranked = await searchAndRankCandidates(sourceMeta, spotifyClient, signal);
    if (ranked.length === 0) {
      return {
        spotifyTrackId: null,
        spotifyUri: null,
        spotifyMatchStatus: "not_found",
        spotifyMatchReason: `В каталоге Spotify не найдено совпадений для «${sourceMeta.artists.join(", ")} — ${sourceMeta.title}».`,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: [],
        sourceMeta,
        spotifyMeta: null,
        enrichedTitle,
        enrichedArtist,
        enrichedAlbum,
        enrichedDurationMs,
        enrichedIsrc,
      };
    }

    const top = ranked[0];
    const second = ranked[1];
    const scoreGap = second ? top.score - second.score : 1;
    const isAutoConfirmable =
      !top.versionConflict &&
      top.score >= 0.85 &&
      scoreGap >= 0.08 &&
      (!sourceMeta.durationMs ||
        !top.track.durationMs ||
        Math.abs(sourceMeta.durationMs - top.track.durationMs) <= 15000);

    if (isAutoConfirmable) {
      return {
        spotifyTrackId: top.track.id,
        spotifyUri: top.track.uri,
        spotifyMatchStatus: "verified",
        spotifyMatchReason: `Автоподтверждено (${Math.round(top.score * 100)}%): ${top.reason}`,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: ranked,
        sourceMeta,
        spotifyMeta: top.track,
        enrichedTitle,
        enrichedArtist,
        enrichedAlbum,
        enrichedDurationMs,
        enrichedIsrc,
      };
    }

    const ambiguityReason = top.versionConflict
      ? `Найдены кандидаты, но есть конфликт версий (${top.reason}). Требуется ручное подтверждение.`
      : second && scoreGap < 0.08
        ? `Найдено несколько близких кандидатов в Spotify (${Math.round(top.score * 100)}% vs ${Math.round(second.score * 100)}%). Выберите нужную версию вручную.`
        : `Недостаточная уверенность автоподтверждения (${Math.round(top.score * 100)}%: ${top.reason}). Подтвердите кандидата вручную.`;

    return {
      spotifyTrackId: null,
      spotifyUri: null,
      spotifyMatchStatus: "ambiguous",
      spotifyMatchReason: ambiguityReason,
      spotifyMatchCheckedAt: checkedAt,
      spotifyMatchManuallyConfirmed: false,
      spotifyMatchCandidates: ranked,
      sourceMeta,
      spotifyMeta: null,
      enrichedTitle,
      enrichedArtist,
      enrichedAlbum,
      enrichedDurationMs,
      enrichedIsrc,
    };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    return {
      spotifyTrackId: null,
      spotifyUri: null,
      spotifyMatchStatus: "error",
      spotifyMatchReason: `Ошибка поиска в Spotify: ${err instanceof Error ? err.message : String(err)}`,
      spotifyMatchCheckedAt: checkedAt,
      spotifyMatchManuallyConfirmed: false,
      spotifyMatchCandidates: [],
      sourceMeta,
      spotifyMeta: null,
      enrichedTitle,
      enrichedArtist,
      enrichedAlbum,
      enrichedDurationMs,
      enrichedIsrc,
    };
  }
}

async function searchAndRankCandidates(
  source: SourceTrackMeta,
  spotifyClient: SpotifyCatalogClient,
  signal?: AbortSignal
): Promise<SpotifyTrackCandidate[]> {
  const queries: string[] = [];
  if (source.isrc) {
    queries.push(`isrc:${source.isrc}`);
  }
  const primaryArtist = source.artists[0] || "";
  const fullArtists = source.artists.join(" ");
  if (fullArtists) {
    queries.push(`${fullArtists} ${source.title}`);
    if (primaryArtist && primaryArtist !== fullArtists) {
      queries.push(`${primaryArtist} ${source.title}`);
    }
  } else {
    queries.push(source.title);
  }

  const seen = new Map<string, SpotifyTrackMeta>();
  for (const q of queries) {
    const items = await withRetries(() => spotifyClient.searchTracks(q, 8, signal), signal);
    for (const item of items) {
      if (!seen.has(item.id)) {
        seen.set(item.id, item);
      }
    }
    if (seen.size >= 8) break;
  }

  const evaluated = Array.from(seen.values()).map((t) => evaluateSpotifyCandidate(source, t));
  evaluated.sort((a, b) => b.score - a.score);
  return evaluated.filter((c) => c.score >= 0.35).slice(0, 5);
}

/**
 * Spicetify runtime Spotify catalog client.
 * Uses Spotify Desktop's native GraphQL API (Spicetify.GraphQL.Request) for search & track lookup,
 * with fallback to Spicetify.CosmosAsync REST API. No passwords, cookies, or Developer API keys needed.
 */
export class SpicetifyCatalogClient implements SpotifyCatalogClient {
  private static readonly FALLBACK_SEARCH_TRACKS_DEF = {
    name: "searchTracks",
    operation: "query",
    sha256Hash: "b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751",
    value: null,
  };

  private static readonly FALLBACK_GET_TRACK_DEF = {
    name: "getTrack",
    operation: "query",
    sha256Hash: "e7b1bf4e95cb3d733d48b442f93006e9712fd504e8b88d7a82e6e3bac9306a6b",
    value: null,
  };

  private mapGraphQLTrack(raw: Record<string, unknown>): SpotifyTrackMeta | null {
    const uri = typeof raw.uri === "string" ? raw.uri : null;
    const rawId = typeof raw.id === "string" ? raw.id : null;
    const parsed = parseSpotifyTrackInput(uri || rawId);
    if (!parsed) return null;

    const artistsObj = raw.artists as { items?: Array<{ profile?: { name?: string }; name?: string }> } | undefined;
    const firstArtistObj = raw.firstArtist as { items?: Array<{ profile?: { name?: string } }> } | undefined;
    const otherArtistsObj = raw.otherArtists as { items?: Array<{ profile?: { name?: string } }> } | undefined;

    let artists: string[] = [];
    if (Array.isArray(artistsObj?.items)) {
      artists = artistsObj.items
        .map((a) => String(a?.profile?.name || a?.name || "").trim())
        .filter(Boolean);
    } else {
      const merged = [...(firstArtistObj?.items || []), ...(otherArtistsObj?.items || [])];
      artists = merged.map((a) => String(a?.profile?.name || "").trim()).filter(Boolean);
    }

    const albumObj = raw.albumOfTrack as { name?: string } | undefined;
    const durObj = raw.duration as { totalMilliseconds?: number } | undefined;
    const trackDurObj = raw.trackDuration as { totalMilliseconds?: number } | undefined;
    const durationMs =
      typeof durObj?.totalMilliseconds === "number"
        ? durObj.totalMilliseconds
        : typeof trackDurObj?.totalMilliseconds === "number"
          ? trackDurObj.totalMilliseconds
          : null;

    const ratingObj = raw.contentRating as { label?: string } | undefined;
    const explicit =
      ratingObj?.label === "EXPLICIT" ? true : ratingObj?.label === "NONE" ? false : null;

    return {
      id: parsed.id,
      uri: parsed.uri,
      title: String(raw.name || ""),
      artists,
      album: albumObj?.name ? String(albumObj.name) : null,
      durationMs,
      isrc: null,
      explicit,
      url: `https://open.spotify.com/track/${parsed.id}`,
    };
  }

  private mapRestTrack(raw: Record<string, unknown>): SpotifyTrackMeta | null {
    const id = typeof raw.id === "string" ? raw.id : null;
    if (!id || !parseSpotifyTrackInput(id)) return null;
    const artistsRaw = Array.isArray(raw.artists) ? raw.artists : [];
    const artists = artistsRaw
      .map((a) => (a && typeof a === "object" ? String((a as { name?: string }).name || "") : ""))
      .filter(Boolean);
    const albumObj = raw.album && typeof raw.album === "object" ? (raw.album as { name?: string }) : null;
    const extIds =
      raw.external_ids && typeof raw.external_ids === "object"
        ? (raw.external_ids as { isrc?: string })
        : null;
    return {
      id,
      uri: `spotify:track:${id}`,
      title: String(raw.name || ""),
      artists,
      album: albumObj?.name ? String(albumObj.name) : null,
      durationMs: typeof raw.duration_ms === "number" ? raw.duration_ms : null,
      isrc: extIds?.isrc ? String(extIds.isrc) : null,
      explicit: typeof raw.explicit === "boolean" ? raw.explicit : null,
      url: `https://open.spotify.com/track/${id}`,
    };
  }

  async getTrackById(spotifyTrackId: string, signal?: AbortSignal): Promise<SpotifyTrackMeta | null> {
    if (signal?.aborted) throw new DOMException("Операция отменена", "AbortError");

    // 1. Primary: Spotify Desktop native GraphQL getTrack
    if (typeof Spicetify !== "undefined" && Spicetify.GraphQL?.Request) {
      try {
        const def =
          Spicetify.GraphQL.Definitions?.getTrack ?? SpicetifyCatalogClient.FALLBACK_GET_TRACK_DEF;
        const resp = await Spicetify.GraphQL.Request(def, {
          uri: `spotify:track:${spotifyTrackId}`,
        });
        const union = resp?.data?.trackUnion;
        if (union && union.__typename !== "NotFound" && union.name) {
          const mapped = this.mapGraphQLTrack(union as Record<string, unknown>);
          if (mapped) return mapped;
        }
      } catch {
        // Fall through to REST fallback
      }
    }

    // 2. Fallback: CosmosAsync Web API
    try {
      const resp = await Spicetify.CosmosAsync.get(
        `https://api.spotify.com/v1/tracks/${encodeURIComponent(spotifyTrackId)}`
      );
      if (!resp || resp.error) {
        if (resp?.error?.status === 404) return null;
        if (resp?.error?.status === 429) throw new RateLimitError("Превышен лимит запросов Spotify API (429)", 3000);
        return null;
      }
      return this.mapRestTrack(resp as Record<string, unknown>);
    } catch (err: unknown) {
      const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
      if (status === 404) return null;
      if (status === 429) throw new RateLimitError("Превышен лимит запросов Spotify API (429)", 3000);
      return null;
    }
  }

  async searchTracks(query: string, limit = 8, signal?: AbortSignal): Promise<SpotifyTrackMeta[]> {
    if (signal?.aborted) throw new DOMException("Операция отменена", "AbortError");

    // 1. Primary: Spotify Desktop native GraphQL searchTracks
    if (typeof Spicetify !== "undefined" && Spicetify.GraphQL?.Request) {
      try {
        const def =
          Spicetify.GraphQL.Definitions?.searchTracks ??
          SpicetifyCatalogClient.FALLBACK_SEARCH_TRACKS_DEF;
        const resp = await Spicetify.GraphQL.Request(def, {
          searchTerm: query,
          offset: 0,
          limit,
          numberOfTopResults: 5,
          includeAudiobooks: false,
          includeArtistHasConcertsField: false,
          includePreReleases: false,
          includeLocalConcertsField: false,
          includeAuthors: false,
        });
        const items = resp?.data?.searchV2?.tracksV2?.items;
        if (Array.isArray(items) && items.length > 0) {
          const mapped = items
            .map((entry: { item?: { data?: Record<string, unknown> } }) =>
              entry?.item?.data ? this.mapGraphQLTrack(entry.item.data) : null
            )
            .filter((x: SpotifyTrackMeta | null): x is SpotifyTrackMeta => x !== null);
          if (mapped.length > 0) return mapped;
        }
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 429) {
          throw new RateLimitError("Превышен лимит запросов Spotify GraphQL (429)", 3000);
        }
      }
    }

    // 2. Fallback: CosmosAsync Web API
    const url = `https://api.spotify.com/v1/search?type=track&limit=${limit}&q=${encodeURIComponent(query)}`;
    try {
      const resp = await Spicetify.CosmosAsync.get(url);
      if (resp?.error?.status === 429) {
        throw new RateLimitError("Превышен лимит запросов Spotify API (429)", 3000);
      }
      const items = resp?.tracks?.items;
      if (!Array.isArray(items)) return [];
      return items
        .map((item: Record<string, unknown>) => this.mapRestTrack(item))
        .filter((x: SpotifyTrackMeta | null): x is SpotifyTrackMeta => x !== null);
    } catch (err: unknown) {
      const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
      if (status === 429) throw new RateLimitError("Превышен лимит запросов Spotify API (429)", 3000);
      return [];
    }
  }
}

/**
 * Public Yandex Music metadata fetcher (no credentials required).
 */
export class PublicYandexMetadataClient implements YandexMetadataClient {
  async getTrackMeta(yandexTrackId: string, signal?: AbortSignal): Promise<SourceTrackMeta | null> {
    const resp = await fetch(`https://api.music.yandex.net/tracks/${encodeURIComponent(yandexTrackId)}`, {
      signal,
    });
    if (resp.status === 429) {
      const retrySec = Number(resp.headers.get("retry-after") || "3");
      throw new RateLimitError("Ограничение запросов Яндекс Музыки (429)", retrySec * 1000);
    }
    if (!resp.ok) return null;
    const data = (await resp.json()) as { result?: Array<Record<string, unknown>> };
    const t = data?.result?.[0];
    if (!t || typeof t.title !== "string") return null;

    const artists = Array.isArray(t.artists)
      ? t.artists.map((a) => String((a as { name?: string }).name || "")).filter(Boolean)
      : [];
    const albums = Array.isArray(t.albums) ? t.albums : [];
    const firstAlbum = albums[0] && typeof albums[0] === "object" ? (albums[0] as { title?: string }) : null;

    return {
      title: t.title,
      artists,
      album: firstAlbum?.title ? String(firstAlbum.title) : null,
      durationMs: typeof t.durationMs === "number" ? t.durationMs : null,
      isrc: typeof t.isrc === "string" ? t.isrc : null,
      version: typeof t.version === "string" ? t.version : null,
      explicit: t.contentWarning === "explicit" ? true : null,
    };
  }
}
