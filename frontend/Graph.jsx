// Accessible V-I graph explorer with native HTML data table and bounded Web Audio sonification.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ATTACK_SECONDS,
  MAX_GAIN,
  MAX_SONIFY_HZ,
  MIN_SONIFY_HZ,
  RELEASE_SECONDS,
  STEP_DURATION_MS,
  WORKED_5_OHM_EXAMPLE,
  describeGraphSummary,
  detectTrendDirection,
  formatPointReadout,
  mapYToFrequencyHz,
  sanitizeGraphPoints,
} from "./graphLogic.js";

const SVG_W = 360;
const SVG_H = 220;
const PAD = { left: 48, right: 20, top: 20, bottom: 40 };

function createSafeAudioPlayer() {
  let ctx = null;
  let activeOsc = null;
  let activeGain = null;

  function ensureContext() {
    if (typeof window === "undefined") {
      return null;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      return null;
    }
    if (!ctx) {
      ctx = new Ctor();
    }
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function stopTone() {
    if (activeOsc) {
      try {
        activeOsc.stop();
        activeOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillators.
      }
      activeOsc = null;
    }
    if (activeGain) {
      try {
        activeGain.disconnect();
      } catch {
        // Ignore disconnected gain nodes.
      }
      activeGain = null;
    }
  }

  function playTone(freqHz, durationMs = 280) {
    const audioCtx = ensureContext();
    if (!audioCtx) {
      return false;
    }
    stopTone();
    const clampedHz = Math.max(MIN_SONIFY_HZ, Math.min(MAX_SONIFY_HZ, freqHz));
    const now = audioCtx.currentTime;
    const durSec = Math.max(0.12, durationMs / 1000);

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(clampedHz, now);

    // Cap gain and apply short smooth fades to avoid harsh clicks or ear strain.
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(MAX_GAIN, now + ATTACK_SECONDS);
    gain.gain.setValueAtTime(MAX_GAIN, Math.max(now + ATTACK_SECONDS, now + durSec - RELEASE_SECONDS));
    gain.gain.linearRampToValueAtTime(0.0001, now + durSec);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.onended = () => {
      if (activeOsc === osc) {
        activeOsc = null;
        activeGain = null;
      }
    };
    activeOsc = osc;
    activeGain = gain;
    osc.start(now);
    osc.stop(now + durSec + 0.01);
    return true;
  }

  function closeAll() {
    stopTone();
    if (ctx && typeof ctx.close === "function") {
      ctx.close().catch(() => {});
      ctx = null;
    }
  }

  return { playTone, stopTone, closeAll };
}

function projectPoints(points) {
  const innerW = SVG_W - PAD.left - PAD.right;
  const innerH = SVG_H - PAD.top - PAD.bottom;
  if (points.length === 0) {
    return [];
  }
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;

  return points.map(([x, y]) => ({
    x,
    y,
    sx: spanX > 0 ? PAD.left + ((x - minX) / spanX) * innerW : PAD.left + innerW / 2,
    sy: spanY > 0 ? PAD.top + (1 - (y - minY) / spanY) * innerH : PAD.top + innerH / 2,
  }));
}

export default function Graph({
  packGraph = null,
  uiLang = "hi",
  onStopAudio,
  onAnnounce,
}) {
  const hasReviewedGraph = Boolean(packGraph);
  const [sourceChoice, setSourceChoice] = useState(hasReviewedGraph ? "reviewed" : "worked_example");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [silentMode, setSilentMode] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioUnavailable, setAudioUnavailable] = useState(false);
  const [lastReadout, setLastReadout] = useState("");

  const playerRef = useRef(null);
  const timerRef = useRef(null);

  const activeGraph =
    sourceChoice === "reviewed" && hasReviewedGraph ? packGraph : WORKED_5_OHM_EXAMPLE;
  const points = useMemo(
    () => (activeGraph.isQualitative ? [] : sanitizeGraphPoints(activeGraph.points)),
    [activeGraph]
  );
  const projected = useMemo(() => projectPoints(points), [points]);
  const trend = activeGraph.isQualitative ? "qualitative" : detectTrendDirection(points);
  const summaryText = describeGraphSummary(activeGraph, uiLang);
  const safeIndex = points.length > 0 ? Math.min(selectedIndex, points.length - 1) : 0;
  const currentFreq = points.length > 0 ? mapYToFrequencyHz(points[safeIndex][1], points) : null;
  const isWorkedExample = activeGraph === WORKED_5_OHM_EXAMPLE;

  useEffect(() => {
    setSourceChoice(hasReviewedGraph ? "reviewed" : "worked_example");
    setSelectedIndex(0);
    setLastReadout("");
  }, [hasReviewedGraph, packGraph]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      playerRef.current?.closeAll();
      playerRef.current = null;
    };
  }, []);

  function getPlayer() {
    if (!playerRef.current) {
      playerRef.current = createSafeAudioPlayer();
    }
    return playerRef.current;
  }

  function stopTrend() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    playerRef.current?.stopTone();
    setIsPlaying(false);
  }

  function announcePoint(index, playToneNow) {
    const readout = formatPointReadout(activeGraph, index, uiLang);
    setLastReadout(readout);
    onStopAudio?.();
    onAnnounce?.(readout);
    if (playToneNow && !silentMode && points[index]) {
      const freq = mapYToFrequencyHz(points[index][1], points);
      const ok = getPlayer().playTone(freq, 260);
      if (!ok) {
        setAudioUnavailable(true);
      }
    }
  }

  function handleSelectIndex(nextIndex) {
    if (points.length === 0) {
      return;
    }
    stopTrend();
    const clamped = Math.max(0, Math.min(points.length - 1, nextIndex));
    setSelectedIndex(clamped);
    announcePoint(clamped, true);
  }

  function handlePlayTrend() {
    if (points.length === 0 || activeGraph.isQualitative) {
      handleReplaySummary();
      return;
    }
    stopTrend();
    onStopAudio?.();
    setIsPlaying(true);
    let cursor = 0;

    function tick() {
      if (cursor >= points.length) {
        setIsPlaying(false);
        onAnnounce?.(summaryText);
        return;
      }
      setSelectedIndex(cursor);
      const readout = formatPointReadout(activeGraph, cursor, uiLang);
      setLastReadout(readout);
      if (!silentMode) {
        const freq = mapYToFrequencyHz(points[cursor][1], points);
        const ok = getPlayer().playTone(freq, 320);
        if (!ok) {
          setAudioUnavailable(true);
        }
      }
      cursor += 1;
      timerRef.current = setTimeout(tick, STEP_DURATION_MS);
    }

    tick();
  }

  function handleReplaySummary() {
    stopTrend();
    onStopAudio?.();
    setLastReadout(summaryText);
    onAnnounce?.(summaryText);
  }

  function handleSwitchSource(choice) {
    stopTrend();
    setSourceChoice(choice);
    setSelectedIndex(0);
    setLastReadout("");
  }

  return (
    <section className="card graph-card" aria-labelledby="vi-graph-heading">
      <div className="studio-top-row">
        <div className="module-header-stack">
          <p className="module-kicker">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
              <path d="M2.5 2.5V13.5H13.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4.5 11L8 7.5L10.2 9.2L13 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {uiLang === "hi" ? "ध्वनि ग्राफ़" : "Sound Graph"}
          </p>
          <h2 id="vi-graph-heading" className="section-heading">
            {uiLang === "hi" ? "विभवांतर–धारा (V–I) आरेख और ध्वनि रुझान" : "Voltage–current (V–I) graph & sonified trend"}
          </h2>
        </div>
        <span className="provenance-badge">
          {isWorkedExample
            ? uiLang === "hi"
              ? "मूल उदाहरण (पाठ्यपुस्तक नहीं)"
              : "Original worked example"
            : activeGraph.isQualitative
            ? uiLang === "hi"
              ? "गुणात्मक समीक्षित आरेख"
              : "Qualitative reviewed graph"
            : uiLang === "hi"
            ? "समीक्षित पाठ आरेख"
            : "Reviewed graph"}
        </span>
      </div>

      {hasReviewedGraph && (
        <div className="studio-inline-row" role="group" aria-label={uiLang === "hi" ? "आरेख स्रोत चुनें" : "Choose graph source"}>
          <button
            type="button"
            className={sourceChoice === "reviewed" ? "btn btn-secondary" : "btn btn-quiet"}
            aria-pressed={sourceChoice === "reviewed"}
            onClick={() => handleSwitchSource("reviewed")}
          >
            {uiLang === "hi" ? "समीक्षित पाठ आरेख" : "Reviewed pack graph"}
          </button>
          <button
            type="button"
            className={sourceChoice === "worked_example" ? "btn btn-secondary" : "btn btn-quiet"}
            aria-pressed={sourceChoice === "worked_example"}
            onClick={() => handleSwitchSource("worked_example")}
          >
            {uiLang === "hi" ? "मूल 5 Ω उदाहरण" : "Original 5 Ω example"}
          </button>
        </div>
      )}

      <p className="hint">{summaryText}</p>
      <p className="hint">
        {uiLang === "hi" ? "स्रोत: " : "Source: "}
        <span lang="en">{activeGraph.sourceNote || WORKED_5_OHM_EXAMPLE.sourceNote}</span>
        {activeGraph.isQualitative
          ? uiLang === "hi"
            ? " · गुणात्मक आरेख — कोई सटीक मान अनुमानित नहीं।"
            : " · Qualitative only — no guessed points."
          : ""}
      </p>

      <div className="studio-inline-row">
        <button
          type="button"
          role="switch"
          aria-checked={silentMode}
          className={silentMode ? "btn audio-switch audio-switch-on" : "btn audio-switch"}
          onClick={() => {
            const next = !silentMode;
            setSilentMode(next);
            if (next) {
              playerRef.current?.stopTone();
            }
          }}
        >
          {silentMode
            ? uiLang === "hi"
              ? "✓ मौन मोड (सिर्फ़ पाठ): चालू"
              : "✓ Silent mode (text only): On"
            : uiLang === "hi"
            ? "○ मौन मोड (सिर्फ़ पाठ): बंद"
            : "○ Silent mode (text only): Off"}
        </button>
        <p className="hint">
          {uiLang === "hi"
            ? `ऊर्ध्वाधर मान (y) से ध्वनि आवृत्ति: ${MIN_SONIFY_HZ}–${MAX_SONIFY_HZ} Hz (क्षैतिज दूरी से नहीं)।`
            : `Maps vertical y-value to ${MIN_SONIFY_HZ}–${MAX_SONIFY_HZ} Hz (not horizontal distance).`}
        </p>
      </div>

      {audioUnavailable && !silentMode && (
        <p className="audio-warning-line">
          {uiLang === "hi"
            ? "इस ब्राउज़र में Web Audio उपलब्ध नहीं है। सभी मान और रुझान नीचे तालिका में उपलब्ध हैं।"
            : "Web Audio is unavailable in this browser. Exact values remain available in the table below."}
        </p>
      )}

      {!activeGraph.isQualitative && points.length > 0 ? (
        <>
          <figure className="graph-figure">
            <svg
              className="graph-svg"
              viewBox={`0 0 ${SVG_W} ${SVG_H}`}
              aria-hidden="true"
              focusable="false"
            >
              <line x1={PAD.left} y1={PAD.top} x2={PAD.left} y2={SVG_H - PAD.bottom} className="graph-axis" />
              <line x1={PAD.left} y1={SVG_H - PAD.bottom} x2={SVG_W - PAD.right} y2={SVG_H - PAD.bottom} className="graph-axis" />
              {projected.length >= 2 && (
                <polyline
                  points={projected.map((p) => `${p.sx},${p.sy}`).join(" ")}
                  className="graph-line"
                />
              )}
              {projected.map((pt, idx) => {
                const isActive = idx === safeIndex;
                return (
                  <g key={`${pt.x}-${pt.y}-${idx}`}>
                    {isActive && (
                      <circle cx={pt.sx} cy={pt.sy} r="10" className="graph-point-ring" />
                    )}
                    <circle
                      cx={pt.sx}
                      cy={pt.sy}
                      r={isActive ? "6" : "4.5"}
                      className={isActive ? "graph-point graph-point-active" : "graph-point"}
                    />
                  </g>
                );
              })}
              <text x={(PAD.left + SVG_W - PAD.right) / 2} y={SVG_H - 10} textAnchor="middle" className="graph-axis-label">
                {activeGraph.xLabelHi} {activeGraph.xUnitEn ? `(${activeGraph.xUnitEn})` : ""}
              </text>
              <text
                x="14"
                y={(PAD.top + SVG_H - PAD.bottom) / 2}
                textAnchor="middle"
                transform={`rotate(-90 14 ${(PAD.top + SVG_H - PAD.bottom) / 2})`}
                className="graph-axis-label"
              >
                {activeGraph.yLabelHi} {activeGraph.yUnitEn ? `(${activeGraph.yUnitEn})` : ""}
              </text>
            </svg>
          </figure>

          <p className="audio-active-line">
            {lastReadout || formatPointReadout(activeGraph, safeIndex, uiLang)}
            {currentFreq !== null && !silentMode ? ` (${currentFreq} Hz)` : ""}
          </p>

          <div className="study-action-row">
            <button
              type="button"
              className="btn btn-nav"
              disabled={safeIndex <= 0}
              onClick={() => handleSelectIndex(safeIndex - 1)}
            >
              {uiLang === "hi" ? "पिछला बिंदु" : "Previous point"}
            </button>
            <button
              type="button"
              className="btn btn-nav"
              disabled={safeIndex >= points.length - 1}
              onClick={() => handleSelectIndex(safeIndex + 1)}
            >
              {uiLang === "hi" ? "अगला बिंदु" : "Next point"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isPlaying}
              onClick={handlePlayTrend}
            >
              {uiLang === "hi" ? "रुझान सुनें" : "Play trend"}
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={stopTrend}
            >
              {uiLang === "hi" ? "बंद करें" : "Stop"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleReplaySummary}
            >
              {uiLang === "hi" ? "सारांश दोहराएँ" : "Replay summary"}
            </button>
          </div>

          {points.length > 1 && (
            <div className="graph-slider-row">
              <label htmlFor="graph-point-slider" className="studio-label">
                {uiLang === "hi" ? "बिंदु चुनें (स्लाइडर)" : "Select point (slider)"}
              </label>
              <input
                id="graph-point-slider"
                type="range"
                min={0}
                max={points.length - 1}
                step={1}
                value={safeIndex}
                onChange={(event) => handleSelectIndex(Number(event.target.value))}
              />
            </div>
          )}

          <div className="graph-table-wrap">
            <table className="graph-table">
              <caption>
                {activeGraph.titleHi} ({uiLang === "hi" ? `रुझान: ${trend}` : `trend: ${trend}`})
              </caption>
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">
                    {activeGraph.xLabelHi} {activeGraph.xUnitEn ? `(${activeGraph.xUnitEn})` : ""}
                  </th>
                  <th scope="col">
                    {activeGraph.yLabelHi} {activeGraph.yUnitEn ? `(${activeGraph.yUnitEn})` : ""}
                  </th>
                  <th scope="col">{uiLang === "hi" ? "स्थिति" : "State"}</th>
                </tr>
              </thead>
              <tbody>
                {points.map(([x, y], idx) => {
                  const isActive = idx === safeIndex;
                  return (
                    <tr
                      key={`${x}-${y}-${idx}`}
                      className={isActive ? "graph-row-active" : undefined}
                      aria-current={isActive ? "true" : undefined}
                    >
                      <td>{idx + 1}</td>
                      <td>
                        {x} {activeGraph.xUnitEn || ""}
                      </td>
                      <td>
                        {y} {activeGraph.yUnitEn || ""}
                      </td>
                      <td>
                        {isActive
                          ? uiLang === "hi"
                            ? "◆ चुना गया"
                            : "◆ Selected"
                          : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="draft-detail-card">
          <p>
            {activeGraph.isQualitative
              ? uiLang === "hi"
                ? "यह गुणात्मक आरेख है — इसमें कोई सटीक संख्यात्मक बिंदु अनुमानित नहीं किए गए हैं।"
                : "This figure is qualitative — no exact numeric points are guessed."
              : uiLang === "hi"
              ? "संख्यात्मक बिंदु उपलब्ध नहीं हैं।"
              : "Numeric data points are missing."}
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleReplaySummary}
          >
            {uiLang === "hi" ? "सारांश दोहराएँ" : "Replay summary"}
          </button>
        </div>
      )}
    </section>
  );
}
