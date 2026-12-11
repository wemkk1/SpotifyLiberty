import test from "node:test";
import assert from "node:assert/strict";
import { inferMetaFromFileName, parseAudioTagsFromBuffer } from "../liberty-db/audio-tags";

function buildId3v23(frames: Array<{ id: string; text: string }>): ArrayBuffer {
  const encodedFrames: Uint8Array[] = [];
  let totalSize = 0;

  for (const f of frames) {
    const textBytes = new TextEncoder().encode(f.text);
    const payloadLen = 1 + textBytes.length; // encoding byte (3 = UTF-8) + text
    const frame = new Uint8Array(10 + payloadLen);
    for (let i = 0; i < 4; i++) frame[i] = f.id.charCodeAt(i);
    frame[4] = (payloadLen >>> 24) & 0xff;
    frame[5] = (payloadLen >>> 16) & 0xff;
    frame[6] = (payloadLen >>> 8) & 0xff;
    frame[7] = payloadLen & 0xff;
    frame[10] = 3; // UTF-8
    frame.set(textBytes, 11);
    encodedFrames.push(frame);
    totalSize += frame.length;
  }

  const out = new Uint8Array(10 + totalSize);
  out[0] = 0x49; // I
  out[1] = 0x44; // D
  out[2] = 0x33; // 3
  out[3] = 3; // v2.3
  out[4] = 0;
  out[5] = 0;
  // synchsafe size
  out[6] = (totalSize >>> 21) & 0x7f;
  out[7] = (totalSize >>> 14) & 0x7f;
  out[8] = (totalSize >>> 7) & 0x7f;
  out[9] = totalSize & 0x7f;

  let offset = 10;
  for (const frame of encodedFrames) {
    out.set(frame, offset);
    offset += frame.length;
  }
  return out.buffer;
}

test("parseAudioTagsFromBuffer extracts Cyrillic ID3v2 title and artist", () => {
  const buf = buildId3v23([
    { id: "TIT2", text: "Але, это Пакистан" },
    { id: "TPE1", text: "АК-47" },
  ]);
  const tags = parseAudioTagsFromBuffer(buf);
  assert.equal(tags.title, "Але, это Пакистан");
  assert.equal(tags.artist, "АК-47");
});

test("inferMetaFromFileName parses Artist - Title and plain filenames", () => {
  assert.deepEqual(inferMetaFromFileName("АК-47 — Кругом тонирован.mp3"), {
    artist: "АК-47",
    title: "Кругом тонирован",
  });
  assert.deepEqual(inferMetaFromFileName("demo_track.wav"), {
    artist: "",
    title: "demo_track",
  });
});
