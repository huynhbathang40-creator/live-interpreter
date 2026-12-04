import { test } from "node:test";
import assert from "node:assert/strict";
import { handler } from "../netlify/functions/translate.mjs";
import { normalizeMime, cleanResult, buildPrompt } from "../public/lib/gemini.mjs";

const AUDIO = "A".repeat(400);
const geminiOk = (segments) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ segments }) }] } }] }), { status: 200 });

const post = (body, headers = {}) =>
  new Request("http://x/api/translate", { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

test("translates and fills every chosen language", async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body), key: opts.headers["x-goog-api-key"] });
    return geminiOk([{ speaker: "Speaker 1", language: "Russian", text: "Привет", translations: [{ lang: "Vietnamese", text: "Xin chào" }] }]);
  };
  const res = await handler(post({ audio: AUDIO, mimeType: "audio/mp4", targets: ["Vietnamese", "English"] }), { GEMINI_API_KEY: "k" }, fakeFetch);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.segments[0].language, "Russian");
  assert.deepEqual(data.segments[0].translations, [{ lang: "Vietnamese", text: "Xin chào" }, { lang: "English", text: "" }]);
  assert.equal(calls[0].key, "k");
  assert.equal(calls[0].body.contents[0].parts[1].inline_data.mime_type, "audio/m4a");
  assert.match(calls[0].body.contents[0].parts[0].text, /Vietnamese, English/);
});

test("falls back to the next model on 404 and 429", async () => {
  const seen = [];
  const fakeFetch = async (url) => {
    seen.push(url);
    if (seen.length === 1) return new Response("not found", { status: 404 });
    if (seen.length === 2) return new Response("quota", { status: 429 });
    return geminiOk([]);
  };
  const res = await handler(post({ audio: AUDIO, targets: ["Vietnamese"] }), { GEMINI_API_KEY: "k", GEMINI_MODEL: "my-model" }, fakeFetch);
  assert.equal(res.status, 200);
  assert.equal(seen.length, 3);
  assert.match(seen[0], /my-model:generateContent/);
});

test("all models out of quota gives 503", async () => {
  const res = await handler(post({ audio: AUDIO, targets: ["Vietnamese"] }), { GEMINI_API_KEY: "k" }, async () => new Response("quota", { status: 429 }));
  assert.equal(res.status, 503);
});

test("passcode is enforced when set", async () => {
  const env = { GEMINI_API_KEY: "k", APP_PASSCODE: "1234" };
  const bad = await handler(post({ audio: AUDIO, targets: ["Vietnamese"] }, { "x-app-passcode": "0000" }), env, async () => geminiOk([]));
  assert.equal(bad.status, 401);
  const good = await handler(post({ audio: AUDIO, targets: ["Vietnamese"] }, { "x-app-passcode": "1234" }), env, async () => geminiOk([]));
  assert.equal(good.status, 200);
});

test("rejects bad input and missing key", async () => {
  assert.equal((await handler(post({ audio: AUDIO, targets: [] }), { GEMINI_API_KEY: "k" })).status, 400);
  assert.equal((await handler(post({ audio: "x", targets: ["Vietnamese"] }), { GEMINI_API_KEY: "k" })).status, 400);
  assert.equal((await handler(post({ audio: AUDIO, targets: ["Vietnamese"] }), {})).status, 500);
  assert.equal((await handler(new Request("http://x/api/translate"), { GEMINI_API_KEY: "k" })).status, 405);
});

test("helpers", () => {
  assert.equal(normalizeMime("audio/webm;codecs=opus"), "audio/webm");
  assert.equal(normalizeMime("audio/x-m4a"), "audio/m4a");
  assert.deepEqual(cleanResult({ segments: [{ text: "  " }] }, ["Vietnamese"]), []);
  assert.match(buildPrompt(["Vietnamese"], []), /start of the conversation/);
});

import { translateAudio, thinkingFor } from "../public/lib/gemini.mjs";

test("thinking is kept low per model", () => {
  assert.deepEqual(thinkingFor("gemini-3.5-flash-lite"), { thinkingLevel: "minimal" });
  assert.deepEqual(thinkingFor("gemini-3.8-flash"), { thinkingLevel: "low" });
  assert.deepEqual(thinkingFor("gemini-2.5-flash"), { thinkingBudget: 0 });
});

test("retries once after a network drop (Safari 'Load failed')", async () => {
  let n = 0;
  const fakeFetch = async () => {
    n++;
    if (n === 1) throw new TypeError("Load failed");
    return geminiOk([{ speaker: "Speaker 1", language: "French", text: "Bonjour", translations: [] }]);
  };
  const r = await translateAudio({ audio: AUDIO, mimeType: "audio/mp4", targets: ["Vietnamese"], context: [], apiKey: "k", models: ["gemini-3.8-flash"], fetchImpl: fakeFetch });
  assert.equal(r.ok, true);
  assert.equal(n, 2);
});

test("two network drops report a network error", async () => {
  const r = await translateAudio({ audio: AUDIO, targets: ["Vietnamese"], context: [], apiKey: "k", models: ["m"], fetchImpl: async () => { throw new TypeError("Load failed"); } });
  assert.equal(r.ok, false);
  assert.equal(r.network, true);
});

test("asks again without thinking when the model rejects it", async () => {
  const bodies = [];
  const fakeFetch = async (url, opts) => {
    const b = JSON.parse(opts.body);
    bodies.push(b.generationConfig.thinkingConfig);
    if (b.generationConfig.thinkingConfig) return new Response("thinking_level is not supported", { status: 400 });
    return geminiOk([]);
  };
  const r = await translateAudio({ audio: AUDIO, targets: ["Vietnamese"], context: [], apiKey: "k", models: ["gemini-3.8-flash"], fetchImpl: fakeFetch });
  assert.equal(r.ok, true);
  assert.deepEqual(bodies, [{ thinkingLevel: "low" }, undefined]);
});
