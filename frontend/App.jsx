// Accessible Hindi-first learner shell coordinating API loading and Circuit navigation.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchPackById,
  fetchPackByIdAndVersion,
  fetchPackList,
  fetchPackVersions,
} from "./api.js";
import { AUDIO_PREFS_KEY, createAudioController, findReviewedAudioAsset } from "./audio.js";
import Circuit from "./Circuit.jsx";
import { buildCircuitModel, getStepTransition } from "./circuitLogic.js";
import Graph from "./Graph.jsx";
import MathStep from "./MathStep.jsx";
import {
  checkBrowserStorage,
  clearAllOfflineStorage,
  formatBytes,
  hydrateOfflinePackWithObjectUrls,
  listInstalledOfflinePacks,
  registerOfflineServiceWorker,
  removeOfflinePack,
  revokeObjectUrls,
  saveLessonPackOffline,
} from "./offline.js";
import Practice from "./Practice.jsx";
import { resetPracticeProgress } from "./practiceLogic.js";
import Studio from "./Studio.jsx";
import Tutor from "./Tutor.jsx";

const INITIAL_AUDIO_STATE = {
  mode: "idle",
  sourceType: "none",
  voiceStatus: "checking",
  voiceName: "",
  availableLangs: [],
  activeClipId: null,
  narrationEnabled: false,
  rate: 1,
  errorCode: null,
  cancelReason: null,
};

const PROVENANCE_LABELS = {
  hi: {
    original_demo: "मूल डेमो",
    live_ai_draft: "लाइव AI ड्राफ्ट",
    previously_generated_draft: "पुराना AI ड्राफ्ट",
    reviewed_pack: "समीक्षित पाठ",
    simulated_test_data: "सिमुलेटेड परीक्षण डेटा",
  },
  en: {
    original_demo: "Original demo",
    live_ai_draft: "Live AI draft",
    previously_generated_draft: "Previously generated draft",
    reviewed_pack: "Reviewed pack",
    simulated_test_data: "Simulated test data",
  },
};

const UI_COPY = {
  hi: {
    pageTitle: "SparshSTEM — विद्युत पाठ",
    skipLink: "मुख्य अध्ययन क्षेत्र पर जाएँ",
    languageGroupLabel: "इंटरफ़ेस भाषा",
    chapterMetaLabel: "अध्याय और स्रोत जानकारी",
    chapterLine: "कक्षा 10 विज्ञान · अध्याय 11: विद्युत",
    sourcePrefix: "स्रोत",
    provenancePrefix: "स्थिति",
    loadingTitle: "पाठ लोड हो रहा है",
    loadingBody: "स्थानीय SparshSTEM API से पाठ पैक मँगवाया जा रहा है।",
    errorTitle: "पाठ लोड नहीं हो सका",
    errorHint: "कृपया जाँचें कि स्थानीय API 127.0.0.1:8000 पर चल रहा है, फिर दोबारा प्रयास करें।",
    emptyTitle: "कोई पाठ उपलब्ध नहीं है",
    emptyBody: "API से जवाब मिला, लेकिन दिखाने के लिए कोई पाठ पैक नहीं मिला।",
    retry: "दोबारा प्रयास करें",
    startLesson: "पाठ शुरू करें",
    overviewButton: "पाठ परिचय पर लौटें",
    overviewHint: "नीचे दी गई सूची से सीधे किसी भाग को चुनें या पहले भाग से क्रमवार शुरू करें।",
    progressLabel: "अध्ययन प्रगति",
    progressNotStarted: (total) => `अभी शुरू नहीं हुआ · कुल ${total} भाग`,
    progressAt: (step, total, name) => `भाग ${step} का ${total} · ${name}`,
    partPickerLabel: "परिपथ के भाग (मुख्य सूची)",
    partSelectedBadge: "चुना गया",
    partVisitedBadge: "देखा गया",
    partNotVisitedBadge: "नहीं देखा",
    visitedSummary: (count, total) => `देखे गए भाग: ${count} / ${total}`,
    visitedDisclaimer: "यह केवल दिखाता है कि कौन-से भाग खोले गए हैं; यह समझ की पुष्टि नहीं करता।",
    neighborsHeading: "जुड़े हुए पड़ोसी भाग",
    noVerifiedNeighbors: "इस भाग के लिए कोई पुष्ट तार जुड़ाव उपलब्ध नहीं है।",
    connectionsAria: "तार संयोजन द्वारा जुड़े पड़ोसी भाग",
    showExplanation: "व्याख्या दिखाएँ",
    hideExplanation: "व्याख्या छिपाएँ",
    replayText: "पाठ दोहराएँ",
    previousPart: "पिछला भाग",
    nextPart: "अगला भाग",
    nextCloseLoop: "अगला भाग (लूप पूरा करें)",
    nextCloseLoopAria: "अंतिम तार से पहले भाग पर लौटकर लूप पूरा करें",
    boundaryStart: "यह पहला भाग है।",
    boundaryEnd: "यह अंतिम भाग है।",
    boundaryLoopStopped: "लूप पूरा हो चुका है और यहाँ रोक दिया गया है। किसी भाग पर जाने के लिए सूची, पिछला भाग या पाठ परिचय चुनें।",
    loopCompleteBadge: "लूप पूरा हुआ",
    loopCompleteText: (name, wireLabel) =>
      `लूप पूरा हुआ। ${wireLabel ? `${wireLabel} के रास्ते ` : ""}आप वापस पहले भाग (${name}) पर लौट आए हैं।`,
    unknownLayoutTitle: "अज्ञात आरेख संरचना",
    unknownLayoutBody: "अनिश्चित या अपुष्ट संबंध छोड़ दिए गए हैं। इस आरेख को श्रेणी परिपथ नहीं माना गया है।",
    omittedLinksNote: (count) => `छोड़े गए अपुष्ट संबंध: ${count}`,
    visualCaption: "परिपथ आरेख (सहायक दृश्य — स्क्रीन रीडर के लिए ऊपर की सूची उपयोग करें)",
    rasterCaption: "अधिकृत समीक्षित आरेख (सिर्फ समीक्षित भाग क्षेत्र; कोई अनुमानित तार नहीं)",
    rasterNoInventedWires: "इस आरेख पर केवल समीक्षित भाग क्षेत्र दिखाए गए हैं। सत्यापित तार जुड़ाव ऊपर की सूची में देखें।",
    spatialUnavailableTitle: "स्थानिक दृश्य उपलब्ध नहीं है",
    spatialUnavailableBody: "इस आरेख के लिए अधिकृत दृश्य या सरल श्रेणी खाका उपलब्ध नहीं है। नीचे दी गई सत्यापित जुड़ाव सूची देखें।",
    packSelectorLabel: "पाठ पैक चुनें",
    packVersionLabel: "संस्करण चुनें",
    packLatestLabel: "नवीनतम",
    packOriginalDemoTag: "मूल डेमो (अलग)",
    packReviewedTag: "समीक्षित पाठ",
    explanationMetaAria: "व्याख्या स्रोत और समीक्षा विवरण",
    metaChapter: "अध्याय",
    metaPdfPage: "PDF पृष्ठ",
    metaReviewStatus: "समीक्षा स्थिति",
    pdfPageLabel: "PDF पृष्ठ",
    printedPageLabel: "मुद्रित पृष्ठ",
    figureLabel: "चित्र",
    noPdfPageDemo: "कोई PDF पृष्ठ नहीं (मूल डेमो)",
    reviewStatusHuman: "मानव द्वारा समीक्षित पाठ (reviewed_pack)",
    reviewStatusDemo: "मूल डेमो (मानव-समीक्षित पैक नहीं)",
    versionLabel: "संस्करण",
    schemaLabel: "स्कीमा",
    announceLang: "इंटरफ़ेस भाषा हिन्दी चुनी गई।",
    announceStart: (step, total, name) => `पाठ शुरू हुआ। भाग ${step} का ${total}: ${name}`,
    announcePart: (step, total, name, wireLabel) =>
      `${wireLabel ? `${wireLabel} से होते हुए ` : ""}भाग ${step} का ${total}: ${name}`,
    announceExplanationShown: (text) => `व्याख्या खुल गई। ${text}`,
    announceExplanationHidden: "व्याख्या छिपाई गई।",
    announceReplay: (name, linksText, explanation) =>
      `पाठ दोहराया गया। ${name}। ${linksText}। ${explanation}`,
    announceOverview: "पाठ परिचय खुल गया।",
    announceRetrying: "पाठ दोबारा लोड किया जा रहा है।",
    secondaryPackLabel: "English title",
    audioSectionHeading: "ऑडियो वाचन (वैकल्पिक)",
    narrationToggleOn: "✓ ऐप वाचन: चालू",
    narrationToggleOff: "○ ऐप वाचन: बंद",
    narrationTalkBackNote: "TalkBack के ऊपर न बोलने के लिए ऐप वाचन डिफ़ॉल्ट रूप से बंद रहता है। चालू करने पर भी ऑडियो अपने-आप नहीं चलता।",
    audioSourceReviewed: "स्रोत: समीक्षित स्थानीय ऑडियो।",
    audioIncompleteNotice: (missing) =>
      `अधूरा ऑफ़लाइन ऑडियो: ${missing} आवश्यक क्लिप उपलब्ध नहीं हैं। पूरा हिन्दी पाठ नीचे उपलब्ध है।`,
    audioCompleteNotice: "सभी आवश्यक समीक्षित ऑफ़लाइन ऑडियो क्लिप उपलब्ध हैं।",
    spatialSectionTitle: "वैकल्पिक स्थानिक अन्वेषण",
    spatialToggleOn: "✓ स्थानिक मोड: चालू",
    spatialToggleOff: "○ स्थानिक मोड: बंद",
    spatialHonestyNote: "यह केवल वैकल्पिक ऑडियो/कंपन मार्गदर्शक है; यह ब्रेल या वास्तविक स्पर्श आरेख का विकल्प नहीं है। TalkBack या पेज स्क्रॉल हमेशा सामान्य रूप से काम करते हैं।",
    vibrationToggleOn: "✓ कंपन संकेत: चालू",
    vibrationToggleOff: "○ कंपन संकेत: बंद",
    vibrationUnsupported: "इस डिवाइस या ब्राउज़र पर कंपन (Vibration API) उपलब्ध नहीं है। टेक्स्ट और ऑडियो विकल्प हमेशा उपलब्ध हैं।",
    whereAmI: "मैं कहाँ हूँ?",
    unexploredHeading: "अनदेखे भाग",
    allPartsExplored: "सभी भाग खोले जा चुके हैं।",
    locationPrefix: "स्थान",
    directionPrefix: "दिशा संकेत",
    spatialReadoutIdle: "स्थानिक मोड चालू है। किसी भाग पर उँगली रखें या पॉइंटर ले जाएँ (या ऊपर की सूची का उपयोग करें)।",
    spatialWireLabel: "समीक्षित तार मार्ग",
    audioSourceSpeech: (name) => `अस्थायी ब्राउज़र आवाज़ (hi-IN): ${name || "हिन्दी"}`,
    audioMissingEngine: "इस डिवाइस पर ब्राउज़र आवाज़ इंजन उपलब्ध नहीं है। पूरा हिन्दी पाठ नीचे उपलब्ध है।",
    audioNoVoices: "अभी कोई hi-IN आवाज़ लोड नहीं हुई है। पूरा हिन्दी पाठ नीचे उपलब्ध है।",
    audioWrongLanguage: (langs) =>
      `hi-IN आवाज़ नहीं मिली${langs.length ? ` (मिली भाषाएँ: ${langs.join(", ")})` : ""}। गलत उच्चारण से बचने के लिए वाचन रोका गया है।`,
    audioChecking: "आवाज़ उपलब्धता जाँची जा रही है...",
    audioPlaybackError: "ऑडियो चलाते समय समस्या आई। पूरा हिन्दी पाठ नीचे उपलब्ध है।",
    audioPlayingClip: (name) => `अभी चल रहा: ${name}`,
    audioPausedClip: (name) => `विराम पर: ${name}`,
    audioPlay: "चलाएँ",
    audioPause: "विराम",
    audioResume: "जारी रखें",
    audioStop: "बंद करें",
    audioReplay: "फिर सुनें",
    audioSpeedLabel: "गति",
    announceNarrationOn: "ऐप वाचन चालू किया गया। सुनने के लिए चलाएँ बटन दबाएँ।",
    announceNarrationOff: "ऐप वाचन बंद किया गया।",
    announceAudioStopped: "ऑडियो बंद किया गया।",
  },
  en: {
    pageTitle: "SparshSTEM — Vidyut Lesson",
    skipLink: "Skip to main study area",
    languageGroupLabel: "Interface language",
    chapterMetaLabel: "Chapter and source details",
    chapterLine: "Class 10 Science · Chapter 11: Electricity (Vidyut)",
    sourcePrefix: "Source",
    provenancePrefix: "Provenance",
    loadingTitle: "Loading lesson",
    loadingBody: "Fetching the local lesson pack from the SparshSTEM API.",
    errorTitle: "Could not load lesson",
    errorHint: "Make sure the local API is running on 127.0.0.1:8000, then retry.",
    emptyTitle: "No lessons available",
    emptyBody: "The API responded, but no lesson packs were found to display.",
    retry: "Retry",
    startLesson: "Start lesson",
    overviewButton: "Back to overview",
    overviewHint: "Choose any part from the list below or start in order from the first part.",
    progressLabel: "Lesson progress",
    progressNotStarted: (total) => `Not started · ${total} parts total`,
    progressAt: (step, total, name) => `Part ${step} of ${total} · ${name}`,
    partPickerLabel: "Circuit parts (primary list)",
    partSelectedBadge: "Selected",
    partVisitedBadge: "Visited",
    partNotVisitedBadge: "Not visited",
    visitedSummary: (count, total) => `Visited parts: ${count} of ${total}`,
    visitedDisclaimer: "This only records which parts were opened, not comprehension.",
    neighborsHeading: "Connected neighbours",
    noVerifiedNeighbors: "No verified wire connections are available for this part.",
    connectionsAria: "Connected neighbours via wire links",
    showExplanation: "Show explanation",
    hideExplanation: "Hide explanation",
    replayText: "Replay text",
    previousPart: "Previous part",
    nextPart: "Next part",
    nextCloseLoop: "Next (complete loop)",
    nextCloseLoopAria: "Return to the first part along the closing wire and complete the loop",
    boundaryStart: "This is the first part.",
    boundaryEnd: "This is the last part.",
    boundaryLoopStopped: "The loop is complete and navigation has stopped. Choose a part, Previous part, or Back to overview to continue.",
    loopCompleteBadge: "Loop complete",
    loopCompleteText: (name, wireLabel) =>
      `Loop complete. Returned${wireLabel ? ` via ${wireLabel}` : ""} to the first part (${name}).`,
    unknownLayoutTitle: "Unknown diagram layout",
    unknownLayoutBody: "Uncertain or unverified relationships are omitted. This layout is not labeled as a series circuit.",
    omittedLinksNote: (count) => `Omitted unverified links: ${count}`,
    visualCaption: "Circuit schematic (visual aid — use the semantic list above for screen readers)",
    rasterCaption: "Authorised reviewed diagram (reviewed part regions only; no invented wire routes)",
    rasterNoInventedWires: "Only reviewed part regions are overlaid on this image. Use the verified connection list above to trace wires.",
    spatialUnavailableTitle: "Spatial view is unavailable",
    spatialUnavailableBody: "No authorised visual or simple series template is available for this diagram. Use the verified connection list below.",
    packSelectorLabel: "Choose lesson pack",
    packVersionLabel: "Choose version",
    packLatestLabel: "latest",
    packOriginalDemoTag: "Original demo (separate)",
    packReviewedTag: "Reviewed pack",
    explanationMetaAria: "Explanation source and review details",
    metaChapter: "Chapter",
    metaPdfPage: "PDF page",
    metaReviewStatus: "Review status",
    pdfPageLabel: "PDF page",
    printedPageLabel: "Printed page",
    figureLabel: "Figure",
    noPdfPageDemo: "No PDF page (original demo)",
    reviewStatusHuman: "Human reviewed pack (reviewed_pack)",
    reviewStatusDemo: "Original demo (not a reviewed pack)",
    versionLabel: "Version",
    schemaLabel: "Schema",
    announceLang: "Interface language set to English.",
    announceStart: (step, total, name) => `Lesson started. Part ${step} of ${total}: ${name}`,
    announcePart: (step, total, name, wireLabel) =>
      `${wireLabel ? `Via ${wireLabel}, ` : ""}Part ${step} of ${total}: ${name}`,
    announceExplanationShown: (text) => `Explanation shown. ${text}`,
    announceExplanationHidden: "Explanation hidden.",
    announceReplay: (name, linksText, explanation) =>
      `Replaying text. ${name}. ${linksText}. ${explanation}`,
    announceOverview: "Lesson overview opened.",
    announceRetrying: "Reloading lesson pack.",
    secondaryPackLabel: "Hindi title",
    audioSectionHeading: "Audio narration (optional)",
    narrationToggleOn: "✓ App narration: On",
    narrationToggleOff: "○ App narration: Off",
    narrationTalkBackNote: "App narration starts off so it does not speak over TalkBack. Turning it on never auto-plays.",
    audioSourceReviewed: "Source: Reviewed local audio.",
    audioIncompleteNotice: (missing) =>
      `Incomplete offline narration: ${missing} essential clip(s) missing. Full Hindi transcript remains available below.`,
    audioCompleteNotice: "All essential reviewed offline narration clips are present.",
    spatialSectionTitle: "Optional spatial exploration",
    spatialToggleOn: "✓ Spatial mode: On",
    spatialToggleOff: "○ Spatial mode: Off",
    spatialHonestyNote: "Optional spatial audio/vibration aid only; it does not simulate Braille or claim tactile equivalence. TalkBack gestures, zoom, and normal page scrolling remain untouched.",
    vibrationToggleOn: "✓ Vibration cue: On",
    vibrationToggleOff: "○ Vibration cue: Off",
    vibrationUnsupported: "Vibration API is not available on this device/browser. Text and audio alternatives stay available.",
    whereAmI: "Where am I?",
    unexploredHeading: "Unexplored parts",
    allPartsExplored: "Every part has been opened.",
    locationPrefix: "Location",
    directionPrefix: "Direction hint",
    spatialReadoutIdle: "Spatial mode is on. Touch or move over a component inside the diagram (or use the list above).",
    spatialWireLabel: "Reviewed wire path",
    audioSourceSpeech: (name) => `Temporary browser voice (hi-IN): ${name || "Hindi"}`,
    audioMissingEngine: "No browser speech engine is available on this device. The full Hindi transcript remains available below.",
    audioNoVoices: "No hi-IN voice is loaded yet. The full Hindi transcript remains available below.",
    audioWrongLanguage: (langs) =>
      `No hi-IN voice found${langs.length ? ` (available: ${langs.join(", ")})` : ""}. Playback is disabled to avoid reading Hindi in the wrong language.`,
    audioChecking: "Checking available voices...",
    audioPlaybackError: "Audio playback failed. The full Hindi transcript remains available below.",
    audioPlayingClip: (name) => `Now playing: ${name}`,
    audioPausedClip: (name) => `Paused: ${name}`,
    audioPlay: "Play",
    audioPause: "Pause",
    audioResume: "Resume",
    audioStop: "Stop",
    audioReplay: "Replay",
    audioSpeedLabel: "Speed",
    announceNarrationOn: "App narration turned on. Press Play to listen.",
    announceNarrationOff: "App narration turned off.",
    announceAudioStopped: "Audio stopped.",
  },
};

function getPartDisplayName(part, uiLang) {
  return uiLang === "hi" ? part.nameHi : part.nameEn;
}

function readInitialSelectionFromUrl() {
  if (typeof window === "undefined") {
    return { packId: null, version: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawPack = params.get("pack");
  const rawVer = params.get("version");
  const parsedVer = rawVer ? Number(rawVer) : NaN;
  return {
    packId: rawPack && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(rawPack) ? rawPack : null,
    version: Number.isInteger(parsedVer) && parsedVer >= 1 ? parsedVer : null,
  };
}

const LAST_SECTION_KEY = "sparshstem.lastSection.v1";

function sectionAnchorForKind(kind) {
  if (kind === "diagram") return "circuit-heading";
  if (kind === "graph") return "graph-heading";
  if (kind === "equation") return "math-step-heading";
  if (kind === "practice") return "practice-heading";
  return "main-content";
}

function readSavedLastSection(packId) {
  try {
    const raw = localStorage.getItem(LAST_SECTION_KEY);
    if (!raw || !packId) return null;
    const map = JSON.parse(raw);
    return typeof map?.[packId] === "string" ? map[packId] : null;
  } catch {
    return null;
  }
}

function writeSavedLastSection(packId, sectionId) {
  try {
    if (!packId || !sectionId) return;
    const raw = localStorage.getItem(LAST_SECTION_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[packId] = sectionId;
    localStorage.setItem(LAST_SECTION_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors safely.
  }
}

function updateLearnerUrl(packId, version) {
  if (typeof window === "undefined" || !packId) {
    return;
  }
  // Keep URL strictly free of Studio tokens — public pack and optional version IDs only.
  const params = new URLSearchParams();
  params.set("pack", packId);
  if (Number.isInteger(version) && version >= 1) {
    params.set("version", String(version));
  }
  const nextUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState(null, "", nextUrl);
}

function buildPartSpeechText(part, neighbors) {
  // Include connected neighbour names so renaming a part updates speech text on both sides.
  const wiresText = neighbors
    .map(({ part: neighbor, link }) =>
      link.labelHi.includes(neighbor.nameHi)
        ? link.labelHi
        : `${neighbor.nameHi}: ${link.labelHi}`
    )
    .join(" ");
  return `${part.nameHi}। ${part.explanationHi}${wiresText ? ` ${wiresText}` : ""}`;
}

export default function App() {
  const initialSelection = useMemo(() => readInitialSelectionFromUrl(), []);
  const [uiLang, setUiLang] = useState("hi");
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [packList, setPackList] = useState([]);
  const [selectedPackId, setSelectedPackId] = useState(initialSelection.packId);
  const [selectedVersion, setSelectedVersion] = useState(initialSelection.version);
  const [versionList, setVersionList] = useState([]);
  const [pack, setPack] = useState(null);
  const [started, setStarted] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [loopCompleted, setLoopCompleted] = useState(false);
  const [visitedIds, setVisitedIds] = useState(() => new Set());
  const [showExplanation, setShowExplanation] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [audioState, setAudioState] = useState(INITIAL_AUDIO_STATE);
  const [installedOfflinePacks, setInstalledOfflinePacks] = useState([]);
  const [isOfflineSource, setIsOfflineSource] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState(null);
  const [offlineError, setOfflineError] = useState("");
  const [storageStatus, setStorageStatus] = useState(null);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [viewMode, setViewMode] = useState(() =>
    typeof window !== "undefined" && window.location.hash === "#studio" ? "studio" : "lesson"
  );

  const partHeadingRef = useRef(null);
  const startButtonRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const replayTimerRef = useRef(null);
  const audioRef = useRef(null);
  const offlineAbortRef = useRef(null);
  const objectUrlsRef = useRef([]);
  const swHandleRef = useRef(null);

  const copy = UI_COPY[uiLang];

  // Single audio controller created per mount so React StrictMode and unmount clean up cleanly.
  useEffect(() => {
    const controller = createAudioController();
    audioRef.current = controller;
    const unsubscribe = controller.subscribe(setAudioState);
    return () => {
      unsubscribe();
      controller.destroy();
      if (audioRef.current === controller) {
        audioRef.current = null;
      }
    };
  }, []);

  // Build validated, order-independent circuit structure once per loaded diagram/pack.
  const circuitModel = useMemo(
    () => (pack?.diagram ? buildCircuitModel(pack.diagram, pack) : null),
    [pack]
  );

  useEffect(() => {
    document.documentElement.lang = uiLang;
    document.title = copy.pageTitle;
  }, [uiLang, copy.pageTitle]);

  useEffect(() => {
    checkBrowserStorage().then(setStorageStatus).catch(() => {});
    swHandleRef.current = registerOfflineServiceWorker({
      onUpdateReady: () => setSwUpdateReady(true),
    });
    return () => {
      offlineAbortRef.current?.abort();
      revokeObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
      if (replayTimerRef.current) {
        clearTimeout(replayTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSelectedPack() {
      setStatus("loading");
      setErrorMessage("");
      setIsOfflineSource(false);
      setStarted(false);
      setStepIndex(0);
      setLoopCompleted(false);
      setVisitedIds(new Set());
      setShowExplanation(false);

      // Cold start: read installed offline packs FIRST without waiting for /api/health.
      const installed = await listInstalledOfflinePacks();
      if (controller.signal.aborted) {
        return;
      }
      setInstalledOfflinePacks(installed);
      const localMatch = selectedPackId
        ? installed.find((item) => item.packId === selectedPackId)
        : installed[0] ?? null;
      let showedLocal = false;

      if (localMatch && (!selectedVersion || localMatch.version === selectedVersion)) {
        try {
          const hydrated = await hydrateOfflinePackWithObjectUrls(localMatch);
          if (controller.signal.aborted) {
            revokeObjectUrls(hydrated.objectUrls);
            return;
          }
          if (hydrated.pack) {
            revokeObjectUrls(objectUrlsRef.current);
            objectUrlsRef.current = hydrated.objectUrls;
            setPack(hydrated.pack);
            setIsOfflineSource(true);
            setStatus("ready");
            showedLocal = true;
          }
        } catch {
          // Corrupt/evicted local copy falls through to network fetch honestly.
        }
      } else {
        setPack(null);
        setVersionList([]);
      }

      try {
        const summaries = await fetchPackList(controller.signal);
        if (!Array.isArray(summaries) || summaries.length === 0) {
          if (!showedLocal) {
            setPackList([]);
            setStatus("empty");
          }
          return;
        }

        setPackList(summaries);
        const targetId =
          selectedPackId && summaries.some((item) => item.id === selectedPackId)
            ? selectedPackId
            : selectedPackId ?? summaries[0].id;

        const fullPack = selectedVersion
          ? await fetchPackByIdAndVersion(targetId, selectedVersion, controller.signal)
          : await fetchPackById(targetId, controller.signal);

        if (!fullPack?.diagram?.parts?.length || !fullPack?.diagram?.traversal?.length) {
          if (!showedLocal) {
            setStatus("empty");
          }
          return;
        }

        try {
          const versions = await fetchPackVersions(fullPack.id, controller.signal);
          setVersionList(Array.isArray(versions) ? versions : []);
        } catch {
          setVersionList([]);
        }

        revokeObjectUrls(objectUrlsRef.current);
        objectUrlsRef.current = [];
        setPack(fullPack);
        setIsOfflineSource(false);
        setStatus("ready");
      } catch (err) {
        // React StrictMode aborts the first mount fetch in dev; ignore intentional cancellation.
        if (err.name === "AbortError") {
          return;
        }
        // Never treat offline network failure as fatal if a valid installed copy is already active.
        if (showedLocal) {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Could not reach the local SparshSTEM API."
        );
        setStatus("error");
      }
    }

    loadSelectedPack();
    return () => controller.abort();
  }, [reloadCount, selectedPackId, selectedVersion]);

  // Apply deferred focus only after React commits the updated view or disabled boundary.
  useEffect(() => {
    if (pendingFocusRef.current === "partHeading" && started) {
      partHeadingRef.current?.focus();
      pendingFocusRef.current = null;
    } else if (pendingFocusRef.current === "startButton" && !started) {
      startButtonRef.current?.focus();
      pendingFocusRef.current = null;
    }
  }, [started, stepIndex, loopCompleted]);

  function markVisited(partId) {
    setVisitedIds((prev) => {
      if (prev.has(partId)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(partId);
      return next;
    });
  }

  function announceNow(message) {
    if (replayTimerRef.current) {
      clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setAnnouncement(message);
  }

  const handleRetry = useCallback(() => {
    audioRef.current?.stop("retry");
    setAnnouncement(UI_COPY[uiLang].announceRetrying);
    setReloadCount((count) => count + 1);
  }, [uiLang]);

  function handleLanguageChange(nextLang) {
    if (nextLang === uiLang) {
      return;
    }
    audioRef.current?.stop("language_change");
    setUiLang(nextLang);
    announceNow(UI_COPY[nextLang].announceLang);
  }

  function handleStart() {
    if (!circuitModel || circuitModel.route.length === 0) {
      return;
    }
    audioRef.current?.stop("lesson_start");
    const firstId = circuitModel.route[0];
    const firstPart = circuitModel.partsById.get(firstId);
    pendingFocusRef.current = "partHeading";
    setStarted(true);
    setStepIndex(0);
    setLoopCompleted(false);
    setShowExplanation(false);
    markVisited(firstId);
    if (firstPart) {
      announceNow(
        copy.announceStart(1, circuitModel.route.length, getPartDisplayName(firstPart, uiLang))
      );
    }
  }

  function handleSelectPartById(partId) {
    if (!circuitModel) {
      return;
    }
    const targetIndex = circuitModel.route.indexOf(partId);
    const targetPart = circuitModel.partsById.get(partId);
    if (targetIndex < 0 || !targetPart) {
      return;
    }
    if (!started) {
      pendingFocusRef.current = "partHeading";
    }
    audioRef.current?.stop("part_change");
    setStarted(true);
    setStepIndex(targetIndex);
    setLoopCompleted(false);
    setShowExplanation(false);
    markVisited(partId);
    announceNow(
      copy.announcePart(
        targetIndex + 1,
        circuitModel.route.length,
        getPartDisplayName(targetPart, uiLang),
        null
      )
    );
  }

  function handleMove(delta) {
    if (!circuitModel) {
      return;
    }
    const transition = getStepTransition(circuitModel, stepIndex, loopCompleted, delta);
    if (!transition.changed) {
      return;
    }

    const nextId = circuitModel.route[transition.nextIndex];
    const nextPart = circuitModel.partsById.get(nextId);
    const willDisableNext =
      delta > 0 &&
      (transition.loopCompleted ||
        (!circuitModel.isClosedLoop && transition.nextIndex === circuitModel.route.length - 1));
    const willDisablePrev =
      delta < 0 && !transition.loopCompleted && transition.nextIndex === 0;

    // Move focus to the part heading whenever the pressed button becomes disabled at a boundary.
    if (willDisableNext || willDisablePrev) {
      pendingFocusRef.current = "partHeading";
    }

    audioRef.current?.stop("part_change");
    setStepIndex(transition.nextIndex);
    setLoopCompleted(transition.loopCompleted);
    setShowExplanation(false);
    markVisited(nextId);

    if (nextPart) {
      const displayName = getPartDisplayName(nextPart, uiLang);
      if (transition.loopCompleted) {
        announceNow(copy.loopCompleteText(displayName, transition.link?.labelHi));
      } else {
        announceNow(
          copy.announcePart(
            transition.nextIndex + 1,
            circuitModel.route.length,
            displayName,
            transition.link?.labelHi
          )
        );
      }
    }
  }

  function handleToggleExplanation(selectedPart) {
    const nextOpen = !showExplanation;
    setShowExplanation(nextOpen);
    if (nextOpen && selectedPart) {
      announceNow(copy.announceExplanationShown(selectedPart.explanationHi));
    } else {
      announceNow(copy.announceExplanationHidden);
    }
  }

  function handleReplayText(selectedPart, neighbors) {
    if (!selectedPart) {
      return;
    }
    setShowExplanation(true);
    const linksSummary =
      neighbors.length > 0
        ? neighbors.map(({ link }) => link.labelHi).join(" ")
        : copy.noVerifiedNeighbors;
    const message = copy.announceReplay(
      getPartDisplayName(selectedPart, uiLang),
      linksSummary,
      selectedPart.explanationHi
    );
    // Clear then re-apply briefly so screen readers repeat the message even on consecutive clicks.
    setAnnouncement("");
    replayTimerRef.current = setTimeout(() => {
      setAnnouncement(message);
    }, 40);
  }

  function handleReturnToOverview() {
    audioRef.current?.stop("overview_return");
    pendingFocusRef.current = "startButton";
    setStarted(false);
    setLoopCompleted(false);
    setShowExplanation(false);
    announceNow(copy.announceOverview);
  }

  function buildClipRequest(part, neighbors) {
    return {
      clipId: part.id,
      audioAsset: findReviewedAudioAsset(pack, part.id),
      text: buildPartSpeechText(part, neighbors),
    };
  }

  function handleToggleNarration(nextEnabled) {
    audioRef.current?.setNarrationEnabled(nextEnabled);
    announceNow(nextEnabled ? copy.announceNarrationOn : copy.announceNarrationOff);
  }

  function handleAudioPlayPause(part, neighbors) {
    if (!audioRef.current || !part) {
      return;
    }
    if (audioState.mode === "playing" && audioState.activeClipId === part.id) {
      audioRef.current.pause();
      return;
    }
    if (audioState.mode === "paused" && audioState.activeClipId === part.id) {
      audioRef.current.resume();
      return;
    }
    audioRef.current.playClip(buildClipRequest(part, neighbors));
  }

  function handleAudioStop() {
    audioRef.current?.stop("user_stop");
    announceNow(copy.announceAudioStopped);
  }

  function handleAudioReplay(part, neighbors) {
    if (!audioRef.current || !part) {
      return;
    }
    audioRef.current.replay(buildClipRequest(part, neighbors));
  }

  function handleAudioRateChange(nextRate) {
    audioRef.current?.setRate(nextRate);
  }

  function handleOpenStudio() {
    audioRef.current?.stop("view_change");
    setViewMode("studio");
    if (typeof window !== "undefined") {
      window.location.hash = "studio";
    }
  }

  function handleBackToLesson() {
    setViewMode("lesson");
    if (typeof window !== "undefined") {
      window.location.hash = "";
    }
    setReloadCount((count) => count + 1);
  }

  function handleOpenReleasedLesson(packId) {
    // Explicit failure-recovery route opens a real released lesson with its true provenance.
    audioRef.current?.stop("view_change");
    if (packId) {
      setSelectedPackId(packId);
      setSelectedVersion(null);
      updateLearnerUrl(packId, null);
    }
    setViewMode("lesson");
    if (typeof window !== "undefined") {
      window.location.hash = "";
    }
    setReloadCount((count) => count + 1);
  }

  function handleSelectPack(nextPackId) {
    if (!nextPackId || nextPackId === pack?.id) {
      return;
    }
    audioRef.current?.stop("pack_change");
    setSelectedPackId(nextPackId);
    setSelectedVersion(null);
    updateLearnerUrl(nextPackId, null);
  }

  function handleSelectVersion(rawValue) {
    if (!pack) {
      return;
    }
    audioRef.current?.stop("version_change");
    const nextVersion = rawValue === "latest" ? null : Number(rawValue);
    setSelectedVersion(Number.isInteger(nextVersion) && nextVersion >= 1 ? nextVersion : null);
    updateLearnerUrl(pack.id, Number.isInteger(nextVersion) && nextVersion >= 1 ? nextVersion : null);
  }

  async function handleSaveOffline() {
    if (!pack) {
      return;
    }
    const targetVersion =
      selectedVersion ?? packList.find((item) => item.id === pack.id)?.latestVersion ?? 1;
    offlineAbortRef.current?.abort();
    const controller = new AbortController();
    offlineAbortRef.current = controller;
    setOfflineError("");
    setOfflineProgress({ stage: "manifest", completedBytes: 0, totalBytes: 0, version: targetVersion });
    try {
      await saveLessonPackOffline(pack.id, targetVersion, {
        signal: controller.signal,
        onProgress: setOfflineProgress,
      });
      const updated = await listInstalledOfflinePacks();
      setInstalledOfflinePacks(updated);
      setOfflineProgress(null);
      announceNow(
        uiLang === "hi"
          ? `पाठ v${targetVersion} ऑफ़लाइन सहेजा गया।`
          : `Saved lesson pack v${targetVersion} offline.`
      );
    } catch (err) {
      setOfflineProgress(null);
      if (err?.name === "AbortError") {
        announceNow(
          uiLang === "hi"
            ? "ऑफ़लाइन सहेजना रद्द किया गया। पिछली सही प्रति सुरक्षित है।"
            : "Offline download cancelled. Any previous valid copy remains intact."
        );
        return;
      }
      const msg = err instanceof Error ? err.message : "Offline installation failed.";
      setOfflineError(msg);
      announceNow(msg);
    } finally {
      if (offlineAbortRef.current === controller) {
        offlineAbortRef.current = null;
      }
    }
  }

  function handleCancelOffline() {
    offlineAbortRef.current?.abort();
  }

  async function handleRemoveOfflinePack() {
    if (!pack) {
      return;
    }
    offlineAbortRef.current?.abort();
    try {
      await removeOfflinePack(pack.id);
      const updated = await listInstalledOfflinePacks();
      setInstalledOfflinePacks(updated);
      revokeObjectUrls(objectUrlsRef.current);
      objectUrlsRef.current = [];
      setIsOfflineSource(false);
      setOfflineError("");
      announceNow(
        uiLang === "hi"
          ? "सहेजा गया ऑफ़लाइन पाठ हटा दिया गया।"
          : "Removed saved offline lesson pack."
      );
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : "Could not remove offline pack.");
    }
  }

  function handleClearAllLocalProgress() {
    resetPracticeProgress();
    try {
      localStorage.removeItem(LAST_SECTION_KEY);
    } catch {
      // Safe ignore when storage is unavailable.
    }
    setVisitedIds(new Set());
    announceNow(
      uiLang === "hi"
        ? "स्थानीय अभ्यास प्रगति, पिछला अनुभाग और देखे गए भाग साफ़ कर दिए गए।"
        : "Cleared local practice progress, last section, and visited marks."
    );
  }

  async function handleClearThisPhone() {
    offlineAbortRef.current?.abort();
    audioRef.current?.stop("clear_phone");
    resetPracticeProgress();
    try {
      localStorage.removeItem(LAST_SECTION_KEY);
      localStorage.removeItem(AUDIO_PREFS_KEY);
    } catch {
      // Safe ignore when storage is unavailable.
    }
    try {
      await clearAllOfflineStorage();
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : "Could not clear offline storage.");
      return;
    }
    revokeObjectUrls(objectUrlsRef.current);
    objectUrlsRef.current = [];
    setInstalledOfflinePacks([]);
    setIsOfflineSource(false);
    setVisitedIds(new Set());
    setOfflineError("");
    announceNow(
      uiLang === "hi"
        ? "इस फ़ोन से सभी सहेजे गए पाठ, प्रगति और प्राथमिकताएँ हटा दी गईं।"
        : "Cleared all saved offline packs, progress, and preferences from this phone."
    );
  }

  function handleJumpToSection(section) {
    if (!pack || !section) return;
    writeSavedLastSection(pack.id, section.id);
    const targetEl = document.getElementById(sectionAnchorForKind(section.kind));
    if (targetEl) {
      targetEl.scrollIntoView({ block: "center" });
      if (targetEl.tabIndex < 0) targetEl.tabIndex = -1;
      targetEl.focus();
    }
    announceNow(
      uiLang === "hi"
        ? `${section.titleHi} अनुभाग खोला गया।`
        : `Opened section ${section.titleEn || section.titleHi}.`
    );
  }

  function handleListenOverview() {
    if (!pack) return;
    audioRef.current?.playClip({
      clipId: "overview",
      audioAsset: findReviewedAudioAsset(pack, "overview"),
      text: pack.overviewHi,
    });
    announceNow(pack.overviewHi);
  }

  const activeInstalledCopy = pack
    ? installedOfflinePacks.find((item) => item.packId === pack.id) ?? null
    : null;
  const lastSectionId = pack ? readSavedLastSection(pack.id) : null;
  const lastSection =
    pack?.sections?.find((item) => item.id === lastSectionId) ?? null;
  const route = circuitModel?.route ?? [];
  const selectedPartId = started ? route[stepIndex] : null;
  const selectedPart = selectedPartId ? circuitModel?.partsById.get(selectedPartId) : null;
  const activeAudioAsset =
    pack && selectedPartId ? findReviewedAudioAsset(pack, selectedPartId) : null;
  const provenanceText = pack
    ? PROVENANCE_LABELS[uiLang][pack.provenance] ?? pack.provenance
    : "";
  const progressText = pack && circuitModel
    ? loopCompleted && selectedPart
      ? copy.loopCompleteBadge
      : started && selectedPart
      ? copy.progressAt(stepIndex + 1, route.length, getPartDisplayName(selectedPart, uiLang))
      : copy.progressNotStarted(route.length)
    : "";
  const progressValue = started ? (loopCompleted ? route.length : stepIndex + 1) : 0;
  const progressRatio = route.length > 0 ? (progressValue / route.length) * 100 : 0;

  return (
    <div className="page">
      <a className="skip-link" href="#main-content">
        {copy.skipLink}
      </a>

      {/* Dedicated polite live region updated strictly by intentional user actions. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <header className="top-bar">
        <div className="brand-group">
          <span className="brand-mark" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" focusable="false">
              <path
                d="M4 12H8L10.5 7L13.5 17L16 12H20"
                stroke="#F6C765"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="4" cy="12" r="2.1" fill="#E5F3F1" />
              <circle cx="20" cy="12" r="2.1" fill="#E5F3F1" />
            </svg>
          </span>
          <div className="brand-text">
            <p className="brand" lang="en">
              SparshSTEM
            </p>
            <p className="brand-tagline">
              {uiLang === "hi"
                ? "सरल, सुलभ विज्ञान अध्ययन"
                : "Accessible STEM Learning"}
            </p>
          </div>
        </div>
        <div
          className="lang-switch"
          role="group"
          aria-label={copy.languageGroupLabel}
        >
          <button
            type="button"
            lang="hi"
            className={uiLang === "hi" ? "lang-btn lang-btn-active" : "lang-btn"}
            aria-pressed={uiLang === "hi"}
            onClick={() => handleLanguageChange("hi")}
          >
            {uiLang === "hi" ? "✓ हिन्दी" : "हिन्दी"}
          </button>
          <button
            type="button"
            lang="en"
            className={uiLang === "en" ? "lang-btn lang-btn-active" : "lang-btn"}
            aria-pressed={uiLang === "en"}
            onClick={() => handleLanguageChange("en")}
          >
            {uiLang === "en" ? "✓ English" : "English"}
          </button>
        </div>
      </header>

      {swUpdateReady && (
        <section className="card update-banner" role="region" aria-label={uiLang === "hi" ? "ऐप अपडेट उपलब्ध" : "App update ready"}>
          <p>
            <strong>
              {uiLang === "hi"
                ? "ऐप का नया संस्करण तैयार है। आपका चालू पाठ अपने-आप बंद नहीं होगा।"
                : "A new app version is ready. Your current reading session will not reload automatically."}
            </strong>
          </p>
          <div className="button-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => swHandleRef.current?.applyUpdate()}
            >
              {uiLang === "hi" ? "अभी अपडेट करें" : "Update app now"}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setSwUpdateReady(false)}
            >
              {uiLang === "hi" ? "बाद में" : "Later"}
            </button>
          </div>
        </section>
      )}

      {viewMode === "studio" ? (
        <Studio
          onBackToLesson={handleBackToLesson}
          onOpenReleasedLesson={handleOpenReleasedLesson}
        />
      ) : (
        <main id="main-content" tabIndex={-1} className="study-main">
        {status === "loading" && (
          <section className="card state-card" aria-busy="true">
            <h1>{copy.loadingTitle}</h1>
            <p>{copy.loadingBody}</p>
          </section>
        )}

        {status === "error" && (
          <section className="card state-card error-card" role="alert">
            <h1>{copy.errorTitle}</h1>
            <p className="error-detail" lang="en">
              {errorMessage}
            </p>
            <p className="hint">{copy.errorHint}</p>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              {copy.retry}
            </button>
          </section>
        )}

        {status === "empty" && (
          <section className="card state-card">
            <h1>{copy.emptyTitle}</h1>
            <p>{copy.emptyBody}</p>
            <button type="button" className="btn btn-primary" onClick={handleRetry}>
              {copy.retry}
            </button>
          </section>
        )}

        {status === "ready" && pack && circuitModel && (
          <>
            {(packList.length > 1 || versionList.length > 1) && (
              <section className="card pack-switcher-card" aria-label={copy.packSelectorLabel}>
                {packList.length > 1 && (
                  <div className="pack-switcher-field">
                    <label htmlFor="lesson-pack-select" className="studio-label">
                      {copy.packSelectorLabel}
                    </label>
                    <select
                      id="lesson-pack-select"
                      className="audio-speed-select studio-num-full"
                      value={pack.id}
                      onChange={(event) => handleSelectPack(event.target.value)}
                    >
                      {packList.map((summary) => (
                        <option key={summary.id} value={summary.id}>
                          [{summary.isOriginalDemo ? copy.packOriginalDemoTag : copy.packReviewedTag}]{" "}
                          {uiLang === "hi" ? summary.titleHi : summary.titleEn} (v{summary.version})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {versionList.length > 1 && (
                  <div className="pack-switcher-field">
                    <label htmlFor="lesson-version-select" className="studio-label">
                      {copy.packVersionLabel}
                    </label>
                    <select
                      id="lesson-version-select"
                      className="audio-speed-select studio-num-full"
                      value={selectedVersion ? String(selectedVersion) : "latest"}
                      onChange={(event) => handleSelectVersion(event.target.value)}
                    >
                      <option value="latest">
                        {copy.packLatestLabel}
                      </option>
                      {versionList.map((ver) => (
                        <option key={ver.version} value={String(ver.version)}>
                          v{ver.version} ({ver.versionTag}){ver.isLatest ? ` — ${copy.packLatestLabel}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </section>
            )}

            <section className="chapter-bar" aria-label={copy.chapterMetaLabel}>
              <div className="chapter-top-row">
                <p className="chapter-line">{pack.chapter ?? copy.chapterLine}</p>
                <p className="provenance-badge">
                  <span className="sr-only">{copy.provenancePrefix}: </span>
                  {provenanceText}
                </p>
              </div>
              <p className="source-line">
                <span>{copy.sourcePrefix}: </span>
                <span lang="en">{pack.source}</span>
              </p>
            </section>

            <section className="card offline-card" aria-label={uiLang === "hi" ? "ऑफ़लाइन पाठ प्रबंधन" : "Offline lesson manager"}>
              <div className="chapter-top-row">
                <p className="math-meta-line">
                  <strong>
                    {isOfflineSource
                      ? uiLang === "hi"
                        ? "स्रोत स्थिति: इंस्टॉल की गई ऑफ़लाइन प्रति"
                        : "Source state: Installed offline copy"
                      : uiLang === "hi"
                      ? "स्रोत स्थिति: लाइव स्थानीय सर्वर"
                      : "Source state: Live local server"}
                  </strong>
                  {activeInstalledCopy ? (
                    <>
                      {" "}
                      · v{activeInstalledCopy.version} ({activeInstalledCopy.versionTag}) ·{" "}
                      {formatBytes(activeInstalledCopy.totalBytes)}
                    </>
                  ) : null}
                </p>
                {activeInstalledCopy && (
                  <span className="status-chip status-chip-generation">
                    {activeInstalledCopy.hasFullAudio
                      ? uiLang === "hi"
                        ? "पूर्ण हिन्दी ऑडियो"
                        : "Full Hindi audio"
                      : uiLang === "hi"
                      ? "केवल पाठ + आरेख (ऑडियो क्लिप नहीं)"
                      : "Text-only (missing audio clips)"}
                  </span>
                )}
              </div>

              {activeInstalledCopy && !activeInstalledCopy.hasFullAudio && activeInstalledCopy.missingEssentialClipIds?.length > 0 && (
                <p className="hint">
                  {uiLang === "hi"
                    ? `अपूर्ण ऑडियो क्लिप: ${activeInstalledCopy.missingEssentialClipIds.length} आवश्यक क्लिप शामिल नहीं हैं।`
                    : `Missing essential audio clips: ${activeInstalledCopy.missingEssentialClipIds.length}.`}
                </p>
              )}

              {storageStatus && !storageStatus.supported && (
                <p className="hint">
                  {uiLang === "hi"
                    ? "इस ब्राउज़र में IndexedDB उपलब्ध नहीं है; ऑफ़लाइन इंस्टॉल अक्षम है।"
                    : "IndexedDB is unavailable in this browser; offline install is disabled."}
                </p>
              )}
              {storageStatus?.lowQuota && (
                <p className="hint">
                  {uiLang === "hi"
                    ? `चेतावनी: ब्राउज़र स्टोरेज कम है (${formatBytes(storageStatus.availableBytes)} शेष)।`
                    : `Warning: Low browser storage quota (${formatBytes(storageStatus.availableBytes)} remaining).`}
                </p>
              )}

              {offlineProgress && (
                <p className="audio-active-line" role="status" aria-live="polite">
                  {uiLang === "hi" ? "डाउनलोड चरण" : "Stage"}: {offlineProgress.stage} ·{" "}
                  {formatBytes(offlineProgress.completedBytes)} / {formatBytes(offlineProgress.totalBytes)}
                </p>
              )}

              {offlineError && (
                <p className="error-card studio-alert" role="alert">
                  {offlineError}
                </p>
              )}

              <div className="button-row">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={Boolean(offlineProgress) || storageStatus?.supported === false}
                  onClick={handleSaveOffline}
                >
                  {offlineError
                    ? uiLang === "hi"
                      ? "फिर प्रयास करें (ऑफ़लाइन सहेजें)"
                      : "Retry save offline"
                    : activeInstalledCopy
                    ? uiLang === "hi"
                      ? "ऑफ़लाइन प्रति अपडेट करें"
                      : "Update offline copy"
                    : uiLang === "hi"
                    ? "पाठ ऑफ़लाइन सहेजें"
                    : "Save lesson offline"}
                </button>
                {offlineProgress && (
                  <button type="button" className="btn btn-quiet" onClick={handleCancelOffline}>
                    {uiLang === "hi" ? "रद्द करें" : "Cancel"}
                  </button>
                )}
                {activeInstalledCopy && (
                  <button type="button" className="btn btn-quiet" onClick={handleRemoveOfflinePack}>
                    {uiLang === "hi" ? "सहेजा गया पाठ हटाएँ" : "Remove pack"}
                  </button>
                )}
                <button type="button" className="btn btn-quiet" onClick={handleClearAllLocalProgress}>
                  {uiLang === "hi" ? "स्थानीय प्रगति साफ़ करें" : "Clear progress"}
                </button>
                <button type="button" className="btn btn-quiet" onClick={handleClearThisPhone}>
                  {uiLang === "hi" ? "इस फ़ोन का पूरा डेटा साफ़ करें" : "Clear this phone"}
                </button>
              </div>
            </section>

            <section className="card hero-card">
              <p className="hero-eyebrow">
                {uiLang === "hi"
                  ? "सुलभ अध्ययन · ऑफ़लाइन तैयार"
                  : "Accessible Learning · Offline Ready"}
              </p>
              <h1 className="lesson-title" lang={uiLang === "hi" ? "hi" : "en"}>
                {uiLang === "hi" ? pack.titleHi : pack.titleEn}
              </h1>
              <p
                className="lesson-subtitle"
                lang={uiLang === "hi" ? "en" : "hi"}
                aria-label={copy.secondaryPackLabel}
              >
                {uiLang === "hi" ? pack.titleEn : pack.titleHi}
              </p>

              <ul className="hero-meta-strip" aria-label={uiLang === "hi" ? "पाठ की विशेषताएँ" : "Lesson features"}>
                <li className="hero-pill">
                  {uiLang === "hi" ? "परिपथ अन्वेषण" : "Interactive circuit"}
                </li>
                <li className="hero-pill">
                  {uiLang === "hi" ? "ध्वनि ग्राफ़" : "Sound graph"}
                </li>
                <li className="hero-pill">
                  {uiLang === "hi" ? "MathML समीकरण" : "MathML equations"}
                </li>
                <li className="hero-pill">
                  {uiLang === "hi" ? "अभ्यास प्रश्न" : "Practice quiz"}
                </li>
              </ul>

              <div className="progress-block">
                <p className="progress-text">{progressText}</p>
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-label={copy.progressLabel}
                  aria-valuemin={0}
                  aria-valuemax={route.length}
                  aria-valuenow={progressValue}
                  aria-valuetext={progressText}
                >
                  <div
                    className="progress-fill"
                    style={{ width: `${progressRatio}%` }}
                  />
                </div>
              </div>

              {!started && (
                <>
                  <p className="overview-text" lang="hi">
                    {pack.overviewHi}
                  </p>
                  <button
                    ref={startButtonRef}
                    type="button"
                    className="btn btn-primary btn-cta"
                    onClick={handleStart}
                  >
                    {copy.startLesson}
                  </button>
                  <p className="hint">{copy.overviewHint}</p>
                </>
              )}
            </section>

            {Array.isArray(pack.sections) && pack.sections.length > 0 && (
              <section
                className="card section-jump-card"
                aria-label={uiLang === "hi" ? "अध्याय अनुभाग नेविगेशन" : "Chapter sections navigation"}
              >
                <div className="chapter-top-row">
                  <h2 className="math-sub-heading">
                    {uiLang === "hi" ? "अध्याय अनुभाग" : "Chapter Sections"}
                  </h2>
                  {pack.coverage && (
                    <span className="status-chip status-chip-teacher">
                      {uiLang === "hi" ? pack.coverage.scopeLabelHi : pack.coverage.scopeLabelEn}
                    </span>
                  )}
                </div>
                <div className="button-row">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleListenOverview}
                  >
                    {uiLang === "hi" ? "परिचय सुनें" : "Listen to overview"}
                  </button>
                  {lastSection && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={() => handleJumpToSection(lastSection)}
                    >
                      {uiLang === "hi"
                        ? `पिछले अनुभाग पर लौटें: ${lastSection.titleHi}`
                        : `Resume: ${lastSection.titleEn || lastSection.titleHi}`}
                    </button>
                  )}
                </div>
                <div className="section-jump-grid">
                  {[...pack.sections]
                    .sort((a, b) => a.order - b.order)
                    .map((sec) => (
                      <button
                        key={sec.id}
                        type="button"
                        className="btn section-jump-btn"
                        onClick={() => handleJumpToSection(sec)}
                      >
                        {sec.order}. {uiLang === "hi" ? sec.titleHi : sec.titleEn || sec.titleHi}
                        {sec.sourcePage ? ` (p${sec.sourcePage})` : ""}
                      </button>
                    ))}
                </div>
              </section>
            )}

            <Circuit
              model={circuitModel}
              diagram={pack.diagram}
              pack={pack}
              started={started}
              stepIndex={stepIndex}
              loopCompleted={loopCompleted}
              visitedIds={visitedIds}
              showExplanation={showExplanation}
              uiLang={uiLang}
              copy={copy}
              partHeadingRef={partHeadingRef}
              audioState={audioState}
              activeAudioAsset={activeAudioAsset}
              onSelectPartId={handleSelectPartById}
              onMove={handleMove}
              onToggleExplanation={handleToggleExplanation}
              onReplayText={handleReplayText}
              onReturnToOverview={handleReturnToOverview}
              onToggleNarration={handleToggleNarration}
              onAudioPlayPause={handleAudioPlayPause}
              onAudioStop={handleAudioStop}
              onAudioReplay={handleAudioReplay}
              onAudioRateChange={handleAudioRateChange}
              onAnnounce={announceNow}
              onStopAudio={() => audioRef.current?.stop("experiment_change")}
              onSpeakText={(clipId, text) =>
                audioRef.current?.playClip({ clipId, audioAsset: null, text })
              }
            />

            <Graph
              packGraph={pack.graph}
              uiLang={uiLang}
              onStopAudio={() => audioRef.current?.stop("graph_change")}
              onAnnounce={announceNow}
            />

            <MathStep
              pack={pack}
              uiLang={uiLang}
              audioState={audioState}
              onPlayClip={(req) => Boolean(audioRef.current?.playClip(req))}
              onReplayClip={(req) => Boolean(audioRef.current?.replay(req))}
              onStopAudio={() => audioRef.current?.stop("math_change")}
              onAudioRateChange={handleAudioRateChange}
              onAnnounce={announceNow}
            />

            <Practice
              pack={pack}
              uiLang={uiLang}
              audioState={audioState}
              onPlayClip={(req) => Boolean(audioRef.current?.playClip(req))}
              onReplayClip={(req) => Boolean(audioRef.current?.replay(req))}
              onStopAudio={() => audioRef.current?.stop("practice_change")}
              onAnnounce={announceNow}
            />

            <Tutor
              pack={pack}
              activeVersion={selectedVersion ?? packList.find((p) => p.id === pack.id)?.latestVersion ?? 1}
              uiLang={uiLang}
              onAnnounce={announceNow}
            />

            <footer className="page-footer">
              <p>
                {copy.versionLabel} <span lang="en">{pack.version}</span> ·{" "}
                {copy.schemaLabel} <span lang="en">{pack.schemaVersion}</span>
              </p>
              <button
                type="button"
                className="btn btn-quiet footer-studio-btn"
                onClick={handleOpenStudio}
              >
                {uiLang === "hi" ? "शिक्षक स्टूडियो" : "Teacher Studio"}
              </button>
            </footer>
          </>
        )}
        </main>
      )}
    </div>
  );
}
