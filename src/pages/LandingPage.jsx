import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Clipboard, ClipboardPaste, DatabaseZap, KeyRound, QrCode } from "lucide-react";
import { ActionButton } from "../components/pastevault/ActionButton";
import { AppLogo } from "../components/pastevault/AppLogo";
import { FileImportDropzone } from "../components/pastevault/FileImportDropzone";
import { PairDialog } from "../components/pastevault/PairDialog";
import { RotatingWord } from "../components/pastevault/landing/RotatingWord";
import { Wordmark } from "../components/pastevault/landing/Wordmark";
import {
  appVersion,
  createClip,
  createLinkKey,
  createPlainRecord,
  createVaultId,
  maxImportFiles,
  maxImportTotalBytes,
  mergeClipboardClips,
  nowIso,
  readImportFile,
  rememberLinkKey,
  saveRecord,
  detectFormat
} from "../features/clipboard/clipboard-store";
import { parseClipboardTarget } from "../features/clipboard/pairing";
import { buildFragment, linkKeyFromLink, tokenFromLink } from "../features/clipboard/sharing";
import { readSystemClipboard } from "../features/clipboard/system-clipboard";
import { checkAttachable, deleteRemoteFile, uploadAttachment } from "../features/files/file-transfer";
import { maxFileBytes } from "../features/files/limits";
import { attachSpotlight, useLandingPointerFx, useRevealOnScroll } from "../features/landing/landing-fx";

const steps = [
  ["01", "Paste", "Paste text, links, or notes — or add photos and files up to 10 MB total."],
  ["02", "Share", "Your clipboard gets its own private link and a 6-character pair code automatically."],
  ["03", "Open", "Enter the pair code or scan the QR on your other device. Everything shows up in seconds."]
];

const proof = ["Photos & files up to 10 MB", "Pair code & QR", "Instant sync", "One-tap paste", "Optional password", "No sign-up", "Works on any device"];

export default function LandingPage() {
  const rootRef = useRef(null);
  const shellRef = useRef(null);
  const footerRef = useRef(null);
  const fileRef = useRef(null);
  const [entry, setEntry] = useState("");
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [status, setStatus] = useState("");
  const [heroDragging, setHeroDragging] = useState(false);
  const [pairOpen, setPairOpen] = useState(false);

  useLandingPointerFx(rootRef);
  useRevealOnScroll(rootRef);

  useEffect(() => {
    const cleanups = [
      attachSpotlight(shellRef.current)
    ];
    return () => cleanups.forEach((cleanup) => cleanup());
  }, []);

  const createClipboard = useCallback((clips, selectedId = clips[0]?.id ?? null, importWarnings = 0, clipboardId = createVaultId()) => {
    const timestamp = nowIso();
    const linkKey = createLinkKey();

    try {
      rememberLinkKey(clipboardId, linkKey);
      saveRecord(clipboardId, {
        version: appVersion,
        id: clipboardId,
        contentVersion: 1,
        updatedAt: timestamp,
        lastSavedAt: timestamp,
        settings: { autosaveEnabled: true },
        protection: null,
        payload: { clips, selectedId }
      });
    } catch {
      setError("PasteVault could not save this clipboard. Free some browser storage and try again.");
      return false;
    }
    window.location.href = `/clip/${clipboardId}${importWarnings ? `?importWarnings=${importWarnings}` : ""}${buildFragment({ linkKey })}`;
    return true;
  }, []);

  const createClipboardFromText = useCallback((value) => {
    const format = detectFormat(value);
    const clip = createClip({
      content: value,
      format,
      pinned: true
    });
    createClipboard([clip], clip.id);
  }, [createClipboard]);

  const openEmptyWorkspace = useCallback(() => {
    const clipboardId = createVaultId();
    const linkKey = createLinkKey();
    try {
      rememberLinkKey(clipboardId, linkKey);
      saveRecord(clipboardId, createPlainRecord(clipboardId));
    } catch {
      setError("PasteVault could not open a workspace. Free some browser storage and try again.");
      return;
    }
    window.location.href = `/clip/${clipboardId}${buildFragment({ linkKey })}`;
  }, []);

  const openClipboard = useCallback((overrideValue) => {
    const value = (overrideValue ?? entry).trim();
    if (!value) {
      setError("");
      openEmptyWorkspace();
      return;
    }

    const clipboardTarget = parseClipboardTarget(value);
    if (clipboardTarget) {
      const linkKey = linkKeyFromLink(value);
      const writeToken = tokenFromLink(value);
      if (linkKey) rememberLinkKey(clipboardTarget, linkKey);
      window.location.href = `/clip/${encodeURIComponent(clipboardTarget)}${buildFragment({ linkKey, writeToken })}`;
      return;
    }

    setError("");
    createClipboardFromText(value);
  }, [createClipboardFromText, entry, openEmptyWorkspace]);

  // Text files become clips. Anything else (images, PDFs, archives) is encrypted in the browser,
  // uploaded, and attached to a clip, the same path the editor uses.
  const handleFiles = useCallback(async (files) => {
    setError("");
    setStatus("");
    setImporting(true);
    const accepted = files.slice(0, maxImportFiles);
    const failures = [];
    const binaryFiles = [];
    let totalBytes = 0;
    let clips = [];
    let selectedId = null;

    if (files.length > maxImportFiles) {
      failures.push(`Only the first ${maxImportFiles} files were considered.`);
    }

    for (const file of accepted) {
      if (totalBytes + file.size > maxImportTotalBytes) {
        failures.push(`${file.name}: the ${Math.round(maxImportTotalBytes / (1024 * 1024))}MB batch limit was reached.`);
        continue;
      }
      totalBytes += file.size;

      try {
        const result = await readImportFile(file);
        if (result.kind === "board") {
          clips = mergeClipboardClips(clips, result.board.clips);
          selectedId = result.board.selectedId ?? selectedId;
        } else {
          const duplicate = clips.some((clip) => clip.content === result.clip.content && clip.format === result.clip.format);
          if (duplicate) {
            failures.push(`${file.name}: duplicate content was skipped.`);
          } else {
            clips.push(result.clip);
            selectedId = result.clip.id;
          }
        }
      } catch (fileError) {
        // Only files the text importer rejects as non-text become encrypted attachments;
        // broken or empty text files still report their own error.
        if (fileError.notText && file.size > 0 && file.size <= maxFileBytes) binaryFiles.push(file);
        else failures.push(fileError.message);
      }
    }

    const clipboardId = createVaultId();
    const attachments = [];
    for (const [index, file] of binaryFiles.entries()) {
      const problem = checkAttachable(file, attachments, attachments);
      if (problem) {
        failures.push(problem);
        continue;
      }
      const label = binaryFiles.length > 1 ? ` (${index + 1} of ${binaryFiles.length})` : "";
      try {
        setStatus(`Encrypting ${file.name || "file"}${label}...`);
        attachments.push(await uploadAttachment({
          clipboardId,
          file,
          onStage: (stage, fraction) => {
            if (stage === "uploading") setStatus(`Uploading ${file.name || "file"}${label} ${Math.round(fraction * 100)}%`);
          }
        }));
      } catch (uploadError) {
        failures.push(`${file.name || "File"}: ${uploadError.message || "could not be uploaded."}`);
      }
    }

    setStatus("");
    setImporting(false);
    if (attachments.length) {
      const fileClip = createClip({
        title: attachments.length === 1 ? attachments[0].name : `${attachments.length} files`,
        content: "",
        format: "Plain text",
        pinned: !clips.length
      });
      clips = [{ ...fileClip, attachments }, ...clips];
      selectedId = fileClip.id;
    }
    if (!clips.length) {
      setError(failures.join(" ") || "No importable files were selected.");
      return;
    }
    if (!createClipboard(clips, selectedId, failures.length, clipboardId)) {
      // The clipboard never existed, so nothing will ever point at these files.
      attachments.forEach((attachment) => deleteRemoteFile(clipboardId, attachment.fileId));
    }
  }, [createClipboard]);

  const handlePasteButton = useCallback(async () => {
    if (importing) return;
    setError("");
    try {
      const { files, text } = await readSystemClipboard();
      if (files.length) {
        void handleFiles(files);
        return;
      }
      if (text.trim()) {
        setEntry(text);
        openClipboard(text);
        return;
      }
      setError("Your clipboard is empty. Copy some text or an image first.");
    } catch {
      setError("Allow clipboard paste in your browser, or paste directly into the box below.");
    }
  }, [handleFiles, importing, openClipboard]);

  // Paste works anywhere on the page, not just inside the field. Copied images and files attach.
  const handleFilesRef = useRef(handleFiles);
  const importingRef = useRef(false);
  useEffect(() => {
    handleFilesRef.current = handleFiles;
    importingRef.current = importing;
  }, [handleFiles, importing]);
  useEffect(() => {
    const onPaste = (event) => {
      if (event.defaultPrevented || pairOpen) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable], [role=dialog]")) return;
      // Files first: copying a file also puts its name on the clipboard as text.
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length) {
        event.preventDefault();
        if (!importingRef.current) void handleFilesRef.current(files);
        return;
      }
      const text = event.clipboardData?.getData("text") ?? "";
      if (text.trim()) {
        event.preventDefault();
        setEntry(text);
        openClipboard(text);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [openClipboard, pairOpen]);

  return (
    <div className="vault-landing pv-landing" ref={rootRef}>
      <main
        className="pv-landing-core"
        aria-labelledby="landing-title"
        data-dragging={heroDragging ? "true" : undefined}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!importing) setHeroDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setHeroDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setHeroDragging(false);
          const files = Array.from(event.dataTransfer.files ?? []);
          if (files.length) handleFiles(files);
        }}
      >
        <AppLogo style={{ "--i": 0 }} />
        <h1 id="landing-title" style={{ "--i": 1 }}>
          The fastest way to move <RotatingWord /> between devices
        </h1>
        <p style={{ "--i": 2 }}>
          Paste once. Open anywhere.
          <button className="pv-join-link" type="button" onClick={() => setPairOpen(true)}>
            <QrCode size={16} />
            Pair code
          </button>
        </p>
        <form
          ref={shellRef}
          className="landing-input-shell pv-open-shell"
          style={{ "--i": 3 }}
          onSubmit={(event) => {
            event.preventDefault();
            openClipboard();
          }}
        >
          <Clipboard size={25} />
          <input
            value={entry}
            aria-label="Paste text or enter a clipboard link"
            autoComplete="off"
            placeholder="Paste text, a link, or tap Paste"
            onChange={(event) => setEntry(event.target.value)}
            onPaste={(event) => {
              const pastedFiles = Array.from(event.clipboardData.files ?? []);
              if (pastedFiles.length) {
                event.preventDefault();
                void handleFiles(pastedFiles);
                return;
              }
              const pasted = event.clipboardData.getData("text");
              if (pasted.trim()) {
                event.preventDefault();
                setEntry(pasted);
                window.setTimeout(() => openClipboard(pasted), 0);
              }
            }}
          />
          <button
            className="pv-landing-paste-btn"
            type="button"
            disabled={importing}
            onClick={() => void handlePasteButton()}
            title="Paste text or a copied image straight from your clipboard"
          >
            <ClipboardPaste size={18} />
            <span>Paste</span>
          </button>
          <ActionButton variant="primary" type="submit">
            {entry.trim() ? "Create clipboard" : "Open workspace"}
            <ArrowRight size={24} />
          </ActionButton>
        </form>
        {error && <p className="pv-inline-error" role="alert">{error}</p>}
        {status && !error && <p className="pv-inline-status" role="status">{status}</p>}
        <FileImportDropzone
          inputRef={fileRef}
          onFiles={handleFiles}
          disabled={importing}
          accept=""
          label="Add photos or files"
          hint="Images, screenshots, PDFs and files. Encrypted on your device — up to 10 MB total."
          busyLabel={status ? "Encrypting..." : "Adding files..."}
          className="pv-landing-dropzone"
          active={heroDragging}
          plusIcon
          onDragComplete={() => setHeroDragging(false)}
        />
        <a className="pv-scroll-cue" href="#how-it-works" aria-label="Scroll to learn how PasteVault works">
          <span>Scroll for the quick tour</span>
          <i aria-hidden="true" />
        </a>
      </main>
      <section className="pv-landing-section pv-landing-feature" id="how-it-works">
        <div className="pv-landing-feature-copy" data-reveal>
          <span className="pv-eyebrow">Simple clipboard</span>
          <h2>Paste on one device. Open on another. Done.</h2>
        </div>
        <ol className="pv-landing-flow" aria-label="PasteVault workflow">
          {steps.map(([step, title, copy], index) => (
            <li key={step} data-reveal style={{ "--i": index }}>
              <small>{step}</small>
              <strong>{title}</strong>
              <p>{copy}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="pv-landing-section pv-landing-split">
        <article data-reveal>
          <KeyRound size={26} />
          <h2>Password when it matters</h2>
          <p>Set one per clipboard, remove it later. There is still no account to make.</p>
        </article>
        <article data-reveal style={{ "--i": 1 }}>
          <DatabaseZap size={26} />
          <h2>Everything saved in one place</h2>
          <p>Keep multiple notes, links, and photos up to 10 MB total. Search past clips or download them anytime.</p>
        </article>
      </section>
      <section className="pv-landing-section pv-landing-proof">
        <h2 data-reveal>Move text, links, and photos between devices in seconds.</h2>
        <ul>
          {proof.map((item, index) => (
            <li key={item} data-reveal style={{ "--i": index }}><span>{item}</span></li>
          ))}
        </ul>
      </section>
      <footer className="pv-landing-footer" ref={footerRef}>
        <Wordmark />
        <p>No account. Encrypted in your browser. Optional password.</p>
        <ActionButton variant="primary" onClick={() => openClipboard()}>Open workspace <ArrowRight size={20} /></ActionButton>
        <small className="pv-landing-credit">
          Made by <a href="https://kingsleyaremu.com" target="_blank" rel="noreferrer">Ice</a>
        </small>
      </footer>
      <PairDialog open={pairOpen} onClose={() => setPairOpen(false)} />
    </div>
  );
}
