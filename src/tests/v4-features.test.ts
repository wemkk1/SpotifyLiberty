import test from "node:test";
import assert from "node:assert/strict";
import { findActiveLyricIndex, parseJsonLyrics, parseLrcText } from "../liberty-db/lyrics";
import { getAvailableSourcesForRecord, selectAudioSourceVariant } from "../liberty-db/quality";
import { computeContrastRatio, isValidHexColor } from "../spotify-liberty/ui/appearance-manager";
import type { AudioSourceVariant, LibertyTrackRecord } from "../liberty-db/types";

test("parseLrcText parses synced LRC timestamps and offset, and findActiveLyricIndex tracks seek/pause", () => {
  const lrc = `
[ti:Test Song]
[offset:200]
[00:10.00]Первая строка
[00:25.50]Вторая строка
[01:02.25]Третья строка
`;
  const doc = parseLrcText(lrc, 0, "Test");
  assert.equal(doc.syncType, "LINE_SYNCED");
  assert.equal(doc.lines.length, 3);
  assert.equal(doc.offsetMs, 200);
  assert.equal(doc.lines[0].startTimeMs, 10000);
  assert.equal(doc.lines[1].startTimeMs, 25500);
  assert.equal(doc.lines[2].startTimeMs, 62250);

  // Before first line
  assert.equal(findActiveLyricIndex(doc, 5000), -1);
  // Effective time = 9900 + 200 = 10100 -> line 0
  assert.equal(findActiveLyricIndex(doc, 9900), 0);
  // After seek to 0:40 -> line 1
  assert.equal(findActiveLyricIndex(doc, 40000), 1);
  // After seek to 1:05 -> line 2
  assert.equal(findActiveLyricIndex(doc, 65000), 2);
});

test("parseLrcText and parseJsonLyrics keep unsynced text WITHOUT fabricating timestamps", () => {
  const plain = parseLrcText("Строка один\nСтрока два\nСтрока три");
  assert.equal(plain.syncType, "UNSYNCED");
  assert.equal(plain.lines.length, 3);
  assert.equal(plain.lines[0].startTimeMs, null);
  assert.equal(findActiveLyricIndex(plain, 15000), -1);

  const spUnsynced = parseJsonLyrics({
    lyrics: {
      syncType: "UNSYNCED",
      lines: [
        { startTimeMs: "0", words: "Текст 1" },
        { startTimeMs: "0", words: "Текст 2" },
      ],
    },
  });
  assert.ok(spUnsynced);
  assert.equal(spUnsynced.syncType, "UNSYNCED");
  assert.equal(spUnsynced.lines[0].startTimeMs, null);
});

test("selectAudioSourceVariant picks exact quality when available and explains fallback when unavailable", () => {
  const multi: AudioSourceVariant[] = [
    { id: "low", url: "https://cdn.example/128.mp3", format: "MP3", bitrateKbps: 128, sampleRateHz: 44100, qualityTier: "low", confirmed: true, label: "MP3 • 128 kbps" },
    { id: "high", url: "https://cdn.example/320.mp3", format: "MP3", bitrateKbps: 320, sampleRateHz: 44100, qualityTier: "high", confirmed: true, label: "MP3 • 320 kbps" },
    { id: "lossless", url: "https://cdn.example/fl.flac", format: "FLAC", bitrateKbps: 950, sampleRateHz: 44100, qualityTier: "lossless", confirmed: true, label: "FLAC • 44.1 kHz" },
  ];

  // Auto picks highest available (lossless)
  const auto = selectAudioSourceVariant(multi, "auto")!;
  assert.equal(auto.variant.id, "lossless");
  assert.equal(auto.exactMatch, true);

  // Explicit high picks 320 kbps
  const high = selectAudioSourceVariant(multi, "high")!;
  assert.equal(high.variant.id, "high");
  assert.equal(high.exactMatch, true);

  // Requesting standard when only low/high/lossless exist -> falls back cleanly to closest lower (low) with reason
  const stdFallback = selectAudioSourceVariant(multi, "standard")!;
  assert.equal(stdFallback.variant.id, "low");
  assert.equal(stdFallback.exactMatch, false);
  assert.ok(stdFallback.reason.includes("недоступно"));

  // Single-file track requesting lossless -> returns the single MP3 320 with honest explanation
  const singleRes = selectAudioSourceVariant([multi[1]], "lossless")!;
  assert.equal(singleRes.variant.id, "high");
  assert.equal(singleRes.exactMatch, false);
  assert.ok(singleRes.reason.includes("один источник"));
});

test("getAvailableSourcesForRecord preserves single audioUrl fallback", () => {
  const rec = {
    sourceType: "https_url",
    audioUrl: "https://example.com/song.mp3",
    sources: [],
  } as unknown as LibertyTrackRecord;
  const list = getAvailableSourcesForRecord(rec);
  assert.equal(list.length, 1);
  assert.equal(list[0].format, "MP3");
  assert.equal(list[0].confirmed, false);
});

test("WCAG contrast ratio and HEX validation work accurately", () => {
  assert.equal(isValidHexColor("#1db954"), true);
  assert.equal(isValidHexColor("#FFF"), false);
  assert.equal(isValidHexColor("red"), false);
  assert.equal(computeContrastRatio("#ffffff", "#000000"), 21);
  assert.ok(computeContrastRatio("#ffffff", "#121212") > 15);
  assert.ok(computeContrastRatio("#222222", "#181818") < 2);
});
