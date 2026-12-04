import type {
  HumanizerAction,
  HumanizerResult,
  HumanizerStyle,
  RevisionDecision,
  RevisionDisplayedStatus,
  RevisionParagraph,
  RevisionSession,
  RevisionSessionSummary,
} from '../types/apotheca.ts';

export interface StructuredParagraphBlock {
  text: string;
  separatorAfter: string;
  isHeading: boolean;
}

export interface RevisionCounts {
  total: number;
  pending: number;
  accepted: number;
  rejected: number;
  reviewed: number;
  isComplete: boolean;
}

export type RevisionFilterMode = 'all' | 'pending' | 'accepted' | 'rejected' | 'flagged';
export type RevisionSortMode = 'document_order' | 'pending_first' | 'reverse_order';

const ACTIVE_SESSION_STORAGE_PREFIX = 'apotheca_humanizer_active_session_v2_';
const SESSIONS_MAP_STORAGE_PREFIX = 'apotheca_humanizer_sessions_v2_';
const CONSUMED_SEED_PREFIX = 'apotheca_humanizer_seed_v2_';

export function isHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^#{1,6}\s+\S/.test(trimmed)) return true;
  if (
    trimmed.length <= 90 &&
    !trimmed.endsWith('.') &&
    !trimmed.endsWith(';') &&
    !/\n/.test(trimmed) &&
    (/^(\d+(\.\d+)*|[A-Z]|[IVX]+)\.\s+[A-Z]/.test(trimmed) ||
      /^(Abstract|Introduction|Background|Methods|Methodology|Results|Discussion|Conclusion|Conclusions|References|Limitations|Clinical Implications)\b:?$/i.test(
        trimmed
      ))
  ) {
    return true;
  }
  return false;
}

/**
 * Splits a manuscript into structural blocks while preserving exact blank-line
 * separators and separating markdown/section headings from body paragraphs.
 * Guarantees lossless reconstruction of normalized source text.
 */
export function splitParagraphsPreservingStructure(
  sourceText: string
): StructuredParagraphBlock[] {
  const normalized = sourceText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const rawTokens = normalized.split(/(\n[ \t]*\n+)/);
  const rawBlocks: Array<{ text: string; separatorAfter: string }> = [];

  for (let i = 0; i < rawTokens.length; i += 2) {
    const chunk = (rawTokens[i] ?? '').trim();
    const sep = rawTokens[i + 1] ?? '\n\n';
    if (!chunk) continue;
    rawBlocks.push({ text: chunk, separatorAfter: sep });
  }

  const finalBlocks: StructuredParagraphBlock[] = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const blk = rawBlocks[i];
    const headingSplitMatch = blk.text.match(/^(#{1,6}\s+[^\n]+)\n([\s\S]+)$/);
    if (headingSplitMatch) {
      const heading = headingSplitMatch[1].trim();
      const rest = headingSplitMatch[2].trim();
      finalBlocks.push({
        text: heading,
        separatorAfter: '\n',
        isHeading: true,
      });
      if (rest) {
        finalBlocks.push({
          text: rest,
          separatorAfter: i < rawBlocks.length - 1 ? blk.separatorAfter : '\n\n',
          isHeading: isHeadingLine(rest),
        });
      }
      continue;
    }

    finalBlocks.push({
      text: blk.text,
      separatorAfter: i < rawBlocks.length - 1 ? blk.separatorAfter : '\n\n',
      isHeading: isHeadingLine(blk.text),
    });
  }

  return finalBlocks;
}

export function getRevisionDisplayedStatus(decision: RevisionDecision): RevisionDisplayedStatus {
  if (decision === 'REVISION_ACCEPTED') return 'Revision Accepted';
  if (decision === 'REVISION_REJECTED') return 'Original Retained';
  return 'Pending Review';
}

export function getParagraphSelectedText(
  paragraph: Pick<RevisionParagraph, 'decision' | 'originalText' | 'revisedText'>
): string {
  // CRITICAL: PENDING never silently accepts a revision; original text is preserved
  // until the user explicitly chooses Accept Revision.
  if (paragraph.decision === 'REVISION_ACCEPTED') {
    return paragraph.revisedText;
  }
  return paragraph.originalText;
}

export function normalizeRevisionDecision(value: unknown): RevisionDecision {
  if (value === 'REVISION_ACCEPTED' || value === 'accepted') return 'REVISION_ACCEPTED';
  if (value === 'REVISION_REJECTED' || value === 'rejected') return 'REVISION_REJECTED';
  return 'PENDING';
}

export function getRevisionCounts(paragraphs: readonly RevisionParagraph[]): RevisionCounts {
  let pending = 0;
  let accepted = 0;
  let rejected = 0;

  for (const p of paragraphs) {
    if (p.decision === 'REVISION_ACCEPTED') accepted++;
    else if (p.decision === 'REVISION_REJECTED') rejected++;
    else pending++;
  }

  const total = paragraphs.length;
  return {
    total,
    pending,
    accepted,
    rejected,
    reviewed: accepted + rejected,
    isComplete: total > 0 && pending === 0,
  };
}

/**
 * Deterministically assembles the final manuscript in canonical document order (`order`),
 * deduplicating paragraph IDs, choosing text strictly by `decision`, preserving headings
 * and structural separators, and splicing prefix/suffix context when in selection mode.
 */
export function assembleFinalManuscript(
  session: Pick<RevisionSession, 'paragraphs' | 'prefixText' | 'suffixText'>
): string {
  const ordered = [...session.paragraphs].sort((a, b) => a.order - b.order);
  const seenIds = new Set<string>();
  const uniqueOrdered: RevisionParagraph[] = [];

  for (const p of ordered) {
    if (!p || !p.id || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    uniqueOrdered.push(p);
  }

  let body = '';
  for (let i = 0; i < uniqueOrdered.length; i++) {
    const p = uniqueOrdered[i];
    const selected = getParagraphSelectedText(p);
    body += selected;
    if (i < uniqueOrdered.length - 1) {
      body += p.separatorAfter && p.separatorAfter.length > 0 ? p.separatorAfter : '\n\n';
    }
  }

  const prefix = session.prefixText ?? '';
  const suffix = session.suffixText ?? '';
  if (prefix || suffix) {
    return `${prefix}${body}${suffix}`;
  }
  return body;
}

export function createRevisionSession(params: {
  result: HumanizerResult;
  documentTitle?: string;
  originalManuscript?: string;
  prefixText?: string;
  suffixText?: string;
  initialDecision?: RevisionDecision;
}): RevisionSession {
  const now = new Date().toISOString();
  const sessionId =
    params.result.sessionId && params.result.sessionId.trim()
      ? params.result.sessionId.trim()
      : `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const defaultDecision: RevisionDecision = params.initialDecision ?? 'PENDING';
  const seenIds = new Set<string>();

  const paragraphs: RevisionParagraph[] = params.result.segments.map((seg, idx) => {
    const baseId = seg.id && !seenIds.has(seg.id) ? seg.id : `${sessionId}_p${idx}`;
    seenIds.add(baseId);
    const decision = defaultDecision;
    const order = typeof seg.order === 'number' && Number.isFinite(seg.order) ? seg.order : idx;
    const isHeading =
      typeof seg.isHeading === 'boolean' ? seg.isHeading : isHeadingLine(seg.originalText);
    const separatorAfter =
      typeof seg.separatorAfter === 'string' && seg.separatorAfter.length > 0
        ? seg.separatorAfter
        : '\n\n';

    const baseParagraph: RevisionParagraph = {
      id: baseId,
      order,
      originalText: seg.originalText,
      revisedText: seg.revisedText,
      decision,
      displayedStatus: getRevisionDisplayedStatus(decision),
      selectedFinalText: seg.originalText,
      rationale: seg.rationale,
      separatorAfter,
      isHeading,
      flaggedForScientificReview: Boolean(seg.flaggedForScientificReview),
      reviewFlagReason: seg.reviewFlagReason,
      updatedAt: now,
    };

    return {
      ...baseParagraph,
      selectedFinalText: getParagraphSelectedText(baseParagraph),
    };
  });

  const prefixText = params.prefixText ?? '';
  const suffixText = params.suffixText ?? '';
  const originalManuscript =
    params.originalManuscript ??
    (prefixText || suffixText
      ? `${prefixText}${params.result.originalText}${suffixText}`
      : params.result.originalText);

  const session: RevisionSession = {
    id: sessionId,
    documentTitle: params.documentTitle?.trim() || 'Scientific Manuscript Draft',
    style: params.result.style,
    action: params.result.action,
    originalManuscript,
    assembledManuscript: '',
    prefixText,
    suffixText,
    paragraphs,
    qualityReview: params.result.qualityReview,
    createdAt: params.result.processedAt || now,
    updatedAt: now,
    version: 1,
  };

  return {
    ...session,
    assembledManuscript: assembleFinalManuscript(session),
  };
}

export function applyParagraphDecision(
  session: RevisionSession,
  paragraphId: string,
  decision: RevisionDecision
): RevisionSession {
  const normalizedDecision = normalizeRevisionDecision(decision);
  let targetFound = false;
  let changed = false;
  const now = new Date().toISOString();

  const updatedParagraphs = session.paragraphs.map((p) => {
    if (p.id !== paragraphId) return p;
    targetFound = true;
    const expectedText =
      normalizedDecision === 'REVISION_ACCEPTED' ? p.revisedText : p.originalText;
    const expectedStatus = getRevisionDisplayedStatus(normalizedDecision);
    if (
      p.decision === normalizedDecision &&
      p.selectedFinalText === expectedText &&
      p.displayedStatus === expectedStatus
    ) {
      return p;
    }
    changed = true;
    return {
      ...p,
      decision: normalizedDecision,
      displayedStatus: expectedStatus,
      selectedFinalText: expectedText,
      updatedAt: now,
    };
  });

  if (!targetFound || !changed) {
    return session;
  }

  const nextSession: RevisionSession = {
    ...session,
    paragraphs: updatedParagraphs,
    updatedAt: now,
    version: session.version + 1,
  };

  return {
    ...nextSession,
    assembledManuscript: assembleFinalManuscript(nextSession),
  };
}

export function applyBulkRevisionDecision(
  session: RevisionSession,
  decision: RevisionDecision,
  scope: 'all' | 'pending_only' = 'all'
): RevisionSession {
  const normalizedDecision = normalizeRevisionDecision(decision);
  let changed = false;
  const now = new Date().toISOString();

  const updatedParagraphs = session.paragraphs.map((p) => {
    if (scope === 'pending_only' && p.decision !== 'PENDING') {
      return p;
    }
    const expectedText =
      normalizedDecision === 'REVISION_ACCEPTED' ? p.revisedText : p.originalText;
    const expectedStatus = getRevisionDisplayedStatus(normalizedDecision);
    if (
      p.decision === normalizedDecision &&
      p.selectedFinalText === expectedText &&
      p.displayedStatus === expectedStatus
    ) {
      return p;
    }
    changed = true;
    return {
      ...p,
      decision: normalizedDecision,
      displayedStatus: expectedStatus,
      selectedFinalText: expectedText,
      updatedAt: now,
    };
  });

  if (!changed) {
    return session;
  }

  const nextSession: RevisionSession = {
    ...session,
    paragraphs: updatedParagraphs,
    updatedAt: now,
    version: session.version + 1,
  };

  return {
    ...nextSession,
    assembledManuscript: assembleFinalManuscript(nextSession),
  };
}

/**
 * Reconciles a hydrated/loaded RevisionSession so every derived field
 * (`displayedStatus`, `selectedFinalText`, `assembledManuscript`, `order`)
 * is guaranteed mathematically consistent with paragraph decisions.
 */
export function normalizeRevisionSession(raw: RevisionSession): RevisionSession {
  const seen = new Set<string>();
  const paragraphs: RevisionParagraph[] = [];

  for (let i = 0; i < (raw.paragraphs ?? []).length; i++) {
    const p = raw.paragraphs[i];
    if (!p) continue;
    const id = typeof p.id === 'string' && p.id && !seen.has(p.id) ? p.id : `${raw.id}_p${i}`;
    seen.add(id);
    const decision = normalizeRevisionDecision(p.decision);
    const order = typeof p.order === 'number' && Number.isFinite(p.order) ? p.order : i;
    const normalizedP: RevisionParagraph = {
      ...p,
      id,
      order,
      decision,
      displayedStatus: getRevisionDisplayedStatus(decision),
      selectedFinalText: decision === 'REVISION_ACCEPTED' ? p.revisedText : p.originalText,
      separatorAfter:
        typeof p.separatorAfter === 'string' && p.separatorAfter.length > 0
          ? p.separatorAfter
          : '\n\n',
      isHeading:
        typeof p.isHeading === 'boolean' ? p.isHeading : isHeadingLine(p.originalText ?? ''),
      flaggedForScientificReview: Boolean(p.flaggedForScientificReview),
    };
    paragraphs.push(normalizedP);
  }

  paragraphs.sort((a, b) => a.order - b.order);

  const normalized: RevisionSession = {
    ...raw,
    paragraphs,
    prefixText: raw.prefixText ?? '',
    suffixText: raw.suffixText ?? '',
    version: typeof raw.version === 'number' && raw.version >= 1 ? raw.version : 1,
  };

  return {
    ...normalized,
    assembledManuscript: assembleFinalManuscript(normalized),
  };
}

export function getVisibleParagraphs(
  paragraphs: readonly RevisionParagraph[],
  filter: RevisionFilterMode,
  sortMode: RevisionSortMode
): RevisionParagraph[] {
  let list = [...paragraphs];

  if (filter === 'pending') {
    list = list.filter((p) => p.decision === 'PENDING');
  } else if (filter === 'accepted') {
    list = list.filter((p) => p.decision === 'REVISION_ACCEPTED');
  } else if (filter === 'rejected') {
    list = list.filter((p) => p.decision === 'REVISION_REJECTED');
  } else if (filter === 'flagged') {
    list = list.filter((p) => p.flaggedForScientificReview);
  }

  if (sortMode === 'document_order') {
    list.sort((a, b) => a.order - b.order);
  } else if (sortMode === 'reverse_order') {
    list.sort((a, b) => b.order - a.order);
  } else if (sortMode === 'pending_first') {
    list.sort((a, b) => {
      const weight = (d: RevisionDecision) => (d === 'PENDING' ? 0 : 1);
      const diff = weight(a.decision) - weight(b.decision);
      return diff !== 0 ? diff : a.order - b.order;
    });
  }

  return list;
}

export function summarizeRevisionSession(session: RevisionSession): RevisionSessionSummary {
  const counts = getRevisionCounts(session.paragraphs);
  return {
    id: session.id,
    documentTitle: session.documentTitle,
    style: session.style,
    action: session.action,
    totalParagraphs: counts.total,
    acceptedCount: counts.accepted,
    rejectedCount: counts.rejected,
    pendingCount: counts.pending,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    version: session.version,
  };
}

// ============================================================================
// Client Persistence & Migration Helpers (localStorage + SSR/Node Safe)
// ============================================================================

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function saveRevisionSessionToStorage(
  session: RevisionSession,
  scopeKey = 'guest',
  customStorage?: StorageLike
): boolean {
  const storage = resolveStorage(customStorage);
  if (!storage) return false;
  try {
    const mapKey = `${SESSIONS_MAP_STORAGE_PREFIX}${scopeKey}`;
    const activeKey = `${ACTIVE_SESSION_STORAGE_PREFIX}${scopeKey}`;
    const rawMap = storage.getItem(mapKey);
    const parsedMap: Record<string, RevisionSession> = rawMap ? JSON.parse(rawMap) : {};
    parsedMap[session.id] = normalizeRevisionSession(session);

    // Retain newest 15 sessions locally to prevent storage bloat
    const entries = Object.values(parsedMap).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    const trimmedMap: Record<string, RevisionSession> = {};
    for (const item of entries.slice(0, 15)) {
      trimmedMap[item.id] = item;
    }

    storage.setItem(mapKey, JSON.stringify(trimmedMap));
    storage.setItem(activeKey, session.id);
    return true;
  } catch {
    return false;
  }
}

export function loadActiveRevisionSessionFromStorage(
  scopeKey = 'guest',
  customStorage?: StorageLike
): RevisionSession | null {
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  try {
    migrateLegacyRevisionStorage(scopeKey, storage);
    const mapKey = `${SESSIONS_MAP_STORAGE_PREFIX}${scopeKey}`;
    const activeKey = `${ACTIVE_SESSION_STORAGE_PREFIX}${scopeKey}`;
    const activeId = storage.getItem(activeKey);
    const rawMap = storage.getItem(mapKey);
    if (!rawMap) return null;
    const parsedMap = JSON.parse(rawMap) as Record<string, RevisionSession>;
    if (activeId && parsedMap[activeId]) {
      return normalizeRevisionSession(parsedMap[activeId]);
    }
    const latest = Object.values(parsedMap).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    )[0];
    return latest ? normalizeRevisionSession(latest) : null;
  } catch {
    return null;
  }
}

export function loadRevisionSessionByIdFromStorage(
  sessionId: string,
  scopeKey = 'guest',
  customStorage?: StorageLike
): RevisionSession | null {
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  try {
    const rawMap = storage.getItem(`${SESSIONS_MAP_STORAGE_PREFIX}${scopeKey}`);
    if (!rawMap) return null;
    const parsedMap = JSON.parse(rawMap) as Record<string, RevisionSession>;
    return parsedMap[sessionId] ? normalizeRevisionSession(parsedMap[sessionId]) : null;
  } catch {
    return null;
  }
}

export function listRevisionSessionsFromStorage(
  scopeKey = 'guest',
  customStorage?: StorageLike
): RevisionSession[] {
  const storage = resolveStorage(customStorage);
  if (!storage) return [];
  try {
    const rawMap = storage.getItem(`${SESSIONS_MAP_STORAGE_PREFIX}${scopeKey}`);
    if (!rawMap) return [];
    const parsedMap = JSON.parse(rawMap) as Record<string, RevisionSession>;
    return Object.values(parsedMap)
      .map(normalizeRevisionSession)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export function clearActiveRevisionSessionPointer(
  scopeKey = 'guest',
  customStorage?: StorageLike
): void {
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    storage.removeItem(`${ACTIVE_SESSION_STORAGE_PREFIX}${scopeKey}`);
  } catch {
    // ignore storage errors
  }
}

export function removeRevisionSessionFromStorage(
  sessionId: string,
  scopeKey = 'guest',
  customStorage?: StorageLike
): void {
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    const mapKey = `${SESSIONS_MAP_STORAGE_PREFIX}${scopeKey}`;
    const activeKey = `${ACTIVE_SESSION_STORAGE_PREFIX}${scopeKey}`;
    const rawMap = storage.getItem(mapKey);
    if (rawMap) {
      const parsedMap = JSON.parse(rawMap) as Record<string, RevisionSession>;
      delete parsedMap[sessionId];
      storage.setItem(mapKey, JSON.stringify(parsedMap));
    }
    if (storage.getItem(activeKey) === sessionId) {
      storage.removeItem(activeKey);
    }
  } catch {
    // ignore storage errors
  }
}

export function getConsumedSeedSignature(
  scopeKey = 'guest',
  customStorage?: StorageLike
): string | null {
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  try {
    return storage.getItem(`${CONSUMED_SEED_PREFIX}${scopeKey}`);
  } catch {
    return null;
  }
}

export function markSeedSignatureConsumed(
  signature: string,
  scopeKey = 'guest',
  customStorage?: StorageLike
): void {
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    storage.setItem(`${CONSUMED_SEED_PREFIX}${scopeKey}`, signature);
  } catch {
    // ignore
  }
}

/**
 * Safely migrates legacy v1 Humanizer session payloads (`apotheca_humanizer_state`, etc.)
 * into the structured RevisionSession format where unreviewed decisions stay PENDING
 * rather than silently accepted.
 */
export function migrateLegacyRevisionStorage(
  scopeKey = 'guest',
  customStorage?: StorageLike
): boolean {
  const storage = resolveStorage(customStorage);
  if (!storage) return false;
  try {
    const legacyRaw =
      storage.getItem('apotheca_humanizer_state') ||
      storage.getItem('apotheca_revision_session_v1');
    if (!legacyRaw) return false;
    const legacy = JSON.parse(legacyRaw) as {
      result?: HumanizerResult;
      segmentDecisions?: Record<string, unknown>;
      documentTitle?: string;
      style?: HumanizerStyle;
      action?: HumanizerAction;
    };
    if (!legacy?.result || !Array.isArray(legacy.result.segments)) {
      return false;
    }

    let migrated = createRevisionSession({
      result: legacy.result,
      documentTitle: legacy.documentTitle || 'Migrated Revision Session',
      initialDecision: 'PENDING',
    });

    if (legacy.segmentDecisions && typeof legacy.segmentDecisions === 'object') {
      for (const seg of migrated.paragraphs) {
        const rawDec = legacy.segmentDecisions[seg.id];
        if (rawDec === 'accepted' || rawDec === 'REVISION_ACCEPTED') {
          migrated = applyParagraphDecision(migrated, seg.id, 'REVISION_ACCEPTED');
        } else if (rawDec === 'rejected' || rawDec === 'REVISION_REJECTED') {
          migrated = applyParagraphDecision(migrated, seg.id, 'REVISION_REJECTED');
        }
      }
    }

    saveRevisionSessionToStorage(migrated, scopeKey, storage);
    storage.removeItem('apotheca_humanizer_state');
    storage.removeItem('apotheca_revision_session_v1');
    return true;
  } catch {
    return false;
  }
}
