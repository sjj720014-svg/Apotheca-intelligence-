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

export const DEFAULT_GEMINI_MODEL: GeminiModelMode = 'gemini-3.1-flash-lite';
export const APPROVED_TEXT_MODELS: readonly GeminiModelMode[] = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
];
export const APPROVED_IMAGE_MODELS = [
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-2.1',
  'gemini-3-pro-image',
] as const;
export const APPROVED_VIDEO_MODEL = 'gemini-omni-1.2-flash';

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim() ?? '';
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 8);
}

interface ModelCooldownEntry {
  until: number;
  reason: string;
  isPaidTierLimit: boolean;
}

const modelCooldowns = new Map<string, ModelCooldownEntry>();
let googleSearchCooldownUntil = 0;

export function clearModelCooldown(model?: string): void {
  if (model) {
    modelCooldowns.delete(model);
  } else {
    modelCooldowns.clear();
    googleSearchCooldownUntil = 0;
  }
}

export function isGoogleSearchAvailable(now = Date.now()): boolean {
  return now >= googleSearchCooldownUntil;
}

export function markGoogleSearchCooldown(durationMs = 10 * 60 * 1000): void {
  googleSearchCooldownUntil = Math.max(googleSearchCooldownUntil, Date.now() + durationMs);
}

export function getAiClient(timeoutMs = 42000): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please select or configure your Gemini API key in Settings > Secrets.'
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

export function isPaidTierOrLimitZeroError(err: unknown): boolean {
  const msg = extractReadableErrorMessage(err);
  return /limit:\s*0|free_tier|FreeTier|billing/i.test(msg);
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = extractReadableErrorMessage(err);
  return /RESOURCE_EXHAUSTED|429|quota|rate limit/i.test(msg);
}

export function isModelNotFoundError(err: unknown): boolean {
  const msg = extractReadableErrorMessage(err);
  return /NOT_FOUND|404|is not found for API version|not supported for generateContent/i.test(msg);
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return e.name === 'AbortError' || /Request cancelled|aborted by user/i.test(e.message || '');
}

export function formatGeminiError(err: unknown, modelName?: string): string {
  const readable = extractReadableErrorMessage(err);
  if (isAbortError(err)) {
    return 'AI generation stopped by researcher.';
  }
  if (/GEMINI_API_KEY is not configured/i.test(readable)) {
    return readable;
  }
  if (isModelNotFoundError(err)) {
    return `Requested model${modelName ? ` (${modelName})` : ''} is unavailable or unsupported on the current API endpoint. Please switch to Fast Extraction (gemini-3.1-flash-lite) or Standard (gemini-4-hydrogen).`;
  }
  if (isPaidTierOrLimitZeroError(err)) {
    return `Model${
      modelName ? ` (${modelName})` : ''
    } requires a paid billing-enabled Gemini API key on this tier. Select a billing-enabled API key in Settings > Secrets, or switch text workflows to Fast Extraction (gemini-3.1-flash-lite).`;
  }
  if (isQuotaOrRateLimitError(err)) {
    const alt =
      modelName === 'gemini-3.1-flash-lite'
        ? 'Standard (gemini-4-hydrogen)'
        : 'Fast Extraction (gemini-3.1-flash-lite)';
    return `API quota or rate limit reached${
      modelName ? ` for ${modelName}` : ''
    }. Please retry shortly, switch to ${alt}, or select a billing-enabled key in Settings > Secrets.`;
  }
  if (/PERMISSION_DENIED|403|API_KEY_INVALID/i.test(readable)) {
    return `API authentication/permission error${
      modelName ? ` (${modelName})` : ''
    }. Verify GEMINI_API_KEY in Settings > Secrets. (${readable})`;
  }
  if (
    /503|504|500|INTERNAL|Internal error|UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|high demand|overloaded|timed out/i.test(
      readable
    )
  ) {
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

function isRetryableTransientError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (isQuotaOrRateLimitError(err) || isModelNotFoundError(err)) return false;
  const msg = extractReadableErrorMessage(err);
  return /503|504|500|INTERNAL|Internal error|UNAVAILABLE|DEADLINE_EXCEEDED|Deadline expired|high demand|overloaded|ECONNRESET|ETIMEDOUT|fetch failed|timed out/i.test(
    msg
  );
}

function isGoogleSearchToolError(err: unknown): boolean {
  const msg = extractReadableErrorMessage(err);
  return (
    isPaidTierOrLimitZeroError(err) ||
    isQuotaOrRateLimitError(err) ||
    /google_?search|grounding|tool.*not supported|search.*not enabled|PERMISSION_DENIED/i.test(msg)
  );
}

function isFallbackEligibleError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (/GEMINI_API_KEY is not configured|API_KEY_INVALID|PERMISSION_DENIED/i.test(extractReadableErrorMessage(err))) {
    return false;
  }
  return (
    isRetryableTransientError(err) ||
    isPaidTierOrLimitZeroError(err) ||
    isQuotaOrRateLimitError(err) ||
    isModelNotFoundError(err)
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Request cancelled by user.');
    err.name = 'AbortError';
    throw err;
  }
}

async function withGeminiRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  signal?: AbortSignal
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    throwIfAborted(signal);
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (isAbortError(err) || !isRetryableTransientError(err) || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = attempt === 1 ? 650 : 1400;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          const abortErr = new Error('Request cancelled by user.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
  throw lastError;
}

export function getFallbackChain(modelMode: GeminiModelMode): GeminiModelMode[] {
  if (modelMode === 'gemini-4-carbon') {
    return ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  }
  if (modelMode === 'gemini-4-neon') {
    return ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  }
  if (modelMode === 'gemini-4-hydrogen') {
    return ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  }
  return ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
}

function markModelCooldown(model: string, err: unknown): void {
  const msg = extractReadableErrorMessage(err);
  if (isPaidTierOrLimitZeroError(err) || isModelNotFoundError(err)) {
    modelCooldowns.set(model, {
      until: Date.now() + 5 * 60 * 1000,
      reason: msg,
      isPaidTierLimit: isPaidTierOrLimitZeroError(err),
    });
  } else if (isQuotaOrRateLimitError(err)) {
    modelCooldowns.set(model, {
      until: Date.now() + 60 * 1000,
      reason: msg,
      isPaidTierLimit: false,
    });
  }
}

export async function runWithModelFallbackDetailed<T>(
  modelMode: GeminiModelMode,
  exec: (activeModel: GeminiModelMode) => Promise<T>,
  options: {
    skipCooldown?: boolean;
    recordCooldown?: boolean;
    recordErrorTelemetry?: boolean;
    stopFallbackIf?: (err: unknown) => boolean;
    signal?: AbortSignal;
  } = {}
): Promise<{ result: T; modelUsed: GeminiModelMode; usedFallback: boolean; fallbackReason?: string }> {
  const chain = getFallbackChain(modelMode);
  const now = Date.now();
  const activeChain = options.skipCooldown
    ? chain
    : chain.filter((m, idx) => {
        const cd = modelCooldowns.get(m);
        if (!cd || cd.until <= now) return true;
        // Keep last resort candidate even if cooled down so we always attempt at least one call
        return idx === chain.length - 1 && chain.every((c) => (modelCooldowns.get(c)?.until ?? 0) > now);
      });

  const candidates = activeChain.length > 0 ? activeChain : [chain[chain.length - 1]];
  let lastError: unknown;
  let skippedReason: string | undefined;

  if (candidates[0] !== modelMode) {
    const cd = modelCooldowns.get(modelMode);
    skippedReason = cd?.reason;
  }

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    throwIfAborted(options.signal);
    const started = Date.now();
    const usedFallback = candidate !== modelMode || i > 0;
    try {
      const result = await withGeminiRetry(() => exec(candidate), 3, options.signal);
      recordAiCall({
        model: candidate,
        requestedModel: modelMode,
        durationMs: Date.now() - started,
        success: true,
        usedFallback,
      });
      return {
        result,
        modelUsed: candidate,
        usedFallback,
        fallbackReason: usedFallback ? skippedReason || extractReadableErrorMessage(lastError) : undefined,
      };
    } catch (err) {
      if (isAbortError(err)) {
        throw err;
      }
      lastError = err;
      const errMsg = extractReadableErrorMessage(err);
      if (options.recordCooldown !== false) {
        markModelCooldown(candidate, err);
      }
      if (options.recordErrorTelemetry !== false) {
        recordAiCall({
          model: candidate,
          requestedModel: modelMode,
          durationMs: Date.now() - started,
          success: false,
          usedFallback,
          error: errMsg,
        });
      }
      if (options.stopFallbackIf?.(err) || !isFallbackEligibleError(err) || i === candidates.length - 1) {
        throw err;
      }
    }
  }
  throw lastError;
}

export async function runWithModelFallback<T>(
  modelMode: GeminiModelMode,
  exec: (activeModel: GeminiModelMode) => Promise<T>,
  options: { skipCooldown?: boolean; signal?: AbortSignal } = {}
): Promise<T> {
  const { result } = await runWithModelFallbackDetailed(modelMode, exec, options);
  return result;
}

export function getAiProviderHealth(): {
  geminiConfigured: boolean;
  defaultModel: GeminiModelMode;
  models: Array<{
    modelId: string;
    category: 'text' | 'image' | 'video';
    status: 'available' | 'cooldown' | 'paid_tier_required' | 'unconfigured';
    cooldownSecondsRemaining: number;
    lastReason: string | null;
    fallbackChain?: GeminiModelMode[];
  }>;
} {
  const configured = isGeminiConfigured();
  const now = Date.now();

  const textStatuses = APPROVED_TEXT_MODELS.map((m) => {
    const cd = modelCooldowns.get(m);
    const activeCd = cd && cd.until > now ? cd : null;
    const status: 'available' | 'cooldown' | 'paid_tier_required' | 'unconfigured' = !configured
      ? 'unconfigured'
      : activeCd
        ? activeCd.isPaidTierLimit
          ? 'paid_tier_required'
          : 'cooldown'
        : 'available';
    return {
      modelId: m,
      category: 'text' as const,
      status,
      cooldownSecondsRemaining: activeCd ? Math.ceil((activeCd.until - now) / 1000) : 0,
      lastReason: activeCd ? activeCd.reason : null,
      fallbackChain: getFallbackChain(m),
    };
  });

  const mediaModels: Array<{ id: string; category: 'image' | 'video' }> = [
    ...APPROVED_IMAGE_MODELS.map((id) => ({ id, category: 'image' as const })),
    { id: APPROVED_VIDEO_MODEL, category: 'video' as const },
  ];

  const mediaStatuses = mediaModels.map((entry) => {
    const cd = modelCooldowns.get(entry.id);
    const activeCd = cd && cd.until > now ? cd : null;
    const status: 'available' | 'cooldown' | 'paid_tier_required' | 'unconfigured' = !configured
      ? 'unconfigured'
      : activeCd
        ? activeCd.isPaidTierLimit
          ? 'paid_tier_required'
          : 'cooldown'
        : 'available';
    return {
      modelId: entry.id,
      category: entry.category,
      status,
      cooldownSecondsRemaining: activeCd ? Math.ceil((activeCd.until - now) / 1000) : 0,
      lastReason: activeCd ? activeCd.reason : null,
    };
  });

  return {
    geminiConfigured: configured,
    defaultModel: DEFAULT_GEMINI_MODEL,
    models: [...textStatuses, ...mediaStatuses],
  };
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

  if (modelMode.startsWith('gemini-4-')) {
    // Gemini 4 models strictly prohibit legacy sampling parameters & thinkingBudget
    delete config.temperature;
    delete config.topP;
    delete config.topK;
    delete config.candidateCount;
    delete config.thinkingBudget;
  }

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
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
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
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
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
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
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
  query: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL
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
    const ai = getAiClient(20000);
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

    let response;
    let modelUsed: GeminiModelMode = modelMode;
    let usedFallback = false;
    let searchFallbackNote: string | null = null;

    if (isGoogleSearchAvailable()) {
      try {
        const grounded = await runWithModelFallbackDetailed(
          modelMode,
          (activeModel) =>
            ai.models.generateContent({
              model: activeModel,
              contents: prompt,
              config: buildModelConfig(
                activeModel,
                'You are a regulatory affairs and clinical pharmacology analyst. Output valid JSON only, citing real verified updates from Google Search results.',
                { tools: [{ googleSearch: {} }] }
              ),
            }),
          {
            recordCooldown: false,
            recordErrorTelemetry: false,
            stopFallbackIf: isGoogleSearchToolError,
          }
        );
        response = grounded.result;
        modelUsed = grounded.modelUsed;
        usedFallback = grounded.usedFallback;
      } catch (searchErr) {
        if (
          isAbortError(searchErr) ||
          /GEMINI_API_KEY is not configured|API_KEY_INVALID/i.test(
            extractReadableErrorMessage(searchErr)
          )
        ) {
          throw searchErr;
        }
        if (isGoogleSearchToolError(searchErr)) {
          markGoogleSearchCooldown();
        }
        searchFallbackNote =
          'Google Search grounding unavailable on current tier; synthesized without live web search tool.';
      }
    } else {
      searchFallbackNote =
        'Google Search grounding unavailable on current tier (cooldown active); synthesized without live web search tool.';
    }

    if (!response) {
      const ungrounded = await runWithModelFallbackDetailed(
        modelMode,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: `${prompt}\n\nNote: Live web search tool is unavailable on this tier; provide an accurate pharmacological synthesis and omit external URLs unless certain.`,
            config: buildModelConfig(
              activeModel,
              'You are a regulatory affairs and clinical pharmacology analyst. Output valid JSON only.',
              { responseMimeType: 'application/json' }
            ),
          })
      );
      response = ungrounded.result;
      modelUsed = ungrounded.modelUsed;
      usedFallback = true;
    }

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
    }>(response.text, {}, 'grounded_guidelines');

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
        status: searchFallbackNote ? 'unavailable' : 'ok',
        count: groundingSources.length,
        message: searchFallbackNote
          ? `Model: ${modelUsed} (${searchFallbackNote})`
          : usedFallback
            ? `Completed via fallback (${modelUsed})`
            : `Model: ${modelUsed}`,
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
        message: formatGeminiError(err, modelMode),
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

  const response = await runWithModelFallback(DEFAULT_GEMINI_MODEL, (activeModel) =>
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
  const modelMode = config.modelMode ?? DEFAULT_GEMINI_MODEL;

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

function buildPharmacologySystemInstruction(project: ResearchProject | null): string {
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

  return `You are Apotheca AI, an expert clinical pharmacology, medicinal chemistry, and evidence-based medicine research assistant.
${contextBlock}

Rules:
- Cite exact PMIDs, NCT IDs, or PubChem CIDs from context when referencing retrieved data.
- Never fabricate studies, DOIs, or molecular properties.
- Distinguish established clinical facts from preliminary findings.`;
}

export async function runPharmacologyChat(
  project: ResearchProject | null,
  history: ChatMessage[],
  userMessage: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL,
  options: { signal?: AbortSignal } = {}
): Promise<{
  text: string;
  groundingSources: Array<{ title: string; url: string }>;
  modelUsed: GeminiModelMode;
  usedFallback: boolean;
}> {
  const ai = getAiClient();
  const systemInstruction = buildPharmacologySystemInstruction(project);
  const chatHistory = history.slice(-12).map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));

  const runChatWithTools = async (enableSearch: boolean) =>
    runWithModelFallbackDetailed(
      modelMode,
      (activeModel) => {
        const chatConfig = buildModelConfig(
          activeModel,
          systemInstruction,
          enableSearch ? { tools: [{ googleSearch: {} }] } : undefined
        );
        const chat = ai.chats.create({
          model: activeModel,
          history: chatHistory,
          config: chatConfig,
        });
        return chat.sendMessage({ message: userMessage });
      },
      {
        signal: options.signal,
        recordCooldown: !enableSearch,
        recordErrorTelemetry: !enableSearch,
        stopFallbackIf: enableSearch ? isGoogleSearchToolError : undefined,
      }
    );

  let chatResult;
  if (isGoogleSearchAvailable()) {
    try {
      chatResult = await runChatWithTools(true);
    } catch (searchErr) {
      if (
        isAbortError(searchErr) ||
        /GEMINI_API_KEY is not configured|API_KEY_INVALID/i.test(
          extractReadableErrorMessage(searchErr)
        )
      ) {
        throw searchErr;
      }
      if (isGoogleSearchToolError(searchErr)) {
        markGoogleSearchCooldown();
      }
      chatResult = await runChatWithTools(false);
    }
  } else {
    chatResult = await runChatWithTools(false);
  }

  const { result: response, modelUsed, usedFallback } = chatResult;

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

export async function runPharmacologyChatStream(
  project: ResearchProject | null,
  history: ChatMessage[],
  userMessage: string,
  modelMode: GeminiModelMode = DEFAULT_GEMINI_MODEL,
  onDelta: (delta: string) => void,
  options: { signal?: AbortSignal } = {}
): Promise<{
  text: string;
  groundingSources: Array<{ title: string; url: string }>;
  modelUsed: GeminiModelMode;
  usedFallback: boolean;
  aborted: boolean;
}> {
  const ai = getAiClient();
  const systemInstruction = buildPharmacologySystemInstruction(project);
  const chatHistory = history.slice(-12).map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));

  const chain = getFallbackChain(modelMode);
  const now = Date.now();
  const activeChain = chain.filter((m, idx) => {
    const cd = modelCooldowns.get(m);
    if (!cd || cd.until <= now) return true;
    return idx === chain.length - 1 && chain.every((c) => (modelCooldowns.get(c)?.until ?? 0) > now);
  });
  const candidates = activeChain.length > 0 ? activeChain : [chain[chain.length - 1]];

  const attemptSingleStream = async (candidate: GeminiModelMode, enableSearch: boolean, usedFallback: boolean) => {
    const started = Date.now();
    let fullText = '';
    const groundingSources: Array<{ title: string; url: string }> = [];
    const seenUrls = new Set<string>();

    try {
      throwIfAborted(options.signal);
      const chatConfig = buildModelConfig(
        candidate,
        systemInstruction,
        enableSearch ? { tools: [{ googleSearch: {} }] } : undefined
      );
      const chat = ai.chats.create({
        model: candidate,
        history: chatHistory,
        config: chatConfig,
      });
      const stream = await chat.sendMessageStream({ message: userMessage });
      for await (const chunk of stream) {
        if (options.signal?.aborted) {
          recordAiCall({
            model: candidate,
            requestedModel: modelMode,
            durationMs: Date.now() - started,
            success: true,
            usedFallback,
          });
          return {
            text: fullText || 'Generation stopped.',
            groundingSources,
            modelUsed: candidate,
            usedFallback,
            aborted: true,
          };
        }
        const delta = chunk.text ?? '';
        if (delta) {
          fullText += delta;
          onDelta(delta);
        }
        const chunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        for (const ch of chunks) {
          const web = (ch as { web?: { uri?: string; title?: string } }).web;
          if (web?.uri && !seenUrls.has(web.uri)) {
            seenUrls.add(web.uri);
            groundingSources.push({ title: web.title || web.uri, url: web.uri });
          }
        }
      }

      recordAiCall({
        model: candidate,
        requestedModel: modelMode,
        durationMs: Date.now() - started,
        success: true,
        usedFallback,
      });

      return {
        text: fullText || 'No response generated.',
        groundingSources,
        modelUsed: candidate,
        usedFallback,
        aborted: false,
      };
    } catch (err) {
      if (isAbortError(err) || options.signal?.aborted) {
        return {
          text: fullText || 'Generation stopped.',
          groundingSources,
          modelUsed: candidate,
          usedFallback,
          aborted: true,
        };
      }
      if (!enableSearch) {
        markModelCooldown(candidate, err);
        recordAiCall({
          model: candidate,
          requestedModel: modelMode,
          durationMs: Date.now() - started,
          success: false,
          usedFallback,
          error: extractReadableErrorMessage(err),
        });
      }
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
        partialTextLength: fullText.length,
      });
    }
  };

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const usedFallback = candidate !== modelMode || i > 0;

    if (isGoogleSearchAvailable()) {
      try {
        return await attemptSingleStream(candidate, true, usedFallback);
      } catch (searchErr) {
        const partialLen = (searchErr as { partialTextLength?: number })?.partialTextLength ?? 0;
        if (
          partialLen > 0 ||
          isAbortError(searchErr) ||
          /GEMINI_API_KEY is not configured|API_KEY_INVALID/i.test(
            extractReadableErrorMessage(searchErr)
          )
        ) {
          throw searchErr;
        }
        if (isGoogleSearchToolError(searchErr)) {
          markGoogleSearchCooldown();
        }
      }
    }

    // Retry without Google Search grounding on the same candidate before falling back to next model
    try {
      return await attemptSingleStream(candidate, false, usedFallback);
    } catch (err) {
      lastError = err;
      const partialAfterRetry = (err as { partialTextLength?: number })?.partialTextLength ?? 0;
      if (partialAfterRetry > 0 || !isFallbackEligibleError(err) || i === candidates.length - 1) {
        throw err;
      }
    }
  }
  throw lastError;
}

export async function verifyGeminiProvider(
  targetModel: GeminiModelMode = DEFAULT_GEMINI_MODEL
): Promise<{
  ok: boolean;
  geminiConfigured: boolean;
  requestedModel: GeminiModelMode;
  modelUsed: GeminiModelMode | null;
  usedFallback: boolean;
  latencyMs: number;
  message: string;
}> {
  const configured = isGeminiConfigured();
  if (!configured) {
    return {
      ok: false,
      geminiConfigured: false,
      requestedModel: targetModel,
      modelUsed: null,
      usedFallback: false,
      latencyMs: 0,
      message: 'GEMINI_API_KEY is not configured in server secrets.',
    };
  }
  const started = Date.now();
  clearModelCooldown(targetModel);
  try {
    const ai = getAiClient(15000);
    const { result, modelUsed, usedFallback } = await runWithModelFallbackDetailed(
      targetModel,
      (activeModel) =>
        ai.models.generateContent({
          model: activeModel,
          contents: 'Reply strictly with JSON: {"status":"ok"}',
          config: buildModelConfig(activeModel, 'Respond strictly in JSON.', {
            responseMimeType: 'application/json',
          }),
        }),
      { skipCooldown: true }
    );
    const parsed = parseJsonSafely<{ status?: string }>(result.text, {}, 'provider_verify');
    return {
      ok: parsed.status === 'ok' || Boolean(result.text),
      geminiConfigured: true,
      requestedModel: targetModel,
      modelUsed,
      usedFallback,
      latencyMs: Date.now() - started,
      message: usedFallback
        ? `Primary model ${targetModel} unavailable on current tier; verified live via ${modelUsed}.`
        : `Verified live response from ${modelUsed}.`,
    };
  } catch (err) {
    return {
      ok: false,
      geminiConfigured: true,
      requestedModel: targetModel,
      modelUsed: null,
      usedFallback: false,
      latencyMs: Date.now() - started,
      message: formatGeminiError(err, targetModel),
    };
  }
}

export async function generateScientificImage(
  prompt: string,
  imageSize: '1K' | '2K' | '4K' = '1K',
  aspectRatio: '16:9' | '4:3' | '1:1' = '16:9'
): Promise<{ imageUrl: string; caption: string; modelUsed: string }> {
  const ai = getAiClient(60000);
  const candidates: readonly string[] =
    imageSize === '2K' || imageSize === '4K'
      ? ['gemini-nano-banana-2.1', 'gemini-3-pro-image', 'gemini-3.1-flash-lite-image']
      : ['gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1', 'gemini-3-pro-image'];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const started = Date.now();
    try {
      const imageConfig: Record<string, string> = { aspectRatio };
      if (model === 'gemini-nano-banana-2.1' || model === 'gemini-3-pro-image') {
        imageConfig.imageSize = imageSize;
      }

      const response = await withGeminiRetry(
        () =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  text: `High-precision scientific medical textbook illustration: ${prompt}. Clean clinical lighting, crisp anatomical and pharmacological clarity, zero decorative clutter.`,
                },
              ],
            },
            config: {
              imageConfig,
            },
          }),
        2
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
        throw new Error(`Image model (${model}) returned no image data.`);
      }

      recordAiCall({
        model,
        requestedModel: candidates[0],
        durationMs: Date.now() - started,
        success: true,
        usedFallback: i > 0,
      });
      return { imageUrl, caption, modelUsed: model };
    } catch (err) {
      lastError = err;
      markModelCooldown(model, err);
      recordAiCall({
        model,
        requestedModel: candidates[0],
        durationMs: Date.now() - started,
        success: false,
        usedFallback: i > 0,
        error: extractReadableErrorMessage(err),
      });
      if (!isFallbackEligibleError(err) || i === candidates.length - 1) {
        throw err;
      }
    }
  }
  throw lastError;
}

export async function generateMechanismVideo(
  prompt: string,
  aspectRatio: '16:9' | '9:16' = '16:9'
): Promise<{ videoDataUrl: string; mimeType: string; modelUsed: string }> {
  const ai = getAiClient(300000);
  const started = Date.now();
  try {
    const interaction = await withGeminiRetry(
      () =>
        ai.interactions.create(
          {
            model: APPROVED_VIDEO_MODEL,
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
    if (!videoPart || (!videoPart.data && !videoPart.uri)) {
      throw new Error('Video generation completed without video payload.');
    }
    const mimeType = videoPart.mime_type || 'video/mp4';
    const videoDataUrl = videoPart.data
      ? `data:${mimeType};base64,${videoPart.data}`
      : String(videoPart.uri);
    recordAiCall({
      model: APPROVED_VIDEO_MODEL,
      requestedModel: APPROVED_VIDEO_MODEL,
      durationMs: Date.now() - started,
      success: true,
      usedFallback: false,
    });
    return {
      videoDataUrl,
      mimeType,
      modelUsed: APPROVED_VIDEO_MODEL,
    };
  } catch (err) {
    markModelCooldown(APPROVED_VIDEO_MODEL, err);
    recordAiCall({
      model: APPROVED_VIDEO_MODEL,
      requestedModel: APPROVED_VIDEO_MODEL,
      durationMs: Date.now() - started,
      success: false,
      usedFallback: false,
      error: extractReadableErrorMessage(err),
    });
    throw err;
  }
}
