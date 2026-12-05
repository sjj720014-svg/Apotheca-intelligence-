import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FolderOpen,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  GeminiModelMode,
  HumanizerAction,
  HumanizerResult,
  HumanizerStyle,
  RevisionDecision,
  RevisionParagraph,
  RevisionSession,
  RevisionSessionSummary,
  UserPreferences,
} from '../types/apotheca.ts';
import { isClientAbortError, readApiJson, safeParseJsonResponse } from '../utils/apiClient.ts';
import {
  applyBulkRevisionDecision,
  applyParagraphDecision,
  clearActiveRevisionSessionPointer,
  createRevisionSession,
  getConsumedSeedSignature,
  getRevisionCounts,
  getVisibleParagraphs,
  listRevisionSessionsFromStorage,
  loadActiveRevisionSessionFromStorage,
  loadRevisionSessionByIdFromStorage,
  markSeedSignatureConsumed,
  normalizeRevisionSession,
  removeRevisionSessionFromStorage,
  saveRevisionSessionToStorage,
  type RevisionFilterMode,
  type RevisionSortMode,
} from '../utils/revisionReview.ts';

interface HumanizerStudioViewProps {
  modelMode: GeminiModelMode;
  authToken?: string | null;
  preferences: UserPreferences;
  initialText?: string;
  initialTitle?: string;
  onApplyToDocument?: (revisedText: string) => void;
}

const HUMANIZER_STYLES: HumanizerStyle[] = [
  'Academic Research',
  'Professional Scientific',
  'University Student',
  'Clinical Research',
  'Simple Educational',
  'Formal Technical',
];

const HUMANIZER_ACTIONS: Array<{ id: HumanizerAction; label: string; desc: string }> = [
  { id: 'humanize_document', label: 'Humanize Entire Document', desc: 'Natural academic flow across full draft' },
  { id: 'humanize_selection', label: 'Humanize Selected Text', desc: 'Refine highlighted passage only' },
  { id: 'improve_academic', label: 'Improve Academic Writing', desc: 'Elevate scholarly precision & register' },
  { id: 'improve_clarity', label: 'Improve Clarity', desc: 'Untangle dense scientific syntax' },
  { id: 'simplify_explanations', label: 'Simplify Complex Explanations', desc: 'Unpack dense mechanisms accurately' },
  { id: 'improve_transitions', label: 'Improve Paragraph Transitions', desc: 'Strengthen logical progression' },
  { id: 'remove_repetition', label: 'Remove Repetition', desc: 'Eliminate echoed phrasing cleanly' },
  { id: 'correct_grammar', label: 'Correct Grammar & Syntax', desc: 'Fix agreement and punctuation' },
  { id: 'improve_introduction', label: 'Improve Introduction', desc: 'Sharpen background & rationale setup' },
  { id: 'improve_discussion', label: 'Improve Discussion', desc: 'Strengthen synthesis & limitations' },
  { id: 'improve_conclusion', label: 'Improve Conclusion', desc: 'Align final claims with evidence' },
];

const SAMPLE_DRAFT = `In the phase 3 clinical evaluation (NCT03574597), semaglutide 2.4 mg once weekly was administered to adults with obesity. Additionally, the study demonstrated a mean body weight reduction of 14.9% at week 68 compared with 2.4% for placebo (p < 0.001, PMID:33567185).

Furthermore, semaglutide acts as a GLP-1 receptor agonist that stimulates glucose-dependent insulin secretion and reduces gastric emptying.

In conclusion, the findings demonstrate clinically meaningful weight reduction, although gastrointestinal adverse events occurred in 74.2% of participants and long-term cardiovascular durability requires ongoing evaluation.`;

export function HumanizerStudioView({
  modelMode,
  authToken,
  preferences,
  initialText,
  initialTitle,
  onApplyToDocument,
}: HumanizerStudioViewProps) {
  const storageScope = authToken ? 'authenticated' : 'guest';

  const [text, setText] = useState(initialText ?? '');
  const [originalSnapshot, setOriginalSnapshot] = useState(initialText ?? '');
  const [documentTitle, setDocumentTitle] = useState(initialTitle ?? 'Scientific Manuscript Draft');
  const [style, setStyle] = useState<HumanizerStyle>(
    preferences.preferredWritingStyle || 'Academic Research'
  );
  const [showDiff, setShowDiff] = useState<boolean>(preferences.showOriginalVsRevised ?? true);
  const [loadingAction, setLoadingAction] = useState<HumanizerAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  const [session, setSession] = useState<RevisionSession | null>(null);
  const [savedSessions, setSavedSessions] = useState<RevisionSessionSummary[]>([]);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<RevisionFilterMode>('all');
  const [sortMode, setSortMode] = useState<RevisionSortMode>('document_order');

  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const [showFinalPreview, setShowFinalPreview] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const reviewSectionRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sessionRef = useRef<RevisionSession | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const latestSaveNonceRef = useRef<number>(0);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const refreshSavedSessionsList = useCallback(async () => {
    const localList = listRevisionSessionsFromStorage(storageScope).map((s) => ({
      id: s.id,
      documentTitle: s.documentTitle,
      style: s.style,
      action: s.action,
      totalParagraphs: s.paragraphs.length,
      acceptedCount: getRevisionCounts(s.paragraphs).accepted,
      rejectedCount: getRevisionCounts(s.paragraphs).rejected,
      pendingCount: getRevisionCounts(s.paragraphs).pending,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      version: s.version,
    }));

    try {
      const res = await fetch('/api/humanizer/sessions', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (res.ok) {
        const json = await safeParseJsonResponse<{ sessions?: RevisionSessionSummary[] }>(
          res,
          'Unable to load revision sessions'
        );
        const serverList = Array.isArray(json.sessions) ? json.sessions : [];
        const merged = new Map<string, RevisionSessionSummary>();
        for (const item of localList) merged.set(item.id, item);
        for (const item of serverList) {
          const prev = merged.get(item.id);
          if (!prev || item.updatedAt >= prev.updatedAt) {
            merged.set(item.id, item);
          }
        }
        setSavedSessions(
          Array.from(merged.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
        return serverList;
      }
    } catch {
      // Fall back to local cache list silently during offline/transient reads
    }
    setSavedSessions(localList);
    return localList;
  }, [authToken, storageScope]);

  // Persist a session cleanly to BOTH local cache and backend SQLite without false-success reporting
  const persistSession = useCallback(
    (targetSession: RevisionSession): Promise<boolean> => {
      const nonce = ++latestSaveNonceRef.current;
      saveRevisionSessionToStorage(targetSession, storageScope);
      setSaveStatus('saving');
      setSaveError(null);

      const task = saveChainRef.current.then(async () => {
        try {
          const res = await fetch(`/api/humanizer/sessions/${encodeURIComponent(targetSession.id)}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            },
            body: JSON.stringify({ session: targetSession }),
          });
          const json = await safeParseJsonResponse<{
            ok?: boolean;
            savedAt?: string;
            session?: RevisionSession;
            error?: string;
          }>(res, `Workspace save failed (HTTP ${res.status})`);
          if (!res.ok || !json.ok) {
            throw new Error(json.error || `Workspace save failed (HTTP ${res.status})`);
          }
          if (json.session) {
            saveRevisionSessionToStorage(json.session, storageScope);
          }
          if (nonce === latestSaveNonceRef.current) {
            setSaveStatus('saved');
            setSaveError(null);
            setLastSavedAt(json.savedAt || new Date().toISOString());
          }
          void refreshSavedSessionsList();
        } catch (err) {
          if (nonce === latestSaveNonceRef.current) {
            const msg =
              err instanceof Error
                ? err.message
                : 'Failed to save revision decisions to workspace database.';
            setSaveStatus('error');
            setSaveError(msg);
          }
          throw err;
        }
      });

      saveChainRef.current = task.catch(() => undefined);
      return task.then(
        () => true,
        () => false
      );
    },
    [authToken, refreshSavedSessionsList, storageScope]
  );

  // Restore saved session on mount / refresh / tab switch, unless genuinely new initialText arrived
  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      const trimmedSeed = initialText?.trim() || '';
      const seedSig = trimmedSeed ? `${initialTitle ?? ''}:${trimmedSeed}` : '';
      const consumedSig = getConsumedSeedSignature(storageScope);

      if (trimmedSeed && seedSig !== consumedSig) {
        markSeedSignatureConsumed(seedSig, storageScope);
        clearActiveRevisionSessionPointer(storageScope);
        setText(initialText ?? '');
        setOriginalSnapshot(initialText ?? '');
        if (initialTitle) setDocumentTitle(initialTitle);
        setSession(null);
        setSaveStatus('idle');
        setSaveError(null);
        await refreshSavedSessionsList();
        return;
      }

      const localActive = loadActiveRevisionSessionFromStorage(storageScope);
      const serverSummaries = await refreshSavedSessionsList();
      if (cancelled) return;

      if (localActive) {
        // Check if server has a newer version of the same active session
        const serverMeta = serverSummaries.find((s) => s.id === localActive.id);
        let resolved = localActive;
        if (serverMeta && serverMeta.updatedAt > localActive.updatedAt) {
          try {
            const res = await fetch(`/api/humanizer/sessions/${encodeURIComponent(localActive.id)}`, {
              headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
            });
            if (res.ok) {
              const json = await safeParseJsonResponse<{ session?: RevisionSession }>(
                res,
                'Unable to load revision session'
              );
              if (json.session) {
                resolved = normalizeRevisionSession(json.session);
                saveRevisionSessionToStorage(resolved, storageScope);
              }
            }
          } catch {
            // Keep localActive
          }
        }
        if (cancelled) return;
        setSession(resolved);
        sessionRef.current = resolved;
        setDocumentTitle(resolved.documentTitle);
        setStyle(resolved.style);
        setOriginalSnapshot(resolved.originalManuscript);
        setText(resolved.assembledManuscript);
        setSaveStatus('saved');
        setLastSavedAt(resolved.updatedAt);
      } else if (!trimmedSeed && serverSummaries.length > 0) {
        try {
          const latestId = serverSummaries[0].id;
          const res = await fetch(`/api/humanizer/sessions/${encodeURIComponent(latestId)}`, {
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          });
          if (res.ok && !cancelled) {
            const json = await safeParseJsonResponse<{ session?: RevisionSession }>(
              res,
              'Unable to restore revision session'
            );
            if (json.session) {
              const restored = normalizeRevisionSession(json.session);
              saveRevisionSessionToStorage(restored, storageScope);
              setSession(restored);
              sessionRef.current = restored;
              setDocumentTitle(restored.documentTitle);
              setStyle(restored.style);
              setOriginalSnapshot(restored.originalManuscript);
              setText(restored.assembledManuscript);
              setSaveStatus('saved');
              setLastSavedAt(restored.updatedAt);
            }
          }
        } catch {
          // Non-fatal
        }
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [authToken, initialText, initialTitle, refreshSavedSessionsList, storageScope]);

  useEffect(() => {
    setStyle(preferences.preferredWritingStyle || 'Academic Research');
    setShowDiff(preferences.showOriginalVsRevised ?? true);
  }, [preferences.preferredWritingStyle, preferences.showOriginalVsRevised]);

  const handleRunHumanizer = async (action: HumanizerAction) => {
    setError(null);
    setSelectionNotice(null);
    setExportNotice(null);
    setShowFinalPreview(false);

    let targetText = text.trim();
    let isSelectionMode = false;
    let prefixText = '';
    let suffixText = '';

    if (action === 'humanize_selection') {
      const el = textareaRef.current;
      const start = el ? el.selectionStart : selectionRange?.start ?? 0;
      const end = el ? el.selectionEnd : selectionRange?.end ?? 0;
      const rawSelected = text.slice(start, end);
      const selectedTrimmed = rawSelected.trim();
      if (selectedTrimmed.length < 10) {
        setError(
          'Highlight at least 10 characters in the editor before clicking "Humanize Selected Text".'
        );
        return;
      }
      const leadingSpaces = rawSelected.slice(0, rawSelected.indexOf(selectedTrimmed));
      const trailingSpaces = rawSelected.slice(
        rawSelected.indexOf(selectedTrimmed) + selectedTrimmed.length
      );
      prefixText = text.slice(0, start) + leadingSpaces;
      suffixText = trailingSpaces + text.slice(end);
      targetText = selectedTrimmed;
      isSelectionMode = true;
    }

    if (targetText.length < 10) {
      setError('Enter or paste at least 10 characters of scientific text to process.');
      return;
    }

    const baselineManuscript = originalSnapshot || text;
    if (!originalSnapshot) {
      setOriginalSnapshot(text);
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoadingAction(action);
    try {
      const res = await fetch('/api/humanizer/rewrite', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          text: targetText,
          style,
          action,
          modelMode,
        }),
      });
      const json = await readApiJson<{ result: HumanizerResult }>(
        res,
        'Humanizer AI processing failed'
      );

      const hr = json.result;
      const nextSession = createRevisionSession({
        result: hr,
        documentTitle,
        originalManuscript: isSelectionMode ? text : baselineManuscript,
        prefixText,
        suffixText,
        initialDecision: 'PENDING',
      });

      sessionRef.current = nextSession;
      setSession(nextSession);
      setFilterMode('all');
      setSortMode('document_order');
      // Preserve original text in the editor until the user explicitly accepts revisions
      setText(nextSession.assembledManuscript);
      setSelectionNotice(
        isSelectionMode
          ? `Prepared ${nextSession.paragraphs.length} paragraph revision(s) for your selected passage. Review and accept/reject below.`
          : `Prepared ${nextSession.paragraphs.length} paragraph revision(s) for review. Original text is preserved until you accept changes.`
      );

      void persistSession(nextSession);
    } catch (err) {
      if (!isClientAbortError(err)) {
        setError(err instanceof Error ? err.message : 'Humanizer request failed');
      }
    } finally {
      abortRef.current = null;
      setLoadingAction(null);
    }
  };

  const handleParagraphDecision = (paragraphId: string, decision: RevisionDecision) => {
    const current = sessionRef.current;
    if (!current) return;

    const updated = applyParagraphDecision(current, paragraphId, decision);
    if (updated === current) {
      return;
    }

    sessionRef.current = updated;
    setSession(updated);
    setText(updated.assembledManuscript);
    void persistSession(updated);
  };

  const handleBulkDecision = (decision: RevisionDecision) => {
    const current = sessionRef.current;
    if (!current) return;

    const updated = applyBulkRevisionDecision(current, decision, 'all');
    if (updated === current) {
      return;
    }

    sessionRef.current = updated;
    setSession(updated);
    setText(updated.assembledManuscript);
    void persistSession(updated);
  };

  const handleOpenSavedSession = async (sessionId: string) => {
    setLoadingSessionId(sessionId);
    setError(null);
    try {
      let loaded: RevisionSession | null = null;
      const res = await fetch(`/api/humanizer/sessions/${encodeURIComponent(sessionId)}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (res.ok) {
        const json = await safeParseJsonResponse<{ session?: RevisionSession }>(
          res,
          'Unable to open saved revision session'
        );
        if (json.session) {
          loaded = normalizeRevisionSession(json.session);
        }
      }
      if (!loaded) {
        loaded = loadRevisionSessionByIdFromStorage(sessionId, storageScope);
      }
      if (!loaded) {
        throw new Error('Could not restore the selected revision session.');
      }

      saveRevisionSessionToStorage(loaded, storageScope);
      sessionRef.current = loaded;
      setSession(loaded);
      setDocumentTitle(loaded.documentTitle);
      setStyle(loaded.style);
      setOriginalSnapshot(loaded.originalManuscript);
      setText(loaded.assembledManuscript);
      setShowFinalPreview(false);
      setSaveStatus('saved');
      setSaveError(null);
      setLastSavedAt(loaded.updatedAt);
      setSelectionNotice(`Restored revision session "${loaded.documentTitle}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open saved revision session.');
    } finally {
      setLoadingSessionId(null);
    }
  };

  const handleDeleteSavedSession = async (sessionId: string) => {
    removeRevisionSessionFromStorage(sessionId, storageScope);
    try {
      await fetch(`/api/humanizer/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
    } catch {
      // ignore if only local
    }
    if (sessionRef.current?.id === sessionId) {
      sessionRef.current = null;
      setSession(null);
      setSaveStatus('idle');
      setSaveError(null);
    }
    await refreshSavedSessionsList();
  };

  const handleRestoreOriginal = () => {
    const restored = session?.originalManuscript || originalSnapshot || '';
    if (!restored) return;
    setText(restored);
    if (session) {
      const resetSession = applyBulkRevisionDecision(session, 'REVISION_REJECTED', 'all');
      sessionRef.current = resetSession;
      setSession(resetSession);
      void persistSession(resetSession);
    }
    setShowFinalPreview(false);
    setSelectionNotice('Original manuscript restored exactly. All revisions set to Original Retained.');
  };

  const handleCopy = async (targetContent?: string) => {
    const content = targetContent ?? session?.assembledManuscript ?? text;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedNotice('Copied final assembled manuscript to clipboard.');
      setTimeout(() => setCopiedNotice(null), 2500);
    } catch {
      setCopiedNotice('Clipboard access unavailable.');
    }
  };

  const handleExportManuscript = async (format: 'docx' | 'pdf' | 'md' | 'html') => {
    const targetText = (session ? session.assembledManuscript : text).trim();
    if (!targetText) return;

    setExportingFormat(format);
    setError(null);
    setExportNotice(null);
    try {
      const countsNow = session ? getRevisionCounts(session.paragraphs) : null;
      const res = await fetch('/api/humanizer/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          title: documentTitle,
          text: targetText,
          style,
          format,
          acceptedCount: countsNow?.accepted ?? 0,
          rejectedCount: countsNow?.rejected ?? 0,
        }),
      });
      if (!res.ok) {
        const json = await safeParseJsonResponse<{ error?: string }>(
          res,
          `Export failed (HTTP ${res.status})`
        );
        throw new Error(json.error || `Export failed (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName =
        documentTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 48) || 'revised_manuscript';
      a.href = url;
      a.download = `${safeName}.${format === 'md' ? 'md' : format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setExportNotice(`Exported final manuscript as ${format.toUpperCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export manuscript.');
    } finally {
      setExportingFormat(null);
    }
  };

  const counts = useMemo(
    () => (session ? getRevisionCounts(session.paragraphs) : null),
    [session]
  );

  const visibleParagraphs = useMemo(
    () => (session ? getVisibleParagraphs(session.paragraphs, filterMode, sortMode) : []),
    [session, filterMode, sortMode]
  );

  const activeManuscriptText = session ? session.assembledManuscript : text;
  const wordCount = activeManuscriptText.trim() ? activeManuscriptText.trim().split(/\s+/).length : 0;

  return (
    <div className="space-y-6">
      {/* Header & Integrity Notice */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#247BFA] dark:text-[#60A5FA]">
              Humanizer AI · Natural Scientific Writing & Editorial Engine
            </div>
            <h1 className="mt-1 font-display text-xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              {documentTitle}
            </h1>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
              Improves academic flow, clarity, transitions, and readability across biomedical drafts while checking quantitative figures, drug names, units, PMIDs, DOIs, and NCT identifiers for exact preservation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                clearActiveRevisionSessionPointer(storageScope);
                setText(SAMPLE_DRAFT);
                setOriginalSnapshot(SAMPLE_DRAFT);
                setDocumentTitle('Sample Phase 3 Semaglutide Draft');
                setSession(null);
                sessionRef.current = null;
                setSaveStatus('idle');
                setSaveError(null);
                setShowFinalPreview(false);
              }}
              className="rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
            >
              Load Sample Draft
            </button>
            {(originalSnapshot || session) && (
              <button
                type="button"
                onClick={handleRestoreOriginal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restore Original</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleCopy()}
              disabled={!activeManuscriptText.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-40 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Text</span>
            </button>
            {onApplyToDocument && (
              <button
                type="button"
                onClick={() => onApplyToDocument(activeManuscriptText)}
                disabled={!activeManuscriptText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-40"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>Apply to Document</span>
              </button>
            )}
          </div>
        </div>

        {/* Saved Review Sessions Bar */}
        {savedSessions.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#EEF2F7] pt-3 text-xs dark:border-[#233552]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#4B5B73] dark:text-[#AAB5C4]">
              <FolderOpen className="h-3.5 w-3.5 text-[#247BFA]" />
              Saved Reviews:
            </span>
            {savedSessions.slice(0, 4).map((item) => {
              const isCurrent = session?.id === item.id;
              return (
                <div
                  key={item.id}
                  className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] ${
                    isCurrent
                      ? 'border-[#247BFA] bg-[#247BFA]/10 font-semibold text-[#247BFA] dark:text-[#60A5FA]'
                      : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1]'
                  }`}
                >
                  <button
                    type="button"
                    disabled={loadingSessionId === item.id}
                    onClick={() => handleOpenSavedSession(item.id)}
                    className="hover:underline disabled:opacity-50"
                  >
                    {loadingSessionId === item.id ? 'Opening...' : item.documentTitle.slice(0, 26)} (
                    {item.acceptedCount}✓/{item.rejectedCount}✗/{item.pendingCount}⋯)
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete saved review ${item.documentTitle}`}
                    onClick={() => handleDeleteSavedSession(item.id)}
                    className="ml-0.5 rounded p-0.5 text-[#6C7D96] hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Controls Bar: Style + Diff Toggle */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-[#EEF2F7] pt-4 text-xs dark:border-[#233552]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">Writing Style:</span>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as HumanizerStyle)}
              className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
            >
              {HUMANIZER_STYLES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <span className="font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
              · {wordCount} words
            </span>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#4B5B73] dark:text-[#CBD5E1]">
            <input
              type="checkbox"
              checked={showDiff}
              onChange={(e) => setShowDiff(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-[#DCE3ED] accent-[#247BFA]"
            />
            <span>Show Side-by-Side Original vs. Assembled Manuscript</span>
          </label>
        </div>

        {/* 11 Scientific Editorial Actions */}
        <div className="mt-4 border-t border-[#EEF2F7] pt-4 dark:border-[#233552]">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#6C7D96] dark:text-[#AAB5C4]">
            Editorial Actions
          </div>
          <div className="flex flex-wrap gap-2">
            {HUMANIZER_ACTIONS.map((act) => {
              const isPrimary = act.id === 'humanize_document' || act.id === 'humanize_selection';
              const running = loadingAction === act.id;
              return (
                <button
                  key={act.id}
                  type="button"
                  disabled={loadingAction !== null}
                  onClick={() => handleRunHumanizer(act.id)}
                  title={act.desc}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                    isPrimary
                      ? 'bg-[#247BFA] font-semibold text-white hover:bg-[#1A68DE]'
                      : 'border border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] hover:border-[#247BFA]/50 hover:bg-white dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1] dark:hover:bg-[#101B2D]'
                  }`}
                >
                  {isPrimary ? <Sparkles className="h-3.5 w-3.5" /> : <Wand2 className="h-3 w-3" />}
                  <span>{running ? 'Processing...' : act.label}</span>
                </button>
              );
            })}
            {loadingAction && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>Stop</span>
              </button>
            )}
          </div>
        </div>

        {copiedNotice && (
          <div className="mt-3 text-xs font-medium text-[#138563] dark:text-[#20B78A]">
            {copiedNotice}
          </div>
        )}
        {exportNotice && (
          <div className="mt-3 text-xs font-medium text-[#138563] dark:text-[#20B78A]">
            {exportNotice}
          </div>
        )}
        {selectionNotice && (
          <div className="mt-3 text-xs font-medium text-[#247BFA] dark:text-[#60A5FA]">
            {selectionNotice}
          </div>
        )}
        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}
      </div>

      {/* Main Workspace: Editor + Optional Side-by-Side Original View */}
      <div className={`grid grid-cols-1 gap-6 ${showDiff && session ? 'lg:grid-cols-2' : ''}`}>
        {showDiff && session && (
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex items-center justify-between border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
              <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Original Input Snapshot
              </h2>
              <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                Preserved baseline (read-only)
              </span>
            </div>
            <div className="mt-3 max-h-[460px] overflow-y-auto whitespace-pre-line rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs leading-relaxed text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1]">
              {session.originalManuscript}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
            <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              {session ? 'Assembled Scientific Manuscript (Live)' : 'Scientific Manuscript Editor'}
            </h2>
            <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
              {session
                ? 'Updates dynamically from paragraph decisions below'
                : 'Highlight text to run Humanize Selection'}
            </span>
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            readOnly={Boolean(session)}
            onChange={(e) => {
              if (session) return;
              setText(e.target.value);
              if (!originalSnapshot) setOriginalSnapshot(e.target.value);
            }}
            onSelect={(e) => {
              const target = e.currentTarget;
              setSelectionRange({ start: target.selectionStart, end: target.selectionEnd });
            }}
            rows={16}
            placeholder="Paste a biomedical manuscript section, research abstract, literature discussion, or load a report section to refine scientific clarity and academic flow..."
            className={`mt-3 w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-sm leading-relaxed text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D] ${
              session ? 'cursor-default' : ''
            }`}
          />
          {session && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
              <span>
                Locked to Paragraph-by-Paragraph Revision Review so manual edits never desynchronize decisions.
              </span>
              <button
                type="button"
                onClick={() => {
                  clearActiveRevisionSessionPointer(storageScope);
                  setSession(null);
                  sessionRef.current = null;
                  setSaveStatus('idle');
                  setSaveError(null);
                }}
                className="font-semibold text-[#247BFA] hover:underline"
              >
                Unlock Freehand Editing
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Paragraph-by-Paragraph Review + Scientific Invariant Verification + 9-Point Quality Review */}
      {session && counts && (
        <div className="space-y-6">
          {/* Invariant Token Check & Integrity Disclaimer */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#20B78A]" />
                <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Scientific Integrity & 9-Point Writing Quality Review
                </h2>
              </div>
              <div className="font-mono text-xs tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                Invariant Scientific Tokens Preserved:{' '}
                <span className="font-bold text-[#138563] dark:text-[#20B78A]">
                  {session.qualityReview.invariantTokensPreserved}/
                  {session.qualityReview.invariantTokensTotal}
                </span>
              </div>
            </div>

            {session.qualityReview.missingInvariantTokens.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#F5C84C]/40 bg-[#F5C84C]/10 p-3 text-xs text-[#946800] dark:text-[#F5C84C]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Attention: Some quantitative/citation tokens were altered or omitted</span>
                </div>
                <div className="mt-1 font-mono text-[11px]">
                  Missing tokens: {session.qualityReview.missingInvariantTokens.join(', ')}
                </div>
              </div>
            )}

            {session.qualityReview.flaggedUnclearSegments.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#F5C84C]/40 bg-[#F5C84C]/10 p-3 text-xs text-[#946800] dark:text-[#F5C84C]">
                <div className="font-semibold">Flagged Unclear Scientific Statements</div>
                <ul className="mt-1 space-y-1">
                  {session.qualityReview.flaggedUnclearSegments.map((msg, idx) => (
                    <li key={idx}>• {msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['1. Grammar', session.qualityReview.grammar],
                ['2. Clarity', session.qualityReview.clarity],
                ['3. Readability', session.qualityReview.readability],
                ['4. Paragraph Coherence', session.qualityReview.paragraphCoherence],
                ['5. Terminology Consistency', session.qualityReview.terminologyConsistency],
                ['6. Academic Tone', session.qualityReview.academicTone],
                ['7. Repetition Reduction', session.qualityReview.repetitionReduction],
                ['8. Citation Preservation', session.qualityReview.citationPreservation],
                ['9. Potential Meaning Changes', session.qualityReview.potentialMeaningChanges],
              ].map(([label, val]) => (
                <div
                  key={label}
                  className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs dark:border-[#233552] dark:bg-[#0D1625]"
                >
                  <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">{label}</div>
                  <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">{val}</p>
                </div>
              ))}
            </div>

            <p className="mt-4 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-[11px] text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
              {session.qualityReview.integrityDisclaimer}
            </p>
          </div>

          {/* Paragraph-by-Paragraph Accept / Reject Controls */}
          <div
            ref={reviewSectionRef}
            className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="flex flex-col gap-3 border-b border-[#EEF2F7] pb-4 dark:border-[#233552] lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    Paragraph-by-Paragraph Revision Review ({counts.total})
                  </h2>

                  {/* Real Persistence Feedback Indicator */}
                  {saveStatus === 'saving' && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#247BFA]/30 bg-[#247BFA]/10 px-2 py-0.5 text-[11px] font-medium text-[#247BFA] dark:text-[#60A5FA]">
                      <Clock className="h-3 w-3 animate-spin" />
                      <span>Saving decisions...</span>
                    </span>
                  )}
                  {saveStatus === 'saved' && (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#20B78A]/30 bg-[#20B78A]/10 px-2 py-0.5 text-[11px] font-medium text-[#138563] dark:text-[#20B78A]">
                      <Save className="h-3 w-3" />
                      <span>
                        Saved to Workspace
                        {lastSavedAt ? ` · ${new Date(lastSavedAt).toLocaleTimeString()}` : ''}
                      </span>
                    </span>
                  )}
                  {saveStatus === 'error' && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                      <AlertTriangle className="h-3 w-3" />
                      <span>Save Failed</span>
                      <button
                        type="button"
                        onClick={() => session && void persistSession(session)}
                        className="underline hover:text-rose-900 dark:hover:text-white"
                      >
                        Retry Save
                      </button>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                  Review each paragraph independently. Pending paragraphs retain their original text until you explicitly accept a revision.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={counts.total === 0 || counts.accepted === counts.total}
                  onClick={() => handleBulkDecision('REVISION_ACCEPTED')}
                  className="rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-3 py-1.5 text-xs font-semibold text-[#138563] hover:bg-[#20B78A]/20 disabled:opacity-45 dark:text-[#20B78A]"
                >
                  Accept All
                </button>
                <button
                  type="button"
                  disabled={counts.total === 0 || counts.rejected === counts.total}
                  onClick={() => handleBulkDecision('REVISION_REJECTED')}
                  className="rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#4B5B73] hover:bg-[#F5F7FA] disabled:opacity-45 dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
                >
                  Reject All (Keep Original)
                </button>
              </div>
            </div>

            {saveError && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                <span>
                  Workspace database persistence failed: {saveError}. Your latest selections are staged locally; click Retry Save to persist.
                </span>
                <button
                  type="button"
                  onClick={() => session && void persistSession(session)}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                >
                  Retry Save
                </button>
              </div>
            )}

            {/* Status Counters + Filter / Order Controls */}
            <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                <span className="rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-semibold text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]">
                  Total: {counts.total}
                </span>
                <span className="rounded-lg border border-amber-300/60 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/40 dark:text-[#F5C84C]">
                  Pending: {counts.pending}
                </span>
                <span className="rounded-lg border border-[#20B78A]/40 bg-[#20B78A]/10 px-2.5 py-1 font-semibold text-[#138563] dark:text-[#20B78A]">
                  Accepted: {counts.accepted}
                </span>
                <span className="rounded-lg border border-[#DCE3ED] bg-white px-2.5 py-1 font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#CBD5E1]">
                  Original Retained: {counts.rejected}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="Filter paragraphs by review status"
                  value={filterMode}
                  onChange={(e) => setFilterMode(e.target.value as RevisionFilterMode)}
                  className="rounded-xl border border-[#DCE3ED] bg-white px-2.5 py-1.5 text-xs text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]"
                >
                  <option value="all">Show: All ({counts.total})</option>
                  <option value="pending">Show: Pending ({counts.pending})</option>
                  <option value="accepted">Show: Accepted ({counts.accepted})</option>
                  <option value="rejected">Show: Original Retained ({counts.rejected})</option>
                  <option value="flagged">Show: Flagged</option>
                </select>
                <div className="inline-flex items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-2.5 py-1.5 dark:border-[#233552] dark:bg-[#15233A]">
                  <ArrowUpDown className="h-3.5 w-3.5 text-[#6C7D96]" />
                  <select
                    aria-label="Sort review paragraphs"
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as RevisionSortMode)}
                    className="bg-transparent text-xs text-[#101B2D] focus:outline-none dark:text-[#F5F7FA]"
                  >
                    <option value="document_order">Order: Document Order</option>
                    <option value="pending_first">Order: Pending First</option>
                    <option value="reverse_order">Order: Reverse Document</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Review Completed Summary & Controls */}
            {counts.isComplete && (
              <div className="mt-4 rounded-2xl border border-[#20B78A]/50 bg-[#20B78A]/10 p-4 dark:bg-[#20B78A]/10">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold text-[#138563] dark:text-[#20B78A]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>Review Completed — Final Manuscript Assembled</span>
                    </div>
                    <p className="mt-1 text-xs text-[#101B2D] dark:text-[#CBD5E1]">
                      All {counts.total} paragraph(s) reviewed: <strong>{counts.accepted}</strong>{' '}
                      revision(s) accepted and <strong>{counts.rejected}</strong> original paragraph(s) retained.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowFinalPreview((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#247BFA]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#247BFA] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#60A5FA]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>
                        {showFinalPreview ? 'Hide Final Preview' : 'Preview Final Manuscript'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(session.assembledManuscript)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy Final Manuscript</span>
                    </button>
                    {(['docx', 'pdf', 'md', 'html'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={exportingFormat !== null}
                        onClick={() => void handleExportManuscript(fmt)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        <span>
                          {exportingFormat === fmt
                            ? `Exporting...`
                            : `Export ${fmt.toUpperCase()}`}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setShowFinalPreview(false);
                        setFilterMode('all');
                        reviewSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 text-xs font-medium text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#CBD5E1]"
                    >
                      Return to Review & Edit Decisions
                    </button>
                  </div>
                </div>

                {showFinalPreview && (
                  <div className="mt-4 rounded-xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#0D1625]">
                    <div className="mb-2 flex items-center justify-between border-b border-[#EEF2F7] pb-2 text-xs dark:border-[#233552]">
                      <span className="font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                        Final Assembled Manuscript Preview ({wordCount} words · {counts.total} paragraphs)
                      </span>
                      <span className="font-mono text-[11px] text-[#138563] dark:text-[#20B78A]">
                        Verified Order & Decisions Applied
                      </span>
                    </div>
                    <div className="max-h-96 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-[#101B2D] dark:text-[#F5F7FA]">
                      {session.assembledManuscript}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Individual Paragraph Revision Cards */}
            <div className="mt-4 space-y-4">
              {visibleParagraphs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#DCE3ED] p-6 text-center text-xs text-[#6C7D96] dark:border-[#233552] dark:text-[#AAB5C4]">
                  No paragraphs match the current filter. Switch filter to &quot;All&quot; to view every paragraph in this revision session.
                </div>
              ) : (
                visibleParagraphs.map((seg: RevisionParagraph) => {
                  const isPending = seg.decision === 'PENDING';
                  const isAccepted = seg.decision === 'REVISION_ACCEPTED';
                  const isRejected = seg.decision === 'REVISION_REJECTED';

                  const cardBorderClass = isAccepted
                    ? 'border-[#20B78A]/50 bg-[#20B78A]/[0.03]'
                    : isRejected
                      ? 'border-[#6C7D96]/40 bg-[#F5F7FA]/60 dark:bg-[#0D1625]/60'
                      : 'border-amber-300/60 bg-amber-50/20 dark:border-amber-700/40 dark:bg-amber-950/10';

                  const statusTextClass = isAccepted
                    ? 'text-[#138563] dark:text-[#20B78A]'
                    : isRejected
                      ? 'text-[#4B5B73] dark:text-[#CBD5E1]'
                      : 'text-amber-700 dark:text-[#F5C84C]';

                  const statusDisplayLabel = isAccepted
                    ? 'REVISION ACCEPTED'
                    : isRejected
                      ? 'REVISION REJECTED / ORIGINAL RETAINED'
                      : 'PENDING REVIEW (ORIGINAL PRESERVED)';

                  return (
                    <div
                      key={seg.id}
                      data-paragraph-id={seg.id}
                      data-decision={seg.decision}
                      className={`rounded-xl border p-4 transition-colors dark:border-[#233552] ${cardBorderClass}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold text-[#4B5B73] dark:text-[#AAB5C4]">
                          <span>Paragraph {seg.order + 1}</span>
                          {seg.isHeading && (
                            <span className="rounded border border-[#247BFA]/30 bg-[#247BFA]/10 px-1.5 py-0.5 text-[10px] text-[#247BFA] dark:text-[#60A5FA]">
                              HEADING
                            </span>
                          )}
                          <span>· Status:</span>
                          <span className={statusTextClass}>{statusDisplayLabel}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            aria-pressed={isAccepted}
                            onClick={() => handleParagraphDecision(seg.id, 'REVISION_ACCEPTED')}
                            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors ${
                              isAccepted
                                ? 'bg-[#20B78A] text-white shadow-xs'
                                : 'border border-[#DCE3ED] bg-white text-[#4B5B73] hover:border-[#20B78A]/50 hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                            }`}
                          >
                            <Check className="h-3 w-3" />
                            <span>Accept Revision</span>
                          </button>
                          <button
                            type="button"
                            aria-pressed={isRejected}
                            onClick={() => handleParagraphDecision(seg.id, 'REVISION_REJECTED')}
                            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium transition-colors ${
                              isRejected
                                ? 'bg-[#101B2D] text-white dark:bg-[#233552]'
                                : 'border border-[#DCE3ED] bg-white text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#AAB5C4]'
                            }`}
                          >
                            <X className="h-3 w-3" />
                            <span>Reject (Keep Original)</span>
                          </button>
                        </div>
                      </div>

                      {seg.flaggedForScientificReview && (
                        <div className="mb-3 flex items-start gap-2 rounded-xl border border-[#F5C84C]/40 bg-[#F5C84C]/10 p-2.5 text-xs text-[#946800] dark:text-[#F5C84C]">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            <strong>Scientific Review Flag:</strong>{' '}
                            {seg.reviewFlagReason ||
                              'Statement phrasing was flagged for manual factual verification.'}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div
                          className={`rounded-xl border p-3 text-xs leading-relaxed ${
                            isPending || isRejected
                              ? 'border-[#101B2D]/30 bg-white text-[#101B2D] dark:border-[#60A5FA]/40 dark:bg-[#0D1625] dark:text-[#F5F7FA]'
                              : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">
                            <span>Original</span>
                            {(isPending || isRejected) && (
                              <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                                Active in Manuscript
                              </span>
                            )}
                          </div>
                          <div className="whitespace-pre-wrap">{seg.originalText}</div>
                        </div>

                        <div
                          className={`rounded-xl border p-3 text-xs leading-relaxed ${
                            isAccepted
                              ? 'border-[#20B78A]/60 bg-[#20B78A]/10 text-[#101B2D] dark:text-[#F5F7FA]'
                              : 'border-[#247BFA]/30 bg-[#247BFA]/5 text-[#101B2D] dark:border-[#247BFA]/40 dark:bg-[#247BFA]/10 dark:text-[#F5F7FA]'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase text-[#247BFA] dark:text-[#60A5FA]">
                            <span>Revised ({session.style})</span>
                            {isAccepted && (
                              <span className="font-semibold text-[#138563] dark:text-[#20B78A]">
                                Active in Manuscript
                              </span>
                            )}
                          </div>
                          <div className="whitespace-pre-wrap">{seg.revisedText}</div>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                        <span>Editorial rationale: {seg.rationale}</span>
                        {!isPending && (
                          <button
                            type="button"
                            onClick={() => handleParagraphDecision(seg.id, 'PENDING')}
                            className="font-medium text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                          >
                            Reset to Pending
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
