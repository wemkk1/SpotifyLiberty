import test from "node:test";
import assert from "node:assert/strict";
import { SpicetifyBridge } from "../spotify-liberty/sp-bridge";

test("native stream stays muted while user volume changes and is restored on exit", t => {
  let actualVolume = 0.6;
  const api = { setVolume(level: number) { actualVolume = level; } };
  const originalSet = api.setVolume;
  const originalGet = () => actualVolume;
  const player = {
    getVolume: originalGet,
    getMute: () => player.getVolume() === 0,
    setVolume: (level: number) => api.setVolume(level),
  };
  const storage = new Map<string, string>();
  const installGlobal = (key: string, value: unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  };
  installGlobal("Spicetify", { Platform: { PlaybackAPI: api }, Player: player });
  installGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const bridge = new SpicetifyBridge();
  assert.equal(bridge.beginSilentPlayback(), true);
  assert.equal(actualVolume, 0);
  assert.equal(bridge.getVolume(), 0.6);
  player.setVolume(0.3);
  assert.equal(actualVolume, 0);
  assert.equal(bridge.getVolume(), 0.3);
  assert.equal(bridge.beginSilentPlayback(), true);
  bridge.endSilentPlayback();
  assert.equal(actualVolume, 0.3);
  assert.equal(api.setVolume, originalSet);
  assert.equal(player.getVolume, originalGet);
  assert.equal(storage.size, 0);
  bridge.endSilentPlayback();
  assert.equal(actualVolume, 0.3);
});
