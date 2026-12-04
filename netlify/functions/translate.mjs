// POST /api/translate  { audio: base64, mimeType, targets: ["Vietnamese", ...], context: [...] }
// The Gemini key stays here on the server; the browser never sees it.
import { DEFAULT_MODELS, translateAudio, validateInput } from "../../public/lib/gemini.mjs";

const json = (status, data) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export async function handler(req, env = process.env, fetchImpl = fetch) {
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  // Optional passcode so strangers who find the URL cannot use up your free quota.
  const passcode = env.APP_PASSCODE;
  if (passcode && req.headers.get("x-app-passcode") !== passcode) {
    return json(401, { error: "Wrong passcode." });
  }

  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) return json(500, { error: "Server is missing GEMINI_API_KEY." });

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Body must be JSON." });
  }
  const problem = validateInput(body);
  if (problem) return json(400, { error: problem });

  const models = [...new Set([env.GEMINI_MODEL, ...DEFAULT_MODELS].filter(Boolean))];
  try {
    const result = await translateAudio({
      audio: body.audio,
      mimeType: body.mimeType,
      targets: body.targets.map((t) => t.trim()),
      context: body.context || [],
      apiKey,
      models,
      fetchImpl,
    });
    if (!result.ok) return json(result.status, { error: result.error });
    return json(200, { model: result.model, segments: result.segments });
  } catch (err) {
    return json(502, { error: `Could not reach Gemini: ${err.message}` });
  }
}

export default (req) => handler(req);

export const config = { path: "/api/translate" };
