import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ClipboardCopy,
  ClipboardList,
  ClipboardPaste,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  History,
  Keyboard,
  Link2,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Pin,
  QrCode,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Star,
  Trash2,
  Unlink,
  Upload,
  X
} from "lucide-react";
import { ActionButton } from "../components/pastevault/ActionButton";
import { AppLogo } from "../components/pastevault/AppLogo";
import { PasteButton } from "../components/pastevault/PasteButton";
import { ClipboardEditor } from "../components/pastevault/ClipboardEditor";
import { CodeBlockEditor } from "../components/pastevault/CodeBlockEditor";
import { FileImportDropzone } from "../components/pastevault/FileImportDropzone";
import { MetadataRow } from "../components/pastevault/MetadataRow";
import { OverflowMenu } from "../components/pastevault/OverflowMenu";
import { AttachmentPanel } from "../components/pastevault/AttachmentPanel";
import { FileViewer } from "../components/pastevault/FileViewer";
import { isExpired, normalizeAttachments } from "../features/files/attachments.js";
import { maxClipboardFileBytes, maxClipboardFiles } from "../features/files/limits.js";
import { createZip } from "../features/files/zip.js";
import { describeSaveStatus } from "../features/clipboard/save-status";
import {
  checkAttachable,
  deleteRemoteFile,
  downloadAttachment,
  saveBytes,
  uploadAttachment
} from "../features/files/file-transfer.js";
import { PairDialog } from "../components/pastevault/PairDialog";
import { PasswordModal } from "../components/pastevault/PasswordModal";
import { ShortcutsDialog } from "../components/pastevault/ShortcutsDialog";
import { DevicesCard, ExpiryCard, SharingCard } from "../components/pastevault/SharingPanel";
import { useDevices } from "../hooks/useDevices";
import { useShareState } from "../hooks/useShareState";
import { createPairingCode } from "../features/clipboard/pairing";
import { readSystemClipboard } from "../features/clipboard/system-clipboard";
import {
  absorbLinkKeyFromAddress,
  buildEditLink,
  buildViewLink,
  createWriteToken,
  expiryTime,
  forgetToken,
  hashWriteToken,
  rememberToken,
  takeTokenFromAddress
} from "../features/clipboard/sharing";
import { RecentHistoryCard } from "../components/pastevault/RecentHistoryCard";
import { ThemeToggle } from "../components/pastevault/ThemeToggle";
import { Toast } from "../components/pastevault/Toast";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger
} from "../components/ui/sidebar";
import { useTheme } from "../hooks/useTheme";
import {
  appVersion,
  buildLinkSyncRecord,
  buildProtectedRecord,
  clipboardExpiresAt,
  copyText,
  createClip,
  decryptLinkSyncRecord,
  decryptValue,
  derivePasswordKey,
  exportClipboard,
  fetchRemoteRecord,
  remoteNotModified,
  filterOptions,
  formatAge,
  formatBytes,
  hydrateClipboard,
  inferTitle,
  loadRecord,
  maxImportFiles,
  maxImportTotalBytes,
  mergeClipboardClips,
  nextContentVersion,
  normalizeClipboardPayload,
  normalizeClip,
  normalizeRecord,
  normalizeVaultSettings,
  nowIso,
  pushRemoteRecord,
  readImportFile,
  recordContentVersion,
  saveRecord,
  sortOptions,
  storageBudgetBytes,
  storageKey,
  storageUsageBytes,
  textBytes,
  encryptValue,
  validateContent,
  detectFormat,
  resolveFormat
} from "../features/clipboard/clipboard-store";
import {
  clearPreservedDraftState,
  clearDraftState,
  createSessionId,
  createVaultChannel,
  fetchRemoteSessionState,
  getDeviceId,
  normalizeSessionState,
  postVaultMessage,
  preserveDraftState,
  pushRemoteSessionState,
  readPreservedDraftState,
  readSessionState,
  remoteContentIdleAfterPolls,
  remoteContentIdlePollMs,
  remoteContentPollMs,
  remoteSessionPollMs,
  sessionStateKey,
  vaultMessageTypes,
  writeDraftState,
  writeSessionState
} from "../features/clipboard/vault-sync";

function clipboardTitle(id) {
  return id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

function clipboardDefaultName(id) {
  return `Clipboard ${clipboardTitle(id)}`;
}

function shortFormat(format) {
  if (format === "Plain text") return "TXT";
  if (format === "JavaScript") return "JS";
  return format;
}

export default function ClipboardPage({ clipboardId, initialHistory = false, initialSettings = false }) {
  const { theme, isDark, setTheme } = useTheme();
  const fileRef = useRef(null);
  const searchRef = useRef(null);
  const sessionIdRef = useRef(createSessionId());
  const deviceIdRef = useRef(null);
  const channelRef = useRef(null);
  const latestDraftRef = useRef(null);
  const hasUnsavedRef = useRef(false);
  const lastRemoteSessionAtRef = useRef(0);
  const remoteSessionFailuresRef = useRef(0);
  const remoteContentFailuresRef = useRef(0);
  // Absorb any #k= zero-knowledge key from the address bar immediately before remote sync runs.
  const [linkKey] = useState(() => absorbLinkKeyFromAddress(clipboardId));
  const [initialState] = useState(() => hydrateClipboard(clipboardId));
  const [clips, setClips] = useState(initialState.clips);
  const [selectedId, setSelectedId] = useState(initialState.selectedId);
  const [draftTitle, setDraftTitle] = useState(initialState.draftTitle);
  const [draftContent, setDraftContent] = useState(initialState.draftContent);
  const [format, setFormat] = useState(initialState.format);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("Newest");
  const [filter, setFilter] = useState("All types");
  const [toast, setToast] = useState("");
  const [toastTone, setToastTone] = useState("success");
  const [error, setError] = useState(() => {
    const warningCount = Number(new URLSearchParams(window.location.search).get("importWarnings")) || 0;
    if (warningCount) {
      return `Clipboard created, but ${warningCount} file${warningCount === 1 ? "" : "s"} could not be imported.`;
    }
    return initialState.error;
  });
  const [locked, setLocked] = useState(initialState.locked);
  const [protection, setProtection] = useState(initialState.protection);
  const [passwordInput, setPasswordInput] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [passwordAcknowledged, setPasswordAcknowledged] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(Boolean(initialSettings));
  const [pairOpen, setPairOpen] = useState(false);
  const [livePairing, setLivePairing] = useState({ status: "idle", code: "", expiresAt: 0, error: "" });
  const [pairRevealed, setPairRevealed] = useState(false);
  const [uploads, setUploads] = useState([]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [viewing, setViewing] = useState(null);
  const fileUsage = useMemo(() => {
    const live = clips.flatMap((clip) => clip.attachments ?? []).filter((attachment) => !isExpired(attachment));
    return { count: live.length, bytes: live.reduce((total, attachment) => total + attachment.size, 0) };
  }, [clips]);
  const latestRef = useRef({});
  const [cryptoKey, setCryptoKey] = useState(null);
  const [syncStatus, setSyncStatus] = useState(initialState.freshLocal ? "Local ready" : "All changes saved");
  const [cloudReady, setCloudReady] = useState(false);
  const [activeSection, setActiveSection] = useState(() => (initialHistory ? "history" : initialSettings ? "tools" : "editor"));
  const [storageUsage, setStorageUsage] = useState(() => storageUsageBytes());
  const [contentVersion, setContentVersion] = useState(() => initialState.contentVersion ?? 1);
  const [draftBaseVersion, setDraftBaseVersion] = useState(() => initialState.contentVersion ?? 1);
  // Saves run one at a time, each starting from the version the previous one produced.
  const baseVersionRef = useRef(initialState.contentVersion ?? 1);
  const saveChainRef = useRef(Promise.resolve());
  useEffect(() => {
    baseVersionRef.current = draftBaseVersion;
  }, [draftBaseVersion]);
  // Sharing: who may edit (a view-only lock needs a token this device may not hold), and which
  // devices are open. `readOnly` gates every way of changing the clipboard below.
  const share = useShareState(clipboardId);
  const readOnly = share.locked && !share.canEdit;
  const readOnlyRef = useRef(readOnly);
  const selectedIdRef = useRef(selectedId);
  const formatPinnedRef = useRef("");
  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);
  const devicePresence = useDevices(clipboardId, { enabled: true, detached: share.detached, writeToken: share.token });
  useEffect(() => {
    void takeTokenFromAddress(clipboardId);
  }, [clipboardId]);
  const [lastSavedAt, setLastSavedAt] = useState(() => initialState.lastSavedAt ?? initialState.localUpdatedAt ?? nowIso());
  const [autosaveEnabled, setAutosaveEnabled] = useState(() => normalizeVaultSettings(initialState.settings).autosaveEnabled);
  const [lastEditedAt, setLastEditedAt] = useState("");
  const [saveConflict, setSaveConflict] = useState(null);
  const [preservedDraft, setPreservedDraft] = useState(() => readPreservedDraftState(clipboardId));
  const [boardDirty, setBoardDirty] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [detailsTab, setDetailsTab] = useState("details");
  const [importing, setImporting] = useState(false);
  const [clipboardName, setClipboardName] = useState(() => {
    try {
      return localStorage.getItem(`pastevault:name:${clipboardId}`) || clipboardDefaultName(clipboardId);
    } catch {
      return clipboardDefaultName(clipboardId);
    }
  });
  const [editingClipboardName, setEditingClipboardName] = useState(false);

  const selectedClip = useMemo(
    () => clips.find((clip) => clip.id === selectedId) ?? clips[0] ?? null,
    [clips, selectedId]
  );

  const stats = useMemo(() => ({
    bytes: textBytes(draftContent),
    characters: draftContent.length,
    lines: Math.max(1, draftContent.split(/\r?\n/).length)
  }), [draftContent]);

  const hasUnsavedChanges = useMemo(() => {
    if (boardDirty) return true;
    if (!selectedClip) return Boolean(draftTitle.trim() || draftContent.trim());
    return selectedClip.title !== draftTitle || selectedClip.content !== draftContent || selectedClip.format !== format;
  }, [boardDirty, draftContent, draftTitle, format, selectedClip]);

  const localDraft = useMemo(() => ({
    vaultId: clipboardId,
    localContent: {
      payload: { clips, selectedId: selectedClip?.id ?? null },
      selectedId: selectedClip?.id ?? null,
      title: draftTitle,
      content: draftContent,
      format
    },
    baseVersion: draftBaseVersion,
    hasUnsavedChanges,
    lastSavedAt,
    lastEditedAt: lastEditedAt || nowIso()
  }), [clipboardId, clips, draftBaseVersion, draftContent, draftTitle, format, hasUnsavedChanges, lastEditedAt, lastSavedAt, selectedClip?.id]);

  const payload = useMemo(() => ({ clips, selectedId: selectedClip?.id ?? null }), [clips, selectedClip?.id]);
  const startupSyncRef = useRef({
    freshLocal: initialState.freshLocal,
    localUpdatedAt: initialState.localUpdatedAt,
    contentVersion: initialState.contentVersion ?? 1,
    payload,
    protection
  });

  const showToast = useCallback((message, tone = "success") => {
    setToast(message);
    setToastTone(tone);
    window.clearTimeout(window.__pastevaultToast);
    window.__pastevaultToast = window.setTimeout(() => setToast(""), 3200);
  }, []);

  const preserveCurrentDraft = useCallback(() => {
    if (!latestDraftRef.current) return;
    preserveDraftState(clipboardId, latestDraftRef.current);
    setPreservedDraft(readPreservedDraftState(clipboardId));
  }, [clipboardId]);

  const publishSessionState = useCallback((patch = {}) => {
    if (!deviceIdRef.current) {
      deviceIdRef.current = getDeviceId();
    }

    const state = {
      vaultId: clipboardId,
      sessionId: sessionIdRef.current,
      deviceId: deviceIdRef.current,
      theme,
      viewMode: activeSection,
      selectedTab: detailsTab,
      isLocked: locked,
      ...patch,
      editorSettings: {
        format,
        sidebarCollapsed,
        autosaveEnabled,
        ...(patch.editorSettings ?? {})
      },
      updatedAt: nowIso()
    };

    const normalized = writeSessionState(clipboardId, state);
    if (!normalized) return;
    postVaultMessage(channelRef.current, {
      type: vaultMessageTypes.sessionState,
      state: normalized
    });
    void pushRemoteSessionState(clipboardId, normalized).catch(() => {});
  }, [activeSection, autosaveEnabled, clipboardId, detailsTab, format, locked, sidebarCollapsed, theme]);

  const applyRemoteSessionState = useCallback((incoming) => {
    const state = normalizeSessionState(incoming, clipboardId);
    if (!state || state.sessionId === sessionIdRef.current) return;
    const updatedAt = new Date(state.updatedAt).getTime();
    if (Number.isFinite(updatedAt) && updatedAt <= lastRemoteSessionAtRef.current) return;
    if (Number.isFinite(updatedAt)) {
      lastRemoteSessionAtRef.current = updatedAt;
    }

    if (state.theme && state.theme !== theme) {
      setTheme(state.theme);
    }
    if (state.viewMode && state.viewMode !== activeSection) {
      setActiveSection(state.viewMode);
    }
    if (state.selectedTab && state.selectedTab !== detailsTab) {
      setDetailsTab(state.selectedTab);
    }
    if (typeof state.editorSettings.sidebarCollapsed === "boolean") {
      setSidebarCollapsed(state.editorSettings.sidebarCollapsed);
    }
    if (typeof state.editorSettings.autosaveEnabled === "boolean") {
      setAutosaveEnabled(state.editorSettings.autosaveEnabled);
      setSyncStatus(state.editorSettings.autosaveEnabled ? (hasUnsavedRef.current ? "Saving..." : "Autosave on") : (hasUnsavedRef.current ? "Unsaved changes" : "Autosave off"));
    }
  }, [activeSection, clipboardId, detailsTab, setTheme, theme]);

  const applyRecordToState = useCallback((record, status = "Clipboard updated") => {
    const normalizedVersion = recordContentVersion(record);
    const settings = normalizeVaultSettings(record.settings);
    setContentVersion(normalizedVersion);
    setDraftBaseVersion(normalizedVersion);
    setLastSavedAt(record.lastSavedAt ?? record.updatedAt ?? nowIso());
    setAutosaveEnabled(settings.autosaveEnabled);
    setCloudReady(status.toLowerCase().includes("cloud"));
    setSaveConflict(null);
    setBoardDirty(false);

    if (record.protection) {
      setProtection(record.protection);
      setLocked(true);
      setCryptoKey(null);
      setPasswordOpen(false);
      setClips([]);
      setSelectedId(null);
      setDraftTitle("");
      setDraftContent("");
      setFormat("JSON");
      setSyncStatus(status);
      clearDraftState(clipboardId, sessionIdRef.current);
      return;
    }

    const normalizedClips = record.payload.clips.map(normalizeClip).filter(Boolean);
    const nextSelected = normalizedClips.find((clip) => clip.id === record.payload.selectedId) ?? normalizedClips[0] ?? null;
    setProtection(null);
    setLocked(false);
    setCryptoKey(null);
    setClips(normalizedClips);
    setSelectedId(nextSelected?.id ?? null);
    setDraftTitle(nextSelected?.title ?? "");
    setDraftContent(nextSelected?.content ?? "");
    setFormat(nextSelected?.format ?? "JSON");
    setStorageUsage(storageUsageBytes());
    setSyncStatus(status);
    clearDraftState(clipboardId, sessionIdRef.current);
  }, [clipboardId]);

  const handleRemoteSaveError = useCallback((remoteError, baseVersion) => {
    if (remoteError?.status === 409) {
      const currentVersion = Number(remoteError.body?.currentVersion) || baseVersion + 1;
      setSaveConflict({
        baseVersion,
        currentVersion,
        detectedAt: nowIso()
      });
      setSyncStatus("Conflict: remote version changed");
      setError("This vault changed on another device before hosted sync finished. Your local draft is preserved.");
      preserveCurrentDraft();
      showToast("Remote conflict detected. Review before overwriting.", "error");
      return;
    }
    if (remoteError?.status === 403 && remoteError.body?.reason === "read_only") {
      // Someone made the link view-only. Learn the new lock, and keep the work on this device.
      void fetchRemoteRecord(clipboardId).catch(() => {});
      setSyncStatus("Saved on this device only (view-only)");
      setError("This clipboard is now view-only, so your latest changes were saved on this device only.");
      return;
    }
    if (remoteError?.detached) {
      setSyncStatus("Disconnected from the other devices");
      return;
    }
    setSyncStatus("Offline, saved locally");
  }, [clipboardId, preserveCurrentDraft, showToast]);

  const persistPayloadNow = useCallback(async (nextPayload, nextProtection = protection, nextKey = cryptoKey, options = {}) => {
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return false;
    }
    try {
      const currentRecord = loadRecord(clipboardId);
      const currentVersion = recordContentVersion(currentRecord);
      const requestedBase = Number(options.baseVersion ?? draftBaseVersion) || 1;
      // A save queued behind another carries a stale base; the ref has the version the last save wrote.
      const baseVersion = options.force ? requestedBase : Math.max(requestedBase, baseVersionRef.current);

      if (!options.force && currentVersion > baseVersion) {
        const conflict = {
          baseVersion,
          currentVersion,
          detectedAt: nowIso()
        };
        setSaveConflict(conflict);
        setSyncStatus("Conflict: reload latest before saving");
        setError("This vault changed elsewhere. Reload latest or force save after reviewing your local draft.");
        preserveCurrentDraft();
        showToast("This vault changed elsewhere. Review before overwriting.", "error");
        return false;
      }

      let versionSource = currentRecord;
      try {
        const remoteRecord = await fetchRemoteRecord(clipboardId);
        const remoteVersion = recordContentVersion(remoteRecord);
        if (remoteRecord && remoteVersion > baseVersion && !options.force) {
          const conflict = {
            baseVersion,
            currentVersion: remoteVersion,
            detectedAt: nowIso()
          };
          setSaveConflict(conflict);
          setSyncStatus("Conflict: reload latest before saving");
          setError("This vault changed on another device. Reload latest or force save after reviewing your local draft.");
          preserveCurrentDraft();
          showToast("This vault changed on another device. Review before overwriting.", "error");
          return false;
        }
        if (remoteRecord && remoteVersion > currentVersion) {
          versionSource = remoteRecord;
        }
      } catch {
        // Remote storage is optional; local-first saving still works offline.
        setCloudReady(false);
      }

      setSyncStatus("Saving...");
      const timestamp = nowIso();
      const nextVersion = nextContentVersion(versionSource, baseVersion);
      const settings = normalizeVaultSettings({
        autosaveEnabled,
        ...(options.settings ?? {})
      });
      const metadata = {
        contentVersion: nextVersion,
        updatedAt: timestamp,
        lastSavedAt: timestamp,
        settings
      };
      let savedRecord;

      if (nextProtection) {
        if (!nextKey) {
          setError("Unlock this clipboard before saving protected changes.");
          return false;
        }
        savedRecord = {
          version: appVersion,
          id: clipboardId,
          ...metadata,
          protection: nextProtection,
          encryptedPayload: await encryptValue(nextPayload, nextKey)
        };
      } else {
        savedRecord = {
          version: appVersion,
          id: clipboardId,
          ...metadata,
          protection: null,
          payload: nextPayload
        };
      }

      saveRecord(clipboardId, savedRecord);
      baseVersionRef.current = nextVersion;
      setContentVersion(nextVersion);
      setDraftBaseVersion(nextVersion);
      setLastSavedAt(timestamp);
      setAutosaveEnabled(settings.autosaveEnabled);
      setSaveConflict(null);
      setError("");
      setBoardDirty(false);
      setCloudReady(false);
      setSyncStatus("Saved locally");
      clearDraftState(clipboardId, sessionIdRef.current);
      postVaultMessage(channelRef.current, {
        type: vaultMessageTypes.contentSaved,
        record: savedRecord,
        sessionId: sessionIdRef.current
      });

      const remoteSave = nextProtection
        ? pushRemoteRecord(clipboardId, savedRecord, { baseVersion, force: options.force })
        : buildLinkSyncRecord(clipboardId, nextPayload, metadata)
          .then((syncRecord) => pushRemoteRecord(clipboardId, syncRecord, { baseVersion, force: options.force }));
      const handleRemoteSaved = () => {
        setCloudReady(true);
        setSyncStatus("Hosted sync saved");
      };
      const handleRemoteFailed = (remoteError) => {
        setCloudReady(false);
        handleRemoteSaveError(remoteError, baseVersion);
      };

      if (options.awaitRemote) {
        try {
          await remoteSave;
          handleRemoteSaved();
        } catch (remoteError) {
          handleRemoteFailed(remoteError);
          return false;
        }
      } else {
        void remoteSave.then(handleRemoteSaved).catch(handleRemoteFailed);
      }
      setStorageUsage(storageUsageBytes());
      return true;
    } catch (saveError) {
      const isQuotaError = saveError instanceof DOMException && saveError.name === "QuotaExceededError";
      setError(isQuotaError ? "Browser storage is full. Export or delete clips before saving more." : "PasteVault could not save this clipboard.");
      setSyncStatus("Error");
      return false;
    }
  }, [autosaveEnabled, clipboardId, cryptoKey, draftBaseVersion, handleRemoteSaveError, preserveCurrentDraft, protection, showToast]);

  const persistPayload = useCallback((...args) => {
    const run = saveChainRef.current.then(() => persistPayloadNow(...args));
    saveChainRef.current = run.catch(() => {});
    return run;
  }, [persistPayloadNow]);

  const replaceClips = useCallback(async (nextClips, nextSelectedId, options = {}) => {
    const safeSelectedId = nextClips.some((clip) => clip.id === nextSelectedId) ? nextSelectedId : nextClips[0]?.id ?? null;
    const nextSelected = nextClips.find((clip) => clip.id === safeSelectedId) ?? null;
    const shouldPersist = autosaveEnabled || options.persist || options.force;
    // Whatever commits next (a queued upload, say) starts from these clips, before React re-renders.
    const adopt = () => {
      latestRef.current = { ...latestRef.current, clips: nextClips, selectedClip: nextSelected };
    };

    if (!shouldPersist) {
      adopt();
      setClips(nextClips);
      setSelectedId(safeSelectedId);
      setDraftTitle(nextSelected?.title ?? "");
      setDraftContent(nextSelected?.content ?? "");
      setFormat(nextSelected?.format ?? "JSON");
      setBoardDirty(true);
      setLastEditedAt(nowIso());
      setSyncStatus("Unsaved changes");
      return true;
    }

    const didPersist = await persistPayload({ clips: nextClips, selectedId: safeSelectedId }, protection, cryptoKey, options);
    if (!didPersist) return false;
    adopt();
    setClips(nextClips);
    setSelectedId(safeSelectedId);
    setDraftTitle(nextSelected?.title ?? "");
    setDraftContent(nextSelected?.content ?? "");
    setFormat(nextSelected?.format ?? "JSON");
    return true;
  }, [autosaveEnabled, cryptoKey, persistPayload, protection]);

  const remoteRecordToLocalRecord = useCallback(async (remote) => {
    const remoteVersion = recordContentVersion(remote);
    if (remote.sync?.mode === "link" || remote.sync?.mode === "key") {
      const remotePayload = normalizeClipboardPayload(await decryptLinkSyncRecord(remote, linkKey));
      return {
        version: appVersion,
        id: clipboardId,
        contentVersion: remoteVersion,
        updatedAt: remote.updatedAt ?? nowIso(),
        lastSavedAt: remote.lastSavedAt ?? remote.updatedAt ?? nowIso(),
        settings: normalizeVaultSettings(remote.settings),
        protection: null,
        payload: remotePayload
      };
    }
    return normalizeRecord(remote, clipboardId);
  }, [clipboardId, linkKey]);

  const handleExternalSavedRecord = useCallback((externalRecord, status = "Synced from another session") => {
    const record = normalizeRecord(externalRecord, clipboardId);
    const incomingVersion = recordContentVersion(record);
    if (incomingVersion <= contentVersion) return;

    if (hasUnsavedChanges) {
      setSaveConflict({
        baseVersion: draftBaseVersion,
        currentVersion: incomingVersion,
        detectedAt: nowIso()
      });
      setSyncStatus("External changes available");
      preserveCurrentDraft();
      showToast("Another session saved this vault. Save is paused until you review.", "error");
      return;
    }

    applyRecordToState(record, status);
    showToast(status);
  }, [applyRecordToState, clipboardId, contentVersion, draftBaseVersion, hasUnsavedChanges, preserveCurrentDraft, showToast]);

  useEffect(() => {
    let active = true;
    async function syncRemoteClipboard() {
      try {
        const remote = await fetchRemoteRecord(clipboardId);
        if (!active || !remote) return;
        const startup = startupSyncRef.current;
        const remoteUpdatedAt = new Date(remote.updatedAt || 0).getTime();
        const localUpdatedAt = new Date(startup.localUpdatedAt || 0).getTime();
        const remoteVersion = recordContentVersion(remote);
        if (!startup.freshLocal && remoteVersion <= startup.contentVersion && remoteUpdatedAt <= localUpdatedAt) return;

        const localRecord = await remoteRecordToLocalRecord(remote);
        saveRecord(clipboardId, localRecord);
        if (!active) return;
        applyRecordToState(localRecord, localRecord.protection ? "Hosted sync locked" : "Hosted sync loaded");
      } catch (syncError) {
        if (active) {
          setCloudReady(false);
          if (syncError?.code === "missing-key") {
            setSyncStatus("Missing link key");
            setError("This clipboard needs its full link (including #k=…) or a Pair code to decrypt.");
          } else {
            setSyncStatus("Saved locally - hosted sync unavailable");
          }
        }
      }
    }
    void syncRemoteClipboard();
    return () => { active = false; };
  }, [applyRecordToState, clipboardId, remoteRecordToLocalRecord]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (!event.newValue) return;
      if (event.key === storageKey(clipboardId)) {
        try {
          handleExternalSavedRecord(JSON.parse(event.newValue), "Synced from another tab");
        } catch {
          setSyncStatus("External sync failed");
        }
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [clipboardId, handleExternalSavedRecord]);

  useEffect(() => {
    deviceIdRef.current = getDeviceId();
    const channel = createVaultChannel(clipboardId);
    channelRef.current = channel;

    const handleChannelMessage = (event) => {
      if (event.data?.type === vaultMessageTypes.sessionState) {
        applyRemoteSessionState(event.data.state);
      }
      if (event.data?.type === vaultMessageTypes.contentSaved && event.data.sessionId !== sessionIdRef.current) {
        handleExternalSavedRecord(event.data.record, "Synced from another session");
      }
    };

    const handleSessionStorage = (event) => {
      if (event.key !== sessionStateKey(clipboardId) || !event.newValue) return;
      try {
        applyRemoteSessionState(JSON.parse(event.newValue));
      } catch {
        // Ignore malformed peer session state. Content state is stored separately.
      }
    };

    channel?.addEventListener("message", handleChannelMessage);
    window.addEventListener("storage", handleSessionStorage);

    const existingSession = readSessionState(clipboardId);
    const initialSessionTimer = existingSession
      ? window.setTimeout(() => applyRemoteSessionState(existingSession), 0)
      : null;

    return () => {
      if (initialSessionTimer) {
        window.clearTimeout(initialSessionTimer);
      }
      channel?.removeEventListener("message", handleChannelMessage);
      channel?.close();
      if (channelRef.current === channel) {
        channelRef.current = null;
      }
      window.removeEventListener("storage", handleSessionStorage);
    };
  }, [applyRemoteSessionState, clipboardId, handleExternalSavedRecord]);

  useEffect(() => {
    let active = true;
    async function pollRemoteSession() {
      if (!active || document.hidden) return;
      try {
        const state = await fetchRemoteSessionState(clipboardId);
        if (active && state) {
          applyRemoteSessionState(state);
        }
        remoteSessionFailuresRef.current = 0;
      } catch {
        remoteSessionFailuresRef.current = Math.min(remoteSessionFailuresRef.current + 1, 5);
        // Realtime UI state is best-effort without cloud storage.
      }
    }

    let timer = 0;
    const schedule = () => {
      const delay = remoteSessionPollMs * (remoteSessionFailuresRef.current + 1);
      timer = window.setTimeout(async () => {
        await pollRemoteSession();
        if (active) schedule();
      }, delay);
    };
    void pollRemoteSession().finally(() => {
      if (active) schedule();
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [applyRemoteSessionState, clipboardId]);

  useEffect(() => {
    let active = true;
    let unchangedPolls = 0;
    let timer = 0;
    let running = false;

    async function pollRemoteContent() {
      if (!active || running || document.hidden) return;
      running = true;
      try {
        const remote = await fetchRemoteRecord(clipboardId, { knownVersion: contentVersion });
        remoteContentFailuresRef.current = 0;
        if (!active || !remote) return;
        if (remote === remoteNotModified || recordContentVersion(remote) <= contentVersion) {
          unchangedPolls += 1;
          return;
        }
        unchangedPolls = 0;
        const localRecord = await remoteRecordToLocalRecord(remote);
        if (!active) return;
        handleExternalSavedRecord(localRecord, "Synced from cloud");
      } catch {
        remoteContentFailuresRef.current = Math.min(remoteContentFailuresRef.current + 1, 5);
        if (active && !hasUnsavedRef.current) {
          setSyncStatus("Saved locally - cloud unavailable");
        }
        // Content still remains local-first when hosted sync is unavailable.
      } finally {
        running = false;
      }
    }

    const schedule = () => {
      window.clearTimeout(timer);
      const base = unchangedPolls >= remoteContentIdleAfterPolls ? remoteContentIdlePollMs : remoteContentPollMs;
      const delay = base * (remoteContentFailuresRef.current + 1);
      timer = window.setTimeout(async () => {
        await pollRemoteContent();
        if (active) schedule();
      }, delay);
    };

    // Catch up immediately when the user comes back to this device.
    const refreshNow = () => {
      if (!active || document.hidden) return;
      unchangedPolls = 0;
      remoteContentFailuresRef.current = 0;
      void pollRemoteContent().finally(() => {
        if (active) schedule();
      });
    };
    document.addEventListener("visibilitychange", refreshNow);
    window.addEventListener("focus", refreshNow);
    window.addEventListener("online", refreshNow);

    schedule();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshNow);
      window.removeEventListener("focus", refreshNow);
      window.removeEventListener("online", refreshNow);
    };
  }, [clipboardId, contentVersion, handleExternalSavedRecord, remoteRecordToLocalRecord]);

  useEffect(() => {
    if (!passwordOpen) return undefined;
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setPasswordOpen(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [passwordOpen]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    latestDraftRef.current = localDraft;
    hasUnsavedRef.current = hasUnsavedChanges;
    if (hasUnsavedChanges) {
      writeDraftState(clipboardId, sessionIdRef.current, localDraft);
    } else {
      clearDraftState(clipboardId, sessionIdRef.current);
    }
  }, [clipboardId, hasUnsavedChanges, localDraft]);

  const updateDraftContent = useCallback((value) => {
    if (readOnlyRef.current) return;
    setDraftContent(value);
    // The format follows the text until someone picks one by hand for this clip.
    if (formatPinnedRef.current !== (selectedIdRef.current ?? "new") && value.trim()) {
      setFormat(detectFormat(value));
    }
    setLastEditedAt(nowIso());
    setSyncStatus(autosaveEnabled ? "Saving..." : "Unsaved changes");
    setError("");
  }, [autosaveEnabled]);

  const updateDraftFormat = useCallback((value) => {
    if (readOnlyRef.current) return;
    formatPinnedRef.current = selectedIdRef.current ?? "new";
    setFormat(value);
    setLastEditedAt(nowIso());
    setSyncStatus(autosaveEnabled ? "Saving..." : "Unsaved changes");
    setError("");
  }, [autosaveEnabled]);

  const updateDraftTitle = useCallback((value) => {
    if (readOnlyRef.current) return;
    setDraftTitle(value);
    setLastEditedAt(nowIso());
    setSyncStatus(autosaveEnabled ? "Saving..." : "Unsaved changes");
    setError("");
  }, [autosaveEnabled]);

  const selectClip = useCallback((clipId) => {
    const clip = clips.find((item) => item.id === clipId);
    if (!clip) return;
    setSelectedId(clip.id);
    setDraftTitle(clip.title);
    setDraftContent(clip.content);
    setFormat(clip.format);
    setActiveSection("editor");
    publishSessionState({ viewMode: "editor" });
    setError("");
  }, [clips, publishSessionState]);

  const handleSave = useCallback(async (options = {}) => {
    // A clip that only carries files has no text to validate.
    const filesOnly = !draftContent.trim() && (selectedClip?.attachments?.length ?? 0) > 0;
    const validation = filesOnly ? "" : validateContent(draftContent);
    if (validation) {
      setError(validation);
      setSyncStatus("Error");
      if (!options.silent) {
        showToast(validation, "error");
      }
      return false;
    }

    const timestamp = nowIso();
    const savedFormat = resolveFormat(draftContent, format);
    if (savedFormat !== format) setFormat(savedFormat);
    const nextClip = selectedClip
      ? { ...selectedClip, title: draftTitle.trim() || inferTitle(draftContent, savedFormat), content: draftContent, format: savedFormat, updatedAt: timestamp }
      : createClip({ title: draftTitle, content: draftContent, format: savedFormat, pinned: clips.length === 0 });
    const nextClips = selectedClip
      ? clips.map((clip) => (clip.id === selectedClip.id ? nextClip : clip))
      : [nextClip, ...clips];
    const didSave = await replaceClips(nextClips, nextClip.id, { ...options, persist: true });
    if (!didSave) return false;
    setError("");
    if (!options.silent) {
      showToast("Clip saved");
    }
    return true;
  }, [clips, draftContent, draftTitle, format, replaceClips, selectedClip, showToast]);

  const handleThemeToggle = useCallback(() => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    publishSessionState({ theme: nextTheme });
  }, [publishSessionState, setTheme, theme]);

  const handleSectionChange = useCallback((section) => {
    setActiveSection(section);
    publishSessionState({ viewMode: section });
  }, [publishSessionState]);

  const handleDetailsTabChange = useCallback((tab) => {
    setDetailsTab(tab);
    publishSessionState({ selectedTab: tab });
  }, [publishSessionState]);

  const handleSidebarCollapsedChange = useCallback((collapsed) => {
    setSidebarCollapsed(collapsed);
    publishSessionState({ editorSettings: { sidebarCollapsed: collapsed } });
  }, [publishSessionState]);

  const handleAutosaveToggle = useCallback(() => {
    if (readOnlyRef.current) return;
    const nextAutosave = !autosaveEnabled;
    setAutosaveEnabled(nextAutosave);
    setSyncStatus(nextAutosave ? (hasUnsavedChanges ? "Saving..." : "Autosave on") : (hasUnsavedChanges ? "Unsaved changes" : "Autosave off"));
    publishSessionState({ editorSettings: { autosaveEnabled: nextAutosave } });

    try {
      const record = loadRecord(clipboardId);
      const settingsRecord = {
        ...record,
        settings: normalizeVaultSettings({ ...record.settings, autosaveEnabled: nextAutosave })
      };
      saveRecord(clipboardId, settingsRecord);
      const settingsBaseVersion = recordContentVersion(settingsRecord);
      if (settingsRecord.protection || settingsRecord.sync) {
        void pushRemoteRecord(clipboardId, settingsRecord, { baseVersion: settingsBaseVersion }).catch(() => {});
      } else if (settingsRecord.payload) {
        void buildLinkSyncRecord(clipboardId, settingsRecord.payload, settingsRecord)
          .then((syncRecord) => pushRemoteRecord(clipboardId, syncRecord, { baseVersion: settingsBaseVersion }))
          .catch(() => {});
      }
    } catch {
      // The session state still syncs live; the next content save will persist the setting.
    }
  }, [autosaveEnabled, clipboardId, hasUnsavedChanges, publishSessionState]);

  const handleReloadLatest = useCallback(() => {
    if (hasUnsavedChanges && !saveConflict && !window.confirm("Discard local unsaved changes and reload the latest saved vault content?")) {
      return;
    }
    if (hasUnsavedChanges) {
      preserveCurrentDraft();
    }
    try {
      const record = loadRecord(clipboardId);
      applyRecordToState(record, "Reloaded latest saved content");
      showToast("Reloaded latest saved content");
    } catch {
      setError("PasteVault could not reload the latest saved content.");
      showToast("Could not reload latest content", "error");
    }
  }, [applyRecordToState, clipboardId, hasUnsavedChanges, preserveCurrentDraft, saveConflict, showToast]);

  const handleForceSave = useCallback(() => {
    preserveCurrentDraft();
    void handleSave({ force: true });
  }, [handleSave, preserveCurrentDraft]);

  const handleRestorePreservedDraft = useCallback(() => {
    if (!preservedDraft?.localContent) return;
    const draftPayload = preservedDraft.localContent.payload;
    const normalizedDraftPayload = Array.isArray(draftPayload?.clips)
      ? normalizeClipboardPayload(draftPayload)
      : { clips, selectedId: null };
    const normalizedClips = normalizedDraftPayload.clips;
    const draftSelectedId = typeof preservedDraft.localContent.selectedId === "string"
      ? preservedDraft.localContent.selectedId
      : normalizedDraftPayload.selectedId;
    const safeSelectedId = normalizedClips.some((clip) => clip.id === draftSelectedId)
      ? draftSelectedId
      : normalizedDraftPayload.selectedId;
    const nextSelected = safeSelectedId ? normalizedClips.find((clip) => clip.id === safeSelectedId) ?? null : null;
    const nextTitle = typeof preservedDraft.localContent.title === "string"
      ? preservedDraft.localContent.title
      : nextSelected?.title ?? "";
    const nextContent = typeof preservedDraft.localContent.content === "string"
      ? preservedDraft.localContent.content
      : nextSelected?.content ?? "";
    const nextFormat = typeof preservedDraft.localContent.format === "string"
      ? preservedDraft.localContent.format
      : nextSelected?.format ?? "Plain text";

    setClips(normalizedClips);
    setSelectedId(safeSelectedId);
    setDraftTitle(nextTitle);
    setDraftContent(nextContent);
    setFormat(nextFormat);
    setDraftBaseVersion(Number(preservedDraft.baseVersion) || draftBaseVersion);
    setBoardDirty(true);
    setSaveConflict(null);
    setLastEditedAt(nowIso());
    setActiveSection("editor");
    setSyncStatus("Recovered local draft");
    clearPreservedDraftState(clipboardId);
    setPreservedDraft(null);
    showToast("Recovered local draft");
  }, [clipboardId, clips, draftBaseVersion, preservedDraft, showToast]);

  const handleDismissPreservedDraft = useCallback(() => {
    clearPreservedDraftState(clipboardId);
    setPreservedDraft(null);
    showToast("Recovered draft dismissed");
  }, [clipboardId, showToast]);

  useEffect(() => {
    if (!autosaveEnabled || locked || !hasUnsavedChanges || saveConflict) return undefined;
    const timer = window.setTimeout(() => {
      void handleSave({ silent: true, baseVersion: draftBaseVersion });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [autosaveEnabled, draftBaseVersion, draftContent, draftTitle, format, handleSave, hasUnsavedChanges, locked, saveConflict]);

  useEffect(() => {
    const handleKeydown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void handleSave();
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "?" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const target = event.target;
        const typing = target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable], [role=dialog]");
        if (!typing) {
          event.preventDefault();
          setShortcutsOpen(true);
        }
      }
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [handleSave]);

  useEffect(() => {
    try {
      localStorage.setItem(`pastevault:name:${clipboardId}`, clipboardName || clipboardDefaultName(clipboardId));
    } catch {
      // Clipboard names are local UI labels. The clipboard ID remains the durable key.
    }
  }, [clipboardId, clipboardName]);

  const handleCopyLink = useCallback(async () => {
    try {
      if (!locked && !readOnlyRef.current && draftContent.trim()) {
        setSyncStatus("Saving link...");
        const didSync = await handleSave({ silent: true, awaitRemote: true });
        if (!didSync) {
          showToast("Save before sharing this link", "error");
          return;
        }
      }
      await copyText(buildViewLink(clipboardId));
      showToast(draftContent.trim() ? "Synced link copied" : "Clipboard link copied");
    } catch {
      setError("Could not copy the clipboard link.");
      showToast("Could not copy the clipboard link", "error");
    }
  }, [clipboardId, draftContent, handleSave, locked, showToast]);


  // --- Sharing, expiry and devices -------------------------------------------
  // A sharing change is a real save: it bumps the version so every open device picks it up on its
  // next poll, and it goes out through the same queue as content saves so the two never interleave.
  const pushSharingChange = useCallback((change = {}) => {
    const run = saveChainRef.current.then(async () => {
      const current = loadRecord(clipboardId);
      const baseVersion = Math.max(recordContentVersion(current), baseVersionRef.current);
      const nextVersion = baseVersion + 1;
      const timestamp = nowIso();
      const next = {
        ...current,
        contentVersion: nextVersion,
        updatedAt: timestamp,
        lastSavedAt: timestamp,
        settings: normalizeVaultSettings({ ...current.settings, ...(change.settings ?? {}) })
      };
      const outgoing = next.protection || next.sync
        ? next
        : await buildLinkSyncRecord(clipboardId, next.payload, next);
      await pushRemoteRecord(clipboardId, outgoing, {
        baseVersion,
        ...(change.writeLockHash !== undefined ? { writeLockHash: change.writeLockHash } : {})
      });
      saveRecord(clipboardId, next);
      baseVersionRef.current = nextVersion;
      setContentVersion(nextVersion);
      setDraftBaseVersion(nextVersion);
      setLastSavedAt(timestamp);
      return next;
    });
    saveChainRef.current = run.catch(() => {});
    return run;
  }, [clipboardId]);

  const [sharingBusy, setSharingBusy] = useState(false);
  const runSharingChange = useCallback(async (task, failure) => {
    setSharingBusy(true);
    try {
      return await task();
    } catch (changeError) {
      showToast(changeError?.status === 403 ? "Only a device with the edit link can change this." : failure, "error");
      return null;
    } finally {
      setSharingBusy(false);
    }
  }, [showToast]);

  const handleEnableViewOnly = useCallback(() => runSharingChange(async () => {
    const token = createWriteToken();
    await pushSharingChange({ writeLockHash: await hashWriteToken(token) });
    await rememberToken(clipboardId, token);
    try {
      await copyText(buildEditLink(clipboardId, token));
      showToast("Link is view-only. Edit link copied; keep it somewhere safe.");
    } catch {
      showToast("Link is view-only. Copy the edit link from Details.");
    }
  }, "Could not make the link view-only"), [clipboardId, pushSharingChange, runSharingChange, showToast]);

  const handleDisableViewOnly = useCallback(() => runSharingChange(async () => {
    await pushSharingChange({ writeLockHash: "" });
    forgetToken(clipboardId);
    showToast("Anyone with the link can edit again");
  }, "Could not turn view-only off"), [clipboardId, pushSharingChange, runSharingChange, showToast]);

  const handleResetEditLink = useCallback(() => runSharingChange(async () => {
    const token = createWriteToken();
    await pushSharingChange({ writeLockHash: await hashWriteToken(token) });
    await rememberToken(clipboardId, token);
    try {
      await copyText(buildEditLink(clipboardId, token));
      showToast("New edit link copied. The old one no longer works.");
    } catch {
      showToast("New edit link created. The old one no longer works.");
    }
  }, "Could not create a new edit link"), [clipboardId, pushSharingChange, runSharingChange, showToast]);

  const handleCopyViewLink = useCallback(async () => {
    try {
      await copyText(buildViewLink(clipboardId));
      showToast(share.locked ? "View-only link copied" : "Clipboard link copied");
    } catch {
      showToast("Could not copy the link", "error");
    }
  }, [clipboardId, share.locked, showToast]);

  const handleCopyEditLink = useCallback(async () => {
    try {
      await copyText(buildEditLink(clipboardId, share.token));
      showToast("Edit link copied. Anyone with it can change this clipboard.");
    } catch {
      showToast("Could not copy the link", "error");
    }
  }, [clipboardId, share.token, showToast]);

  const { expireAfter, expiresAt } = useMemo(() => {
    const record = loadRecord(clipboardId);
    return {
      expireAfter: normalizeVaultSettings(record.settings).expireAfter,
      expiresAt: expiryTime(record.settings, record.lastSavedAt)
    };
    // The saved record changes whenever the version or save time does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipboardId, contentVersion, lastSavedAt]);

  // Counts down to the deadline so a clipboard that expires while open is cleared, not left on screen.
  useEffect(() => {
    if (!expiresAt) return undefined;
    const wait = Math.max(0, expiresAt - Date.now()) + 500;
    if (wait > 2 ** 31 - 1) return undefined;
    const timer = window.setTimeout(() => {
      if (clipboardExpiresAt(clipboardId) > Date.now()) return;
      try {
        applyRecordToState(loadRecord(clipboardId), "Clipboard expired");
      } finally {
        showToast("This clipboard reached its delete-after time and was cleared.");
      }
    }, wait);
    return () => window.clearTimeout(timer);
  }, [applyRecordToState, clipboardId, expiresAt, showToast]);

  const handleExpireChange = useCallback((value) => {
    if (readOnlyRef.current) return;
    void runSharingChange(async () => {
      const saved = await pushSharingChange({ settings: { expireAfter: value } });
      showToast(value === "never" ? "This clipboard will be kept until you delete it" : "Delete-after timer set");
      return saved;
    }, "Could not change the delete-after time");
  }, [pushSharingChange, runSharingChange, showToast]);

  const handleReconnect = useCallback(async () => {
    try {
      await devicePresence.reconnect();
      showToast("Reconnected. Syncing again.");
      window.location.reload();
    } catch {
      showToast("Could not reconnect right now", "error");
    }
  }, [devicePresence, showToast]);

  // --- Encrypted files -------------------------------------------------------
  // Always read the freshest state after awaits, because uploads take a while.
  useEffect(() => {
    latestRef.current = { clips, selectedClip, draftTitle, draftContent, format, hasUnsavedChanges };
  }, [clips, selectedClip, draftTitle, draftContent, format, hasUnsavedChanges]);

  // Uploads outlive renders (autosave may bump the version meanwhile), so commit through the latest save function.
  const replaceClipsRef = useRef(null);
  useEffect(() => {
    replaceClipsRef.current = replaceClips;
  }, [replaceClips]);

  const updateUpload = useCallback((key, patch) => {
    setUploads((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  // Applies a change to the selected clip's attachments without losing unsaved text in the editor.
  // Commits run one at a time, each on top of the one before, so two uploads finishing together keep both files.
  const commitAttachmentsNow = useCallback(async (change) => {
    const latest = latestRef.current;
    const snapshot = {
      clipId: latest.selectedClip?.id ?? null,
      title: latest.draftTitle,
      content: latest.draftContent,
      format: latest.format,
      dirty: latest.hasUnsavedChanges
    };
    let nextClips;
    let nextSelectedId;
    if (latest.selectedClip) {
      const attachments = normalizeAttachments(change(latest.selectedClip.attachments ?? []));
      nextClips = latest.clips.map((clip) => (
        clip.id === latest.selectedClip.id ? { ...clip, attachments, updatedAt: nowIso() } : clip
      ));
      nextSelectedId = latest.selectedClip.id;
    } else {
      const attachments = normalizeAttachments(change([]));
      if (!attachments.length) return true;
      const clip = createClip({ title: attachments[0].name, content: "", format: "Plain text" });
      nextClips = [{ ...clip, attachments }, ...latest.clips];
      nextSelectedId = clip.id;
    }
    const saved = await replaceClipsRef.current(nextClips, nextSelectedId, { persist: true, awaitRemote: true, silent: true });
    if (saved && snapshot.dirty && snapshot.clipId === nextSelectedId) {
      setDraftTitle(snapshot.title);
      setDraftContent(snapshot.content);
      setFormat(snapshot.format);
    }
    return saved;
  }, []);

  const attachChainRef = useRef(Promise.resolve());
  const commitAttachments = useCallback((change) => {
    const run = attachChainRef.current.then(() => commitAttachmentsNow(change));
    attachChainRef.current = run.catch(() => {});
    return run;
  }, [commitAttachmentsNow]);

  const attachFiles = useCallback(async (files) => {
    if (locked || !files.length) return;
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return;
    }
    const latest = latestRef.current;
    const pendingInClip = [...(latest.selectedClip?.attachments ?? [])];
    const pendingInBoard = latest.clips.flatMap((clip) => clip.attachments ?? []);
    const accepted = [];

    for (const file of files) {
      const problem = checkAttachable(file, pendingInClip, pendingInBoard);
      if (problem) {
        const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        setUploads((current) => [...current, { key, name: file.name || "Pasted file", error: problem }]);
        continue;
      }
      pendingInClip.push({ size: file.size });
      pendingInBoard.push({ size: file.size });
      accepted.push(file);
    }

    const finished = [];
    for (const file of accepted) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploads((current) => [...current, { key, name: file.name || "Pasted file", stage: "encrypting", progress: 0 }]);
      try {
        const attachment = await uploadAttachment({
          clipboardId,
          file,
          onStage: (stage, progress) => updateUpload(key, { stage, progress })
        });
        finished.push(attachment);
        setUploads((current) => current.filter((item) => item.key !== key));
      } catch (error) {
        // Only transfer failures are worth retrying; the file is kept on the row for that.
        updateUpload(key, { error: error.message || "Could not attach this file.", stage: undefined, file });
      }
    }

    if (!finished.length) return;
    const saved = await commitAttachments((existing) => [...existing, ...finished]);
    if (saved) {
      showToast(finished.length === 1 ? "File attached" : `${finished.length} files attached`);
    } else {
      finished.forEach((attachment) => deleteRemoteFile(clipboardId, attachment.fileId));
      showToast("Could not save the attachment to this clipboard", "error");
    }
  }, [clipboardId, commitAttachments, locked, showToast, updateUpload]);

  const retryUpload = useCallback((upload) => {
    setUploads((current) => current.filter((item) => item.key !== upload.key));
    if (upload.file) void attachFiles([upload.file]);
  }, [attachFiles]);

  const [downloadingAll, setDownloadingAll] = useState(false);
  const downloadAllAttachments = useCallback(async () => {
    const list = (latestRef.current.selectedClip?.attachments ?? []).filter((attachment) => !isExpired(attachment));
    if (list.length < 2) return;
    setDownloadingAll(true);
    try {
      const entries = await Promise.all(
        list.map(async (attachment) => ({ name: attachment.name, bytes: await downloadAttachment({ clipboardId, attachment }) }))
      );
      saveBytes(createZip(entries), `PasteVault files ${clipboardId}.zip`, "application/zip");
      showToast(`${entries.length} files saved`);
    } catch (error) {
      showToast(error.message || "Could not download these files", "error");
    } finally {
      setDownloadingAll(false);
    }
  }, [clipboardId, showToast]);

  const removeAttachment = useCallback(async (attachment) => {
    const saved = await commitAttachments((existing) => existing.filter((item) => item.id !== attachment.id));
    if (saved) {
      deleteRemoteFile(clipboardId, attachment.fileId);
      showToast("File removed");
    } else {
      showToast("Could not remove the file", "error");
    }
  }, [clipboardId, commitAttachments, showToast]);

  const downloadAttachmentFile = useCallback(async (attachment) => {
    try {
      const bytes = await downloadAttachment({ clipboardId, attachment });
      saveBytes(bytes, attachment.name);
    } catch (error) {
      showToast(error.message || "Could not download this file", "error");
    }
  }, [clipboardId, showToast]);

  // Paste first: a copied screenshot or file attaches from anywhere in the workspace.
  const attachFilesRef = useRef(attachFiles);
  useEffect(() => {
    attachFilesRef.current = attachFiles;
  }, [attachFiles]);
  useEffect(() => {
    if (locked) return undefined;
    const handlePaste = (event) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      const target = event.target;
      const isEditor = target?.getAttribute?.("aria-label") === "Clipboard content";
      const isField = ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName) || target?.isContentEditable;
      if (isField && !isEditor) return;
      // Real text on the clipboard still pastes as text.
      if (isEditor && event.clipboardData.getData("text/plain")) return;
      event.preventDefault();
      void attachFilesRef.current(files);
    };
    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [locked]);

  // Pairing hands out a link to this clipboard, so make sure the latest content is synced first.
  const prepareShare = useCallback(async () => {
    if (locked || readOnlyRef.current || !draftContent.trim()) return true;
    return Boolean(await handleSave({ silent: true, awaitRemote: true }));
  }, [draftContent, handleSave, locked]);

  // Keep a live 6-character pair code visible in the header so users don't have to hunt for it.
  const refreshLivePairing = useCallback(async () => {
    if (locked) return;
    setLivePairing((current) => ({ ...current, status: "loading", error: "" }));
    try {
      const result = await createPairingCode(clipboardId);
      setLivePairing({
        status: "ready",
        code: result.code,
        expiresAt: new Date(result.expiresAt).getTime(),
        error: ""
      });
    } catch (pairError) {
      setLivePairing({ status: "error", code: "", expiresAt: 0, error: pairError.message || "" });
    }
  }, [clipboardId, locked]);

  const initialPairRequestedRef = useRef(false);
  useEffect(() => {
    if (locked || initialPairRequestedRef.current) return;
    initialPairRequestedRef.current = true;
    void refreshLivePairing();
  }, [locked, refreshLivePairing]);

  useEffect(() => {
    if (livePairing.status !== "ready" || !livePairing.expiresAt) return undefined;
    const wait = Math.max(1000, livePairing.expiresAt - Date.now() + 500);
    if (wait > 2 ** 31 - 1) return undefined;
    const timer = window.setTimeout(() => {
      setLivePairing((current) => (current.status === "ready" ? { ...current, status: "expired" } : current));
    }, wait);
    return () => window.clearTimeout(timer);
  }, [livePairing.expiresAt, livePairing.status]);

  // Auto re-mask the pair code after 15s so it isn't left exposed during a screen share.
  useEffect(() => {
    if (!pairRevealed) return undefined;
    const timer = window.setTimeout(() => setPairRevealed(false), 15_000);
    return () => window.clearTimeout(timer);
  }, [pairRevealed]);

  const handleTogglePairRevealed = useCallback(() => {
    setPairRevealed((current) => !current);
  }, []);

  const handleCopyPairCode = useCallback(async () => {
    if (!livePairing.code) {
      setPairOpen(true);
      return;
    }
    try {
      if (!locked && !readOnlyRef.current && draftContent.trim()) {
        void handleSave({ silent: true });
      }
      await copyText(livePairing.code);
      showToast(
        pairRevealed
          ? `Pair code ${livePairing.code.slice(0, 3)} ${livePairing.code.slice(3)} copied`
          : "Pair code copied"
      );
    } catch {
      showToast("Could not copy the pair code", "error");
    }
  }, [draftContent, handleSave, livePairing.code, locked, pairRevealed, showToast]);

  const handleCopyId = useCallback(async () => {
    try {
      await copyText(clipboardId);
      showToast("Clipboard ID copied");
    } catch {
      setError("Could not copy the clipboard ID.");
      showToast("Could not copy the clipboard ID", "error");
    }
  }, [clipboardId, showToast]);

  const handleCopy = useCallback(async (value = draftContent) => {
    try {
      await copyText(value);
      showToast("Clip copied");
    } catch {
      setError("Browser clipboard write was blocked.");
      showToast("Browser clipboard write was blocked", "error");
    }
  }, [draftContent, showToast]);

  const handlePasteFromClipboard = useCallback(async () => {
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return;
    }
    try {
      const { files, text } = await readSystemClipboard();
      if (files.length) {
        void attachFilesRef.current(files);
        return;
      }
      if (!text.trim()) {
        showToast("Your clipboard is empty", "error");
        return;
      }
      updateDraftContent(text);
      setDraftTitle((current) => current || inferTitle(text, format));
      showToast("Pasted from clipboard");
    } catch {
      setError("Allow clipboard paste in your browser, or press Ctrl+V / ⌘V in the box.");
      showToast("Allow clipboard paste in your browser, or press Ctrl+V", "error");
    }
  }, [format, showToast, updateDraftContent]);

  // The Paste button on Tools, History and Details: paste, then show the editor with the text in it.
  const handlePasteAndOpen = useCallback(async () => {
    await handlePasteFromClipboard();
    handleSectionChange("editor");
  }, [handlePasteFromClipboard, handleSectionChange]);

  const handleFormat = useCallback(() => {
    if (format !== "JSON") {
      showToast("Formatting is available for JSON");
      return;
    }
    try {
      updateDraftContent(JSON.stringify(JSON.parse(draftContent), null, 2));
      showToast("JSON formatted");
    } catch (formatError) {
      setError(`Invalid JSON: ${formatError.message}`);
      showToast("Invalid JSON", "error");
    }
  }, [draftContent, format, showToast, updateDraftContent]);

  const handleRename = useCallback(async (value, inline = false) => {
    if (inline) {
      updateDraftTitle(value);
      return;
    }
    const nextTitle = window.prompt("Rename clip", draftTitle || selectedClip?.title || "Untitled");
    if (!nextTitle) return;
    setDraftTitle(nextTitle);
    if (selectedClip) {
      await replaceClips(clips.map((clip) => (clip.id === selectedClip.id ? { ...clip, title: nextTitle, updatedAt: nowIso() } : clip)), selectedClip.id);
      showToast("Clip renamed");
    }
  }, [clips, draftTitle, replaceClips, selectedClip, showToast, updateDraftTitle]);

  const handleDuplicate = useCallback(async () => {
    const duplicate = createClip({
      title: `${draftTitle || selectedClip?.title || "Untitled"} copy`,
      content: draftContent,
      format,
      tags: selectedClip?.tags ?? []
    });
    await replaceClips([duplicate, ...clips], duplicate.id);
    showToast("Clip duplicated");
  }, [clips, draftContent, draftTitle, format, replaceClips, selectedClip, showToast]);

  const handleNewClip = useCallback(() => {
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return;
    }
    setSelectedId(null);
    setDraftTitle("");
    setDraftContent("");
    setFormat("Plain text");
    setActiveSection("editor");
    publishSessionState({ viewMode: "editor" });
    setError("");
    setSyncStatus("Unsaved changes");
    showToast("New clip ready");
  }, [publishSessionState, showToast]);

  const handleCopyLatest = useCallback(async () => {
    const latest = [...clips].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
    if (!latest) {
      showToast("No clips to copy", "error");
      return;
    }
    await handleCopy(latest.content);
  }, [clips, handleCopy, showToast]);

  const handleDelete = useCallback(async () => {
    if (!selectedClip) {
      updateDraftContent("");
      showToast("Editor cleared");
      return;
    }
    const nextClips = clips.filter((clip) => clip.id !== selectedClip.id);
    const removedFiles = selectedClip.attachments ?? [];
    const deleted = await replaceClips(nextClips, nextClips[0]?.id ?? null);
    if (deleted) removedFiles.forEach((attachment) => deleteRemoteFile(clipboardId, attachment.fileId));
    showToast("Clip deleted");
  }, [clipboardId, clips, replaceClips, selectedClip, showToast, updateDraftContent]);

  const handleClear = useCallback(() => {
    updateDraftContent("");
    showToast("Content cleared");
  }, [showToast, updateDraftContent]);

  const handleImportFiles = useCallback(async (files) => {
    if (!files.length) return;
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return;
    }

    setImporting(true);
    setError("");
    let nextClips = [...clips];
    let selectedImportedId = null;
    let importedCount = 0;
    let totalBytes = 0;
    const failures = [];
    const accepted = files.slice(0, maxImportFiles);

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
          nextClips = mergeClipboardClips(nextClips, result.board.clips);
          selectedImportedId = result.board.selectedId;
          importedCount += result.board.clips.length;
          continue;
        }

        const duplicate = nextClips.some((clip) => clip.content === result.clip.content && clip.format === result.clip.format);
        if (duplicate) {
          failures.push(`${file.name}: duplicate content was skipped.`);
          continue;
        }

        nextClips = [result.clip, ...nextClips];
        selectedImportedId = result.clip.id;
        importedCount += 1;
      } catch (fileError) {
        failures.push(fileError.message);
      }
    }

    setImporting(false);
    if (!importedCount) {
      const message = failures.join(" ") || "No importable files were selected.";
      setError(message);
      showToast(message, "error");
      return;
    }

    const didImport = await replaceClips(nextClips, selectedImportedId ?? nextClips[0]?.id ?? null);
    if (!didImport) return;
    if (failures.length) {
      const message = `Imported ${importedCount} clip${importedCount === 1 ? "" : "s"}. ${failures.join(" ")}`;
      setError(message);
      showToast(`Imported ${importedCount}; ${failures.length} warning${failures.length === 1 ? "" : "s"}`, "error");
    } else {
      showToast(importedCount === 1 ? "Imported 1 clip" : `Imported ${importedCount} clips`);
    }
  }, [clips, replaceClips, showToast]);

  const handleToggleFlag = useCallback(async (flag, clip = selectedClip) => {
    if (!clip) return;
    await replaceClips(
      clips.map((item) => (item.id === clip.id ? { ...item, [flag]: !item[flag], updatedAt: nowIso() } : item)),
      clip.id
    );
    showToast(flag === "pinned" ? "Pinned state updated" : "Favorite state updated");
  }, [clips, replaceClips, selectedClip, showToast]);

  const handleBulkPin = useCallback(async (ids) => {
    const targets = clips.filter((clip) => ids.has(clip.id));
    if (!targets.length) return;
    const pin = targets.some((clip) => !clip.pinned);
    const saved = await replaceClips(
      clips.map((clip) => (ids.has(clip.id) ? { ...clip, pinned: pin, updatedAt: nowIso() } : clip)),
      selectedId
    );
    if (saved) showToast(`${targets.length} ${targets.length === 1 ? "clip" : "clips"} ${pin ? "pinned" : "unpinned"}`);
  }, [clips, replaceClips, selectedId, showToast]);

  const handleBulkExport = useCallback((ids) => {
    const targets = clips.filter((clip) => ids.has(clip.id));
    if (!targets.length) return;
    exportClipboard(clipboardId, { clips: targets, selectedId: targets[0].id });
    showToast(`${targets.length} ${targets.length === 1 ? "clip" : "clips"} exported`);
  }, [clipboardId, clips, showToast]);

  const handleBulkDelete = useCallback(async (ids) => {
    const removed = clips.filter((clip) => ids.has(clip.id));
    if (!removed.length) return false;
    const nextClips = clips.filter((clip) => !ids.has(clip.id));
    const nextSelectedId = ids.has(selectedId) ? nextClips[0]?.id ?? null : selectedId;
    const deleted = await replaceClips(nextClips, nextSelectedId);
    if (!deleted) {
      showToast("Could not delete these clips", "error");
      return false;
    }
    removed.flatMap((clip) => clip.attachments ?? []).forEach((attachment) => deleteRemoteFile(clipboardId, attachment.fileId));
    showToast(`${removed.length} ${removed.length === 1 ? "clip" : "clips"} deleted`);
    return true;
  }, [clipboardId, clips, replaceClips, selectedId, showToast]);

  const handleUnlock = useCallback(async () => {
    if (!protection) return;
    try {
      const key = await derivePasswordKey(passwordInput, protection.salt);
      await decryptValue(protection.verifier, key);
      const record = loadRecord(clipboardId);
      const decrypted = normalizeClipboardPayload(await decryptValue(record.encryptedPayload, key));
      const normalizedClips = decrypted.clips;
      const nextSelected = normalizedClips.find((clip) => clip.id === decrypted.selectedId) ?? normalizedClips[0] ?? null;
      const recordVersion = recordContentVersion(record);
      setCryptoKey(key);
      setLocked(false);
      setClips(normalizedClips);
      setSelectedId(nextSelected?.id ?? null);
      setDraftTitle(nextSelected?.title ?? "");
      setDraftContent(nextSelected?.content ?? "");
      setFormat(nextSelected?.format ?? "JSON");
      setContentVersion(recordVersion);
      setDraftBaseVersion(recordVersion);
      setLastSavedAt(record.lastSavedAt ?? record.updatedAt ?? nowIso());
      setAutosaveEnabled(normalizeVaultSettings(record.settings).autosaveEnabled);
      setPasswordInput("");
      setPasswordOpen(false);
      showToast("Clipboard unlocked");
    } catch {
      setError("Password did not unlock this clipboard.");
      showToast("Password did not unlock this clipboard", "error");
    }
  }, [clipboardId, passwordInput, protection, showToast]);

  const handleSetPassword = useCallback(async () => {
    if (readOnlyRef.current) {
      showToast("This clipboard is view-only.", "error");
      return;
    }
    if (passwordInput.length < 8) {
      setError("Use at least 8 characters for the clipboard password.");
      showToast("Password is too short", "error");
      return;
    }
    if (passwordInput !== passwordConfirm) {
      setError("Password confirmation does not match.");
      showToast("Password confirmation does not match", "error");
      return;
    }
    if (!passwordAcknowledged) {
      setError("Confirm that this password cannot be recovered.");
      showToast("Confirm password recovery warning", "error");
      return;
    }
    try {
      const currentRecord = loadRecord(clipboardId);
      const timestamp = nowIso();
      const nextVersion = nextContentVersion(currentRecord, draftBaseVersion);
      const protectedRecord = await buildProtectedRecord(clipboardId, payload, passwordInput, {
        contentVersion: nextVersion,
        updatedAt: timestamp,
        lastSavedAt: timestamp,
        settings: { autosaveEnabled }
      });
      saveRecord(clipboardId, protectedRecord.record);
      setCloudReady(false);
      setSyncStatus("Password saved locally");
      void pushRemoteRecord(clipboardId, protectedRecord.record, { baseVersion: draftBaseVersion })
        .then(() => {
          setCloudReady(true);
          setSyncStatus("Hosted sync saved");
        })
        .catch((remoteError) => {
          setCloudReady(false);
          handleRemoteSaveError(remoteError, draftBaseVersion);
        });
      setCryptoKey(protectedRecord.key);
      setProtection(protectedRecord.record.protection);
      setContentVersion(nextVersion);
      setDraftBaseVersion(nextVersion);
      setLastSavedAt(timestamp);
      setLocked(false);
      setPasswordInput("");
      setPasswordConfirm("");
      setPasswordAcknowledged(false);
      setPasswordOpen(false);
      setStorageUsage(storageUsageBytes());
      postVaultMessage(channelRef.current, {
        type: vaultMessageTypes.contentSaved,
        record: protectedRecord.record,
        sessionId: sessionIdRef.current
      });
      showToast("Password enabled");
    } catch {
      setError("PasteVault could not enable password protection for this clipboard.");
      showToast("Could not enable password", "error");
    }
  }, [autosaveEnabled, clipboardId, draftBaseVersion, handleRemoteSaveError, passwordAcknowledged, passwordConfirm, passwordInput, payload, showToast]);

  const handleRemovePassword = useCallback(async () => {
    if (!protection || locked || readOnlyRef.current) return;
    const currentRecord = loadRecord(clipboardId);
    const timestamp = nowIso();
    const nextVersion = nextContentVersion(currentRecord, draftBaseVersion);
    const record = {
      version: appVersion,
      id: clipboardId,
      contentVersion: nextVersion,
      updatedAt: timestamp,
      lastSavedAt: timestamp,
      settings: normalizeVaultSettings({ autosaveEnabled }),
      protection: null,
      payload
    };
    saveRecord(clipboardId, record);
    setProtection(null);
    setCryptoKey(null);
    setContentVersion(nextVersion);
    setDraftBaseVersion(nextVersion);
    setLastSavedAt(timestamp);
    setPasswordInput("");
    setPasswordConfirm("");
    setPasswordAcknowledged(false);
    postVaultMessage(channelRef.current, {
      type: vaultMessageTypes.contentSaved,
      record,
      sessionId: sessionIdRef.current
    });
    setCloudReady(false);
    setSyncStatus("Password removed locally");
    await buildLinkSyncRecord(clipboardId, payload, record)
      .then((syncRecord) => pushRemoteRecord(clipboardId, syncRecord, { baseVersion: draftBaseVersion }))
      .then(() => {
        setCloudReady(true);
        setSyncStatus("Hosted sync saved");
      })
      .catch((remoteError) => {
        setCloudReady(false);
        handleRemoteSaveError(remoteError, draftBaseVersion);
      });
    showToast("Password removed");
  }, [autosaveEnabled, clipboardId, draftBaseVersion, handleRemoteSaveError, locked, payload, protection, showToast]);

  const filteredClips = useMemo(() => {
    const query = search.trim().toLowerCase();
    return [...clips]
      .filter((clip) => filter === "All types" || clip.format === filter || shortFormat(clip.format) === filter)
      .filter((clip) => !query || `${clip.title} ${clip.content} ${clip.format} ${clip.tags.join(" ")}`.toLowerCase().includes(query))
      .sort((a, b) => {
        if (sort === "Oldest") return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        if (sort === "Largest") return textBytes(b.content) - textBytes(a.content);
        if (sort === "Smallest") return textBytes(a.content) - textBytes(b.content);
        if (sort === "Recently updated") return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [clips, filter, search, sort]);

  if (locked) {
    return (
      <div className={`pv-dashboard vault-theme theme-${theme}`}>
        <DashboardHeader theme={theme} toggleTheme={handleThemeToggle} onCopyLink={handleCopyLink} onPassword={() => setPasswordOpen(true)} />
        <main className="pv-locked-state">
          <Lock size={42} />
          <h1>This clipboard is password protected</h1>
          <p>Enter the optional password for this clipboard id to decrypt the saved clips on this device.</p>
          <form
            className="pv-locked-form"
            onSubmit={(event) => {
              event.preventDefault();
              void handleUnlock();
            }}
          >
            <input
              type="password"
              placeholder="Clipboard password"
              aria-label="Clipboard password"
              autoComplete="current-password"
              value={passwordInput}
              onChange={(event) => setPasswordInput(event.target.value)}
            />
            <ActionButton variant="primary" type="submit">Unlock clipboard</ActionButton>
          </form>
          {error && <span className="pv-inline-error">{error}</span>}
        </main>
        <PasswordModal
          open={passwordOpen}
          locked={locked}
          hasPassword={Boolean(protection)}
          passwordInput={passwordInput}
          passwordConfirm={passwordConfirm}
          acknowledged={passwordAcknowledged}
          setPasswordInput={setPasswordInput}
          setPasswordConfirm={setPasswordConfirm}
          setAcknowledged={setPasswordAcknowledged}
          onUnlock={handleUnlock}
          onEnable={handleSetPassword}
          onRemove={handleRemovePassword}
          onClose={() => setPasswordOpen(false)}
        />
        <Toast message={toast} tone={toastTone} onClose={() => setToast("")} />
      </div>
    );
  }

  return (
    <div className={`pv-dashboard vault-theme theme-${theme} ${isDark ? "theme-dark" : "theme-light"}`}>
      <DashboardHeader
        theme={theme}
        toggleTheme={handleThemeToggle}
        search={activeSection === "history" ? search : undefined}
        setSearch={activeSection === "history" ? setSearch : undefined}
        searchRef={activeSection === "history" ? searchRef : undefined}
        onSearchFocus={() => handleSectionChange("history")}
        onCopyLink={handleCopyLink}
        onPair={() => setPairOpen(true)}
        onPassword={() => setPasswordOpen(true)}
        onPaste={readOnly ? undefined : handlePasteFromClipboard}
        onImport={() => fileRef.current?.click()}
        onExport={() => exportClipboard(clipboardId, payload)}
        onCopyLatest={handleCopyLatest}
        onNewClip={handleNewClip}
        onShortcuts={() => setShortcutsOpen(true)}
      />
      <DashboardRail
        active={activeSection}
        collapsed={sidebarCollapsed}
        onCollapsedChange={handleSidebarCollapsedChange}
        onSectionChange={handleSectionChange}
        storageUsage={storageUsage}
        onImport={() => fileRef.current?.click()}
        onExport={() => exportClipboard(clipboardId, payload)}
        onStorageInfo={() => showToast(cloudReady ? "Encrypted hosted sync is connected" : "Saved locally on this device")}
        />
      <main className={`pv-dashboard-stage pv-section-${activeSection}`}>
        <section className="pv-mobile-hero" aria-label="Clipboard summary">
          <div className="pv-mobile-hero-top">
            <AppLogo />
            <div className="pv-mobile-actions">
              {!readOnly && (
                <ActionButton variant="primary" icon={ClipboardPaste} title="Paste from clipboard" onClick={handlePasteAndOpen}>Paste</ActionButton>
              )}
              <ActionButton icon={QrCode} title="Pair another device" onClick={() => setPairOpen(true)}>Pair</ActionButton>
              <ActionButton icon={Link2} title="Copy link" onClick={handleCopyLink}>Link</ActionButton>
              <ActionButton icon={Lock} title="Password" onClick={() => setPasswordOpen(true)}>Lock</ActionButton>
              <ThemeToggle theme={theme} toggleTheme={handleThemeToggle} />
            </div>
          </div>
          <ClipboardIdentity
            clipboardId={clipboardId}
            name={clipboardName}
            editing={editingClipboardName}
            onEditingChange={setEditingClipboardName}
            onNameChange={setClipboardName}
            onCopyId={handleCopyId}
            livePairing={livePairing}
            pairRevealed={pairRevealed}
            onTogglePairRevealed={handleTogglePairRevealed}
            onCopyPairCode={handleCopyPairCode}
            onRefreshPairCode={refreshLivePairing}
            onOpenPair={() => setPairOpen(true)}
          />
          <MetadataRow compact autosave={{ enabled: autosaveEnabled, onToggle: handleAutosaveToggle }} status={describeSaveStatus(syncStatus, { autosaveEnabled, conflict: Boolean(saveConflict) })} bytes={stats.bytes} characters={stats.characters} lines={stats.lines} format={format} passwordLabel={protection ? "Password enabled" : "Password optional"} />
          <nav className="pv-mobile-section-tabs" aria-label="Clipboard sections">
            {[
              ["editor", "Editor"],
              ["history", "History"],
              ["details", "Details"],
              ["tools", "Tools"]
            ].map(([key, label]) => (
              <button className={activeSection === key ? "is-active" : ""} type="button" key={key} onClick={() => handleSectionChange(key)}>
                {label}
              </button>
            ))}
          </nav>
        </section>

        {share.detached && (
          <section className="pv-share-banner is-warn" role="status" aria-label="Disconnected">
            <Unlink size={18} aria-hidden="true" />
            <div>
              <strong>Disconnected from this clipboard</strong>
              <p>Another device disconnected this one. Changes here stay on this device until you reconnect.</p>
            </div>
            <ActionButton compact icon={RotateCw} onClick={handleReconnect}>Reconnect</ActionButton>
          </section>
        )}
        {readOnly && !share.detached && (
          <section className="pv-share-banner" role="status" aria-label="View only">
            <Eye size={18} aria-hidden="true" />
            <div>
              <strong>View only</strong>
              <p>You can read and copy this clipboard. Changes need the edit link from whoever shared it.</p>
            </div>
          </section>
        )}

        {preservedDraft && (
          <PreservedDraftNotice
            draft={preservedDraft}
            onRestore={handleRestorePreservedDraft}
            onDismiss={handleDismissPreservedDraft}
          />
        )}

        <div className="pv-dashboard-grid">
          <div className={initialHistory ? "pv-main-column pv-main-column-history" : "pv-main-column"}>
            {initialHistory ? (
              <div className="pv-mobile-section is-active" data-section="history">
                <HistorySection
                  clips={filteredClips}
                  selectedId={selectedId}
                  search={search}
                  setSearch={setSearch}
                  searchRef={searchRef}
                  sort={sort}
                  setSort={setSort}
                  filter={filter}
                  setFilter={setFilter}
                  onOpen={selectClip}
                  onTogglePin={(clip) => handleToggleFlag("pinned", clip)}
                  onToggleStar={(clip) => handleToggleFlag("starred", clip)}
                  onBulkPin={handleBulkPin}
                  onBulkExport={handleBulkExport}
                  onBulkDelete={handleBulkDelete}
                />
              </div>
            ) : (
              <>
                <div className={activeSection === "editor" ? "pv-mobile-section is-active" : "pv-mobile-section"} data-section="editor">
                  <ClipboardEditor
                    clipboardId={clipboardName}
                    rawClipboardId={clipboardId}
                    editingName={editingClipboardName}
                    onEditingNameChange={setEditingClipboardName}
                    onNameChange={setClipboardName}
                    onCopyId={handleCopyId}
                    livePairing={livePairing}
                    pairRevealed={pairRevealed}
                    onTogglePairRevealed={handleTogglePairRevealed}
                    onCopyPairCode={handleCopyPairCode}
                    onRefreshPairCode={refreshLivePairing}
                    onOpenPair={() => setPairOpen(true)}
                    title={draftTitle}
                    content={draftContent}
                    format={format}
                    stats={stats}
                    passwordLabel={protection ? "Password enabled" : "Password optional"}
                    syncStatus={syncStatus}
                    autosaveEnabled={autosaveEnabled}
                    conflict={saveConflict}
                    readOnly={readOnly}
                    onAutosaveToggle={handleAutosaveToggle}
                    onReloadLatest={handleReloadLatest}
                    onForceSave={handleForceSave}
                    onContentChange={updateDraftContent}
                    onFormatChange={updateDraftFormat}
                    onCopy={() => handleCopy(draftContent)}
                    onPaste={handlePasteFromClipboard}
                    onFormat={handleFormat}
                    onSave={handleSave}
                    onRename={handleRename}
                    onDuplicate={handleDuplicate}
                    onExport={() => exportClipboard(clipboardId, payload)}
                    onDelete={handleDelete}
                    onClear={handleClear}
                    onNewClip={handleNewClip}
                    onCopyLatest={handleCopyLatest}
                  />
                  <AttachmentPanel
                    clipboardId={clipboardId}
                    attachments={selectedClip?.attachments ?? []}
                    uploads={uploads}
                    onFiles={attachFiles}
                    onOpen={setViewing}
                    onDownload={downloadAttachmentFile}
                    onRemove={removeAttachment}
                    onDismissUpload={(key) => setUploads((current) => current.filter((item) => item.key !== key))}
                    onRetryUpload={retryUpload}
                    allAttachments={clips.flatMap((clip) => clip.attachments ?? []).filter((attachment) => !isExpired(attachment))}
                    onDownloadAll={downloadAllAttachments}
                    downloadingAll={downloadingAll}
                    readOnly={readOnly}
                  />
                </div>

                <div className={activeSection === "history" ? "pv-mobile-section is-active" : "pv-mobile-section"} data-section="history">
                  <HistoryTable
                    clipboardId={clipboardId}
                    clips={filteredClips}
                    selectedId={selectedId}
                    isProtected={Boolean(protection)}
                    search={search}
                    setSearch={setSearch}
                    searchRef={searchRef}
                    sort={sort}
                    setSort={setSort}
                    filter={filter}
                    setFilter={setFilter}
                    onOpen={selectClip}
                    onTogglePin={(clip) => handleToggleFlag("pinned", clip)}
                    onToggleStar={(clip) => handleToggleFlag("starred", clip)}
                  />
                </div>
              </>
            )}

            {!initialHistory && activeSection === "tools" && (
              <ToolsPanel
                clipboardId={clipboardName}
                readOnly={readOnly}
                storageUsage={storageUsage}
                fileUsage={fileUsage}
                onPaste={handlePasteFromClipboard}
                onImport={() => fileRef.current?.click()}
                onExport={() => exportClipboard(clipboardId, payload)}
                onPassword={() => setPasswordOpen(true)}
                onCopyLink={handleCopyLink}
                onPair={() => setPairOpen(true)}
                onCopyLatest={handleCopyLatest}
                onNewClip={handleNewClip}
              />
            )}
          </div>

          <div className={activeSection === "details" ? "pv-mobile-section pv-inspector-column is-active" : "pv-mobile-section pv-inspector-column"} data-section="details">
            <DetailsPanel
              sharing={{
                card: {
                  locked: share.locked,
                  canEdit: share.canEdit,
                  busy: sharingBusy,
                  onCopyLink: handleCopyViewLink,
                  onCopyEditLink: handleCopyEditLink,
                  onEnable: handleEnableViewOnly,
                  onDisable: handleDisableViewOnly,
                  onReset: handleResetEditLink
                },
                expiry: {
                  value: expireAfter,
                  disabled: readOnly || sharingBusy,
                  expiresAt,
                  onChange: handleExpireChange
                },
                devices: {
                  devices: devicePresence.devices,
                  selfId: devicePresence.deviceId,
                  failed: devicePresence.failed,
                  canManage: !readOnly,
                  onDisconnect: devicePresence.disconnect
                }
              }}
              selectedClip={selectedClip}
              draftTitle={draftTitle}
              draftContent={draftContent}
              format={format}
              stats={stats}
              protection={protection}
              clips={clips}
              replaceClips={replaceClips}
              onCopy={() => handleCopy(draftContent)}
              onDelete={handleDelete}
              onTogglePin={() => handleToggleFlag("pinned")}
              onPassword={() => setPasswordOpen(true)}
              onExport={() => exportClipboard(clipboardId, payload)}
              activeTab={detailsTab}
              onTabChange={handleDetailsTabChange}
            />
          </div>
        </div>

        <FileImportDropzone inputRef={fileRef} onFiles={handleImportFiles} disabled={importing || readOnly} compact />
        {!readOnly && activeSection !== "editor" && <PasteButton onPaste={handlePasteAndOpen} />}
        {error && <p className="pv-inline-error">{error}</p>}
      </main>

      {viewing && (
        <FileViewer key={viewing.id} attachment={viewing} clipboardId={clipboardId} onClose={() => setViewing(null)} />
      )}

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <PasswordModal
        open={passwordOpen}
        locked={locked}
        hasPassword={Boolean(protection)}
        passwordInput={passwordInput}
        passwordConfirm={passwordConfirm}
        acknowledged={passwordAcknowledged}
        setPasswordInput={setPasswordInput}
        setPasswordConfirm={setPasswordConfirm}
        setAcknowledged={setPasswordAcknowledged}
        onUnlock={handleUnlock}
        onEnable={handleSetPassword}
        onRemove={handleRemovePassword}
        onClose={() => setPasswordOpen(false)}
      />
      <PairDialog
        open={pairOpen}
        clipboardId={clipboardId}
        initialPairing={livePairing}
        onPairingChange={setLivePairing}
        prepareShare={prepareShare}
        editToken={share.locked && share.canEdit ? share.token : ""}
        onClose={() => setPairOpen(false)}
      />
      <Toast message={toast} tone={toastTone} onClose={() => setToast("")} />
    </div>
  );
}

function PreservedDraftNotice({ draft, onRestore, onDismiss }) {
  const savedAt = draft.preservedAt ?? draft.lastEditedAt ?? draft.lastSavedAt ?? nowIso();

  return (
    <section className="pv-preserved-draft" aria-label="Recovered local draft">
      <span><History size={18} /></span>
      <div>
        <strong>Recovered local draft</strong>
        <p>PasteVault preserved unsaved edits from {formatAge(savedAt)} before loading another version.</p>
      </div>
      <button type="button" onClick={onRestore}>Restore</button>
      <button type="button" onClick={onDismiss} aria-label="Dismiss recovered draft"><X size={17} /></button>
    </section>
  );
}

function ClipboardIdentity({
  clipboardId,
  name,
  editing,
  onEditingChange,
  onNameChange,
  onCopyId,
  livePairing = null,
  pairRevealed = false,
  onTogglePairRevealed,
  onCopyPairCode,
  onRefreshPairCode,
  onOpenPair
}) {
  const fallbackName = clipboardDefaultName(clipboardId);
  const pairExpired = livePairing?.status === "expired";
  const displayCode = livePairing?.status === "ready" && livePairing.code
    ? `${livePairing.code.slice(0, 3)} ${livePairing.code.slice(3)}`
    : "";

  return (
    <div className="pv-clipboard-identity">
      <div className="pv-clipboard-name-row">
        {editing ? (
          <input
            value={name}
            aria-label="Clipboard name"
            maxLength={42}
            autoFocus
            onChange={(event) => onNameChange(event.target.value)}
            onBlur={() => onEditingChange(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") {
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          <h1 onClick={() => onEditingChange(true)}>{name.trim() || fallbackName}</h1>
        )}
        <button type="button" aria-label="Edit clipboard name" onClick={() => onEditingChange(true)}>
          <Pencil size={17} />
        </button>
      </div>
      <div className="pv-identity-strip">
        <button className="pv-identity-chip" type="button" onClick={onCopyId} aria-label="Copy clipboard ID" title={`Copy clipboard ID (${clipboardId})`}>
          <span>ID</span>
          <strong>{clipboardTitle(clipboardId)}</strong>
          <Copy size={12} aria-hidden="true" />
        </button>
        {displayCode ? (
          <div className="pv-identity-pair-group">
            <button
              className="pv-identity-chip is-pair"
              type="button"
              onClick={onCopyPairCode}
              aria-label={pairRevealed ? `Copy pair code ${displayCode}` : "Copy hidden pair code"}
            >
              <span>Pair code</span>
              <strong className={pairRevealed ? undefined : "is-masked"}>
                {pairRevealed ? displayCode : "••• •••"}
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
              >
                {pairRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            )}
            {onOpenPair && (
              <button className="pv-identity-qr-btn" type="button" onClick={onOpenPair} aria-label="Show QR code">
                <QrCode size={14} />
                <span>QR</span>
              </button>
            )}
          </div>
        ) : pairExpired && onRefreshPairCode ? (
          <button className="pv-identity-chip is-pair" type="button" onClick={onRefreshPairCode}>
            <RefreshCw size={12} />
            <span>New pair code</span>
          </button>
        ) : onOpenPair ? (
          <button className="pv-identity-chip is-pair" type="button" onClick={onOpenPair}>
            <QrCode size={13} />
            <span>Pair code</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

function DashboardHeader({ theme, toggleTheme, search, setSearch, searchRef, onSearchFocus, onCopyLink, onPair, onPassword, onPaste, onImport, onExport, onCopyLatest, onNewClip, onShortcuts }) {
  const shortcutLabel = /mac|iphone|ipad|ipod/i.test(navigator.platform) ? "Cmd K" : "Ctrl K";

  return (
    <header className="pv-dashboard-header" role="banner">
      {setSearch ? (
        <label className="pv-global-search dashboard-search">
          <Search size={19} />
          <input
            ref={searchRef}
            placeholder="Search clips, keywords, tags..."
            value={search}
            onFocus={onSearchFocus}
            onChange={(event) => setSearch(event.target.value)}
          />
          <kbd>{shortcutLabel}</kbd>
        </label>
      ) : (
        <AppLogo iconOnly />
      )}
      <div className="pv-dashboard-actions">
        {onPair && (
          <ActionButton compact icon={QrCode} onClick={onPair}>Pair code</ActionButton>
        )}
        <ActionButton compact icon={Link2} onClick={onCopyLink}>Copy link</ActionButton>
        <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="pv-icon-button pv-options-button" type="button" aria-label="Top bar options">
              <MoreHorizontal size={22} />
              <span>Options</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="pv-menu" align="end">
            <DropdownMenuItem onSelect={onCopyLink}>
              <Link2 size={16} />
              Copy link
            </DropdownMenuItem>
            {onPair && (
              <DropdownMenuItem onSelect={onPair}>
                <QrCode size={16} />
                Pair device
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onPassword}>
              <Lock size={16} />
              Password
            </DropdownMenuItem>
            {onPaste && (
              <>
              <DropdownMenuItem onSelect={onPaste}>
                <ClipboardPaste size={16} />
                Paste from clipboard
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onImport}>
                <Upload size={16} />
                Import file
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onNewClip}>
                <FilePlus2 size={16} />
                New clip
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onCopyLatest}>
                <ClipboardCopy size={16} />
                Copy latest
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onExport}>
                <Download size={16} />
                Export board
              </DropdownMenuItem>
              </>
            )}
            {onShortcuts && (
              <DropdownMenuItem onSelect={onShortcuts}>
                <Keyboard size={16} />
                Keyboard shortcuts
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

function DashboardRail({ active, collapsed, onCollapsedChange, onSectionChange, storageUsage, onImport, onExport, onStorageInfo }) {
  const storagePercent = Math.min(100, Math.round((storageUsage / storageBudgetBytes) * 100));
  const storageLabel = `${formatBytes(storageUsage)} / ${formatBytes(storageBudgetBytes)}`;
  const sections = [
    ["editor", "Editor", ClipboardList],
    ["history", "History", History],
    ["details", "Details", Star],
    ["tools", "Tools", Settings]
  ];
  const actions = [
    ["imports", "Import file", Upload, onImport],
    ["exports", "Export board", Download, onExport]
  ];

  return (
    <Sidebar className="sidebar" collapsed={collapsed} aria-label="Workspace navigation">
      <SidebarHeader>
        <AppLogo compact />
        <SidebarTrigger onClick={() => onCollapsedChange(!collapsed)}>
          <PanelLeft size={18} />
        </SidebarTrigger>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {sections.map(([key, label, Icon]) => (
                <SidebarMenuItem key={key}>
                  <SidebarMenuButton icon={Icon} isActive={active === key} onClick={() => onSectionChange(key)}>
                    {label}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Files</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {actions.map(([key, label, Icon, action]) => (
                <SidebarMenuItem key={key}>
                  <SidebarMenuButton icon={Icon} onClick={action}>
                    {label}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <div className="pv-storage-panel">
          <span>Storage</span>
          <strong>{storageLabel}</strong>
          <i><b style={{ width: `${storagePercent}%` }} /></i>
        </div>
        <button className="pv-account-panel" type="button" onClick={onStorageInfo} aria-label="Local storage and hosted sync status">
          <span className="pv-account-avatar" aria-hidden="true">
            <Cloud size={22} />
          </span>
          <span className="pv-account-copy">
            <strong>Local-first</strong>
            <small>Encrypted sync when configured</small>
          </span>
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}

function noop() {
  return undefined;
}

function DetailsPanel({ sharing, selectedClip, draftTitle, draftContent, format, stats, protection, clips, replaceClips, onCopy, onDelete, onTogglePin, onPassword, onExport, activeTab, onTabChange }) {
  const passwordAction = protection ? "Manage password" : "Set password";

  return (
    <section className="details-panel pv-clip-details pv-section-panel" aria-label="Selected clip">
      <header className="pv-inspector-tabs">
        <div>
          <button className={activeTab === "details" ? "is-active" : ""} type="button" onClick={() => onTabChange("details")}>Details</button>
          <button className={activeTab === "preview" ? "is-active" : ""} type="button" onClick={() => onTabChange("preview")}>Preview</button>
        </div>
        <button type="button" onClick={onTogglePin} aria-label="Toggle pinned" aria-pressed={Boolean(selectedClip?.pinned)} disabled={!selectedClip}><Pin size={17} /></button>
      </header>
      <div className="pv-inspector-title">
        <strong>{selectedClip?.title ?? draftTitle}</strong>
        <span><Pin size={14} />{selectedClip?.pinned ? "Pinned" : "Unpinned"}</span>
        <p>{formatAge(selectedClip?.updatedAt ?? nowIso())} - {formatBytes(stats.bytes)}</p>
      </div>
      {activeTab === "details" ? (
        <>
          <dl className="pv-detail-list">
            <div><dt>Format</dt><dd>{format}</dd></div>
            <div><dt>Size</dt><dd>{formatBytes(stats.bytes)} ({stats.bytes.toLocaleString()} B)</dd></div>
            {selectedClip && <div><dt>Created</dt><dd>{new Date(selectedClip.createdAt).toLocaleString()}</dd></div>}
            {selectedClip && <div><dt>Updated</dt><dd>{new Date(selectedClip.updatedAt).toLocaleString()}</dd></div>}
            <div><dt>Characters</dt><dd>{stats.characters.toLocaleString()}</dd></div>
            <div><dt>Lines</dt><dd>{stats.lines.toLocaleString()}</dd></div>
            <div><dt>ID</dt><dd>{selectedClip?.id ?? "draft"}</dd></div>
            <div><dt>Workspace</dt><dd><span className="pv-owner-pill">Link-based</span></dd></div>
          </dl>
          <TagEditor clip={selectedClip} clips={clips} replaceClips={replaceClips} />
          <div className="pv-inspector-card">
            <h3><ShieldCheck size={17} />Security</h3>
            <strong>{protection ? "Password enabled" : "Unencrypted"}</strong>
            <p>{protection ? "Password protection is enabled for this clipboard." : "No password set for this clipboard."}</p>
            <ActionButton compact icon={Lock} onClick={onPassword}>{passwordAction}</ActionButton>
          </div>
          <SharingCard {...sharing.card} />
          <ExpiryCard {...sharing.expiry} />
          <DevicesCard {...sharing.devices} />
          <div className="pv-inspector-card">
            <h3><Download size={17} />Export</h3>
            <p>Download or export in different formats.</p>
            <ActionButton compact icon={Download} onClick={onExport}>Export clip</ActionButton>
          </div>
        </>
      ) : (
        <div className="pv-inspector-preview">
          <CodeBlockEditor
            value={draftContent}
            format={format}
            readonly
            onChange={noop}
            onFormatChange={noop}
            onCopy={onCopy}
            onFormat={noop}
          />
        </div>
      )}
      <div className="pv-inspector-actions">
        <ActionButton icon={ClipboardCopy} variant="primary" onClick={onCopy}>Copy</ActionButton>
        <ActionButton icon={Trash2} variant="danger" onClick={onDelete}>Delete</ActionButton>
      </div>
      {draftContent.length > 6000 && <p className="pv-empty-text">Large content stays in the editor. Metadata remains responsive here.</p>}
    </section>
  );
}

function HistoryTable({ clipboardId, clips, selectedId, isProtected = false, search, setSearch, searchRef, sort, setSort, filter, setFilter, onOpen, onTogglePin, onToggleStar }) {
  return (
    <section className="history-panel pv-history-table-card" aria-label="Recent clipboard history">
      <header>
        <h2>History</h2>
        <HistoryControls search={search} setSearch={setSearch} searchRef={searchRef} sort={sort} setSort={setSort} filter={filter} setFilter={setFilter} compact />
      </header>
      <div className="pv-history-table" role="table" aria-label="Clipboard history rows">
        {clips.slice(0, 5).map((clip) => (
          <div
            className={clip.id === selectedId ? "pv-history-row is-selected" : "pv-history-row"}
            role="row"
            tabIndex={0}
            key={clip.id}
            onClick={() => onOpen(clip.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpen(clip.id);
              }
            }}
          >
            <span className="pv-history-doc"><ClipboardList size={17} /></span>
            <span className="pv-history-row-main">
              <strong>{clip.title}</strong>
              <small>{formatAge(clip.updatedAt)} - {formatBytes(textBytes(clip.content))}</small>
            </span>
            <span className={`pv-chip pv-chip-${shortFormat(clip.format).toLowerCase()}`}>{shortFormat(clip.format)}</span>
            <span className="pv-history-secure" aria-label={isProtected ? "Password protected vault" : "Local clipboard"} title={isProtected ? "Password protected vault" : "Local clipboard"}>
              {isProtected ? <Lock size={15} /> : <ShieldCheck size={15} />}
            </span>
            <span className="pv-owner-pill">{clip.starred ? "Starred" : "Local"}</span>
            <span className="pv-history-menu">
              <button
                type="button"
                aria-label={clip.pinned ? `Unpin ${clip.title}` : `Pin ${clip.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onTogglePin(clip);
                }}
              >
                <Pin size={15} fill={clip.pinned ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                aria-label={clip.starred ? `Unstar ${clip.title}` : `Star ${clip.title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleStar(clip);
                }}
              >
                <Star size={15} fill={clip.starred ? "currentColor" : "none"} />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={`More actions for ${clip.title}`} onClick={(event) => event.stopPropagation()}>
                    <MoreHorizontal size={17} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="pv-menu" align="end">
                  <DropdownMenuItem onSelect={() => onOpen(clip.id)}>Open clip</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onTogglePin(clip)}>{clip.pinned ? "Unpin clip" : "Pin clip"}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onToggleStar(clip)}>{clip.starred ? "Remove star" : "Star clip"}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          </div>
        ))}
        {!clips.length && <p className="pv-empty-text">No clips match this view.</p>}
      </div>
      <a className="pv-history-view-all" href={`/clip/${encodeURIComponent(clipboardId)}?view=history`}>View all history</a>
    </section>
  );
}

function ToolsPanel({ clipboardId, readOnly = false, storageUsage, fileUsage, onPaste, onImport, onExport, onPassword, onCopyLink, onPair, onCopyLatest, onNewClip }) {
  const storagePercent = Math.min(100, Math.round((storageUsage / storageBudgetBytes) * 100));

  return (
    <section className="pv-tools-panel pv-section-panel" aria-label="Clipboard tools">
      <header>
        <span>{clipboardId}</span>
        <h1>Tools</h1>
        <p>Secondary actions live here so the editor can stay focused and visible.</p>
      </header>
      <div className="pv-tools-grid">
        <ActionButton icon={ClipboardPaste} variant="primary" onClick={onPaste} disabled={readOnly}>Paste from clipboard</ActionButton>
        <ActionButton icon={Upload} onClick={onImport} disabled={readOnly}>Import file</ActionButton>
        <ActionButton icon={Download} onClick={onExport}>Export board</ActionButton>
        <ActionButton icon={Lock} onClick={onPassword} disabled={readOnly}>Password</ActionButton>
        <ActionButton icon={Link2} onClick={onCopyLink}>Copy link</ActionButton>
        <ActionButton icon={QrCode} onClick={onPair}>Pair device</ActionButton>
        <ActionButton icon={ClipboardCopy} onClick={onCopyLatest}>Copy latest</ActionButton>
        <ActionButton icon={FilePlus2} onClick={onNewClip} disabled={readOnly}>New clip</ActionButton>
      </div>
      <div className="pv-tools-storage">
        <span>Storage</span>
        <strong>{formatBytes(storageUsage)} / {formatBytes(storageBudgetBytes)}</strong>
        <i><b style={{ width: `${storagePercent}%` }} /></i>
        <p>Local-first storage. Encrypted hosted sync works only when storage is configured.</p>
      </div>
      <div className="pv-tools-storage pv-tools-files">
        <span>Photos &amp; files</span>
        <strong>{formatBytes(fileUsage.bytes)} / {formatBytes(maxClipboardFileBytes)}</strong>
        <i><b style={{ width: `${Math.min(100, Math.round((fileUsage.bytes / maxClipboardFileBytes) * 100))}%` }} /></i>
        <p>{fileUsage.count} of {maxClipboardFiles} files. Encrypted on your device, up to 10 MB total, and deleted after 7 days.</p>
      </div>
    </section>
  );
}

function HistoryControls({ search, setSearch, searchRef, sort, setSort, filter, setFilter, compact = false }) {
  return (
    <div className={compact ? "pv-history-controls pv-history-controls-compact history-toolbar" : "pv-history-controls history-toolbar"}>
      <label className="pv-history-search">
        <Search size={18} />
        <input ref={searchRef} placeholder="Search history" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="pv-mini-select sort-trigger" type="button">{sort}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="pv-menu" align="end">
          {sortOptions.map((option) => (
            <DropdownMenuItem active={sort === option} key={option} onSelect={() => setSort(option)}>
              {option}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="pv-mini-select filter-trigger" type="button">{filter}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="pv-menu" align="end">
          {filterOptions.map((option) => (
            <DropdownMenuItem active={filter === option} key={option} onSelect={() => setFilter(option)}>
              {option}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function TagEditor({ clip, clips, replaceClips }) {
  if (!clip) return null;

  const removeTag = (tag) => {
    void replaceClips(
      clips.map((item) => item.id === clip.id ? { ...item, tags: item.tags.filter((value) => value !== tag), updatedAt: nowIso() } : item),
      clip.id
    );
  };

  const addTag = (event) => {
    if (event.key !== "Enter") return;
    const tag = event.currentTarget.value.trim().slice(0, 32);
    event.preventDefault();
    if (!tag || clip.tags.includes(tag)) return;
    void replaceClips(
      clips.map((item) => item.id === clip.id ? { ...item, tags: [...item.tags, tag].slice(0, 8), updatedAt: nowIso() } : item),
      clip.id
    );
    event.currentTarget.value = "";
  };

  return (
    <div className="pv-tags-editor">
      <span>Tags</span>
      <div>
        {clip.tags.map((tag) => (
          <button className="tag pv-tag-pill" type="button" key={tag} onClick={() => removeTag(tag)}>
            {tag}
            <X size={14} />
          </button>
        ))}
        <input placeholder="Add tag..." aria-label="Add tag" onKeyDown={addTag} />
      </div>
    </div>
  );
}

function HistorySection({ clips, selectedId, search, setSearch, searchRef, sort, setSort, filter, setFilter, onOpen, onTogglePin, onToggleStar, onBulkPin, onBulkExport, onBulkDelete }) {
  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [confirming, setConfirming] = useState(false);
  // Only count clips that are still on screen, so a filter or delete never leaves ghosts selected.
  const visibleIds = new Set(clips.map((clip) => clip.id));
  const pickedIds = new Set([...picked].filter((id) => visibleIds.has(id)));

  const leave = () => {
    setSelectMode(false);
    setPicked(new Set());
    setConfirming(false);
  };
  const toggle = (id) => {
    setConfirming(false);
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const allPicked = clips.length > 0 && pickedIds.size === clips.length;

  return (
    <section className="pv-history-page history-panel">
      <header>
        <h1>Recent history</h1>
        <HistoryControls search={search} setSearch={setSearch} searchRef={searchRef} sort={sort} setSort={setSort} filter={filter} setFilter={setFilter} />
        {onBulkDelete && clips.length > 0 && (
          <button className="pv-mini-select" type="button" aria-pressed={selectMode} onClick={() => (selectMode ? leave() : setSelectMode(true))}>
            {selectMode ? "Done" : "Select"}
          </button>
        )}
      </header>
      {selectMode && (
        <div className="pv-bulk-bar" role="toolbar" aria-label="Bulk actions">
          <strong aria-live="polite">{pickedIds.size ? `${pickedIds.size} selected` : "Choose clips"}</strong>
          <button type="button" onClick={() => setPicked(allPicked ? new Set() : new Set(clips.map((clip) => clip.id)))}>
            {allPicked ? "Clear" : "Select all"}
          </button>
          <span className="pv-bulk-spacer" />
          <button type="button" disabled={!pickedIds.size} onClick={() => onBulkPin(pickedIds)}>Pin</button>
          <button type="button" disabled={!pickedIds.size} onClick={() => onBulkExport(pickedIds)}>Export</button>
          {confirming ? (
            <>
              <button
                className="is-danger"
                type="button"
                onClick={async () => {
                  if (await onBulkDelete(pickedIds)) leave();
                  else setConfirming(false);
                }}
              >
                Delete {pickedIds.size} {pickedIds.size === 1 ? "clip" : "clips"}?
              </button>
              <button type="button" onClick={() => setConfirming(false)}>Keep</button>
            </>
          ) : (
            <button className="is-danger" type="button" disabled={!pickedIds.size} onClick={() => setConfirming(true)}>Delete</button>
          )}
        </div>
      )}
      <div className="pv-history-grid">
        {clips.map((clip) => (
          <RecentHistoryCard
            key={clip.id}
            clip={clip}
            selected={!selectMode && clip.id === selectedId}
            selectMode={selectMode}
            checked={pickedIds.has(clip.id)}
            onOpen={() => (selectMode ? toggle(clip.id) : onOpen(clip.id))}
            onTogglePin={() => onTogglePin(clip)}
            onToggleStar={() => onToggleStar(clip)}
          />
        ))}
        {!clips.length && <p className="pv-empty-text">No clips match this view.</p>}
      </div>
    </section>
  );
}
