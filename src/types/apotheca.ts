export type GeminiModelMode =
  | 'gemini-4-hydrogen'
  | 'gemini-3.1-flash-lite'
  | 'gemini-4-neon'
  | 'gemini-4-carbon';

export type WorkingMode = 'research' | 'discovery' | 'clinical' | 'academic';

export type ResearchWorkflowStage =
  | 'planning'
  | 'searching'
  | 'retrieving'
  | 'analyzing'
  | 'verifying'
  | 'generating'
  | 'auditing'
  | 'completed';

export interface ResearchProgressEvent {
  stage: ResearchWorkflowStage;
  label: string;
  detail: string;
  progressPercent: number;
  timestamp: string;
}

export type ConfidenceClassification =
  | 'High confidence'
  | 'Moderate confidence'
  | 'Low confidence'
  | 'Insufficient evidence'
  | 'Conflicting evidence';

export interface PubMedStudy {
  pmid: string;
  title: string;
  authors: string[];
  authorsDisplay: string;
  journal: string;
  publicationYear: number | null;
  publicationDate: string;
  pubTypes: string[];
  studyType: string;
  doi: string | null;
  url: string;
  doiUrl: string | null;
  abstract: string;
  sourceDatabase?: string;
  isRetracted?: boolean;
  isCorrection?: boolean;
  correctionNote?: string | null;
  citationCount?: number | null;
  isOpenAccess?: boolean;
}

export interface EvidenceStudyComparison {
  pmid: string;
  title: string;
  authors: string;
  publicationYear: number | null;
  publicationDate: string;
  studyType: string;
  sampleSize: string;
  population?: string;
  intervention?: string;
  comparator?: string;
  methodology: string;
  mainFindings: string;
  outcomes: string;
  limitations: string;
  evidenceQuality:
    | 'High (Level I)'
    | 'Moderate-High (Level II)'
    | 'Moderate (Level III)'
    | 'Low (Level IV)';
  qualityScore: number;
  biasRisk: 'Low' | 'Moderate' | 'High' | 'Unclear';
  isOutdated: boolean;
  outdatedReason?: string;
  isRetracted?: boolean;
  sourceDatabase?: string;
  doi: string | null;
  url: string;
  doiUrl: string | null;
}

export interface ClaimVerificationItem {
  claim: string;
  confidence: ConfidenceClassification;
  verificationStatus:
    | 'verified'
    | 'requires_verification'
    | 'contradicted'
    | 'retracted'
    | 'insufficient';
  supportingIds: string[];
  explanation: string;
  outdatedFlag: boolean;
}

export interface CitationIntegrityResult {
  checkedAt: string;
  totalSources: number;
  verifiedCount: number;
  requiringVerificationCount: number;
  failedCount: number;
  duplicateCount: number;
  retractedCount: number;
  publicationYearHistogram: Array<{ year: string; count: number }>;
  databaseBreakdown: Array<{ database: string; count: number }>;
  claims: ClaimVerificationItem[];
  integritySummary: string;
}

export interface CriticAuditDimension {
  dimension: string;
  status: 'pass' | 'warning' | 'issue';
  finding: string;
}

export interface CriticAuditReport {
  overallVerdict: 'approved' | 'revised' | 'flagged_with_disclosures';
  qualityScore: number;
  checkedDimensions: CriticAuditDimension[];
  unresolvedDisclosures: string[];
  auditedAt: string;
}

export interface KnowledgeGraphNode {
  id: string;
  label: string;
  category:
    | 'drug'
    | 'disease'
    | 'target'
    | 'enzyme'
    | 'receptor'
    | 'pathway'
    | 'adr'
    | 'trial';
  detail: string;
}

export interface KnowledgeGraphEdge {
  source: string;
  target: string;
  relation: string;
  evidenceBasis: string;
}

export interface KnowledgeGraphData {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  generatedAt: string;
}

export interface EvidenceComparisonResult {
  studies: EvidenceStudyComparison[];
  agreements: string[];
  contradictions: Array<{
    topic: string;
    divergentFindings: string;
    methodologicalExplanation: string;
  }>;
  biasAndQualityAudit: string;
  outdatedFindingsSummary: string;
  establishedFacts: string[];
  uncertaintiesAndPreliminary: string[];
  intelligentConclusion: string;
  sourcesStatus: SourceStatus[];
  citationIntegrity?: CitationIntegrityResult;
}

export interface Atom3D {
  aid: number;
  element: string;
  x: number;
  y: number;
  z: number;
  charge: number;
}

export interface Bond3D {
  aid1: number;
  aid2: number;
  order: number;
}

export interface StructuralAnalogue {
  cid: number;
  name: string;
  molecularFormula: string;
  molecularWeight: number | null;
  xLogP: number | null;
  tpsa: number | null;
  smiles: string;
  pubchemUrl: string;
  pharmacologicalComparison?: string;
}

export interface DrugStructureData {
  cid: number | null;
  compoundName: string;
  iupacName: string | null;
  molecularFormula: string | null;
  molecularWeight: number | null;
  canonicalSmiles: string | null;
  isomericSmiles: string | null;
  inChIKey: string | null;
  xLogP: number | null;
  tpsa: number | null;
  hBondDonors: number | null;
  hBondAcceptors: number | null;
  rotatableBonds: number | null;
  complexity: number | null;
  heavyAtomCount: number | null;
  pubchemUrl: string | null;
  structureImageUrl: string | null;
  coordinateDimension: '3D' | '2D' | 'none';
  atoms: Atom3D[];
  bonds: Bond3D[];
  unavailableReason?: string;
  analogues: StructuralAnalogue[];
  chemistryAnalysis: {
    structureOverview: string;
    functionalGroups: Array<{
      name: string;
      moiety: string;
      pharmacologicalRole: string;
      evidenceBasis: string;
    }>;
    structureActivityRelationship: string;
    structurePropertyRelationship: string;
    lipophilicityAndHydrophilicity: string;
    solubilityAndPermeability: string;
    metabolismAndTransformations: string;
    prodrugMechanisms: string;
    drugDeliverySystems: string;
    chemicalModificationsAndConsequences: string;
    analogueComparisonSummary: string;
    supportingEvidence: string[];
  };
}

export interface ClinicalTrialItem {
  nctId: string;
  title: string;
  status: string;
  phases: string[];
  studyType: string;
  enrollment: number | null;
  lastUpdateDate: string;
  conditions: string[];
  interventions: string[];
  url: string;
  sponsor?: string;
  hasResults?: boolean;
  eligibilityCriteria?: string;
  primaryOutcomes?: string[];
  secondaryOutcomes?: string[];
}

export interface RegulatoryAndSafetyData {
  fdaApprovals: Array<{
    applicationNumber: string;
    sponsorName: string;
    brandNames: string[];
    latestSubmissionDate: string;
    submissionType: string;
    submissionStatus: string;
  }>;
  fdaRecalls: Array<{
    recallNumber: string;
    classification: string;
    status: string;
    reportDate: string;
    reasonForRecall: string;
    recallingFirm: string;
  }>;
  fdaLabelHighlights: {
    brandName?: string;
    genericName?: string;
    boxedWarning?: string;
    mechanismOfAction?: string;
    pharmacokinetics?: string;
    warningsAndPrecautions?: string;
    adverseReactions?: string;
    contraindications?: string;
    drugInteractions?: string;
    dosageAndAdministration?: string;
    overdosage?: string;
  } | null;
  clinicalTrials: ClinicalTrialItem[];
  recentGuidelinesAndEmaUpdates: Array<{
    title: string;
    source: string;
    date: string;
    summary: string;
    url: string;
  }>;
}

export interface SourceStatus {
  source: string;
  status: 'ok' | 'unavailable' | 'error';
  count: number;
  message?: string;
  checkedAt: string;
}

export interface ResearchProjectData {
  query: string;
  identifiedEntities: {
    medication: string;
    disease: string;
    drugClass: string;
    mechanismSummary: string;
  };
  executiveSummary: string;
  evidenceComparison: EvidenceComparisonResult;
  drugStructure: DrugStructureData | null;
  regulatoryAndSafety: RegulatoryAndSafetyData;
  groundingSources: Array<{ title: string; url: string }>;
  sourcesStatus: SourceStatus[];
  knowledgeGraph?: KnowledgeGraphData;
  criticAudit?: CriticAuditReport;
}

export interface ResearchProject {
  id: string;
  title: string;
  query: string;
  medication: string;
  disease: string;
  drugClass: string;
  createdAt: string;
  updatedAt: string;
  lastVerifiedAt: string;
  version: number;
  data: ResearchProjectData;
}

export interface ProjectSnapshot {
  id: string;
  projectId: string;
  version: number;
  createdAt: string;
  summary: string;
  diffSummary: string | null;
  data: ResearchProjectData;
}

export type MonitorTargetType =
  | 'medication'
  | 'disease'
  | 'category'
  | 'topic'
  | 'drug_class'
  | 'clinical_trial';

export type MonitorFrequency = 'daily' | 'weekly' | 'monthly';

export interface ResearchMonitor {
  id: string;
  targetName: string;
  targetType: MonitorTargetType;
  query: string;
  frequency: MonitorFrequency;
  enabled: boolean;
  createdAt: string;
  lastCheckedAt: string | null;
  lastSuccessfulUpdateAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'never_run' | 'success' | 'partial' | 'failed';
  lastError: string | null;
}

export interface MonitorAlert {
  id: string;
  monitorId: string;
  targetName: string;
  targetType: MonitorTargetType;
  sourceName: string;
  title: string;
  url: string;
  publishedDate: string;
  detectedAt: string;
  whatChanged: string;
  scientificSignificance: string;
  updatedSummary: string;
  isRead: boolean;
}

export interface MonitorRunLog {
  id: string;
  monitorId: string;
  startedAt: string;
  finishedAt: string;
  status: 'success' | 'partial' | 'failed';
  sourcesChecked: SourceStatus[];
  newItemsCount: number;
  errorMessage: string | null;
}

export type ReportStyle =
  | 'Quick research summary'
  | 'Detailed pharmaceutical report'
  | 'Clinical research report'
  | 'Systematic literature review'
  | 'Drug monograph'
  | 'Pharmaceutical chemistry report'
  | 'Academic university assignment';

export type ReportLength = 'Concise' | 'Standard' | 'Comprehensive';
export type AcademicDepth = 'Clinical Practice' | 'Graduate / PharmD' | 'Doctoral / Peer-Review';
export type CitationStyle = 'Vancouver' | 'APA';

export interface ReportConfig {
  style: ReportStyle;
  length: ReportLength;
  depth: AcademicDepth;
  citationStyle: CitationStyle;
  language: string;
  modelMode?: GeminiModelMode;
}

export interface GeneratedReport {
  id: string;
  projectId: string;
  title: string;
  subtitle: string;
  config: ReportConfig;
  createdAt: string;
  lastVerifiedAt: string;
  keywords: string[];
  sections: {
    titlePage: {
      title: string;
      subtitle: string;
      subjectCompound: string;
      drugClass: string;
      dateGenerated: string;
      lastVerificationDate: string;
      citationStandard: CitationStyle;
    };
    abstract: string;
    keywords: string[];
    researchQuestion: string;
    introduction: string;
    background: string;
    researchMethodology: string;
    scientificEvidence: string;
    detailedFindings: string;
    evidenceComparison: string;
    pharmaceuticalAndClinicalImplications: string;
    limitations: string;
    researchGaps: string;
    discussion: string;
    conclusion: string;
    establishedFacts: string[];
    preliminaryFindings: string[];
    references: Array<{
      index: number;
      formattedCitation: string;
      title: string;
      authors: string;
      year: string;
      doi: string | null;
      url: string;
    }>;
  };
  evidenceTable: EvidenceStudyComparison[];
  analoguesTable: StructuralAnalogue[];
  knowledgeGraph?: KnowledgeGraphData;
  criticAudit?: CriticAuditReport;
  moleculeSnapshotDataUrl?: string | null;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: string;
  modelUsed?: string;
  usedFallback?: boolean;
  groundingSources?: Array<{ title: string; url: string }>;
}

export interface DrugMonograph {
  medication: string;
  genericName: string;
  brandNames: string[];
  pharmacologicalClass: string;
  indications: string;
  mechanismOfAction: string;
  pharmacokinetics: {
    absorptionAndBioavailability: string;
    distributionAndProteinBinding: string;
    metabolism: string;
    eliminationAndHalfLife: string;
  };
  pharmacodynamics: string;
  dosageAndAdministration: string;
  adverseReactions: string[];
  contraindications: string[];
  drugInteractions: string[];
  therapeuticAlternatives: string[];
  clinicalSafetyDisclaimer: string;
  sourcesStatus: SourceStatus[];
  citations: Array<{ label: string; url: string }>;
}

export interface DrugComparisonDrug {
  name: string;
  pharmacologicalClass: string;
  mechanismOfAction: string;
  indications: string;
  bioavailability: string;
  halfLife: string;
  metabolism: string;
  elimination: string;
  clinicalEfficacySummary: string;
  commonAdverseEffects: string;
  contraindications: string;
  keyInteractions: string;
  regulatoryStatus: string;
  limitations: string;
  pubchemCid: number | null;
  molecularWeight: number | null;
  xLogP: number | null;
}

export interface DrugComparisonResult {
  conditionContext: string;
  drugs: DrugComparisonDrug[];
  comparativeSynthesis: string;
  evidenceLimitations: string;
  clinicalDisclaimer: string;
  citations: Array<{ label: string; url: string }>;
  sourcesStatus: SourceStatus[];
}

export interface ToxicologyProfile {
  substance: string;
  mechanismOfToxicity: string;
  toxicityClassification: string;
  exposureRoutes: string[];
  clinicalManifestations: Array<{
    system: string;
    findings: string;
    severity: 'Mild-Moderate' | 'Severe' | 'Life-Threatening';
  }>;
  overdoseThresholdsAndMonitoring: string;
  evidenceBasedManagement: string[];
  antidotes: Array<{
    name: string;
    indicationAndMechanism: string;
    evidenceNote: string;
  }>;
  urgentClinicalNotice: string;
  citations: Array<{ label: string; url: string }>;
  sourcesStatus: SourceStatus[];
}

export interface AcademicStudyPack {
  id: string;
  title: string;
  sourceType: 'upload' | 'topic';
  fileName?: string | null;
  preserveUploadedTermsNote: string;
  explanationSections: Array<{
    heading: string;
    content: string;
    terminologyNotes: string;
  }>;
  keyConcepts: Array<{ term: string; definition: string }>;
  mcqs: Array<{
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    sourceBasis: 'Uploaded Material' | 'External Verified Evidence' | 'Combined';
  }>;
  trueFalseQuestions: Array<{
    id: string;
    statement: string;
    answer: boolean;
    explanation: string;
  }>;
  flashcards: Array<{
    id: string;
    front: string;
    back: string;
    category: string;
  }>;
  revisionSummary: string;
  externalVerificationNotes: Array<{ claim: string; status: string; url?: string }>;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  role: 'researcher' | 'clinician' | 'educator';
  createdAt: string;
}

export interface UserPreferences {
  defaultMode: WorkingMode;
  defaultModelMode: GeminiModelMode;
  defaultCitationStyle: CitationStyle;
  defaultLanguage: string;
  darkMode: boolean;
  humanizerEnabled: boolean;
  preferredWritingStyle: HumanizerStyle;
  autoScientificVerification: boolean;
  autoReferenceVerification: boolean;
  showOriginalVsRevised: boolean;
}

export interface DatabaseHealthItem {
  id: string;
  name: string;
  category: string;
  status: 'ok' | 'degraded' | 'unavailable';
  latencyMs: number | null;
  lastSuccessAt: string | null;
  details: string;
}

// --- Part 17: Disease Research, Therapeutic Discovery & Humanizer AI ---

export type DiseaseCategory =
  | 'Cancer & Oncology'
  | 'Cardiovascular Diseases'
  | 'Neurological Disorders'
  | "Alzheimer's Disease"
  | "Parkinson's Disease"
  | 'Diabetes & Metabolic Disorders'
  | 'Autoimmune Diseases'
  | 'Infectious Diseases'
  | 'Genetic & Inherited Disorders'
  | 'Rare Diseases'
  | 'Kidney & Liver Diseases'
  | 'Respiratory Diseases'
  | 'Gastrointestinal Diseases'
  | 'Inflammatory Diseases'
  | 'Hematological Disorders'
  | 'Endocrine Disorders'
  | 'Musculoskeletal Diseases';

export type SpecializedResearchWorkflow =
  | 'general'
  | 'cancer'
  | 'infectious'
  | 'genetic_rare'
  | 'neurological';

export type HumanizerStyle =
  | 'Academic Research'
  | 'Professional Scientific'
  | 'University Student'
  | 'Clinical Research'
  | 'Simple Educational'
  | 'Formal Technical';

export type HumanizerAction =
  | 'humanize_document'
  | 'humanize_selection'
  | 'improve_academic'
  | 'improve_clarity'
  | 'simplify_explanations'
  | 'improve_transitions'
  | 'remove_repetition'
  | 'correct_grammar'
  | 'improve_introduction'
  | 'improve_discussion'
  | 'improve_conclusion';

export interface DiseasePathwayNode {
  id: string;
  label: string;
  level:
    | 'gene'
    | 'protein'
    | 'receptor'
    | 'enzyme'
    | 'signaling_pathway'
    | 'metabolic_pathway'
    | 'inflammatory_mediator'
    | 'cellular_process'
    | 'therapeutic_intervention';
  mechanismStatus: 'experimentally_established' | 'proposed';
  summary: string;
}

export interface DiseasePathwayEdge {
  source: string;
  target: string;
  interaction: string;
  mechanismStatus: 'experimentally_established' | 'proposed';
  evidenceBasis: string;
}

export interface TherapeuticTargetCandidate {
  id: string;
  symbol: string;
  name: string;
  uniprotAccession?: string | null;
  pdbIds?: string[];
  biologicalRole: string;
  relationshipToDiseaseProgression: string;
  openTargetsScore: number | null;
  confidenceLevel: ConfidenceClassification;
  existingDrugs: Array<{ drugName: string; mechanism: string; maxPhase: number | null }>;
  potentialInterventionMechanisms: string;
  safetyAndOffTargetConcerns: string;
  uncertaintyExplanation: string;
  references: Array<{ label: string; url: string }>;
}

export interface SpecializedWorkflowModuleData {
  workflowType: SpecializedResearchWorkflow;
  title: string;
  sections: Array<{
    heading: string;
    content: string;
    evidenceBasis: string;
  }>;
}

export interface DiseaseIntelligenceProfile {
  id: string;
  diseaseName: string;
  mondoOrEfoId: string | null;
  category: DiseaseCategory;
  specializedWorkflow: SpecializedResearchWorkflow;
  confidenceSummary: ConfidenceClassification;
  sections: {
    definitionAndClassification: string;
    epidemiologyAndPrevalence: string;
    riskFactors: string;
    etiologyAndMechanisms: string;
    pathophysiology: string;
    molecularAndCellularMechanisms: string;
    relevantGenesAndProteins: Array<{
      symbol: string;
      name: string;
      roleInDisease: string;
      uniprotId?: string | null;
      establishedVsProposed: 'experimentally_established' | 'proposed';
    }>;
    biomarkersAndDiagnostics: string;
    currentTreatmentOptions: string;
    limitationsOfExistingTherapies: string;
    emergingTreatments: string;
    clinicalTrialsSummary: string;
    researchGaps: string;
    futureTherapeuticApproaches: string;
  };
  multilevelPathophysiology: {
    molecular: string;
    cellular: string;
    genetic: string;
    biochemical: string;
    physiological: string;
    immunological: string;
    pharmacological: string;
  };
  pathwayDiagram: {
    nodes: DiseasePathwayNode[];
    edges: DiseasePathwayEdge[];
  };
  therapeuticTargets: TherapeuticTargetCandidate[];
  specializedModule: SpecializedWorkflowModuleData | null;
  clinicalTrials: ClinicalTrialItem[];
  literatureCitations: PubMedStudy[];
  sourcesStatus: SourceStatus[];
  scientificDisclaimer: string;
  createdAt: string;
}

export type DiscoveryApproach =
  | 'Structure-Based Drug Discovery'
  | 'Ligand-Based Drug Discovery'
  | 'Molecular Similarity & Analogues'
  | 'Virtual Screening & Pharmacophore'
  | 'ADMET & PK/PD Profiling';

export interface DrugDiscoveryCandidateProfile {
  id: string;
  query: string;
  approach: DiscoveryApproach;
  confidenceLevel: ConfidenceClassification;
  chemicalIdentity: {
    name: string;
    pubchemCid: number | null;
    chemblId: string | null;
    inChIKey: string | null;
    canonicalSmiles: string | null;
    pdbStructures: Array<{ pdbId: string; title: string; method: string; resolution: string | null }>;
  };
  molecularProperties: {
    molecularFormula: string | null;
    molecularWeight: number | null;
    xLogP: number | null;
    tpsa: number | null;
    hBondDonors: number | null;
    hBondAcceptors: number | null;
    rotatableBonds: number | null;
    lipinskiViolations: number | null;
    veberCompliant: boolean | null;
    structureImageUrl: string | null;
  };
  proposedMechanismOfAction: string;
  targetInteractionEvidence: Array<{
    targetName: string;
    actionType: string;
    evidenceType: 'Experimental Bioassay / Label' | 'Computational Prediction' | 'Literature Hypothesis';
    source: string;
  }>;
  existingPharmacologicalInfo: string;
  pharmacophoreAndSarSummary: string;
  admetPredictionSummary: {
    absorption: string;
    distribution: string;
    metabolism: string;
    excretion: string;
    toxicityRisk: string;
    computationalCaveat: string;
  };
  potentialToxicityConcerns: string;
  supportingResearch: Array<{ label: string; url: string }>;
  researchLimitations: string;
  recommendedNextQuestions: string[];
  analogues: StructuralAnalogue[];
  sourcesStatus: SourceStatus[];
  createdAt: string;
}

export interface DrugRepurposingOpportunity {
  id: string;
  drugName: string;
  originalApprovedIndication: string;
  proposedAlternativeIndication: string;
  sharedMolecularTargetsAndPathways: string[];
  proposedMechanism: string;
  supportingEvidence: string;
  existingClinicalResearch: string;
  linkedTrialIds: string[];
  linkedPmids: string[];
  knownLimitations: string;
  potentialSafetyConsiderations: string;
  confidenceLevel: ConfidenceClassification;
  clinicalDisclaimer: string;
}

export interface DrugRepurposingAnalysis {
  id: string;
  query: string;
  focusType: 'drug' | 'disease';
  opportunities: DrugRepurposingOpportunity[];
  sourcesStatus: SourceStatus[];
  createdAt: string;
}

export interface ScientificHypothesis {
  id: string;
  hypothesisStatement: string;
  verificationStatus: 'Unverified Hypothesis — Independent Validation Required';
  diseaseArea: string;
  targetOrDrugFocus: string;
  scientificRationale: string;
  supportingEvidence: Array<{ summary: string; citation: string; url?: string }>;
  contradictoryEvidence: string;
  evidenceQuality: ConfidenceClassification;
  mainUncertainties: string;
  potentialResearchSignificance: string;
  suggestedValidationApproach: string;
}

export interface HypothesisGenerationResult {
  id: string;
  topic: string;
  literatureGapsIdentified: string[];
  hypotheses: ScientificHypothesis[];
  sourcesStatus: SourceStatus[];
  createdAt: string;
}

export type RevisionDecision = 'PENDING' | 'REVISION_ACCEPTED' | 'REVISION_REJECTED';
export type RevisionDisplayedStatus =
  | 'Pending Review'
  | 'Revision Accepted'
  | 'Original Retained';

export interface HumanizerRevisionSegment {
  id: string;
  index: number;
  order?: number;
  originalText: string;
  revisedText: string;
  rationale: string;
  separatorAfter?: string;
  isHeading?: boolean;
  flaggedForScientificReview: boolean;
  reviewFlagReason?: string;
}

export interface HumanizerQualityReview {
  grammar: string;
  clarity: string;
  readability: string;
  paragraphCoherence: string;
  terminologyConsistency: string;
  academicTone: string;
  repetitionReduction: string;
  citationPreservation: string;
  potentialMeaningChanges: string;
  invariantTokensTotal: number;
  invariantTokensPreserved: number;
  missingInvariantTokens: string[];
  flaggedUnclearSegments: string[];
  integrityDisclaimer: string;
}

export interface HumanizerResult {
  sessionId?: string;
  style: HumanizerStyle;
  action: HumanizerAction;
  originalText: string;
  revisedText: string;
  segments: HumanizerRevisionSegment[];
  qualityReview: HumanizerQualityReview;
  processedAt: string;
}

export interface RevisionParagraph {
  id: string;
  order: number;
  originalText: string;
  revisedText: string;
  decision: RevisionDecision;
  displayedStatus: RevisionDisplayedStatus;
  selectedFinalText: string;
  rationale: string;
  separatorAfter: string;
  isHeading: boolean;
  flaggedForScientificReview: boolean;
  reviewFlagReason?: string;
  updatedAt?: string;
}

export interface RevisionSession {
  id: string;
  documentTitle: string;
  style: HumanizerStyle;
  action: HumanizerAction;
  originalManuscript: string;
  assembledManuscript: string;
  prefixText: string;
  suffixText: string;
  paragraphs: RevisionParagraph[];
  qualityReview: HumanizerQualityReview;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface RevisionSessionSummary {
  id: string;
  documentTitle: string;
  style: HumanizerStyle;
  action: HumanizerAction;
  totalParagraphs: number;
  acceptedCount: number;
  rejectedCount: number;
  pendingCount: number;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface SavedDiscoveryItem {
  id: string;
  kind: 'disease' | 'discovery' | 'repurposing' | 'hypothesis';
  title: string;
  categoryOrArea: string;
  confidenceLevel: ConfidenceClassification;
  createdAt: string;
  payload:
    | DiseaseIntelligenceProfile
    | DrugDiscoveryCandidateProfile
    | DrugRepurposingAnalysis
    | HypothesisGenerationResult;
}

// ============================================================================
// APOTHECA CONNECT — Messaging, Notifications & Scientific Collaboration
// ============================================================================

export type ConnectConversationType = 'direct' | 'group' | 'announcement';
export type ConnectMemberRole = 'admin' | 'member';
export type ConnectMessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
export type ConnectAttachmentKind =
  | 'project'
  | 'report'
  | 'discovery'
  | 'citation'
  | 'image'
  | 'file';

export interface ConnectUserSummary {
  id: string;
  displayName: string;
  email: string;
  role: 'researcher' | 'clinician' | 'educator';
  isOnline?: boolean;
  lastSeenAt?: string | null;
}

export interface ConnectConversationMember {
  conversationId: string;
  userId: string;
  displayName: string;
  email: string;
  userRole: 'researcher' | 'clinician' | 'educator';
  memberRole: ConnectMemberRole;
  joinedAt: string;
  lastReadAt: string | null;
  lastReadMessageId: string | null;
  mutedUntil: string | null;
  isPinned: boolean;
  isArchived: boolean;
  isOnline?: boolean;
}

export interface ConnectAttachment {
  id: string;
  kind: ConnectAttachmentKind;
  title: string;
  subtitle?: string;
  mimeType?: string;
  sizeBytes?: number | null;
  referenceId?: string | null;
  url?: string | null;
  dataUrl?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ConnectMessageReaction {
  emoji: string;
  userId: string;
  displayName: string;
  createdAt: string;
}

export interface ConnectMessage {
  id: string;
  clientTempId?: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: 'researcher' | 'clinician' | 'educator';
  body: string;
  replyToMessageId: string | null;
  replyToPreview?: {
    id: string;
    senderName: string;
    bodySnippet: string;
  } | null;
  forwardedFromMessageId: string | null;
  forwardedFromSenderName?: string | null;
  attachments: ConnectAttachment[];
  reactions: ConnectMessageReaction[];
  readByUserIds: string[];
  deliveredToUserIds: string[];
  status: ConnectMessageStatus;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface ConnectConversation {
  id: string;
  type: ConnectConversationType;
  title: string;
  description: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageSenderName: string | null;
  unreadCount: number;
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  members: ConnectConversationMember[];
}

export type ConnectNotificationCategory =
  | 'research_alerts'
  | 'ai_activity'
  | 'messages'
  | 'system_updates'
  | 'scientific_updates'
  | 'security_alerts';

export type ConnectNotificationSeverity = 'info' | 'important' | 'critical';

export type ConnectDeepLinkTarget =
  | { type: 'project'; projectId: string }
  | { type: 'report'; reportId: string }
  | { type: 'conversation'; conversationId: string; messageId?: string }
  | { type: 'monitoring'; monitorId?: string }
  | { type: 'discovery'; savedId?: string }
  | { type: 'settings'; section?: string }
  | { type: 'dashboard' };

export interface ConnectNotification {
  id: string;
  userId: string;
  category: ConnectNotificationCategory;
  severity: ConnectNotificationSeverity;
  channelId: AndroidNotificationChannelId;
  title: string;
  body: string;
  sourceLabel: string;
  deepLink: ConnectDeepLinkTarget | null;
  isRead: boolean;
  isImportant: boolean;
  isDismissed: boolean;
  readAt: string | null;
  createdAt: string;
}

export type AndroidNotificationChannelId =
  | 'messages'
  | 'research_alerts'
  | 'ai_tasks'
  | 'system_updates'
  | 'security_alerts';

export interface ConnectNotificationPreferences {
  desktopPushEnabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  hideSensitivePreviewOnLockScreen: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:mm
  quietHoursEnd: string;   // HH:mm
  aiNotificationOrganizingEnabled: boolean;
  channels: Record<
    AndroidNotificationChannelId,
    {
      enabled: boolean;
      sound: boolean;
      vibration: boolean;
      importance: 'high' | 'default' | 'low';
    }
  >;
}

export interface ConnectMessagingPreferences {
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
  showTypingIndicators: boolean;
  allowDirectMessagesFrom: 'everyone' | 'collaborators_only';
}

export interface ConnectPushDevice {
  id: string;
  platform: 'web' | 'android_pwa' | 'android_native';
  deviceLabel: string;
  tokenPreview: string;
  createdAt: string;
  lastActiveAt: string;
}

export interface ConnectPushStatus {
  fcmConfigured: boolean;
  webPushReady: boolean;
  registeredDevicesCount: number;
  modeDescription: string;
}

export type ConnectAiAssistAction =
  | 'summarize_conversation'
  | 'summarize_attachment'
  | 'explain_terminology'
  | 'extract_tasks'
  | 'organize_references'
  | 'search_messages'
  | 'draft_message'
  | 'organize_notifications';

export interface ConnectAiAssistResult {
  action: ConnectAiAssistAction;
  title: string;
  summary: string;
  bullets: string[];
  extractedTasks?: Array<{ task: string; owner?: string; priority: 'High' | 'Medium' | 'Low' }>;
  organizedReferences?: Array<{ citation: string; context: string; url?: string }>;
  matchedMessageIds?: string[];
  draftText?: string;
  requiresUserReview: boolean;
  disclaimer: string;
}

export type ConnectRealtimeEvent =
  | { type: 'connected'; userId: string; onlineUserIds: string[]; timestamp: string }
  | { type: 'presence:update'; userId: string; isOnline: boolean; timestamp: string }
  | { type: 'typing:state'; conversationId: string; userId: string; displayName: string; isTyping: boolean }
  | { type: 'conversation:updated'; conversation: ConnectConversation }
  | { type: 'message:created'; message: ConnectMessage }
  | { type: 'message:updated'; message: ConnectMessage }
  | { type: 'message:deleted'; conversationId: string; messageId: string; deletedAt: string }
  | {
      type: 'message:reaction';
      conversationId: string;
      messageId: string;
      reactions: ConnectMessageReaction[];
    }
  | {
      type: 'message:read';
      conversationId: string;
      userId: string;
      lastReadMessageId: string | null;
      lastReadAt: string;
    }
  | { type: 'notification:created'; notification: ConnectNotification }
  | { type: 'notification:updated'; notificationId: string; action: 'read' | 'unread' | 'dismissed' | 'restored' }
  | { type: 'notifications:bulk_updated'; action: 'read_all' | 'clear_read' };

// ============================================================================
// APOTHECA INTELLIGENCE — AUTONOMOUS UPDATE ECOSYSTEM
// ============================================================================

export type UpdateEngineId = 'app' | 'ai' | 'scientific';
export type UpdateRiskLevel = 'safe' | 'moderate' | 'high';
export type UpdateApprovalStatus = 'not_required' | 'pending_approval' | 'approved' | 'rejected';
export type UpdatePendingStatus =
  | 'pending'
  | 'validated'
  | 'applied'
  | 'failed'
  | 'rolled_back'
  | 'rejected';

export type UpdateScheduleFrequency = 'hourly' | 'daily' | 'weekly' | 'manual';

export interface UpdateEngineConfigRecord {
  engine: UpdateEngineId;
  name: string;
  description: string;
  enabled: boolean;
  pausedNonCritical: boolean;
  frequency: UpdateScheduleFrequency;
  cronExpression: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'never_run' | 'idle' | 'running' | 'ok' | 'partial' | 'error';
  lastError: string | null;
  metadata: Record<string, string | number | boolean | null>;
}

export interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: 'low' | 'moderate' | 'high' | 'critical' | 'unknown';
  fixedVersion: string | null;
  referenceUrl: string | null;
}

export interface DependencyAuditItem {
  name: string;
  installedVersion: string;
  latestVersion: string | null;
  isDev: boolean;
  deprecatedNotice: string | null;
  updateAvailable: boolean;
  updateSeverity: 'current' | 'patch' | 'minor' | 'major' | 'unknown';
  vulnerabilities: DependencyVulnerability[];
  auditStatus: 'verified' | 'offline_or_skipped';
}

export interface AppRuntimeStatus {
  installedVersion: string;
  latestReleaseVersion: string | null;
  latestReleaseUrl: string | null;
  releaseCheckStatus: 'current' | 'update_available' | 'unconfigured' | 'unreachable';
  releaseCheckNote: string;
  schemaVersion: number;
  schemaIntegrityOk: boolean;
  nodeVersion: string;
  uptimeSeconds: number;
  platforms: {
    webPwaReady: boolean;
    netlifyHookConfigured: boolean;
    githubRepoConfigured: boolean;
    androidBridgePackage: string | null;
    androidPlayUpdateNote: string;
  };
  recurringErrorsCount: number;
  detectedIssues: Array<{
    id: string;
    category: 'security' | 'dependency' | 'runtime_error' | 'performance' | 'schema';
    severity: 'info' | 'warning' | 'critical';
    title: string;
    detail: string;
    recommendedAction: string;
  }>;
  dependencies: DependencyAuditItem[];
  dependenciesCheckedAt: string | null;
}

export interface PendingUpdateItem {
  id: string;
  engine: UpdateEngineId;
  title: string;
  category: string;
  summary: string;
  changelog: string;
  previousVersion: string;
  targetVersion: string;
  riskLevel: UpdateRiskLevel;
  requiresApproval: boolean;
  approvalStatus: UpdateApprovalStatus;
  status: UpdatePendingStatus;
  source: string;
  validationSummary: string | null;
  createdAt: string;
  appliedAt: string | null;
  approvedBy: string | null;
  metadata: Record<string, string | number | boolean | null>;
}

export interface UpdateHistoryLogRecord {
  id: string;
  engine: UpdateEngineId;
  action: string;
  actorUserId: string | null;
  actorName: string;
  previousVersion: string | null;
  newVersion: string | null;
  source: string;
  changesMade: string[];
  validationResults: string;
  deploymentResult: 'success' | 'failed' | 'rolled_back' | 'skipped' | 'awaiting_approval';
  rollbackStatus: 'not_needed' | 'restored' | 'failed';
  errorDetails: string | null;
  createdAt: string;
}

export interface UpdateBackupCheckpoint {
  id: string;
  engine: UpdateEngineId | 'all';
  label: string;
  checkpointType: 'manual' | 'pre_update' | 'scheduled';
  versionTag: string;
  backupFileName: string;
  sha256: string;
  sizeBytes: number;
  dbIntegrityOk: boolean;
  preservedCounts: Record<string, number>;
  createdBy: string;
  createdAt: string;
  restoredAt: string | null;
}

export type AiPlatformModuleId =
  | 'research_assistant'
  | 'drug_research'
  | 'disease_research'
  | 'drug_discovery'
  | 'molecular_analysis'
  | 'clinical_research'
  | 'humanizer'
  | 'academic'
  | 'reports_studio'
  | 'apotheca_connect_ai';

export interface AiModuleHealth {
  moduleId: AiPlatformModuleId;
  moduleName: string;
  activeModel: string;
  fallbackModel: string;
  promptVersion: string;
  totalCalls: number;
  errors: number;
  avgLatencyMs: number;
  health: 'healthy' | 'degraded' | 'attention';
}

export interface AiConfigVersionRecord {
  id: string;
  versionLabel: string;
  moduleId: AiPlatformModuleId | 'platform_default';
  primaryModel: string;
  fallbackModel: string;
  promptSummary: string;
  validationPassed: boolean;
  validationReport: string;
  isActive: boolean;
  previousVersionId: string | null;
  createdAt: string;
  activatedAt: string | null;
}

export interface AiCompatibilityTestResult {
  modelId: string;
  roleLabel: string;
  approvedInRegistry: boolean;
  deprecatedFlag: boolean;
  deprecationReason: string | null;
  liveReachable: boolean | null;
  jsonSchemaPassed: boolean | null;
  citationCheckPassed: boolean | null;
  latencyMs: number | null;
  fallbackModel: string;
  recommendation: string;
  testedAt: string;
}

export type ScientificEvidenceTier =
  | 'established'
  | 'preliminary'
  | 'hypothesis'
  | 'conflicting'
  | 'unverified';

export interface ScientificUpdateRecord {
  id: string;
  monitorId: string | null;
  targetName: string;
  sourceName: string;
  recordId: string;
  doi: string | null;
  pmid: string | null;
  nctId: string | null;
  title: string;
  summary: string;
  originalUrl: string;
  publicationDate: string;
  lastVerifiedAt: string;
  studyType: string;
  evidenceLevel: string;
  evidenceTier: ScientificEvidenceTier;
  isRetracted: boolean;
  isCorrection: boolean;
  correctionNote: string | null;
  limitations: string;
  isRead: boolean;
}

export interface UpdateNotificationPreferences {
  inAppEnabled: boolean;
  connectFeedEnabled: boolean;
  criticalSecurityAlertsAlwaysOn: true;
  notifyOnAppUpdates: boolean;
  notifyOnAiUpdates: boolean;
  notifyOnScientificUpdates: boolean;
  notifyOnRetractions: boolean;
  frequency: 'realtime' | 'daily_digest' | 'weekly_digest';
  minPriority: 'all' | 'important' | 'critical';
}

export interface AiMaintenanceAnalysisResult {
  generatedAt: string;
  modelUsed: string | null;
  geminiConfigured: boolean;
  overallHealthSummary: string;
  verifiedSystemFacts: string[];
  automatedTestObservations: string[];
  prioritizedRecommendations: Array<{
    priority: 'Critical' | 'High' | 'Medium' | 'Low';
    engine: UpdateEngineId;
    title: string;
    rationale: string;
    riskLevel: UpdateRiskLevel;
    requiresApproval: boolean;
  }>;
  proposedFixes: Array<{
    title: string;
    targetArea: string;
    validationPlan: string;
    rollbackPlan: string;
  }>;
  disclaimer: string;
}

export interface UpdateCenterOverview {
  generatedAt: string;
  overallStatus: 'healthy' | 'attention_needed' | 'updates_available' | 'critical_alert';
  engines: UpdateEngineConfigRecord[];
  pendingUpdates: PendingUpdateItem[];
  appStatus: AppRuntimeStatus;
  aiStatus: {
    geminiConfigured: boolean;
    deprecatedModelsDetected: string[];
    modules: AiModuleHealth[];
    compatibilityTests: AiCompatibilityTestResult[];
    configVersions: AiConfigVersionRecord[];
    aiStats: {
      totalCalls: number;
      fallbacksTriggered: number;
      jsonParseFallbacks: number;
      errors: number;
      avgLatencyMs: number;
    };
  };
  scientificStatus: {
    monitorsCount: number;
    unreadScientificAlerts: number;
    retractionAlertsCount: number;
    databases: DatabaseHealthItem[];
    recentRecords: ScientificUpdateRecord[];
  };
  history: UpdateHistoryLogRecord[];
  checkpoints: UpdateBackupCheckpoint[];
  notificationPrefs: UpdateNotificationPreferences;
  recentErrors: Array<{
    id: string;
    timestamp: string;
    source: string;
    level: 'info' | 'warn' | 'error';
    message: string;
  }>;
}


