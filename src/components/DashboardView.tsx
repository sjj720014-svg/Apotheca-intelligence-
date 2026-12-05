import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Atom,
  Bell,
  BookOpen,
  ClipboardList,
  Database,
  ExternalLink,
  FilePenLine,
  Files,
  FlaskConical,
  GraduationCap,
  LayoutGrid,
  Microscope,
  Moon,
  Pill,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  User,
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
import { readApiJson } from '../utils/apiClient.ts';
import type { AppAutoUpdateState } from '../utils/pwa.ts';
import { reportClientError, safeExternalHref } from '../utils/safeUrl.ts';
import { AppUpdateButton } from './AppUpdateButton.tsx';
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
  | 'evidence'
  | 'humanizer'
  | 'reports'
  | 'academic'
  | 'monitoring'
  | 'settings';

interface DashboardViewProps {
  user: UserProfile | null;
  authToken: string | null;
  projects: ResearchProject[];
  reports: GeneratedReport[];
  alerts: MonitorAlert[];
  darkMode?: boolean;
  unreadNotificationsCount?: number;
  onSelectProject: (project: ResearchProject) => void;
  onStartNewResearch: (initialQuery?: string) => void;
  onLaunchAssistant: (initialPrompt?: string) => void;
  onSwitchMode: (mode: WorkingMode) => void;
  onNavigateTarget: (target: DashboardNavigationTarget) => void;
  onOpenAccount?: () => void;
  onToggleDarkMode?: () => void;
  onOpenNotifications?: () => void;
  onOpenAllModules?: () => void;
  onUpdateCheckComplete?: (state: AppAutoUpdateState) => void;
}

const QUICK_SAMPLE_TOPICS = [
  'Semaglutide mechanism and CV outcomes',
  'Apixaban vs Warfarin AFib',
  'Osimertinib resistance & SAR',
  "Alzheimer's disease amyloid targets",
];

function FourPointSparkIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3z" />
    </svg>
  );
}

function HeroDnaMolecularVisual() {
  return (
    <svg
      viewBox="0 0 420 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 right-0 h-full w-[62%] max-w-[340px] select-none opacity-90 sm:w-[54%] sm:max-w-[400px]"
    >
      <defs>
        <radialGradient id="heroGlowBlue" cx="68%" cy="48%" r="54%">
          <stop offset="0%" stopColor="#39C6E8" stopOpacity="0.34" />
          <stop offset="55%" stopColor="#247BFA" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#0A162B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="helixStrandA" x1="210" y1="15" x2="395" y2="210" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#39C6E8" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#247BFA" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#39C6E8" stopOpacity="0.7" />
        </linearGradient>
        <linearGradient id="helixStrandB" x1="235" y1="210" x2="405" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#247BFA" stopOpacity="0.7" />
          <stop offset="50%" stopColor="#60A5FA" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#39C6E8" stopOpacity="0.85" />
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="420" height="220" fill="url(#heroGlowBlue)" />

      {/* Hexagonal Molecular Ring Lattice */}
      <g stroke="#39C6E8" strokeOpacity="0.45" strokeWidth="1.5">
        <polygon points="154,68 184,51 214,68 214,102 184,119 154,102" />
        <polygon points="124,119 154,102 184,119 184,153 154,170 124,153" strokeOpacity="0.32" />
        <polygon points="184,119 214,102 244,119 244,153 214,170 184,153" strokeOpacity="0.38" />
        <line x1="154" y1="68" x2="128" y2="48" strokeOpacity="0.28" />
        <line x1="214" y1="68" x2="246" y2="54" strokeOpacity="0.4" />
        <line x1="214" y1="102" x2="256" y2="108" strokeOpacity="0.42" />
      </g>

      {/* Molecular Nodes */}
      {[
        [154, 68, 3.8],
        [184, 51, 4.4],
        [214, 68, 4.2],
        [214, 102, 4.8],
        [184, 119, 5],
        [154, 102, 3.8],
        [124, 119, 3],
        [184, 153, 3.4],
        [244, 119, 3.6],
        [246, 54, 3.4],
      ].map(([cx, cy, r], idx) => (
        <g key={idx}>
          <circle cx={cx} cy={cy} r={Number(r) * 2.1} fill="#39C6E8" fillOpacity="0.16" />
          <circle cx={cx} cy={cy} r={r} fill="#7DD3FC" fillOpacity="0.88" />
        </g>
      ))}

      {/* Double-Helix DNA Structure */}
      <g>
        {/* Base-pair rungs */}
        {[
          [270, 26, 338, 44],
          [282, 48, 344, 62],
          [294, 72, 336, 82],
          [296, 98, 326, 104],
          [282, 126, 344, 138],
          [272, 152, 346, 166],
          [276, 178, 334, 192],
        ].map(([x1, y1, x2, y2], idx) => (
          <line
            key={idx}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="#7DD3FC"
            strokeOpacity={0.55 - idx * 0.03}
            strokeWidth="2"
            strokeLinecap="round"
          />
        ))}

        {/* Primary Ribbon Strands */}
        <path
          d="M262 10 C318 44, 356 76, 324 114 C290 152, 262 178, 308 214"
          stroke="url(#helixStrandA)"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M348 12 C300 48, 272 82, 314 118 C358 156, 360 184, 318 214"
          stroke="url(#helixStrandB)"
          strokeWidth="5.5"
          strokeLinecap="round"
        />

        {/* Luminous Helix Nodes */}
        {[
          [268, 24],
          [340, 46],
          [332, 86],
          [292, 92],
          [320, 116],
          [284, 146],
          [346, 162],
          [294, 196],
        ].map(([cx, cy], idx) => (
          <g key={idx}>
            <circle cx={cx} cy={cy} r="7" fill="#39C6E8" fillOpacity="0.22" />
            <circle cx={cx} cy={cy} r="2.8" fill="#E0F2FE" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export function DashboardView({
  user,
  authToken,
  projects,
  reports,
  alerts,
  darkMode = false,
  unreadNotificationsCount = 0,
  onSelectProject,
  onStartNewResearch,
  onLaunchAssistant,
  onNavigateTarget,
  onOpenAccount,
  onToggleDarkMode,
  onOpenNotifications,
  onOpenAllModules,
  onUpdateCheckComplete,
}: DashboardViewProps) {
  const [databases, setDatabases] = useState<DatabaseHealthItem[]>([]);
  const [probingDb, setProbingDb] = useState(false);
  const [recentPublications, setRecentPublications] = useState<PubMedStudy[]>([]);
  const [quickPrompt, setQuickPrompt] = useState('');
  const [searchOptionsOpen, setSearchOptionsOpen] = useState(false);

  const loadDatabaseHealth = useCallback(
    async (force = false) => {
      setProbingDb(true);
      try {
        const res = await fetch(`/api/databases/status${force ? '?force=1' : ''}`, {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        const json = await readApiJson<{ databases?: DatabaseHealthItem[] }>(
          res,
          `Database status error (HTTP ${res.status})`
        );
        setDatabases(json.databases ?? []);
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

  const researchModules: Array<{
    target: DashboardNavigationTarget;
    label: string;
    desc: string;
    icon: typeof Pill;
  }> = [
    {
      target: 'research',
      label: 'Drug Research',
      desc: 'Monographs, FDA labels & evidence matrix',
      icon: Pill,
    },
    {
      target: 'disease',
      label: 'Disease Research',
      desc: '17-category pathology & molecular targets',
      icon: Microscope,
    },
    {
      target: 'discovery',
      label: 'Drug Discovery',
      desc: 'ADMET, repurposing & hypotheses',
      icon: FlaskConical,
    },
    {
      target: 'structure',
      label: 'Molecular Analysis',
      desc: '3D conformers, SAR & knowledge graphs',
      icon: Atom,
    },
    {
      target: 'trials',
      label: 'Clinical Trials',
      desc: 'Trials v2, PK/PD lab & toxicology',
      icon: ClipboardList,
    },
    {
      target: 'humanizer',
      label: 'Humanizer AI',
      desc: 'Academic prose & invariant validation',
      icon: FilePenLine,
    },
    {
      target: 'reports',
      label: 'Reports Studio',
      desc: 'PDF, DOCX, Excel & share links',
      icon: Files,
    },
    {
      target: 'academic',
      label: 'Academic Mode',
      desc: 'Lecture notes, MCQs & flashcards',
      icon: GraduationCap,
    },
  ];

  return (
    <div className="space-y-4 sm:space-y-5 animate-apotheca-enter">
      {/* 1. Deep Navy Scientific Hero Banner */}
      <section className="relative overflow-hidden rounded-[20px] border border-[#1E3B6B]/60 bg-gradient-to-br from-[#0A162B] via-[#0F2447] to-[#0D3575] px-5 py-6 text-white shadow-[0_12px_30px_rgba(16,27,45,0.16)] sm:rounded-3xl sm:px-7 sm:py-7">
        <HeroDnaMolecularVisual />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0A162B] via-[#0D1E3A]/85 to-transparent"
        />

        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-md lg:max-w-xl">
            <h1 className="font-display text-[23px] leading-[1.15] font-bold tracking-tight text-white sm:text-3xl lg:text-[34px]">
              Intelligence Across
              <br />
              Every Science.
            </h1>
            <p className="mt-2.5 text-xs font-medium tracking-wide text-[#CBD8EC] sm:text-sm">
              Research • Discover • Innovate
            </p>
            <div className="mt-3.5 h-1 w-10 rounded-full bg-[#247BFA]" />
            {user && (
              <p className="mt-3 hidden text-xs text-[#AAB5C4] lg:block">
                Signed in as <span className="font-semibold text-white">{user.displayName}</span>
              </p>
            )}
          </div>

          <div className="hidden shrink-0 items-center gap-2.5 lg:flex">
            <ApothecaButton
              type="button"
              variant="secondary"
              onClick={() => onLaunchAssistant(quickPrompt.trim() || undefined)}
              className="border-white/20 bg-white/10 text-white hover:border-[#39C6E8] hover:bg-white/15 dark:border-white/20 dark:bg-white/10"
            >
              <FourPointSparkIcon className="h-4 w-4 text-[#39C6E8]" />
              <span>AI Assistant</span>
            </ApothecaButton>
            <ApothecaButton
              type="button"
              onClick={() => onStartNewResearch(quickPrompt.trim() || undefined)}
              className="shadow-[0_4px_16px_rgba(36,123,250,0.4)]"
            >
              <span>New Multi-DB Research</span>
              <ArrowRight className="h-4 w-4" />
            </ApothecaButton>
          </div>
        </div>
      </section>

      {/* 2. Rounded Search Input Bar */}
      <div className="space-y-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onStartNewResearch(quickPrompt.trim() || undefined);
          }}
          className="flex items-center gap-2 rounded-2xl border border-[#DCE5F2] bg-white px-3.5 py-1.5 shadow-[0_4px_16px_rgba(16,27,45,0.04)] transition-colors focus-within:border-[#247BFA] dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none"
        >
          <Search className="h-5 w-5 shrink-0 text-[#101B2D] dark:text-[#AAB5C4]" />
          <input
            type="text"
            value={quickPrompt}
            onChange={(e) => setQuickPrompt(e.target.value)}
            aria-label="Search for research, drugs, or diseases"
            placeholder="Search for research, drugs, diseases..."
            className="h-10 min-w-0 flex-1 bg-transparent text-sm text-[#101B2D] placeholder:text-[#6C7D96] focus:outline-none dark:text-[#F5F7FA] dark:placeholder:text-[#AAB5C4]"
          />
          <button
            type="button"
            onClick={() => setSearchOptionsOpen((v) => !v)}
            aria-expanded={searchOptionsOpen}
            aria-label="Toggle quick research topics and multi-database options"
            title="Quick research filters & Multi-DB options"
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
              searchOptionsOpen
                ? 'bg-[#247BFA]/10 text-[#247BFA]'
                : 'text-[#101B2D] hover:bg-[#F4F7FC] dark:text-[#F5F7FA] dark:hover:bg-[#101B2D]'
            }`}
          >
            <SlidersHorizontal className="h-5 w-5" />
          </button>
        </form>

        {searchOptionsOpen && (
          <div className="rounded-2xl border border-[#DCE5F2] bg-white p-3.5 shadow-[0_4px_14px_rgba(16,27,45,0.04)] dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Quick Multi-Database Starters
              </span>
              <ApothecaButton
                type="button"
                size="sm"
                onClick={() => onStartNewResearch(quickPrompt.trim() || undefined)}
              >
                <span>New Multi-DB Research</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </ApothecaButton>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {QUICK_SAMPLE_TOPICS.map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setQuickPrompt(sample);
                    onStartNewResearch(sample);
                  }}
                  className="rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-left text-xs font-medium text-[#101B2D] transition-colors hover:border-[#247BFA] hover:text-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
                >
                  {sample}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Ask AI Assistant & Full Research Action Card */}
      <section className="rounded-2xl border border-[#DCE5F2] bg-[#ECF2FC] p-3.5 shadow-[0_3px_12px_rgba(36,123,250,0.05)] sm:p-4 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex items-center gap-2 text-xs font-medium text-[#334663] sm:text-sm dark:text-[#CBD5E1]">
          <FourPointSparkIcon className="h-4 w-4 shrink-0 text-[#247BFA]" />
          <span>Ask AI Assistant or enter a compound / disease to go</span>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => onLaunchAssistant(quickPrompt.trim() || undefined)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-[#DCE5F2] bg-white px-5 py-2.5 text-sm font-semibold text-[#101B2D] shadow-[0_2px_8px_rgba(16,27,45,0.05)] transition-colors hover:border-[#247BFA] sm:flex-initial sm:min-w-[144px] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <FourPointSparkIcon className="h-4 w-4 shrink-0 text-[#247BFA]" />
            <span>Ask AI</span>
          </button>

          <button
            type="button"
            onClick={() => onStartNewResearch(quickPrompt.trim() || undefined)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-[#247BFA] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_4px_14px_rgba(36,123,250,0.3)] transition-colors hover:bg-[#1A68DE] sm:flex-initial sm:min-w-[168px]"
          >
            <FlaskConical className="h-4 w-4 shrink-0 text-white" />
            <span>Full Research</span>
          </button>
        </div>
      </section>

      {/* 4. Quick-Access 8 Research Module Cards (2x4 on mobile, 4x2 on desktop) */}
      <section aria-label="Research Modules" className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
        {researchModules.map((mod) => {
          const Icon = mod.icon;
          return (
            <button
              key={mod.target}
              type="button"
              onClick={() => onNavigateTarget(mod.target)}
              className="flex min-h-[86px] items-start gap-2.5 rounded-2xl border border-[#E2E9F4] bg-white p-3.5 text-left shadow-[0_4px_16px_rgba(16,27,45,0.04)] transition-all hover:border-[#247BFA] hover:shadow-[0_6px_20px_rgba(36,123,250,0.09)] sm:gap-3 sm:p-4 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none dark:hover:border-[#247BFA] dark:hover:bg-[#1B2C47]/40"
            >
              <Icon className="mt-0.5 h-5 w-5 shrink-0 stroke-[1.85] text-[#247BFA]" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] leading-snug font-bold text-[#101B2D] sm:text-sm dark:text-[#F5F7FA]">
                  {mod.label}
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#4B5B73] sm:text-xs dark:text-[#AAB5C4]">
                  {mod.desc}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {/* 5. Precision KPI Strip */}
      <section aria-label="Workspace Metrics" className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-3.5">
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
      </section>

      {/* 6. Mobile Workspace Quick Controls (keeps Account, Dark Mode, Alerts, All Modules 1-tap reachable without cluttering mobile header) */}
      <section className="rounded-2xl border border-[#E2E9F4] bg-white p-3.5 shadow-[0_4px_16px_rgba(16,27,45,0.04)] lg:hidden dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-wrap items-center gap-2">
          {onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            >
              <User className="h-3.5 w-3.5 text-[#247BFA]" />
              <span className="max-w-[120px] truncate">{user ? user.displayName : 'Account'}</span>
            </button>
          )}
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#39C6E8] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            >
              <Bell className="h-3.5 w-3.5 text-[#39C6E8]" />
              <span>
                {unreadNotificationsCount > 0 ? `${unreadNotificationsCount} Alerts` : 'Alerts'}
              </span>
            </button>
          )}
          {onToggleDarkMode && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
            >
              {darkMode ? (
                <Sun className="h-3.5 w-3.5 text-[#F5C84C]" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-[#101B2D]" />
              )}
              <span>{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTarget('evidence')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <BookOpen className="h-3.5 w-3.5 text-[#247BFA]" />
            <span>Evidence Matrix</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTarget('settings')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#DCE5F2] bg-[#F4F7FC] px-3 py-1.5 text-xs font-semibold text-[#101B2D] hover:border-[#247BFA] dark:border-[#233552] dark:bg-[#101B2D] dark:text-[#F5F7FA]"
          >
            <Settings2 className="h-3.5 w-3.5 text-[#4B5B73] dark:text-[#AAB5C4]" />
            <span>Settings</span>
          </button>
          <AppUpdateButton onCheckComplete={onUpdateCheckComplete} />
          {onOpenAllModules && (
            <button
              type="button"
              onClick={onOpenAllModules}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#247BFA]/10 px-3 py-1.5 text-xs font-semibold text-[#247BFA]"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>All Modules</span>
            </button>
          )}
        </div>
      </section>

      {/* 7. Scientific Discovery Highlights */}
      <ResearchCard
        title="Discovery Highlights"
        action={
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onStartNewResearch()}
              className="text-xs font-semibold text-[#101B2D] hover:text-[#247BFA] dark:text-[#F5F7FA]"
            >
              New Multi-DB Research
            </button>
            <button
              type="button"
              onClick={() => onNavigateTarget('discovery')}
              className="text-xs font-semibold text-[#247BFA] hover:underline"
            >
              Open Discovery Center
            </button>
          </div>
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

      {/* 8. Recent Projects + Live Scientific Database Status */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#E2E9F4] bg-white p-5 shadow-[0_4px_18px_rgba(16,27,45,0.04)] lg:col-span-7 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none">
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
        <div className="rounded-2xl border border-[#E2E9F4] bg-white p-5 shadow-[0_4px_18px_rgba(16,27,45,0.04)] lg:col-span-5 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none">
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

      {/* 9. Saved Reports & Recent Publications */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#E2E9F4] bg-white p-5 shadow-[0_4px_18px_rgba(16,27,45,0.04)] lg:col-span-6 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none">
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

        <div className="rounded-2xl border border-[#E2E9F4] bg-white p-5 shadow-[0_4px_18px_rgba(16,27,45,0.04)] lg:col-span-6 dark:border-[#233552] dark:bg-[#15233A] dark:shadow-none">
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
