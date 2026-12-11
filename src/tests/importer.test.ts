import test from "node:test";
import assert from "node:assert/strict";
import { buildLibertyDbExport, importLibertyDbJson } from "../liberty-db/importer";
import { DEFAULT_SETTINGS, LIBERTY_DB_SCHEMA_VERSION } from "../liberty-db/types";

test("importLibertyDbJson migrates v1/v2 snapshots losslessly to v3, strips yandexTrackId, and catches numeric ID in spotifyId", () => {
  const legacyV2 = {
    schemaVersion: 2,
    app: "SpotifyLiberty",
    dbName: "LibertyDB",
    exportedAt: "2026-01-01T00:00:00.000Z",
    settings: DEFAULT_SETTINGS,
    tracks: [
      {
        id: "old_valid",
        spotifyTrackId: "5p2uCis4ErCQcVJbSXYnw9",
        yandexTrackId: "48591491",
        spotifyMatchStatus: "verified",
        title: "ЧП",
        artist: "Баста, GUF",
        version: "Оригинал",
        sourceType: "https_url",
        audioUrl: "https://example.com/chp.mp3",
        inLibrary: false,
        replacementEnabled: true,
        origin: "ym-liberty-db",
        originUrl: "https://example.com/chp.mp3",
      },
      {
        id: "old_mixed_id",
        spotifyId: "63607783", // Regression: numeric YM ID mistakenly placed in spotifyId
        yandexTrackId: "63607783",
        title: "Если чё",
        artist: "4К",
        version: "",
        sourceType: "https_url",
        audioUrl: "https://example.com/63607783.mp3",
        inLibrary: false,
        replacementEnabled: true,
        origin: "ym-liberty-db",
        originUrl: "https://example.com/63607783.mp3",
      },
    ],
  };

  const res = importLibertyDbJson(legacyV2, [], DEFAULT_SETTINGS);
  assert.equal(res.summary.added, 2);
  assert.equal(res.summary.migrated, 2);
  assert.equal(res.summary.invalid, 0);

  const validRec = res.tracks.find((t) => t.id === "old_valid")!;
  assert.equal(validRec.spotifyTrackId, "5p2uCis4ErCQcVJbSXYnw9");
  assert.equal(validRec.audioUrl, "https://example.com/chp.mp3");
  assert.equal(validRec.sources.length, 1);
  assert.equal("yandexTrackId" in validRec, false);

  // Mixed-up numeric ID must be cleared from spotifyTrackId and marked mismatch
  const mixedRec = res.tracks.find((t) => t.id === "old_mixed_id")!;
  assert.equal(mixedRec.spotifyTrackId, null);
  assert.equal(mixedRec.spotifyMatchStatus, "mismatch");
  assert.equal(mixedRec.replacementEnabled, false);
  assert.equal("yandexTrackId" in mixedRec, false);
});

test("buildLibertyDbExport v3 emits clean Spotify-ID-only JSON without yandexTrackId and deduplicates on re-import", () => {
  const seed = importLibertyDbJson(
    {
      schemaVersion: 3,
      app: "SpotifyLiberty",
      dbName: "LibertyDB",
      tracks: [
        {
          id: "rec_chp",
          spotifyTrackId: "5p2uCis4ErCQcVJbSXYnw9",
          spotifyMatchStatus: "verified",
          title: "ЧП",
          artist: "Баста, GUF",
          version: "Оригинал",
          sourceType: "https_url",
          audioUrl: "https://example.com/chp.mp3",
          inLibrary: false,
          replacementEnabled: true,
          origin: "manual",
        },
      ],
    },
    [],
    DEFAULT_SETTINGS
  );

  const exported = buildLibertyDbExport(seed.tracks, DEFAULT_SETTINGS);
  assert.equal(exported.schemaVersion, LIBERTY_DB_SCHEMA_VERSION);
  assert.equal(JSON.stringify(exported).includes("yandexTrackId"), false);

  const reimport = importLibertyDbJson(exported, seed.tracks, DEFAULT_SETTINGS);
  assert.equal(reimport.summary.added, 0);
  assert.equal(reimport.summary.skipped, 1);
  assert.equal(reimport.tracks.length, 1);
});
