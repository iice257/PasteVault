import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const baseUrl = process.env.PASTEHQ_URL ?? "http://127.0.0.1:4000";
const boardId = `files-flow-${Date.now()}`;

// A real 1x1 PNG so the content is a valid image.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const document = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(3000, 7)]);

const browser = await chromium.launch({ channel: "msedge" });
const newPage = async (viewport = { width: 1280, height: 1000 }) => {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => {
    throw error;
  });
  return page;
};

const editor = (page) => page.getByLabel("Clipboard content");
const panel = (page) => page.getByRole("region", { name: "Encrypted files" });
const row = (page, name) => panel(page).getByRole("listitem").filter({ hasText: name });

try {
  const deviceA = await newPage();
  await deviceA.goto(`${baseUrl}/clip/${boardId}`, { waitUntil: "networkidle" });

  // Paste first: the empty state leads with it and states the privacy promise.
  await panel(deviceA).getByText("Add or paste a photo or file").waitFor();
  await panel(deviceA).getByText(/Encrypted on your device\. Up to 10 MB total, kept for 7 days\./).waitFor();

  // Attach with the file picker.
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: png });
  await row(deviceA, "shot.png").getByText(/days left/).waitFor({ timeout: 15000 });
  await row(deviceA, "shot.png").getByText(/7 days left|6 days left/).waitFor();

  // Paste a screenshot from the system clipboard into the editor.
  await editor(deviceA).click();
  await deviceA.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "image.png", { type: "image/png" }));
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    document.querySelector('[aria-label="Clipboard content"]').dispatchEvent(event);
  }, [...png]);
  await row(deviceA, "Pasted image").getByText(/days left/).waitFor({ timeout: 15000 });

  // Pasting real text next to a file still pastes text, not an attachment.
  const before = await panel(deviceA).getByRole("listitem").count();
  await deviceA.evaluate((bytes) => {
    const data = new DataTransfer();
    data.setData("text/plain", "plain text wins");
    data.items.add(new File([new Uint8Array(bytes)], "image.png", { type: "image/png" }));
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    document.querySelector('[aria-label="Clipboard content"]').dispatchEvent(event);
  }, [...png]);
  await deviceA.waitForTimeout(600);
  assert.equal(await panel(deviceA).getByRole("listitem").count(), before, "text on the clipboard wins over a file");

  // An unsaved draft survives attaching a file.
  const draft = '{"unsaved":"draft that must survive"}';
  await editor(deviceA).fill(draft);
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({
    name: "terms.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: document
  });
  await row(deviceA, "terms.docx").getByText(/days left/).waitFor({ timeout: 15000 });
  assert.equal(await editor(deviceA).inputValue(), draft, "unsaved text is kept when a file is attached");

  // Too large: refused with a specific message, nothing uploaded.
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({
    name: "big.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 1)
  });
  await row(deviceA, "big.bin").getByText(/over 10 MB/).waitFor();
  await row(deviceA, "big.bin").getByRole("button", { name: /Dismiss big\.bin/ }).click();
  await row(deviceA, "big.bin").waitFor({ state: "detached" });

  // A failed upload offers Retry on the row, and it works once the network is back.
  await deviceA.route("**/api/file/ticket", (route) => route.abort());
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({ name: "retry.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(900, 5) });
  await row(deviceA, "retry.pdf").getByText(/Could not reach the server/).waitFor();
  await deviceA.unroute("**/api/file/ticket");
  await row(deviceA, "retry.pdf").getByRole("button", { name: "Retry retry.pdf" }).click();
  await row(deviceA, "retry.pdf").getByText(/days left/).waitFor({ timeout: 15000 });

  // Two files attached back to back both survive (their saves are queued, not overwritten).
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({ name: "quick-one.png", mimeType: "image/png", buffer: png });
  await panel(deviceA).getByLabel("Attach photos or files").setInputFiles({ name: "quick-two.png", mimeType: "image/png", buffer: png });
  await row(deviceA, "quick-one.png").getByText(/days left/).waitFor({ timeout: 15000 });
  await row(deviceA, "quick-two.png").getByText(/days left/).waitFor({ timeout: 15000 });

  // Quota sits next to Attach, and Download all bundles the clip's files into one zip.
  await panel(deviceA).getByText(/\d+ of 10 files/).waitFor();
  const [archive] = await Promise.all([
    deviceA.waitForEvent("download"),
    panel(deviceA).getByRole("button", { name: "Download all" }).click()
  ]);
  assert.match(archive.suggestedFilename(), /\.zip$/);
  const zipBytes = await readFile(await archive.path());
  assert.equal(zipBytes.subarray(0, 4).toString("latin1"), "PK\u0003\u0004", "download all is a zip");
  assert.ok(zipBytes.includes(Buffer.from("shot.png")) && zipBytes.includes(Buffer.from("terms.docx")), "zip holds every file");

  // Device B receives the files and downloads byte-identical content.
  const deviceB = await newPage({ width: 390, height: 844 });
  await deviceB.goto(`${baseUrl}/clip/${boardId}`, { waitUntil: "networkidle" });
  await row(deviceB, "shot.png").waitFor({ timeout: 20000 });
  await row(deviceB, "terms.docx").waitFor();

  const [download] = await Promise.all([
    deviceB.waitForEvent("download"),
    row(deviceB, "shot.png").getByRole("button", { name: "Download shot.png" }).click()
  ]);
  assert.equal(download.suggestedFilename(), "shot.png");
  assert.deepEqual(await readFile(await download.path()), png, "downloaded bytes match the original");

  const [docDownload] = await Promise.all([
    deviceB.waitForEvent("download"),
    row(deviceB, "terms.docx").getByRole("button", { name: "Download terms.docx" }).click()
  ]);
  assert.deepEqual(await readFile(await docDownload.path()), document, "documents round trip too");

  const overflow = await deviceB.evaluate(() => window.document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `no horizontal overflow on mobile (${overflow}px)`);

  // Removing a file deletes it on the server and on the other device.
  await row(deviceA, "terms.docx").getByRole("button", { name: "Remove terms.docx" }).click();
  await row(deviceA, "terms.docx").waitFor({ state: "detached" });
  await row(deviceB, "terms.docx").waitFor({ state: "detached", timeout: 20000 });

  // The landing page attaches files too: pick a PDF-like file, land in an editor with it encrypted.
  const landing = await newPage();
  await landing.goto(baseUrl, { waitUntil: "networkidle" });
  await landing.getByLabel("Import clipboard files", { exact: true }).first().setInputFiles({
    name: "scan.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(2000, 3)])
  });
  await landing.waitForURL(/\/clip\/\d+/, { timeout: 20000 });
  await row(landing, "scan.pdf").getByText(/days left/).waitFor({ timeout: 15000 });

  // Pasting a screenshot anywhere on the landing page does the same.
  const pasteLanding = await newPage();
  await pasteLanding.goto(baseUrl, { waitUntil: "networkidle" });
  await pasteLanding.evaluate((bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "image.png", { type: "image/png" }));
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...png]);
  await pasteLanding.waitForURL(/\/clip\/\d+/, { timeout: 20000 });
  await row(pasteLanding, "Pasted image").getByText(/days left/).waitFor({ timeout: 15000 });

  console.log("File flow checks passed.");
} finally {
  await browser.close();
}
