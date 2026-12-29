import {
  createLinkKey,
  expireOptions,
  expiryTime,
  expireMs,
  isDetached,
  isValidLinkKey,
  readLinkKey,
  readShareState,
  rememberLinkKey,
  rememberLock
} from "./sharing.js";

import { normalizeAttachments } from "../files/attachments.js";
export const appVersion = 2;
export const maxImportBytes = 10 * 1024 * 1024;
export const maxImportFiles = 20;
export const maxImportTotalBytes = 20 * 1024 * 1024;
export const storageBudgetBytes = 10 * 1024 * 1024;
export const pbkdf2Iterations = 210000;
export const formatOptions = ["Plain text", "JSON", "JavaScript", "cURL", "SQL", "HTML", "Markdown", "BASH", "CSV"];
export const sortOptions = ["Newest", "Oldest", "Largest", "Smallest", "Recently updated"];
export const filterOptions = ["All types", ...formatOptions, "TXT", "JS"];
export const clipboardIdPattern = /^[a-zA-Z0-9_-]{3,80}$/;
export const clipIdPattern = /^[a-zA-Z0-9_-]{3,96}$/;

function createClipId() {
  return `clip_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
}

function normalizeDate(value, fallback = nowIso()) {
  if (typeof value !== "string") return fallback;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : fallback;
}

export function normalizeFormat(format) {
  const value = typeof format === "string" ? format.trim() : "";
  if (value === "TXT") return "Plain text";
  if (value === "JS") return "JavaScript";
  return formatOptions.includes(value) ? value : "Plain text";
}

// 128-bit random unguessable vault id (22 base64url chars prefixed with pv_).
export function createVaultId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return `pv_${btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
}

export { createLinkKey, readLinkKey, rememberLinkKey };

export function getClipboardId() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  const match = path.match(/^\/clip\/([^/]+)$/);

  if (!match) {
    return "";
  }

  try {
    const decoded = decodeURIComponent(match[1]).trim();
    if (!clipboardIdPattern.test(decoded)) {
      return "";
    }
    return decoded;
  } catch {
    return "";
  }
}

export function storageKey(clipboardId) {
  return `pastevault:clipboard:${clipboardId}`;
}

export function defaultVaultSettings() {
  return {
    autosaveEnabled: true,
    expireAfter: "never"
  };
}

export function normalizeVaultSettings(settings) {
  return {
    autosaveEnabled: typeof settings?.autosaveEnabled === "boolean"
      ? settings.autosaveEnabled
      : defaultVaultSettings().autosaveEnabled,
    expireAfter: expireOptions.some((option) => option.value === settings?.expireAfter)
      ? settings.expireAfter
      : defaultVaultSettings().expireAfter
  };
}

export function recordContentVersion(record) {
  const version = Number(record?.contentVersion ?? record?.payload?.version ?? 1);
  return Number.isFinite(version) && version > 0 ? Math.floor(version) : 1;
}

export function nextContentVersion(record, baseVersion = 0) {
  return Math.max(recordContentVersion(record), Number(baseVersion) || 0) + 1;
}

export function nowIso() {
  return new Date().toISOString();
}

export function createClip({ id, title, content, format, pinned = false, starred = false, tags = [] }) {
  const timestamp = nowIso();
  const safeContent = typeof content === "string" ? content : "";
  const safeFormat = normalizeFormat(format);
  const safeTitle = typeof title === "string" ? title : "";
  const safeId = typeof id === "string" && clipIdPattern.test(id) ? id : createClipId();
  return {
    id: safeId,
    title: safeTitle.trim() || inferTitle(safeContent, safeFormat),
    content: safeContent,
    format: safeFormat,
    pinned,
    starred,
    tags: Array.isArray(tags) ? tags.filter((tag) => typeof tag === "string").slice(0, 8) : [],
    attachments: [],
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

export function createPlainRecord(clipboardId) {
  const timestamp = nowIso();
  return {
    version: appVersion,
    id: clipboardId,
    contentVersion: 1,
    updatedAt: timestamp,
    lastSavedAt: timestamp,
    settings: defaultVaultSettings(),
    protection: null,
    payload: { clips: [], selectedId: null }
  };
}

export function normalizeRecord(parsed, clipboardId) {
  if (!parsed || typeof parsed !== "object") {
    return createPlainRecord(clipboardId);
  }

  if (parsed.protection && parsed.encryptedPayload) {
    const updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : nowIso();
    return {
      version: appVersion,
      id: clipboardId,
      contentVersion: recordContentVersion(parsed),
      updatedAt,
      lastSavedAt: typeof parsed.lastSavedAt === "string" ? parsed.lastSavedAt : updatedAt,
      settings: normalizeVaultSettings(parsed.settings),
      protection: parsed.protection,
      encryptedPayload: parsed.encryptedPayload
    };
  }

  if (Array.isArray(parsed.payload?.clips)) {
    const updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : payloadUpdatedAt(parsed.payload);
    const payload = normalizeClipboardPayload(parsed.payload);
    return {
      version: appVersion,
      id: clipboardId,
      contentVersion: recordContentVersion(parsed),
      updatedAt,
      lastSavedAt: typeof parsed.lastSavedAt === "string" ? parsed.lastSavedAt : updatedAt,
      settings: normalizeVaultSettings(parsed.settings),
      protection: null,
      payload
    };
  }

  return createPlainRecord(clipboardId);
}

export function normalizeClip(clip) {
  if (!clip || typeof clip !== "object" || typeof clip.content !== "string") {
    return null;
  }

  const content = clip.content;
  const format = normalizeFormat(clip.format);
  const id = typeof clip.id === "string" && clipIdPattern.test(clip.id) ? clip.id : createClipId();
  const createdAt = normalizeDate(clip.createdAt);
  const updatedAt = normalizeDate(clip.updatedAt, createdAt);

  return {
    id,
    title: typeof clip.title === "string" && clip.title.trim() ? clip.title.trim().slice(0, 140) : inferTitle(content, format),
    content,
    format,
    pinned: Boolean(clip.pinned),
    starred: Boolean(clip.starred),
    tags: Array.isArray(clip.tags) ? clip.tags
      .filter((tag) => typeof tag === "string")
      .map((tag) => tag.trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 8) : [],
    attachments: normalizeAttachments(clip.attachments),
    createdAt,
    updatedAt
  };
}

export function normalizeClipboardPayload(payload) {
  const clips = Array.isArray(payload?.clips) ? payload.clips.map(normalizeClip).filter(Boolean) : [];
  const selectedId = typeof payload?.selectedId === "string" && clips.some((clip) => clip.id === payload.selectedId)
    ? payload.selectedId
    : clips[0]?.id ?? null;
  return { clips, selectedId };
}

export function parseClipboardExport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.clips)) {
    return null;
  }

  const { clips, selectedId } = normalizeClipboardPayload({
    clips: parsed.clips,
    selectedId: parsed.selectedId
  });
  if (!clips.length) {
    return null;
  }

  return {
    clipboardId: typeof parsed.clipboardId === "string" && clipboardIdPattern.test(parsed.clipboardId) ? parsed.clipboardId : "",
    clips,
    selectedId
  };
}

export function mergeClipboardClips(existingClips, importedClips) {
  const merged = new Map(existingClips.map((clip) => [clip.id, clip]));
  for (const imported of importedClips) {
    const current = merged.get(imported.id);
    if (!current || new Date(imported.updatedAt).getTime() >= new Date(current.updatedAt).getTime()) {
      merged.set(imported.id, imported);
    }
  }
  return Array.from(merged.values()).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export function saveRecord(clipboardId, record) {
  localStorage.setItem(storageKey(clipboardId), JSON.stringify(record));
}

export function loadRecord(clipboardId) {
  const raw = localStorage.getItem(storageKey(clipboardId));
  if (!raw) {
    const record = createPlainRecord(clipboardId);
    saveRecord(clipboardId, record);
    return record;
  }
  const record = normalizeRecord(JSON.parse(raw), clipboardId);
  // A clipboard set to delete itself is gone from this device too, not just from the server.
  const expiresAt = expiryTime(record.settings, record.lastSavedAt);
  if (expiresAt && expiresAt <= Date.now()) {
    localStorage.removeItem(storageKey(clipboardId));
    const fresh = createPlainRecord(clipboardId);
    saveRecord(clipboardId, fresh);
    return fresh;
  }
  return record;
}

export function clipboardExpiresAt(clipboardId) {
  try {
    const record = normalizeRecord(JSON.parse(localStorage.getItem(storageKey(clipboardId)) ?? "null"), clipboardId);
    return expiryTime(record.settings, record.lastSavedAt);
  } catch {
    return 0;
  }
}

export function hydrateClipboard(clipboardId) {
  try {
    const hadLocalRecord = Boolean(localStorage.getItem(storageKey(clipboardId)));
    const record = loadRecord(clipboardId);
    if (record.protection) {
      return {
        clips: [],
        selectedId: null,
        draftTitle: "",
        draftContent: "",
        format: "Plain text",
        locked: true,
        protection: record.protection,
        error: "",
        freshLocal: !hadLocalRecord,
        localUpdatedAt: record.updatedAt ?? nowIso(),
        contentVersion: recordContentVersion(record),
        lastSavedAt: record.lastSavedAt ?? record.updatedAt ?? nowIso(),
        settings: normalizeVaultSettings(record.settings)
      };
    }

    const selected = record.payload.clips.find((clip) => clip.id === record.payload.selectedId) ?? record.payload.clips[0] ?? null;
    return {
      clips: record.payload.clips,
      selectedId: selected?.id ?? null,
      draftTitle: selected?.title ?? "",
      draftContent: selected?.content ?? "",
      format: selected?.format ?? "Plain text",
      locked: false,
      protection: null,
      error: "",
      freshLocal: !hadLocalRecord,
      localUpdatedAt: record.updatedAt ?? payloadUpdatedAt(record.payload),
      contentVersion: recordContentVersion(record),
      lastSavedAt: record.lastSavedAt ?? record.updatedAt ?? payloadUpdatedAt(record.payload),
      settings: normalizeVaultSettings(record.settings)
    };
  } catch {
    const fallback = createPlainRecord(clipboardId);
    saveRecord(clipboardId, fallback);
    return {
      clips: fallback.payload.clips,
      selectedId: null,
      draftTitle: "",
      draftContent: "",
      format: "Plain text",
      locked: false,
      protection: null,
      error: "Clipboard data was corrupt, so PasteVault recovered a clean board.",
      freshLocal: true,
      localUpdatedAt: fallback.updatedAt,
      contentVersion: recordContentVersion(fallback),
      lastSavedAt: fallback.lastSavedAt ?? fallback.updatedAt,
      settings: normalizeVaultSettings(fallback.settings)
    };
  }
}

export function textBytes(text) {
  return new Blob([text]).size;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function inferTitle(content, format) {
  const firstLine = content.split(/\r?\n/).find((line) => line.trim())?.trim() ?? "";
  if (!firstLine) return `Untitled ${format}`;
  return firstLine.slice(0, 90);
}

export function formatAge(iso) {
  const delta = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(delta) || delta < 15000) return "Just now";
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < hour) return `${Math.floor(delta / minute)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  return `${Math.floor(delta / day)}d ago`;
}

export function formatDate(iso) {
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) return "Unknown date";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(timestamp));
}

function parsesAsJson(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object";
  } catch {
    return false;
  }
}

// Picks the format a pasted or typed text most likely is. It never rejects anything: links, prose and
// unknown text are simply "Plain text". Order matters, the cheap and unambiguous checks go first.
export function detectFormat(content) {
  const text = typeof content === "string" ? content.trim() : "";
  if (!text) return "Plain text";
  if ((text.startsWith("{") || text.startsWith("[")) && parsesAsJson(text)) return "JSON";
  if (/^curl\s/i.test(text)) return "cURL";
  if (/^<!doctype html|^<html[\s>]|^<(div|p|span|section|main|body|head|ul|ol|table|h[1-6]|a|img|form|button|nav|header|footer)[\s>/]/i.test(text)) return "HTML";
  if (/^#!.*sh\b/.test(text) || /^(sudo|npm|npx|pnpm|yarn|git|cd|ls|mkdir|export|echo|docker|kubectl|brew|pip|apt|apt-get)\s/.test(text) || /^[A-Z][A-Z0-9_]*=\S/.test(text)) return "BASH";
  if (/^(select|insert\s+into|update|delete\s+from|create\s+(table|index|view)|alter\s+table|drop\s+table|with)\s/i.test(text) && /[;\n]|\bfrom\b|\binto\b|\bset\b/i.test(text)) return "SQL";
  if (/^(import\s.+from\s|export\s+(default|const|function|class)\s|const\s|let\s|var\s|function\s|class\s+\w+|async\s+function|\(\)\s*=>|module\.exports)/.test(text)) return "JavaScript";
  if (/^#{1,6}\s\S/m.test(text) || /^```/m.test(text) || (/^\s*([-*]\s+\S|\d+\.\s+\S)/m.test(text) && /\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)/.test(text))) return "Markdown";
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length >= 2) {
    const columns = lines[0].split(",").length;
    if (columns >= 2 && lines.slice(0, 20).every((line) => line.split(",").length === columns)) return "CSV";
  }
  return "Plain text";
}

// Saving never fails on what the text is. Only empty text is refused.
export function validateContent(content) {
  if (!content.trim()) {
    return "Paste or type something before saving.";
  }
  return "";
}

// A format the person picked by hand is honoured, except JSON on text that is not JSON: that falls back
// to what the text really is, so a pasted link never trips a "not valid JSON" error.
export function resolveFormat(content, format) {
  if (format === "JSON" && !parsesAsJson(content.trim())) return detectFormat(content);
  return format;
}

const importExtensions = new Set([
  ".bash", ".css", ".csv", ".env", ".html", ".js", ".json", ".jsx", ".log",
  ".md", ".py", ".sh", ".sql", ".text", ".ts", ".tsx", ".txt", ".xml", ".yaml", ".yml"
]);

export function formatForImportedFile(name, text) {
  const lower = name.toLowerCase();
  const trimmed = text.trim();
  if (lower.endsWith(".json") || trimmed.startsWith("{") || trimmed.startsWith("[")) return "JSON";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".ts") || lower.endsWith(".tsx")) return "JavaScript";
  if (lower.endsWith(".sh") || lower.endsWith(".bash")) return "BASH";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".csv")) return "CSV";
  if (lower.endsWith(".md")) return "Markdown";
  if (lower.endsWith(".html")) return "HTML";
  return "Plain text";
}

function importExtension(name) {
  const lower = name.toLowerCase();
  if (lower === ".env" || lower.endsWith(".env")) return ".env";
  const dot = lower.lastIndexOf(".");
  return dot >= 0 ? lower.slice(dot) : "";
}

function looksBinary(text) {
  const sample = text.slice(0, 4096);
  if (!sample) return false;
  let controlCharacters = 0;
  for (const character of sample) {
    const code = character.charCodeAt(0);
    if (code === 0 || code === 0xfffd) return true;
    if ((code < 9 || (code > 13 && code < 32)) && code !== 27) {
      controlCharacters += 1;
    }
  }
  return controlCharacters / sample.length > 0.02;
}

// notText marks files that are not text at all, so callers can offer them as encrypted attachments instead.
function importError(message, notText = false) {
  const error = new Error(message);
  error.notText = notText;
  return error;
}

export async function readImportFile(file) {
  if (!file || typeof file.name !== "string") {
    throw new Error("The selected item is not a readable file.");
  }
  if (file.size === 0) {
    throw new Error(`${file.name} is empty.`);
  }
  if (file.size > maxImportBytes) {
    throw new Error(`${file.name} is larger than ${formatBytes(maxImportBytes)}.`);
  }

  const extension = importExtension(file.name);
  const textMime = !file.type || file.type.startsWith("text/") || file.type === "application/json";
  if (!importExtensions.has(extension) && !textMime) {
    throw importError(`${file.name} is not a supported text file.`, true);
  }

  let text;
  try {
    text = await file.text();
  } catch {
    throw new Error(`${file.name} could not be read.`);
  }

  if (!text.trim()) {
    throw new Error(`${file.name} contains no text.`);
  }
  if (looksBinary(text)) {
    throw importError(`${file.name} appears to be binary, not text.`, true);
  }

  const exportedBoard = parseClipboardExport(text);
  if (exportedBoard) {
    return { kind: "board", fileName: file.name, board: exportedBoard };
  }

  const format = formatForImportedFile(file.name, text);
  if (extension === ".json" && format === "JSON") {
    try {
      JSON.parse(text);
    } catch {
      throw new Error(`${file.name} contains invalid JSON.`);
    }
  }

  return {
    kind: "clip",
    fileName: file.name,
    clip: createClip({
      title: file.name,
      content: text,
      format,
      tags: ["import"]
    })
  };
}

export function arrayToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function base64ToArray(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function derivePasswordKey(password, saltBase64) {
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: base64ToArray(saltBase64),
      iterations: pbkdf2Iterations,
      hash: "SHA-256"
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptValue(value, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    iv: arrayToBase64(iv),
    data: arrayToBase64(new Uint8Array(encrypted))
  };
}

export async function decryptValue(payload, key) {
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToArray(payload.iv) },
    key,
    base64ToArray(payload.data)
  );
  return JSON.parse(new TextDecoder().decode(decrypted));
}

export async function buildProtectedRecord(clipboardId, payload, password, metadata = {}) {
  const salt = arrayToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await derivePasswordKey(password, salt);
  const timestamp = metadata.updatedAt ?? nowIso();
  return {
    key,
    record: {
      version: appVersion,
      id: clipboardId,
      contentVersion: Number(metadata.contentVersion) || 1,
      updatedAt: timestamp,
      lastSavedAt: metadata.lastSavedAt ?? timestamp,
      settings: normalizeVaultSettings(metadata.settings),
      protection: {
        salt,
        verifier: await encryptValue({ ok: true }, key)
      },
      encryptedPayload: await encryptValue(payload, key)
    }
  };
}

export function payloadUpdatedAt(payload) {
  const newestClipTime = payload?.clips?.reduce((newest, clip) => {
    const updatedAt = new Date(clip.updatedAt || clip.createdAt || 0).getTime();
    return Number.isFinite(updatedAt) ? Math.max(newest, updatedAt) : newest;
  }, 0) ?? 0;
  return new Date(newestClipTime || Date.now()).toISOString();
}

export function base64UrlToArray(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return base64ToArray(padded);
}

export async function importLinkKey(linkKey) {
  if (!isValidLinkKey(linkKey)) {
    const error = new Error("Missing or invalid clipboard link key.");
    error.code = "missing-key";
    throw error;
  }
  const raw = base64UrlToArray(linkKey);
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function buildLinkSyncRecord(clipboardId, payload, metadata = {}, explicitLinkKey = "") {
  const timestamp = metadata.updatedAt ?? nowIso();
  const linkKey = isValidLinkKey(explicitLinkKey) ? explicitLinkKey : readLinkKey(clipboardId);
  if (linkKey) {
    const key = await importLinkKey(linkKey);
    return {
      version: appVersion,
      id: clipboardId,
      contentVersion: Number(metadata.contentVersion) || 1,
      updatedAt: timestamp,
      lastSavedAt: metadata.lastSavedAt ?? timestamp,
      settings: normalizeVaultSettings(metadata.settings),
      sync: {
        mode: "key"
      },
      encryptedPayload: await encryptValue(payload, key)
    };
  }
  const salt = arrayToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await derivePasswordKey(clipboardId, salt);
  return {
    version: appVersion,
    id: clipboardId,
    contentVersion: Number(metadata.contentVersion) || 1,
    updatedAt: timestamp,
    lastSavedAt: metadata.lastSavedAt ?? timestamp,
    settings: normalizeVaultSettings(metadata.settings),
    sync: {
      mode: "link",
      salt
    },
    encryptedPayload: await encryptValue(payload, key)
  };
}

export async function decryptLinkSyncRecord(record, explicitLinkKey = "") {
  if (record?.sync?.mode === "key") {
    const linkKey = isValidLinkKey(explicitLinkKey) ? explicitLinkKey : readLinkKey(record.id);
    const key = await importLinkKey(linkKey);
    return decryptValue(record.encryptedPayload, key);
  }
  const key = await derivePasswordKey(record.id, record.sync.salt);
  return decryptValue(record.encryptedPayload, key);
}

export const remoteNotModified = Object.freeze({ notModified: true });

export class DetachedError extends Error {
  constructor() {
    super("This device was disconnected from the others.");
    this.detached = true;
  }
}

export async function fetchRemoteRecord(clipboardId, options = {}) {
  if (isDetached(clipboardId)) throw new DetachedError();
  const headers = { Accept: "application/json" };
  const knownVersion = Number(options.knownVersion);
  if (Number.isFinite(knownVersion) && knownVersion > 0) {
    headers["X-PasteVault-Known-Version"] = String(Math.floor(knownVersion));
  }
  const response = await fetch(`/api/clip/${encodeURIComponent(clipboardId)}`, {
    method: "GET",
    headers,
    cache: "no-store"
  });
  if (response.status === 404 || response.status === 304) {
    // Release the unread body so the connection can close.
    await response.body?.cancel().catch(() => {});
    return response.status === 404 ? null : remoteNotModified;
  }
  if (!response.ok) throw new Error(`Remote fetch failed with ${response.status}`);
  const record = await response.json();
  // Every read tells this device whether the clipboard is view-only.
  rememberLock(clipboardId, record?.writeLock?.hash);
  return record;
}

// Saves for one clipboard go out one at a time and in order. Two quick saves (an autosave, then a
// file attach) would otherwise race: the second carries the first's version as its base and gets a 409
// if it arrives before the first has landed.
const pushQueues = new Map();

export function pushRemoteRecord(clipboardId, record, options = {}) {
  const previous = pushQueues.get(clipboardId) ?? Promise.resolve();
  const run = previous.then(() => sendRemoteRecord(clipboardId, record, options));
  const tail = run.catch(() => {});
  pushQueues.set(clipboardId, tail);
  tail.then(() => {
    if (pushQueues.get(clipboardId) === tail) pushQueues.delete(clipboardId);
  });
  return run;
}

async function sendRemoteRecord(clipboardId, record, options = {}) {
  if (isDetached(clipboardId)) throw new DetachedError();
  const baseVersion = Number(options.baseVersion ?? recordContentVersion(record) - 1);
  const headers = { "Content-Type": "application/json" };
  if (Number.isFinite(baseVersion) && baseVersion >= 0) {
    headers["X-PasteVault-Base-Version"] = String(Math.floor(baseVersion));
  }
  if (options.force) {
    headers["X-PasteVault-Force"] = "true";
  }

  // Sharing rules ride along on every save: the write token proves who is saving, the lock hash
  // keeps the clipboard view-only for everyone else, and the expiry is counted from this save.
  const share = readShareState(clipboardId);
  const writeToken = options.writeToken ?? share.token;
  const lockHash = options.writeLockHash !== undefined ? options.writeLockHash : (share.canEdit ? share.lockHash : "");
  if (writeToken) headers["X-PasteVault-Write-Token"] = writeToken;
  const outgoing = { ...record };
  delete outgoing.writeLock;
  delete outgoing.expiresAt;
  if (lockHash) outgoing.writeLock = { hash: lockHash };
  const keepFor = expireMs(record.settings?.expireAfter);
  if (keepFor) outgoing.expiresAt = new Date(Date.now() + keepFor).toISOString();

  let response;
  try {
    response = await fetch(`/api/clip/${encodeURIComponent(clipboardId)}`, {
      method: "PUT",
      headers,
      body: JSON.stringify(outgoing),
      // A hung request must not hold up every later save queued behind it.
      signal: AbortSignal.timeout(30000)
    });
  } catch (networkError) {
    networkError.timeout = networkError.name === "TimeoutError" || networkError.name === "AbortError";
    throw networkError;
  }
  if (!response.ok) {
    const error = new Error(`Remote save failed with ${response.status}`);
    error.status = response.status;
    try {
      error.body = await response.json();
    } catch {
      error.body = null;
    }
    throw error;
  }
  if (outgoing.writeLock) rememberLock(clipboardId, outgoing.writeLock.hash);
  else if (share.canEdit) rememberLock(clipboardId, "");
}

export function storageUsageBytes() {
  try {
    let total = 0;
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index) ?? "";
      const value = localStorage.getItem(key) ?? "";
      if (key.startsWith("pastevault:")) {
        total += textBytes(key) + textBytes(value);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export function exportClipboard(clipboardId, payload) {
  const blob = new Blob([JSON.stringify({ clipboardId, exportedAt: nowIso(), ...payload }, null, 2)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${clipboardId}-pastevault-export.json`;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Some browsers expose the async Clipboard API but reject writes without a gesture.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.inset = "0 auto auto 0";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) {
    throw new Error("Clipboard write failed.");
  }
}
