// Single playback controller preferring reviewed local audio with strict hi-IN speechSynthesis fallback.

export const AUDIO_PREFS_KEY = "sparshstem.audioPrefs.v1";
export const ALLOWED_RATES = [0.75, 1, 1.25, 1.5];

const DEFAULT_PREFS = {
  narrationEnabled: false,
  rate: 1,
};

function normalizeLangTag(tag) {
  return typeof tag === "string" ? tag.trim().toLowerCase().replace(/_/g, "-") : "";
}

function isSafeLocalAudioPath(path) {
  if (typeof path !== "string" || path.trim() === "") {
    return false;
  }
  const trimmed = path.trim();
  // Only allow relative local paths to avoid loading remote tracking URLs or javascript: URIs.
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    return false;
  }
  return trimmed.startsWith("/") || trimmed.startsWith("./") || !trimmed.includes("..");
}

export function findReviewedAudioAsset(pack, partId) {
  if (!pack || pack.provenance !== "reviewed_pack" || !Array.isArray(pack.assets) || !partId) {
    return null;
  }
  const match = pack.assets.find(
    (asset) =>
      asset &&
      asset.kind === "audio" &&
      (asset.id === partId ||
        asset.id === `audio_${partId}` ||
        asset.id === `audio_part_${partId}` ||
        asset.clipId === partId ||
        asset.clipId === `part_${partId}`) &&
      isSafeLocalAudioPath(asset.path)
  );
  return match ?? null;
}

export function getAudioCoverageSummary(pack) {
  const cov = pack?.audioCoverage;
  const hasReviewedAudio = Boolean(
    pack?.provenance === "reviewed_pack" &&
      Array.isArray(pack?.assets) &&
      pack.assets.some((asset) => asset?.kind === "audio" && isSafeLocalAudioPath(asset.path))
  );
  if (!cov || typeof cov !== "object") {
    return {
      hasReviewedAudio,
      completeOfflineNarration: false,
      missingEssentialClipIds: [],
      sourceSummary: hasReviewedAudio ? "unknown" : "none",
    };
  }
  const missing = Array.isArray(cov.missingEssentialClipIds) ? cov.missingEssentialClipIds : [];
  return {
    hasReviewedAudio,
    completeOfflineNarration: Boolean(cov.completeOfflineNarration) && missing.length === 0,
    missingEssentialClipIds: missing,
    sourceSummary: typeof cov.sourceSummary === "string" ? cov.sourceSummary : "none",
  };
}

export function pickHindiVoice(voices) {
  if (!Array.isArray(voices) || voices.length === 0) {
    return { status: "no_voices", voice: null, availableLangs: [] };
  }
  // Require a real hi-IN voice so Hindi text is never read aloud with a mismatched voice.
  const exact = voices.find((voice) => normalizeLangTag(voice?.lang) === "hi-in");
  if (exact) {
    return { status: "ready", voice: exact, availableLangs: [] };
  }
  const availableLangs = [...new Set(voices.map((v) => v?.lang).filter(Boolean))].slice(0, 6);
  return { status: "wrong_language", voice: null, availableLangs };
}

export function loadAudioPrefs(storage = globalThis.localStorage) {
  try {
    if (!storage) {
      return { ...DEFAULT_PREFS };
    }
    const raw = storage.getItem(AUDIO_PREFS_KEY);
    if (!raw) {
      return { ...DEFAULT_PREFS };
    }
    const parsed = JSON.parse(raw);
    const narrationEnabled =
      typeof parsed?.narrationEnabled === "boolean"
        ? parsed.narrationEnabled
        : DEFAULT_PREFS.narrationEnabled;
    const rate = ALLOWED_RATES.includes(parsed?.rate) ? parsed.rate : DEFAULT_PREFS.rate;
    return { narrationEnabled, rate };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveAudioPrefs(prefs, storage = globalThis.localStorage) {
  try {
    if (!storage) {
      return;
    }
    const safePrefs = {
      narrationEnabled: Boolean(prefs.narrationEnabled),
      rate: ALLOWED_RATES.includes(prefs.rate) ? prefs.rate : DEFAULT_PREFS.rate,
    };
    storage.setItem(AUDIO_PREFS_KEY, JSON.stringify(safePrefs));
  } catch {
    // Ignore storage quota or private-mode errors; playback still works in memory.
  }
}

export function createAudioController(options = {}) {
  const win = options.win ?? (typeof window !== "undefined" ? window : null);
  const speechSynth =
    options.speechSynthesis !== undefined
      ? options.speechSynthesis
      : win?.speechSynthesis ?? null;
  const UtteranceCtor =
    options.SpeechSynthesisUtterance !== undefined
      ? options.SpeechSynthesisUtterance
      : win?.SpeechSynthesisUtterance ?? null;
  const createAudioEl =
    options.createAudioElement ??
    ((src) => (typeof Audio !== "undefined" ? new Audio(src) : null));
  const storage = options.storage !== undefined ? options.storage : win?.localStorage ?? null;

  let prefs = loadAudioPrefs(storage);
  let playbackToken = 0;
  let activeAudio = null;
  let activeUtterance = null;
  let lastRequest = null;
  let listeners = new Set();

  let state = {
    mode: "idle", // idle | playing | paused | stopped | error
    sourceType: "none", // none | reviewed_audio | speech_hi_in
    voiceStatus: "checking", // checking | missing_engine | no_voices | wrong_language | ready
    voiceName: "",
    availableLangs: [],
    activeClipId: null,
    narrationEnabled: prefs.narrationEnabled,
    rate: prefs.rate,
    errorCode: null, // null | disabled | missing_engine | no_voices | wrong_language | audio_error | speech_error
    cancelReason: null,
  };

  function emit() {
    const snapshot = { ...state, availableLangs: [...state.availableLangs] };
    for (const listener of listeners) {
      listener(snapshot);
    }
  }

  function updateState(patch) {
    state = { ...state, ...patch };
    emit();
  }

  function inspectVoices() {
    if (!speechSynth || typeof speechSynth.speak !== "function" || !UtteranceCtor) {
      return {
        voiceStatus: "missing_engine",
        voice: null,
        voiceName: "",
        availableLangs: [],
      };
    }
    let voices = [];
    try {
      voices = speechSynth.getVoices?.() ?? [];
    } catch {
      return {
        voiceStatus: "missing_engine",
        voice: null,
        voiceName: "",
        availableLangs: [],
      };
    }
    const result = pickHindiVoice(voices);
    return {
      voiceStatus: result.status,
      voice: result.voice,
      voiceName: result.voice?.name ?? "",
      availableLangs: result.availableLangs,
    };
  }

  function refreshVoices() {
    const info = inspectVoices();
    updateState({
      voiceStatus: info.voiceStatus,
      voiceName: info.voiceName,
      availableLangs: info.availableLangs,
    });
    return info;
  }

  function stopMediaInternals() {
    if (activeAudio) {
      activeAudio.onended = null;
      activeAudio.onerror = null;
      try {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {
        // Detached audio elements may throw when resetting currentTime.
      }
      activeAudio = null;
    }
    if (activeUtterance) {
      activeUtterance.onend = null;
      activeUtterance.onerror = null;
      activeUtterance = null;
    }
    if (speechSynth && typeof speechSynth.cancel === "function") {
      try {
        speechSynth.cancel();
      } catch {
        // Some WebViews throw if cancel() is called while idle.
      }
    }
  }

  function stop(reason = "user_stop") {
    // Advance token so callbacks from a previously cancelled clip cannot overwrite state.
    playbackToken += 1;
    stopMediaInternals();
    updateState({
      mode: "stopped",
      activeClipId: null,
      errorCode: null,
      cancelReason: reason,
    });
  }

  function pause() {
    if (state.mode !== "playing") {
      return;
    }
    if (state.sourceType === "reviewed_audio" && activeAudio) {
      activeAudio.pause();
      updateState({ mode: "paused" });
      return;
    }
    if (state.sourceType === "speech_hi_in" && speechSynth?.pause) {
      try {
        speechSynth.pause();
        updateState({ mode: "paused" });
      } catch {
        // Fall back to clean stop if the engine cannot pause reliably.
        stop("pause_fallback");
      }
      return;
    }
    stop("pause_fallback");
  }

  function resume() {
    if (state.mode !== "paused") {
      return;
    }
    if (!state.narrationEnabled) {
      stop("narration_disabled");
      return;
    }
    if (state.sourceType === "reviewed_audio" && activeAudio) {
      const token = playbackToken;
      Promise.resolve(activeAudio.play?.())
        .then(() => {
          if (token === playbackToken) {
            updateState({ mode: "playing", errorCode: null });
          }
        })
        .catch(() => {
          if (token === playbackToken) {
            updateState({ mode: "error", errorCode: "audio_error", activeClipId: null });
          }
        });
      return;
    }
    if (state.sourceType === "speech_hi_in" && speechSynth?.resume) {
      try {
        speechSynth.resume();
        updateState({ mode: "playing", errorCode: null });
      } catch {
        stop("resume_fallback");
      }
    }
  }

  function playClip(request) {
    // Require an explicit opt-in toggle so app narration never talks over TalkBack.
    if (!state.narrationEnabled) {
      stop("narration_disabled");
      updateState({ mode: "idle", errorCode: "disabled", activeClipId: null });
      return false;
    }

    lastRequest = request;
    playbackToken += 1;
    const token = playbackToken;
    stopMediaInternals();

    const clipId = request?.clipId ?? null;
    const audioAsset = request?.audioAsset ?? null;
    const text = typeof request?.text === "string" ? request.text.trim() : "";

    if (audioAsset && isSafeLocalAudioPath(audioAsset.path)) {
      const audioEl = createAudioEl(audioAsset.path);
      if (audioEl) {
        activeAudio = audioEl;
        audioEl.playbackRate = state.rate;
        audioEl.onended = () => {
          if (token === playbackToken) {
            activeAudio = null;
            updateState({ mode: "idle", activeClipId: null, errorCode: null });
          }
        };
        audioEl.onerror = () => {
          if (token === playbackToken) {
            activeAudio = null;
            updateState({ mode: "error", activeClipId: null, errorCode: "audio_error" });
          }
        };
        updateState({
          mode: "playing",
          sourceType: "reviewed_audio",
          activeClipId: clipId,
          errorCode: null,
          cancelReason: null,
        });
        Promise.resolve(audioEl.play?.()).catch(() => {
          if (token === playbackToken) {
            activeAudio = null;
            updateState({ mode: "error", activeClipId: null, errorCode: "audio_error" });
          }
        });
        return true;
      }
    }

    if (!text) {
      updateState({ mode: "idle", sourceType: "none", activeClipId: null, errorCode: null });
      return false;
    }

    const voiceInfo = refreshVoices();
    if (voiceInfo.voiceStatus !== "ready" || !voiceInfo.voice) {
      updateState({
        mode: "error",
        sourceType: "none",
        activeClipId: null,
        errorCode: voiceInfo.voiceStatus,
        cancelReason: null,
      });
      return false;
    }

    const utterance = new UtteranceCtor(text);
    utterance.voice = voiceInfo.voice;
    utterance.lang = "hi-IN";
    utterance.rate = state.rate;
    activeUtterance = utterance;

    utterance.onend = () => {
      if (token === playbackToken) {
        activeUtterance = null;
        updateState({ mode: "idle", activeClipId: null, errorCode: null });
      }
    };
    utterance.onerror = (event) => {
      if (token !== playbackToken) {
        return;
      }
      activeUtterance = null;
      const errName = String(event?.error ?? "");
      if (errName === "canceled" || errName === "interrupted") {
        updateState({ mode: "stopped", activeClipId: null, errorCode: null, cancelReason: errName });
        return;
      }
      updateState({ mode: "error", activeClipId: null, errorCode: "speech_error" });
    };

    updateState({
      mode: "playing",
      sourceType: "speech_hi_in",
      activeClipId: clipId,
      errorCode: null,
      cancelReason: null,
    });
    speechSynth.speak(utterance);
    return true;
  }

  function replay(fallbackRequest) {
    const request = fallbackRequest ?? lastRequest;
    if (!request) {
      return false;
    }
    return playClip(request);
  }

  function setNarrationEnabled(enabled) {
    const nextEnabled = Boolean(enabled);
    prefs = { ...prefs, narrationEnabled: nextEnabled };
    saveAudioPrefs(prefs, storage);
    if (!nextEnabled) {
      playbackToken += 1;
      stopMediaInternals();
      updateState({
        narrationEnabled: false,
        mode: "idle",
        activeClipId: null,
        errorCode: null,
        cancelReason: "narration_disabled",
      });
      return;
    }
    // Turning the toggle on never auto-plays; the learner still clicks Play explicitly.
    updateState({ narrationEnabled: true, errorCode: null });
  }

  function setRate(nextRate) {
    if (!ALLOWED_RATES.includes(nextRate)) {
      return;
    }
    prefs = { ...prefs, rate: nextRate };
    saveAudioPrefs(prefs, storage);
    if (activeAudio) {
      activeAudio.playbackRate = nextRate;
    }
    updateState({ rate: nextRate });
  }

  function handleVoicesChanged() {
    refreshVoices();
  }

  function handlePageHide() {
    stop("page_hide");
  }

  function subscribe(listener) {
    listeners.add(listener);
    listener({ ...state, availableLangs: [...state.availableLangs] });
    return () => {
      listeners.delete(listener);
    };
  }

  function destroy() {
    playbackToken += 1;
    stopMediaInternals();
    if (speechSynth) {
      if (typeof speechSynth.removeEventListener === "function") {
        speechSynth.removeEventListener("voiceschanged", handleVoicesChanged);
      } else if (speechSynth.onvoiceschanged === handleVoicesChanged) {
        speechSynth.onvoiceschanged = null;
      }
    }
    if (win && typeof win.removeEventListener === "function") {
      win.removeEventListener("pagehide", handlePageHide);
      win.removeEventListener("beforeunload", handlePageHide);
    }
    listeners.clear();
  }

  if (speechSynth) {
    if (typeof speechSynth.addEventListener === "function") {
      speechSynth.addEventListener("voiceschanged", handleVoicesChanged);
    } else {
      speechSynth.onvoiceschanged = handleVoicesChanged;
    }
  }
  if (win && typeof win.addEventListener === "function") {
    win.addEventListener("pagehide", handlePageHide);
    win.addEventListener("beforeunload", handlePageHide);
  }
  refreshVoices();

  return {
    getState: () => ({ ...state, availableLangs: [...state.availableLangs] }),
    subscribe,
    refreshVoices,
    setNarrationEnabled,
    setRate,
    playClip,
    pause,
    resume,
    stop,
    replay,
    destroy,
  };
}
