import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Atom,
  BookOpen,
  CheckCircle2,
  Compass,
  ExternalLink,
  FileText,
  FlaskConical,
  GitBranch,
  Lightbulb,
  Microscope,
  Network,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ConfidenceClassification,
  DiscoveryApproach,
  DiseaseCategory,
  DiseaseIntelligenceProfile,
  DiseasePathwayEdge,
  DiseasePathwayNode,
  DrugDiscoveryCandidateProfile,
  DrugRepurposingAnalysis,
  GeminiModelMode,
  GeneratedReport,
  HypothesisGenerationResult,
  SavedDiscoveryItem,
  SpecializedResearchWorkflow,
  UserPreferences,
} from '../types/apotheca.ts';
import { reportClientError, safeExternalHref, safeImageSrc } from '../utils/safeUrl.ts';

interface DiseaseDiscoveryCenterViewProps {
  modelMode: GeminiModelMode;
  authToken: string | null;
  preferences: UserPreferences;
  initialSubTab?: DiscoverySubTab;
  onReportGenerated: (report: GeneratedReport) => void;
  onOpenReport: (report: GeneratedReport) => void;
  onOpenHumanizerWithText: (text: string, title?: string) => void;
}

type DiscoverySubTab =
  | 'disease'
  | 'pathophysiology'
  | 'targets'
  | 'discovery'
  | 'repurposing'
  | 'hypotheses';

const DISEASE_CATEGORIES: DiseaseCategory[] = [
  'Cancer & Oncology',
  'Cardiovascular Diseases',
  'Neurological Disorders',
  "Alzheimer's Disease",
  "Parkinson's Disease",
  'Diabetes & Metabolic Disorders',
  'Autoimmune Diseases',
  'Infectious Diseases',
  'Genetic & Inherited Disorders',
  'Rare Diseases',
  'Kidney & Liver Diseases',
  'Respiratory Diseases',
  'Gastrointestinal Diseases',
  'Inflammatory Diseases',
  'Hematological Disorders',
  'Endocrine Disorders',
  'Musculoskeletal Diseases',
];

const SPECIALIZED_WORKFLOWS: Array<{ id: SpecializedResearchWorkflow; label: string }> = [
  { id: 'general', label: 'Auto / General Translational' },
  { id: 'cancer', label: 'Cancer & Oncology' },
  { id: 'infectious', label: 'Infectious Disease & AMR' },
  { id: 'genetic_rare', label: 'Genetic & Rare Disorders' },
  { id: 'neurological', label: 'Neurological & CNS Delivery' },
];

const DISCOVERY_APPROACHES: DiscoveryApproach[] = [
  'Structure-Based Drug Discovery',
  'Ligand-Based Drug Discovery',
  'Molecular Similarity & Analogues',
  'Virtual Screening & Pharmacophore',
  'ADMET & PK/PD Profiling',
];

const DISEASE_PRESETS: Array<{
  name: string;
  category: DiseaseCategory;
  workflow: SpecializedResearchWorkflow;
}> = [
  { name: 'Non-Small Cell Lung Cancer', category: 'Cancer & Oncology', workflow: 'cancer' },
  { name: "Alzheimer's Disease", category: "Alzheimer's Disease", workflow: 'neurological' },
  { name: 'Type 2 Diabetes Mellitus', category: 'Diabetes & Metabolic Disorders', workflow: 'general' },
  { name: 'Cystic Fibrosis', category: 'Genetic & Inherited Disorders', workflow: 'genetic_rare' },
  { name: 'Tuberculosis', category: 'Infectious Diseases', workflow: 'infectious' },
];

function confidenceColorClass(conf: ConfidenceClassification): string {
  switch (conf) {
    case 'High confidence':
      return 'text-[#138563] dark:text-[#20B78A]';
    case 'Moderate confidence':
      return 'text-[#247BFA] dark:text-[#60A5FA]';
    case 'Conflicting evidence':
      return 'text-[#946800] dark:text-[#F5C84C]';
    default:
      return 'text-[#4B5B73] dark:text-[#AAB5C4]';
  }
}

function getColumnForLevel(level: DiseasePathwayNode['level']): number {
  switch (level) {
    case 'gene':
      return 0;
    case 'protein':
    case 'receptor':
    case 'enzyme':
      return 1;
    case 'signaling_pathway':
    case 'metabolic_pathway':
    case 'inflammatory_mediator':
      return 2;
    case 'cellular_process':
      return 3;
    case 'therapeutic_intervention':
      return 4;
    default:
      return 2;
  }
}

export function DiseaseDiscoveryCenterView({
  modelMode,
  authToken,
  preferences,
  initialSubTab,
  onReportGenerated,
  onOpenReport,
  onOpenHumanizerWithText,
}: DiseaseDiscoveryCenterViewProps) {
  const [subTab, setSubTab] = useState<DiscoverySubTab>(initialSubTab ?? 'disease');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Saved discovery dossiers from SQLite
  const [savedItems, setSavedItems] = useState<SavedDiscoveryItem[]>([]);
  const [savedFilter, setSavedFilter] = useState<'all' | SavedDiscoveryItem['kind']>('all');

  // 1. Disease Intelligence state
  const [diseaseInput, setDiseaseInput] = useState('Non-Small Cell Lung Cancer');
  const [diseaseCategory, setDiseaseCategory] = useState<DiseaseCategory>('Cancer & Oncology');
  const [specializedWorkflow, setSpecializedWorkflow] =
    useState<SpecializedResearchWorkflow>('cancer');
  const [diseaseProfile, setDiseaseProfile] = useState<DiseaseIntelligenceProfile | null>(null);
  const [diseaseLoading, setDiseaseLoading] = useState(false);
  const [diseaseSectionFilter, setDiseaseSectionFilter] = useState('');

  // 2. Interactive Pathway diagram state
  const [pathwayFilter, setPathwayFilter] = useState<'all' | 'experimentally_established' | 'proposed'>('all');
  const [selectedPathwayNode, setSelectedPathwayNode] = useState<DiseasePathwayNode | null>(null);
  const [selectedPathwayEdge, setSelectedPathwayEdge] = useState<DiseasePathwayEdge | null>(null);

  // 3. Target Discovery filter state
  const [targetFilterText, setTargetFilterText] = useState('');
  const [targetConfidenceFilter, setTargetConfidenceFilter] = useState<string>('all');

  // 4. Drug Discovery state
  const [candidateInput, setCandidateInput] = useState('Osimertinib');
  const [candidateTarget, setCandidateTarget] = useState('EGFR T790M');
  const [discoveryApproach, setDiscoveryApproach] = useState<DiscoveryApproach>(
    'Structure-Based Drug Discovery'
  );
  const [candidateProfile, setCandidateProfile] = useState<DrugDiscoveryCandidateProfile | null>(
    null
  );
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [structureImgFailed, setStructureImgFailed] = useState(false);

  // 5. Drug Repurposing state
  const [repurposingQuery, setRepurposingQuery] = useState('Metformin');
  const [repurposingFocus, setRepurposingFocus] = useState<'drug' | 'disease'>('drug');
  const [repurposingConfidenceFilter, setRepurposingConfidenceFilter] = useState<string>('all');
  const [repurposingResult, setRepurposingResult] = useState<DrugRepurposingAnalysis | null>(null);
  const [repurposingLoading, setRepurposingLoading] = useState(false);

  // 6. Hypothesis Generator state
  const [hypothesisTopic, setHypothesisTopic] = useState(
    'GLP-1 receptor agonism and neuroinflammation modulation in neurodegeneration'
  );
  const [hypothesisResult, setHypothesisResult] = useState<HypothesisGenerationResult | null>(null);
  const [hypothesisLoading, setHypothesisLoading] = useState(false);

  const [reportGenerating, setReportGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const loadSavedDiscovery = useCallback(async () => {
    try {
      const res = await fetch('/api/discovery/saved', {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        setError(errJson.error || 'Unable to load saved discovery dossiers.');
        return;
      }
      const json = await res.json();
      const items = (json.items ?? []) as SavedDiscoveryItem[];
      setSavedItems(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved discovery dossiers.');
      reportClientError('DiseaseDiscoveryCenterView.loadSaved', err);
    }
  }, [authToken]);

  useEffect(() => {
    loadSavedDiscovery();
  }, [loadSavedDiscovery]);

  const handleAnalyzeDisease = async (
    e?: React.FormEvent,
    override?: { name: string; category: DiseaseCategory; workflow: SpecializedResearchWorkflow }
  ) => {
    e?.preventDefault();
    const name = (override?.name ?? diseaseInput).trim();
    const cat = override?.category ?? diseaseCategory;
    const wf = override?.workflow ?? specializedWorkflow;
    if (!name) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setDiseaseLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/disease/analyze', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          diseaseName: name,
          category: cat,
          specializedWorkflow: wf,
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Disease analysis failed');
      setDiseaseProfile(json.profile as DiseaseIntelligenceProfile);
      setSelectedPathwayNode(null);
      setSelectedPathwayEdge(null);
      await loadSavedDiscovery();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Disease analysis failed');
      }
    } finally {
      abortRef.current = null;
      setDiseaseLoading(false);
    }
  };

  const handleAnalyzeCandidate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!candidateInput.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCandidateLoading(true);
    setError(null);
    setStructureImgFailed(false);
    try {
      const res = await fetch('/api/discovery/candidate', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          query: candidateInput.trim(),
          approach: discoveryApproach,
          targetContext: candidateTarget.trim(),
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Drug discovery evaluation failed');
      setCandidateProfile(json.candidate as DrugDiscoveryCandidateProfile);
      await loadSavedDiscovery();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Candidate evaluation failed');
      }
    } finally {
      abortRef.current = null;
      setCandidateLoading(false);
    }
  };

  const handleAnalyzeRepurposing = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!repurposingQuery.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRepurposingLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/discovery/repurposing', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          query: repurposingQuery.trim(),
          focusType: repurposingFocus,
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Drug repurposing analysis failed');
      setRepurposingResult(json.analysis as DrugRepurposingAnalysis);
      await loadSavedDiscovery();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Repurposing analysis failed');
      }
    } finally {
      abortRef.current = null;
      setRepurposingLoading(false);
    }
  };

  const handleGenerateHypotheses = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!hypothesisTopic.trim()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setHypothesisLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/hypothesis/generate', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          topic: hypothesisTopic.trim(),
          modelMode,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Hypothesis generation failed');
      setHypothesisResult(json.result as HypothesisGenerationResult);
      await loadSavedDiscovery();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Hypothesis generation failed');
      }
    } finally {
      abortRef.current = null;
      setHypothesisLoading(false);
    }
  };

  const handleGenerateUnifiedReport = async (
    sourceKind: SavedDiscoveryItem['kind'],
    reportTitle: string,
    payload: unknown,
    savedId?: string
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setReportGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/reports/generate-discovery', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          savedDiscoveryId: savedId,
          sourceKind,
          sourcePayload: payload,
          reportTitle,
          config: {
            style: 'Detailed pharmaceutical report',
            length: 'Standard',
            depth: 'Graduate / PharmD',
            citationStyle: preferences.defaultCitationStyle || 'Vancouver',
            language: preferences.defaultLanguage || 'English',
            modelMode,
            applyHumanizer: preferences.humanizerEnabled,
            writingStyle: preferences.preferredWritingStyle,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unified discovery report generation failed');
      const rep = json.report as GeneratedReport;
      onReportGenerated(rep);
      onOpenReport(rep);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Unified report generation failed');
      }
    } finally {
      abortRef.current = null;
      setReportGenerating(false);
    }
  };

  const handleOpenSavedItem = (item: SavedDiscoveryItem) => {
    if (item.kind === 'disease') {
      const prof = item.payload as DiseaseIntelligenceProfile;
      setDiseaseProfile(prof);
      setDiseaseInput(prof.diseaseName);
      setDiseaseCategory(prof.category);
      setSpecializedWorkflow(prof.specializedWorkflow);
      setSubTab('disease');
    } else if (item.kind === 'discovery') {
      const cand = item.payload as DrugDiscoveryCandidateProfile;
      setCandidateProfile(cand);
      setCandidateInput(cand.query);
      setDiscoveryApproach(cand.approach);
      setSubTab('discovery');
    } else if (item.kind === 'repurposing') {
      const rep = item.payload as DrugRepurposingAnalysis;
      setRepurposingResult(rep);
      setRepurposingQuery(rep.query);
      setRepurposingFocus(rep.focusType);
      setSubTab('repurposing');
    } else if (item.kind === 'hypothesis') {
      const hyp = item.payload as HypothesisGenerationResult;
      setHypothesisResult(hyp);
      setHypothesisTopic(hyp.topic);
      setSubTab('hypotheses');
    }
  };

  const handleDeleteSavedItem = async (id: string) => {
    setError(null);
    try {
      const res = await fetch(`/api/discovery/saved/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to delete saved discovery item');
      }
      setSavedItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete saved discovery item');
      reportClientError('DiseaseDiscoveryCenterView.deleteSaved', err);
    }
  };

  // Layout nodes for the interactive SVG Pathway Diagram
  const pathwayLayout = useMemo(() => {
    if (!diseaseProfile) return { nodes: [], edges: [], width: 920, height: 420 };
    const filteredNodes = diseaseProfile.pathwayDiagram.nodes.filter(
      (n) => pathwayFilter === 'all' || n.mechanismStatus === pathwayFilter
    );
    const activeIds = new Set(filteredNodes.map((n) => n.id));
    const filteredEdges = diseaseProfile.pathwayDiagram.edges.filter(
      (e) =>
        activeIds.has(e.source) &&
        activeIds.has(e.target) &&
        (pathwayFilter === 'all' || e.mechanismStatus === pathwayFilter)
    );

    const colBuckets: DiseasePathwayNode[][] = [[], [], [], [], []];
    for (const node of filteredNodes) {
      colBuckets[getColumnForLevel(node.level)].push(node);
    }

    const colX = [100, 290, 480, 670, 840];
    const maxRows = Math.max(1, ...colBuckets.map((b) => b.length));
    const height = Math.max(360, maxRows * 92 + 70);

    const positioned = new Map<
      string,
      DiseasePathwayNode & { x: number; y: number }
    >();

    colBuckets.forEach((bucket, cIdx) => {
      const stepY = height / (bucket.length + 1);
      bucket.forEach((node, rIdx) => {
        positioned.set(node.id, {
          ...node,
          x: colX[cIdx],
          y: stepY * (rIdx + 1),
        });
      });
    });

    return {
      nodes: Array.from(positioned.values()),
      edges: filteredEdges
        .map((edge) => ({
          edge,
          from: positioned.get(edge.source),
          to: positioned.get(edge.target),
        }))
        .filter(
          (item): item is {
            edge: DiseasePathwayEdge;
            from: DiseasePathwayNode & { x: number; y: number };
            to: DiseasePathwayNode & { x: number; y: number };
          } => Boolean(item.from && item.to)
        ),
      width: 940,
      height,
    };
  }, [diseaseProfile, pathwayFilter]);

  const disease14Sections = useMemo(() => {
    if (!diseaseProfile) return [];
    const s = diseaseProfile.sections;
    const all = [
      { id: '1', title: '1. Definition and Classification', content: s.definitionAndClassification },
      { id: '2', title: '2. Epidemiology and Prevalence', content: s.epidemiologyAndPrevalence },
      { id: '3', title: '3. Risk Factors', content: s.riskFactors },
      { id: '4', title: '4. Etiology and Disease Mechanisms', content: s.etiologyAndMechanisms },
      { id: '5', title: '5. Pathophysiology', content: s.pathophysiology },
      { id: '6', title: '6. Molecular and Cellular Mechanisms', content: s.molecularAndCellularMechanisms },
      { id: '8', title: '8. Biomarkers and Diagnostic Approaches', content: s.biomarkersAndDiagnostics },
      { id: '9', title: '9. Current Treatment Options', content: s.currentTreatmentOptions },
      { id: '10', title: '10. Limitations of Existing Therapies', content: s.limitationsOfExistingTherapies },
      { id: '11', title: '11. Emerging Treatments', content: s.emergingTreatments },
      { id: '12', title: '12. Current Clinical Trials', content: s.clinicalTrialsSummary },
      { id: '13', title: '13. Research Gaps', content: s.researchGaps },
      { id: '14', title: '14. Potential Future Therapeutic Approaches', content: s.futureTherapeuticApproaches },
    ];
    if (!diseaseSectionFilter.trim()) return all;
    const q = diseaseSectionFilter.toLowerCase();
    return all.filter(
      (sec) => sec.title.toLowerCase().includes(q) || sec.content.toLowerCase().includes(q)
    );
  }, [diseaseProfile, diseaseSectionFilter]);

  const filteredTargets = useMemo(() => {
    if (!diseaseProfile) return [];
    return diseaseProfile.therapeuticTargets.filter((t) => {
      const confMatch =
        targetConfidenceFilter === 'all' || t.confidenceLevel === targetConfidenceFilter;
      const q = targetFilterText.trim().toLowerCase();
      const textMatch =
        !q ||
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.biologicalRole.toLowerCase().includes(q);
      return confMatch && textMatch;
    });
  }, [diseaseProfile, targetConfidenceFilter, targetFilterText]);

  const filteredRepurposing = useMemo(() => {
    if (!repurposingResult) return [];
    return repurposingResult.opportunities.filter(
      (o) =>
        repurposingConfidenceFilter === 'all' ||
        o.confidenceLevel === repurposingConfidenceFilter
    );
  }, [repurposingResult, repurposingConfidenceFilter]);

  const subNavTabs: Array<{ id: DiscoverySubTab; label: string; icon: typeof Microscope }> = [
    { id: 'disease', label: 'Disease Intelligence', icon: Microscope },
    { id: 'pathophysiology', label: 'Pathophysiology & Pathway', icon: Network },
    { id: 'targets', label: 'Therapeutic Targets', icon: Compass },
    { id: 'discovery', label: 'Drug Discovery & ADMET', icon: Atom },
    { id: 'repurposing', label: 'Drug Repurposing', icon: Repeat },
    { id: 'hypotheses', label: 'Hypotheses & Saved', icon: Lightbulb },
  ];

  return (
    <div className="space-y-6">
      {/* Workbench Header + 6 Sub-Tabs */}
      <div className="rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#247BFA] dark:text-[#60A5FA]">
              AI Disease Research & Therapeutic Discovery Center
            </div>
            <h1 className="mt-0.5 font-display text-xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
              Translational Disease Intelligence, Target Discovery & Repurposing
            </h1>
          </div>
          <div className="font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
            Live Connectors: Open Targets · ChEMBL · UniProt · RCSB PDB · PubChem · PubMed · ClinicalTrials.gov
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5 border-t border-[#DCE3ED] pt-3 dark:border-[#233552]">
          {subNavTabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                  subTab === t.id
                    ? 'bg-[#247BFA] text-white'
                    : 'bg-[#EEF2F7] text-[#4B5B73] hover:bg-[#DCE3ED]/70 hover:text-[#101B2D] dark:bg-[#0D1625] dark:text-[#CBD5E1] dark:hover:bg-[#1C2D4A] dark:hover:text-[#F5F7FA]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* SUB-TAB 1: DISEASE INTELLIGENCE (17 CATEGORIES + 14-SECTION PROFILE) */}
      {subTab === 'disease' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => handleAnalyzeDisease(e)}
            className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-5">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Disease or Condition
                </label>
                <input
                  type="text"
                  value={diseaseInput}
                  onChange={(e) => setDiseaseInput(e.target.value)}
                  placeholder="e.g. Non-Small Cell Lung Cancer, Alzheimer's Disease, Cystic Fibrosis"
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Disease Category (17 Domains)
                </label>
                <select
                  value={diseaseCategory}
                  onChange={(e) => setDiseaseCategory(e.target.value as DiseaseCategory)}
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  {DISEASE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Specialized Workflow
                </label>
                <select
                  value={specializedWorkflow}
                  onChange={(e) =>
                    setSpecializedWorkflow(e.target.value as SpecializedResearchWorkflow)
                  }
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  {SPECIALIZED_WORKFLOWS.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-1.5 md:col-span-2">
                <button
                  type="submit"
                  disabled={diseaseLoading}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>{diseaseLoading ? 'Analyzing...' : 'Analyze Disease'}</span>
                </button>
                {diseaseLoading && (
                  <button
                    type="button"
                    aria-label="Cancel disease analysis"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#6C7D96] dark:text-[#AAB5C4]">Quick Presets:</span>
              {DISEASE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setDiseaseInput(p.name);
                    setDiseaseCategory(p.category);
                    setSpecializedWorkflow(p.workflow);
                    handleAnalyzeDisease(undefined, p);
                  }}
                  className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1 text-[11px] text-[#4B5B73] transition-colors hover:border-[#247BFA] hover:bg-[#247BFA]/10 hover:text-[#101B2D] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#CBD5E1] dark:hover:border-[#247BFA] dark:hover:text-[#F5F7FA]"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </form>

          {diseaseProfile && (
            <div className="space-y-6">
              {/* Profile Header */}
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="font-mono text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      {diseaseProfile.category}
                      {diseaseProfile.mondoOrEfoId ? ` · ${diseaseProfile.mondoOrEfoId}` : ''} ·
                      Workflow: {diseaseProfile.specializedWorkflow.toUpperCase()} ·{' '}
                      <span className={`font-semibold ${confidenceColorClass(diseaseProfile.confidenceSummary)}`}>
                        {diseaseProfile.confidenceSummary}
                      </span>
                    </div>
                    <h2 className="mt-1 font-display text-2xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      {diseaseProfile.diseaseName}
                    </h2>
                    <p className="mt-1 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      {diseaseProfile.scientificDisclaimer}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSubTab('pathophysiology')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-2 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                    >
                      <Network className="h-3.5 w-3.5" />
                      <span>Pathway Diagram</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubTab('targets')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-2 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                    >
                      <Compass className="h-3.5 w-3.5" />
                      <span>Targets ({diseaseProfile.therapeuticTargets.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const txt = [
                          `# ${diseaseProfile.diseaseName} (${diseaseProfile.category})`,
                          diseaseProfile.sections.definitionAndClassification,
                          diseaseProfile.sections.pathophysiology,
                          diseaseProfile.sections.currentTreatmentOptions,
                          diseaseProfile.sections.researchGaps,
                        ].join('\n\n');
                        onOpenHumanizerWithText(txt, `${diseaseProfile.diseaseName} Disease Dossier`);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-2 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Humanize Dossier</span>
                    </button>
                    <button
                      type="button"
                      disabled={reportGenerating}
                      onClick={() =>
                        handleGenerateUnifiedReport(
                          'disease',
                          `${diseaseProfile.diseaseName}: Disease & Therapeutic Development Report`,
                          diseaseProfile,
                          diseaseProfile.id
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{reportGenerating ? 'Generating Report...' : 'Generate Unified Report'}</span>
                    </button>
                  </div>
                </div>

                {/* Source Status Strip */}
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#DCE3ED] pt-3 sm:grid-cols-3 lg:grid-cols-6 dark:border-[#233552]">
                  {diseaseProfile.sourcesStatus.map((st) => (
                    <div
                      key={st.source}
                      className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-2.5 py-1.5 text-[11px] dark:border-[#233552] dark:bg-[#0D1625]"
                    >
                      <div className="truncate font-medium text-[#101B2D] dark:text-[#CBD5E1]">
                        {st.source}
                      </div>
                      <div className="font-mono text-[10px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                        {st.status.toUpperCase()} · {st.count} records
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Filterable 14-Section Disease Profile */}
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                  <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Structured 14-Section Scientific Disease Profile
                  </h3>
                  <input
                    type="text"
                    value={diseaseSectionFilter}
                    onChange={(e) => setDiseaseSectionFilter(e.target.value)}
                    placeholder="Filter 14 sections..."
                    className="min-h-[36px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  />
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                  {disease14Sections.map((sec) => (
                    <div
                      key={sec.id}
                      className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA]/40 p-4 dark:border-[#233552] dark:bg-[#0D1625]/50"
                    >
                      <h4 className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        {sec.title}
                      </h4>
                      <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                        {sec.content}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Section 7: Relevant Genes & Proteins Table */}
                <div className="mt-6 border-t border-[#DCE3ED] pt-5 dark:border-[#233552]">
                  <h4 className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    7. Relevant Genes and Proteins (Established vs. Proposed)
                  </h4>
                  <div className="mt-2 overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                          <th className="px-3 py-2">Gene / Protein</th>
                          <th className="px-3 py-2">Disease Role</th>
                          <th className="px-3 py-2">Mechanism Status</th>
                          <th className="px-3 py-2">UniProt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                        {diseaseProfile.sections.relevantGenesAndProteins.map((g, i) => (
                          <tr key={`${g.symbol}-${i}`}>
                            <td className="px-3 py-2 font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                              <span className="font-mono font-bold">{g.symbol}</span> · {g.name}
                            </td>
                            <td className="px-3 py-2 text-[#4B5B73] dark:text-[#CBD5E1]">
                              {g.roleInDisease}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px]">
                              <span
                                className={
                                  g.establishedVsProposed === 'experimentally_established'
                                    ? 'text-[#138563] dark:text-[#20B78A]'
                                    : 'text-[#946800] dark:text-[#F5C84C]'
                                }
                              >
                                {g.establishedVsProposed === 'experimentally_established'
                                  ? 'ESTABLISHED'
                                  : 'PROPOSED'}
                              </span>
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px]">
                              {g.uniprotId && safeExternalHref(`https://www.uniprot.org/uniprotkb/${encodeURIComponent(g.uniprotId)}`) ? (
                                <a
                                  href={safeExternalHref(`https://www.uniprot.org/uniprotkb/${encodeURIComponent(g.uniprotId)}`)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                                >
                                  <span>{g.uniprotId}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Specialized Workflow Module + Clinical Trials + Literature Citations */}
              {diseaseProfile.specializedModule && (
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    {diseaseProfile.specializedModule.title}
                  </h3>
                  <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
                    {diseaseProfile.specializedModule.sections.map((ms, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 dark:border-[#233552] dark:bg-[#0D1625]"
                      >
                        <div className="text-xs font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {ms.heading}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                          {ms.content}
                        </p>
                        <div className="mt-2 font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          Basis: {ms.evidenceBasis}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="flex items-center gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                    <Activity className="h-4 w-4 text-[#247BFA] dark:text-[#60A5FA]" />
                    <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Registered ClinicalTrials.gov Studies ({diseaseProfile.clinicalTrials.length})
                    </h3>
                  </div>
                  <div className="mt-3 space-y-2">
                    {diseaseProfile.clinicalTrials.map((tr) => {
                      const trialHref = safeExternalHref(tr.url);
                      return (
                        <a
                          key={tr.nctId}
                          href={trialHref || '#'}
                          target={trialHref ? '_blank' : undefined}
                          rel={trialHref ? 'noopener noreferrer' : undefined}
                          className="flex items-start justify-between gap-2 rounded-xl border border-[#DCE3ED] p-2.5 text-xs transition-colors hover:bg-[#F5F7FA] dark:border-[#233552] dark:hover:bg-[#1C2D4A]/50"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                              {tr.title}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                              {tr.nctId} · {tr.status} · {tr.phases.join(', ') || tr.studyType}
                            </div>
                          </div>
                          {trialHref && (
                            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#247BFA] dark:text-[#60A5FA]" />
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <div className="flex items-center gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                    <BookOpen className="h-4 w-4 text-[#247BFA] dark:text-[#60A5FA]" />
                    <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Indexed Literature Citations ({diseaseProfile.literatureCitations.length})
                    </h3>
                  </div>
                  <div className="mt-3 space-y-2">
                    {diseaseProfile.literatureCitations.map((pub) => {
                      const pubHref = safeExternalHref(pub.url);
                      return (
                        <a
                          key={pub.pmid}
                          href={pubHref || '#'}
                          target={pubHref ? '_blank' : undefined}
                          rel={pubHref ? 'noopener noreferrer' : undefined}
                          className="flex items-start justify-between gap-2 rounded-xl border border-[#DCE3ED] p-2.5 text-xs transition-colors hover:bg-[#F5F7FA] dark:border-[#233552] dark:hover:bg-[#1C2D4A]/50"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                              {pub.title}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-[#6C7D96] dark:text-[#AAB5C4]">
                              {pub.studyType} · {pub.publicationYear ?? pub.publicationDate} · PMID:{' '}
                              {pub.pmid}
                            </div>
                          </div>
                          {pubHref && (
                            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#247BFA] dark:text-[#60A5FA]" />
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: 7-LEVEL PATHOPHYSIOLOGY & INTERACTIVE PATHWAY DIAGRAM */}
      {subTab === 'pathophysiology' && (
        <div className="space-y-6">
          {!diseaseProfile ? (
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center dark:border-[#233552] dark:bg-[#15233A]">
              <Network className="mx-auto h-8 w-8 text-[#6C7D96] dark:text-[#AAB5C4]" />
              <h3 className="mt-2 font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Analyze a Disease Profile First
              </h3>
              <p className="mt-1 text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                Run a query in Disease Intelligence to unlock 7-level pathophysiology breakdown and the interactive SVG mechanism diagram.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('disease')}
                className="mt-3 min-h-[38px] rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
              >
                Go to Disease Intelligence
              </button>
            </div>
          ) : (
            <>
              {/* 7-Level Pathophysiology */}
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                  <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    7-Level Multi-Scale Pathophysiology — {diseaseProfile.diseaseName}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      const mp = diseaseProfile.multilevelPathophysiology;
                      const txt = [
                        `Molecular: ${mp.molecular}`,
                        `Cellular: ${mp.cellular}`,
                        `Genetic: ${mp.genetic}`,
                        `Biochemical: ${mp.biochemical}`,
                        `Physiological: ${mp.physiological}`,
                        `Immunological: ${mp.immunological}`,
                        `Pharmacological: ${mp.pharmacological}`,
                      ].join('\n\n');
                      onOpenHumanizerWithText(txt, `${diseaseProfile.diseaseName} Pathophysiology`);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>Humanize Analysis</span>
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {[
                    ['Molecular Level', diseaseProfile.multilevelPathophysiology.molecular],
                    ['Cellular Level', diseaseProfile.multilevelPathophysiology.cellular],
                    ['Genetic Level', diseaseProfile.multilevelPathophysiology.genetic],
                    ['Biochemical Level', diseaseProfile.multilevelPathophysiology.biochemical],
                    ['Physiological Level', diseaseProfile.multilevelPathophysiology.physiological],
                    ['Immunological Level', diseaseProfile.multilevelPathophysiology.immunological],
                    ['Pharmacological Level', diseaseProfile.multilevelPathophysiology.pharmacological],
                  ].map(([lvl, body]) => (
                    <div
                      key={lvl}
                      className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-3.5 text-xs dark:border-[#233552] dark:bg-[#0D1625]"
                    >
                      <div className="font-semibold text-[#247BFA] dark:text-[#60A5FA]">{lvl}</div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                        {body}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Interactive SVG Disease Pathway Diagram */}
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Interactive Mechanism & Pathway Diagram
                    </h2>
                    <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      Solid lines = experimentally established · Dashed lines = proposed mechanism. Click any node or edge to inspect evidence.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ['all', 'All Mechanisms'],
                        ['experimentally_established', 'Established Only'],
                        ['proposed', 'Proposed Only'],
                      ] as const
                    ).map(([fid, flabel]) => (
                      <button
                        key={fid}
                        type="button"
                        onClick={() => setPathwayFilter(fid)}
                        className={`min-h-[34px] rounded-xl px-3 py-1 text-xs font-semibold transition-colors ${
                          pathwayFilter === fid
                            ? 'bg-[#247BFA] text-white'
                            : 'bg-[#EEF2F7] text-[#4B5B73] hover:text-[#101B2D] dark:bg-[#0D1625] dark:text-[#CBD5E1]'
                        }`}
                      >
                        {flabel}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
                  <div className="overflow-x-auto rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2 lg:col-span-8 dark:border-[#233552] dark:bg-[#0D1625]">
                    <svg
                      viewBox={`0 0 ${pathwayLayout.width} ${pathwayLayout.height}`}
                      className="h-auto min-w-[760px] w-full"
                    >
                      <defs>
                        <marker
                          id="arrow-solid"
                          viewBox="0 0 10 10"
                          refX="9"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 1 L 10 5 L 0 9 z" fill="#247BFA" />
                        </marker>
                        <marker
                          id="arrow-dashed"
                          viewBox="0 0 10 10"
                          refX="9"
                          refY="5"
                          markerWidth="6"
                          markerHeight="6"
                          orient="auto-start-reverse"
                        >
                          <path d="M 0 1 L 10 5 L 0 9 z" fill="#F5C84C" />
                        </marker>
                      </defs>

                      {/* Hierarchy column labels */}
                      {[
                        ['Genes', 100],
                        ['Proteins / Receptors', 290],
                        ['Signaling / Mediators', 480],
                        ['Cellular Process', 670],
                        ['Interventions', 840],
                      ].map(([hdr, cx]) => (
                        <text
                          key={String(hdr)}
                          x={Number(cx)}
                          y={20}
                          textAnchor="middle"
                          className="fill-[#6C7D96] text-[10px] font-mono uppercase dark:fill-[#AAB5C4]"
                        >
                          {hdr}
                        </text>
                      ))}

                      {/* Directed Edges */}
                      {pathwayLayout.edges.map(({ edge, from, to }, idx) => {
                        const isProposed = edge.mechanismStatus === 'proposed';
                        const midX = (from.x + to.x) / 2;
                        const midY = (from.y + to.y) / 2 - 8;
                        return (
                          <g
                            key={`${edge.source}-${edge.target}-${idx}`}
                            className="cursor-pointer"
                            onClick={() => {
                              setSelectedPathwayEdge(edge);
                              setSelectedPathwayNode(null);
                            }}
                          >
                            <line
                              x1={from.x + 62}
                              y1={from.y}
                              x2={to.x - 62}
                              y2={to.y}
                              stroke={isProposed ? '#F5C84C' : '#247BFA'}
                              strokeWidth={selectedPathwayEdge === edge ? 2.5 : 1.5}
                              strokeDasharray={isProposed ? '5,4' : undefined}
                              markerEnd={isProposed ? 'url(#arrow-dashed)' : 'url(#arrow-solid)'}
                            />
                            <text
                              x={midX}
                              y={midY}
                              textAnchor="middle"
                              className="fill-[#6C7D96] text-[9px] dark:fill-[#AAB5C4]"
                            >
                              {edge.interaction.slice(0, 22)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Nodes */}
                      {pathwayLayout.nodes.map((node) => {
                        const isProposed = node.mechanismStatus === 'proposed';
                        const isSelected = selectedPathwayNode?.id === node.id;
                        return (
                          <g
                            key={node.id}
                            transform={`translate(${node.x - 62}, ${node.y - 24})`}
                            className="cursor-pointer"
                            onClick={() => {
                              setSelectedPathwayNode(node);
                              setSelectedPathwayEdge(null);
                            }}
                          >
                            <rect
                              width="124"
                              height="48"
                              rx="10"
                              fill={isSelected ? '#EEF5FF' : '#FFFFFF'}
                              stroke={isProposed ? '#F5C84C' : isSelected ? '#247BFA' : '#233552'}
                              strokeWidth={isSelected ? 2.2 : 1.2}
                              strokeDasharray={isProposed ? '4,3' : undefined}
                            />
                            <text
                              x="62"
                              y="19"
                              textAnchor="middle"
                              className="fill-[#101B2D] text-[10px] font-semibold"
                            >
                              {node.label.slice(0, 18)}
                            </text>
                            <text
                              x="62"
                              y="35"
                              textAnchor="middle"
                              className="fill-[#4B5B73] text-[8.5px] font-mono"
                            >
                              {node.level.replace(/_/g, ' ').slice(0, 18)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>

                  {/* Node / Edge Inspector Panel */}
                  <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 text-xs lg:col-span-4 dark:border-[#233552] dark:bg-[#0D1625]">
                    <div className="font-display font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Pathway Evidence Inspector
                    </div>
                    {selectedPathwayNode ? (
                      <div className="mt-3 space-y-2">
                        <div className="text-sm font-bold text-[#247BFA] dark:text-[#60A5FA]">
                          {selectedPathwayNode.label}
                        </div>
                        <div className="font-mono text-[11px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">
                          {selectedPathwayNode.level.replace(/_/g, ' ')} ·{' '}
                          {selectedPathwayNode.mechanismStatus === 'proposed'
                            ? 'Proposed Hypothesis'
                            : 'Experimentally Established'}
                        </div>
                        <p className="leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                          {selectedPathwayNode.summary}
                        </p>
                      </div>
                    ) : selectedPathwayEdge ? (
                      <div className="mt-3 space-y-2">
                        <div className="text-sm font-bold text-[#247BFA] dark:text-[#60A5FA]">
                          {selectedPathwayEdge.interaction}
                        </div>
                        <div className="font-mono text-[11px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">
                          {selectedPathwayEdge.mechanismStatus === 'proposed'
                            ? 'Proposed Interaction'
                            : 'Experimentally Established'}
                        </div>
                        <p className="leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                          Evidence Basis: {selectedPathwayEdge.evidenceBasis}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-3 leading-relaxed text-[#6C7D96] dark:text-[#AAB5C4]">
                        Click any biological node or directed arrow in the diagram to examine its molecular role, evidence status, and scientific basis.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SUB-TAB 3: THERAPEUTIC TARGET DISCOVERY */}
      {subTab === 'targets' && (
        <div className="space-y-6">
          {!diseaseProfile ? (
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-8 text-center dark:border-[#233552] dark:bg-[#15233A]">
              <Compass className="mx-auto h-8 w-8 text-[#6C7D96] dark:text-[#AAB5C4]" />
              <h3 className="mt-2 font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                Select or Analyze a Disease to Rank Therapeutic Targets
              </h3>
              <button
                type="button"
                onClick={() => setSubTab('disease')}
                className="mt-3 min-h-[38px] rounded-xl bg-[#247BFA] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE]"
              >
                Open Disease Search
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-4 dark:border-[#233552]">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Ranked Therapeutic Targets — {diseaseProfile.diseaseName}
                  </h2>
                  <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                    Grounded in Open Targets genetics/tractability, UniProtKB annotations, RCSB PDB structures, and PubMed evidence.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={targetFilterText}
                    onChange={(e) => setTargetFilterText(e.target.value)}
                    placeholder="Filter target symbol or role..."
                    className="min-h-[36px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  />
                  <select
                    value={targetConfidenceFilter}
                    onChange={(e) => setTargetConfidenceFilter(e.target.value)}
                    className="min-h-[36px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  >
                    <option value="all">All Confidence Levels</option>
                    <option value="High confidence">High confidence</option>
                    <option value="Moderate confidence">Moderate confidence</option>
                    <option value="Low confidence">Low confidence</option>
                    <option value="Insufficient evidence">Insufficient evidence</option>
                  </select>
                </div>
              </div>

              <div className="mt-4 space-y-4">
                {filteredTargets.map((tgt) => (
                  <div
                    key={tgt.id}
                    className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA]/40 p-4 text-xs dark:border-[#233552] dark:bg-[#0D1625]/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                            {tgt.symbol}
                          </span>
                          <span className="text-sm font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                            {tgt.name}
                          </span>
                        </div>
                        <div className="mt-1 font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
                          <span className={`font-semibold ${confidenceColorClass(tgt.confidenceLevel)}`}>
                            {tgt.confidenceLevel}
                          </span>
                          {tgt.openTargetsScore !== null &&
                            ` · Open Targets Score ${tgt.openTargetsScore.toFixed(2)}`}
                          {tgt.uniprotAccession && ` · UniProt ${tgt.uniprotAccession}`}
                          {tgt.pdbIds && tgt.pdbIds.length > 0 && ` · PDB ${tgt.pdbIds.join(', ')}`}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setCandidateTarget(tgt.symbol);
                          setSubTab('discovery');
                        }}
                        className="rounded-xl border border-[#247BFA]/30 bg-[#247BFA]/10 px-3 py-1.5 text-[11px] font-semibold text-[#247BFA] hover:bg-[#247BFA]/20 dark:border-[#247BFA]/40 dark:text-[#60A5FA]"
                      >
                        Screen Ligands for {tgt.symbol}
                      </button>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                          Biological Role & Disease Link
                        </div>
                        <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                          {tgt.biologicalRole} {tgt.relationshipToDiseaseProgression}
                        </p>
                      </div>
                      <div>
                        <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                          Intervention Mechanisms & Safety/Off-Target Risks
                        </div>
                        <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                          {tgt.potentialInterventionMechanisms} —{' '}
                          <span className="text-[#946800] dark:text-[#F5C84C]">
                            {tgt.safetyAndOffTargetConcerns}
                          </span>
                        </p>
                      </div>
                    </div>

                    {tgt.existingDrugs.length > 0 && (
                      <div className="mt-3 border-t border-[#DCE3ED] pt-2 dark:border-[#233552]">
                        <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                          Existing Modulators (Open Targets/ChEMBL):{' '}
                        </span>
                        <span className="font-mono text-[11px] text-[#4B5B73] dark:text-[#AAB5C4]">
                          {tgt.existingDrugs
                            .map(
                              (d) =>
                                `${d.drugName} (${d.mechanism}${d.maxPhase ? `, Phase ${d.maxPhase}` : ''})`
                            )
                            .join(' · ')}
                        </span>
                      </div>
                    )}

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE3ED] pt-2 text-[11px] text-[#6C7D96] dark:border-[#233552] dark:text-[#AAB5C4]">
                      <span>Uncertainty: {tgt.uncertaintyExplanation}</span>
                      <div className="flex flex-wrap gap-3">
                        {tgt.references.map((ref, idx) => {
                          const refHref = safeExternalHref(ref.url);
                          if (!refHref) return null;
                          return (
                            <a
                              key={idx}
                              href={refHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                            >
                              <span>{ref.label}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: DRUG DISCOVERY & CANDIDATE EVALUATION ENGINE */}
      {subTab === 'discovery' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAnalyzeCandidate}
            className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-4">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Drug Candidate / Scaffold / Compound
                </label>
                <input
                  type="text"
                  value={candidateInput}
                  onChange={(e) => setCandidateInput(e.target.value)}
                  placeholder="e.g. Osimertinib, Baricitinib, Venetoclax"
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Target Context (Optional PDB Search)
                </label>
                <input
                  type="text"
                  value={candidateTarget}
                  onChange={(e) => setCandidateTarget(e.target.value)}
                  placeholder="e.g. EGFR, JAK1, BCL2"
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Discovery Methodology
                </label>
                <select
                  value={discoveryApproach}
                  onChange={(e) => setDiscoveryApproach(e.target.value as DiscoveryApproach)}
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  {DISCOVERY_APPROACHES.map((ap) => (
                    <option key={ap} value={ap}>
                      {ap}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-1.5 md:col-span-2">
                <button
                  type="submit"
                  disabled={candidateLoading}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-4 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>{candidateLoading ? 'Evaluating...' : 'Evaluate Candidate'}</span>
                </button>
                {candidateLoading && (
                  <button
                    type="button"
                    aria-label="Cancel candidate evaluation"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>

          {candidateProfile && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <div className="font-mono text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                      {candidateProfile.approach} ·{' '}
                      <span className={`font-semibold ${confidenceColorClass(candidateProfile.confidenceLevel)}`}>
                        {candidateProfile.confidenceLevel}
                      </span>
                    </div>
                    <h2 className="mt-1 font-display text-2xl font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                      {candidateProfile.chemicalIdentity.name}
                    </h2>
                    <div className="mt-1 font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                      {candidateProfile.chemicalIdentity.pubchemCid
                        ? `PubChem CID ${candidateProfile.chemicalIdentity.pubchemCid}`
                        : 'PubChem CID N/A'}
                      {candidateProfile.chemicalIdentity.chemblId &&
                        ` · ${candidateProfile.chemicalIdentity.chemblId}`}
                      {candidateProfile.chemicalIdentity.inChIKey &&
                        ` · InChIKey ${candidateProfile.chemicalIdentity.inChIKey}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenHumanizerWithText(
                          [
                            candidateProfile.proposedMechanismOfAction,
                            candidateProfile.pharmacophoreAndSarSummary,
                            candidateProfile.existingPharmacologicalInfo,
                          ].join('\n\n'),
                          `${candidateProfile.chemicalIdentity.name} Discovery Profile`
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DCE3ED] bg-white px-3 py-2 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Humanize Dossier</span>
                    </button>
                    <button
                      type="button"
                      disabled={reportGenerating}
                      onClick={() =>
                        handleGenerateUnifiedReport(
                          'discovery',
                          `${candidateProfile.chemicalIdentity.name} Drug Discovery Evaluation`,
                          candidateProfile,
                          candidateProfile.id
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{reportGenerating ? 'Generating...' : 'Generate Unified Report'}</span>
                    </button>
                  </div>
                </div>

                {/* Structure Preview + Deterministic Lipinski/Veber Metrics */}
                <div className="mt-5 grid grid-cols-1 gap-6 border-t border-[#DCE3ED] pt-5 lg:grid-cols-12 dark:border-[#233552]">
                  <div className="flex flex-col items-center justify-center rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-4 lg:col-span-4 dark:border-[#233552] dark:bg-[#0D1625]">
                    {safeImageSrc(candidateProfile.molecularProperties.structureImageUrl) && !structureImgFailed ? (
                      <img
                        src={safeImageSrc(candidateProfile.molecularProperties.structureImageUrl)}
                        alt={`2D structure of ${candidateProfile.chemicalIdentity.name}`}
                        referrerPolicy="no-referrer"
                        onError={() => setStructureImgFailed(true)}
                        className="max-h-44 rounded-lg bg-white p-2 object-contain"
                      />
                    ) : (
                      <div className="flex h-40 w-full flex-col items-center justify-center text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                        <Atom className="mb-2 h-6 w-6 text-[#6C7D96] dark:text-[#AAB5C4]" />
                        <span>No 2D structure image returned</span>
                      </div>
                    )}
                    {candidateProfile.chemicalIdentity.canonicalSmiles && (
                      <div className="mt-3 w-full break-all rounded-lg border border-[#DCE3ED] bg-white p-2 font-mono text-[10px] text-[#4B5B73] dark:border-[#233552] dark:bg-[#15233A] dark:text-[#AAB5C4]">
                        SMILES: {candidateProfile.chemicalIdentity.canonicalSmiles}
                      </div>
                    )}
                  </div>

                  <div className="space-y-4 lg:col-span-8">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[
                        ['Formula', candidateProfile.molecularProperties.molecularFormula ?? 'N/A'],
                        [
                          'Mol Weight',
                          candidateProfile.molecularProperties.molecularWeight
                            ? `${candidateProfile.molecularProperties.molecularWeight} g/mol`
                            : 'N/A',
                        ],
                        ['XLogP / ALogP', candidateProfile.molecularProperties.xLogP ?? 'N/A'],
                        [
                          'TPSA',
                          candidateProfile.molecularProperties.tpsa !== null
                            ? `${candidateProfile.molecularProperties.tpsa} Å²`
                            : 'N/A',
                        ],
                        ['HBD / HBA', `${candidateProfile.molecularProperties.hBondDonors ?? '—'} / ${candidateProfile.molecularProperties.hBondAcceptors ?? '—'}`],
                        ['Rotatable Bonds', candidateProfile.molecularProperties.rotatableBonds ?? 'N/A'],
                        [
                          'Lipinski Violations',
                          candidateProfile.molecularProperties.lipinskiViolations !== null
                            ? String(candidateProfile.molecularProperties.lipinskiViolations)
                            : 'N/A',
                        ],
                        [
                          'Veber Rule',
                          candidateProfile.molecularProperties.veberCompliant === null
                            ? 'N/A'
                            : candidateProfile.molecularProperties.veberCompliant
                              ? 'PASS'
                              : 'EXCEEDS',
                        ],
                      ].map(([k, v]) => (
                        <div
                          key={String(k)}
                          className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA]/50 p-2.5 dark:border-[#233552] dark:bg-[#0D1625]/50"
                        >
                          <div className="font-mono text-[10px] uppercase text-[#6C7D96] dark:text-[#AAB5C4]">{k}</div>
                          <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-[#101B2D] dark:text-[#F5F7FA]">
                            {v}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA]/50 p-3.5 text-xs dark:border-[#233552] dark:bg-[#0D1625]/50">
                      <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                        Proposed Mechanism & Pharmacophore / SAR Summary
                      </div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#CBD5E1]">
                        {candidateProfile.proposedMechanismOfAction}
                      </p>
                      <p className="mt-2 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {candidateProfile.pharmacophoreAndSarSummary}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* ADMET Computational Estimates + Target Evidence + PDB Structures */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    ADMET & PK/PD Evaluation
                  </h3>
                  <div className="mt-2 rounded-xl border border-[#F5C84C]/50 bg-[#F5C84C]/10 p-2.5 text-[11px] text-[#946800] dark:border-[#F5C84C]/30 dark:bg-[#F5C84C]/10 dark:text-[#F5C84C]">
                    {candidateProfile.admetPredictionSummary.computationalCaveat}
                  </div>
                  <div className="mt-3 space-y-2.5 text-xs">
                    {[
                      ['Absorption', candidateProfile.admetPredictionSummary.absorption],
                      ['Distribution', candidateProfile.admetPredictionSummary.distribution],
                      ['Metabolism', candidateProfile.admetPredictionSummary.metabolism],
                      ['Excretion', candidateProfile.admetPredictionSummary.excretion],
                      ['Toxicity Risk', candidateProfile.admetPredictionSummary.toxicityRisk],
                    ].map(([k, v]) => (
                      <div key={k} className="border-b border-[#DCE3ED] pb-2 last:border-b-0 dark:border-[#233552]">
                        <span className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">{k}: </span>
                        <span className="text-[#4B5B73] dark:text-[#AAB5C4]">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Target Interaction Evidence & RCSB PDB Structures
                  </h3>
                  <div className="mt-3 space-y-2 text-xs">
                    {candidateProfile.targetInteractionEvidence.map((ti, i) => (
                      <div
                        key={i}
                        className="rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] p-2.5 dark:border-[#233552] dark:bg-[#0D1625]"
                      >
                        <div className="flex items-center justify-between font-medium text-[#101B2D] dark:text-[#F5F7FA]">
                          <span>
                            {ti.targetName} · {ti.actionType}
                          </span>
                          <span className="font-mono text-[10px] text-[#247BFA] dark:text-[#60A5FA]">
                            {ti.evidenceType}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">Source: {ti.source}</div>
                      </div>
                    ))}

                    {candidateProfile.chemicalIdentity.pdbStructures.length > 0 && (
                      <div className="pt-2">
                        <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                          RCSB Protein Data Bank Crystal/Cryo-EM Structures
                        </div>
                        <div className="mt-1.5 space-y-1.5">
                          {candidateProfile.chemicalIdentity.pdbStructures.map((pdb) => (
                            <a
                              key={pdb.pdbId}
                              href={safeExternalHref(`https://www.rcsb.org/structure/${encodeURIComponent(pdb.pdbId)}`)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center justify-between rounded-xl border border-[#DCE3ED] px-2.5 py-1.5 hover:bg-[#F5F7FA] dark:border-[#233552] dark:hover:bg-[#1C2D4A]/50"
                            >
                              <span className="truncate text-[#4B5B73] dark:text-[#CBD5E1]">
                                <strong className="font-mono text-[#101B2D] dark:text-[#F5F7FA]">{pdb.pdbId}</strong> · {pdb.title} ({pdb.method}
                                {pdb.resolution ? `, ${pdb.resolution}` : ''})
                              </span>
                              <ExternalLink className="ml-2 h-3 w-3 shrink-0 text-[#247BFA] dark:text-[#60A5FA]" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Structural Analogues & Next Research Questions */}
              {candidateProfile.analogues.length > 0 && (
                <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                  <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    PubChem Structural Analogues ({candidateProfile.analogues.length})
                  </h3>
                  <div className="mt-3 overflow-x-auto rounded-xl border border-[#DCE3ED] dark:border-[#233552]">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#DCE3ED] bg-[#F5F7FA] text-[11px] font-semibold text-[#4B5B73] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#AAB5C4]">
                          <th className="px-3 py-2">Compound / CID</th>
                          <th className="px-3 py-2">Formula</th>
                          <th className="px-3 py-2">MW</th>
                          <th className="px-3 py-2">XLogP</th>
                          <th className="px-3 py-2">TPSA</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                        {candidateProfile.analogues.map((an) => (
                          <tr key={an.cid}>
                            <td className="px-3 py-2 font-medium">
                              {safeExternalHref(an.pubchemUrl) ? (
                                <a
                                  href={safeExternalHref(an.pubchemUrl)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                                >
                                  <span>{an.name} (CID {an.cid})</span>
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : (
                                <span className="text-[#101B2D] dark:text-[#F5F7FA]">{an.name} (CID {an.cid})</span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[#4B5B73] dark:text-[#CBD5E1]">{an.molecularFormula}</td>
                            <td className="px-3 py-2 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">{an.molecularWeight ?? '—'}</td>
                            <td className="px-3 py-2 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">{an.xLogP ?? '—'}</td>
                            <td className="px-3 py-2 font-mono tabular-nums text-[#4B5B73] dark:text-[#CBD5E1]">{an.tpsa ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]">
                <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Limitations & Recommended Experimental Follow-Up
                </div>
                <p className="mt-1 text-[#4B5B73] dark:text-[#AAB5C4]">
                  {candidateProfile.researchLimitations}
                </p>
                <ul className="mt-2 space-y-1 text-[#4B5B73] dark:text-[#CBD5E1]">
                  {candidateProfile.recommendedNextQuestions.map((q, i) => (
                    <li key={i}>• {q}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 5: DRUG REPURPOSING ENGINE */}
      {subTab === 'repurposing' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAnalyzeRepurposing}
            className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  Screening Focus
                </label>
                <select
                  value={repurposingFocus}
                  onChange={(e) => setRepurposingFocus(e.target.value as 'drug' | 'disease')}
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-2 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                >
                  <option value="drug">By Existing Medication</option>
                  <option value="disease">By Target Disease</option>
                </select>
              </div>
              <div className="md:col-span-7">
                <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
                  {repurposingFocus === 'drug' ? 'Approved Medication' : 'Target Condition'}
                </label>
                <input
                  type="text"
                  value={repurposingQuery}
                  onChange={(e) => setRepurposingQuery(e.target.value)}
                  placeholder={
                    repurposingFocus === 'drug'
                      ? 'e.g. Metformin, Thalidomide, Baricitinib, Rapamycin'
                      : 'e.g. Pulmonary Arterial Hypertension, Idiopathic Pulmonary Fibrosis'
                  }
                  className="min-h-[42px] w-full rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
                />
              </div>
              <div className="flex items-end gap-1.5 md:col-span-2">
                <button
                  type="submit"
                  disabled={repurposingLoading}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-4 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  <span>{repurposingLoading ? 'Screening...' : 'Find Opportunities'}</span>
                </button>
                {repurposingLoading && (
                  <button
                    type="button"
                    aria-label="Cancel repurposing analysis"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-2.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>

          {repurposingResult && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DCE3ED] bg-white p-4 dark:border-[#233552] dark:bg-[#15233A]">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                    Ranked Repurposing Hypotheses — {repurposingResult.query}
                  </h2>
                  <p className="text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                    Investigational hypotheses cross-checked against ChEMBL, Open Targets, ClinicalTrials.gov, OpenFDA labels, and PubMed.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={repurposingConfidenceFilter}
                    onChange={(e) => setRepurposingConfidenceFilter(e.target.value)}
                    className="min-h-[36px] rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3 py-1.5 text-xs text-[#101B2D] focus:border-[#247BFA] focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA]"
                  >
                    <option value="all">All Confidence Levels</option>
                    <option value="High confidence">High confidence</option>
                    <option value="Moderate confidence">Moderate confidence</option>
                    <option value="Low confidence">Low confidence</option>
                    <option value="Insufficient evidence">Insufficient evidence</option>
                  </select>
                  <button
                    type="button"
                    disabled={reportGenerating}
                    onClick={() =>
                      handleGenerateUnifiedReport(
                        'repurposing',
                        `Drug Repurposing Analysis: ${repurposingResult.query}`,
                        repurposingResult,
                        repurposingResult.id
                      )
                    }
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{reportGenerating ? 'Generating...' : 'Generate Report'}</span>
                  </button>
                </div>
              </div>

              {filteredRepurposing.map((opp) => (
                <div
                  key={opp.id}
                  className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                        {opp.drugName}: {opp.originalApprovedIndication} →{' '}
                        <span className="text-[#247BFA] dark:text-[#60A5FA]">
                          {opp.proposedAlternativeIndication}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                        Shared Targets/Pathways: {opp.sharedMolecularTargetsAndPathways.join(' · ') || 'Mechanistic cross-talk'}
                      </div>
                    </div>
                    <span className={`font-mono text-[11px] font-semibold ${confidenceColorClass(opp.confidenceLevel)}`}>
                      {opp.confidenceLevel}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                        Proposed Mechanism & Supporting Evidence
                      </div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {opp.proposedMechanism} {opp.supportingEvidence}
                      </p>
                    </div>
                    <div>
                      <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                        Clinical Status, Limitations & Safety Barriers
                      </div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {opp.existingClinicalResearch} Limitations: {opp.knownLimitations}{' '}
                        <span className="text-[#946800] dark:text-[#F5C84C]">
                          Safety: {opp.potentialSafetyConsiderations}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE3ED] pt-2.5 text-[11px] dark:border-[#233552]">
                    <span className="text-[#6C7D96] dark:text-[#AAB5C4]">{opp.clinicalDisclaimer}</span>
                    <div className="flex flex-wrap gap-3 font-mono">
                      {opp.linkedTrialIds.map((nct) => (
                        <a
                          key={nct}
                          href={safeExternalHref(`https://clinicaltrials.gov/study/${encodeURIComponent(nct)}`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                        >
                          <span>{nct}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ))}
                      {opp.linkedPmids.map((pmid) => (
                        <a
                          key={pmid}
                          href={safeExternalHref(`https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmid)}/`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                        >
                          <span>PMID:{pmid}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 6: AI HYPOTHESIS GENERATOR & SAVED DISCOVERY LIBRARY */}
      {subTab === 'hypotheses' && (
        <div className="space-y-6">
          <form
            onSubmit={handleGenerateHypotheses}
            className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]"
          >
            <label className="mb-1.5 block text-xs font-semibold text-[#4B5B73] dark:text-[#CBD5E1]">
              AI Scientific Hypothesis Generator (Literature Gap & Testable Mechanism Synthesis)
            </label>
            <div className="mt-1 flex flex-col gap-3 sm:flex-row">
              <input
                type="text"
                value={hypothesisTopic}
                onChange={(e) => setHypothesisTopic(e.target.value)}
                placeholder="e.g. Microglial NLRP3 inflammasome inhibition in early Alzheimer's disease"
                className="min-h-[42px] flex-1 rounded-xl border border-[#DCE3ED] bg-[#F5F7FA] px-3.5 py-2 text-sm text-[#101B2D] focus:border-[#247BFA] focus:bg-white focus:outline-none dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:focus:bg-[#101B2D]"
              />
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="submit"
                  disabled={hypothesisLoading}
                  className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#247BFA] px-5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  <span>{hypothesisLoading ? 'Synthesizing...' : 'Generate Hypotheses'}</span>
                </button>
                {hypothesisLoading && (
                  <button
                    type="button"
                    aria-label="Cancel hypothesis generation"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </form>

          {hypothesisResult && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                      Literature Gaps & Unverified Research Hypotheses — {hypothesisResult.topic}
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenHumanizerWithText(
                          hypothesisResult.hypotheses
                            .map((h) => `${h.hypothesisStatement}\n${h.scientificRationale}`)
                            .join('\n\n'),
                          `Hypotheses: ${hypothesisResult.topic}`
                        )
                      }
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-3 py-1.5 text-xs font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Humanize Hypotheses</span>
                    </button>
                    <button
                      type="button"
                      disabled={reportGenerating}
                      onClick={() =>
                        handleGenerateUnifiedReport(
                          'hypothesis',
                          `Scientific Hypothesis Dossier: ${hypothesisResult.topic}`,
                          hypothesisResult,
                          hypothesisResult.id
                        )
                      }
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#247BFA] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1A68DE] disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{reportGenerating ? 'Generating...' : 'Generate Dossier Report'}</span>
                    </button>
                  </div>
                </div>

                {hypothesisResult.literatureGapsIdentified.length > 0 && (
                  <div className="mt-3">
                    <div className="text-xs font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                      Identified Literature Gaps
                    </div>
                    <ul className="mt-1 space-y-1 text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
                      {hypothesisResult.literatureGapsIdentified.map((g, i) => (
                        <li key={i}>• {g}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {hypothesisResult.hypotheses.map((h) => (
                <div
                  key={h.id}
                  className="rounded-2xl border border-[#DCE3ED] bg-white p-5 text-xs dark:border-[#233552] dark:bg-[#15233A]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCE3ED] pb-2.5 dark:border-[#233552]">
                    <span className="font-mono text-[11px] font-semibold uppercase text-[#946800] dark:text-[#F5C84C]">
                      {h.verificationStatus}
                    </span>
                    <span className={`font-mono text-[11px] font-semibold ${confidenceColorClass(h.evidenceQuality)}`}>
                      Evidence Base: {h.evidenceQuality}
                    </span>
                  </div>

                  <h3 className="mt-3 font-display text-sm font-bold text-[#101B2D] dark:text-[#F5F7FA]">
                    {h.hypothesisStatement}
                  </h3>
                  <div className="mt-1 font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                    Area: {h.diseaseArea} · Focus: {h.targetOrDrugFocus}
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                        Scientific Rationale & Supporting Evidence
                      </div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        {h.scientificRationale}
                      </p>
                      {h.supportingEvidence.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {h.supportingEvidence.map((ev, i) => (
                            <li key={i} className="text-[#4B5B73] dark:text-[#AAB5C4]">
                              • {ev.summary} (
                              {safeExternalHref(ev.url) ? (
                                <a
                                  href={safeExternalHref(ev.url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#247BFA] hover:underline dark:text-[#60A5FA]"
                                >
                                  {ev.citation}
                                </a>
                              ) : (
                                ev.citation
                              )}
                              )
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div>
                      <div className="font-semibold text-[#101B2D] dark:text-[#CBD5E1]">
                        Contradictions, Uncertainties & Experimental Validation Design
                      </div>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        <strong>Contradictory Evidence:</strong> {h.contradictoryEvidence}
                      </p>
                      <p className="mt-1 leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
                        <strong>Uncertainties:</strong> {h.mainUncertainties}
                      </p>
                      <p className="mt-1 leading-relaxed text-[#101B2D] dark:text-[#CBD5E1]">
                        <strong>Proposed Validation:</strong> {h.suggestedValidationApproach}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Saved Discovery Library */}
          <div className="rounded-2xl border border-[#DCE3ED] bg-white p-5 dark:border-[#233552] dark:bg-[#15233A]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE3ED] pb-3 dark:border-[#233552]">
              <div className="flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#247BFA] dark:text-[#60A5FA]" />
                <h3 className="font-display text-sm font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                  Saved Discovery & Disease Dossiers ({savedItems.length})
                </h3>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'disease', 'discovery', 'repurposing', 'hypothesis'] as const).map(
                  (k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSavedFilter(k)}
                      className={`min-h-[32px] rounded-xl px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                        savedFilter === k
                          ? 'bg-[#247BFA] text-white'
                          : 'bg-[#EEF2F7] text-[#4B5B73] hover:text-[#101B2D] dark:bg-[#0D1625] dark:text-[#CBD5E1]'
                      }`}
                    >
                      {k}
                    </button>
                  )
                )}
              </div>
            </div>

            {savedItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#6C7D96] dark:text-[#AAB5C4]">
                Completed disease profiles, drug discovery evaluations, repurposing screens, and scientific hypotheses are automatically persisted here in SQLite.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-[#DCE3ED] dark:divide-[#233552]">
                {savedItems
                  .filter((it) => savedFilter === 'all' || it.kind === savedFilter)
                  .map((it) => (
                    <div
                      key={it.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenSavedItem(it)}
                        className="min-w-0 flex-1 text-left hover:text-[#247BFA] dark:hover:text-[#60A5FA]"
                      >
                        <div className="truncate font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
                          {it.title}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#6C7D96] dark:text-[#AAB5C4]">
                          {it.kind.toUpperCase()} · {it.categoryOrArea} · {it.confidenceLevel} ·{' '}
                          {new Date(it.createdAt).toLocaleDateString()}
                        </div>
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenSavedItem(it)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[#DCE3ED] bg-white px-2.5 py-1 text-[11px] font-medium text-[#101B2D] hover:bg-[#EEF2F7] dark:border-[#233552] dark:bg-[#0D1625] dark:text-[#F5F7FA] dark:hover:bg-[#1C2D4A]"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Open</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedItem(it.id)}
                          aria-label={`Delete ${it.title}`}
                          className="rounded-lg p-1.5 text-[#6C7D96] hover:text-rose-700 dark:text-[#AAB5C4] dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
