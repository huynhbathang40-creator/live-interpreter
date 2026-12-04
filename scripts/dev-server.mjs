// Local test server: serves public/ and routes /api/translate to the Netlify function.
// Real Gemini:  GEMINI_API_KEY=xxx node scripts/dev-server.mjs
// Fake Gemini:  MOCK_GEMINI=1 node scripts/dev-server.mjs   (no key, no quota used)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { handler } from "../netlify/functions/translate.mjs";

const PORT = Number(process.env.PORT || 8888);
const ROOT = new URL("../public/", import.meta.url).pathname;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
};

const mockFetch = async () =>
  new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ segments: [
      { speaker: "Speaker 1", language: "Bengali", text: "কালকে আবার 5টার সময় যেতে হবে।",
        translations: [{ lang: "Vietnamese", text: "Mai 5 giờ lại phải đi nữa." }, { lang: "English", text: "I have to go again at 5 tomorrow." }] },
      { speaker: "Speaker 2", language: "Spanish", text: "¿Por qué no pediste una silla?",
        translations: [{ lang: "Vietnamese", text: "Sao bạn không xin một cái ghế?" }, { lang: "English", text: "Why didn't you ask for a chair?" }] },
    ] }) }] } }],
  }), { status: 200 });

const env = process.env.MOCK_GEMINI === "1" ? { ...process.env, GEMINI_API_KEY: "mock" } : process.env;
const fetchImpl = process.env.MOCK_GEMINI === "1" ? mockFetch : fetch;

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/api/translate") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
    const out = await handler(request, env, fetchImpl);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(await out.text());
    return;
  }
  const path = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
  const file = join(ROOT, path);
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, () => console.log(`Open http://localhost:${PORT}${process.env.MOCK_GEMINI === "1" ? " (mock Gemini)" : ""}`));
