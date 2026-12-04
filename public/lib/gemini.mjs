// Shared logic for calling Gemini: build the prompt, call the API, clean the result.
// Kept separate from the Netlify handler so it can be tested with a fake fetch.

// "fast" tries the lighter model first; "accurate" tries the stronger one first.
export const MODEL_ORDER = {
  fast: ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash"],
  accurate: ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"],
};
export const DEFAULT_MODELS = MODEL_ORDER.fast;

const REQUEST_TIMEOUT_MS = 30_000;

// Keep "thinking" as low as each model allows: it adds seconds before the answer.
export function thinkingFor(model) {
  if (/flash-lite/.test(model) && /^gemini-3/.test(model)) return { thinkingLevel: "minimal" };
  if (/^gemini-3/.test(model)) return { thinkingLevel: "low" };
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  return null;
}

function isNetworkError(err) {
  return err?.name === "AbortError" || err?.name === "TypeError" || /load failed|failed to fetch|network/i.test(String(err?.message));
}

async function fetchWithTimeout(fetchImpl, url, opts) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
  try {
    return await fetchImpl(url, ctrl ? { ...opts, signal: ctrl.signal } : opts);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const MAX_AUDIO_B64 = 6_000_000; // ~4.4 MB of audio, under Netlify's request body limit
const MAX_TARGETS = 5;
const MAX_CONTEXT = 12;

// Gemini lists audio/m4a, audio/webm, audio/ogg etc. Browsers report slightly different names.
export function normalizeMime(mime) {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (m === "audio/mp4" || m === "audio/x-m4a" || m === "video/mp4") return "audio/m4a";
  if (m === "video/webm") return "audio/webm";
  if (m === "audio/x-wav" || m === "audio/wave") return "audio/wav";
  if (m.startsWith("audio/")) return m;
  return "audio/webm";
}

export function validateInput(body) {
  if (!body || typeof body !== "object") return "Body must be JSON.";
  const { audio, targets, context } = body;
  if (typeof audio !== "string" || audio.length < 100) return "Missing audio.";
  if (audio.length > MAX_AUDIO_B64) return "Audio is too large (max about 4 MB).";
  if (!/^[A-Za-z0-9+/=]+$/.test(audio.slice(0, 2000))) return "Audio must be base64.";
  if (!Array.isArray(targets) || targets.length === 0) return "Pick at least one output language.";
  if (targets.length > MAX_TARGETS) return `Pick at most ${MAX_TARGETS} output languages.`;
  if (targets.some((t) => typeof t !== "string" || !t.trim() || t.length > 40))
    return "Invalid output language.";
  if (context !== undefined && !Array.isArray(context)) return "Invalid context.";
  return null;
}

export function buildPrompt(targets, context = []) {
  const ctx = context
    .slice(-MAX_CONTEXT)
    .map((line) => String(line).slice(0, 300))
    .join("\n");
  return [
    "You are a live interpreter. The audio is one short chunk cut from an ongoing real conversation.",
    "1. Transcribe every spoken sentence in its ORIGINAL language and script. Do not translate in this field.",
    "2. Detect the language of each segment (it may be Bengali, Spanish, Russian, French, Vietnamese, English or any other language; speakers may switch languages).",
    "3. Split by speaker. Label speakers 'Speaker 1', 'Speaker 2', ... Keep labels consistent with the earlier conversation below when the voice or the flow clearly continues.",
    `4. Translate each segment into each of these languages: ${targets.join(", ")}. Natural, everyday wording.`,
    "Words at the start or end may be cut off; transcribe only what is audible. Never invent speech.",
    "If there is no clear speech (silence, noise, music only), return an empty segments list.",
    ctx ? `Earlier conversation (most recent last):\n${ctx}` : "This is the start of the conversation.",
  ].join("\n");
}

export const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    segments: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          speaker: { type: "STRING" },
          language: { type: "STRING", description: "Language name in English, e.g. Bengali" },
          text: { type: "STRING", description: "Original words in the original script" },
          translations: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: {
                lang: { type: "STRING" },
                text: { type: "STRING" },
              },
              required: ["lang", "text"],
            },
          },
        },
        required: ["speaker", "language", "text", "translations"],
      },
    },
  },
  required: ["segments"],
};

export function cleanResult(raw, targets) {
  const segments = Array.isArray(raw?.segments) ? raw.segments : [];
  return segments
    .filter((s) => s && typeof s.text === "string" && s.text.trim())
    .slice(0, 30)
    .map((s) => ({
      speaker: String(s.speaker || "Speaker 1").slice(0, 40),
      language: String(s.language || "Unknown").slice(0, 40),
      text: s.text.trim().slice(0, 2000),
      translations: targets.map((lang) => {
        const hit = (Array.isArray(s.translations) ? s.translations : []).find(
          (t) => String(t?.lang || "").toLowerCase() === lang.toLowerCase()
        );
        return { lang, text: String(hit?.text || "").trim().slice(0, 2000) };
      }),
    }));
}

// Calls Gemini, trying the next model when one is missing, busy or out of free quota.
// Network drops ("Load failed" on iPhone) are retried once before giving up.
export async function translateAudio({ audio, mimeType, targets, context, apiKey, models, fetchImpl = fetch }) {
  const makeBody = (thinking) => ({
    contents: [
      {
        role: "user",
        parts: [
          { text: buildPrompt(targets, context) },
          { inline_data: { mime_type: normalizeMime(mimeType), data: audio } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      response_mime_type: "application/json",
      response_schema: RESPONSE_SCHEMA,
      ...(thinking ? { thinkingConfig: thinking } : {}),
    },
  });

  const call = async (model, thinking) => {
    const url = `${API_BASE}/${encodeURIComponent(model)}:generateContent`;
    const opts = {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(makeBody(thinking)),
    };
    try {
      return await fetchWithTimeout(fetchImpl, url, opts);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      await new Promise((r) => setTimeout(r, 800));
      return fetchWithTimeout(fetchImpl, url, opts); // one retry
    }
  };

  let lastError = "No model available.";
  for (const model of models) {
    let thinking = thinkingFor(model);
    let res;
    try {
      res = await call(model, thinking);
      if (res.status === 400 && thinking) {
        // This model does not accept that thinking setting: ask again without it.
        const detail = await res.clone().text().catch(() => "");
        if (/thinking/i.test(detail)) {
          thinking = null;
          res = await call(model, null);
        }
      }
    } catch (err) {
      if (isNetworkError(err)) return { ok: false, status: 0, network: true, error: "Mất kết nối tới Gemini." };
      throw err;
    }

    if (res.ok) {
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p?.thought)
        .map((p) => p?.text || "")
        .join("");
      let parsed;
      try {
        parsed = JSON.parse(text || "{}");
      } catch {
        return { ok: false, status: 502, error: "Gemini returned unreadable output." };
      }
      return { ok: true, model, segments: cleanResult(parsed, targets) };
    }

    const detail = await res.text().catch(() => "");
    lastError = `Gemini ${res.status} on ${model}: ${detail.slice(0, 200)}`;
    // 404 = model name not available, 429 = free quota used up, 5xx = busy: try the next model.
    if (res.status === 404 || res.status === 429 || res.status >= 500) continue;
    return { ok: false, status: res.status === 400 ? 400 : 502, error: lastError };
  }
  return { ok: false, status: 503, error: lastError };
}
