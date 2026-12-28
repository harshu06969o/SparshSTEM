// Optional non-blocking grounded tutor UI with explicit opt-in, privacy notice, and separate offline FAQ.
import { useEffect, useMemo, useRef, useState } from "react";
import { askTutorQuestion } from "./api.js";

const MAX_QUESTION_CHARS = 280;

const COPY = {
  hi: {
    heading: "वैकल्पिक अध्याय ट्यूटर (ऑनलाइन / स्थानीय AI)",
    intro:
      "यह ट्यूटर पूरी तरह वैकल्पिक है। इसके बिना भी पाठ पढ़ना, ऑडियो, आरेख, सूत्र और अभ्यास हमेशा उपलब्ध रहते हैं। कोई भी ट्यूटर अनुरोध पढ़ाई को नहीं रोकता।",
    privacyWarning:
      "चेतावनी: कृपया अपना नाम, फ़ोन नंबर, पता, स्कूल रोल नंबर या कोई भी व्यक्तिगत जानकारी न लिखें। प्रश्न सहेजे या लॉग नहीं किए जाते।",
    optInLabel:
      "मैं समझता/समझती हूँ कि प्रश्न केवल चुने गए पाठ पैक संस्करण से मिलाकर जाँचा जाएगा, और मैं अपनी सहमति से इसे भेज रहा/रही हूँ।",
    inputLabel: "अपना प्रश्न लिखें (अधिकतम 280 अक्षर)",
    placeholder: "उदाहरण: एमीटर क्या मापता है?",
    askBtn: "समीक्षित स्रोतों से पूछें",
    cancelBtn: "अनुरोध रद्द करें",
    asking: "समीक्षित स्रोतों की जाँच हो रही है...",
    offlineError:
      "ट्यूटर अभी अनुपलब्ध है (बैकएंड/AI बंद या त्रुटि)। नीचे दिए गए ऑफ़लाइन सामान्य प्रश्न हमेशा उपलब्ध हैं।",
    packMeta: (id, ver) => `सक्रिय पैक: ${id} · संस्करण v${ver}`,
    statusBadges: {
      ai_synthesized: "AI-जनित उत्तर (live_ai_draft)",
      direct_fact: "सीधा समीक्षित तथ्य",
      deterministic_fact: "विश्वसनीय गणना (कोड)",
      unsupported: "स्रोत समर्थन अपर्याप्त",
      refused_injection: "अध्याय सीमा सुरक्षा",
    },
    sourcesHeading: "स्रोत अंश और पृष्ठ संदर्भ",
    pageLabel: (page) =>
      page === null || page === undefined
        ? "कोई PDF पृष्ठ नहीं (मूल डेमो)"
        : `PDF पृष्ठ ${page}`,
    suggestedHeading: "सुझाए गए समीक्षित विषय",
    faqHeading: "ऑफ़लाइन सामान्य प्रश्न (लाइव AI नहीं)",
    faqBadge: "स्वीकृत ऑफ़लाइन FAQ · लाइव AI नहीं",
    faqNote:
      "ये स्वीकृत सामान्य प्रश्न सीधे स्थानीय पाठ डेटा से आते हैं और कभी भी लाइव AI उत्तर नहीं माने जाते।",
  },
  en: {
    heading: "Optional Chapter Tutor (Local Grounded AI)",
    intro:
      "This tutor is completely optional. Reading, audio, diagram, equations, and practice stay available offline without it, and no tutor request blocks reading.",
    privacyWarning:
      "Privacy warning: Do not enter your name, phone number, address, roll number, or any personal details. Learner questions are never logged or stored.",
    optInLabel:
      "I opt in to send this bounded typed question against the selected lesson pack version only.",
    inputLabel: "Type your question (max 280 characters)",
    placeholder: "Example: एमीटर क्या मापता है?",
    askBtn: "Ask grounded tutor",
    cancelBtn: "Cancel request",
    asking: "Checking reviewed sources...",
    offlineError:
      "Tutor is unavailable right now (backend/AI offline or error). The offline approved FAQ below remains available.",
    packMeta: (id, ver) => `Active pack: ${id} · Version v${ver}`,
    statusBadges: {
      ai_synthesized: "AI-generated (live_ai_draft)",
      direct_fact: "Direct approved fact",
      deterministic_fact: "Deterministic calculation",
      unsupported: "Unsupported by chapter",
      refused_injection: "Scope guard refusal",
    },
    sourcesHeading: "Source excerpts and page references",
    pageLabel: (page) =>
      page === null || page === undefined ? "No PDF page (original demo)" : `PDF page ${page}`,
    suggestedHeading: "Suggested reviewed topics",
    faqHeading: "Offline Approved FAQ (NOT live AI)",
    faqBadge: "Approved Offline FAQ · NOT live AI",
    faqNote:
      "These common questions come directly from approved local pack text and are never presented as live AI answers.",
  },
};

function buildOfflineFaq(pack) {
  const parts = Array.isArray(pack?.diagram?.parts) ? pack.diagram.parts : [];
  const items = parts.slice(0, 3).map((part) => ({
    id: `faq_${part.id}`,
    q: `${part.nameHi} क्या कार्य करता है?`,
    a: part.explanationHi,
    ref: `part_${part.id}`,
    page: pack?.sourcePage ?? null,
  }));
  items.push({
    id: "faq_ohms",
    q: "ओम का नियम (V = I × R) में 6 V और 3 Ω से धारा कितनी होती है?",
    a: "I = V / R = 6 वोल्ट ÷ 3 ओम = 2 एम्पियर। (निर्धारित उदाहरण — लाइव AI नहीं।)",
    ref: "eq_ohms_law",
    page: null,
  });
  return items;
}

export default function Tutor({ pack, activeVersion, uiLang = "hi", onAnnounce }) {
  const copy = COPY[uiLang];
  const [optedIn, setOptedIn] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [response, setResponse] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [openFaqId, setOpenFaqId] = useState(null);
  const abortRef = useRef(null);

  const resolvedVersion = Number.isInteger(activeVersion) && activeVersion >= 1 ? activeVersion : 1;
  const offlineFaq = useMemo(() => buildOfflineFaq(pack), [pack]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    setBusy(false);
    setResponse(null);
    setErrorMsg("");
  }, [pack?.id, resolvedVersion]);

  function handleCancel() {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const trimmed = question.trim().slice(0, MAX_QUESTION_CHARS);
    if (!optedIn || !trimmed || !pack?.id) {
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setBusy(true);
    setErrorMsg("");
    setResponse(null);
    try {
      const result = await askTutorQuestion(
        {
          question: trimmed,
          packId: pack.id,
          version: resolvedVersion,
        },
        controller.signal
      );
      setResponse(result);
      onAnnounce?.(result.answerHi);
    } catch (err) {
      if (err?.name === "AbortError") {
        return;
      }
      const msg = `${copy.offlineError}${err instanceof Error ? ` (${err.message})` : ""}`;
      setErrorMsg(msg);
      onAnnounce?.(copy.offlineError);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setBusy(false);
    }
  }

  return (
    <section className="card tutor-card" aria-labelledby="tutor-heading">
      <div className="chapter-top-row">
        <div className="module-header-stack">
          <p className="module-kicker module-kicker-navy">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
              <path d="M3 3.5H13V10.5H7.2L4.2 13V10.5H3V3.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            {uiLang === "hi" ? "वैकल्पिक AI सहायता" : "Optional AI Help"}
          </p>
          <h2 id="tutor-heading" className="section-title">
            {copy.heading}
          </h2>
        </div>
        <span className="status-chip status-chip-generation">
          {copy.packMeta(pack?.id ?? "—", resolvedVersion)}
        </span>
      </div>

      <p className="hint">{copy.intro}</p>
      <p className="tutor-privacy-banner studio-alert" role="note">
        <strong>{copy.privacyWarning}</strong>
      </p>

      <form className="tutor-form" onSubmit={handleSubmit}>
        <label className="review-checkbox-row">
          <input
            type="checkbox"
            checked={optedIn}
            onChange={(event) => setOptedIn(event.target.checked)}
          />
          <span>{copy.optInLabel}</span>
        </label>

        <label className="studio-label" htmlFor="tutor-question-input">
          {copy.inputLabel}
        </label>
        <input
          id="tutor-question-input"
          type="text"
          maxLength={MAX_QUESTION_CHARS}
          autoComplete="off"
          className="studio-input studio-num-full"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder={copy.placeholder}
          disabled={!optedIn}
        />

        <div className="button-row">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!optedIn || !question.trim() || busy}
          >
            {busy ? copy.asking : copy.askBtn}
          </button>
          {busy && (
            <button type="button" className="btn btn-quiet" onClick={handleCancel}>
              {copy.cancelBtn}
            </button>
          )}
        </div>
      </form>

      {errorMsg && (
        <div className="error-card studio-alert" role="alert">
          <p>{errorMsg}</p>
        </div>
      )}

      {response && (
        <div className="detail-box tutor-response-box">
          <div className="chapter-top-row">
            <span className="status-chip status-chip-teacher">
              {copy.statusBadges[response.status] ?? response.status}
            </span>
            <span className="provenance-badge">{response.provenance}</span>
          </div>

          <p className="math-spoken-line" lang="hi">
            {response.answerHi}
          </p>
          <p className="hint" lang="hi">
            {response.verificationNoteHi}
          </p>

          {response.sources?.length > 0 && (
            <div>
              <h3 className="math-sub-heading">{copy.sourcesHeading}</h3>
              <ul className="draft-list">
                {response.sources.map((src) => (
                  <li key={src.evidenceId} className="draft-detail-card">
                    <p>
                      <code>{src.evidenceId}</code> · {src.titleHi} ·{" "}
                      <strong>{copy.pageLabel(src.sourcePage)}</strong>
                    </p>
                    <p className="hint" lang="hi">
                      {src.excerptHi}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {response.status === "unsupported" && response.suggestedTopics?.length > 0 && (
            <div>
              <h3 className="math-sub-heading">{copy.suggestedHeading}</h3>
              <ul className="links-list" lang="hi">
                {response.suggestedTopics.map((topic) => (
                  <li key={topic}>{topic}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="detail-box tutor-faq-box">
        <div className="chapter-top-row">
          <h3 className="math-sub-heading">{copy.faqHeading}</h3>
          <span className="status-chip tutor-faq-badge">{copy.faqBadge}</span>
        </div>
        <p className="hint">{copy.faqNote}</p>
        <ul className="draft-list">
          {offlineFaq.map((item) => {
            const isOpen = openFaqId === item.id;
            return (
              <li key={item.id} className="draft-detail-card">
                <button
                  type="button"
                  className="btn-link"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                >
                  {isOpen ? "▾ " : "▸ "}
                  <span lang="hi">{item.q}</span>
                </button>
                {isOpen && (
                  <div className="tutor-faq-answer">
                    <p lang="hi">{item.a}</p>
                    <p className="hint">
                      <code>{item.ref}</code> · {copy.pageLabel(item.page)} ·{" "}
                      <strong>{copy.faqBadge}</strong>
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
