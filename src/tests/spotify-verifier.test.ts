import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateSpotifyCandidate,
  RateLimitError,
  verifyTrackRecordAgainstSpotify,
  type SpotifyCatalogClient,
  type YandexMetadataClient,
} from "../liberty-db/spotify-verifier";
import type { LibertyTrackRecord, SourceTrackMeta, SpotifyTrackMeta } from "../liberty-db/types";

function makeBaseRecord(overrides: Partial<LibertyTrackRecord>): LibertyTrackRecord {
  return {
    id: "ym_48591491",
    spotifyTrackId: null,
    spotifyUri: null,
    yandexTrackId: "48591491",
    spotifyMatchStatus: "unverified",
    spotifyMatchReason: null,
    spotifyMatchCheckedAt: null,
    spotifyMatchManuallyConfirmed: false,
    spotifyMatchCandidates: [],
    title: "Яндекс ID 48591491",
    artist: "",
    album: null,
    version: "YM Liberty",
    isrc: null,
    coverUrl: null,
    durationMs: null,
    sourceMeta: null,
    spotifyMeta: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/48591491.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: false,
    origin: "ym-liberty-db",
    originUrl: "https://example.com/48591491.mp3",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("evaluateSpotifyCandidate blocks Remix/Live from matching Original and recognizes explicit->clean replacement pair", () => {
  const source: SourceTrackMeta = {
    title: "Холодное оружие",
    artists: ["Sqwore", "rizza"],
    album: null,
    durationMs: 145000,
    isrc: null,
    version: "Оригинал",
    explicit: true,
  };

  const remixCand: SpotifyTrackMeta = {
    id: "111111111111111111111a",
    uri: "spotify:track:111111111111111111111a",
    title: "Холодное оружие (Remix)",
    artists: ["Sqwore", "TREEPSIDE"],
    album: "Remix Single",
    durationMs: 146000,
    isrc: null,
    explicit: true,
    url: "https://open.spotify.com/track/111111111111111111111a",
  };

  const cleanOrigCand: SpotifyTrackMeta = {
    id: "222222222222222222222b",
    uri: "spotify:track:222222222222222222222b",
    title: "Холодное оружие",
    artists: ["Sqwore", "rizza"],
    album: "Single",
    durationMs: 145500,
    isrc: null,
    explicit: false,
    url: "https://open.spotify.com/track/222222222222222222222b",
  };

  const remixEval = evaluateSpotifyCandidate(source, remixCand);
  const origEval = evaluateSpotifyCandidate(source, cleanOrigCand);

  assert.equal(remixEval.versionConflict, true);
  assert.ok(remixEval.score < 0.6);

  assert.equal(origEval.versionConflict, false);
  assert.equal(origEval.isReplacementVersionPair, true);
  assert.ok(origEval.score >= 0.95);
});

test("verifyTrackRecordAgainstSpotify enriches from Yandex metadata and auto-confirms unambiguous Spotify match", async () => {
  const ymClient: YandexMetadataClient = {
    async getTrackMeta(id) {
      assert.equal(id, "48591491");
      return {
        title: "ЧП",
        artists: ["Баста", "GUF"],
        album: "Баста / Гуф",
        durationMs: 315170,
        isrc: null,
        version: null,
        explicit: true,
      };
    },
  };

  const spClient: SpotifyCatalogClient = {
    async getTrackById() {
      return null;
    },
    async searchTracks() {
      return [
        {
          id: "3k9AbCdEfGhIjKlMnOpQrS",
          uri: "spotify:track:3k9AbCdEfGhIjKlMnOpQrS",
          title: "ЧП",
          artists: ["Баста", "Гуф"],
          album: "Баста / Гуф",
          durationMs: 315000,
          isrc: "RUA1B1000012",
          explicit: false,
          url: "https://open.spotify.com/track/3k9AbCdEfGhIjKlMnOpQrS",
        },
        {
          id: "9x9AbCdEfGhIjKlMnOpQrT",
          uri: "spotify:track:9x9AbCdEfGhIjKlMnOpQrT",
          title: "ЧП (Live)",
          artists: ["Баста", "Гуф"],
          album: "Live",
          durationMs: 340000,
          isrc: null,
          explicit: false,
          url: "https://open.spotify.com/track/9x9AbCdEfGhIjKlMnOpQrT",
        },
      ];
    },
  };

  const res = await verifyTrackRecordAgainstSpotify(makeBaseRecord({}), spClient, ymClient);
  assert.equal(res.spotifyMatchStatus, "verified");
  assert.equal(res.spotifyTrackId, "3k9AbCdEfGhIjKlMnOpQrS");
  assert.equal(res.enrichedTitle, "ЧП");
  assert.equal(res.enrichedArtist, "Баста, GUF");
});

test("verifyTrackRecordAgainstSpotify flags ambiguous candidates when two releases score equally", async () => {
  const spClient: SpotifyCatalogClient = {
    async getTrackById() {
      return null;
    },
    async searchTracks() {
      return [
        {
          id: "1a1AbCdEfGhIjKlMnOpQrS",
          uri: "spotify:track:1a1AbCdEfGhIjKlMnOpQrS",
          title: "ЧП",
          artists: ["Баста", "Гуф"],
          album: "Баста / Гуф",
          durationMs: 315000,
          isrc: null,
          explicit: false,
          url: "https://open.spotify.com/track/1a1AbCdEfGhIjKlMnOpQrS",
        },
        {
          id: "2b2AbCdEfGhIjKlMnOpQrS",
          uri: "spotify:track:2b2AbCdEfGhIjKlMnOpQrS",
          title: "ЧП",
          artists: ["Баста", "Гуф"],
          album: "Баста / Гуф (Deluxe)",
          durationMs: 315200,
          isrc: null,
          explicit: false,
          url: "https://open.spotify.com/track/2b2AbCdEfGhIjKlMnOpQrS",
        },
      ];
    },
  };

  const rec = makeBaseRecord({ title: "ЧП", artist: "Баста, Гуф", durationMs: 315170 });
  const res = await verifyTrackRecordAgainstSpotify(rec, spClient, null);
  assert.equal(res.spotifyMatchStatus, "ambiguous");
  assert.equal(res.spotifyTrackId, null);
  assert.equal(res.spotifyMatchCandidates.length, 2);
});

test("verifyTrackRecordAgainstSpotify detects wrong Spotify ID pointing to a different song (metadata mismatch)", async () => {
  const spClient: SpotifyCatalogClient = {
    async getTrackById(id) {
      return {
        id,
        uri: `spotify:track:${id}`,
        title: "Never Gonna Give You Up",
        artists: ["Rick Astley"],
        album: "Whenever You Need Somebody",
        durationMs: 213000,
        isrc: "GBARL9300135",
        explicit: false,
        url: `https://open.spotify.com/track/${id}`,
      };
    },
    async searchTracks() {
      return [];
    },
  };

  const rec = makeBaseRecord({
    spotifyTrackId: "4cOdK2wGLETKBW3PvgPWqT",
    spotifyUri: "spotify:track:4cOdK2wGLETKBW3PvgPWqT",
    title: "ЧП",
    artist: "Баста, Гуф",
    durationMs: 315170,
  });

  const res = await verifyTrackRecordAgainstSpotify(rec, spClient, null);
  assert.equal(res.spotifyMatchStatus, "mismatch");
  assert.ok(res.spotifyMatchReason.includes("Несовпадение метаданных"));
});

test("verifyTrackRecordAgainstSpotify retries on 429 rate limit and succeeds", async () => {
  let attempts = 0;
  const spClient: SpotifyCatalogClient = {
    async getTrackById() {
      return null;
    },
    async searchTracks() {
      attempts++;
      if (attempts === 1) throw new RateLimitError("429", 20);
      return [
        {
          id: "3k9AbCdEfGhIjKlMnOpQrS",
          uri: "spotify:track:3k9AbCdEfGhIjKlMnOpQrS",
          title: "Если чё",
          artists: ["4К"],
          album: "Album",
          durationMs: 200000,
          isrc: null,
          explicit: false,
          url: "https://open.spotify.com/track/3k9AbCdEfGhIjKlMnOpQrS",
        },
      ];
    },
  };

  const rec = makeBaseRecord({ yandexTrackId: "63607783", title: "Если чё", artist: "4К", durationMs: 200000 });
  const res = await verifyTrackRecordAgainstSpotify(rec, spClient, null);
  assert.ok(attempts >= 2);
  assert.equal(res.spotifyMatchStatus, "verified");
  assert.equal(res.spotifyTrackId, "3k9AbCdEfGhIjKlMnOpQrS");
});
