import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Atom,
  BookOpen,
  BrainCircuit,
  ClipboardList,
  Database,
  ExternalLink,
  FilePenLine,
  Files,
  FlaskConical,
  GraduationCap,
  Microscope,
  Pill,
  RefreshCw,
} from 'lucide-react';
import type {
  DatabaseHealthItem,
  GeneratedReport,
  MonitorAlert,
  PubMedStudy,
  ResearchProject,
  UserProfile,
  WorkingMode,
} from '../types/apotheca.ts';
import { reportClientError, safeExternalHref } from '../utils/safeUrl.ts';
import { MolecularALogo } from './MolecularALogo.tsx';
import {
  ApothecaButton,
  EmptyState,
  ResearchCard,
  ScientificInfoCard,
} from './ui/ApothecaUI.tsx';

export type DashboardNavigationTarget =
  | 'research'
  | 'assistant'
  | 'discovery'
  | 'disease'
  | 'structure'
  | 'clinical'
  | 'trials'
  | 'humanizer'
  | 'reports'
  | 'academic'
  | 'monitoring';

interface DashboardViewProps {
  user: UserProfile | null;
  authToken: string | null;
  projects: ResearchProject[];
  reports: GeneratedReport[];
  alerts: MonitorAlert[];
  onSelectProject: (project: ResearchProject) => void;
  onStartNewResearch: (initialQuery?: string) => void;
  onLaunchAssistant: (initialPrompt?: string) => void;
  onSwitchMode: (mode: WorkingMode) => void;
  onNavigateTarget: (target: DashboardNavigationTarget) => void;
}

export function DashboardView({
  user,
  authToken,
  projects,
  reports,
  alerts,
  onSelectProject,
  onStartNewResearch,
  onLaunchAssistant,
  onNavigateTarget,
}: DashboardViewProps) {
  const [databases, setDatabases] = useState<DatabaseHealthItem[]>([]);
  const [probingDb, setProbingDb] = useState(false);
  const [recentPublications, setRecentPublications] = useState<PubMedStudy[]>([]);
  const [quickPrompt, setQuickPrompt] = useState('');

  const loadDatabaseHealth = useCallback(
    async (force = false) => {
      setProbingDb(true);
      try {
        const res = await fetch(`/api/databases/status${force ? '?force=1' : ''}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (res.ok) {
          const json = await res.json();
          setDatabases(json.databases ?? []);
        } else {
          reportClientError('DashboardView.loadDatabaseHealth', new Error(`HTTP ${res.status}`));
        }
      } catch (err) {
        reportClientError('DashboardView.loadDatabaseHealth', err);
      } finally {
        setProbingDb(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    loadDatabaseHealth(false);
    const pubs = projects
      .flatMap((p) => p.data.evidenceComparison.studies.slice(0, 2))
      .slice(0, 6);
    setRecentPublications(
      pubs.map((s) => ({
        pmid: s.pmid,
        title: s.title,
        authors: [s.authors],
        authorsDisplay: s.authors,
        journal: s.sourceDatabase || 'PubMed',
        publicationYear: s.publicationYear,
        publicationDate: s.publicationDate,
        pubTypes: [],
        studyType: s.studyType,
        doi: s.doi,
        url: s.url,
        doiUrl: s.doiUrl,
        abstract: s.mainFindings,
      }))
    );
  }, [loadDatabaseHealth, projects]);

  const unreadAlerts = alerts.filter((a) => !a.isRead).length;
  const operationalCount = databases.filter((d) => d.status === 'ok').length;

  const discoveryHighlights = projects.slice(0, 3).map((p) => ({
    id: p.id,
    title: p.title,
    subtitle: `${p.drugClass} · ${p.disease}`,
    insight: p.data.evidenceComparison.intelligentConclusion || p.data.executiveSummary,
    project: p,
  }));

  return (
    <div className="space-y-6 animate-apotheca-enter">
      {/* Executive Welcome + Apotheca Intelligence Brand Lockup */}
      <ResearchCard>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-3">
            <MolecularALogo
              size={48}
              variant="horizontal"
              presentation="auto"
              showTagline
            />
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#101B2D] sm:text-3xl dark:text-[#F5F7FA]">
                {user
                  ? `Welcome back, ${user.displayName}`
                  : 'Scientific Intelligence Command Center'}
              </h1>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                Unified biomedical intelligence across PubMed, Europe PMC, Crossref, PubChem 3D, Open Targets, ChEMBL, UniProtKB, RCSB PDB, ClinicalTrials.gov v2, OpenFDA, and DailyMed.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <ApothecaButton
              type="button"
              variant="secondary"
              onClick={() => onLaunchAssistant()}
            >
              <BrainCircuit className="h-4 w-4 text-[#247BFA]" />
              <span>AI Assistant</span>
            </ApothecaButton>
            <ApothecaButton type="button" onClick={() => onStartNewResearch()}>
              <span>New Multi-DB Research</span>
              <ArrowRight className="h-4 w-4" />
            </ApothecaButton>
          </div>
        </div>

        {/* Direct Prompt Entry Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickPrompt.trim()) return;
            onStartNewResearch(quickPrompt.trim());
          }}
          className="mt-5 flex flex-col gap-2.5 border-t border-[#DCE3ED] pt-5 sm:flex-row dark:border-[#233552]"
        >
          <input
            type="text"
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            placeholder="Ask AI Assistant or enter a compound / disease to generate a peer-reviewed dossier..."
            className="h-11 flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-4 text-xs text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#15233A]"
          />
          <div className="flex shrink-0 items-center gap-2">
            <ApothecaButton
              type="button"
              variant="secondary"
              onClick={() => onLaunchAssistant(quickPrompt.trim() || undefined)}
              className="h-11"
            >
              <BrainCircuit className="h-3.5 w-3.5 text-[#247BFA]" />
              <span>Ask AI</span>
            </ApothecaButton>
            <ApothecaButton type="submit" className="h-11 bg-[#101B2D] hover:bg-[#1B2C47] dark:bg-[#247BFA] dark:hover:bg-[#1A68DE]">
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Full Research</span>
            </ApothecaButton>
          </div>
        </form>

        {/* Quick-Access Research Modules */}
        <div className="mt-5 grid grid-cols-2 gap-2.5 border-t border-[#DCE3ED] pt-5 sm:grid-cols-3 lg:grid-cols-4 dark:border-[#233552]">
          {[
            {
              target: 'research' as DashboardNavigationTarget,
              label: 'Drug Research',
              desc: 'Monographs, FDA labels & evidence matrix',
              icon: Pill,
            },
            {
              target: 'disease' as DashboardNavigationTarget,
              label: 'Disease Research',
              desc: '17-category pathology & molecular targets',
              icon: Microscope,
            },
            {
              target: 'discovery' as DashboardNavigationTarget,
              label: 'Drug Discovery',
              desc: 'ADMET, repurposing & hypotheses',
              icon: FlaskConical,
            },
            {
              target: 'structure' as DashboardNavigationTarget,
              label: 'Molecular Analysis',
              desc: '3D conformers, SAR & knowledge graphs',
              icon: Atom,
            },
            {
              target: 'trials' as DashboardNavigationTarget,
              label: 'Clinical Trials',
              desc: 'Trials v2, PK/PD lab & toxicology',
              icon: ClipboardList,
            },
            {
              target: 'humanizer' as DashboardNavigationTarget,
              label: 'Humanizer AI',
              desc: 'Academic prose & invariant validation',
              icon: FilePenLine,
            },
            {
              target: 'reports' as DashboardNavigationTarget,
              label: 'Reports Studio',
              desc: 'PDF, DOCX, Excel & share links',
              icon: Files,
            },
            {
              target: 'academic' as DashboardNavigationTarget,
              label: 'Academic Mode',
              desc: 'Lecture notes, MCQs & flashcards',
              icon: GraduationCap,
            },
          ].map((mod) => {
            const Icon = mod.icon;
            return (
              <button
                key={mod.target}
                type="button"
                onClick={() => onNavigateTarget(mod.target)}
                className="flex min-h-[72px] items-start gap-3 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 text-left transition-colors hover:border-[#247BFA] hover:bg-white dark:border-[#233552] dark:bg-[#101B2D] dark:hover:border-[#247BFA] dark:hover:bg-[#1B2C47]/40"
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#247BFA]" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    {mod.label}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#4B5B73] dark:text-[#AAB5C4]">
                    {mod.desc}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </ResearchCard>

      {/* Precision KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <ScientificInfoCard label="Research Projects" value={projects.length} unit="dossiers" />
        <ScientificInfoCard label="Published Reports" value={reports.length} unit="editions" />
        <ScientificInfoCard
          label="Monitor Alerts"
          value={alerts.length}
          unit={`${unreadAlerts} unread`}
          tone={unreadAlerts > 0 ? 'highlight' : 'default'}
        />
        <ScientificInfoCard
          label="Indexed Studies"
          value={projects.reduce((acc, p) => acc + p.data.evidenceComparison.studies.length, 0)}
          unit="citations"
          tone="verified"
        />
      </div>

      {/* Scientific Discovery Highlights */}
      <ResearchCard
        title="Discovery Highlights"
        action={
          <button
            type="button"
            onClick={() => onNavigateTarget('discovery')}
            className="text-xs font-semibold text-[#247BFA] hover:underline"
          >
            Open Discovery Center
          </button>
        }
      >
        {discoveryHighlights.length === 0 ? (
          <EmptyState
            title="No discovery dossiers indexed yet"
            description="Run a Drug Research inquiry or Disease Target analysis to surface evidence syntheses, mechanistic insights, and verified study conclusions here."
            action={
              <ApothecaButton size="sm" onClick={() => onNavigateTarget('discovery')}>
                Explore Disease & Drug Discovery
              </ApothecaButton>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {discoveryHighlights.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectProject(item.project)}
                className="flex flex-col justify-between rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-left transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
              >
                <div>
                  <div className="font-mono text-[11px] font-medium text-[#946800] dark:text-[#F5C84C]">
                    {item.subtitle}
                  </div>
                  <div className="mt-1 font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    {item.title}
                  </div>
                  <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                    {item.insight}
                  </p>
                </div>
                <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-[#247BFA]">
                  <span>Inspect Dossier</span>
                  <ArrowRight className="h-3 w-3" />
                </span>
              </button>
            ))}
          </div>
        )}
      </ResearchCard>

      {/* Recent Projects + Live Scientific Database Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-7 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#247BFA]" />
              <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Recent Research Projects
              </h2>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-[#6C7D96]">
              {projects.length} total
            </span>
          </div>

          {projects.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              No projects created yet. Launch New Multi-DB Research to synthesize your first evidence dossier.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#DCE3ED] dark:divide-[#233552]">
              {projects.slice(0, 5).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProject(p)}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 px-2 py-3 text-left transition-colors hover:bg-[#F5F7FA] dark:hover:bg-[#101B2D]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      {p.title}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
                      {p.drugClass} · {p.data.evidenceComparison.studies.length} studies · v{p.version} ·{' '}
                      {new Date(p.lastVerifiedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#6C7D96]" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Live Database Status */}
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-5 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[#20B78A]" />
              <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                API & Registry Connectors ({operationalCount}/{databases.length || 11})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => loadDatabaseHealth(true)}
              disabled={probingDb}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1 text-[11px] font-semibold text-[#101B2D] hover:border-[#247BFA] disabled:opacity-50 dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            >
              <RefreshCw className={`h-3 w-3 ${probingDb ? 'animate-spin' : ''}`} />
              <span>{probingDb ? 'Probing...' : 'Verify Live'}</span>
            </button>
          </div>

          <div className="mt-3 max-h-[320px] space-y-2 overflow-y-auto pr-0.5">
            {databases.map((dbItem) => (
              <div
                key={dbItem.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs dark:border-[#233552] dark:bg-[#101B2D]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                    {dbItem.name}
                  </div>
                  <div className="truncate font-mono text-[10px] text-[#6C7D96]">
                    {dbItem.category}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[10px] tabular-nums">
                  <div
                    className={
                      dbItem.status === 'ok'
                        ? 'font-semibold text-[#158463] dark:text-[#20B78A]'
                        : dbItem.status === 'degraded'
                          ? 'font-semibold text-amber-700 dark:text-[#F5C84C]'
                          : 'font-semibold text-rose-700 dark:text-rose-400'
                    }
                  >
                    {dbItem.status === 'ok'
                      ? '● NOMINAL'
                      : dbItem.status === 'degraded'
                        ? '▲ DEGRADED'
                        : '✖ OFFLINE'}
                  </div>
                  {dbItem.latencyMs !== null && (
                    <div className="text-[#6C7D96]">{dbItem.latencyMs} ms</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Saved Reports & Recent Publications */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-6 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div className="flex items-center gap-2">
              <Files className="h-4 w-4 text-[#247BFA]" />
              <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Saved Reports & Documents
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTarget('reports')}
              className="text-xs font-semibold text-[#247BFA] hover:underline"
            >
              Open Reports Studio
            </button>
          </div>
          {reports.length === 0 ? (
            <p className="py-6 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              No manuscripts generated yet. Generate a structured PDF, DOCX, Excel, HTML, or Markdown edition from any research project.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {reports.slice(0, 4).map((rep) => (
                <div
                  key={rep.id}
                  onClick={() => onNavigateTarget('reports')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onNavigateTarget('reports')}
                  className="cursor-pointer rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3 transition-colors hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D]"
                >
                  <div className="truncate text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    {rep.title}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-[#4B5B73] dark:text-[#AAB5C4]">
                    {rep.config.style} · {rep.config.citationStyle} ·{' '}
                    {new Date(rep.createdAt).toLocaleDateString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 lg:col-span-6 dark:border-[#233552] dark:bg-[#15233A]">
          <div className="flex items-center justify-between border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#20B78A]" />
              <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Recent Verified Literature & Alerts
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTarget('monitoring')}
              className="text-xs font-semibold text-[#247BFA] hover:underline"
            >
              Monitoring
            </button>
          </div>
          {recentPublications.length === 0 ? (
            <p className="py-6 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              Indexed peer-reviewed studies from your projects will appear here with direct PubMed & DOI links.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {recentPublications.map((pub) => (
                <div
                  key={pub.pmid}
                  className="flex items-start justify-between gap-2 border-b border-[#DCE3ED] pb-2 last:border-b-0 dark:border-[#233552]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                      {pub.title}
                    </div>
                    <div className="font-mono text-[10px] text-[#4B5B73] dark:text-[#AAB5C4]">
                      {pub.studyType} · {pub.publicationYear ?? pub.publicationDate} · PMID {pub.pmid}
                    </div>
                  </div>
                  {safeExternalHref(pub.url) && (
                    <a
                      href={safeExternalHref(pub.url)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-[#247BFA] hover:underline"
                    >
                      <span>Source</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
