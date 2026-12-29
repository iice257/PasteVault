import {
  codeAlphabet,
  codeLength,
  createRateLimiter,
  json,
  kvCommand,
  memoryCodes
} from "../_shared.js";

const rateLimit = createRateLimiter(() => 20);
const codePattern = new RegExp(`^[${codeAlphabet}]{${codeLength}}$`);

function normalizeCode(raw) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function parseStoredEntry(raw) {
  if (!raw) return null;
  if (typeof raw === "string") {
    if (raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.clipboardId === "string") {
          return parsed.linkKey
            ? { clipboardId: parsed.clipboardId, linkKey: parsed.linkKey }
            : { clipboardId: parsed.clipboardId };
        }
      } catch {
        return null;
      }
    }
    return { clipboardId: raw };
  }
  return null;
}

async function consumeCode(code) {
  const result = await kvCommand(["GETDEL", `pastevault:code:${code}`]);
  if (result) return parseStoredEntry(result.result);
  if (process.env.VERCEL === "1") {
    throw Object.assign(new Error("Durable storage is not configured."), { statusCode: 503 });
  }
  const entry = memoryCodes.get(code);
  memoryCodes.delete(code);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return entry.linkKey
    ? { clipboardId: entry.clipboardId, linkKey: entry.linkKey }
    : { clipboardId: entry.clipboardId };
}

// GET /api/code/:code -> { clipboardId, linkKey? }. Codes are single use: resolving burns the code.
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return json(res, 405, { error: "Method not allowed." }, { Allow: "GET" });
  }
  const limit = rateLimit(req);
  if (limit.limited) {
    return json(res, 429, { error: "Too many requests." }, { "Retry-After": "60" });
  }
  const code = normalizeCode(req.query?.code);
  if (!codePattern.test(code)) {
    return json(res, 400, { error: "That code doesn't look right." });
  }
  try {
    const resolved = await consumeCode(code);
    return resolved
      ? json(res, 200, resolved)
      : json(res, 404, { error: "That code is invalid or has expired." });
  } catch {
    return json(res, 503, { error: "Storage temporarily unavailable." });
  }
}
