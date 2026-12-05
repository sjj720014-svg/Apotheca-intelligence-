import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  GitCompare,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  CitationIntegrityResult,
  EvidenceComparisonResult,
  EvidenceStudyComparison,
  GeminiModelMode,
  ProjectSnapshot,
} from '../types/apotheca.ts';
import { isClientAbortError, readApiJson } from '../utils/apiClient.ts';
import { safeExternalHref } from '../utils/safeUrl.ts';

interface EvidenceComparisonViewProps {
  comparison: EvidenceComparisonResult | null;
  activeTopic?: string;
  projectId?: string | null;
  snapshots?: ProjectSnapshot[];
  modelMode: GeminiModelMode;
  authToken?: string | null;
  onComparisonCreated?: (result: EvidenceComparisonResult) => void;
  onIntegrityUpdated?: (integrity: CitationIntegrityResult) => void;
}

type SortKey = 'quality' | 'year';
type StudyFilter = 'all' | 'level1' | 'rct' | 'observational';
type EvidenceSubTab = 'matrix' | 'verification' | 'history';

export function EvidenceComparisonView({
  comparison,
  activeTopic,
  projectId,
  snapshots = [],
  modelMode,
  authToken,
  onComparisonCreated,
  onIntegrityUpdated,
}: EvidenceComparisonViewProps) {
  const [subTab, setSubTab] = useState<EvidenceSubTab>('matrix');
  const [queryInput, setQueryInput] = useState(activeTopic || '');
  const [pmidInput, setPmidInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);
  const [localResult, setLocalResult] = useState<EvidenceComparisonResult | null>(null);
  const [localIntegrity, setLocalIntegrity] = useState<CitationIntegrityResult | null>(null);
  const [sortBy, setSortBy] = useState<SortKey>('quality');
  const [studyFilter, setStudyFilter] = useState<StudyFilter>('all');
  const [tableSearch, setTableSearch] = useState('');

  const [leftSnapVersion, setLeftSnapVersion] = useState<number>(
    snapshots.length > 1 ? snapshots[snapshots.length - 1].version : snapshots[0]?.version ?? 1
  );
  const [rightSnapVersion, setRightSnapVersion] = useState<number>(snapshots[0]?.version ?? 1);

  useEffect(() => {
    setLocalResult(null);
    setLocalIntegrity(null);
    setError(null);
    setTableSearch('');
    setStudyFilter('all');
    setQueryInput(activeTopic || '');
    if (snapshots.length > 0) {
      setRightSnapVersion(snapshots[0].version);
      setLeftSnapVersion(snapshots[snapshots.length - 1].version);
    }
  }, [comparison, activeTopic, snapshots]);

  const activeData = localResult ?? comparison;
  const activeIntegrity = localIntegrity ?? activeData?.citationIntegrity ?? null;

  const handleRunComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    const pmids = pmidInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!queryInput.trim() && pmids.length === 0) {
      setError('Enter a clinical research query or one or more PubMed IDs.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/evidence/compare', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          query: queryInput.trim(),
          pmids,
          modelMode,
        }),
      });
      const json = await readApiJson<{ comparison: EvidenceComparisonResult }>(
        res,
        'Evidence comparison failed'
      );
      setLocalResult(json.comparison);
      onComparisonCreated?.(json.comparison);
    } catch (err) {
      if (!isClientAbortError(err)) {
        setError(err instanceof Error ? err.message : 'Failed to compare studies');
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleRunVerification = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setVerifying(true);
    setError(null);
    try {
      const res = await fetch('/api/evidence/verify', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          projectId: !localResult ? projectId : undefined,
          query: queryInput.trim() || activeTopic,
          modelMode,
        }),
      });
      const json = await readApiJson<{ citationIntegrity: CitationIntegrityResult }>(
        res,
        'Verification failed'
      );
      setLocalIntegrity(json.citationIntegrity);
      onIntegrityUpdated?.(json.citationIntegrity);
    } catch (err) {
      if (!isClientAbortError(err)) {
        setError(err instanceof Error ? err.message : 'Verification failed');
      }
    } finally {
      abortRef.current = null;
      setVerifying(false);
    }
  };

  const filteredStudies = useMemo(() => {
    if (!activeData) return [];
    let list = [...activeData.studies];

    if (studyFilter === 'level1') {
      list = list.filter((s) => /meta-analysis|systematic review|guideline/i.test(s.studyType));
    } else if (studyFilter === 'rct') {
      list = list.filter((s) => /randomized|randomised|controlled trial/i.test(s.studyType));
    } else if (studyFilter === 'observational') {
      list = list.filter((s) => /observational|cohort|case-control|review/i.test(s.studyType));
    }

    if (tableSearch.trim()) {
      const q = tableSearch.toLowerCase();
      list = list.filter(
        (s) =>
          s.title.toLowerCase().includes(q) ||
          s.authors.toLowerCase().includes(q) ||
          s.mainFindings.toLowerCase().includes(q) ||
          (s.population || '').toLowerCase().includes(q) ||
          (s.intervention || '').toLowerCase().includes(q) ||
          s.pmid.includes(q)
      );
    }

    list.sort((a, b) => {
      if (sortBy === 'year') {
        return (b.publicationYear ?? 0) - (a.publicationYear ?? 0);
      }
      return b.qualityScore - a.qualityScore;
    });

    return list;
  }, [activeData, studyFilter, tableSearch, sortBy]);

  const qualityCounts = useMemo(() => {
    const counts = { level1: 0, level2: 0, level3: 0, level4: 0 };
    for (const s of activeData?.studies ?? []) {
      if (s.evidenceQuality.startsWith('High')) counts.level1++;
      else if (s.evidenceQuality.startsWith('Moderate-High')) counts.level2++;
      else if (s.evidenceQuality.startsWith('Moderate')) counts.level3++;
      else counts.level4++;
    }
    return counts;
  }, [activeData]);

  const maxBar = Math.max(
    1,
    qualityCounts.level1,
    qualityCounts.level2,
    qualityCounts.level3,
    qualityCounts.level4
  );

  const qualityColor = (q: EvidenceStudyComparison['evidenceQuality']) => {
    if (q.startsWith('High')) return 'text-[#138563] dark:text-[#20B78A]';
    if (q.startsWith('Moderate-High')) return 'text-[#247BFA] dark:text-[#60A5FA]';
    if (q.startsWith('Moderate')) return 'text-[#946800] dark:text-[#F5C84C]';
    return 'text-[#4B5B73] dark:text-[#AAB5C4]';
  };

  // Snapshot version diff calculation
  const snapshotDiff = useMemo(() => {
    const left = snapshots.find((s) => s.version === leftSnapVersion);
    const right = snapshots.find((s) => s.version === rightSnapVersion);
    if (!left || !right) return null;

    const leftPmids = new Set(left.data.evidenceComparison.studies.map((s) => s.pmid));
    const rightPmids = new Set(right.data.evidenceComparison.studies.map((s) => s.pmid));
    const addedStudies = right.data.evidenceComparison.studies.filter((s) => !leftPmids.has(s.pmid));
    const removedStudies = left.data.evidenceComparison.studies.filter((s) => !rightPmids.has(s.pmid));
    return { left, right, addedStudies, removedStudies };
  }, [snapshots, leftSnapVersion, rightSnapVersion]);

  return (
    <div className="space-y-6">
      {/* Independent / Project Comparison Query Bar */}
      <form
        onSubmit={handleRunComparison}
        className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <div className="flex-1 space-y-1.5">
            <label
              htmlFor="ev-query"
              className="block text-xs font-semibold tracking-wide text-[#4B5B73] dark:text-[#CBD5E1]"
            >
              Medication, Disease, or Clinical Question (PubMed + Europe PMC + Crossref)
            </label>
            <input
              id="ev-query"
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="e.g. Semaglutide cardiovascular outcomes in non-diabetic obesity"
              className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
            />
          </div>
          <div className="w-full space-y-1.5 lg:w-64">
            <label
              htmlFor="ev-pmids"
              className="block text-xs font-semibold tracking-wide text-[#4B5B73] dark:text-[#CBD5E1]"
            >
              Specific PMIDs (optional)
            </label>
            <input
              id="ev-pmids"
              type="text"
              value={pmidInput}
              onChange={(e) => setPmidInput(e.target.value)}
              placeholder="e.g. 37952131, 33567185"
              className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 font-mono text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#247BFA] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <Search className="h-4 w-4" />
              <span>{loading ? 'Analyzing Studies...' : 'Compare Evidence'}</span>
            </button>
            {loading && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="inline-flex min-h-[42px] items-center gap-1 rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            {error}
          </div>
        )}
      </form>

      {/* Evidence Sub-View Tabs */}
      {activeData && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#DCE3ED] bg-white p-2 dark:border-[#233552] dark:bg-[#15233A]">
          {(
            [
              ['matrix', 'Ranked Matrix & PICO Analysis', BookOpen],
              ['verification', 'Citation Integrity & Verification Dashboard', ShieldCheck],
              ['history', `Version History Diff (${snapshots.length})`, GitCompare],
            ] as Array<[EvidenceSubTab, string, typeof BookOpen]>
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                subTab === id
                  ? 'bg-[#247BFA] text-white'
                  : 'text-[#4B5B73] hover:bg-[#EEF2F7] hover:text-[#101B2D] dark:text-[#CBD5E1] dark:hover:bg-[#1C2D4A] dark:hover:text-[#F5F7FA]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      {!activeData ? (
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-10 text-center dark:border-[#233552] dark:bg-[#15233A]">
          <BookOpen className="mx-auto h-9 w-9 text-[#6C7D96] dark:text-[#AAB5C4]" />
          <h3 className="mt-3 font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
            Scientific Evidence Comparison & Verification Engine
          </h3>
          <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
            Run a unified research project or enter a clinical topic or PubMed IDs above to extract study designs, PICO variables, sample sizes, bias risks, contradictions, and Crossref citation integrity checks.
          </p>
        </div>
      ) : subTab === 'matrix' ? (
        <>
          {/* Evidence Quality Hierarchy Distribution + Intelligent Conclusion */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-4 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Evidence Hierarchy Distribution
              </h3>
              <p className="mt-1 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                Ranked by methodological rigor rather than publication date alone ({activeData.studies.length} studies).
              </p>

              <div className="mt-4 space-y-3">
                {[
                  { label: 'Level I · Meta-Analysis / Sys. Review', count: qualityCounts.level1, color: '#20B78A' },
                  { label: 'Level II · Randomized Controlled Trial', count: qualityCounts.level2, color: '#247BFA' },
                  { label: 'Level III · Clinical Trial / Cohort', count: qualityCounts.level3, color: '#F5C84C' },
                  { label: 'Level IV · Observational / Narrative', count: qualityCounts.level4, color: '#6C7D96' },
                ].map((bar) => (
                  <div key={bar.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#4B5B73] dark:text-[#CBD5E1]">{bar.label}</span>
                      <span className="font-mono font-semibold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                        {bar.count}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF2F7] dark:bg-[#0D1625]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${(bar.count / maxBar) * 100}%`,
                          backgroundColor: bar.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-8 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Intelligent Evidence Synthesis & Conclusion
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                {activeData.intelligentConclusion}
              </p>

              <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#DCE3ED] pt-4 md:grid-cols-2 dark:border-[#233552]">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#138563] dark:text-[#20B78A]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Established Facts (Level I–II)</span>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {activeData.establishedFacts.length > 0 ? (
                      activeData.establishedFacts.map((fact, idx) => (
                        <li key={idx}>• {fact}</li>
                      ))
                    ) : (
                      <li>• No consistent Level I–II consensus facts extracted.</li>
                    )}
                  </ul>
                </div>

                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#946800] dark:text-[#F5C84C]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>Uncertainties & Preliminary Findings</span>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {activeData.uncertaintiesAndPreliminary.length > 0 ? (
                      activeData.uncertaintiesAndPreliminary.map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))
                    ) : (
                      <li>• No residual uncertainties flagged.</li>
                    )}
                  </ul>
                </div>
              </div>
            </div>
          </div>

          {/* Agreements, Contradictions & Bias Audit */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Cross-Study Agreements
              </h3>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                {activeData.agreements.length > 0 ? (
                  activeData.agreements.map((ag, i) => <li key={i}>• {ag}</li>)
                ) : (
                  <li>No major cross-study consensus identified in retrieved sample.</li>
                )}
              </ul>
            </div>

            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Contradictions & Methodological Causes
              </h3>
              <div className="mt-3 space-y-3">
                {activeData.contradictions.length > 0 ? (
                  activeData.contradictions.map((c, i) => (
                    <div
                      key={i}
                      className="border-b border-[#DCE3ED] pb-2.5 last:border-b-0 dark:border-[#233552]"
                    >
                      <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        {c.topic}
                      </div>
                      <p className="mt-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                        {c.divergentFindings}
                      </p>
                      <p className="mt-1 text-[11px] text-[#247BFA] dark:text-[#60A5FA]">
                        Why conclusions differ: {c.methodologicalExplanation}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                    No direct clinical contradictions detected among retrieved studies.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Bias Audit & Outdated Findings
              </h3>
              <p className="mt-2 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                {activeData.biasAndQualityAudit}
              </p>
              <div className="mt-3 border-t border-[#DCE3ED] pt-3 dark:border-[#233552]">
                <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Currency & Outdated Findings Assessment
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                  {activeData.outdatedFindingsSummary}
                </p>
              </div>
            </div>
          </div>

          {/* Comparative Studies Table with PICO columns */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-col gap-3 border-b border-[#DCE3ED] p-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552]">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Scientific Studies Comparison Matrix
                </h3>
                <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                  Direct PubMed/Europe PMC metadata, Population, Intervention, Comparator, limitations, and DOI links.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-xl bg-[#EEF2F7] p-1 dark:bg-[#0D1625]">
                  {(
                    [
                      ['all', 'All'],
                      ['level1', 'Meta/Reviews'],
                      ['rct', 'RCTs'],
                      ['observational', 'Observational'],
                    ] as Array<[StudyFilter, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStudyFilter(key)}
                      className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        studyFilter === key
                          ? 'bg-white text-[#101B2D] shadow-xs dark:bg-[#15233A] dark:text-[#F5F7FA]'
                          : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setSortBy((s) => (s === 'quality' ? 'year' : 'quality'))}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <span>Sort: {sortBy === 'quality' ? 'Evidence Quality' : 'Publication Year'}</span>
                </button>

                <input
                  type="text"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Filter table..."
                  className="min-h-[38px] w-40 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1160px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold tracking-wide text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                    <th className="px-4 py-3">Study Title & Authors</th>
                    <th className="px-3 py-3">Year</th>
                    <th className="px-3 py-3">Study Type & Sample</th>
                    <th className="px-3 py-3">Population / Intervention / Comparator</th>
                    <th className="px-3 py-3">Main Findings & Outcomes</th>
                    <th className="px-3 py-3">Limitations</th>
                    <th className="px-3 py-3">Evidence Quality</th>
                    <th className="px-4 py-3">DOI / Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                  {filteredStudies.map((s) => (
                    <tr
                      key={s.pmid}
                      className="align-top transition-colors hover:bg-[#F5F7FA]/80 dark:hover:bg-[#1C2D4A]/40"
                    >
                      <td className="max-w-xs px-4 py-3">
                        <div className="font-medium leading-snug text-[#101B2D] dark:text-[#F5F7FA]">
                          {s.title}
                        </div>
                        <div className="mt-1 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          {s.authors} · {s.sourceDatabase || 'PubMed'}{' '}
                          <span className="font-mono tabular-nums">{s.pmid}</span>
                        </div>
                        {s.isRetracted && (
                          <div className="mt-1 font-mono text-[11px] font-bold text-rose-700 dark:text-rose-400">
                            ✖ RETRACTED PUBLICATION FLAG
                          </div>
                        )}
                        {s.isOutdated && (
                          <div className="mt-1 text-[11px] font-medium text-[#946800] dark:text-[#F5C84C]">
                            Flagged potentially superseded
                            {s.outdatedReason ? `: ${s.outdatedReason}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">
                        {s.publicationYear ?? s.publicationDate}
                      </td>
                      <td className="px-3 py-3 text-[#4B5B73] dark:text-[#CBD5E1]">
                        <div>{s.studyType}</div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                          N: {s.sampleSize}
                        </div>
                      </td>
                      <td className="max-w-[210px] px-3 py-3 text-[11px] leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        <div>
                          <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">P:</span>{' '}
                          {s.population || 'See abstract'}
                        </div>
                        <div>
                          <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">I:</span>{' '}
                          {s.intervention || 'See abstract'}
                        </div>
                        <div>
                          <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">C:</span>{' '}
                          {s.comparator || 'Not specified'}
                        </div>
                      </td>
                      <td className="max-w-sm px-3 py-3 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                        <div>{s.mainFindings}</div>
                        <div className="mt-1 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          Methodology: {s.methodology}
                        </div>
                      </td>
                      <td className="max-w-xs px-3 py-3 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {s.limitations}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className={`font-semibold ${qualityColor(s.evidenceQuality)}`}>
                          {s.evidenceQuality}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                          Score {s.qualityScore}/100 · Bias: {s.biasRisk}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex flex-col gap-1">
                          {safeExternalHref(s.url) && (
                            <a
                              href={safeExternalHref(s.url)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                            >
                              <span>{s.sourceDatabase === 'Europe PMC' ? 'EuropePMC' : 'PubMed'}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          {safeExternalHref(s.doiUrl) && (
                            <a
                              href={safeExternalHref(s.doiUrl)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#4B5B73] hover:underline dark:text-[#AAB5C4]"
                            >
                              <span>DOI</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredStudies.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-[#6C7D96] dark:text-[#AAB5C4]">
                        No studies match the current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : subTab === 'verification' ? (
        /* Source Verification & Citation Integrity Dashboard */
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Source Verification & Citation Integrity Dashboard
              </h3>
              <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                Transparent audit of DOI metadata, Crossref retraction checks, duplicate removal, and claim confidence classifications.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunVerification}
              disabled={verifying}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
              <span>{verifying ? 'Auditing Citations...' : 'Run Integrity Re-Verification'}</span>
            </button>
          </div>

          {!activeIntegrity ? (
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center text-xs text-[#6C7D96] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#AAB5C4]">
              Click &ldquo;Run Integrity Re-Verification&rdquo; above to compute DOI retraction & claim confidence checks for this dataset.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['TOTAL SOURCES', activeIntegrity.totalSources],
                  ['VERIFIED', activeIntegrity.verifiedCount],
                  ['NEEDS CHECK', activeIntegrity.requiringVerificationCount],
                  ['FAILED', activeIntegrity.failedCount],
                  ['DUPLICATES REMOVED', activeIntegrity.duplicateCount],
                  ['RETRACTED FLAGS', activeIntegrity.retractedCount],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]"
                  >
                    <div className="font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">{label}</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                      {val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Year Histogram & DB Breakdown */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="font-display font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Publication Year Distribution
                  </div>
                  <div className="mt-3 space-y-2">
                    {activeIntegrity.publicationYearHistogram.map((row) => (
                      <div key={row.year} className="flex items-center gap-3">
                        <span className="w-16 font-mono text-[11px] tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                          {row.year}
                        </span>
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#EEF2F7] dark:bg-[#0D1625]">
                          <div
                            className="h-full rounded-full bg-[#247BFA]"
                            style={{
                              width: `${Math.min(
                                100,
                                (row.count / Math.max(1, activeIntegrity.totalSources)) * 100
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="w-8 text-right font-mono tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                          {row.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="font-display font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Source Database Breakdown
                  </div>
                  <div className="mt-3 space-y-2">
                    {activeIntegrity.databaseBreakdown.map((dbRow) => (
                      <div
                        key={dbRow.database}
                        className="flex items-center justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 dark:border-[#233552] dark:bg-[#0D1625]"
                      >
                        <span className="font-medium text-[#101B2D] dark:text-[#CBD5E1]">
                          {dbRow.database}
                        </span>
                        <span className="font-mono font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                          {dbRow.count}
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                    {activeIntegrity.integritySummary} Last audited:{' '}
                    {new Date(activeIntegrity.checkedAt).toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Per-Claim Confidence Classification Table */}
              <div className="overflow-x-auto rounded-2xl border border-[#DCE3ED] bg-white dark:border-[#233552] dark:bg-[#15233A]">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                      <th className="px-4 py-3">Extracted Statement / Claim</th>
                      <th className="px-3 py-3">Confidence Classification</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">Supporting IDs</th>
                      <th className="px-4 py-3">Verification Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                    {activeIntegrity.claims.map((c, idx) => (
                      <tr key={idx} className="align-top">
                        <td className="max-w-sm px-4 py-3 font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                          {c.claim}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                          {c.confidence}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] uppercase text-[#4B5B73] dark:text-[#CBD5E1]">
                          {c.verificationStatus}
                          {c.outdatedFlag ? ' · OUTDATED' : ''}
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          {c.supportingIds.join(', ') || 'None'}
                        </td>
                        <td className="max-w-md px-4 py-3 text-[#4B5B73] dark:text-[#AAB5C4]">
                          {c.explanation}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : (
        /* Research Version History Diff Viewer */
        <div className="space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Research Version History Diff Viewer
              </h3>
              <p className="text-[#6C7D96] dark:text-[#AAB5C4]">
                Compare historical verification snapshots to track newly indexed publications, updated trials, and synthesis changes.
              </p>
            </div>
            {snapshots.length >= 2 && (
              <div className="flex items-center gap-2 font-mono">
                <select
                  value={leftSnapVersion}
                  onChange={(e) => setLeftSnapVersion(Number(e.target.value))}
                  className="min-h-[38px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  {snapshots.map((sn) => (
                    <option key={sn.id} value={sn.version}>
                      Baseline v{sn.version} ({new Date(sn.createdAt).toLocaleDateString()})
                    </option>
                  ))}
                </select>
                <span className="text-[#6C7D96] dark:text-[#AAB5C4]">→</span>
                <select
                  value={rightSnapVersion}
                  onChange={(e) => setRightSnapVersion(Number(e.target.value))}
                  className="min-h-[38px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  {snapshots.map((sn) => (
                    <option key={sn.id} value={sn.version}>
                      Target v{sn.version} ({new Date(sn.createdAt).toLocaleDateString()})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {snapshots.length < 2 ? (
            <p className="py-6 text-center text-[#6C7D96] dark:text-[#AAB5C4]">
              Only 1 version snapshot exists so far. Use &ldquo;Refresh & Compare Updates&rdquo; on the project header to create v2 and inspect diffs here.
            </p>
          ) : snapshotDiff ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 dark:border-[#233552] dark:bg-[#0D1625]">
                  <div className="font-mono font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                    Version {snapshotDiff.left.version} ({new Date(snapshotDiff.left.createdAt).toLocaleString()})
                  </div>
                  <p className="mt-2 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {snapshotDiff.left.summary}
                  </p>
                </div>
                <div className="rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/5 p-4 dark:border-[#247BFA]/40 dark:bg-[#247BFA]/10">
                  <div className="font-mono font-semibold text-[#247BFA] dark:text-[#60A5FA]">
                    Version {snapshotDiff.right.version} ({new Date(snapshotDiff.right.createdAt).toLocaleString()})
                  </div>
                  {snapshotDiff.right.diffSummary && (
                    <p className="mt-1 font-medium text-[#247BFA] dark:text-[#60A5FA]">
                      {snapshotDiff.right.diffSummary}
                    </p>
                  )}
                  <p className="mt-2 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                    {snapshotDiff.right.summary}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <div className="font-semibold text-[#138563] dark:text-[#20B78A]">
                    + Newly Added Publications ({snapshotDiff.addedStudies.length})
                  </div>
                  <ul className="mt-2 space-y-1.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {snapshotDiff.addedStudies.length > 0 ? (
                      snapshotDiff.addedStudies.map((s) => (
                        <li key={s.pmid}>
                          • [PMID:{s.pmid}] {s.title}
                        </li>
                      ))
                    ) : (
                      <li>• No new PMIDs added between selected snapshots.</li>
                    )}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-[#946800] dark:text-[#F5C84C]">
                    - Replaced / Removed Publications ({snapshotDiff.removedStudies.length})
                  </div>
                  <ul className="mt-2 space-y-1.5 text-[#4B5B73] dark:text-[#AAB5C4]">
                    {snapshotDiff.removedStudies.length > 0 ? (
                      snapshotDiff.removedStudies.map((s) => (
                        <li key={s.pmid}>
                          • [PMID:{s.pmid}] {s.title}
                        </li>
                      ))
                    ) : (
                      <li>• None removed between selected snapshots.</li>
                    )}
                  </ul>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
