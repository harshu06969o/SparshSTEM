// Node regression tests for audio.js playback guards, voices, preferences, and rapid switching.
import assert from "node:assert/strict";
import test from "node:test";
import {
  AUDIO_PREFS_KEY,
  createAudioController,
  findReviewedAudioAsset,
  getAudioCoverageSummary,
  loadAudioPrefs,
} from "./audio.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  };
}

function createFakeSpeechEnv(initialVoices = []) {
  let voices = initialVoices;
  const listeners = new Map();
  const spoken = [];
  let cancelCount = 0;

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      this.lang = "";
      this.rate = 1;
      this.voice = null;
      this.onend = null;
      this.onerror = null;
    }
  }

  const speechSynthesis = {
    getVoices: () => voices,
    speak: (utterance) => spoken.push(utterance),
    cancel: () => {
      cancelCount += 1;
    },
    pause: () => {},
    resume: () => {},
    addEventListener: (name, fn) => {
      listeners.set(name, fn);
    },
    removeEventListener: (name, fn) => {
      if (listeners.get(name) === fn) {
        listeners.delete(name);
      }
    },
  };

  return {
    speechSynthesis,
    SpeechSynthesisUtterance: FakeUtterance,
    spoken,
    getCancelCount: () => cancelCount,
    setVoices: (nextVoices) => {
      voices = nextVoices;
      listeners.get("voiceschanged")?.();
    },
    hasVoiceListener: () => listeners.has("voiceschanged"),
  };
}

test("prefers reviewed local audio assets and rejects unsafe or demo assets", () => {
  const demoPack = {
    provenance: "original_demo",
    assets: [{ id: "cell_1", kind: "audio", path: "/audio/cell.mp3", altHi: "सेल" }],
  };
  assert.equal(findReviewedAudioAsset(demoPack, "cell_1"), null);

  const remoteAssetPack = {
    provenance: "reviewed_pack",
    assets: [{ id: "cell_1", kind: "audio", path: "https://example.com/cell.mp3", altHi: "सेल" }],
  };
  assert.equal(findReviewedAudioAsset(remoteAssetPack, "cell_1"), null);

  const reviewedPack = {
    provenance: "reviewed_pack",
    assets: [{ id: "cell_1", kind: "audio", path: "./audio/cell.mp3", altHi: "सेल" }],
  };
  assert.equal(findReviewedAudioAsset(reviewedPack, "cell_1")?.path, "./audio/cell.mp3");
});

test("defaults narration off, never auto-plays, and persists validated local prefs", () => {
  const storage = createMemoryStorage();
  const env = createFakeSpeechEnv([{ name: "Lekha", lang: "hi-IN" }]);
  const controller = createAudioController({
    speechSynthesis: env.speechSynthesis,
    SpeechSynthesisUtterance: env.SpeechSynthesisUtterance,
    storage,
  });

  assert.equal(controller.getState().narrationEnabled, false);
  const started = controller.playClip({ clipId: "cell_1", text: "विद्युत सेल" });
  assert.equal(started, false);
  assert.equal(controller.getState().errorCode, "disabled");
  assert.equal(env.spoken.length, 0);

  // Turning narration on does not auto-play anything.
  controller.setNarrationEnabled(true);
  controller.setRate(1.25);
  assert.equal(env.spoken.length, 0);
  assert.deepEqual(loadAudioPrefs(storage), { narrationEnabled: true, rate: 1.25 });

  // Corrupted or disallowed rate falls back safely to 1x.
  storage.setItem(AUDIO_PREFS_KEY, JSON.stringify({ narrationEnabled: true, rate: 99 }));
  assert.deepEqual(loadAudioPrefs(storage), { narrationEnabled: true, rate: 1 });
  controller.destroy();
  assert.equal(env.hasVoiceListener(), false);
});

test("detects missing engine, wrong language, late voice loading, and cleans up", () => {
  const noEngine = createAudioController({
    speechSynthesis: null,
    SpeechSynthesisUtterance: null,
    storage: createMemoryStorage(),
  });
  assert.equal(noEngine.getState().voiceStatus, "missing_engine");
  noEngine.destroy();

  const env = createFakeSpeechEnv([{ name: "English Voice", lang: "en-US" }]);
  const controller = createAudioController({
    speechSynthesis: env.speechSynthesis,
    SpeechSynthesisUtterance: env.SpeechSynthesisUtterance,
    storage: createMemoryStorage(),
  });
  controller.setNarrationEnabled(true);
  assert.equal(controller.getState().voiceStatus, "wrong_language");
  assert.equal(controller.playClip({ clipId: "cell_1", text: "विद्युत सेल" }), false);
  assert.equal(controller.getState().errorCode, "wrong_language");

  // Late hi-IN voice load switches status to ready without auto-playing.
  env.setVoices([
    { name: "English Voice", lang: "en-US" },
    { name: "Hindi Voice", lang: "hi-IN" },
  ]);
  assert.equal(controller.getState().voiceStatus, "ready");
  assert.equal(env.spoken.length, 0);
  controller.destroy();
});

test("rapid part changes cancel stale utterances so only the final clip stays active", () => {
  const env = createFakeSpeechEnv([{ name: "Hindi Voice", lang: "hi-IN" }]);
  const controller = createAudioController({
    speechSynthesis: env.speechSynthesis,
    SpeechSynthesisUtterance: env.SpeechSynthesisUtterance,
    storage: createMemoryStorage(),
  });
  controller.setNarrationEnabled(true);

  controller.playClip({ clipId: "cell_1", text: "विद्युत सेल" });
  controller.playClip({ clipId: "key_1", text: "बंद कुंजी" });
  controller.playClip({ clipId: "bulb_1", text: "विद्युत बल्ब" });
  controller.playClip({ clipId: "ammeter_1", text: "एमीटर विद्युत धारा मापता है।" });

  assert.equal(env.spoken.length, 4);
  assert.ok(env.getCancelCount() >= 4);
  assert.equal(controller.getState().activeClipId, "ammeter_1");
  assert.equal(controller.getState().mode, "playing");

  // Stale callbacks from earlier utterances must not clear the final clip.
  env.spoken[0].onend?.();
  env.spoken[1].onerror?.({ error: "synthesis-failed" });
  assert.equal(controller.getState().activeClipId, "ammeter_1");
  assert.equal(controller.getState().mode, "playing");
  assert.equal(controller.getState().errorCode, null);

  // Cancellation error on the active utterance transitions cleanly to stopped, not error.
  controller.stop("part_change");
  assert.equal(controller.getState().mode, "stopped");
  assert.equal(controller.getState().activeClipId, null);
  assert.equal(controller.getState().errorCode, null);
  controller.destroy();
});

test("reviewed local audio is used directly when available", () => {
  const created = [];
  const fakeAudio = (src) => {
    const el = {
      src,
      playbackRate: 1,
      paused: true,
      currentTime: 0,
      onended: null,
      onerror: null,
      play: () => {
        el.paused = false;
        return Promise.resolve();
      },
      pause: () => {
        el.paused = true;
      },
    };
    created.push(el);
    return el;
  };
  const env = createFakeSpeechEnv([]);
  const controller = createAudioController({
    speechSynthesis: env.speechSynthesis,
    SpeechSynthesisUtterance: env.SpeechSynthesisUtterance,
    createAudioElement: fakeAudio,
    storage: createMemoryStorage(),
  });
  controller.setNarrationEnabled(true);
  controller.setRate(1.5);

  const ok = controller.playClip({
    clipId: "cell_1",
    audioAsset: { id: "cell_1", kind: "audio", path: "./audio/cell.mp3", altHi: "सेल" },
    text: "विद्युत सेल",
  });
  assert.equal(ok, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].playbackRate, 1.5);
  assert.equal(env.spoken.length, 0);
  assert.equal(controller.getState().sourceType, "reviewed_audio");
  controller.pause();
  assert.equal(controller.getState().mode, "paused");
  assert.equal(created[0].paused, true);
  controller.destroy();
});

test("matches published clipId audio assets and reports incomplete offline narration honestly", () => {
  const pack = {
    provenance: "reviewed_pack",
    assets: [
      {
        id: "audio_part_ammeter_1",
        clipId: "part_ammeter_1",
        kind: "audio",
        path: "/api/packs/pack_abc/versions/2/assets/asset_1234",
        altHi: "एमीटर ऑडियो",
      },
    ],
    audioCoverage: {
      essentialClipIds: ["overview", "part_ammeter_1"],
      availableEssentialClipIds: ["part_ammeter_1"],
      missingEssentialClipIds: ["overview"],
      completeOfflineNarration: false,
      sourceSummary: "human_recording",
    },
  };
  const found = findReviewedAudioAsset(pack, "ammeter_1");
  assert.ok(found);
  assert.equal(found.id, "audio_part_ammeter_1");

  const cov = getAudioCoverageSummary(pack);
  assert.equal(cov.hasReviewedAudio, true);
  assert.equal(cov.completeOfflineNarration, false);
  assert.deepEqual(cov.missingEssentialClipIds, ["overview"]);
});
