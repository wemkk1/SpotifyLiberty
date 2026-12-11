import test from "node:test";
import assert from "node:assert/strict";
import { extractVersionTags, parseSpotifyTrackInput, validateHttpsAudioUrl } from "../liberty-db/parser";
import { findExplicitReplacement, findMatchSuggestions } from "../liberty-db/matcher";
import type { LibertyTrackRecord } from "../liberty-db/types";

function makeRecord(overrides: Partial<LibertyTrackRecord>): LibertyTrackRecord {
  return {
    id: "rec_1",
    spotifyTrackId: null,
    spotifyUri: null,
    spotifyMatchStatus: "verified",
    spotifyMatchReason: null,
    spotifyMatchCheckedAt: null,
    spotifyMatchManuallyConfirmed: false,
    spotifyMatchCandidates: [],
    title: "Холодное оружие",
    artist: "Sqwore, rizza",
    album: null,
    version: "Оригинал",
    isrc: null,
    coverUrl: null,
    durationMs: null,
    sourceMeta: null,
    spotifyMeta: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/audio.mp3",
    sources: [],
    preferredQuality: null,
    lyrics: null,
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("parseSpotifyTrackInput handles URI, URL, intl URL, raw ID, and rejects Yandex numeric IDs", () => {
  const id = "4cOdK2wGLETKBW3PvgPWqT";
  assert.deepEqual(parseSpotifyTrackInput(`spotify:track:${id}`), { id, uri: `spotify:track:${id}` });
  assert.deepEqual(parseSpotifyTrackInput(`https://open.spotify.com/track/${id}?si=abc123`), {
    id,
    uri: `spotify:track:${id}`,
  });
  assert.deepEqual(parseSpotifyTrackInput(`https://open.spotify.com/intl-ru/track/${id}`), {
    id,
    uri: `spotify:track:${id}`,
  });
  assert.deepEqual(parseSpotifyTrackInput(id), { id, uri: `spotify:track:${id}` });

  // Regression: never accept numeric Yandex IDs as Spotify IDs
  assert.equal(parseSpotifyTrackInput("48591491"), null);
  assert.equal(parseSpotifyTrackInput("0000000000000048591491"), null);
  assert.equal(parseSpotifyTrackInput("spotify:album:4cOdK2wGLETKBW3PvgPWqT"), null);
  assert.equal(parseSpotifyTrackInput("not-a-valid-id"), null);
});

test("extractVersionTags preserves remix, live, remaster, clean, explicit distinctions", () => {
  assert.deepEqual(extractVersionTags("Холодное оружие (Remix)").sort(), ["remix"]);
  assert.deepEqual(extractVersionTags("ЧП (Live at Stadium)").sort(), ["live"]);
  assert.deepEqual(extractVersionTags("Track (2024 Remastered) [Clean]").sort(), ["clean", "remaster"]);
  assert.deepEqual(extractVersionTags("ЧП", "Оригинал", true).sort(), ["explicit"]);
});

test("validateHttpsAudioUrl accepts only HTTPS", () => {
  assert.equal(validateHttpsAudioUrl("https://cdn.example.com/song.mp3").valid, true);
  assert.equal(validateHttpsAudioUrl("http://cdn.example.com/song.mp3").valid, false);
  assert.equal(validateHttpsAudioUrl("file:///C:/music/song.mp3").valid, false);
  assert.equal(validateHttpsAudioUrl("javascript:alert(1)").valid, false);
});

test("findExplicitReplacement matches only verified/non-mismatch spotifyTrackId and rejects numeric IDs", () => {
  const id = "4cOdK2wGLETKBW3PvgPWqT";
  const records = [
    makeRecord({ id: "unmapped", spotifyTrackId: null, replacementEnabled: true }),
    makeRecord({ id: "mismatched", spotifyTrackId: id, spotifyUri: `spotify:track:${id}`, spotifyMatchStatus: "mismatch", replacementEnabled: true }),
    makeRecord({ id: "disabled", spotifyTrackId: id, spotifyUri: `spotify:track:${id}`, replacementEnabled: false }),
    makeRecord({ id: "enabled", spotifyTrackId: id, spotifyUri: `spotify:track:${id}`, replacementEnabled: true }),
  ];

  assert.equal(findExplicitReplacement(records, `spotify:track:${id}`, true)?.id, "enabled");
  assert.equal(findExplicitReplacement(records, `spotify:track:${id}`, false), null);
  assert.equal(findExplicitReplacement(records, "48591491", true), null);

  // If only mismatched record exists, must NOT auto-replace
  assert.equal(findExplicitReplacement([records[1]], `spotify:track:${id}`, true), null);
});

test("findMatchSuggestions returns candidates for confirmation and normalizes transliterated artists", () => {
  const rec1 = makeRecord({ id: "ym_chp", title: "ЧП", artist: "Баста, GUF" });
  const rec2 = makeRecord({ id: "ym_other", title: "Другая песня", artist: "Другой" });

  const candidates = findMatchSuggestions([rec1, rec2], {
    spotifyTrackId: "222222222222222222222a",
    spotifyUri: "spotify:track:222222222222222222222a",
    title: "ЧП",
    artist: "Баста, Гуф",
  });

  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].record.id, "ym_chp");
  assert.ok(candidates[0].score >= 0.9);
});
