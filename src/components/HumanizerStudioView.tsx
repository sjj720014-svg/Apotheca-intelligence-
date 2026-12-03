import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  GeminiModelMode,
  HumanizerAction,
  HumanizerResult,
  HumanizerRevisionSegment,
  HumanizerStyle,
  UserPreferences,
} from '../types/apotheca.ts';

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

const SAMPLE_DRAFT = `In the phase 3 clinical evaluation (NCT03574597), semaglutide 2.4 mg once weekly was administered to adults with obesity. Additionally, the study demonstrated a mean body weight reduction of 14.9% at week 68 compared with 2.4% for placebo (p < 0.001, PMID:33567185). Furthermore, semaglutide acts as a GLP-1 receptor agonist that stimulates glucose-dependent insulin secretion and reduces gastric emptying. In conclusion, the findings demonstrate clinically meaningful weight reduction, although gastrointestinal adverse events occurred in 74.2% of participants and long-term cardiovascular durability requires ongoing evaluation.`;

export function HumanizerStudioView({
  modelMode,
  authToken,
  preferences,
  initialText,
  initialTitle,
  onApplyToDocument,
}: HumanizerStudioViewProps) {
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

  const [result, setResult] = useState<HumanizerResult | null>(null);
  const [segmentDecisions, setSegmentDecisions] = useState<
    Record<string, 'accepted' | 'rejected'>
  >({});
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (initialText && initialText.trim()) {
      setText(initialText);
      setOriginalSnapshot(initialText);
      if (initialTitle) setDocumentTitle(initialTitle);
      setResult(null);
      setSegmentDecisions({});
    }
  }, [initialText, initialTitle]);

  useEffect(() => {
    setStyle(preferences.preferredWritingStyle || 'Academic Research');
    setShowDiff(preferences.showOriginalVsRevised ?? true);
  }, [preferences.preferredWritingStyle, preferences.showOriginalVsRevised]);

  const compileFinalText = (
    res: HumanizerResult,
    decisions: Record<string, 'accepted' | 'rejected'>
  ): string => {
    return res.segments
      .map((seg) => (decisions[seg.id] === 'rejected' ? seg.originalText : seg.revisedText))
      .join('\n\n');
  };

  const handleRunHumanizer = async (action: HumanizerAction) => {
    setError(null);
    setSelectionNotice(null);

    let targetText = text.trim();
    let isSelectionMode = false;
    let selStart = 0;
    let selEnd = text.length;

    if (action === 'humanize_selection') {
      const el = textareaRef.current;
      const start = el ? el.selectionStart : selectionRange?.start ?? 0;
      const end = el ? el.selectionEnd : selectionRange?.end ?? 0;
      const selected = text.slice(start, end).trim();
      if (selected.length < 10) {
        setError(
          'Highlight at least 10 characters in the editor before clicking "Humanize Selected Text".'
        );
        return;
      }
      targetText = selected;
      isSelectionMode = true;
      selStart = start;
      selEnd = end;
    }

    if (targetText.length < 10) {
      setError('Enter or paste at least 10 characters of scientific text to process.');
      return;
    }

    if (!originalSnapshot) {
      setOriginalSnapshot(text);
    }

    setLoadingAction(action);
    try {
      const res = await fetch('/api/humanizer/rewrite', {
        method: 'POST',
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
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Humanizer AI processing failed');

      const hr = json.result as HumanizerResult;
      const initialDecisions: Record<string, 'accepted' | 'rejected'> = {};
      for (const seg of hr.segments) {
        initialDecisions[seg.id] = 'accepted';
      }

      setResult(hr);
      setSegmentDecisions(initialDecisions);

      if (isSelectionMode) {
        const nextFull = text.slice(0, selStart) + hr.revisedText + text.slice(selEnd);
        setText(nextFull);
        setSelectionNotice('Selected passage refined and merged into the document.');
      } else {
        setText(hr.revisedText);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Humanizer request failed');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleDecision = (seg: HumanizerRevisionSegment, decision: 'accepted' | 'rejected') => {
    if (!result) return;
    const next = { ...segmentDecisions, [seg.id]: decision };
    setSegmentDecisions(next);
    if (result.action !== 'humanize_selection') {
      setText(compileFinalText(result, next));
    }
  };

  const handleBulkDecision = (decision: 'accepted' | 'rejected') => {
    if (!result) return;
    const next: Record<string, 'accepted' | 'rejected'> = {};
    for (const seg of result.segments) {
      next[seg.id] = decision;
    }
    setSegmentDecisions(next);
    if (result.action !== 'humanize_selection') {
      setText(compileFinalText(result, next));
    }
  };

  const handleRestoreOriginal = () => {
    if (!originalSnapshot && !result?.originalText) return;
    const restored = originalSnapshot || result?.originalText || '';
    setText(restored);
    setResult(null);
    setSegmentDecisions({});
    setSelectionNotice('Original text restored.');
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice('Copied current manuscript text.');
      setTimeout(() => setCopiedNotice(null), 2200);
    } catch {
      setCopiedNotice('Clipboard access unavailable.');
    }
  };

  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;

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
                setText(SAMPLE_DRAFT);
                setOriginalSnapshot(SAMPLE_DRAFT);
                setDocumentTitle('Sample Phase 3 Semaglutide Draft');
                setResult(null);
              }}
              className="rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
            >
              Load Sample Draft
            </button>
            {(originalSnapshot || result) && (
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
              onClick={handleCopy}
              disabled={!text.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-40 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Text</span>
            </button>
            {onApplyToDocument && (
              <button
                type="button"
                onClick={() => onApplyToDocument(text)}
                disabled={!text.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-40"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>Apply to Document</span>
              </button>
            )}
          </div>
        </div>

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
            <span>Show Side-by-Side Original vs. Revised</span>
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
          </div>
        </div>

        {copiedNotice && (
          <div className="mt-3 text-xs font-medium text-[#138563] dark:text-[#20B78A]">
            {copiedNotice}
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
      <div className={`grid grid-cols-1 gap-6 ${showDiff && result ? 'lg:grid-cols-2' : ''}`}>
        {showDiff && result && (
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex items-center justify-between border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
              <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Original Input Snapshot
              </h2>
              <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">Read-only baseline</span>
            </div>
            <div className="mt-3 max-h-[460px] overflow-y-auto whitespace-pre-line rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs leading-relaxed text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1]">
              {result.originalText}
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
            <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              {result ? 'Revised Scientific Manuscript (Editable)' : 'Scientific Manuscript Editor'}
            </h2>
            <span className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
              Highlight text to run Humanize Selection
            </span>
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!originalSnapshot) setOriginalSnapshot(e.target.value);
            }}
            onSelect={(e) => {
              const target = e.currentTarget;
              setSelectionRange({ start: target.selectionStart, end: target.selectionEnd });
            }}
            rows={16}
            placeholder="Paste a biomedical manuscript section, research abstract, literature discussion, or load a report section to refine scientific clarity and academic flow..."
            className="mt-3 w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-sm leading-relaxed text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
          />
        </div>
      </div>

      {/* Paragraph-by-Paragraph Review + Scientific Invariant Verification + 9-Point Quality Review */}
      {result && (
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
                  {result.qualityReview.invariantTokensPreserved}/
                  {result.qualityReview.invariantTokensTotal}
                </span>
              </div>
            </div>

            {result.qualityReview.missingInvariantTokens.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#F5C84C]/40 bg-[#F5C84C]/10 p-3 text-xs text-[#946800] dark:text-[#F5C84C]">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Attention: Some quantitative/citation tokens were altered or omitted</span>
                </div>
                <div className="mt-1 font-mono text-[11px]">
                  Missing tokens: {result.qualityReview.missingInvariantTokens.join(', ')}
                </div>
              </div>
            )}

            {result.qualityReview.flaggedUnclearSegments.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#F5C84C]/40 bg-[#F5C84C]/10 p-3 text-xs text-[#946800] dark:text-[#F5C84C]">
                <div className="font-semibold">Flagged Unclear Scientific Statements</div>
                <ul className="mt-1 space-y-1">
                  {result.qualityReview.flaggedUnclearSegments.map((msg, idx) => (
                    <li key={idx}>• {msg}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['1. Grammar', result.qualityReview.grammar],
                ['2. Clarity', result.qualityReview.clarity],
                ['3. Readability', result.qualityReview.readability],
                ['4. Paragraph Coherence', result.qualityReview.paragraphCoherence],
                ['5. Terminology Consistency', result.qualityReview.terminologyConsistency],
                ['6. Academic Tone', result.qualityReview.academicTone],
                ['7. Repetition Reduction', result.qualityReview.repetitionReduction],
                ['8. Citation Preservation', result.qualityReview.citationPreservation],
                ['9. Potential Meaning Changes', result.qualityReview.potentialMeaningChanges],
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
              {result.qualityReview.integrityDisclaimer}
            </p>
          </div>

          {/* Paragraph-by-Paragraph Accept / Reject Controls */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
              <div>
                <h2 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Paragraph-by-Paragraph Revision Review ({result.segments.length})
                </h2>
                <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                  Accept or reject individual paragraph edits to assemble the exact manuscript.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleBulkDecision('accepted')}
                  className="rounded-xl border border-[#20B78A]/30 bg-[#20B78A]/10 px-3 py-1.5 text-xs font-semibold text-[#138563] hover:bg-[#20B78A]/15 dark:text-[#20B78A]"
                >
                  Accept All
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkDecision('rejected')}
                  className="rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]"
                >
                  Reject All (Keep Original)
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              {result.segments.map((seg) => {
                const decision = segmentDecisions[seg.id] ?? 'accepted';
                return (
                  <div
                    key={seg.id}
                    className="rounded-xl border border-[#DCE3ED] p-4 dark:border-[#233552]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                      <span className="font-mono text-xs font-semibold text-[#4B5B73] dark:text-[#AAB5C4]">
                        Paragraph {seg.index + 1} · Status:{' '}
                        <span
                          className={
                            decision === 'accepted'
                              ? 'text-[#138563] dark:text-[#20B78A]'
                              : 'text-[#6C7D96] dark:text-[#AAB5C4]'
                          }
                        >
                          {decision === 'accepted' ? 'REVISION ACCEPTED' : 'ORIGINAL KEPT'}
                        </span>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleDecision(seg, 'accepted')}
                          className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium ${
                            decision === 'accepted'
                              ? 'bg-[#20B78A] text-white'
                              : 'border border-[#DCE3ED] text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4]'
                          }`}
                        >
                          <Check className="h-3 w-3" />
                          <span>Accept Revision</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(seg, 'rejected')}
                          className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-medium ${
                            decision === 'rejected'
                              ? 'bg-[#101B2D] text-white dark:bg-[#233552]'
                              : 'border border-[#DCE3ED] text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4]'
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
                      <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs leading-relaxed text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                        <div className="mb-1 font-mono text-[10px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">
                          Original
                        </div>
                        {seg.originalText}
                      </div>
                      <div className="rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/5 p-3 text-xs leading-relaxed text-[#101B2D] dark:border-[#247BFA]/40 dark:bg-[#247BFA]/10 dark:text-[#F5F7FA]">
                        <div className="mb-1 font-mono text-[10px] uppercase text-[#247BFA] dark:text-[#60A5FA]">
                          Revised ({result.style})
                        </div>
                        {seg.revisedText}
                      </div>
                    </div>
                    <div className="mt-2 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                      Editorial rationale: {seg.rationale}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
