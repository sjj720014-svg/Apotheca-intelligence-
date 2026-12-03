import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { recordAiCall, recordJsonParseFallback } from './diagnostics.ts';
import type {
  ChatMessage,
  DrugStructureData,
  EvidenceComparisonResult,
  EvidenceStudyComparison,
  GeminiModelMode,
  GeneratedReport,
  PubMedStudy,
  RegulatoryAndSafetyData,
  ReportConfig,
  ResearchProject,
  SourceStatus,
} from '../src/types/apotheca.ts';
import type { PubChemCompoundResult } from './scientificApis.ts';

export function getAiClient(timeoutMs = 42000): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please configure your Gemini API key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableErrorMessage(err: unknown): string {
  let raw = err instanceof Error ? err.message : String(err);
  for (let i = 0; i < 3; i++) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed) as {
          error?: { message?: string; code?: number; status?: string } | string;
          message?: string;
        };
        if (typeof parsed.error === 'string') {
          raw = parsed.error;
          continue;
        }
        if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
          raw = parsed.error.message;
          continue;
        }
        if (parsed.message) {
          raw = parsed.message;
          continue;
        }
      } catch {
        break;
      }
    }
    break;
  }
  return raw;
}

export function formatGeminiError(err: unknown, modelName?: string): string {
  const readable = extractReadableErrorMessage(err);
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(readable)) {
    const alt =
      modelName === 'gemini-3.1-flash-lite'
        ? 'Standard (gemini-4-hydrogen)'
        : 'Fast Extraction (gemini-3.1-flash-lite)';
    return `API quota or rate limit reached${
      modelName ? ` for ${modelName}` : ''
    }. Please retry shortly, switch to ${alt}, or attach a billing-enabled key in Settings > Secrets. (${readable})`;
  }
  if (/PERMISSION_DENIED|403|API_KEY_INVALID/i.test(readable)) {
    return `API authentication/permission error${
      modelName ? ` (${modelName})` : ''
    }. Verify GEMINI_API_KEY in Settings > Secrets. (${readable})`;
  }
  if (/503|504|500|INTERNAL|Internal error|UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|high demand|overloaded|timed out|AbortError/i.test(readable)) {
    const alt =
      modelName === 'gemini-3.1-flash-lite'
        ? 'Standard (gemini-4-hydrogen)'
        : 'Fast Extraction (gemini-3.1-flash-lite)';
    return `The AI model${
      modelName ? ` (${modelName})` : ''
    } timed out or is temporarily experiencing high demand. Please retry in a few seconds or switch to ${alt}.`;
  }
  return readable;
}

function isRetryableOrFallbackError(err: unknown): boolean {
  const msg = extractReadableErrorMessage(err);
  return /503|504|500|429|INTERNAL|Internal error|RESOURCE_EXHAUSTED|quota|UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|high demand|overloaded|ECONNRESET|ETIMEDOUT|fetch failed|timed out|AbortError/i.test(
    msg
  );
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRetryableOrFallbackError(err) || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = attempt === 1 ? 800 : 1800;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function runWithModelFallbackDetailed<T>(
  modelMode: GeminiModelMode,
  exec: (activeModel: GeminiModelMode) => Promise<T>
): Promise<{ result: T; modelUsed: GeminiModelMode; usedFallback: boolean }> {
  const started = Date.now();
  try {
    const result = await withGeminiRetry(() => exec(modelMode), 2);
    recordAiCall({
      model: modelMode,
      requestedModel: modelMode,
      durationMs: Date.now() - started,
      success: true,
      usedFallback: false,
    });
    return { result, modelUsed: modelMode, usedFallback: false };
  } catch (err) {
    const primaryErrMsg = extractReadableErrorMessage(err);
    recordAiCall({
      model: modelMode,
      requestedModel: modelMode,
      durationMs: Date.now() - started,
      success: false,
      usedFallback: false,
      error: primaryErrMsg,
    });
    if (isRetryableOrFallbackError(err)) {
      const fallbackModel: GeminiModelMode =
        modelMode === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
      const fbStart = Date.now();
      try {
        const result = await withGeminiRetry(() => exec(fallbackModel), 2);
        recordAiCall({
          model: fallbackModel,
          requestedModel: modelMode,
          durationMs: Date.now() - fbStart,
          success: true,
          usedFallback: true,
        });
        return { result, modelUsed: fallbackModel, usedFallback: true };
      } catch (fbErr) {
        recordAiCall({
          model: fallbackModel,
          requestedModel: modelMode,
          durationMs: Date.now() - fbStart,
          success: false,
          usedFallback: true,
          error: extractReadableErrorMessage(fbErr),
        });
        throw fbErr;
      }
    }
    throw err;
  }
}

export async function runWithModelFallback<T>(
  modelMode: GeminiModelMode,
  exec: (activeModel: GeminiModelMode) => Promise<T>
): Promise<T> {
  const { result } = await runWithModelFallbackDetailed(modelMode, exec);
  return result;
}

export function buildModelConfig(
  modelMode: GeminiModelMode,
  systemInstruction: string,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    systemInstruction,
    ...(extra ?? {}),
  };

  if (modelMode === 'gemini-4-carbon') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
    // Never set maxOutputTokens when using ThinkingLevel.HIGH on gemini-4-carbon
    delete config.maxOutputTokens;
  } else if (modelMode === 'gemini-3.1-flash-lite') {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
  }

  return config;
}

export function parseJsonSafely<T>(
  rawText: string | undefined,
  fallback: T,
  context = 'gemini_json'
): T {
  if (!rawText) {
    recordJsonParseFallback(context, 'empty_response');
    return fallback;
  }
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const match =
      trimmed.match(/```json\s*([\s\S]*?)\s*```/i) ||
      trimmed.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (match) {
      try {
        return JSON.parse(match[1]) as T;
      } catch {
        recordJsonParseFallback(context, trimmed);
        return fallback;
      }
    }
    recordJsonParseFallback(context, trimmed);
    return fallback;
  }
}

export async function identifyResearchEntities(
  query: string,
  modelMode: GeminiModelMode = 'gemini-4-hydrogen'
): Promise<{
  medication: string;
  disease: string;
  drugClass: string;
  mechanismSummary: string;
  pubmedQuery: string;
  clinicalTrialsQuery: string;
  pubchemLookupName: string;
}> {
  const ai = getAiClient();
  const prompt = `Analyze this pharmaceutical/medical research request and extract search parameters for scientific databases (PubMed, PubChem, ClinicalTrials.gov, OpenFDA).

User Request: "${query}"

Rules:
- Identify the primary generic medication/compound name (single generic name for PubChem/OpenFDA lookup, or "None" if the query is solely about a disease without a specific drug).
- Identify the primary disease/condition (or "General Pharmacotherapy" if not specified).
- Identify the pharmacological drug class.
- Provide a concise 1-sentence mechanism of action overview (factual, no speculation).
- Construct an optimal PubMed search query and a concise ClinicalTrials.gov search term.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are an expert clinical pharmacologist and medical information specialist.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              medication: { type: Type.STRING },
              disease: { type: Type.STRING },
              drugClass: { type: Type.STRING },
              mechanismSummary: { type: Type.STRING },
              pubmedQuery: { type: Type.STRING },
              clinicalTrialsQuery: { type: Type.STRING },
              pubchemLookupName: { type: Type.STRING },
            },
            required: [
              'medication',
              'disease',
              'drugClass',
              'mechanismSummary',
              'pubmedQuery',
              'clinicalTrialsQuery',
              'pubchemLookupName',
            ],
          },
        }
      ),
    })
  );

  return parseJsonSafely(response.text, {
    medication: query.split(' ')[0] || query,
    disease: 'Clinical Indication',
    drugClass: 'Pharmaceutical Agent',
    mechanismSummary: 'Mechanism under investigation based on retrieved literature.',
    pubmedQuery: query,
    clinicalTrialsQuery: query,
    pubchemLookupName: query.split(' ')[0] || '',
  });
}

export async function analyzeEvidenceComparison(
  query: string,
  pubmedStudies: PubMedStudy[],
  sourcesStatus: SourceStatus[],
  modelMode: GeminiModelMode = 'gemini-4-hydrogen'
): Promise<EvidenceComparisonResult> {
  if (pubmedStudies.length === 0) {
    return {
      studies: [],
      agreements: [],
      contradictions: [],
      biasAndQualityAudit:
        'No PubMed studies were returned for this query. Try broadening the medication or disease search terms.',
      outdatedFindingsSummary: 'No publications available to assess currency.',
      establishedFacts: [],
      uncertaintiesAndPreliminary: [
        'Insufficient retrieved peer-reviewed PubMed records to synthesize evidence.',
      ],
      intelligentConclusion:
        'No peer-reviewed PubMed records matched the exact search query. Refine the query or add specific PMIDs directly in the Evidence Comparison Engine.',
      sourcesStatus,
    };
  }

  const ai = getAiClient();
  const studyContext = pubmedStudies.slice(0, 8).map((s) => ({
    pmid: s.pmid,
    title: s.title,
    authors: s.authorsDisplay,
    journal: s.journal,
    publicationYear: s.publicationYear,
    publicationDate: s.publicationDate,
    detectedStudyType: s.studyType,
    pubTypes: s.pubTypes,
    doi: s.doi,
    abstract: s.abstract.slice(0, 1200),
  }));

  const prompt = `Perform a rigorous scientific evidence comparison on these ${pubmedStudies.length} REAL retrieved PubMed publications for the research question:
"${query}"

Retrieved PubMed Studies (JSON):
${JSON.stringify(studyContext, null, 2)}

CRITICAL SCIENTIFIC INTEGRITY RULES:
1. Analyze ONLY the studies provided above. Use the exact PMID for each entry.
2. NEVER invent sample sizes, statistics, or results. If sample size is not explicitly stated in the title/abstract, set sampleSize to "Not reported in abstract".
3. Rank evidence by scientific rigor (qualityScore 1-100):
   - Meta-Analysis / Systematic Review of RCTs / Major Guideline: 85-100 ("High (Level I)")
   - Large / Multicenter Randomized Controlled Trial: 70-89 ("Moderate-High (Level II)")
   - Small RCT / Non-randomized Clinical Trial / Large Prospective Cohort: 45-69 ("Moderate (Level III)")
   - Retrospective Observational / Case-Control / Narrative Review: 15-44 ("Low (Level IV)")
   Do NOT rank solely by publication year!
4. Identify agreements across studies, contradictions between studies (and explain WHY methodologies, populations, dosing, endpoints, or follow-up durations led to divergent conclusions), potential risk of bias, and any outdated findings.
5. Clearly separate Established Facts (supported by consistent Level I-II evidence) from Uncertainties & Preliminary Findings.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a senior biostatistician and systematic review methodologist following Cochrane, GRADE, and Oxford CEBM standards. Never fabricate data.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              studyAnalyses: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pmid: { type: Type.STRING },
                    studyType: { type: Type.STRING },
                    sampleSize: { type: Type.STRING },
                    population: { type: Type.STRING },
                    intervention: { type: Type.STRING },
                    comparator: { type: Type.STRING },
                    methodology: { type: Type.STRING },
                    mainFindings: { type: Type.STRING },
                    outcomes: { type: Type.STRING },
                    limitations: { type: Type.STRING },
                    evidenceQuality: { type: Type.STRING },
                    qualityScore: { type: Type.INTEGER },
                    biasRisk: { type: Type.STRING },
                    isOutdated: { type: Type.BOOLEAN },
                    outdatedReason: { type: Type.STRING },
                  },
                  required: [
                    'pmid',
                    'studyType',
                    'sampleSize',
                    'methodology',
                    'mainFindings',
                    'outcomes',
                    'limitations',
                    'evidenceQuality',
                    'qualityScore',
                    'biasRisk',
                    'isOutdated',
                  ],
                },
              },
              agreements: { type: Type.ARRAY, items: { type: Type.STRING } },
              contradictions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    topic: { type: Type.STRING },
                    divergentFindings: { type: Type.STRING },
                    methodologicalExplanation: { type: Type.STRING },
                  },
                  required: ['topic', 'divergentFindings', 'methodologicalExplanation'],
                },
              },
              biasAndQualityAudit: { type: Type.STRING },
              outdatedFindingsSummary: { type: Type.STRING },
              establishedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
              uncertaintiesAndPreliminary: { type: Type.ARRAY, items: { type: Type.STRING } },
              intelligentConclusion: { type: Type.STRING },
            },
            required: [
              'studyAnalyses',
              'agreements',
              'contradictions',
              'biasAndQualityAudit',
              'outdatedFindingsSummary',
              'establishedFacts',
              'uncertaintiesAndPreliminary',
              'intelligentConclusion',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    studyAnalyses: Array<{
      pmid: string;
      studyType: string;
      sampleSize: string;
      population?: string;
      intervention?: string;
      comparator?: string;
      methodology: string;
      mainFindings: string;
      outcomes: string;
      limitations: string;
      evidenceQuality: string;
      qualityScore: number;
      biasRisk: string;
      isOutdated: boolean;
      outdatedReason?: string;
    }>;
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
  }>(response.text, {
    studyAnalyses: [],
    agreements: [],
    contradictions: [],
    biasAndQualityAudit: 'Unable to parse structured bias audit.',
    outdatedFindingsSummary: 'Not assessed.',
    establishedFacts: [],
    uncertaintiesAndPreliminary: [],
    intelligentConclusion: 'Evidence synthesis completed with partial structured extraction.',
  });

  const analysisMap = new Map(parsed.studyAnalyses.map((a) => [String(a.pmid), a]));

  const normalizeQuality = (q: string): EvidenceStudyComparison['evidenceQuality'] => {
    if (/Level I\b|High \(/i.test(q)) return 'High (Level I)';
    if (/Level II\b|Moderate-High/i.test(q)) return 'Moderate-High (Level II)';
    if (/Level III\b|Moderate \(/i.test(q)) return 'Moderate (Level III)';
    return 'Low (Level IV)';
  };

  const normalizeBias = (b: string): EvidenceStudyComparison['biasRisk'] => {
    if (/low/i.test(b)) return 'Low';
    if (/moderate/i.test(b)) return 'Moderate';
    if (/high/i.test(b)) return 'High';
    return 'Unclear';
  };

  const studies: EvidenceStudyComparison[] = pubmedStudies
    .map((s) => {
      const a = analysisMap.get(s.pmid);
      return {
        pmid: s.pmid,
        title: s.title,
        authors: s.authorsDisplay,
        publicationYear: s.publicationYear,
        publicationDate: s.publicationDate,
        studyType: a?.studyType || s.studyType,
        sampleSize: a?.sampleSize || 'Not reported in abstract',
        population: a?.population || 'See abstract',
        intervention: a?.intervention || 'See abstract',
        comparator: a?.comparator || 'Not specified',
        methodology: a?.methodology || 'Extracted from PubMed abstract.',
        mainFindings: a?.mainFindings || s.abstract.slice(0, 260),
        outcomes: a?.outcomes || 'See abstract.',
        limitations: a?.limitations || 'Not explicitly detailed in abstract.',
        evidenceQuality: normalizeQuality(a?.evidenceQuality || s.studyType),
        qualityScore: Math.max(1, Math.min(100, Number(a?.qualityScore ?? 50))),
        biasRisk: normalizeBias(a?.biasRisk || 'Unclear'),
        isOutdated: Boolean(a?.isOutdated),
        outdatedReason: a?.outdatedReason,
        isRetracted: s.isRetracted,
        sourceDatabase: s.sourceDatabase || 'PubMed',
        doi: s.doi,
        url: s.url,
        doiUrl: s.doiUrl,
      };
    })
    .sort((a, b) => b.qualityScore - a.qualityScore);

  return {
    studies,
    agreements: parsed.agreements,
    contradictions: parsed.contradictions,
    biasAndQualityAudit: parsed.biasAndQualityAudit,
    outdatedFindingsSummary: parsed.outdatedFindingsSummary,
    establishedFacts: parsed.establishedFacts,
    uncertaintiesAndPreliminary: parsed.uncertaintiesAndPreliminary,
    intelligentConclusion: parsed.intelligentConclusion,
    sourcesStatus,
  };
}

export async function analyzeDrugStructureAndSAR(
  pubchem: PubChemCompoundResult,
  fdaLabel: RegulatoryAndSafetyData['fdaLabelHighlights'],
  pubmedStudies: PubMedStudy[],
  modelMode: GeminiModelMode = 'gemini-4-hydrogen'
): Promise<DrugStructureData> {
  if (!pubchem.found) {
    return {
      cid: pubchem.cid,
      compoundName: pubchem.compoundName,
      iupacName: null,
      molecularFormula: null,
      molecularWeight: null,
      canonicalSmiles: null,
      isomericSmiles: null,
      inChIKey: null,
      xLogP: null,
      tpsa: null,
      hBondDonors: null,
      hBondAcceptors: null,
      rotatableBonds: null,
      complexity: null,
      heavyAtomCount: null,
      pubchemUrl: null,
      structureImageUrl: null,
      coordinateDimension: 'none',
      atoms: [],
      bonds: [],
      unavailableReason: pubchem.unavailableReason,
      analogues: [],
      chemistryAnalysis: {
        structureOverview:
          pubchem.unavailableReason ||
          'Molecular structure data was not retrieved from PubChem for this entity.',
        functionalGroups: [],
        structureActivityRelationship:
          'Cannot perform chemical substituent SAR analysis without a verified PubChem chemical structure.',
        structurePropertyRelationship: 'Not available without verified physicochemical descriptors.',
        lipophilicityAndHydrophilicity: 'XLogP/TPSA values unavailable from PubChem.',
        solubilityAndPermeability: 'Physicochemical permeability data unavailable.',
        metabolismAndTransformations:
          fdaLabel?.pharmacokinetics || 'Refer to FDA Clinical Pharmacology if applicable.',
        prodrugMechanisms: 'Not applicable or unverified.',
        drugDeliverySystems: 'Not specified.',
        chemicalModificationsAndConsequences: 'Not available without verified structure.',
        analogueComparisonSummary: 'No PubChem structural analogues retrieved.',
        supportingEvidence: [],
      },
    };
  }

  const ai = getAiClient();
  const chemPayload = {
    compoundName: pubchem.compoundName,
    cid: pubchem.cid,
    iupacName: pubchem.iupacName,
    molecularFormula: pubchem.molecularFormula,
    molecularWeight: pubchem.molecularWeight,
    canonicalSmiles: pubchem.canonicalSmiles ? pubchem.canonicalSmiles.slice(0, 500) : null,
    xLogP: pubchem.xLogP,
    tpsa: pubchem.tpsa,
    hBondDonors: pubchem.hBondDonors,
    hBondAcceptors: pubchem.hBondAcceptors,
    rotatableBonds: pubchem.rotatableBonds,
    fdaMechanism: fdaLabel?.mechanismOfAction ?? null,
    fdaPharmacokinetics: fdaLabel?.pharmacokinetics ?? null,
    analogues: pubchem.analogues.map((a) => ({
      cid: a.cid,
      name: a.name,
      formula: a.molecularFormula,
      mw: a.molecularWeight,
      xLogP: a.xLogP,
      tpsa: a.tpsa,
      smiles: a.smiles.slice(0, 200),
    })),
    literatureTitles: pubmedStudies.slice(0, 6).map((s) => `${s.title} (PMID:${s.pmid})`),
  };

  const prompt = `Perform a rigorous pharmaceutical and medicinal chemistry analysis using ONLY these verified PubChem, OpenFDA, and PubMed records. Never invent molecular structures, functional groups not present in the SMILES/IUPAC, or unverified properties.

Verified Chemical & Pharmacology Data:
${JSON.stringify(chemPayload, null, 2)}

Provide detailed medicinal chemistry explanations covering:
1. Structure overview (what the verified structure contains).
2. Key functional groups present in the molecule, why each functional group matters, and its pharmacological/binding or PK role.
3. Structure-Activity Relationship (SAR).
4. Structure-Property Relationship (SPR).
5. Lipophilicity and hydrophilicity (explicitly referencing verified XLogP=${pubchem.xLogP} and TPSA=${pubchem.tpsa}).
6. Solubility and permeability consequences.
7. Drug metabolism and metabolic transformations.
8. Prodrug mechanisms and activation.
9. Drug delivery systems & formulation strategies.
10. Chemical modifications and their pharmacological consequences.
11. Structural analogues comparison (including a short pharmacologicalComparison note for each retrieved analogue CID).
12. Supporting scientific evidence (cite verified PubChem CID, OpenFDA label, and retrieved PMIDs).`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a medicinal chemist and pharmaceutical scientist. Ground every structural claim strictly in the provided SMILES, IUPAC, PubChem descriptors, and FDA pharmacology.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              structureOverview: { type: Type.STRING },
              functionalGroups: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    moiety: { type: Type.STRING },
                    pharmacologicalRole: { type: Type.STRING },
                    evidenceBasis: { type: Type.STRING },
                  },
                  required: ['name', 'moiety', 'pharmacologicalRole', 'evidenceBasis'],
                },
              },
              structureActivityRelationship: { type: Type.STRING },
              structurePropertyRelationship: { type: Type.STRING },
              lipophilicityAndHydrophilicity: { type: Type.STRING },
              solubilityAndPermeability: { type: Type.STRING },
              metabolismAndTransformations: { type: Type.STRING },
              prodrugMechanisms: { type: Type.STRING },
              drugDeliverySystems: { type: Type.STRING },
              chemicalModificationsAndConsequences: { type: Type.STRING },
              analogueComparisonSummary: { type: Type.STRING },
              analogueNotes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    cid: { type: Type.INTEGER },
                    pharmacologicalComparison: { type: Type.STRING },
                  },
                  required: ['cid', 'pharmacologicalComparison'],
                },
              },
              supportingEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'structureOverview',
              'functionalGroups',
              'structureActivityRelationship',
              'structurePropertyRelationship',
              'lipophilicityAndHydrophilicity',
              'solubilityAndPermeability',
              'metabolismAndTransformations',
              'prodrugMechanisms',
              'drugDeliverySystems',
              'chemicalModificationsAndConsequences',
              'analogueComparisonSummary',
              'supportingEvidence',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<
    DrugStructureData['chemistryAnalysis'] & {
      analogueNotes?: Array<{ cid: number; pharmacologicalComparison: string }>;
    }
  >(response.text, {
    structureOverview: `Verified PubChem CID ${pubchem.cid} (${pubchem.molecularFormula}, MW ${pubchem.molecularWeight} g/mol).`,
    functionalGroups: [],
    structureActivityRelationship: 'See supporting literature.',
    structurePropertyRelationship: 'See physicochemical descriptors.',
    lipophilicityAndHydrophilicity: `XLogP3: ${pubchem.xLogP ?? 'N/A'}, TPSA: ${pubchem.tpsa ?? 'N/A'} Å².`,
    solubilityAndPermeability: 'Evaluated via Lipinski/Veber parameters.',
    metabolismAndTransformations: fdaLabel?.pharmacokinetics || 'See regulatory pharmacokinetics.',
    prodrugMechanisms: 'Not identified as a prodrug or not specified.',
    drugDeliverySystems: 'Standard pharmaceutical formulation.',
    chemicalModificationsAndConsequences: 'See SAR analysis.',
    analogueComparisonSummary: 'Analogue comparison generated from PubChem 2D similarity.',
    supportingEvidence: [`PubChem CID ${pubchem.cid}`],
  });

  const noteMap = new Map(
    (parsed.analogueNotes ?? []).map((n) => [Number(n.cid), n.pharmacologicalComparison])
  );

  const enrichedAnalogues = pubchem.analogues.map((a) => ({
    ...a,
    pharmacologicalComparison: noteMap.get(a.cid),
  }));

  return {
    cid: pubchem.cid,
    compoundName: pubchem.compoundName,
    iupacName: pubchem.iupacName,
    molecularFormula: pubchem.molecularFormula,
    molecularWeight: pubchem.molecularWeight,
    canonicalSmiles: pubchem.canonicalSmiles,
    isomericSmiles: pubchem.isomericSmiles,
    inChIKey: pubchem.inChIKey,
    xLogP: pubchem.xLogP,
    tpsa: pubchem.tpsa,
    hBondDonors: pubchem.hBondDonors,
    hBondAcceptors: pubchem.hBondAcceptors,
    rotatableBonds: pubchem.rotatableBonds,
    complexity: pubchem.complexity,
    heavyAtomCount: pubchem.heavyAtomCount,
    pubchemUrl: pubchem.pubchemUrl,
    structureImageUrl: pubchem.structureImageUrl,
    coordinateDimension: pubchem.coordinateDimension,
    atoms: pubchem.atoms,
    bonds: pubchem.bonds,
    unavailableReason: pubchem.unavailableReason,
    analogues: enrichedAnalogues,
    chemistryAnalysis: {
      structureOverview: parsed.structureOverview,
      functionalGroups: parsed.functionalGroups,
      structureActivityRelationship: parsed.structureActivityRelationship,
      structurePropertyRelationship: parsed.structurePropertyRelationship,
      lipophilicityAndHydrophilicity: parsed.lipophilicityAndHydrophilicity,
      solubilityAndPermeability: parsed.solubilityAndPermeability,
      metabolismAndTransformations: parsed.metabolismAndTransformations,
      prodrugMechanisms: parsed.prodrugMechanisms,
      drugDeliverySystems: parsed.drugDeliverySystems,
      chemicalModificationsAndConsequences: parsed.chemicalModificationsAndConsequences,
      analogueComparisonSummary: parsed.analogueComparisonSummary,
      supportingEvidence: parsed.supportingEvidence,
    },
  };
}

export async function fetchGroundedGuidelinesAndUpdates(
  medication: string,
  disease: string,
  query: string
): Promise<{
  executiveSummary: string;
  updates: Array<{
    title: string;
    source: string;
    date: string;
    summary: string;
    url: string;
  }>;
  groundingSources: Array<{ title: string; url: string }>;
  status: SourceStatus;
}> {
  const checkedAt = new Date().toISOString();
  try {
    const ai = getAiClient();
    const prompt = `Search for the latest verified clinical practice guidelines, EMA/FDA regulatory approvals, safety alerts, and recent major scientific discoveries regarding:
Medication: ${medication}
Disease/Topic: ${disease}
Research Query: ${query}

Respond ONLY with valid JSON matching this exact structure (no extra commentary outside JSON):
{
  "executiveSummary": "A concise 2-paragraph synthesis of mechanism, clinical effectiveness, and current regulatory standing.",
  "updates": [
    {
      "title": "Update title",
      "source": "EMA / FDA / ESC / ADA / NEJM etc.",
      "date": "YYYY-MM-DD or YYYY",
      "summary": "1-2 sentence summary",
      "url": "https://..."
    }
  ]
}`;

    const response = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          systemInstruction:
            'You are a regulatory affairs and clinical pharmacology analyst. Output valid JSON only, citing real verified updates from Google Search results.',
        },
      })
    );

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const groundingSources: Array<{ title: string; url: string }> = [];
    for (const ch of chunks) {
      const web = (ch as { web?: { uri?: string; title?: string } }).web;
      if (web?.uri) {
        groundingSources.push({
          title: web.title || web.uri,
          url: web.uri,
        });
      }
    }

    const parsed = parseJsonSafely<{
      executiveSummary?: string;
      updates?: Array<{
        title: string;
        source: string;
        date: string;
        summary: string;
        url: string;
      }>;
    }>(response.text, {});

    let cleanSummary = parsed.executiveSummary?.trim() || '';
    if (!cleanSummary && response.text) {
      const stripped = response.text.replace(/```json[\s\S]*?```/gi, '').trim();
      if (stripped && !stripped.startsWith('{')) {
        cleanSummary = stripped.slice(0, 1400);
      }
    }

    const validUpdates = (parsed.updates ?? []).filter(
      (u) => u && u.title && u.url && /^https?:\/\//i.test(u.url)
    );

    return {
      executiveSummary:
        cleanSummary ||
        'Executive synthesis compiled from PubMed peer-reviewed literature, PubChem chemistry, ClinicalTrials.gov, and OpenFDA regulatory records.',
      updates: validUpdates,
      groundingSources,
      status: {
        source: 'Google Search Grounding (EMA/Guidelines)',
        status: 'ok',
        count: groundingSources.length,
        checkedAt,
      },
    };
  } catch (err) {
    return {
      executiveSummary:
        'Executive summary relies on PubMed, PubChem, ClinicalTrials.gov, and OpenFDA records.',
      updates: [],
      groundingSources: [],
      status: {
        source: 'Google Search Grounding (EMA/Guidelines)',
        status: 'error',
        count: 0,
        message: formatGeminiError(err, 'gemini-4-hydrogen'),
        checkedAt,
      },
    };
  }
}

export async function analyzeMonitorDiff(
  targetName: string,
  targetType: string,
  newItems: Array<{
    sourceName: string;
    title: string;
    url: string;
    publishedDate: string;
    snippet: string;
  }>,
  previousItemCount: number
): Promise<
  Array<{
    url: string;
    whatChanged: string;
    scientificSignificance: string;
    updatedSummary: string;
  }>
> {
  if (newItems.length === 0) return [];
  const ai = getAiClient();
  const prompt = `New scientific/regulatory updates were detected for monitored ${targetType} "${targetName}" (previous stored baseline had ${previousItemCount} items).

New Items Detected:
${JSON.stringify(newItems, null, 2)}

For each item (matched by exact url), explain:
1. whatChanged: What specific new study, trial update, approval, recall, or safety notice appeared compared to prior monitoring state.
2. scientificSignificance: Clinical/pharmacological significance (High/Moderate/Informational and why).
3. updatedSummary: A concise 2-sentence updated research takeaway.`;

  const response = await runWithModelFallback('gemini-4-hydrogen', (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        'You are a pharmacovigilance and literature surveillance scientist. Be factual and concise.',
        {
          responseMimeType: 'application/json',
          responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              url: { type: Type.STRING },
              whatChanged: { type: Type.STRING },
              scientificSignificance: { type: Type.STRING },
              updatedSummary: { type: Type.STRING },
            },
            required: ['url', 'whatChanged', 'scientificSignificance', 'updatedSummary'],
          },
        },
      }),
    })
  );

  return parseJsonSafely(response.text, []);
}

export async function generateAcademicReport(
  project: ResearchProject,
  config: ReportConfig,
  moleculeSnapshotDataUrl?: string | null
): Promise<GeneratedReport> {
  const ai = getAiClient();
  const modelMode = config.modelMode ?? 'gemini-4-hydrogen';

  const verifiedRefs = [
    ...project.data.evidenceComparison.studies.map((s, idx) => ({
      index: idx + 1,
      pmid: s.pmid,
      title: s.title,
      authors: s.authors,
      year: s.publicationYear ? String(s.publicationYear) : s.publicationDate,
      studyType: s.studyType,
      sampleSize: s.sampleSize,
      evidenceQuality: s.evidenceQuality,
      mainFindings: s.mainFindings,
      limitations: s.limitations,
      doi: s.doi,
      url: s.url,
      doiUrl: s.doiUrl,
    })),
    ...project.data.groundingSources.slice(0, 5).map((g, idx) => ({
      index: project.data.evidenceComparison.studies.length + idx + 1,
      pmid: null,
      title: g.title,
      authors: 'Web / Regulatory Source',
      year: new Date().getFullYear().toString(),
      studyType: 'Guideline / Regulatory',
      sampleSize: 'N/A',
      evidenceQuality: 'Regulatory / Guideline',
      mainFindings: 'Grounded external clinical or regulatory reference.',
      limitations: 'External web source.',
      doi: null,
      url: g.url,
      doiUrl: null,
    })),
  ];

  const prompt = `Generate a complete, publication-grade academic report in ${config.language} using ONLY the verified research project data below.

Report Configuration:
- Style: ${config.style}
- Length: ${config.length}
- Academic Depth: ${config.depth}
- Citation Style: ${config.citationStyle} (Strictly format every reference in the references array according to ${config.citationStyle} rules!)
- Language: ${config.language}

Project Metadata:
- Title/Query: ${project.query}
- Medication: ${project.medication}
- Disease/Condition: ${project.disease}
- Drug Class: ${project.drugClass}
- Last Verification Date: ${project.lastVerifiedAt}

Chemistry & Structure Summary:
${JSON.stringify(
    project.data.drugStructure
      ? {
          cid: project.data.drugStructure.cid,
          formula: project.data.drugStructure.molecularFormula,
          mw: project.data.drugStructure.molecularWeight,
          xLogP: project.data.drugStructure.xLogP,
          tpsa: project.data.drugStructure.tpsa,
          overview: project.data.drugStructure.chemistryAnalysis.structureOverview,
          sar: project.data.drugStructure.chemistryAnalysis.structureActivityRelationship,
          metabolism: project.data.drugStructure.chemistryAnalysis.metabolismAndTransformations,
          delivery: project.data.drugStructure.chemistryAnalysis.drugDeliverySystems,
        }
      : { note: 'No small-molecule structure retrieved.' },
    null,
    2
  )}

Evidence Comparison Summary:
- Agreements: ${JSON.stringify(project.data.evidenceComparison.agreements)}
- Contradictions: ${JSON.stringify(project.data.evidenceComparison.contradictions)}
- Bias Audit: ${project.data.evidenceComparison.biasAndQualityAudit}
- Outdated Findings: ${project.data.evidenceComparison.outdatedFindingsSummary}
- Established Facts: ${JSON.stringify(project.data.evidenceComparison.establishedFacts)}
- Uncertainties/Preliminary: ${JSON.stringify(project.data.evidenceComparison.uncertaintiesAndPreliminary)}
- Conclusion: ${project.data.evidenceComparison.intelligentConclusion}

Regulatory & Trials:
- FDA Approvals count: ${project.data.regulatoryAndSafety.fdaApprovals.length}
- FDA Recalls count: ${project.data.regulatoryAndSafety.fdaRecalls.length}
- ClinicalTrials.gov count: ${project.data.regulatoryAndSafety.clinicalTrials.length}

Verified Citations Pool (MUST ONLY cite from this exact list, preserving exact URLs and DOIs):
${JSON.stringify(verifiedRefs, null, 2)}

Produce ALL 16 academic sections with rigorous scientific prose and inline numeric/author-year citations matching ${config.citationStyle}.`;

  const response = await runWithModelFallback(modelMode, (activeModel) =>
    ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: buildModelConfig(
        activeModel,
        `You are a peer-reviewed medical & pharmaceutical journal editor writing in ${config.language}. Never invent references, DOIs, or statistics.`,
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              abstract: { type: Type.STRING },
              researchQuestion: { type: Type.STRING },
              introduction: { type: Type.STRING },
              background: { type: Type.STRING },
              researchMethodology: { type: Type.STRING },
              scientificEvidence: { type: Type.STRING },
              detailedFindings: { type: Type.STRING },
              evidenceComparison: { type: Type.STRING },
              pharmaceuticalAndClinicalImplications: { type: Type.STRING },
              limitations: { type: Type.STRING },
              researchGaps: { type: Type.STRING },
              discussion: { type: Type.STRING },
              conclusion: { type: Type.STRING },
              establishedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
              preliminaryFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
              formattedCitations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    formattedCitation: { type: Type.STRING },
                  },
                  required: ['index', 'formattedCitation'],
                },
              },
            },
            required: [
              'title',
              'subtitle',
              'keywords',
              'abstract',
              'researchQuestion',
              'introduction',
              'background',
              'researchMethodology',
              'scientificEvidence',
              'detailedFindings',
              'evidenceComparison',
              'pharmaceuticalAndClinicalImplications',
              'limitations',
              'researchGaps',
              'discussion',
              'conclusion',
              'establishedFacts',
              'preliminaryFindings',
              'formattedCitations',
            ],
          },
        }
      ),
    })
  );

  const parsed = parseJsonSafely<{
    title: string;
    subtitle: string;
    keywords: string[];
    abstract: string;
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
    formattedCitations: Array<{ index: number; formattedCitation: string }>;
  }>(response.text, {
    title: `${config.style}: ${project.medication}`,
    subtitle: project.query,
    keywords: [project.medication, project.disease, project.drugClass],
    abstract: project.data.executiveSummary,
    researchQuestion: project.query,
    introduction: project.data.executiveSummary,
    background: project.data.identifiedEntities.mechanismSummary,
    researchMethodology:
      'Systematic retrieval from PubMed E-utilities, PubChem PUG REST, ClinicalTrials.gov API v2, and OpenFDA.',
    scientificEvidence: project.data.evidenceComparison.biasAndQualityAudit,
    detailedFindings: project.data.evidenceComparison.intelligentConclusion,
    evidenceComparison: project.data.evidenceComparison.outdatedFindingsSummary,
    pharmaceuticalAndClinicalImplications:
      project.data.drugStructure?.chemistryAnalysis.structureActivityRelationship ?? '',
    limitations: 'See study-level limitations in the Evidence Comparison table.',
    researchGaps: project.data.evidenceComparison.uncertaintiesAndPreliminary.join(' '),
    discussion: project.data.evidenceComparison.intelligentConclusion,
    conclusion: project.data.evidenceComparison.intelligentConclusion,
    establishedFacts: project.data.evidenceComparison.establishedFacts,
    preliminaryFindings: project.data.evidenceComparison.uncertaintiesAndPreliminary,
    formattedCitations: [],
  });

  const citationMap = new Map(
    parsed.formattedCitations.map((c) => [c.index, c.formattedCitation])
  );
  const now = new Date().toISOString();

  return {
    id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    projectId: project.id,
    title: parsed.title,
    subtitle: parsed.subtitle,
    config,
    createdAt: now,
    lastVerifiedAt: project.lastVerifiedAt,
    keywords: parsed.keywords,
    sections: {
      titlePage: {
        title: parsed.title,
        subtitle: parsed.subtitle,
        subjectCompound: project.medication,
        drugClass: project.drugClass,
        dateGenerated: now,
        lastVerificationDate: project.lastVerifiedAt,
        citationStandard: config.citationStyle,
      },
      abstract: parsed.abstract,
      keywords: parsed.keywords,
      researchQuestion: parsed.researchQuestion,
      introduction: parsed.introduction,
      background: parsed.background,
      researchMethodology: parsed.researchMethodology,
      scientificEvidence: parsed.scientificEvidence,
      detailedFindings: parsed.detailedFindings,
      evidenceComparison: parsed.evidenceComparison,
      pharmaceuticalAndClinicalImplications: parsed.pharmaceuticalAndClinicalImplications,
      limitations: parsed.limitations,
      researchGaps: parsed.researchGaps,
      discussion: parsed.discussion,
      conclusion: parsed.conclusion,
      establishedFacts: parsed.establishedFacts,
      preliminaryFindings: parsed.preliminaryFindings,
      references: verifiedRefs.map((r) => ({
        index: r.index,
        formattedCitation:
          citationMap.get(r.index) ||
          (config.citationStyle === 'APA'
            ? `${r.authors} (${r.year}). ${r.title}. ${r.doi ? `https://doi.org/${r.doi}` : r.url}`
            : `${r.index}. ${r.authors}. ${r.title}. ${r.year}. Available from: ${r.url}`),
        title: r.title,
        authors: r.authors,
        year: r.year,
        doi: r.doi,
        url: r.url,
      })),
    },
    evidenceTable: project.data.evidenceComparison.studies,
    analoguesTable: project.data.drugStructure?.analogues ?? [],
    moleculeSnapshotDataUrl: moleculeSnapshotDataUrl ?? null,
  };
}

export async function runPharmacologyChat(
  project: ResearchProject | null,
  history: ChatMessage[],
  userMessage: string,
  modelMode: GeminiModelMode = 'gemini-4-hydrogen'
): Promise<{
  text: string;
  groundingSources: Array<{ title: string; url: string }>;
  modelUsed: GeminiModelMode;
  usedFallback: boolean;
}> {
  const ai = getAiClient();

  const contextBlock = project
    ? `Active Research Project Context:
- Medication: ${project.medication} (${project.drugClass})
- Disease/Topic: ${project.disease}
- Last Verified: ${project.lastVerifiedAt}
- PubChem Formula/MW: ${project.data.drugStructure?.molecularFormula ?? 'N/A'} / ${
        project.data.drugStructure?.molecularWeight ?? 'N/A'
      }
- XLogP: ${project.data.drugStructure?.xLogP ?? 'N/A'}, TPSA: ${
        project.data.drugStructure?.tpsa ?? 'N/A'
      }
- Retrieved PubMed Studies (${project.data.evidenceComparison.studies.length}):
${project.data.evidenceComparison.studies
  .slice(0, 8)
  .map(
    (s) =>
      `  * [PMID:${s.pmid}] (${s.publicationYear ?? 'N/A'}, ${s.studyType}, ${s.evidenceQuality}): ${s.title} — ${s.mainFindings}`
  )
  .join('\n')}
- FDA Approvals: ${project.data.regulatoryAndSafety.fdaApprovals.length}, Recalls: ${
        project.data.regulatoryAndSafety.fdaRecalls.length
      }, Clinical Trials: ${project.data.regulatoryAndSafety.clinicalTrials.length}`
    : 'No active research project selected. Provide evidence-based pharmaceutical intelligence grounded in clinical pharmacology and search results.';

  const systemInstruction = `You are Apotheca AI, an expert clinical pharmacology, medicinal chemistry, and evidence-based medicine research assistant.
${contextBlock}

Rules:
- Cite exact PMIDs, NCT IDs, or PubChem CIDs from context when referencing retrieved data.
- Never fabricate studies, DOIs, or molecular properties.
- Distinguish established clinical facts from preliminary findings.`;

  const chatHistory = history.slice(-12).map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));

  const {
    result: response,
    modelUsed,
    usedFallback,
  } = await runWithModelFallbackDetailed(modelMode, (activeModel) => {
    const chatConfig = buildModelConfig(
      activeModel,
      systemInstruction,
      activeModel === 'gemini-4-hydrogen' ? { tools: [{ googleSearch: {} }] } : undefined
    );
    const chat = ai.chats.create({
      model: activeModel,
      history: chatHistory,
      config: chatConfig,
    });
    return chat.sendMessage({ message: userMessage });
  });
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const groundingSources: Array<{ title: string; url: string }> = [];
  for (const ch of chunks) {
    const web = (ch as { web?: { uri?: string; title?: string } }).web;
    if (web?.uri) {
      groundingSources.push({ title: web.title || web.uri, url: web.uri });
    }
  }

  return {
    text: response.text || 'No response generated.',
    groundingSources,
    modelUsed,
    usedFallback,
  };
}

export async function generateScientificImage(
  prompt: string,
  imageSize: '1K' | '2K' | '4K' = '1K',
  aspectRatio: '16:9' | '4:3' | '1:1' = '16:9'
): Promise<{ imageUrl: string; caption: string }> {
  const ai = getAiClient();
  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-3-pro-image-preview',
      contents: {
        parts: [
          {
            text: `High-precision scientific medical textbook illustration: ${prompt}. Clean clinical lighting, crisp anatomical and pharmacological clarity, zero decorative clutter.`,
          },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio,
          imageSize,
        },
      },
    })
  );

  let imageUrl = '';
  let caption = '';
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType ?? 'image/png';
      imageUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      caption += part.text;
    }
  }

  if (!imageUrl) {
    throw new Error('Image model returned no image data.');
  }
  return { imageUrl, caption };
}

export async function generateMechanismVideo(
  prompt: string,
  aspectRatio: '16:9' | '9:16' = '16:9'
): Promise<{ videoDataUrl: string; mimeType: string }> {
  const ai = getAiClient();
  const interaction = await withGeminiRetry(
    () =>
      ai.interactions.create(
        {
          model: 'gemini-omni-1.2-flash',
          input: `Scientific pharmaceutical mechanism animation: ${prompt}. Clean studio laboratory aesthetic, smooth molecular motion, high clarity.`,
          background: false,
          store: false,
          stream: false,
          response_format: {
            type: 'video',
            aspect_ratio: aspectRatio,
            duration: '6s',
          },
        },
        { timeout: 300000 }
      ),
    2
  );

  const videoPart = interaction.output_video;
  if (!videoPart || !videoPart.data) {
    throw new Error('Video generation completed without video payload.');
  }
  const mimeType = videoPart.mime_type || 'video/mp4';
  return {
    videoDataUrl: `data:${mimeType};base64,${videoPart.data}`,
    mimeType,
  };
}
