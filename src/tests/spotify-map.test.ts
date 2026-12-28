import test from "node:test";
import assert from "node:assert/strict";
import { exactCandidates, searchSpotifyId } from "../liberty-db/spotify-map";
import { LibertyDbStore } from "../liberty-db/store";

const row = { title: "Тест", artists: ["Артист"], duration: 123000, spotifyId: "" };
const t = { id: "a".repeat(22), title: row.title, artists: row.artists, durationMs: row.duration,
  album: null, isrc: null, explicit: null, url: "", uri: "spotify:track:" + "a".repeat(22) };

test("Spotify lookup rejects other artists, versions, durations and ambiguous editions", async () => {
  assert.deepEqual(exactCandidates(row, [{...t, artists:["Другой"]}, {...t,title:"Тест (Live)"}, {...t,durationMs:125001}]), []);
  assert.equal(await searchSpotifyId({...row}, { searchTracks: async () => [t,{...t,id:"b".repeat(22)}] }), "");
});

test("a unique match routes an enabled local file and respects disabling", async () => {
  const id = await searchSpotifyId({...row}, { searchTracks: async () => [t, t] });
  assert.equal(id,t.id);
  const store = new LibertyDbStore({getItem:()=>null,setItem:()=>{}});
  assert.equal(store.findReplacementForSpotifyTrack(id), null);
  const rec = store.addTrack({ spotifyTrackId: id, title: t.title, artist: t.artists[0],
    version:"", coverUrl:null, durationMs:t.durationMs, sourceType:"local_handle", audioUrl:null,
    mediaKey:"test-file", fileName:"test.mp3", mimeType:"audio/mpeg", inLibrary:false,
    replacementEnabled:true, origin:"manual", originUrl:null });
  assert.equal(store.findReplacementForSpotifyTrack(t.uri), null);
  assert.equal(store.getReplacements().length, 0);
  assert.equal(store.getTracks().length, 1);
  store.catalog.rows = new Map([["1", {...row, spotifyId: id}]]);
  assert.equal(store.findReplacementForSpotifyTrack(t.uri)?.mediaKey,"test-file");
  store.catalog.rows = new Map();
  assert.equal(store.findReplacementForSpotifyTrack(t.uri), null);
  store.catalog.rows = new Map([["1", {...row, spotifyId: id}]]);
  store.updateTrack(rec.id,{replacementEnabled:false});
  assert.equal(store.findReplacementForSpotifyTrack(t.uri),null);
});
