import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Printer,
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AcademicDepth,
  CitationStyle,
  GeminiModelMode,
  GeneratedReport,
  ReportLength,
  ReportStyle,
  ResearchProject,
  UserPreferences,
} from '../types/apotheca.ts';
import { isClientAbortError, readApiJson, safeParseJsonResponse } from '../utils/apiClient.ts';
import { safeExternalHref, safeImageSrc } from '../utils/safeUrl.ts';

interface ReportGeneratorViewProps {
  project: ResearchProject | null;
  reports: GeneratedReport[];
  moleculeSnapshotDataUrl: string | null;
  modelMode: GeminiModelMode;
  authToken?: string | null;
  preferences?: UserPreferences;
  sharedReportOnly?: GeneratedReport | null;
  sharedToken?: string | null;
  initialSelectedReportId?: string | null;
  onReportGenerated: (report: GeneratedReport) => void;
  onOpenHumanizer?: (text: string, title?: string) => void;
}

const REPORT_STYLES: ReportStyle[] = [
  'Detailed pharmaceutical report',
  'Quick research summary',
  'Clinical research report',
  'Systematic literature review',
  'Drug monograph',
  'Pharmaceutical chemistry report',
  'Academic university assignment',
];

export function ReportGeneratorView({
  project,
  reports,
  moleculeSnapshotDataUrl,
  modelMode,
  authToken,
  preferences,
  sharedReportOnly,
  sharedToken,
  initialSelectedReportId,
  onReportGenerated,
  onOpenHumanizer,
}: ReportGeneratorViewProps) {
  const [style, setStyle] = useState<ReportStyle>('Detailed pharmaceutical report');
  const [length, setLength] = useState<ReportLength>('Standard');
  const [depth, setDepth] = useState<AcademicDepth>('Graduate / PharmD');
  const [citationStyle, setCitationStyle] = useState<CitationStyle>(
    preferences?.defaultCitationStyle ?? 'Vancouver'
  );
  const [language, setLanguage] = useState(preferences?.defaultLanguage ?? 'English');
  const [generating, setGenerating] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<
    'pdf' | 'docx' | 'md' | 'xlsx' | 'html' | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<GeneratedReport | null>(
    sharedReportOnly ??
      (initialSelectedReportId
        ? reports.find((r) => r.id === initialSelectedReportId) ?? reports[0] ?? null
        : reports[0] ?? null)
  );

  // Interactive Reader Features
  const [reportSearch, setReportSearch] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setError(null);
    setShareUrl(null);
    if (sharedReportOnly) {
      setActiveReport(sharedReportOnly);
      return;
    }
    if (initialSelectedReportId) {
      const target = reports.find((r) => r.id === initialSelectedReportId);
      if (target) {
        setActiveReport(target);
        return;
      }
    }
    setActiveReport((prev) => {
      if (prev && reports.some((r) => r.id === prev.id)) return prev;
      return reports[0] ?? null;
    });
  }, [project?.id, reports, sharedReportOnly, initialSelectedReportId]);

  const displayedReport =
    sharedReportOnly ??
    (activeReport && reports.some((r) => r.id === activeReport.id) ? activeReport : null) ??
    reports[0] ??
    null;

  const handleGenerate = async () => {
    if (!project) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setGenerating(true);
    setError(null);
    setShareUrl(null);
    try {
      const res = await fetch('/api/reports/generate', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          projectId: project.id,
          moleculeSnapshotDataUrl,
          config: {
            style,
            length,
            depth,
            citationStyle,
            language,
            modelMode,
          },
        }),
      });
      const json = await readApiJson<{ report: GeneratedReport }>(res, 'Report generation failed');
      setActiveReport(json.report);
      onReportGenerated(json.report);
    } catch (err) {
      if (!isClientAbortError(err)) {
        setError(err instanceof Error ? err.message : 'Failed to generate academic report');
      }
    } finally {
      abortRef.current = null;
      setGenerating(false);
    }
  };

  const triggerExport = async (
    reportId: string,
    format: 'pdf' | 'docx' | 'md' | 'xlsx' | 'html'
  ) => {
    setExportingFormat(format);
    setError(null);
    try {
      const shareQuery = sharedToken
        ? `&shareToken=${encodeURIComponent(sharedToken)}`
        : '';
      const res = await fetch(
        `/api/reports/${encodeURIComponent(reportId)}/export?format=${format}${shareQuery}`,
        {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        }
      );
      if (!res.ok) {
        const errJson = await safeParseJsonResponse<{ error?: string }>(
          res,
          `Failed to export ${format.toUpperCase()}`
        );
        throw new Error(errJson.error || `Failed to export ${format.toUpperCase()}`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || `apotheca_report.${format}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Export ${format.toUpperCase()} failed`);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleShareReport = async (reportId: string) => {
    setSharing(true);
    setError(null);
    try {
      const res = await fetch(`/api/reports/${reportId}/share`, {
        method: 'POST',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      const json = await readApiJson<{ shareToken: string }>(res, 'Share link creation failed');
      const link = `${window.location.origin}${window.location.pathname}?share=${json.shareToken}`;
      setShareUrl(link);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create shareable link');
    } finally {
      setSharing(false);
    }
  };

  const handleCopyCitations = async () => {
    if (!displayedReport) return;
    const text = displayedReport.sections.references
      .map((r) => `${r.formattedCitation}${r.doi ? ` https://doi.org/${r.doi}` : ` ${r.url}`}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice('References copied to clipboard.');
      setTimeout(() => setCopiedNotice(null), 2500);
    } catch {
      setCopiedNotice('Clipboard write unavailable in this frame.');
    }
  };

  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const manuscriptSections = useMemo(() => {
    if (!displayedReport) return [];
    const s = displayedReport.sections;
    const list: Array<{ id: string; heading: string; body: string }> = [
      { id: 'sec-abstract', heading: 'Abstract', body: s.abstract },
      { id: 'sec-rq', heading: '1. Research Question', body: s.researchQuestion },
      { id: 'sec-intro', heading: '2. Introduction', body: s.introduction },
      { id: 'sec-bg', heading: '3. Background', body: s.background },
      { id: 'sec-method', heading: '4. Research Methodology', body: s.researchMethodology },
      { id: 'sec-ev', heading: '5. Scientific Evidence', body: s.scientificEvidence },
      { id: 'sec-findings', heading: '6. Detailed Findings', body: s.detailedFindings },
      { id: 'sec-comp', heading: '7. Evidence Comparison', body: s.evidenceComparison },
      {
        id: 'sec-imp',
        heading: '8. Pharmaceutical and Clinical Implications',
        body: s.pharmaceuticalAndClinicalImplications,
      },
      { id: 'sec-lim', heading: '9. Limitations', body: s.limitations },
      { id: 'sec-gaps', heading: '10. Research Gaps', body: s.researchGaps },
      { id: 'sec-disc', heading: '11. Discussion', body: s.discussion },
      { id: 'sec-conc', heading: '12. Conclusion', body: s.conclusion },
    ];
    if (!reportSearch.trim()) return list;
    const q = reportSearch.toLowerCase();
    return list.filter(
      (item) => item.heading.toLowerCase().includes(q) || item.body.toLowerCase().includes(q)
    );
  }, [displayedReport, reportSearch]);

  if (!project && !sharedReportOnly && reports.length === 0) {
    return (
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-10 text-center dark:border-[#233552] dark:bg-[#15233A]">
        <FileText className="mx-auto h-9 w-9 text-[#6C7D96] dark:text-[#AAB5C4]" />
        <h3 className="mt-3 font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
          Academic Research Report Publishing System
        </h3>
        <p className="mx-auto mt-1.5 max-w-xl text-sm text-[#4B5B73] dark:text-[#AAB5C4]">
          Select a research project or generate a Unified Discovery Report from the Discovery Center to produce a structured academic manuscript with AI Research Critic QA and PDF, DOCX, Excel (.xlsx), HTML, Print, Share, and Markdown exports.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Publishing Configuration Panel */}
      {!sharedReportOnly && project && (
        <div className="no-print rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex flex-col gap-2 border-b border-[#EEF2F7] pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#233552]">
            <div>
              <h2 className="font-display text-base font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                Generate Publication-Grade Academic Report
              </h2>
              <p className="mt-0.5 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                Active Project:{' '}
                <span className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                  {project.title}
                </span>{' '}
                · Verified{' '}
                <span className="font-mono tabular-nums">
                  {new Date(project.lastVerifiedAt).toLocaleString()}
                </span>
                {moleculeSnapshotDataUrl && ' · 3D Molecular Snapshot attached'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating}
                className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#247BFA] px-5 text-sm font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                <span>{generating ? 'Drafting & Critic Auditing...' : 'Generate Academic Report'}</span>
              </button>
              {generating && (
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

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                Report Style
              </label>
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value as ReportStyle)}
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                {REPORT_STYLES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                Report Length
              </label>
              <select
                value={length}
                onChange={(e) => setLength(e.target.value as ReportLength)}
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="Concise">Concise</option>
                <option value="Standard">Standard</option>
                <option value="Comprehensive">Comprehensive</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                Academic Depth
              </label>
              <select
                value={depth}
                onChange={(e) => setDepth(e.target.value as AcademicDepth)}
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="Clinical Practice">Clinical Practice</option>
                <option value="Graduate / PharmD">Graduate / PharmD</option>
                <option value="Doctoral / Peer-Review">Doctoral / Peer-Review</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                Citation Standard
              </label>
              <select
                value={citationStyle}
                onChange={(e) => setCitationStyle(e.target.value as CitationStyle)}
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="Vancouver">Vancouver (ICMJE)</option>
                <option value="APA">APA 7th Edition</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#4B5B73] dark:text-[#AAB5C4]">
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              >
                <option value="English">English</option>
                <option value="Spanish">Spanish</option>
                <option value="French">French</option>
                <option value="German">German</option>
                <option value="Portuguese">Portuguese</option>
                <option value="Japanese">Japanese</option>
                <option value="Arabic">Arabic</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
              {error}
            </div>
          )}
        </div>
      )}

      {/* Saved Reports Selector + Export / Print / Share Bar */}
      {(reports.length > 0 || displayedReport) && (
        <div className="no-print space-y-3 rounded-2xl border border-[#DCE3ED] bg-white px-5 py-3.5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {!sharedReportOnly && reports.length > 0 && (
                <>
                  <span className="text-xs font-semibold text-[#4B5B73] dark:text-[#AAB5C4]">
                    Editions:
                  </span>
                  {reports.map((rep) => (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => setActiveReport(rep)}
                      className={`whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                        displayedReport?.id === rep.id
                          ? 'border-[#247BFA] bg-[#247BFA]/10 text-[#247BFA] dark:text-[#60A5FA]'
                          : 'border-[#DCE3ED] text-[#4B5B73] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D]'
                      }`}
                    >
                      {rep.config.style} ({rep.config.citationStyle})
                    </button>
                  ))}
                </>
              )}
            </div>

            {displayedReport && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => triggerExport(displayedReport.id, 'pdf')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#247BFA] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingFormat === 'pdf' ? 'Exporting...' : 'PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => triggerExport(displayedReport.id, 'docx')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-50 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingFormat === 'docx' ? 'Exporting...' : 'DOCX'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => triggerExport(displayedReport.id, 'xlsx')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-50 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>{exportingFormat === 'xlsx' ? 'Exporting...' : 'Excel (.xlsx)'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => triggerExport(displayedReport.id, 'html')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-50 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingFormat === 'html' ? 'Exporting...' : 'HTML'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => triggerExport(displayedReport.id, 'md')}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] disabled:opacity-50 dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingFormat === 'md' ? 'Exporting...' : 'Markdown'}</span>
                </button>
                {onOpenHumanizer && !sharedReportOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      const s = displayedReport.sections;
                      const compiled = [
                        s.abstract,
                        s.introduction,
                        s.background,
                        s.scientificEvidence,
                        s.detailedFindings,
                        s.discussion,
                        s.conclusion,
                      ]
                        .filter(Boolean)
                        .join('\n\n');
                      onOpenHumanizer(compiled, displayedReport.title);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/10 px-3 py-1.5 text-xs font-semibold text-[#247BFA] hover:bg-[#247BFA]/15 dark:text-[#60A5FA]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Humanize Manuscript</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print</span>
                </button>
                {!sharedReportOnly && (
                  <button
                    type="button"
                    disabled={sharing}
                    onClick={() => handleShareReport(displayedReport.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>{sharing ? 'Creating Link...' : 'Share Link'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {shareUrl && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#EEF2F7] pt-2.5 text-xs dark:border-[#233552]">
              <span className="font-semibold text-[#138563] dark:text-[#20B78A]">
                Read-only share URL:
              </span>
              <input
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.target.select()}
                className="flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 font-mono text-[11px] text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              />
            </div>
          )}
        </div>
      )}

      {/* Reader Layout with Sticky Table of Contents + Full Manuscript */}
      {displayedReport && (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Interactive Table of Contents & Search Sidebar */}
          <aside className="no-print sticky top-20 space-y-4 rounded-2xl border border-[#DCE3ED] bg-white p-4 text-xs lg:col-span-3 dark:border-[#233552] dark:bg-[#15233A]">
            <div>
              <label className="mb-1 block font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Search Within Report
              </label>
              <input
                type="text"
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                placeholder="Filter sections..."
                className="w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
              />
            </div>

            <div>
              <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Table of Contents
              </div>
              <nav className="mt-2 space-y-1">
                {manuscriptSections.map((sec) => (
                  <a
                    key={sec.id}
                    href={`#${sec.id}`}
                    className="block truncate rounded-lg px-2 py-1 text-[11px] text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#247BFA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-[#60A5FA]"
                  >
                    {sec.heading}
                  </a>
                ))}
                <a
                  href="#sec-refs"
                  className="block truncate rounded-lg px-2 py-1 text-[11px] text-[#4B5B73] hover:bg-[#F5F7FA] hover:text-[#247BFA] dark:text-[#AAB5C4] dark:hover:bg-[#101B2D] dark:hover:text-[#60A5FA]"
                >
                  13. References ({displayedReport.sections.references.length})
                </a>
              </nav>
            </div>

            {displayedReport.criticAudit && (
              <div className="border-t border-[#EEF2F7] pt-3 dark:border-[#233552]">
                <div className="flex items-center gap-1.5 font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#20B78A]" />
                  <span>AI Critic Score: {displayedReport.criticAudit.qualityScore}/100</span>
                </div>
                <div className="mt-1 font-mono text-[10px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">
                  Verdict: {displayedReport.criticAudit.overallVerdict}
                </div>
              </div>
            )}
          </aside>

          {/* Manuscript Body */}
          <article className="space-y-8 rounded-2xl border border-[#DCE3ED] bg-white p-8 md:p-10 lg:col-span-9 dark:border-[#233552] dark:bg-[#15233A]">
            <header className="space-y-4 border-b border-[#DCE3ED] pb-8 dark:border-[#233552]">
              <div className="font-mono text-xs tracking-wide text-[#247BFA] dark:text-[#60A5FA]">
                {displayedReport.config.style} · {displayedReport.config.depth} ·{' '}
                {displayedReport.config.citationStyle}
              </div>
              <h1 className="font-display text-2xl font-bold leading-tight text-[#101B2D] sm:text-3xl dark:text-[#F5F7FA]">
                {displayedReport.sections.titlePage.title}
              </h1>
              <p className="text-base text-[#4B5B73] dark:text-[#AAB5C4]">
                {displayedReport.sections.titlePage.subtitle}
              </p>
              <div className="grid grid-cols-1 gap-2 pt-2 font-mono text-xs tabular-nums text-[#6C7D96] sm:grid-cols-2 dark:text-[#AAB5C4]">
                <div>Compound: {displayedReport.sections.titlePage.subjectCompound}</div>
                <div>Drug Class: {displayedReport.sections.titlePage.drugClass}</div>
                <div>Generated: {new Date(displayedReport.createdAt).toUTCString()}</div>
                <div>Last Verified: {new Date(displayedReport.lastVerifiedAt).toUTCString()}</div>
              </div>
              <div className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">Keywords: </span>
                {displayedReport.sections.keywords.join(' · ')}
              </div>
              {safeImageSrc(displayedReport.moleculeSnapshotDataUrl) && (
                <div className="pt-4">
                  <img
                    src={safeImageSrc(displayedReport.moleculeSnapshotDataUrl)}
                    alt="3D Molecular Conformer Snapshot"
                    className="mx-auto max-h-64 rounded-xl border border-[#DCE3ED] object-contain dark:border-[#233552]"
                  />
                  <p className="mt-1.5 text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                    Figure 1. Interactive 3D Molecular Conformation Snapshot (PubChem Geometry)
                  </p>
                </div>
              )}
            </header>

            {/* AI Research Critic QA Disclosure */}
            {displayedReport.criticAudit && (
              <section className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs dark:border-[#233552] dark:bg-[#0D1625]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    AI Research Critic Independent Quality Assurance Audit
                  </span>
                  <span className="font-mono text-[11px] font-bold text-[#247BFA] dark:text-[#60A5FA]">
                    {displayedReport.criticAudit.qualityScore}/100 ·{' '}
                    {displayedReport.criticAudit.overallVerdict.toUpperCase()}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {displayedReport.criticAudit.checkedDimensions.map((dim, idx) => (
                    <div key={idx} className="rounded-xl border border-[#DCE3ED] bg-white p-2.5 dark:border-[#233552] dark:bg-[#15233A]">
                      <div className="flex items-center justify-between font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                        <span>{dim.dimension}</span>
                        <span
                          className={`font-mono text-[10px] uppercase ${
                            dim.status === 'pass'
                              ? 'text-[#138563] dark:text-[#20B78A]'
                              : dim.status === 'warning'
                                ? 'text-[#A16207] dark:text-[#F5C84C]'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {dim.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                        {dim.finding}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Collapsible Manuscript Sections */}
            {manuscriptSections.map((sec) => {
              const isCollapsed = collapsedSections.has(sec.id);
              return (
                <section key={sec.id} id={sec.id} className="space-y-2.5 scroll-mt-24">
                  <button
                    type="button"
                    onClick={() => toggleSection(sec.id)}
                    className="flex w-full items-center justify-between text-left"
                  >
                    <h2 className="font-display text-lg font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      {sec.heading}
                    </h2>
                    <span className="no-print text-[#6C7D96] dark:text-[#AAB5C4]">
                      {isCollapsed ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronUp className="h-4 w-4" />
                      )}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <p className="whitespace-pre-line text-sm leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                      {sec.body}
                    </p>
                  )}
                </section>
              );
            })}

            {/* Established Facts vs. Preliminary Findings */}
            <section className="grid grid-cols-1 gap-6 border-t border-b border-[#DCE3ED] py-6 md:grid-cols-2 dark:border-[#233552]">
              <div>
                <h3 className="text-sm font-semibold text-[#138563] dark:text-[#20B78A]">
                  Established Facts (Consistent Level I–II Evidence)
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                  {displayedReport.sections.establishedFacts.map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#A16207] dark:text-[#F5C84C]">
                  Preliminary Findings & Uncertainties
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                  {displayedReport.sections.preliminaryFindings.map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
              </div>
            </section>

            {/* Evidence Matrix Table */}
            {displayedReport.evidenceTable.length > 0 && (
              <section className="space-y-3">
                <h3 className="font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  Table 1. Structured Evidence Comparison Matrix
                </h3>
                <div className="overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                        <th className="px-3 py-2">Study & Year</th>
                        <th className="px-3 py-2">Type & Sample</th>
                        <th className="px-3 py-2">Main Findings</th>
                        <th className="px-3 py-2">Quality</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                      {displayedReport.evidenceTable.map((row) => (
                        <tr key={row.pmid} className="align-top">
                          <td className="px-3 py-2">
                            <div className="font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                              {row.title}
                            </div>
                            <div className="text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                              {row.authors} ({row.publicationYear ?? row.publicationDate})
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[#4B5B73] dark:text-[#CBD5E1]">
                            <div>{row.studyType}</div>
                            <div className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                              {row.sampleSize}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[#4B5B73] dark:text-[#CBD5E1]">
                            {row.mainFindings}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                            {row.evidenceQuality}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* References with Copy Citations button */}
            <section
              id="sec-refs"
              className="space-y-3 border-t border-[#DCE3ED] pt-6 scroll-mt-24 dark:border-[#233552]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                  13. References ({displayedReport.config.citationStyle})
                </h2>
                <button
                  type="button"
                  onClick={handleCopyCitations}
                  className="no-print inline-flex items-center gap-1.5 rounded-xl border border-[#DCE3ED] px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#F5F7FA] dark:border-[#233552] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Citations</span>
                </button>
              </div>
              {copiedNotice && (
                <div className="text-xs font-medium text-[#138563] dark:text-[#20B78A]">
                  {copiedNotice}
                </div>
              )}
              <ol className="space-y-2 text-xs leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                {displayedReport.sections.references.map((r) => {
                  const refHref = safeExternalHref(r.doi ? `https://doi.org/${r.doi}` : r.url);
                  return (
                    <li key={r.index} className="flex items-start justify-between gap-3">
                      <span>{r.formattedCitation}</span>
                      {refHref && (
                        <a
                          href={refHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="no-print inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                        >
                          <span>Source</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          </article>
        </div>
      )}
    </div>
  );
}
