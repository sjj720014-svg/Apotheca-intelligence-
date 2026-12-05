import { listDbTelemetry, recordDbTelemetry } from './db.ts';
import { recordExternalApiCall } from './diagnostics.ts';
import type {
  Atom3D,
  Bond3D,
  ClinicalTrialItem,
  DatabaseHealthItem,
  PubMedStudy,
  RegulatoryAndSafetyData,
  SourceStatus,
  StructuralAnalogue,
} from '../src/types/apotheca.ts';

const FETCH_TIMEOUT_MS = 12000;
const USER_AGENT = 'ApothecaAI/2.0 (Pharmaceutical Intelligence Platform; mailto:research@apotheca-ai.local)';

// --- In-memory TTL Response Cache ---
interface CacheEntry {
  expiresAt: number;
  value: unknown;
}
const apiCache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 400;

function extractSourceHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'external_api';
  }
}

function getCached<T>(key: string): T | undefined {
  const entry = apiCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return undefined;
  }
  return entry.value as T;
}

function setCached(key: string, value: unknown, ttlMs = 10 * 60 * 1000): void {
  const now = Date.now();
  if (apiCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of apiCache.entries()) {
      if (now > v.expiresAt) {
        apiCache.delete(k);
      }
    }
  }
  if (apiCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = apiCache.keys().next().value;
    if (oldestKey) apiCache.delete(oldestKey);
  }
  apiCache.set(key, { expiresAt: now + ttlMs, value });
}

async function fetchJsonWithTimeout(
  url: string,
  cacheTtlMs = 8 * 60 * 1000,
  timeoutMs = FETCH_TIMEOUT_MS,
  maxAttempts = 2
): Promise<unknown> {
  const cached = getCached<unknown>(`json:${url}`);
  if (cached !== undefined) return cached;

  const source = extractSourceHost(url);
  const started = Date.now();
  let lastErr: unknown;
  let retried = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
        },
      });
      if ((res.status === 429 || res.status === 503 || res.status === 500 || res.status === 502 || res.status === 504) && attempt < maxAttempts) {
        retried = true;
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 650));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const data = await res.json();
      setCached(`json:${url}`, data, cacheTtlMs);
      recordExternalApiCall({
        source,
        durationMs: Date.now() - started,
        success: true,
        retried,
      });
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts) {
        recordExternalApiCall({
          source,
          durationMs: Date.now() - started,
          success: false,
          retried,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
      retried = true;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function postJsonWithTimeout(
  url: string,
  bodyObj: unknown,
  cacheTtlMs = 8 * 60 * 1000
): Promise<unknown> {
  const payloadStr = JSON.stringify(bodyObj);
  const cacheKey = `post:${url}:${payloadStr}`;
  const cached = getCached<unknown>(cacheKey);
  if (cached !== undefined) return cached;

  const source = extractSourceHost(url);
  const started = Date.now();
  let lastErr: unknown;
  let retried = false;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: payloadStr,
      });
      if ((res.status === 429 || res.status === 503) && attempt === 1) {
        retried = true;
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const data = await res.json();
      setCached(cacheKey, data, cacheTtlMs);
      recordExternalApiCall({
        source,
        durationMs: Date.now() - started,
        success: true,
        retried,
      });
      return data;
    } catch (err) {
      lastErr = err;
      if (attempt === 2) {
        recordExternalApiCall({
          source,
          durationMs: Date.now() - started,
          success: false,
          retried,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
      retried = true;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function fetchTextWithTimeout(url: string, cacheTtlMs = 8 * 60 * 1000): Promise<string> {
  const cached = getCached<string>(`text:${url}`);
  if (cached !== undefined) return cached;

  const source = extractSourceHost(url);
  const started = Date.now();
  let lastErr: unknown;
  let retried = false;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/xml, text/xml, text/plain',
        },
      });
      if ((res.status === 429 || res.status === 503) && attempt === 1) {
        retried = true;
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 750));
        continue;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const txt = await res.text();
      setCached(`text:${url}`, txt, cacheTtlMs);
      recordExternalApiCall({
        source,
        durationMs: Date.now() - started,
        success: true,
        retried,
      });
      return txt;
    } catch (err) {
      lastErr = err;
      if (attempt === 2) {
        recordExternalApiCall({
          source,
          durationMs: Date.now() - started,
          success: false,
          retried,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
      retried = true;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function stripXmlTags(str: string): string {
  return decodeXmlEntities(str.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function extractTagContent(xml: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? stripXmlTags(match[1]) : '';
}

function extractAllTagContents(xml: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const val = stripXmlTags(match[1]);
    if (val) results.push(val);
  }
  return results;
}

function classifyStudyType(pubTypes: string[], title: string, abstract: string): string {
  const combined = `${pubTypes.join(' ')} ${title} ${abstract}`.toLowerCase();
  if (pubTypes.some((t) => /meta-analysis/i.test(t)) || /\bmeta-analysis\b/.test(combined)) {
    return 'Meta-Analysis';
  }
  if (
    pubTypes.some((t) => /systematic review/i.test(t)) ||
    /\bsystematic review\b/.test(combined)
  ) {
    return 'Systematic Review';
  }
  if (
    pubTypes.some((t) => /randomized controlled trial/i.test(t)) ||
    /\brandomized controlled trial\b|\brandomised\b|\bdouble-blind\b|\bplacebo-controlled\b/.test(
      combined
    )
  ) {
    return 'Randomized Controlled Trial';
  }
  if (pubTypes.some((t) => /practice guideline|guideline/i.test(t))) {
    return 'Clinical Practice Guideline';
  }
  if (
    pubTypes.some((t) => /clinical trial|phase/i.test(t)) ||
    /\bphase (i|ii|iii|iv|1|2|3|4)\b/.test(combined)
  ) {
    return 'Clinical Trial';
  }
  if (
    pubTypes.some((t) => /observational|cohort|case-control/i.test(t)) ||
    /\bcohort\b|\bretrospective\b|\bprospective observational\b|\bcase-control\b/.test(combined)
  ) {
    return 'Observational Study';
  }
  if (pubTypes.some((t) => /review/i.test(t))) {
    return 'Narrative Review';
  }
  return pubTypes[0] || 'Journal Article';
}

export async function searchPubMed(
  query: string,
  maxResults = 12
): Promise<{ studies: PubMedStudy[]; status: SourceStatus }> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  try {
    const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(
      query
    )}&retmax=${maxResults}&sort=relevance&retmode=json`;
    const searchJson = (await fetchJsonWithTimeout(searchUrl)) as {
      esearchresult?: { idlist?: string[] };
    };
    const pmids = searchJson?.esearchresult?.idlist ?? [];
    if (pmids.length === 0) {
      recordDbTelemetry({
        id: 'pubmed',
        name: 'PubMed (NCBI E-utilities)',
        category: 'Biomedical Literature',
        status: 'ok',
        latencyMs: Date.now() - t0,
        lastSuccessAt: checkedAt,
        details: 'Connected · 0 matches for last query',
      });
      return {
        studies: [],
        status: {
          source: 'PubMed (NCBI E-utilities)',
          status: 'ok',
          count: 0,
          message: 'No PubMed records matched query.',
          checkedAt,
        },
      };
    }

    const fetchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${pmids.join(
      ','
    )}&retmode=xml`;
    const xml = await fetchTextWithTimeout(fetchUrl);

    const articleMatches = xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/gi) ?? [];
    const studies: PubMedStudy[] = [];

    for (const artXml of articleMatches) {
      const pmidMatch = artXml.match(/<MedlineCitation[^>]*>[\s\S]*?<PMID[^>]*>(\d+)<\/PMID>/i);
      const pmid = pmidMatch ? pmidMatch[1] : '';
      if (!pmid) continue;

      const title = extractTagContent(artXml, 'ArticleTitle') || 'Untitled Publication';
      const journal =
        extractTagContent(artXml, 'ISOAbbreviation') ||
        extractTagContent(artXml, 'Title') ||
        'Peer-Reviewed Journal';

      const pubDateBlock =
        artXml.match(/<JournalIssue[^>]*>[\s\S]*?<PubDate>([\s\S]*?)<\/PubDate>/i)?.[1] ?? '';
      const yearStr =
        extractTagContent(pubDateBlock, 'Year') ||
        extractTagContent(pubDateBlock, 'MedlineDate').match(/\b(19|20)\d{2}\b/)?.[0] ||
        '';
      const monthStr = extractTagContent(pubDateBlock, 'Month') || '';
      const dayStr = extractTagContent(pubDateBlock, 'Day') || '';
      const publicationYear = yearStr ? parseInt(yearStr, 10) : null;
      const publicationDate = [yearStr, monthStr, dayStr].filter(Boolean).join(' ') || 'Unknown';

      const authorMatches = artXml.match(/<Author[^>]*>[\s\S]*?<\/Author>/gi) ?? [];
      const authors: string[] = [];
      for (const au of authorMatches) {
        const last = extractTagContent(au, 'LastName');
        const init = extractTagContent(au, 'Initials');
        const collective = extractTagContent(au, 'CollectiveName');
        if (last) {
          authors.push(init ? `${last} ${init}` : last);
        } else if (collective) {
          authors.push(collective);
        }
      }
      const authorsDisplay =
        authors.length > 3
          ? `${authors.slice(0, 3).join(', ')}, et al.`
          : authors.join(', ') || 'Authors unavailable';

      const pubTypes = extractAllTagContents(artXml, 'PublicationType');
      const isRetracted =
        pubTypes.some((t) => /retracted publication|retraction of/i.test(t)) ||
        /^retracted:/i.test(title);
      const isCorrection = pubTypes.some((t) => /erratum|correction/i.test(t));
      const correctionNote = isCorrection
        ? `Correction/Erratum indexed (${pubTypes.filter((t) => /erratum|correction/i.test(t)).join(', ')})`
        : null;

      const doiMatch = artXml.match(/<ArticleId IdType="doi"[^>]*>([^<]+)<\/ArticleId>/i);
      const doi = doiMatch ? decodeXmlEntities(doiMatch[1].trim()) : null;

      const abstractParts = extractAllTagContents(artXml, 'AbstractText');
      const abstract = abstractParts.join(' ').trim() || 'Abstract not available in PubMed record.';

      studies.push({
        pmid,
        title,
        authors,
        authorsDisplay,
        journal,
        publicationYear,
        publicationDate,
        pubTypes,
        studyType: classifyStudyType(pubTypes, title, abstract),
        doi,
        url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        doiUrl: doi ? `https://doi.org/${encodeURIComponent(doi)}` : null,
        abstract,
        sourceDatabase: 'PubMed',
        isRetracted,
        isCorrection,
        correctionNote,
      });
    }

    recordDbTelemetry({
      id: 'pubmed',
      name: 'PubMed (NCBI E-utilities)',
      category: 'Biomedical Literature',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${studies.length} records retrieved`,
    });

    return {
      studies,
      status: {
        source: 'PubMed (NCBI E-utilities)',
        status: 'ok',
        count: studies.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PubMed request failed';
    recordDbTelemetry({
      id: 'pubmed',
      name: 'PubMed (NCBI E-utilities)',
      category: 'Biomedical Literature',
      status: 'unavailable',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      studies: [],
      status: {
        source: 'PubMed (NCBI E-utilities)',
        status: 'error',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

export async function fetchPubMedById(pmid: string): Promise<PubMedStudy | null> {
  const cleanPmid = pmid.replace(/\D/g, '');
  if (!cleanPmid) return null;
  const result = await searchPubMed(`${cleanPmid}[uid]`, 1);
  return result.studies[0] ?? null;
}

// --- Europe PMC Integration ---
export async function searchEuropePmc(
  query: string,
  maxResults = 8
): Promise<{ studies: PubMedStudy[]; status: SourceStatus }> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  try {
    const coreUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
      query
    )}&format=json&resultType=core&pageSize=${maxResults}`;
    const liteUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
      query
    )}&format=json&resultType=lite&pageSize=${maxResults}`;
    let json: {
      resultList?: {
        result?: Array<{
          id?: string;
          pmid?: string;
          pmcid?: string;
          doi?: string;
          title?: string;
          authorString?: string;
          journalTitle?: string;
          pubYear?: string;
          firstPublicationDate?: string;
          abstractText?: string;
          isOpenAccess?: string;
          citedByCount?: number;
          pubTypeList?: { pubType?: string[] };
          hasRetraction?: string;
        }>;
      };
    };
    try {
      json = (await fetchJsonWithTimeout(coreUrl, 8 * 60 * 1000, 14000)) as typeof json;
    } catch {
      json = (await fetchJsonWithTimeout(liteUrl, 8 * 60 * 1000, 12000)) as typeof json;
    }

    const items = json.resultList?.result ?? [];
    const studies: PubMedStudy[] = items.map((item) => {
      const pmid = item.pmid || item.pmcid || item.id || `epmc_${Math.random().toString(36).slice(2, 8)}`;
      const title = stripXmlTags(item.title || 'Untitled Publication');
      const abstract = item.abstractText
        ? stripXmlTags(item.abstractText)
        : 'Abstract not indexed in Europe PMC summary.';
      const pubTypes = item.pubTypeList?.pubType ?? [];
      const yearNum = item.pubYear ? parseInt(item.pubYear, 10) : null;
      const doi = item.doi?.trim() || null;
      const isRetracted =
        item.hasRetraction === 'Y' ||
        pubTypes.some((t) => /retract/i.test(t)) ||
        /^retracted:/i.test(title);
      const studyUrl = item.pmid
        ? `https://pubmed.ncbi.nlm.nih.gov/${item.pmid}/`
        : item.pmcid
          ? `https://europepmc.org/article/PMC/${item.pmcid.replace(/^PMC/i, '')}`
          : `https://europepmc.org/search?query=${encodeURIComponent(title.slice(0, 60))}`;

      const authorsArr = (item.authorString || '')
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);

      return {
        pmid,
        title,
        authors: authorsArr,
        authorsDisplay:
          authorsArr.length > 3
            ? `${authorsArr.slice(0, 3).join(', ')}, et al.`
            : item.authorString || 'Authors unavailable',
        journal: item.journalTitle || 'Europe PMC Indexed Journal',
        publicationYear: Number.isFinite(yearNum) ? yearNum : null,
        publicationDate: item.firstPublicationDate || item.pubYear || 'Unknown',
        pubTypes,
        studyType: classifyStudyType(pubTypes, title, abstract),
        doi,
        url: studyUrl,
        doiUrl: doi ? `https://doi.org/${encodeURIComponent(doi)}` : null,
        abstract,
        sourceDatabase: 'Europe PMC',
        isRetracted,
        citationCount: typeof item.citedByCount === 'number' ? item.citedByCount : null,
        isOpenAccess: item.isOpenAccess === 'Y',
      };
    });

    recordDbTelemetry({
      id: 'europe_pmc',
      name: 'Europe PMC (EMBL-EBI)',
      category: 'Open Biomedical Literature',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${studies.length} records retrieved`,
    });

    return {
      studies,
      status: {
        source: 'Europe PMC (EMBL-EBI)',
        status: 'ok',
        count: studies.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Europe PMC request failed';
    recordDbTelemetry({
      id: 'europe_pmc',
      name: 'Europe PMC (EMBL-EBI)',
      category: 'Open Biomedical Literature',
      status: 'unavailable',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      studies: [],
      status: {
        source: 'Europe PMC (EMBL-EBI)',
        status: 'error',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

// --- Crossref DOI Verification & Metadata Integrity ---
export interface CrossrefVerification {
  doi: string;
  verified: boolean;
  citationCount: number | null;
  publisher: string | null;
  isRetracted: boolean;
  retractionNotice?: string;
}

export async function verifyDoiWithCrossref(doi: string): Promise<CrossrefVerification> {
  const cleanDoi = doi.trim();
  const t0 = Date.now();
  const now = new Date().toISOString();
  try {
    const url = `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}?mailto=research@apotheca-ai.local`;
    const json = (await fetchJsonWithTimeout(url, 30 * 60 * 1000, 4500, 1)) as {
      message?: {
        publisher?: string;
        'is-referenced-by-count'?: number;
        'update-to'?: Array<{ type?: string; label?: string; DOI?: string }>;
        'updated-by'?: Array<{ type?: string; label?: string; DOI?: string }>;
      };
    };
    const msg = json.message;
    const updates = [...(msg?.['update-to'] ?? []), ...(msg?.['updated-by'] ?? [])];
    const retraction = updates.find((u) => /retract/i.test(`${u.type || ''} ${u.label || ''}`));

    recordDbTelemetry({
      id: 'crossref',
      name: 'Crossref Metadata API',
      category: 'DOI & Retraction Registry',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: now,
      details: `Operational · DOI ${cleanDoi} verified`,
    });

    return {
      doi: cleanDoi,
      verified: Boolean(msg),
      citationCount:
        typeof msg?.['is-referenced-by-count'] === 'number' ? msg['is-referenced-by-count'] : null,
      publisher: msg?.publisher ?? null,
      isRetracted: Boolean(retraction),
      retractionNotice: retraction ? `${retraction.label || retraction.type} (${retraction.DOI || ''})` : undefined,
    };
  } catch (err) {
    recordDbTelemetry({
      id: 'crossref',
      name: 'Crossref Metadata API',
      category: 'DOI & Retraction Registry',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: err instanceof Error ? err.message : 'Crossref lookup unavailable',
    });
    return {
      doi: cleanDoi,
      verified: false,
      citationCount: null,
      publisher: null,
      isRetracted: false,
    };
  }
}

// --- Multi-Source Deduplicating Literature Search ---
export async function searchMultiDatabaseLiterature(
  query: string,
  maxPerSource = 8
): Promise<{
  studies: PubMedStudy[];
  duplicateCount: number;
  crossrefChecks: CrossrefVerification[];
  statuses: SourceStatus[];
}> {
  const [pubmedRes, epmcRes] = await Promise.all([
    searchPubMed(query, maxPerSource),
    searchEuropePmc(query, maxPerSource),
  ]);

  const combined: PubMedStudy[] = [];
  const seenPmids = new Set<string>();
  const seenDois = new Set<string>();
  const seenTitles = new Set<string>();
  let duplicateCount = 0;

  const normalizeTitle = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 80);

  for (const study of [...pubmedRes.studies, ...epmcRes.studies]) {
    const normTitle = normalizeTitle(study.title);
    const normDoi = study.doi ? study.doi.toLowerCase() : null;
    const isDup =
      seenPmids.has(study.pmid) ||
      (normDoi !== null && seenDois.has(normDoi)) ||
      (normTitle.length > 16 && seenTitles.has(normTitle));

    if (isDup) {
      duplicateCount++;
      continue;
    }

    seenPmids.add(study.pmid);
    if (normDoi) seenDois.add(normDoi);
    if (normTitle.length > 16) seenTitles.add(normTitle);
    combined.push(study);
  }

  // Verify top DOIs against Crossref in parallel (capped at 4 to keep latency low)
  const doisToVerify = combined
    .map((s) => s.doi)
    .filter((d): d is string => Boolean(d))
    .slice(0, 4);

  const crossrefChecks = await Promise.all(doisToVerify.map((d) => verifyDoiWithCrossref(d)));
  const crossrefMap = new Map(crossrefChecks.map((c) => [c.doi.toLowerCase(), c]));

  for (const s of combined) {
    if (s.doi) {
      const cr = crossrefMap.get(s.doi.toLowerCase());
      if (cr?.isRetracted) s.isRetracted = true;
      if (cr?.citationCount != null && s.citationCount == null) {
        s.citationCount = cr.citationCount;
      }
    }
  }

  const statuses: SourceStatus[] = [
    pubmedRes.status,
    epmcRes.status,
    {
      source: 'Crossref DOI Integrity',
      status: crossrefChecks.some((c) => c.verified)
        ? 'ok'
        : doisToVerify.length === 0
          ? 'unavailable'
          : 'error',
      count: crossrefChecks.filter((c) => c.verified).length,
      message:
        doisToVerify.length === 0
          ? 'No DOIs available in top retrieved records.'
          : undefined,
      checkedAt: new Date().toISOString(),
    },
  ];

  return {
    studies: combined.slice(0, 12),
    duplicateCount,
    crossrefChecks,
    statuses,
  };
}

// --- PubChem Integration ---
export interface PubChemCompoundResult {
  found: boolean;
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
  status: SourceStatus;
}

interface PubChemRecordJson {
  PC_Compounds?: Array<{
    atoms?: {
      aid?: number[];
      element?: number[];
      charge?: Array<{ aid: number; value: number }>;
    };
    bonds?: {
      aid1?: number[];
      aid2?: number[];
      order?: number[];
    };
    coords?: Array<{
      type?: number[];
      conformers?: Array<{
        x?: number[];
        y?: number[];
        z?: number[];
      }>;
    }>;
  }>;
}

const ATOMIC_NUMBER_TO_SYMBOL: Record<number, string> = {
  1: 'H',
  5: 'B',
  6: 'C',
  7: 'N',
  8: 'O',
  9: 'F',
  11: 'Na',
  12: 'Mg',
  14: 'Si',
  15: 'P',
  16: 'S',
  17: 'Cl',
  19: 'K',
  20: 'Ca',
  26: 'Fe',
  29: 'Cu',
  30: 'Zn',
  34: 'Se',
  35: 'Br',
  53: 'I',
  78: 'Pt',
};

function parsePubChemCoords(
  json: PubChemRecordJson,
  is3D: boolean
): { atoms: Atom3D[]; bonds: Bond3D[] } {
  const comp = json.PC_Compounds?.[0];
  if (!comp) return { atoms: [], bonds: [] };

  const aids = comp.atoms?.aid ?? [];
  const elements = comp.atoms?.element ?? [];
  const chargeMap = new Map<number, number>();
  for (const ch of comp.atoms?.charge ?? []) {
    chargeMap.set(ch.aid, ch.value);
  }

  const conf = comp.coords?.[0]?.conformers?.[0];
  const xs = conf?.x ?? [];
  const ys = conf?.y ?? [];
  const zs = conf?.z ?? [];

  const atoms: Atom3D[] = [];
  for (let i = 0; i < aids.length; i++) {
    const aid = aids[i];
    const elNum = elements[i] ?? 6;
    atoms.push({
      aid,
      element: ATOMIC_NUMBER_TO_SYMBOL[elNum] ?? `E${elNum}`,
      x: Number(xs[i] ?? 0),
      y: Number(ys[i] ?? 0),
      z: is3D ? Number(zs[i] ?? 0) : 0,
      charge: chargeMap.get(aid) ?? 0,
    });
  }

  const aid1s = comp.bonds?.aid1 ?? [];
  const aid2s = comp.bonds?.aid2 ?? [];
  const orders = comp.bonds?.order ?? [];
  const bonds: Bond3D[] = [];
  for (let i = 0; i < aid1s.length; i++) {
    bonds.push({
      aid1: aid1s[i],
      aid2: aid2s[i],
      order: orders[i] ?? 1,
    });
  }

  return { atoms, bonds };
}

export async function fetchPubChemCompound(compoundName: string): Promise<PubChemCompoundResult> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const cleanName = compoundName.trim();
  if (!cleanName || cleanName.toLowerCase() === 'none' || cleanName.toLowerCase() === 'unknown') {
    return {
      found: false,
      cid: null,
      compoundName: cleanName || 'Not specified',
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
      unavailableReason: 'No specific small-molecule medication was identified for PubChem lookup.',
      analogues: [],
      status: {
        source: 'PubChem (NIH/NCBI)',
        status: 'unavailable',
        count: 0,
        message: 'No compound name provided.',
        checkedAt,
      },
    };
  }

  try {
    const propsUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(
      cleanName
    )}/property/MolecularFormula,MolecularWeight,IUPACName,CanonicalSMILES,IsomericSMILES,InChIKey,XLogP,TPSA,HBondDonorCount,HBondAcceptorCount,RotatableBondCount,Complexity,HeavyAtomCount/JSON`;
    const propsJson = (await fetchJsonWithTimeout(propsUrl)) as {
      PropertyTable?: { Properties?: Array<Record<string, unknown>> };
    };
    const prop = propsJson.PropertyTable?.Properties?.[0];
    if (!prop || !prop.CID) {
      throw new Error('Compound not found in PubChem');
    }

    const cid = Number(prop.CID);
    const pubchemUrl = `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`;
    const structureImageUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/PNG?image_size=400x400`;

    let atoms: Atom3D[] = [];
    let bonds: Bond3D[] = [];
    let coordinateDimension: '3D' | '2D' | 'none' = 'none';
    let unavailableReason: string | undefined;

    try {
      const json3d = (await fetchJsonWithTimeout(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/JSON?record_type=3d`
      )) as PubChemRecordJson;
      const parsed = parsePubChemCoords(json3d, true);
      if (parsed.atoms.length > 0) {
        atoms = parsed.atoms;
        bonds = parsed.bonds;
        coordinateDimension = '3D';
      }
    } catch {
      try {
        const json2d = (await fetchJsonWithTimeout(
          `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/JSON?record_type=2d`
        )) as PubChemRecordJson;
        const parsed = parsePubChemCoords(json2d, false);
        if (parsed.atoms.length > 0) {
          atoms = parsed.atoms;
          bonds = parsed.bonds;
          coordinateDimension = '2D';
          unavailableReason =
            'PubChem 3D conformer is unavailable for this macromolecule/salt; displaying verified 2D coordinate geometry.';
        }
      } catch {
        unavailableReason =
          'Coordinate data is unavailable in PubChem for this entity (e.g., complex biologic/monoclonal antibody or mixture).';
      }
    }

    const analogues: StructuralAnalogue[] = [];
    try {
      const simJson = (await fetchJsonWithTimeout(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/fastsimilarity_2d/cid/${cid}/cids/JSON?Threshold=85&MaxRecords=6`
      )) as { IdentifierList?: { CID?: number[] } };
      const simCids = (simJson.IdentifierList?.CID ?? []).filter((c) => c !== cid).slice(0, 4);
      if (simCids.length > 0) {
        const simPropsJson = (await fetchJsonWithTimeout(
          `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${simCids.join(
            ','
          )}/property/Title,MolecularFormula,MolecularWeight,XLogP,TPSA,CanonicalSMILES/JSON`
        )) as { PropertyTable?: { Properties?: Array<Record<string, unknown>> } };
        for (const sp of simPropsJson.PropertyTable?.Properties ?? []) {
          const aCid = Number(sp.CID);
          analogues.push({
            cid: aCid,
            name: String(sp.Title || `CID ${aCid}`),
            molecularFormula: String(sp.MolecularFormula || 'N/A'),
            molecularWeight: sp.MolecularWeight != null ? Number(sp.MolecularWeight) : null,
            xLogP: sp.XLogP != null ? Number(sp.XLogP) : null,
            tpsa: sp.TPSA != null ? Number(sp.TPSA) : null,
            smiles: String(sp.CanonicalSMILES || ''),
            pubchemUrl: `https://pubchem.ncbi.nlm.nih.gov/compound/${aCid}`,
          });
        }
      }
    } catch {
      // Analogues optional
    }

    recordDbTelemetry({
      id: 'pubchem',
      name: 'PubChem (NIH/NCBI)',
      category: 'Cheminformatics & 3D Structures',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · CID ${cid} verified (${coordinateDimension})`,
    });

    return {
      found: true,
      cid,
      compoundName: cleanName,
      iupacName: prop.IUPACName ? String(prop.IUPACName) : null,
      molecularFormula: prop.MolecularFormula ? String(prop.MolecularFormula) : null,
      molecularWeight: prop.MolecularWeight != null ? Number(prop.MolecularWeight) : null,
      canonicalSmiles: prop.CanonicalSMILES ? String(prop.CanonicalSMILES) : null,
      isomericSmiles: prop.IsomericSMILES ? String(prop.IsomericSMILES) : null,
      inChIKey: prop.InChIKey ? String(prop.InChIKey) : null,
      xLogP: prop.XLogP != null ? Number(prop.XLogP) : null,
      tpsa: prop.TPSA != null ? Number(prop.TPSA) : null,
      hBondDonors: prop.HBondDonorCount != null ? Number(prop.HBondDonorCount) : null,
      hBondAcceptors: prop.HBondAcceptorCount != null ? Number(prop.HBondAcceptorCount) : null,
      rotatableBonds: prop.RotatableBondCount != null ? Number(prop.RotatableBondCount) : null,
      complexity: prop.Complexity != null ? Number(prop.Complexity) : null,
      heavyAtomCount: prop.HeavyAtomCount != null ? Number(prop.HeavyAtomCount) : null,
      pubchemUrl,
      structureImageUrl,
      coordinateDimension,
      atoms,
      bonds,
      unavailableReason,
      analogues,
      status: {
        source: 'PubChem (NIH/NCBI)',
        status: 'ok',
        count: 1,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PubChem lookup failed';
    recordDbTelemetry({
      id: 'pubchem',
      name: 'PubChem (NIH/NCBI)',
      category: 'Cheminformatics & 3D Structures',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      found: false,
      cid: null,
      compoundName: cleanName,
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
      unavailableReason: `PubChem lookup unavailable for "${cleanName}": ${msg}`,
      analogues: [],
      status: {
        source: 'PubChem (NIH/NCBI)',
        status: 'unavailable',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

// --- ClinicalTrials.gov v2 Integration ---
export async function searchClinicalTrials(
  query: string,
  maxResults = 8
): Promise<{ trials: ClinicalTrialItem[]; status: SourceStatus }> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  try {
    const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(
      query
    )}&pageSize=${maxResults}&sort=LastUpdatePostDate:desc`;
    const json = (await fetchJsonWithTimeout(url)) as {
      studies?: Array<{
        hasResults?: boolean;
        protocolSection?: {
          identificationModule?: { nctId?: string; briefTitle?: string };
          statusModule?: {
            overallStatus?: string;
            lastUpdatePostDateStruct?: { date?: string };
          };
          designModule?: {
            phases?: string[];
            studyType?: string;
            enrollmentInfo?: { count?: number };
          };
          conditionsModule?: { conditions?: string[] };
          armsInterventionsModule?: {
            interventions?: Array<{ name?: string }>;
          };
          sponsorCollaboratorsModule?: {
            leadSponsor?: { name?: string };
          };
          eligibilityModule?: {
            eligibilityCriteria?: string;
          };
          outcomesModule?: {
            primaryOutcomes?: Array<{ measure?: string }>;
            secondaryOutcomes?: Array<{ measure?: string }>;
          };
        };
      }>;
    };

    const trials: ClinicalTrialItem[] = (json.studies ?? [])
      .map((s) => {
        const p = s.protocolSection;
        const nctId = p?.identificationModule?.nctId ?? '';
        if (!nctId) return null;
        return {
          nctId,
          title: p?.identificationModule?.briefTitle ?? 'Untitled Clinical Trial',
          status: p?.statusModule?.overallStatus ?? 'Unknown',
          phases: p?.designModule?.phases ?? [],
          studyType: p?.designModule?.studyType ?? 'Unknown',
          enrollment: p?.designModule?.enrollmentInfo?.count ?? null,
          lastUpdateDate: p?.statusModule?.lastUpdatePostDateStruct?.date ?? 'Unknown',
          conditions: p?.conditionsModule?.conditions ?? [],
          interventions: (p?.armsInterventionsModule?.interventions ?? [])
            .map((i) => i.name ?? '')
            .filter(Boolean),
          url: `https://clinicaltrials.gov/study/${nctId}`,
          sponsor: p?.sponsorCollaboratorsModule?.leadSponsor?.name,
          hasResults: Boolean(s.hasResults),
          eligibilityCriteria: p?.eligibilityModule?.eligibilityCriteria?.slice(0, 700),
          primaryOutcomes: (p?.outcomesModule?.primaryOutcomes ?? [])
            .map((o) => o.measure ?? '')
            .filter(Boolean)
            .slice(0, 4),
          secondaryOutcomes: (p?.outcomesModule?.secondaryOutcomes ?? [])
            .map((o) => o.measure ?? '')
            .filter(Boolean)
            .slice(0, 4),
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    recordDbTelemetry({
      id: 'clinicaltrials',
      name: 'ClinicalTrials.gov API v2',
      category: 'Clinical Trial Registry',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${trials.length} trials returned`,
    });

    return {
      trials,
      status: {
        source: 'ClinicalTrials.gov API v2',
        status: 'ok',
        count: trials.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ClinicalTrials.gov request failed';
    recordDbTelemetry({
      id: 'clinicaltrials',
      name: 'ClinicalTrials.gov API v2',
      category: 'Clinical Trial Registry',
      status: 'unavailable',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      trials: [],
      status: {
        source: 'ClinicalTrials.gov API v2',
        status: 'error',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

// --- OpenFDA Integration ---
export async function fetchOpenFdaData(term: string): Promise<{
  approvals: RegulatoryAndSafetyData['fdaApprovals'];
  recalls: RegulatoryAndSafetyData['fdaRecalls'];
  labelHighlights: RegulatoryAndSafetyData['fdaLabelHighlights'];
  status: SourceStatus;
}> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = term.replace(/["']/g, '').trim();
  if (!clean) {
    return {
      approvals: [],
      recalls: [],
      labelHighlights: null,
      status: {
        source: 'OpenFDA (FDA.gov)',
        status: 'unavailable',
        count: 0,
        message: 'No search term provided.',
        checkedAt,
      },
    };
  }

  let anyOk = false;
  const errors: string[] = [];

  let labelHighlights: RegulatoryAndSafetyData['fdaLabelHighlights'] = null;
  try {
    const labelUrl = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(
      `openfda.generic_name:"${clean}" OR openfda.brand_name:"${clean}"`
    )}&limit=1`;
    const labelJson = (await fetchJsonWithTimeout(labelUrl)) as {
      results?: Array<Record<string, unknown>>;
    };
    const r = labelJson.results?.[0];
    if (r) {
      anyOk = true;
      const openfda = (r.openfda ?? {}) as Record<string, string[]>;
      const firstStr = (key: string) => {
        const val = r[key];
        if (Array.isArray(val) && val.length > 0) return String(val[0]).slice(0, 1400);
        return undefined;
      };
      labelHighlights = {
        brandName: openfda.brand_name?.[0],
        genericName: openfda.generic_name?.[0],
        boxedWarning: firstStr('boxed_warning'),
        mechanismOfAction: firstStr('mechanism_of_action'),
        pharmacokinetics: firstStr('pharmacokinetics'),
        warningsAndPrecautions: firstStr('warnings_and_cautions') || firstStr('warnings'),
        adverseReactions: firstStr('adverse_reactions'),
        contraindications: firstStr('contraindications'),
        drugInteractions: firstStr('drug_interactions'),
        dosageAndAdministration: firstStr('dosage_and_administration'),
        overdosage: firstStr('overdosage'),
      };
    }
  } catch (err) {
    errors.push(`Label: ${err instanceof Error ? err.message : 'unavailable'}`);
  }

  const approvals: RegulatoryAndSafetyData['fdaApprovals'] = [];
  try {
    const appUrl = `https://api.fda.gov/drug/drugsfda.json?search=${encodeURIComponent(
      `openfda.generic_name:"${clean}" OR openfda.brand_name:"${clean}" OR products.active_ingredients.name:"${clean}"`
    )}&limit=4`;
    const appJson = (await fetchJsonWithTimeout(appUrl)) as {
      results?: Array<{
        application_number?: string;
        sponsor_name?: string;
        products?: Array<{ brand_name?: string }>;
        submissions?: Array<{
          submission_type?: string;
          submission_status?: string;
          submission_status_date?: string;
        }>;
      }>;
    };
    for (const item of appJson.results ?? []) {
      anyOk = true;
      const subs = [...(item.submissions ?? [])].sort((a, b) =>
        (b.submission_status_date ?? '').localeCompare(a.submission_status_date ?? '')
      );
      const latest = subs[0];
      approvals.push({
        applicationNumber: item.application_number ?? 'N/A',
        sponsorName: item.sponsor_name ?? 'Unknown Sponsor',
        brandNames: Array.from(
          new Set((item.products ?? []).map((p) => p.brand_name ?? '').filter(Boolean))
        ).slice(0, 4),
        latestSubmissionDate: latest?.submission_status_date ?? 'Unknown',
        submissionType: latest?.submission_type ?? 'N/A',
        submissionStatus: latest?.submission_status ?? 'N/A',
      });
    }
  } catch (err) {
    errors.push(`Approvals: ${err instanceof Error ? err.message : 'unavailable'}`);
  }

  const recalls: RegulatoryAndSafetyData['fdaRecalls'] = [];
  try {
    const recUrl = `https://api.fda.gov/drug/enforcement.json?search=${encodeURIComponent(
      `"${clean}"`
    )}&sort=report_date:desc&limit=5`;
    const recJson = (await fetchJsonWithTimeout(recUrl)) as {
      results?: Array<{
        recall_number?: string;
        classification?: string;
        status?: string;
        report_date?: string;
        reason_for_recall?: string;
        recalling_firm?: string;
      }>;
    };
    for (const item of recJson.results ?? []) {
      anyOk = true;
      recalls.push({
        recallNumber: item.recall_number ?? 'Unknown',
        classification: item.classification ?? 'N/A',
        status: item.status ?? 'Unknown',
        reportDate: item.report_date ?? 'Unknown',
        reasonForRecall: item.reason_for_recall ?? 'Not specified',
        recallingFirm: item.recalling_firm ?? 'Unknown Firm',
      });
    }
  } catch (err) {
    errors.push(`Recalls: ${err instanceof Error ? err.message : 'none found'}`);
  }

  const totalCount = approvals.length + recalls.length + (labelHighlights ? 1 : 0);
  recordDbTelemetry({
    id: 'openfda',
    name: 'OpenFDA (FDA.gov)',
    category: 'Regulatory & Drug Labels',
    status: anyOk ? 'ok' : 'degraded',
    latencyMs: Date.now() - t0,
    lastSuccessAt: anyOk ? checkedAt : null,
    details: anyOk ? `Operational · ${totalCount} FDA records matched` : errors.join(' | '),
  });

  return {
    approvals,
    recalls,
    labelHighlights,
    status: {
      source: 'OpenFDA (FDA.gov)',
      status: anyOk ? 'ok' : totalCount === 0 && errors.length === 3 ? 'unavailable' : 'ok',
      count: totalCount,
      message: !anyOk && errors.length > 0 ? errors.join(' | ') : undefined,
      checkedAt,
    },
  };
}

// --- DailyMed SPL Integration (NIH NLM) ---
export async function fetchDailyMedInfo(drugName: string): Promise<{
  spls: Array<{ setid: string; title: string; publishedDate: string; url: string }>;
  status: SourceStatus;
}> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = drugName.trim();
  if (!clean || clean.toLowerCase() === 'none') {
    return {
      spls: [],
      status: {
        source: 'DailyMed (NIH NLM)',
        status: 'unavailable',
        count: 0,
        checkedAt,
      },
    };
  }
  try {
    const url = `https://dailymed.nlm.nih.gov/dailymed/services/v2/spls.json?drug_name=${encodeURIComponent(
      clean
    )}&pagesize=3`;
    const json = (await fetchJsonWithTimeout(url)) as {
      data?: Array<{ setid?: string; title?: string; published_date?: string }>;
    };
    const spls = (json.data ?? [])
      .filter((d) => d.setid)
      .map((d) => ({
        setid: String(d.setid),
        title: String(d.title || clean),
        publishedDate: String(d.published_date || 'Unknown'),
        url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${encodeURIComponent(
          String(d.setid)
        )}`,
      }));

    recordDbTelemetry({
      id: 'dailymed',
      name: 'DailyMed (NIH NLM)',
      category: 'Structured Product Labels',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${spls.length} SPL labels matched`,
    });

    return {
      spls,
      status: {
        source: 'DailyMed (NIH NLM)',
        status: spls.length > 0 ? 'ok' : 'unavailable',
        count: spls.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'DailyMed request failed';
    recordDbTelemetry({
      id: 'dailymed',
      name: 'DailyMed (NIH NLM)',
      category: 'Structured Product Labels',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      spls: [],
      status: {
        source: 'DailyMed (NIH NLM)',
        status: 'error',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

// --- Open Targets Platform GraphQL API (Disease Associations, Targets & Known Drugs) ---
export interface OpenTargetsDiseaseResult {
  diseaseId: string | null;
  diseaseName: string;
  description: string | null;
  associatedTargets: Array<{
    symbol: string;
    name: string;
    ensemblId: string;
    score: number;
    functionSummary: string | null;
  }>;
  knownDrugs: Array<{
    drugName: string;
    chemblId: string;
    mechanismOfAction: string;
    targetSymbol: string;
    phase: number | null;
    status: string | null;
  }>;
  status: SourceStatus;
}

export async function fetchOpenTargetsDisease(
  diseaseQuery: string
): Promise<OpenTargetsDiseaseResult> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = diseaseQuery.trim();
  if (!clean) {
    return {
      diseaseId: null,
      diseaseName: '',
      description: null,
      associatedTargets: [],
      knownDrugs: [],
      status: { source: 'Open Targets Platform', status: 'unavailable', count: 0, checkedAt },
    };
  }

  try {
    const searchJson = (await postJsonWithTimeout('https://api.platform.opentargets.org/api/v4/graphql', {
      query: `
        query SearchDisease($q: String!) {
          search(queryString: $q, entityNames: ["disease"], page: { index: 0, size: 1 }) {
            hits { id name entity }
          }
        }
      `,
      variables: { q: clean },
    })) as { data?: { search?: { hits?: Array<{ id?: string; name?: string }> } } };

    const hit = searchJson.data?.search?.hits?.[0];
    if (!hit?.id) {
      recordDbTelemetry({
        id: 'opentargets',
        name: 'Open Targets Platform',
        category: 'Disease-Target Associations',
        status: 'ok',
        latencyMs: Date.now() - t0,
        lastSuccessAt: checkedAt,
        details: `Operational · No exact disease ID match for "${clean}"`,
      });
      return {
        diseaseId: null,
        diseaseName: clean,
        description: null,
        associatedTargets: [],
        knownDrugs: [],
        status: { source: 'Open Targets Platform', status: 'unavailable', count: 0, checkedAt },
      };
    }

    const detailJson = (await postJsonWithTimeout('https://api.platform.opentargets.org/api/v4/graphql', {
      query: `
        query DiseaseDetail($efoId: String!) {
          disease(efoId: $efoId) {
            id
            name
            description
            associatedTargets(page: { index: 0, size: 12 }) {
              rows {
                score
                target {
                  id
                  approvedSymbol
                  approvedName
                  functionDescriptions
                }
              }
            }
            drugAndClinicalCandidates {
              rows {
                maxClinicalStage
                drug {
                  id
                  name
                  mechanismsOfAction {
                    rows {
                      actionType
                      mechanismOfAction
                      targets { approvedSymbol }
                    }
                  }
                }
              }
            }
          }
        }
      `,
      variables: { efoId: hit.id },
    })) as {
      data?: {
        disease?: {
          id?: string;
          name?: string;
          description?: string;
          associatedTargets?: {
            rows?: Array<{
              score?: number;
              target?: {
                id?: string;
                approvedSymbol?: string;
                approvedName?: string;
                functionDescriptions?: string[];
              };
            }>;
          };
          drugAndClinicalCandidates?: {
            rows?: Array<{
              maxClinicalStage?: string;
              drug?: {
                id?: string;
                name?: string;
                mechanismsOfAction?: {
                  rows?: Array<{
                    actionType?: string;
                    mechanismOfAction?: string;
                    targets?: Array<{ approvedSymbol?: string }>;
                  }>;
                };
              };
            }>;
          };
        };
      };
    };

    const dis = detailJson.data?.disease;
    const associatedTargets = (dis?.associatedTargets?.rows ?? []).map((r) => ({
      symbol: r.target?.approvedSymbol || 'Unknown',
      name: r.target?.approvedName || 'Unnamed Target',
      ensemblId: r.target?.id || '',
      score: typeof r.score === 'number' ? Number(r.score.toFixed(3)) : 0,
      functionSummary: r.target?.functionDescriptions?.[0] ?? null,
    }));

    const stageToPhase = (stage?: string): number | null => {
      if (!stage) return null;
      if (/APPROVAL/i.test(stage)) return 4;
      const m = stage.match(/(\d)/);
      return m ? Number(m[1]) : null;
    };

    const seenDrugs = new Set<string>();
    const knownDrugs: OpenTargetsDiseaseResult['knownDrugs'] = [];
    for (const r of (dis?.drugAndClinicalCandidates?.rows ?? []).slice(0, 24)) {
      const name = r.drug?.name;
      if (!name || seenDrugs.has(name.toLowerCase())) continue;
      seenDrugs.add(name.toLowerCase());
      const firstMoa = r.drug?.mechanismsOfAction?.rows?.[0];
      knownDrugs.push({
        drugName: name,
        chemblId: r.drug?.id || '',
        mechanismOfAction:
          firstMoa?.mechanismOfAction || 'Mechanism recorded in ChEMBL/Open Targets',
        targetSymbol: firstMoa?.targets?.[0]?.approvedSymbol || 'Multi-target',
        phase: stageToPhase(r.maxClinicalStage),
        status: r.maxClinicalStage ?? null,
      });
    }

    const total = associatedTargets.length + knownDrugs.length;
    recordDbTelemetry({
      id: 'opentargets',
      name: 'Open Targets Platform',
      category: 'Disease-Target Associations',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${hit.id} (${associatedTargets.length} targets, ${knownDrugs.length} drugs)`,
    });

    return {
      diseaseId: dis?.id ?? hit.id,
      diseaseName: dis?.name ?? hit.name ?? clean,
      description: dis?.description ?? null,
      associatedTargets,
      knownDrugs,
      status: { source: 'Open Targets Platform', status: 'ok', count: total, checkedAt },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Open Targets lookup failed';
    recordDbTelemetry({
      id: 'opentargets',
      name: 'Open Targets Platform',
      category: 'Disease-Target Associations',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      diseaseId: null,
      diseaseName: clean,
      description: null,
      associatedTargets: [],
      knownDrugs: [],
      status: { source: 'Open Targets Platform', status: 'error', count: 0, message: msg, checkedAt },
    };
  }
}

// --- ChEMBL REST API (Bioactivity, Mechanisms & Drug Repurposing Signals) ---
export interface ChEMBLResult {
  chemblId: string | null;
  prefName: string | null;
  maxPhase: number | null;
  moleculeType: string | null;
  ro5Violations: number | null;
  alogp: number | null;
  psa: number | null;
  mechanisms: Array<{ mechanism: string; actionType: string; targetChemblId: string }>;
  indications: Array<{ efoTerm: string; maxPhase: number | null }>;
  status: SourceStatus;
}

export async function fetchChEMBLCompound(query: string): Promise<ChEMBLResult> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = query.trim();
  if (!clean) {
    return {
      chemblId: null,
      prefName: null,
      maxPhase: null,
      moleculeType: null,
      ro5Violations: null,
      alogp: null,
      psa: null,
      mechanisms: [],
      indications: [],
      status: { source: 'ChEMBL (EMBL-EBI)', status: 'unavailable', count: 0, checkedAt },
    };
  }

  try {
    const searchUrl = `https://www.ebi.ac.uk/chembl/api/data/molecule/search.json?q=${encodeURIComponent(
      clean
    )}&limit=1`;
    const searchJson = (await fetchJsonWithTimeout(searchUrl)) as {
      molecules?: Array<{
        molecule_chembl_id?: string;
        pref_name?: string;
        max_phase?: number | string;
        molecule_type?: string;
        molecule_properties?: {
          num_ro5_violations?: number;
          alogp?: string | number;
          psa?: string | number;
        };
      }>;
    };

    const mol = searchJson.molecules?.[0];
    if (!mol?.molecule_chembl_id) {
      recordDbTelemetry({
        id: 'chembl',
        name: 'ChEMBL (EMBL-EBI)',
        category: 'Bioactivity & Drug Discovery',
        status: 'ok',
        latencyMs: Date.now() - t0,
        lastSuccessAt: checkedAt,
        details: `Operational · No exact ChEMBL entry for "${clean}"`,
      });
      return {
        chemblId: null,
        prefName: null,
        maxPhase: null,
        moleculeType: null,
        ro5Violations: null,
        alogp: null,
        psa: null,
        mechanisms: [],
        indications: [],
        status: { source: 'ChEMBL (EMBL-EBI)', status: 'unavailable', count: 0, checkedAt },
      };
    }

    const cid = mol.molecule_chembl_id;
    const [mechRes, indRes] = await Promise.allSettled([
      fetchJsonWithTimeout(
        `https://www.ebi.ac.uk/chembl/api/data/mechanism.json?molecule_chembl_id=${encodeURIComponent(
          cid
        )}&limit=8`
      ),
      fetchJsonWithTimeout(
        `https://www.ebi.ac.uk/chembl/api/data/drug_indication.json?molecule_chembl_id=${encodeURIComponent(
          cid
        )}&limit=10`
      ),
    ]);

    const mechanisms: ChEMBLResult['mechanisms'] = [];
    if (mechRes.status === 'fulfilled') {
      const mJson = mechRes.value as {
        mechanisms?: Array<{
          mechanism_of_action?: string;
          action_type?: string;
          target_chembl_id?: string;
        }>;
      };
      for (const m of mJson.mechanisms ?? []) {
        if (m.mechanism_of_action) {
          mechanisms.push({
            mechanism: m.mechanism_of_action,
            actionType: m.action_type || 'Modulator',
            targetChemblId: m.target_chembl_id || '',
          });
        }
      }
    }

    const indications: ChEMBLResult['indications'] = [];
    if (indRes.status === 'fulfilled') {
      const iJson = indRes.value as {
        drug_indications?: Array<{ efo_term?: string; mesh_heading?: string; max_phase_for_ind?: number }>;
      };
      for (const ind of iJson.drug_indications ?? []) {
        const term = ind.efo_term || ind.mesh_heading;
        if (term) {
          indications.push({
            efoTerm: term,
            maxPhase: typeof ind.max_phase_for_ind === 'number' ? ind.max_phase_for_ind : null,
          });
        }
      }
    }

    const props = mol.molecule_properties;
    recordDbTelemetry({
      id: 'chembl',
      name: 'ChEMBL (EMBL-EBI)',
      category: 'Bioactivity & Drug Discovery',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${cid} (${mechanisms.length} mechanisms, ${indications.length} indications)`,
    });

    return {
      chemblId: cid,
      prefName: mol.pref_name ?? clean,
      maxPhase: mol.max_phase != null ? Number(mol.max_phase) : null,
      moleculeType: mol.molecule_type ?? null,
      ro5Violations: props?.num_ro5_violations != null ? Number(props.num_ro5_violations) : null,
      alogp: props?.alogp != null ? Number(props.alogp) : null,
      psa: props?.psa != null ? Number(props.psa) : null,
      mechanisms,
      indications,
      status: {
        source: 'ChEMBL (EMBL-EBI)',
        status: 'ok',
        count: 1 + mechanisms.length + indications.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'ChEMBL lookup failed';
    recordDbTelemetry({
      id: 'chembl',
      name: 'ChEMBL (EMBL-EBI)',
      category: 'Bioactivity & Drug Discovery',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      chemblId: null,
      prefName: null,
      maxPhase: null,
      moleculeType: null,
      ro5Violations: null,
      alogp: null,
      psa: null,
      mechanisms: [],
      indications: [],
      status: { source: 'ChEMBL (EMBL-EBI)', status: 'error', count: 0, message: msg, checkedAt },
    };
  }
}

// --- UniProtKB Human Protein & Target Registry ---
export interface UniProtProteinItem {
  accession: string;
  geneSymbol: string;
  proteinName: string;
  functionDescription: string;
  url: string;
}

export async function fetchUniProtTargets(query: string): Promise<{
  proteins: UniProtProteinItem[];
  status: SourceStatus;
}> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = query.trim();
  if (!clean) {
    return {
      proteins: [],
      status: { source: 'UniProtKB (Swiss-Prot)', status: 'unavailable', count: 0, checkedAt },
    };
  }

  try {
    const url = `https://rest.uniprot.org/uniprotkb/search?query=${encodeURIComponent(
      `(${clean}) AND organism_id:9606 AND reviewed:true`
    )}&format=json&size=6`;
    const json = (await fetchJsonWithTimeout(url)) as {
      results?: Array<{
        primaryAccession?: string;
        genes?: Array<{ geneName?: { value?: string } }>;
        proteinDescription?: { recommendedName?: { fullName?: { value?: string } } };
        comments?: Array<{
          commentType?: string;
          texts?: Array<{ value?: string }>;
        }>;
      }>;
    };

    const proteins: UniProtProteinItem[] = (json.results ?? [])
      .filter((r) => r.primaryAccession)
      .map((r) => {
        const acc = String(r.primaryAccession);
        const fnComment = (r.comments ?? []).find((c) => c.commentType === 'FUNCTION');
        return {
          accession: acc,
          geneSymbol: r.genes?.[0]?.geneName?.value || acc,
          proteinName: r.proteinDescription?.recommendedName?.fullName?.value || 'Human Protein',
          functionDescription:
            fnComment?.texts?.[0]?.value || 'Reviewed human Swiss-Prot protein entry.',
          url: `https://www.uniprot.org/uniprotkb/${acc}`,
        };
      });

    recordDbTelemetry({
      id: 'uniprot',
      name: 'UniProtKB (Swiss-Prot)',
      category: 'Protein Sequences & Function',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${proteins.length} human Swiss-Prot entries`,
    });

    return {
      proteins,
      status: {
        source: 'UniProtKB (Swiss-Prot)',
        status: proteins.length > 0 ? 'ok' : 'unavailable',
        count: proteins.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'UniProt lookup failed';
    recordDbTelemetry({
      id: 'uniprot',
      name: 'UniProtKB (Swiss-Prot)',
      category: 'Protein Sequences & Function',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      proteins: [],
      status: { source: 'UniProtKB (Swiss-Prot)', status: 'error', count: 0, message: msg, checkedAt },
    };
  }
}

// --- RCSB Protein Data Bank (Experimental 3D Target Structures) ---
export interface PdbStructureItem {
  pdbId: string;
  title: string;
  method: string;
  resolution: string | null;
  url: string;
}

export async function searchRcsbPdbStructures(query: string): Promise<{
  structures: PdbStructureItem[];
  status: SourceStatus;
}> {
  const checkedAt = new Date().toISOString();
  const t0 = Date.now();
  const clean = query.trim();
  if (!clean) {
    return {
      structures: [],
      status: { source: 'RCSB Protein Data Bank', status: 'unavailable', count: 0, checkedAt },
    };
  }

  try {
    const searchJson = (await postJsonWithTimeout('https://search.rcsb.org/rcsbsearch/v2/query', {
      query: {
        type: 'terminal',
        service: 'full_text',
        parameters: { value: clean },
      },
      return_type: 'entry',
      request_options: { paginate: { start: 0, rows: 4 } },
    })) as { result_set?: Array<{ identifier?: string }> };

    const ids = (searchJson.result_set ?? [])
      .map((r) => r.identifier)
      .filter((id): id is string => Boolean(id));

    const entryResponses = await Promise.allSettled(
      ids.map((id) => fetchJsonWithTimeout(`https://data.rcsb.org/rest/v1/core/entry/${id}`))
    );

    const structures: PdbStructureItem[] = [];
    entryResponses.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        const d = res.value as {
          struct?: { title?: string };
          exptl?: Array<{ method?: string }>;
          rcsb_entry_info?: { resolution_combined?: number[] };
        };
        const pdbId = ids[idx];
        const resVal = d.rcsb_entry_info?.resolution_combined?.[0];
        structures.push({
          pdbId,
          title: d.struct?.title || `PDB Entry ${pdbId}`,
          method: d.exptl?.[0]?.method || 'Experimental',
          resolution: typeof resVal === 'number' ? `${resVal.toFixed(2)} Å` : null,
          url: `https://www.rcsb.org/structure/${pdbId}`,
        });
      }
    });

    recordDbTelemetry({
      id: 'rcsb_pdb',
      name: 'RCSB Protein Data Bank',
      category: '3D Experimental Protein Structures',
      status: 'ok',
      latencyMs: Date.now() - t0,
      lastSuccessAt: checkedAt,
      details: `Operational · ${structures.length} 3D PDB structures matched`,
    });

    return {
      structures,
      status: {
        source: 'RCSB Protein Data Bank',
        status: structures.length > 0 ? 'ok' : 'unavailable',
        count: structures.length,
        checkedAt,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'RCSB PDB lookup failed';
    recordDbTelemetry({
      id: 'rcsb_pdb',
      name: 'RCSB Protein Data Bank',
      category: '3D Experimental Protein Structures',
      status: 'degraded',
      latencyMs: Date.now() - t0,
      lastSuccessAt: null,
      details: msg,
    });
    return {
      structures: [],
      status: {
        source: 'RCSB Protein Data Bank',
        status: 'error',
        count: 0,
        message: msg,
        checkedAt,
      },
    };
  }
}

// --- Live Database Health Check (Cached 3 minutes unless forced) ---
export async function checkLiveDatabaseHealth(force = false): Promise<DatabaseHealthItem[]> {
  if (!force) {
    const cached = getCached<DatabaseHealthItem[]>('db_health_snapshot');
    if (cached) return cached;
  }

  const probes: Array<Promise<unknown>> = [
    searchPubMed('aspirin', 1),
    searchEuropePmc('aspirin', 1),
    verifyDoiWithCrossref('10.1056/NEJMoa1805819'),
    fetchPubChemCompound('aspirin'),
    searchClinicalTrials('aspirin', 1),
    fetchOpenFdaData('aspirin'),
    fetchDailyMedInfo('aspirin'),
    fetchOpenTargetsDisease('Alzheimer disease'),
    fetchChEMBLCompound('aspirin'),
    fetchUniProtTargets('PTGS1'),
    searchRcsbPdbStructures('cyclooxygenase'),
  ];

  await Promise.allSettled(probes);
  const items = listDbTelemetry();
  setCached('db_health_snapshot', items, 3 * 60 * 1000);
  return items;
}
