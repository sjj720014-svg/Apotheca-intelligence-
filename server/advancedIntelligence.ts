import { Type } from '@google/genai';
import {
  buildModelConfig,
  DEFAULT_GEMINI_MODEL,
  getAiClient,
  parseJsonSafely,
  runWithModelFallback,
} from './geminiService.ts';
import { recordJsonParseFallback } from './diagnostics.ts';
import {
  fetchDailyMedInfo,
  fetchOpenFdaData,
  fetchPubChemCompound,
  searchClinicalTrials,
  searchMultiDatabaseLiterature,
  searchPubMed,
} from './scientificApis.ts';
import type {
  AcademicStudyPack,
  CitationIntegrityResult,
  ClaimVerificationItem,
  ConfidenceClassification,
  CriticAuditReport,
  DrugComparisonDrug,
  DrugComparisonResult,
  DrugMonograph,
  DrugStructureData,
  EvidenceComparisonResult,
  GeminiModelMode,
  KnowledgeGraphData,
  PubMedStudy,
  RegulatoryAndSafetyData,
  SourceStatus,
  ToxicologyProfile,
} from '../src/types/apotheca.ts';

function normalizeConfidence(val: string): ConfidenceClassification {
  if (/high/i.test(val)) return 'High confidence';
  if (/moderate/i.test(val)) return 'Moderate confidence';
  if (/low/i.test(val)) return 'Low confidence';
  if (/conflicting/i.test(val)) return 'Conflicting evidence';
  return 'Insufficient evidence';
}

export async function buildCitationIntegrityReport(
  query: string,
  studies: PubMedStudy[],
  comparison: EvidenceComparisonResult,
  duplicateCount: number,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<CitationIntegrityResult> {
  const checkedAt = new Date().toISOString();
  const yearMap = new Map<string, number>();
  const dbMap = new Map<string, number>();

  let retractedCount = 0;
  let verifiedCount = 0;
  let requiringVerificationCount = 0;
  let failedCount = 0;

  for (const s of studies) {
    const yr = s.publicationYear ? String(s.publicationYear) : 'Unknown';
    yearMap.set(yr, (yearMap.get(yr) ?? 0) + 1);
    const dbName = s.sourceDatabase || 'PubMed';
    dbMap.set(dbName, (dbMap.get(dbName) ?? 0) + 1);

    if (s.isRetracted) {
      retractedCount++;
      failedCount++;
    } else if (s.doi || /^\d{6,9}$/.test(s.pmid)) {
      verifiedCount++;
    } else {
      requiringVerificationCount++;
    }
  }

  const publicationYearHistogram = Array.from(yearMap.entries())
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year.localeCompare(b.year));

  const databaseBreakdown = Array.from(dbMap.entries()).map(([database, count]) => ({
    database,
    count,
  }));

  if (studies.length === 0) {
    return {
      checkedAt,
      totalSources: 0,
      verifiedCount: 0,
      requiringVerificationCount: 0,
      failedCount: 0,
      duplicateCount,
      retractedCount: 0,
      publicationYearHistogram,
      databaseBreakdown,
      claims: [
        {
          claim: query,
          confidence: 'Insufficient evidence',
          verificationStatus: 'insufficient',
          supportingIds: [],
          explanation: 'No peer-reviewed records were retrieved to substantiate claims for this query.',
          outdatedFlag: false,
        },
      ],
      integritySummary: 'No peer-reviewed sources retrieved for citation verification.',
    };
  }

  const ai = getAiClient(18000);
  const candidateClaims = [
    ...comparison.establishedFacts.slice(0, 4),
    ...comparison.uncertaintiesAndPreliminary.slice(0, 3),
  ];

  const prompt = `Audit scientific claim support against ONLY the retrieved publications below for query: "${query}".

Key Statements to Verify:
${JSON.stringify(candidateClaims.length > 0 ? candidateClaims : [comparison.intelligentConclusion], null, 2)}

Retrieved Publications:
${JSON.stringify(
  studies.slice(0, 10).map((s) => ({
    id: s.doi ? `DOI:${s.doi}` : `PMID:${s.pmid}`,
    pmid: s.pmid,
    year: s.publicationYear,
    studyType: s.studyType,
    isRetracted: Boolean(s.isRetracted),
    abstract: s.abstract.slice(0, 650),
  })),
  null,
  2
)}

Rules:
- Map each claim strictly to supportingIds from the list above.
- confidence MUST be one of: "High confidence", "Moderate confidence", "Low confidence", "Insufficient evidence", "Conflicting evidence".
- verificationStatus MUST be one of: "verified", "requires_verification", "contradicted", "retracted", "insufficient".
- Flag outdatedFlag=true if claim relies mainly on older studies superseded by recent RCTs/meta-analyses.`;

  let parsed: {
    claims: Array<{
      claim: string;
      confidence: string;
      verificationStatus: string;
      supportingIds: string[];
      explanation: string;
      outdatedFlag: boolean;
    }>;
    integritySummary: string;
  } = {
    claims: candidateClaims.map((claimText) => ({
      claim: claimText,
      confidence: studies.length >= 3 ? 'Moderate confidence' : 'Low confidence',
      verificationStatus: studies.length > 0 ? 'requires_verification' : 'insufficient',
      supportingIds: studies.slice(0, 3).map((s) => (s.doi ? `DOI:${s.doi}` : `PMID:${s.pmid}`)),
      explanation: 'Mapped programmatically to retrieved PubMed/Europe PMC records.',
      outdatedFlag: false,
    })),
    integritySummary: 'Citation verification completed against retrieved peer-reviewed records.',
  };

  try {
    const response = await runWithModelFallback(modelMode, (activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: prompt,
        config: buildModelConfig(
          activeModel,
          'You are a biomedical citation integrity auditor. Never fabricate PMIDs, DOIs, or unsupported certainty.',
          {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                claims: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      claim: { type: Type.STRING },
                      confidence: { type: Type.STRING },
                      verificationStatus: { type: Type.STRING },
                      supportingIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                      explanation: { type: Type.STRING },
                      outdatedFlag: { type: Type.BOOLEAN },
                    },
                    required: [
                      'claim',
                      'confidence',
                      'verificationStatus',
                      'supportingIds',
                      'explanation',
                      'outdatedFlag',
                    ],
                  },
                },
                integritySummary: { type: Type.STRING },
              },
              required: ['claims', 'integritySummary'],
            },
          }
        ),
      })
    );
    parsed = parseJsonSafely(response.text, parsed, 'citation_integrity');
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    recordJsonParseFallback('citation_integrity_llm_error', errMsg);
    parsed.integritySummary = `Automated deterministic citation check completed (AI verification unavailable: ${errMsg.slice(0, 140)}).`;
  }

  const normalizeStatus = (st: string): ClaimVerificationItem['verificationStatus'] => {
    if (st === 'verified' || st === 'requires_verification' || st === 'contradicted' || st === 'retracted') {
      return st;
    }
    return 'insufficient';
  };

  return {
    checkedAt,
    totalSources: studies.length,
    verifiedCount,
    requiringVerificationCount,
    failedCount,
    duplicateCount,
    retractedCount,
    publicationYearHistogram,
    databaseBreakdown,
    claims: parsed.claims.map((c) => ({
      claim: c.claim,
      confidence: normalizeConfidence(c.confidence),
      verificationStatus: normalizeStatus(c.verificationStatus),
      supportingIds: c.supportingIds,
      explanation: c.explanation,
      outdatedFlag: Boolean(c.outdatedFlag),
    })),
    integritySummary: parsed.integritySummary,
  };
}

export async function runAiResearchCritic(
  query: string,
  medication: string,
  executiveSummary: string,
  comparison: EvidenceComparisonResult,
  drugStructure: DrugStructureData | null,
  regulatory: RegulatoryAndSafetyData,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<CriticAuditReport> {
  const auditedAt = new Date().toISOString();
  const ai = getAiClient(18000);

  const payload = {
    query,
    medication,
    executiveSummary: executiveSummary.slice(0, 1200),
    studyCount: comparison.studies.length,
    retractedStudies: comparison.studies.filter((s) => s.isRetracted).map((s) => s.pmid),
    contradictionCount: comparison.contradictions.length,
    hasPubChemStructure: Boolean(drugStructure?.cid),
    fdaApprovalsCount: regulatory.fdaApprovals.length,
    fdaRecallsCount: regulatory.fdaRecalls.length,
    trialsCount: regulatory.clinicalTrials.length,
    establishedFacts: comparison.establishedFacts,
    uncertainties: comparison.uncertaintiesAndPreliminary,
    conclusion: comparison.intelligentConclusion,
  };

  const prompt = `Act as an independent Scientific Quality Assurance Critic auditing this synthesized pharmaceutical dossier before user publication.

Dossier Snapshot:
${JSON.stringify(payload, null, 2)}

Evaluate these dimensions:
1. Factual Grounding & Citation Relevance
2. Unsupported Claims Detection
3. Contradiction & Bias Disclosure
4. Evidence Currency & Limitations
5. Logical Consistency & Completeness

Assign qualityScore (1-100), overallVerdict ("approved" | "revised" | "flagged_with_disclosures"), and explicit unresolvedDisclosures for any missing data, retracted sources, or low-evidence areas.`;

  const fallbackCritic: {
    overallVerdict: string;
    qualityScore: number;
    checkedDimensions: Array<{ dimension: string; status: string; finding: string }>;
    unresolvedDisclosures: string[];
  } = {
    overallVerdict: comparison.studies.length > 0 ? 'approved' : 'flagged_with_disclosures',
    qualityScore: Math.min(92, 62 + Math.min(20, comparison.studies.length * 3) + (drugStructure?.cid ? 6 : 0)),
    checkedDimensions: [
      {
        dimension: 'Factual Grounding & Citation Relevance',
        status: comparison.studies.length > 0 ? 'pass' : 'warning',
        finding: `${comparison.studies.length} unique PubMed/Europe PMC studies linked to this dossier.`,
      },
      {
        dimension: 'Contradiction & Bias Disclosure',
        status: comparison.contradictions.length > 0 ? 'warning' : 'pass',
        finding: `${comparison.contradictions.length} study contradiction(s) explicitly documented.`,
      },
      {
        dimension: 'Regulatory & Clinical Trial Coverage',
        status: regulatory.fdaApprovals.length > 0 || regulatory.clinicalTrials.length > 0 ? 'pass' : 'warning',
        finding: `${regulatory.fdaApprovals.length} FDA entries and ${regulatory.clinicalTrials.length} ClinicalTrials.gov records retrieved.`,
      },
    ],
    unresolvedDisclosures:
      comparison.studies.length === 0
        ? ['No PubMed/Europe PMC studies returned for query.']
        : payload.retractedStudies.length > 0
          ? [`Retracted record(s) flagged: ${payload.retractedStudies.join(', ')}`]
          : [],
  };

  let parsed = fallbackCritic;
  try {
    const response = await runWithModelFallback(modelMode, (activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: prompt,
        config: buildModelConfig(
          activeModel,
          'You are a strict peer-review scientific quality assurance critic. Identify gaps honestly without hallucinating certainty.',
          {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallVerdict: { type: Type.STRING },
                qualityScore: { type: Type.INTEGER },
                checkedDimensions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      dimension: { type: Type.STRING },
                      status: { type: Type.STRING },
                      finding: { type: Type.STRING },
                    },
                    required: ['dimension', 'status', 'finding'],
                  },
                },
                unresolvedDisclosures: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'overallVerdict',
                'qualityScore',
                'checkedDimensions',
                'unresolvedDisclosures',
              ],
            },
          }
        ),
      })
    );
    parsed = parseJsonSafely(response.text, fallbackCritic, 'research_critic');
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    recordJsonParseFallback('research_critic_llm_error', errMsg);
    parsed.overallVerdict = 'flagged_with_disclosures';
    parsed.unresolvedDisclosures = [
      ...parsed.unresolvedDisclosures,
      `AI Critic live audit degraded to deterministic metrics (${errMsg.slice(0, 120)}).`,
    ];
  }

  const verdict =
    parsed.overallVerdict === 'revised' || parsed.overallVerdict === 'flagged_with_disclosures'
      ? parsed.overallVerdict
      : 'approved';

  return {
    overallVerdict: verdict,
    qualityScore: Math.max(1, Math.min(100, Number(parsed.qualityScore || 80))),
    checkedDimensions: parsed.checkedDimensions.map((d) => ({
      dimension: d.dimension,
      status: d.status === 'issue' || d.status === 'warning' ? d.status : 'pass',
      finding: d.finding,
    })),
    unresolvedDisclosures: parsed.unresolvedDisclosures ?? [],
    auditedAt,
  };
}

export async function buildDrugKnowledgeGraph(
  medication: string,
  disease: string,
  regulatory: RegulatoryAndSafetyData,
  drugStructure: DrugStructureData | null,
  studies: PubMedStudy[],
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<KnowledgeGraphData> {
  const generatedAt = new Date().toISOString();
  const ai = getAiClient(18000);

  const context = {
    medication,
    disease,
    mechanism: regulatory.fdaLabelHighlights?.mechanismOfAction?.slice(0, 700) || null,
    pharmacokinetics: regulatory.fdaLabelHighlights?.pharmacokinetics?.slice(0, 700) || null,
    adverseReactions: regulatory.fdaLabelHighlights?.adverseReactions?.slice(0, 600) || null,
    metabolismAnalysis: drugStructure?.chemistryAnalysis.metabolismAndTransformations?.slice(0, 500) || null,
    trials: regulatory.clinicalTrials.slice(0, 4).map((t) => ({ nctId: t.nctId, title: t.title })),
    studyTitles: studies.slice(0, 6).map((s) => ({ pmid: s.pmid, title: s.title })),
  };

  const prompt = `Construct a grounded Pharmaceutical Knowledge Graph (8 to 14 nodes, 8 to 18 edges) linking Drugs, Diseases, Molecular Targets, Metabolic Enzymes (e.g. CYP450s), Receptors, Pathways, Adverse Reactions (ADRs), and Clinical Trials using ONLY factual data supported by this dossier:

${JSON.stringify(context, null, 2)}

Category values MUST be strictly one of: "drug", "disease", "target", "enzyme", "receptor", "pathway", "adr", "trial".
Every edge MUST cite its evidenceBasis (e.g., "FDA Label", "PubMed PMID:...", "ClinicalTrials NCT...", or "PubChem CID").`;

  const fallbackGraph: {
    nodes: Array<{ id: string; label: string; category: string; detail: string }>;
    edges: Array<{ source: string; target: string; relation: string; evidenceBasis: string }>;
  } = {
    nodes: [
      { id: 'drug_1', label: medication || 'Primary Drug', category: 'drug', detail: 'Primary compound' },
      { id: 'disease_1', label: disease || 'Indication', category: 'disease', detail: 'Primary condition' },
      ...regulatory.clinicalTrials.slice(0, 3).map((t, i) => ({
        id: `trial_${i + 1}`,
        label: t.nctId,
        category: 'trial',
        detail: t.title,
      })),
    ],
    edges: [
      {
        source: 'drug_1',
        target: 'disease_1',
        relation: 'indicated_or_studied_for',
        evidenceBasis: studies[0] ? `PubMed PMID:${studies[0].pmid}` : 'Research query',
      },
      ...regulatory.clinicalTrials.slice(0, 3).map((t, i) => ({
        source: 'drug_1',
        target: `trial_${i + 1}`,
        relation: 'evaluated_in_trial',
        evidenceBasis: `ClinicalTrials ${t.nctId}`,
      })),
    ],
  };

  let parsed = fallbackGraph;
  try {
    const response = await runWithModelFallback(modelMode, (activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: prompt,
        config: buildModelConfig(
          activeModel,
          'You are a biomedical knowledge graph engineer. Extract only verified pharmacological relationships.',
          {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                nodes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      label: { type: Type.STRING },
                      category: { type: Type.STRING },
                      detail: { type: Type.STRING },
                    },
                    required: ['id', 'label', 'category', 'detail'],
                  },
                },
                edges: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      source: { type: Type.STRING },
                      target: { type: Type.STRING },
                      relation: { type: Type.STRING },
                      evidenceBasis: { type: Type.STRING },
                    },
                    required: ['source', 'target', 'relation', 'evidenceBasis'],
                  },
                },
              },
              required: ['nodes', 'edges'],
            },
          }
        ),
      })
    );
    parsed = parseJsonSafely(response.text, fallbackGraph, 'knowledge_graph');
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    recordJsonParseFallback('knowledge_graph_llm_error', errMsg);
  }

  const validCats = new Set(['drug', 'disease', 'target', 'enzyme', 'receptor', 'pathway', 'adr', 'trial']);
  const nodes = parsed.nodes.map((n) => ({
    id: n.id,
    label: n.label,
    category: (validCats.has(n.category) ? n.category : 'target') as KnowledgeGraphData['nodes'][number]['category'],
    detail: n.detail,
  }));
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = parsed.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));

  return {
    nodes,
    edges,
    generatedAt,
  };
}

export async function generateDrugMonograph(
  drugName: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<DrugMonograph> {
  const [pubchem, fda, dailymed, lit] = await Promise.all([
    fetchPubChemCompound(drugName),
    fetchOpenFdaData(drugName),
    fetchDailyMedInfo(drugName),
    searchMultiDatabaseLiterature(`${drugName} pharmacokinetics mechanism clinical monograph`, 6),
  ]);

  const sourcesStatus: SourceStatus[] = [
    pubchem.status,
    fda.status,
    dailymed.status,
    ...lit.statuses,
  ];

  const citations: Array<{ label: string; url: string }> = [];
  if (pubchem.pubchemUrl) citations.push({ label: `PubChem CID ${pubchem.cid}`, url: pubchem.pubchemUrl });
  for (const spl of dailymed.spls.slice(0, 2)) {
    citations.push({ label: `DailyMed SPL: ${spl.title}`, url: spl.url });
  }
  for (const st of lit.studies.slice(0, 5)) {
    citations.push({ label: `${st.authorsDisplay} (${st.publicationYear ?? 'N/A'}) — PMID/ID ${st.pmid}`, url: st.url });
  }

  const ai = getAiClient();
  const context = {
    requestedDrug: drugName,
    pubchemFormula: pubchem.molecularFormula,
    pubchemMw: pubchem.molecularWeight,
    fdaLabel: fda.labelHighlights,
    fdaApprovals: fda.approvals,
    dailymedSpls: dailymed.spls,
    studies: lit.studies.slice(0, 5).map((s) => ({
      pmid: s.pmid,
      title: s.title,
      abstract: s.abstract.slice(0, 500),
    })),
  };

  const prompt = `Synthesize a structured, evidence-grounded Clinical Drug Monograph for "${drugName}" using ONLY the regulatory & scientific data below.

Retrieved Scientific Data:
${JSON.stringify(context, null, 2)}

If any field is missing from retrieved regulatory/scientific records, state "Not verified in retrieved regulatory label/abstracts" rather than guessing dosing.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a board-certified clinical pharmacologist authoring an official drug monograph. Never fabricate dosing or contraindications.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              genericName: { type: Type.STRING },
              brandNames: { type: Type.ARRAY, items: { type: Type.STRING } },
              pharmacologicalClass: { type: Type.STRING },
              indications: { type: Type.STRING },
              mechanismOfAction: { type: Type.STRING },
              absorptionAndBioavailability: { type: Type.STRING },
              distributionAndProteinBinding: { type: Type.STRING },
              metabolism: { type: Type.STRING },
              eliminationAndHalfLife: { type: Type.STRING },
              pharmacodynamics: { type: Type.STRING },
              dosageAndAdministration: { type: Type.STRING },
              adverseReactions: { type: Type.ARRAY, items: { type: Type.STRING } },
              contraindications: { type: Type.ARRAY, items: { type: Type.STRING } },
              drugInteractions: { type: Type.ARRAY, items: { type: Type.STRING } },
              therapeuticAlternatives: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'genericName',
              'brandNames',
              'pharmacologicalClass',
              'indications',
              'mechanismOfAction',
              'absorptionAndBioavailability',
              'distributionAndProteinBinding',
              'metabolism',
              'eliminationAndHalfLife',
              'pharmacodynamics',
              'dosageAndAdministration',
              'adverseReactions',
              'contraindications',
              'drugInteractions',
              'therapeuticAlternatives',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    genericName: string;
    brandNames: string[];
    pharmacologicalClass: string;
    indications: string;
    mechanismOfAction: string;
    absorptionAndBioavailability: string;
    distributionAndProteinBinding: string;
    metabolism: string;
    eliminationAndHalfLife: string;
    pharmacodynamics: string;
    dosageAndAdministration: string;
    adverseReactions: string[];
    contraindications: string[];
    drugInteractions: string[];
    therapeuticAlternatives: string[];
  }>(response.text, {
    genericName: fda.labelHighlights?.genericName || drugName,
    brandNames: fda.labelHighlights?.brandName ? [fda.labelHighlights.brandName] : [],
    pharmacologicalClass: 'Pharmaceutical Agent',
    indications: 'Verify against DailyMed / OpenFDA prescribing information.',
    mechanismOfAction: fda.labelHighlights?.mechanismOfAction || 'See retrieved references.',
    absorptionAndBioavailability: 'See OpenFDA Pharmacokinetics.',
    distributionAndProteinBinding: 'See OpenFDA Pharmacokinetics.',
    metabolism: fda.labelHighlights?.pharmacokinetics || 'See regulatory PK.',
    eliminationAndHalfLife: 'See regulatory PK.',
    pharmacodynamics: 'See clinical pharmacology.',
    dosageAndAdministration: fda.labelHighlights?.dosageAndAdministration || 'Consult official prescribing label.',
    adverseReactions: [],
    contraindications: [],
    drugInteractions: [],
    therapeuticAlternatives: [],
  });

  return {
    medication: drugName,
    genericName: parsed.genericName,
    brandNames: parsed.brandNames,
    pharmacologicalClass: parsed.pharmacologicalClass,
    indications: parsed.indications,
    mechanismOfAction: parsed.mechanismOfAction,
    pharmacokinetics: {
      absorptionAndBioavailability: parsed.absorptionAndBioavailability,
      distributionAndProteinBinding: parsed.distributionAndProteinBinding,
      metabolism: parsed.metabolism,
      eliminationAndHalfLife: parsed.eliminationAndHalfLife,
    },
    pharmacodynamics: parsed.pharmacodynamics,
    dosageAndAdministration: parsed.dosageAndAdministration,
    adverseReactions: parsed.adverseReactions,
    contraindications: parsed.contraindications,
    drugInteractions: parsed.drugInteractions,
    therapeuticAlternatives: parsed.therapeuticAlternatives,
    clinicalSafetyDisclaimer:
      'Educational & Research Reference Notice: This monograph synthesizes FDA labels, PubChem descriptors, DailyMed SPLs, and indexed literature. Always consult current full prescribing information and qualified clinical judgment before patient dosing decisions.',
    sourcesStatus,
    citations,
  };
}

export async function compareMultipleDrugs(
  drugNames: string[],
  conditionContext: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<DrugComparisonResult> {
  const cleanDrugs = drugNames.map((d) => d.trim()).filter(Boolean).slice(0, 4);
  const perDrugData = await Promise.all(
    cleanDrugs.map(async (name) => {
      const [pubchem, fda, pubmed] = await Promise.all([
        fetchPubChemCompound(name),
        fetchOpenFdaData(name),
        searchPubMed(`${name}${conditionContext ? ` AND ${conditionContext}` : ''}`, 4),
      ]);
      return { name, pubchem, fda, pubmed };
    })
  );

  const sourcesStatus: SourceStatus[] = [];
  const citations: Array<{ label: string; url: string }> = [];

  for (const d of perDrugData) {
    sourcesStatus.push(d.pubchem.status, d.fda.status, d.pubmed.status);
    if (d.pubchem.pubchemUrl) {
      citations.push({ label: `${d.name} · PubChem CID ${d.pubchem.cid}`, url: d.pubchem.pubchemUrl });
    }
    for (const st of d.pubmed.studies.slice(0, 2)) {
      citations.push({ label: `${d.name} · PMID:${st.pmid} (${st.publicationYear ?? 'N/A'})`, url: st.url });
    }
  }

  const ai = getAiClient();
  const promptPayload = perDrugData.map((d) => ({
    drug: d.name,
    cid: d.pubchem.cid,
    mw: d.pubchem.molecularWeight,
    xLogP: d.pubchem.xLogP,
    fdaLabel: d.fda.labelHighlights,
    fdaApprovalsCount: d.fda.approvals.length,
    recallsCount: d.fda.recalls.length,
    studies: d.pubmed.studies.map((s) => ({
      pmid: s.pmid,
      year: s.publicationYear,
      title: s.title,
      abstract: s.abstract.slice(0, 500),
    })),
  }));

  const prompt = `Perform an objective, head-to-head comparative pharmacology analysis of [${cleanDrugs.join(
    ', '
  )}]${conditionContext ? ` for ${conditionContext}` : ''} grounded strictly in these retrieved OpenFDA, PubChem, and PubMed datasets:

${JSON.stringify(promptPayload, null, 2)}

For EACH drug, fill all comparative parameters cleanly, explicitly noting any data unavailable in the retrieved sources.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a clinical pharmacotherapy specialist performing an objective multi-drug comparison. Never invent statistics.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              drugs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    pharmacologicalClass: { type: Type.STRING },
                    mechanismOfAction: { type: Type.STRING },
                    indications: { type: Type.STRING },
                    bioavailability: { type: Type.STRING },
                    halfLife: { type: Type.STRING },
                    metabolism: { type: Type.STRING },
                    elimination: { type: Type.STRING },
                    clinicalEfficacySummary: { type: Type.STRING },
                    commonAdverseEffects: { type: Type.STRING },
                    contraindications: { type: Type.STRING },
                    keyInteractions: { type: Type.STRING },
                    regulatoryStatus: { type: Type.STRING },
                    limitations: { type: Type.STRING },
                  },
                  required: [
                    'name',
                    'pharmacologicalClass',
                    'mechanismOfAction',
                    'indications',
                    'bioavailability',
                    'halfLife',
                    'metabolism',
                    'elimination',
                    'clinicalEfficacySummary',
                    'commonAdverseEffects',
                    'contraindications',
                    'keyInteractions',
                    'regulatoryStatus',
                    'limitations',
                  ],
                },
              },
              comparativeSynthesis: { type: Type.STRING },
              evidenceLimitations: { type: Type.STRING },
            },
            required: ['drugs', 'comparativeSynthesis', 'evidenceLimitations'],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    drugs: DrugComparisonDrug[];
    comparativeSynthesis: string;
    evidenceLimitations: string;
  }>(response.text, {
    drugs: [],
    comparativeSynthesis: 'Multi-drug comparison compiled from retrieved regulatory and literature sources.',
    evidenceLimitations: 'Direct head-to-head RCTs may be limited across selected comparators.',
  });

  const pubchemMap = new Map(perDrugData.map((d) => [d.name.toLowerCase(), d.pubchem]));

  const enrichedDrugs = parsed.drugs.map((dr) => {
    const pc = pubchemMap.get(dr.name.toLowerCase()) ?? perDrugData[0]?.pubchem;
    return {
      ...dr,
      pubchemCid: pc?.cid ?? null,
      molecularWeight: pc?.molecularWeight ?? null,
      xLogP: pc?.xLogP ?? null,
    };
  });

  return {
    conditionContext: conditionContext || 'General Comparative Pharmacology',
    drugs: enrichedDrugs,
    comparativeSynthesis: parsed.comparativeSynthesis,
    evidenceLimitations: parsed.evidenceLimitations,
    clinicalDisclaimer:
      'Comparative pharmacology table is intended for research and educational analysis; individual therapeutic selection requires clinical assessment of comorbidities, renal/hepatic function, and official guidelines.',
    citations,
    sourcesStatus,
  };
}

export async function analyzeToxicologyProfile(
  substance: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<ToxicologyProfile> {
  const [pubchem, fda, pubmed] = await Promise.all([
    fetchPubChemCompound(substance),
    fetchOpenFdaData(substance),
    searchPubMed(`${substance} AND (toxicity OR overdose OR poisoning OR antidote)`, 6),
  ]);

  const sourcesStatus: SourceStatus[] = [pubchem.status, fda.status, pubmed.status];
  const citations: Array<{ label: string; url: string }> = [];
  if (pubchem.pubchemUrl) citations.push({ label: `PubChem CID ${pubchem.cid}`, url: pubchem.pubchemUrl });
  for (const st of pubmed.studies.slice(0, 5)) {
    citations.push({ label: `PMID:${st.pmid} — ${st.title}`, url: st.url });
  }

  const ai = getAiClient();
  const payload = {
    substance,
    boxedWarning: fda.labelHighlights?.boxedWarning ?? null,
    overdosage: fda.labelHighlights?.overdosage ?? null,
    warnings: fda.labelHighlights?.warningsAndPrecautions ?? null,
    studies: pubmed.studies.map((s) => ({
      pmid: s.pmid,
      title: s.title,
      abstract: s.abstract.slice(0, 600),
    })),
  };

  const prompt = `Synthesize a Toxicology & Overdose Intelligence profile for "${substance}" using ONLY the FDA safety label sections and toxicology studies below:

${JSON.stringify(payload, null, 2)}

Extract:
- mechanismOfToxicity
- toxicityClassification
- exposureRoutes
- clinicalManifestations (system, findings, severity: "Mild-Moderate" | "Severe" | "Life-Threatening")
- overdoseThresholdsAndMonitoring
- evidenceBasedManagement
- antidotes (name, indicationAndMechanism, evidenceNote) — never fabricate an antidote if none exists (state "No specific pharmacological antidote; supportive care only").`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a medical toxicologist and clinical pharmacologist. Provide factual, safety-first toxicology summaries strictly grounded in regulatory and PubMed literature.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              mechanismOfToxicity: { type: Type.STRING },
              toxicityClassification: { type: Type.STRING },
              exposureRoutes: { type: Type.ARRAY, items: { type: Type.STRING } },
              clinicalManifestations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    system: { type: Type.STRING },
                    findings: { type: Type.STRING },
                    severity: { type: Type.STRING },
                  },
                  required: ['system', 'findings', 'severity'],
                },
              },
              overdoseThresholdsAndMonitoring: { type: Type.STRING },
              evidenceBasedManagement: { type: Type.ARRAY, items: { type: Type.STRING } },
              antidotes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    indicationAndMechanism: { type: Type.STRING },
                    evidenceNote: { type: Type.STRING },
                  },
                  required: ['name', 'indicationAndMechanism', 'evidenceNote'],
                },
              },
            },
            required: [
              'mechanismOfToxicity',
              'toxicityClassification',
              'exposureRoutes',
              'clinicalManifestations',
              'overdoseThresholdsAndMonitoring',
              'evidenceBasedManagement',
              'antidotes',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    mechanismOfToxicity: string;
    toxicityClassification: string;
    exposureRoutes: string[];
    clinicalManifestations: Array<{ system: string; findings: string; severity: string }>;
    overdoseThresholdsAndMonitoring: string;
    evidenceBasedManagement: string[];
    antidotes: Array<{ name: string; indicationAndMechanism: string; evidenceNote: string }>;
  }>(response.text, {
    mechanismOfToxicity: 'Refer to FDA safety warnings and toxicology literature.',
    toxicityClassification: 'Clinical / Pharmaceutical Agent',
    exposureRoutes: ['Oral / Systemic'],
    clinicalManifestations: [],
    overdoseThresholdsAndMonitoring: fda.labelHighlights?.overdosage || 'Monitor vital signs and end-organ status.',
    evidenceBasedManagement: ['Airway, breathing, circulation stabilization and supportive care.'],
    antidotes: [],
  });

  return {
    substance,
    mechanismOfToxicity: parsed.mechanismOfToxicity,
    toxicityClassification: parsed.toxicityClassification,
    exposureRoutes: parsed.exposureRoutes,
    clinicalManifestations: parsed.clinicalManifestations.map((c) => ({
      system: c.system,
      findings: c.findings,
      severity:
        c.severity === 'Life-Threatening' || c.severity === 'Severe' ? c.severity : 'Mild-Moderate',
    })),
    overdoseThresholdsAndMonitoring: parsed.overdoseThresholdsAndMonitoring,
    evidenceBasedManagement: parsed.evidenceBasedManagement,
    antidotes: parsed.antidotes,
    urgentClinicalNotice:
      'URGENT CLINICAL NOTICE: In any suspected acute overdose or poisoning emergency, immediately contact local Emergency Medical Services or a certified Poison Control Center (e.g., 1-800-222-1222 in the US). Do not rely on reference software for emergency triage.',
    citations,
    sourcesStatus,
  };
}

export async function generateAcademicStudyPack(
  input: {
    topicOrText: string;
    isUploadedDocument: boolean;
    fileName?: string | null;
    questionCount?: number;
    difficulty?: string;
  },
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<AcademicStudyPack> {
  const cleanText = input.topicOrText.trim().slice(0, 18000);
  const questionCount = Math.max(3, Math.min(8, Number(input.questionCount || 5)));

  // Retrieve supplementary PubMed abstracts so external verification stays explicitly separated
  const topicExtract = cleanText.split(/\n/)[0].slice(0, 90);
  const pubmed = await searchPubMed(topicExtract, 4);

  const ai = getAiClient();
  const prompt = `Create an Academic Pharmacology & Medicinal Chemistry Study Pack.
Mode: ${input.isUploadedDocument ? 'UPLOADED LECTURE / DOCUMENT ANALYSIS' : 'PHARMACOLOGY TOPIC STUDY GUIDE'}
Difficulty Level: ${input.difficulty || 'PharmD / Graduate'}
Requested MCQ Count: ${questionCount}

Source Material Provided by User:
"""
${cleanText}
"""

External Peer-Reviewed PubMed Abstracts (for external cross-verification ONLY):
${JSON.stringify(
  pubmed.studies.map((s) => ({ pmid: s.pmid, title: s.title, url: s.url, abstract: s.abstract.slice(0, 400) })),
  null,
  2
)}

CRITICAL PEDAGOGICAL RULES:
1. If isUploadedDocument=true, STRICTLY preserve the terminology, definitions, and framework from the uploaded document in explanationSections and label questions "Uploaded Material". Keep any external PubMed checks clearly separated inside externalVerificationNotes!
2. Generate ${questionCount} multiple-choice questions (4 plausible options each, exact correctIndex 0-3, concise rationale), 4 True/False questions, 6 interactive flashcards, key concepts, and a high-yield revision summary.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are an academic professor of pharmacology and medicinal chemistry creating rigorous university study guides and board-style assessments.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              preserveUploadedTermsNote: { type: Type.STRING },
              explanationSections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    heading: { type: Type.STRING },
                    content: { type: Type.STRING },
                    terminologyNotes: { type: Type.STRING },
                  },
                  required: ['heading', 'content', 'terminologyNotes'],
                },
              },
              keyConcepts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    term: { type: Type.STRING },
                    definition: { type: Type.STRING },
                  },
                  required: ['term', 'definition'],
                },
              },
              mcqs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                    sourceBasis: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation', 'sourceBasis'],
                },
              },
              trueFalseQuestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    statement: { type: Type.STRING },
                    answer: { type: Type.BOOLEAN },
                    explanation: { type: Type.STRING },
                  },
                  required: ['statement', 'answer', 'explanation'],
                },
              },
              flashcards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    front: { type: Type.STRING },
                    back: { type: Type.STRING },
                    category: { type: Type.STRING },
                  },
                  required: ['front', 'back', 'category'],
                },
              },
              revisionSummary: { type: Type.STRING },
              externalVerificationNotes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    claim: { type: Type.STRING },
                    status: { type: Type.STRING },
                    url: { type: Type.STRING },
                  },
                  required: ['claim', 'status'],
                },
              },
            },
            required: [
              'title',
              'preserveUploadedTermsNote',
              'explanationSections',
              'keyConcepts',
              'mcqs',
              'trueFalseQuestions',
              'flashcards',
              'revisionSummary',
              'externalVerificationNotes',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    title: string;
    preserveUploadedTermsNote: string;
    explanationSections: AcademicStudyPack['explanationSections'];
    keyConcepts: AcademicStudyPack['keyConcepts'];
    mcqs: Array<{
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
      sourceBasis: string;
    }>;
    trueFalseQuestions: Array<{ statement: string; answer: boolean; explanation: string }>;
    flashcards: Array<{ front: string; back: string; category: string }>;
    revisionSummary: string;
    externalVerificationNotes: AcademicStudyPack['externalVerificationNotes'];
  }>(response.text, {
    title: input.fileName || topicExtract || 'Pharmacology Study Guide',
    preserveUploadedTermsNote: input.isUploadedDocument
      ? 'Uploaded terminology preserved distinctly from external PubMed abstracts.'
      : 'Generated from pharmacology topic and PubMed abstracts.',
    explanationSections: [],
    keyConcepts: [],
    mcqs: [],
    trueFalseQuestions: [],
    flashcards: [],
    revisionSummary: cleanText.slice(0, 600),
    externalVerificationNotes: [],
  });

  return {
    id: `acad_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: parsed.title,
    sourceType: input.isUploadedDocument ? 'upload' : 'topic',
    fileName: input.fileName ?? null,
    preserveUploadedTermsNote: parsed.preserveUploadedTermsNote,
    explanationSections: parsed.explanationSections,
    keyConcepts: parsed.keyConcepts,
    mcqs: parsed.mcqs.map((q, idx) => ({
      id: `mcq_${idx}_${Date.now()}`,
      question: q.question,
      options: q.options.slice(0, 4),
      correctIndex: Math.max(0, Math.min(3, Number(q.correctIndex || 0))),
      explanation: q.explanation,
      sourceBasis:
        q.sourceBasis === 'Uploaded Material' || q.sourceBasis === 'External Verified Evidence'
          ? q.sourceBasis
          : 'Combined',
    })),
    trueFalseQuestions: parsed.trueFalseQuestions.map((t, idx) => ({
      id: `tf_${idx}_${Date.now()}`,
      ...t,
    })),
    flashcards: parsed.flashcards.map((f, idx) => ({
      id: `fc_${idx}_${Date.now()}`,
      ...f,
    })),
    revisionSummary: parsed.revisionSummary,
    externalVerificationNotes: parsed.externalVerificationNotes,
    createdAt: new Date().toISOString(),
  };
}
