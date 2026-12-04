// Live Interpreter: records short audio chunks, translates each with Gemini, shows the result.
// With a Gemini key saved in Settings, the browser calls Gemini directly (works on GitHub Pages).
// Without a key, it falls back to the optional server function at /api/translate.
import { MODEL_ORDER, translateAudio, validateInput } from "./lib/gemini.mjs";

(() => {
  "use strict";

  const LANGS = [
    { name: "Vietnamese", label: "Tiếng Việt", code: "VI" },
    { name: "English", label: "English", code: "EN" },
    { name: "Japanese", label: "日本語", code: "JA" },
    { name: "Spanish", label: "Español", code: "ES" },
    { name: "French", label: "Français", code: "FR" },
    { name: "Russian", label: "Русский", code: "RU" },
    { name: "Bengali", label: "বাংলা", code: "BN" },
    { name: "Chinese", label: "中文", code: "ZH" },
    { name: "Korean", label: "한국어", code: "KO" },
  ];
  const SPEAKER_COLORS = ["#0a84ff", "#ff9f0a", "#30d158", "#bf5af2", "#ff375f", "#64d2ff"];
  const SILENCE_LEVEL = 0.012; // chunks quieter than this are skipped to save free quota
  const MAX_FILE_BYTES = 4 * 1024 * 1024;
  const MAX_PARALLEL = 3; // chunks translated at the same time; results still show in order

  // ---------- small storage helpers (storage can be blocked, so never crash) ----------
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
    },
  };

  const state = {
    targets: store.get("targets", ["Vietnamese"]),
    chunkSec: store.get("chunkSec", 6),
    mode: store.get("mode", "fast"),
    goodModel: "",
    passcode: store.get("passcode", ""),
    apiKey: store.get("geminiKey", ""),
    names: store.get("speakerNames", {}),
    entries: store.get("entries", []), // {speaker, language, text, translations, at}
    recording: false,
  };

  const $ = (id) => document.getElementById(id);
  const feed = $("feed"), empty = $("empty"), statusEl = $("status");
  const recordBtn = $("recordBtn"), ring = $("ring"), timerEl = $("timer");

  // ---------- rendering ----------
  const langByName = (n) => LANGS.find((l) => l.name.toLowerCase() === String(n).toLowerCase());
  const speakerNum = (s) => parseInt(String(s).replace(/\D+/g, ""), 10) || 1;
  const speakerColor = (s) => SPEAKER_COLORS[(speakerNum(s) - 1) % SPEAKER_COLORS.length];
  const speakerLabel = (s) => state.names[s] || `Người ${speakerNum(s)}`;
  const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function renderEntry(entry) {
    const card = el("article", "card");
    card.style.setProperty("--sp", speakerColor(entry.speaker));
    const head = el("div", "card-head");
    const who = el("button", "speaker", speakerLabel(entry.speaker));
    who.type = "button";
    who.dataset.speaker = entry.speaker;
    who.title = "Chạm để đổi tên";
    const when = fmtTime(entry.at) + (entry.secs ? ` · ${entry.secs}s` : "");
    head.append(who, el("span", "badge", entry.language), el("span", "time", when));
    card.append(head, el("p", "original", entry.text));
    for (const t of entry.translations) {
      if (!t.text) continue;
      const row = el("div", "tr");
      row.append(el("span", "code", langByName(t.lang)?.code || t.lang.slice(0, 2).toUpperCase()), el("span", "", t.text));
      card.append(row);
    }
    return card;
  }

  function renderAll() {
    feed.querySelectorAll(".card").forEach((c) => c.remove());
    empty.hidden = state.entries.length > 0;
    for (const e of state.entries) feed.append(renderEntry(e));
    scrollDown();
  }

  function scrollDown() {
    requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  }

  function addPending() {
    empty.hidden = true;
    const card = el("article", "card pending");
    card.append(el("span", "spin"), document.createTextNode("Đang nghe và dịch…"));
    feed.append(card);
    scrollDown();
    return card;
  }

  function showError(card, message) {
    card.className = "card error-card";
    card.textContent = message;
    setTimeout(() => card.remove(), 8000);
  }

  function setStatus(text) { statusEl.textContent = text; }

  function updateSummary() {
    const labels = state.targets.map((n) => langByName(n)?.label || n);
    $("langSummary").textContent = `Dịch sang: ${labels.join(", ")}`;
  }

  // ---------- talking to the server ----------
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  function contextLines() {
    return state.entries.slice(-8).map((e) => `${e.speaker} (${e.language}): ${e.text}`);
  }

  async function translateBlob(blob, mimeType) {
    const audio = await blobToBase64(blob);
    const payload = { audio, mimeType, targets: state.targets, context: contextLines() };

    if (state.apiKey) {
      const problem = validateInput(payload);
      if (problem) throw new Error(problem);
      const order = MODEL_ORDER[state.mode] || MODEL_ORDER.fast;
      const models = state.goodModel ? [state.goodModel, ...order.filter((m) => m !== state.goodModel)] : order;
      const result = await translateAudio({ ...payload, apiKey: state.apiKey, models });
      if (result.ok) {
        state.goodModel = result.model; // start with the model that worked next time
        return result.segments;
      }
      if (result.network) throw new Error("Mạng yếu hoặc bị ngắt, đoạn này chưa dịch được. Giữ màn hình sáng và thử lại.");
      if (result.status === 503) throw new Error("Hết lượt miễn phí của Gemini hoặc máy chủ bận. Thử lại sau ít phút.");
      if (/API key|API_KEY|PERMISSION|403|401/i.test(result.error)) throw new Error("Gemini API key không đúng. Vào Cài đặt để kiểm tra lại.");
      throw new Error(result.error);
    }

    let res;
    try {
      res = await fetch("api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-app-passcode": state.passcode || "" },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error("Chưa có Gemini API key. Vào Cài đặt để dán key vào.");
    }
    if (res.status === 404 || res.status === 405) throw new Error("Chưa có Gemini API key. Vào Cài đặt để dán key vào.");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) throw new Error("Sai mật mã app. Vào Cài đặt để nhập lại.");
      if (res.status === 503) throw new Error("Hết lượt miễn phí của Gemini hoặc máy chủ bận. Thử lại sau ít phút.");
      throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    }
    return data.segments || [];
  }

  // Several chunks are translated at once (up to MAX_PARALLEL), but shown strictly in order.
  let showChain = Promise.resolve();
  let inFlight = 0;
  let running = 0;
  const waiting = [];

  function runLimited(task) {
    return new Promise((resolve, reject) => {
      const go = () => {
        running++;
        task().then(resolve, reject).finally(() => {
          running--;
          if (waiting.length) waiting.shift()();
        });
      };
      if (running < MAX_PARALLEL) go();
      else waiting.push(go);
    });
  }

  function enqueue(blob, mimeType) {
    const card = addPending();
    inFlight++;
    const started = Date.now();
    const work = runLimited(() => translateBlob(blob, mimeType));
    showChain = showChain.then(async () => {
      try {
        const segments = await work;
        card.remove();
        const at = Date.now();
        const secs = Math.round((at - started) / 100) / 10;
        for (const s of segments) {
          const entry = { ...s, at, secs };
          state.entries.push(entry);
          feed.append(renderEntry(entry));
        }
        state.entries = state.entries.slice(-300);
        store.set("entries", state.entries);
        empty.hidden = state.entries.length > 0;
        scrollDown();
      } catch (err) {
        const msg = /load failed|failed to fetch|network/i.test(err?.message || "")
          ? "Mạng yếu hoặc bị ngắt, đoạn này chưa dịch được."
          : err.message || "Không dịch được đoạn này.";
        showError(card, msg);
      } finally {
        inFlight--;
        if (!state.recording && inFlight === 0) setStatus("Sẵn sàng");
      }
    });
  }

  // ---------- recording ----------
  let stream = null, audioCtx = null, analyser = null, recorder = null;
  let chunkTimeout = null, meterTimer = null, clockTimer = null, startedAt = 0, wakeLock = null;

  function pickMime() {
    const options = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
    return options.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  }

  function level() {
    if (!analyser) return 0;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }

  function recordChunk() {
    if (!state.recording) return;
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const parts = [];
    let peak = 0;
    const sampler = setInterval(() => { peak = Math.max(peak, level()); }, 100);

    rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = () => {
      clearInterval(sampler);
      const type = rec.mimeType || mime || "audio/webm";
      if (state.recording) recordChunk(); // start the next chunk right away
      else releaseMic();
      if (peak >= SILENCE_LEVEL && parts.length) enqueue(new Blob(parts, { type }), type);
    };
    recorder = rec;
    rec.start();
    chunkTimeout = setTimeout(() => { if (rec.state !== "inactive") rec.stop(); }, state.chunkSec * 1000);
  }

  async function startRecording() {
    if (!state.targets.length) {
      setStatus("Hãy chọn ít nhất 1 ngôn ngữ trong Cài đặt.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setStatus("Trình duyệt này không hỗ trợ ghi âm. Hãy dùng Safari hoặc Chrome mới.");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      setStatus("Chưa có quyền dùng micro. Hãy cho phép micro rồi thử lại.");
      return;
    }
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.resume();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
    } catch { analyser = null; }

    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch { wakeLock = null; }

    state.recording = true;
    recordBtn.setAttribute("aria-pressed", "true");
    recordBtn.setAttribute("aria-label", "Dừng nghe");
    setStatus("Đang nghe… nói gần micro");
    startedAt = Date.now();
    clockTimer = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      timerEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 500);
    meterTimer = setInterval(() => {
      ring.style.setProperty("--lvl", String(1 + Math.min(level() * 6, 0.35)));
    }, 80);
    recordChunk();
  }

  function stopRecording() {
    state.recording = false;
    clearTimeout(chunkTimeout);
    clearInterval(clockTimer);
    clearInterval(meterTimer);
    ring.style.setProperty("--lvl", "1");
    recordBtn.setAttribute("aria-pressed", "false");
    recordBtn.setAttribute("aria-label", "Bắt đầu nghe");
    setStatus(inFlight ? "Đang dịch nốt đoạn cuối…" : "Sẵn sàng");
    if (recorder && recorder.state !== "inactive") recorder.stop(); // onstop sends the last chunk
    else releaseMic();
  }

  function releaseMic() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    audioCtx?.close().catch(() => {});
    audioCtx = null;
    analyser = null;
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
    if (inFlight === 0) setStatus("Sẵn sàng");
  }

  // ---------- settings ----------
  function renderSettings() {
    const chips = $("langChips");
    chips.textContent = "";
    for (const l of LANGS) {
      const b = el("button", "chip", l.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(state.targets.includes(l.name)));
      b.addEventListener("click", () => {
        const on = state.targets.includes(l.name);
        if (on && state.targets.length === 1) return; // keep at least one
        if (!on && state.targets.length >= 5) return;
        state.targets = on ? state.targets.filter((n) => n !== l.name) : [...state.targets, l.name];
        store.set("targets", state.targets);
        renderSettings();
        updateSummary();
      });
      chips.append(b);
    }
    document.querySelectorAll("#chunkSeg button").forEach((b) => {
      b.classList.toggle("on", Number(b.dataset.sec) === state.chunkSec);
    });
    document.querySelectorAll("#modeSeg button").forEach((b) => {
      b.classList.toggle("on", b.dataset.mode === state.mode);
    });
    $("passcode").value = state.passcode;
    $("geminiKey").value = state.apiKey;
  }

  // ---------- events ----------
  recordBtn.addEventListener("click", () => (state.recording ? stopRecording() : startRecording()));

  $("settingsBtn").addEventListener("click", () => { renderSettings(); $("settings").showModal(); });
  document.querySelectorAll("#chunkSeg button").forEach((b) =>
    b.addEventListener("click", () => {
      state.chunkSec = Number(b.dataset.sec);
      store.set("chunkSec", state.chunkSec);
      renderSettings();
    })
  );
  document.querySelectorAll("#modeSeg button").forEach((b) =>
    b.addEventListener("click", () => {
      state.mode = b.dataset.mode;
      state.goodModel = "";
      store.set("mode", state.mode);
      renderSettings();
    })
  );
  $("passcode").addEventListener("input", (e) => {
    state.passcode = e.target.value;
    store.set("passcode", state.passcode);
  });

  $("geminiKey").addEventListener("input", (e) => {
    state.apiKey = e.target.value.trim();
    store.set("geminiKey", state.apiKey);
  });

  feed.addEventListener("click", (e) => {
    const btn = e.target.closest(".speaker");
    if (!btn) return;
    const key = btn.dataset.speaker;
    const name = window.prompt("Tên người này là gì?", speakerLabel(key));
    if (name === null) return;
    if (name.trim()) state.names[key] = name.trim().slice(0, 30);
    else delete state.names[key];
    store.set("speakerNames", state.names);
    renderAll();
  });

  $("clearBtn").addEventListener("click", () => {
    if (!state.entries.length) return;
    if (!window.confirm("Xóa toàn bộ hội thoại?")) return;
    state.entries = [];
    state.names = {};
    store.set("entries", []);
    store.set("speakerNames", {});
    renderAll();
  });

  $("copyBtn").addEventListener("click", async () => {
    const text = state.entries
      .map((e) => [`${speakerLabel(e.speaker)} (${e.language}): ${e.text}`, ...e.translations.filter((t) => t.text).map((t) => `  → ${t.text}`)].join("\n"))
      .join("\n\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Đã sao chép hội thoại");
    } catch {
      setStatus("Không sao chép được trên trình duyệt này");
    }
  });

  $("fileInput").addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setStatus("File quá lớn (tối đa khoảng 4 MB, tức vài phút ghi âm).");
      return;
    }
    setStatus(`Đang dịch file ${file.name}…`);
    enqueue(file, file.type || "audio/m4a");
  });

  // ---------- start ----------
  updateSummary();
  renderAll();
  if (!state.apiKey && location.hostname.endsWith("github.io")) {
    setStatus("Vào Cài đặt (bánh răng) để dán Gemini API key");
  }
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
