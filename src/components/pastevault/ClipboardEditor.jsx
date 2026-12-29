import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  LoaderCircle,
  Pencil,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  ToggleLeft,
  ToggleRight
} from "lucide-react";
import { describeSaveStatus } from "../../features/clipboard/save-status";
import { ActionButton } from "./ActionButton";
import { CodeBlockEditor } from "./CodeBlockEditor";
import { MetadataRow } from "./MetadataRow";
import { OverflowMenu } from "./OverflowMenu";

function formatPairCode(code) {
  if (!code) return "";
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

function compactId(id) {
  if (!id || id.length <= 12) return id;
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
}

export function ClipboardEditor({
  clipboardId,
  rawClipboardId,
  editingName = false,
  onEditingNameChange,
  onNameChange,
  onCopyId,
  livePairing = null,
  pairRevealed = false,
  onTogglePairRevealed,
  onCopyPairCode,
  onRefreshPairCode,
  onOpenPair,
  title,
  content,
  format,
  stats,
  passwordLabel,
  syncStatus,
  autosaveEnabled = true,
  conflict = null,
  readOnly = false,
  onAutosaveToggle,
  onReloadLatest,
  onForceSave,
  onContentChange,
  onFormatChange,
  onCopy,
  onPaste,
  onFormat,
  onSave,
  onRename,
  onDuplicate,
  onExport,
  onDelete,
  onClear,
  onNewClip,
  onCopyLatest
}) {
  const AutosaveIcon = autosaveEnabled ? ToggleRight : ToggleLeft;
  const status = describeSaveStatus(syncStatus, { autosaveEnabled, conflict: Boolean(conflict) });
  const StatusIcon = status.tone === "conflict" ? AlertTriangle : status.tone === "pending" ? LoaderCircle : CheckCircle2;
  const pairExpired = livePairing?.status === "expired";
  const displayPairCode = livePairing?.status === "ready" ? formatPairCode(livePairing.code) : "";

  // One status for the whole editor: what happened to the last change, plus the autosave switch.
  const statusPill = readOnly ? (
    <div className="pv-sync-pill is-readonly">
      <span className="pv-sync-label" role="status">
        <Eye size={15} aria-hidden="true" />
        View only
      </span>
    </div>
  ) : (
    <div className={`pv-sync-pill is-${status.tone}`}>
      <span className="pv-sync-label" role="status" title={syncStatus}>
        <StatusIcon size={15} aria-hidden="true" />
        {status.label}
      </span>
      <button
        className="pv-autosave-toggle"
        type="button"
        onClick={onAutosaveToggle}
        aria-pressed={autosaveEnabled}
        aria-label={`Autosave ${autosaveEnabled ? "on" : "off"}`}
        title={autosaveEnabled ? "Autosave is on. Click to turn it off." : "Autosave is off. Click to turn it on."}
      >
        <AutosaveIcon size={20} />
      </button>
    </div>
  );

  return (
    <section className="pv-workbench vault-clipboard-card editor-card">
      <header className="pv-workbench-head vault-card-head">
        <div className="pv-workbench-identity">
          <div className="pv-workbench-title-row">
            {editingName && onNameChange ? (
              <input
                className="pv-workbench-name-input"
                value={clipboardId}
                aria-label="Clipboard name"
                maxLength={42}
                autoFocus
                onChange={(event) => onNameChange(event.target.value)}
                onBlur={() => onEditingNameChange?.(false)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <h1
                onClick={onEditingNameChange ? () => onEditingNameChange(true) : undefined}
                title={onEditingNameChange ? "Click to rename this clipboard" : undefined}
              >
                {clipboardId}
              </h1>
            )}
            {onEditingNameChange && !editingName && (
              <button
                className="pv-inline-edit-btn"
                type="button"
                aria-label="Rename clipboard"
                title="Rename clipboard"
                onClick={() => onEditingNameChange(true)}
              >
                <Pencil size={15} />
              </button>
            )}
          </div>

          {(rawClipboardId || onOpenPair) && (
            <div className="pv-identity-strip" aria-label="Clipboard ID and pair code">
              {rawClipboardId && (
                <button
                  className="pv-identity-chip"
                  type="button"
                  onClick={onCopyId}
                  title={`Copy clipboard ID (${rawClipboardId})`}
                >
                  <span>ID</span>
                  <strong>{compactId(rawClipboardId)}</strong>
                  <Copy size={12} aria-hidden="true" />
                </button>
              )}

              {displayPairCode ? (
                <div className="pv-identity-pair-group">
                  <button
                    className="pv-identity-chip is-pair"
                    type="button"
                    onClick={onCopyPairCode}
                    title={pairRevealed ? "Click to copy pair code" : "Click to copy pair code without showing it on screen"}
                    aria-label={pairRevealed ? `Copy pair code ${displayPairCode}` : "Copy hidden pair code"}
                  >
                    <span>Pair code</span>
                    <strong className={pairRevealed ? undefined : "is-masked"}>
                      {pairRevealed ? displayPairCode : "••• •••"}
                    </strong>
                    <Copy size={12} aria-hidden="true" />
                  </button>
                  {onTogglePairRevealed && (
                    <button
                      className="pv-identity-eye-btn"
                      type="button"
                      onClick={onTogglePairRevealed}
                      aria-pressed={pairRevealed}
                      aria-label={pairRevealed ? "Hide pair code" : "Reveal pair code"}
                      title={pairRevealed ? "Hide pair code" : "Reveal pair code"}
                    >
                      {pairRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  )}
                  {onOpenPair && (
                    <button
                      className="pv-identity-qr-btn"
                      type="button"
                      onClick={onOpenPair}
                      aria-label="Show QR code"
                      title="Show QR code"
                    >
                      <QrCode size={14} />
                      <span>QR</span>
                    </button>
                  )}
                </div>
              ) : livePairing?.status === "loading" ? (
                <span className="pv-identity-chip is-muted" role="status">
                  <span>Pair code</span>
                  <strong>…</strong>
                </span>
              ) : (
                <div className="pv-identity-pair-group">
                  {pairExpired && onRefreshPairCode ? (
                    <button className="pv-identity-chip is-pair" type="button" onClick={onRefreshPairCode}>
                      <RefreshCw size={12} />
                      <span>New pair code</span>
                    </button>
                  ) : null}
                  {onOpenPair && (
                    <button className="pv-identity-chip is-pair" type="button" onClick={onOpenPair}>
                      <QrCode size={13} />
                      <span>Pair code</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <MetadataRow bytes={stats.bytes} characters={stats.characters} lines={stats.lines} format={format} passwordLabel={passwordLabel} />
        </div>
        <div className="pv-workbench-status">
          <div className="pv-sync-pill-row">
            {!readOnly && (!autosaveEnabled || conflict) && (
              <ActionButton icon={RotateCcw} compact onClick={onReloadLatest}>Reload latest</ActionButton>
            )}
            {!readOnly && conflict && <ActionButton icon={AlertTriangle} compact onClick={onForceSave}>Force save</ActionButton>}
            {statusPill}
          </div>
          <div className="pv-workbench-actions vault-card-actions">
            {!readOnly && onPaste && (
              <ActionButton icon={ClipboardPaste} variant="primary" compact onClick={onPaste}>Paste</ActionButton>
            )}
            <ActionButton icon={ClipboardCopy} variant={readOnly ? "primary" : undefined} compact onClick={onCopy}>Copy</ActionButton>
            {!readOnly && <ActionButton icon={Save} compact onClick={onSave}>Save</ActionButton>}
            <OverflowMenu readOnly={readOnly} onRename={onRename} onDuplicate={onDuplicate} onExport={onExport} onDelete={onDelete} onClear={onClear} onNewClip={onNewClip} onCopyLatest={onCopyLatest} />
          </div>
        </div>
      </header>
      <CodeBlockEditor
        value={content}
        onChange={onContentChange}
        format={format}
        onFormatChange={onFormatChange}
        onCopy={onCopy}
        onPaste={readOnly ? undefined : onPaste}
        onFormat={onFormat}
        readonly={readOnly}
      />
      <input className="pv-title-input" value={title} readOnly={readOnly} onChange={(event) => onRename(event.target.value, true)} aria-label="Clip title" />
    </section>
  );
}
