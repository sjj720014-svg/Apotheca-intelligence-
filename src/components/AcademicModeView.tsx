import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GraduationCap,
  Layers,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AcademicStudyPack, GeminiModelMode } from '../types/apotheca.ts';
import { reportClientError, safeExternalHref } from '../utils/safeUrl.ts';

interface AcademicModeViewProps {
  modelMode: GeminiModelMode;
  authToken: string | null;
}

type AcademicSubTab = 'guide' | 'quiz' | 'flashcards';

export function AcademicModeView({ modelMode, authToken }: AcademicModeViewProps) {
  const [packs, setPacks] = useState<AcademicStudyPack[]>([]);
  const [activePack, setActivePack] = useState<AcademicStudyPack | null>(null);
  const [subTab, setSubTab] = useState<AcademicSubTab>('guide');

  const [inputMode, setInputMode] = useState<'topic' | 'upload'>('topic');
  const [topicOrText, setTopicOrText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState('PharmD / Graduate');
  const [questionCount, setQuestionCount] = useState(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Interactive Quiz State
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, number>>({});
  const [tfAnswers, setTfAnswers] = useState<Record<string, boolean>>({});
  const [showQuizResults, setShowQuizResults] = useState(false);

  // Interactive Flashcards State
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);

  const loadPacks = useCallback(async () => {
    try {
      const res = await fetch('/api/academic/packs', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        setError(errJson.error || 'Unable to load saved study packs.');
        return;
      }
      const json = await res.json();
      const list = (json.packs ?? []) as AcademicStudyPack[];
      setPacks(list);
      setActivePack((prev) => {
        if (prev && list.some((p) => p.id === prev.id)) return prev;
        return list[0] ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved study packs.');
      reportClientError('AcademicModeView.loadPacks', err);
    }
  }, [authToken]);

  useEffect(() => {
    loadPacks();
  }, [loadPacks]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (file.size > 1_500_000) {
      setError('Uploaded lecture file exceeds 1.5 MB text limit. Please upload a shorter excerpt.');
      return;
    }
    try {
      const text = await file.text();
      setInputMode('upload');
      setFileName(file.name);
      setTopicOrText(text.slice(0, 18000));
    } catch (err) {
      reportClientError('AcademicModeView.fileUpload', err);
      setError('Unable to read text from uploaded file. Use .txt, .md, or paste lecture notes.');
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topicOrText.trim()) {
      setError('Enter a pharmacology/medicinal chemistry topic or upload/paste lecture text.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/academic/generate', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          topicOrText: topicOrText.trim(),
          isUploadedDocument: inputMode === 'upload',
          fileName,
          questionCount,
          difficulty,
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Academic study pack generation failed');
      const created = json.pack as AcademicStudyPack;
      setPacks((prev) => [created, ...prev]);
      setActivePack(created);
      setMcqAnswers({});
      setTfAnswers({});
      setShowQuizResults(false);
      setCardIndex(0);
      setCardFlipped(false);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Generation failed');
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleDeletePack = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/academic/packs/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to delete study pack');
      }
      const next = packs.filter((p) => p.id !== id);
      setPacks(next);
      if (activePack?.id === id) setActivePack(next[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete study pack');
      reportClientError('AcademicModeView.deletePack', err);
    }
  };

  const quizScore = activePack
    ? activePack.mcqs.filter((q) => mcqAnswers[q.id] === q.correctIndex).length +
      activePack.trueFalseQuestions.filter((tf) => tfAnswers[tf.id] === tf.answer).length
    : 0;
  const totalQuestions = activePack
    ? activePack.mcqs.length + activePack.trueFalseQuestions.length
    : 0;

  return (
    <div className="space-y-6">
      {/* Generator & Document Upload Panel */}
      <form
        onSubmit={handleGenerate}
        className="space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
          <div>
            <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Academic Mode — Study Guides, Document Analysis & Assessments
            </h2>
            <p className="text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              Generate board-style MCQs, True/False questions, and flashcards from any pharmacology topic or uploaded lecture/article while preserving your uploaded terminology separately from PubMed checks.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setInputMode('topic')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                inputMode === 'topic'
                  ? 'bg-[#247BFA] text-white'
                  : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
              }`}
            >
              Pharmacology Topic
            </button>
            <button
              type="button"
              onClick={() => setInputMode('upload')}
              className={`rounded-xl px-3.5 py-2 text-xs font-semibold ${
                inputMode === 'upload'
                  ? 'bg-[#247BFA] text-white'
                  : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
              }`}
            >
              Uploaded Lecture / Paper
            </button>
          </div>
        </div>

        {inputMode === 'upload' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[#DCE3ED] bg-[#F5F7FA] p-3 text-xs dark:border-[#233552] dark:bg-[#0D1625]">
            <div className="flex items-center gap-2 text-[#4B5B73] dark:text-[#AAB5C4]">
              <Upload className="h-4 w-4 text-[#247BFA]" />
              <span>
                {fileName
                  ? `Loaded: ${fileName}`
                  : 'Upload lecture notes (.txt, .md, .csv) or paste paper text below'}
              </span>
            </div>
            <label className="cursor-pointer rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#F5F7FA]">
              Choose Text File
              <input
                type="file"
                accept=".txt,.md,.csv,.json"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>
        )}

        <textarea
          rows={inputMode === 'upload' ? 5 : 2}
          value={topicOrText}
          onChange={(e) => setTopicOrText(e.target.value)}
          placeholder={
            inputMode === 'upload'
              ? 'Paste lecture notes, syllabus excerpt, or scientific paper text here. Apotheca Intelligence will preserve your exact uploaded terminology...'
              : 'e.g. Autonomic pharmacology: Beta-adrenergic blockers SAR, selectivity, and clinical indications'
          }
          className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2.5 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-[#4B5B73] dark:text-[#AAB5C4]">
              <span>Level:</span>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}
                className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="Undergraduate Pharmacy">Undergraduate Pharmacy</option>
                <option value="PharmD / Graduate">PharmD / Graduate</option>
                <option value="NAPLEX / Board Review">NAPLEX / Board Review</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[#4B5B73] dark:text-[#AAB5C4]">
              <span>MCQs:</span>
              <select
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value={4}>4</option>
                <option value={5}>5</option>
                <option value={7}>7</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#247BFA] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <GraduationCap className="h-4 w-4" />
              <span>{loading ? 'Synthesizing Study Pack...' : 'Generate Study Pack'}</span>
            </button>
            {loading && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}
      </form>

      {/* Saved Study Packs Selector */}
      {packs.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCE3ED] bg-white px-4 py-3 dark:border-[#233552] dark:bg-[#15233A]">
          <span className="text-xs font-semibold text-[#6C7D96] dark:text-[#AAB5C4]">Saved Study Packs:</span>
          {packs.map((pk) => (
            <div key={pk.id} className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setActivePack(pk);
                  setMcqAnswers({});
                  setTfAnswers({});
                  setShowQuizResults(false);
                  setCardIndex(0);
                  setCardFlipped(false);
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                  activePack?.id === pk.id
                    ? 'border-[#247BFA] bg-[#247BFA]/10 text-[#247BFA] dark:text-[#60A5FA]'
                    : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
                }`}
              >
                {pk.title.slice(0, 42)}
              </button>
              <button
                type="button"
                onClick={() => handleDeletePack(pk.id)}
                aria-label="Delete study pack"
                className="rounded-lg p-1 text-[#6C7D96] hover:text-rose-600 dark:text-[#AAB5C4]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Active Study Pack Workspace */}
      {activePack && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
            <div>
              <div className="font-mono text-[10px] uppercase text-[#247BFA] dark:text-[#60A5FA]">
                {activePack.sourceType === 'upload'
                  ? `Uploaded Source (${activePack.fileName || 'Document Excerpt'})`
                  : 'Pharmacology Study Guide'}
              </div>
              <h3 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                {activePack.title}
              </h3>
              <p className="mt-0.5 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">{activePack.preserveUploadedTermsNote}</p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['guide', 'Study Guide', BookOpen],
                  ['quiz', `Interactive Quiz (${totalQuestions})`, CheckCircle2],
                  ['flashcards', `Flashcards (${activePack.flashcards.length})`, Layers],
                ] as Array<[AcademicSubTab, string, typeof BookOpen]>
              ).map(([tabId, label, Icon]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setSubTab(tabId)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                    subTab === tabId
                      ? 'bg-[#247BFA] text-white'
                      : 'bg-[#F5F7FA] text-[#4B5B73] dark:bg-[#0D1625] dark:text-[#AAB5C4]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {subTab === 'guide' && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                {activePack.explanationSections.map((sec, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]"
                  >
                    <h4 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      {sec.heading}
                    </h4>
                    <p className="mt-2 whitespace-pre-line leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                      {sec.content}
                    </p>
                    <div className="mt-3 border-t border-[#EEF2F7] pt-2 text-[11px] text-[#247BFA] dark:border-[#233552] dark:text-[#60A5FA]">
                      Terminology Note: {sec.terminologyNotes}
                    </div>
                  </div>
                ))}

                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                  <h4 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    High-Yield Revision Summary
                  </h4>
                  <p className="mt-2 whitespace-pre-line leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                    {activePack.revisionSummary}
                  </p>
                </div>
              </div>

              <div className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                  <h4 className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Key Terms & Definitions
                  </h4>
                  <div className="mt-2 space-y-2.5">
                    {activePack.keyConcepts.map((kc, idx) => (
                      <div
                        key={idx}
                        className="border-b border-[#EEF2F7] pb-2 last:border-b-0 dark:border-[#233552]"
                      >
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {kc.term}
                        </div>
                        <div className="mt-0.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {kc.definition}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {activePack.externalVerificationNotes.length > 0 && (
                  <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                    <h4 className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      External PubMed Verification Notes (Separated)
                    </h4>
                    <div className="mt-2 space-y-2">
                      {activePack.externalVerificationNotes.map((ev, idx) => (
                        <div key={idx} className="rounded-xl bg-[#F5F7FA] p-2.5 dark:bg-[#0D1625]">
                          <div className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                            {ev.claim}
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                            <span>{ev.status}</span>
                            {safeExternalHref(ev.url) && (
                              <a
                                href={safeExternalHref(ev.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                              >
                                <span>PubMed</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {subTab === 'quiz' && (
            <div className="space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F7] pb-3 dark:border-[#233552]">
                <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Multiple-Choice & True/False Self-Assessment
                </div>
                <div className="flex items-center gap-3">
                  {showQuizResults && (
                    <span className="font-mono font-bold tabular-nums text-[#138563] dark:text-[#20B78A]">
                      Score: {quizScore} / {totalQuestions}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowQuizResults(true)}
                    className="rounded-xl bg-[#247BFA] px-3.5 py-1.5 font-semibold text-white hover:bg-[#1A68DE]"
                  >
                    Grade Quiz
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMcqAnswers({});
                      setTfAnswers({});
                      setShowQuizResults(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#DCE3ED] px-3 py-1.5 font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {activePack.mcqs.map((q, idx) => {
                  const chosen = mcqAnswers[q.id];
                  return (
                    <div
                      key={q.id}
                      className="rounded-xl border border-[#DCE3ED] p-4 dark:border-[#233552]"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          Q{idx + 1}. {q.question}
                        </div>
                        <span className="shrink-0 font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          {q.sourceBasis}
                        </span>
                      </div>
                      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {q.options.map((opt, optIdx) => {
                          const isSelected = chosen === optIdx;
                          const isCorrect = q.correctIndex === optIdx;
                          let cls =
                            'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]';
                          if (showQuizResults) {
                            if (isCorrect) {
                              cls =
                                'border-[#20B78A] bg-[#20B78A]/10 text-[#138563] dark:text-[#20B78A]';
                            } else if (isSelected && !isCorrect) {
                              cls =
                                'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200';
                            }
                          } else if (isSelected) {
                            cls =
                              'border-[#247BFA] bg-[#247BFA]/10 text-[#247BFA] dark:text-[#60A5FA]';
                          }
                          return (
                            <button
                              key={optIdx}
                              type="button"
                              onClick={() =>
                                setMcqAnswers((prev) => ({ ...prev, [q.id]: optIdx }))
                              }
                              className={`rounded-xl border px-3 py-2 text-left transition-colors ${cls}`}
                            >
                              {String.fromCharCode(65 + optIdx)}. {opt}
                            </button>
                          );
                        })}
                      </div>
                      {showQuizResults && (
                        <div className="mt-2.5 text-[11px] leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                          <span className="font-semibold">Rationale: </span>
                          {q.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}

                {activePack.trueFalseQuestions.map((tf, idx) => {
                  const chosen = tfAnswers[tf.id];
                  return (
                    <div
                      key={tf.id}
                      className="rounded-xl border border-[#DCE3ED] p-4 dark:border-[#233552]"
                    >
                      <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        TF{idx + 1}. {tf.statement}
                      </div>
                      <div className="mt-2 flex gap-2">
                        {[true, false].map((val) => {
                          const selected = chosen === val;
                          return (
                            <button
                              key={String(val)}
                              type="button"
                              onClick={() =>
                                setTfAnswers((prev) => ({ ...prev, [tf.id]: val }))
                              }
                              className={`rounded-xl border px-4 py-1.5 font-medium ${
                                showQuizResults && tf.answer === val
                                  ? 'border-[#20B78A] bg-[#20B78A]/10 text-[#138563] dark:text-[#20B78A]'
                                  : selected
                                    ? 'border-[#247BFA] bg-[#247BFA]/10 text-[#247BFA] dark:text-[#60A5FA]'
                                    : 'border-[#DCE3ED] bg-[#F5F7FA] text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]'
                              }`}
                            >
                              {val ? 'True' : 'False'}
                            </button>
                          );
                        })}
                      </div>
                      {showQuizResults && (
                        <div className="mt-2 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          <span className="font-semibold">Explanation: </span>
                          {tf.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {subTab === 'flashcards' && activePack.flashcards.length > 0 && (
            <div className="mx-auto max-w-2xl space-y-4">
              {(() => {
                const card = activePack.flashcards[cardIndex % activePack.flashcards.length];
                return (
                  <>
                    <div
                      onClick={() => setCardFlipped((f) => !f)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === ' ' && setCardFlipped((f) => !f)}
                      className="flex min-h-[220px] cursor-pointer flex-col justify-between rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A]"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                        <span>{card.category}</span>
                        <span>
                          Card {(cardIndex % activePack.flashcards.length) + 1} /{' '}
                          {activePack.flashcards.length}
                        </span>
                      </div>
                      <div className="py-6 text-base font-medium leading-relaxed text-[#101B2D] dark:text-[#F5F7FA]">
                        {cardFlipped ? card.back : card.front}
                      </div>
                      <div className="font-mono text-[11px] text-[#247BFA] dark:text-[#60A5FA]">
                        {cardFlipped ? 'ANSWER · Click to show prompt' : 'PROMPT · Click to reveal answer'}
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setCardIndex(
                            (i) =>
                              (i - 1 + activePack.flashcards.length) % activePack.flashcards.length
                          );
                          setCardFlipped(false);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[#DCE3ED] px-4 py-2 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCardIndex((i) => (i + 1) % activePack.flashcards.length);
                          setCardFlipped(false);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
                      >
                        <span>Next Card</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
