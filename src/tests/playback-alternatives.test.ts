import test from "node:test";
import assert from "node:assert/strict";
import { getPlaybackAlternative } from "../liberty-db/playback-alternatives";
import { resolveRecordToAudioUrl } from "../liberty-db/media-storage";
import { importLibertyDbJson } from "../liberty-db/importer";
import { DEFAULT_SETTINGS } from "../liberty-db/types";

const original = "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/63607783.mp3";

test("If Chyo uses identical GitHub bytes first for cached and imported records", async () => {
  const { tracks } = importLibertyDbJson({
    schemaVersion: 3,
    tracks: [{
      title: "Если чё", artist: "4К", spotifyTrackId: "6xtySd0yC4119HzcGDpDX7",
      sourceType: "https_url", audioUrl: original,
    }],
  }, [], DEFAULT_SETTINGS);
  const resolved = await resolveRecordToAudioUrl(tracks[0]);
  assert.match(resolved.url, /^https:\/\/raw\.githubusercontent\.com\//);
  assert.equal(resolved.fallbackUrls?.[0], original);
  assert.equal(getPlaybackAlternative("6xtySd0yC4119HzcGDpDX7", "https://example.org/custom.mp3"), null);
  assert.equal(getPlaybackAlternative("constructor", original), null);
  assert.equal(getPlaybackAlternative(null, original), null);
});
