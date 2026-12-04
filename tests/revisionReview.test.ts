import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { HumanizerResult, RevisionSession } from '../src/types/apotheca.ts';

const tmpDbPath = path.join(
  os.tmpdir(),
  `apotheca-rev-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
);
process.env.APOTHECA_NO_LISTEN = '1';
process.env.APOTHECA_DISABLE_SCHEDULER = '1';
process.env.APOTHECA_DB_PATH = tmpDbPath;

const { app } = await import('../server.ts');
const revMod = await import('../src/utils/revisionReview.ts');

let server: http.Server;
let baseUrl = '';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

function buildSampleHumanizerResult(): HumanizerResult {
  const originalBlocks = [
    '## Clinical Efficacy Summary',
    'Metformin 500 mg twice daily lowered HbA1c by 1.3% (p < 0.001, PMID:32145678).',
    'Furthermore, gastrointestinal tolerability improved with extended-release titration.',
    'In conclusion, metformin remains a cornerstone first-line agent for Type 2 Diabetes.',
  ];
  const revisedBlocks = [
    '## Clinical Efficacy Overview',
    'Twice-daily metformin (500 mg) reduced HbA1c by 1.3% (p < 0.001, PMID:32145678).',
    'Extended-release dose titration markedly improved gastrointestinal tolerability.',
    'Overall, metformin remains the foundational first-line therapy for Type 2 Diabetes.',
  ];
  const separators = ['\n', '\n\n', '\n\n', '\n\n'];

  return {
    sessionId: 'rev_test_session_01',
    style: 'Academic Research',
    action: 'humanize_document',
    originalText: `${originalBlocks[0]}\n${originalBlocks[1]}\n\n${originalBlocks[2]}\n\n${originalBlocks[3]}`,
    revisedText: `${revisedBlocks[0]}\n${revisedBlocks[1]}\n\n${revisedBlocks[2]}\n\n${revisedBlocks[3]}`,
    segments: originalBlocks.map((orig, idx) => ({
      id: `rev_test_session_01_p${idx}`,
      index: idx,
      order: idx,
      originalText: orig,
      revisedText: revisedBlocks[idx],
      rationale: `Clarity refinement for block ${idx + 1}`,
      separatorAfter: separators[idx],
      isHeading: idx === 0,
      flaggedForScientificReview: idx === 1,
      reviewFlagReason: idx === 1 ? 'Verify HbA1c percentage before accepting.' : undefined,
    })),
    qualityReview: {
      grammar: 'Strong',
      clarity: 'Improved',
      readability: 'Academic',
      paragraphCoherence: 'Cohesive',
      terminologyConsistency: 'Preserved',
      academicTone: 'Academic Research',
      repetitionReduction: 'Reduced',
      citationPreservation: 'Preserved PMID:32145678',
      potentialMeaningChanges: 'None',
      invariantTokensTotal: 3,
      invariantTokensPreserved: 3,
      missingInvariantTokens: [],
      flaggedUnclearSegments: [],
      integrityDisclaimer: 'Integrity check passed.',
    },
    processedAt: new Date().toISOString(),
  };
}

describe('Apotheca Intelligence — Paragraph-by-Paragraph Revision Review System', () => {
  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(`${tmpDbPath}${suffix}`)) {
          fs.unlinkSync(`${tmpDbPath}${suffix}`);
        }
      } catch {
        // ignore cleanup
      }
    }
  });

  it('starts every paragraph as PENDING and never silently accepts unreviewed revisions', () => {
    const hr = buildSampleHumanizerResult();
    const session = revMod.createRevisionSession({ result: hr, documentTitle: 'Metformin Review' });

    assert.equal(session.paragraphs.length, 4);
    for (const p of session.paragraphs) {
      assert.equal(p.decision, 'PENDING');
      assert.equal(p.displayedStatus, 'Pending Review');
      assert.equal(p.selectedFinalText, p.originalText);
    }
    assert.equal(session.assembledManuscript, session.originalManuscript);
    const counts = revMod.getRevisionCounts(session.paragraphs);
    assert.deepEqual(counts, {
      total: 4,
      pending: 4,
      accepted: 0,
      rejected: 0,
      reviewed: 0,
      isComplete: false,
    });
  });

  it('1-4 & 7 & 11-14: handles individual Accept/Reject cleanly without affecting other paragraphs or duplicating text', () => {
    const hr = buildSampleHumanizerResult();
    let session = revMod.createRevisionSession({ result: hr });

    // 1. Accept one paragraph (p1)
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p1', 'REVISION_ACCEPTED');
    assert.equal(session.paragraphs[1].decision, 'REVISION_ACCEPTED');
    assert.equal(session.paragraphs[1].displayedStatus, 'Revision Accepted');
    assert.equal(session.paragraphs[1].selectedFinalText, session.paragraphs[1].revisedText);
    // Other paragraphs remain unaffected PENDING with original text
    assert.equal(session.paragraphs[0].decision, 'PENDING');
    assert.equal(session.paragraphs[2].decision, 'PENDING');
    assert.equal(session.paragraphs[3].decision, 'PENDING');

    // Repeated Accept click is idempotent and does not corrupt or bump version unnecessarily
    const beforeRepeat = session;
    const afterRepeat = revMod.applyParagraphDecision(
      session,
      'rev_test_session_01_p1',
      'REVISION_ACCEPTED'
    );
    assert.equal(afterRepeat, beforeRepeat);

    // 2. Reject one paragraph (p2)
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p2', 'REVISION_REJECTED');
    assert.equal(session.paragraphs[2].decision, 'REVISION_REJECTED');
    assert.equal(session.paragraphs[2].displayedStatus, 'Original Retained');
    assert.equal(session.paragraphs[2].selectedFinalText, session.paragraphs[2].originalText);

    // 3 & 4 & 7. Accept multiple & reject multiple in mixed configuration
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p0', 'REVISION_ACCEPTED');
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p3', 'REVISION_REJECTED');

    const counts = revMod.getRevisionCounts(session.paragraphs);
    assert.deepEqual(counts, {
      total: 4,
      pending: 0,
      accepted: 2,
      rejected: 2,
      reviewed: 4,
      isComplete: true,
    });

    // 11 & 12 & 13 & 14. Exact assembled manuscript matches decisions, preserves heading + newline separator, no duplicates/omissions
    const expectedManuscript =
      `${hr.segments[0].revisedText}\n${hr.segments[1].revisedText}\n\n` +
      `${hr.segments[2].originalText}\n\n${hr.segments[3].originalText}`;
    assert.equal(session.assembledManuscript, expectedManuscript);
    // Original manuscript remains untouched
    assert.equal(session.originalManuscript, hr.originalText);
    assert.equal(
      session.assembledManuscript.split(hr.segments[1].revisedText).length - 1,
      1,
      'No duplicate accepted paragraph'
    );
    assert.ok(!session.assembledManuscript.includes(hr.segments[2].revisedText));
    assert.ok(!session.assembledManuscript.includes(hr.segments[1].originalText));
  });

  it('5 & 6: Accept All and Reject All (Keep Original) update entire session and rebuild manuscript immediately', () => {
    const hr = buildSampleHumanizerResult();
    let session = revMod.createRevisionSession({ result: hr });

    // Accept All sets all paragraphs to REVISION_ACCEPTED
    session = revMod.applyBulkRevisionDecision(session, 'REVISION_ACCEPTED', 'all');
    assert.equal(session.paragraphs.every((p) => p.decision === 'REVISION_ACCEPTED'), true);
    assert.equal(session.assembledManuscript, hr.revisedText);
    assert.equal(revMod.getRevisionCounts(session.paragraphs).isComplete, true);

    // Reject All restores original manuscript identically
    session = revMod.applyBulkRevisionDecision(session, 'REVISION_REJECTED', 'all');
    assert.equal(session.paragraphs.every((p) => p.decision === 'REVISION_REJECTED'), true);
    assert.equal(session.assembledManuscript, session.originalManuscript);
    assert.equal(revMod.getRevisionCounts(session.paragraphs).rejected, 4);
  });

  it('10: maintains decision bindings by stable ID and preserves document order when view is reordered or filtered', () => {
    const hr = buildSampleHumanizerResult();
    let session = revMod.createRevisionSession({ result: hr });

    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p2', 'REVISION_ACCEPTED');
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p0', 'REVISION_REJECTED');

    // View reordered (reverse_order + pending_first)
    const reversedView = revMod.getVisibleParagraphs(session.paragraphs, 'all', 'reverse_order');
    assert.equal(reversedView[0].id, 'rev_test_session_01_p3');
    assert.equal(reversedView[3].id, 'rev_test_session_01_p0');

    // User acts on the paragraph shown at index 0 of the reordered UI list (which is canonical p3!)
    const targetIdFromReorderedCard = reversedView[0].id;
    session = revMod.applyParagraphDecision(session, targetIdFromReorderedCard, 'REVISION_ACCEPTED');

    // Even if paragraphs array inside session were stored out of order, assembly uses canonical `order`
    const shuffledSession: RevisionSession = {
      ...session,
      paragraphs: [...session.paragraphs].reverse(),
    };
    const assembled = revMod.assembleFinalManuscript(shuffledSession);
    const expected =
      `${hr.segments[0].originalText}\n${hr.segments[1].originalText}\n\n` +
      `${hr.segments[2].revisedText}\n\n${hr.segments[3].revisedText}`;
    assert.equal(assembled, expected);

    // Filtering shows only matching items, yet Accept All still updates ALL paragraphs in session
    const pendingFiltered = revMod.getVisibleParagraphs(
      session.paragraphs,
      'pending',
      'document_order'
    );
    assert.equal(pendingFiltered.length, 1);
    assert.equal(pendingFiltered[0].id, 'rev_test_session_01_p1');

    const afterBulk = revMod.applyBulkRevisionDecision(session, 'REVISION_ACCEPTED', 'all');
    assert.equal(revMod.getRevisionCounts(afterBulk.paragraphs).accepted, 4);
  });

  it('handles selection-mode (humanize_selection) prefix/suffix splicing accurately across Accept/Reject', () => {
    const fullDoc = 'Intro sentence kept verbatim.\n\nOld selected middle sentence.\n\nClosing sentence kept verbatim.';
    const selectionOriginal = 'Old selected middle sentence.';
    const prefix = 'Intro sentence kept verbatim.\n\n';
    const suffix = '\n\nClosing sentence kept verbatim.';

    const hr: HumanizerResult = {
      ...buildSampleHumanizerResult(),
      sessionId: 'rev_sel_01',
      action: 'humanize_selection',
      originalText: selectionOriginal,
      revisedText: 'Polished selected middle sentence.',
      segments: [
        {
          id: 'rev_sel_01_p0',
          index: 0,
          order: 0,
          originalText: selectionOriginal,
          revisedText: 'Polished selected middle sentence.',
          rationale: 'Clearer phrasing',
          separatorAfter: '\n\n',
          isHeading: false,
          flaggedForScientificReview: false,
        },
      ],
    };

    let session = revMod.createRevisionSession({
      result: hr,
      originalManuscript: fullDoc,
      prefixText: prefix,
      suffixText: suffix,
    });
    assert.equal(session.assembledManuscript, fullDoc);

    session = revMod.applyParagraphDecision(session, 'rev_sel_01_p0', 'REVISION_ACCEPTED');
    assert.equal(
      session.assembledManuscript,
      'Intro sentence kept verbatim.\n\nPolished selected middle sentence.\n\nClosing sentence kept verbatim.'
    );

    session = revMod.applyParagraphDecision(session, 'rev_sel_01_p0', 'REVISION_REJECTED');
    assert.equal(session.assembledManuscript, fullDoc);
  });

  it('8 & 9: persists sessions to localStorage + legacy migration and survives simulated page refresh', () => {
    const storage = createMemoryStorage();
    const hr = buildSampleHumanizerResult();
    let session = revMod.createRevisionSession({ result: hr, documentTitle: 'Reload Test Draft' });
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p1', 'REVISION_ACCEPTED');
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p3', 'REVISION_REJECTED');

    assert.equal(revMod.saveRevisionSessionToStorage(session, 'guest', storage), true);

    // Simulate browser page refresh by loading from storage cleanly
    const restored = revMod.loadActiveRevisionSessionFromStorage('guest', storage);
    assert.ok(restored);
    assert.equal(restored.id, session.id);
    assert.equal(restored.paragraphs[1].decision, 'REVISION_ACCEPTED');
    assert.equal(restored.paragraphs[3].decision, 'REVISION_REJECTED');
    assert.equal(restored.paragraphs[0].decision, 'PENDING');
    assert.equal(restored.assembledManuscript, session.assembledManuscript);

    // Verify legacy storage migration preserves decisions without silently accepting pending items
    const legacyStorage = createMemoryStorage();
    legacyStorage.setItem(
      'apotheca_humanizer_state',
      JSON.stringify({
        result: hr,
        documentTitle: 'Legacy Session',
        segmentDecisions: {
          rev_test_session_01_p0: 'accepted',
        },
      })
    );
    const migratedOk = revMod.migrateLegacyRevisionStorage('guest', legacyStorage);
    assert.equal(migratedOk, true);
    const migrated = revMod.loadActiveRevisionSessionFromStorage('guest', legacyStorage);
    assert.ok(migrated);
    assert.equal(migrated.paragraphs[0].decision, 'REVISION_ACCEPTED');
    assert.equal(migrated.paragraphs[1].decision, 'PENDING');
  });

  it('8, 9 & 15: synchronizes SQLite backend (/api/humanizer/sessions & /export), isolates users, and rejects errors honestly', async () => {
    // Register two users
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'rev.alice@pharma.org',
        password: 'StrongPassword123!',
        displayName: 'Dr. Alice',
        role: 'researcher',
      }),
    });
    assert.equal(regA.status, 201);
    const tokenA = ((await regA.json()) as { token: string }).token;

    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'rev.bob@pharma.org',
        password: 'StrongPassword456!',
        displayName: 'Dr. Bob',
        role: 'researcher',
      }),
    });
    assert.equal(regB.status, 201);
    const tokenB = ((await regB.json()) as { token: string }).token;

    const hr = buildSampleHumanizerResult();
    let session = revMod.createRevisionSession({ result: hr, documentTitle: 'SQLite Persistence Dossier' });
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p0', 'REVISION_ACCEPTED');
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p2', 'REVISION_REJECTED');

    // Save to backend
    const putRes = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ session }),
    });
    assert.equal(putRes.status, 200);
    const putJson = (await putRes.json()) as { ok: boolean; session: RevisionSession };
    assert.equal(putJson.ok, true);

    // Updating same session updates record cleanly instead of creating duplicates
    session = revMod.applyParagraphDecision(session, 'rev_test_session_01_p1', 'REVISION_ACCEPTED');
    const putRes2 = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ session }),
    });
    assert.equal(putRes2.status, 200);

    const listRes = await fetch(`${baseUrl}/api/humanizer/sessions`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as { sessions: Array<{ id: string }> };
    assert.equal(listJson.sessions.filter((s) => s.id === session.id).length, 1);

    // Reopen session & verify exact decisions persisted
    const getRes = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as { session: RevisionSession };
    assert.equal(getJson.session.paragraphs[0].decision, 'REVISION_ACCEPTED');
    assert.equal(getJson.session.paragraphs[1].decision, 'REVISION_ACCEPTED');
    assert.equal(getJson.session.paragraphs[2].decision, 'REVISION_REJECTED');
    assert.equal(getJson.session.paragraphs[3].decision, 'PENDING');
    assert.equal(getJson.session.assembledManuscript, session.assembledManuscript);

    // 15. Cross-user unauthorized read/overwrite returns real errors (404 / 403), never fake ok:true
    const bobGet = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(bobGet.status, 404);

    const bobPut = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ session }),
    });
    assert.equal(bobPut.status, 403);
    const bobPutJson = (await bobPut.json()) as { ok?: boolean; error?: string };
    assert.notEqual(bobPutJson.ok, true);
    assert.ok(bobPutJson.error);

    // Malformed decision value rejected cleanly with 400
    const badDecisionRes = await fetch(`${baseUrl}/api/humanizer/sessions/${session.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        session: {
          ...session,
          paragraphs: [{ ...session.paragraphs[0], decision: 'INVALID_STATE' }],
        },
      }),
    });
    assert.equal(badDecisionRes.status, 400);

    // Export Final Manuscript works in PDF, DOCX, and Markdown
    const pdfRes = await fetch(`${baseUrl}/api/humanizer/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: session.documentTitle,
        text: session.assembledManuscript,
        style: session.style,
        format: 'pdf',
        acceptedCount: 2,
        rejectedCount: 1,
      }),
    });
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    const docxRes = await fetch(`${baseUrl}/api/humanizer/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: session.documentTitle,
        text: session.assembledManuscript,
        style: session.style,
        format: 'docx',
      }),
    });
    assert.equal(docxRes.status, 200);
    const docxBuf = Buffer.from(await docxRes.arrayBuffer());
    assert.equal(docxBuf.subarray(0, 2).toString('ascii'), 'PK');

    // Empty export rejected cleanly with 400
    const badExport = await fetch(`${baseUrl}/api/humanizer/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: 'Empty', text: '   ', format: 'pdf' }),
    });
    assert.equal(badExport.status, 400);
  });
});
