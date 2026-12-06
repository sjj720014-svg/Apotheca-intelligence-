import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  CitationStyle,
  GeminiModelMode,
  GeneratedReport,
  HumanizerStyle,
  MonitorFrequency,
  ResearchMonitor,
  ResearchProject,
  UserPreferences,
  UserProfile,
  WorkingMode,
} from '../types/apotheca.ts';

const VALID_ID_RE = /^[a-zA-Z0-9_-]+$/;
const VALID_ROLES: UserProfile['role'][] = ['researcher', 'clinician', 'educator'];
const VALID_MODES: WorkingMode[] = ['research', 'discovery', 'clinical', 'academic'];
const VALID_MODELS: GeminiModelMode[] = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
];
const VALID_CITATION_STYLES: CitationStyle[] = ['Vancouver', 'APA'];
const VALID_WRITING_STYLES: HumanizerStyle[] = [
  'Academic Research',
  'Professional Scientific',
  'University Student',
  'Clinical Research',
  'Simple Educational',
  'Formal Technical',
];

const MAX_FIRESTORE_JSON_BYTES = 850_000;

export function toSafeFirestoreId(raw: string, fallback = 'default'): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned.length > 0 && VALID_ID_RE.test(cleaned) ? cleaned : fallback;
}

function clampString(value: unknown, maxLen: number, fallback: string): string {
  const str = typeof value === 'string' ? value.trim() : '';
  if (!str) return fallback.slice(0, maxLen);
  return str.slice(0, maxLen);
}

function clampOptionalString(value: unknown, maxLen: number): string {
  const str = typeof value === 'string' ? value.trim() : '';
  return str.slice(0, maxLen);
}

function sanitizeForFirestore<T>(value: T, depth = 0): T {
  if (depth > 14) return null as unknown as T;
  if (value === null || value === undefined) return null as unknown as T;
  if (typeof value === 'string') {
    return (value.length > 100_000 ? value.slice(0, 100_000) : value) as unknown as T;
  }
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 200)
      .map((item) => sanitizeForFirestore(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      out[k] = sanitizeForFirestore(v, depth + 1);
    }
    return out as unknown as T;
  }
  return null as unknown as T;
}

function ensureWithinDocBudget(data: Record<string, unknown>): Record<string, unknown> {
  const serialized = JSON.stringify(data);
  if (serialized.length <= MAX_FIRESTORE_JSON_BYTES) return data;

  const trimmed = { ...data };
  if ('drugStructure' in trimmed && trimmed.drugStructure && typeof trimmed.drugStructure === 'object') {
    const ds = { ...(trimmed.drugStructure as Record<string, unknown>) };
    if (Array.isArray(ds.atoms) && ds.atoms.length > 120) ds.atoms = ds.atoms.slice(0, 120);
    if (Array.isArray(ds.bonds) && ds.bonds.length > 120) ds.bonds = ds.bonds.slice(0, 120);
    trimmed.drugStructure = ds;
  }
  if (JSON.stringify(trimmed).length <= MAX_FIRESTORE_JSON_BYTES) return trimmed;

  if ('evidenceComparison' in trimmed && trimmed.evidenceComparison && typeof trimmed.evidenceComparison === 'object') {
    const ec = { ...(trimmed.evidenceComparison as Record<string, unknown>) };
    if (Array.isArray(ec.studies) && ec.studies.length > 20) ec.studies = ec.studies.slice(0, 20);
    trimmed.evidenceComparison = ec;
  }
  if (JSON.stringify(trimmed).length <= MAX_FIRESTORE_JSON_BYTES) return trimmed;

  return {
    summaryOnly: true,
    executiveSummary:
      typeof data.executiveSummary === 'string' ? data.executiveSummary.slice(0, 12000) : '',
  };
}

function timestampToIso(value: unknown, fallback?: string): string {
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as Timestamp).toDate === 'function') {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) return value;
  return fallback || new Date().toISOString();
}

function requireVerifiedUid(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  if (!VALID_ID_RE.test(user.uid)) return null;
  return user.uid;
}

export function defaultUserPreferences(): UserPreferences {
  return {
    defaultMode: 'research',
    defaultModelMode: 'gemini-3.1-flash-lite',
    defaultCitationStyle: 'Vancouver',
    defaultLanguage: 'English',
    darkMode: false,
    humanizerEnabled: true,
    preferredWritingStyle: 'Academic Research',
    autoScientificVerification: true,
    autoReferenceVerification: true,
    showOriginalVsRevised: true,
  };
}

function normalizePreferences(raw: Partial<UserPreferences>): UserPreferences {
  const defaults = defaultUserPreferences();
  return {
    defaultMode: VALID_MODES.includes(raw.defaultMode as WorkingMode)
      ? (raw.defaultMode as WorkingMode)
      : defaults.defaultMode,
    defaultModelMode: VALID_MODELS.includes(raw.defaultModelMode as GeminiModelMode)
      ? (raw.defaultModelMode as GeminiModelMode)
      : defaults.defaultModelMode,
    defaultCitationStyle: VALID_CITATION_STYLES.includes(raw.defaultCitationStyle as CitationStyle)
      ? (raw.defaultCitationStyle as CitationStyle)
      : defaults.defaultCitationStyle,
    defaultLanguage: clampString(raw.defaultLanguage, 40, defaults.defaultLanguage),
    darkMode: typeof raw.darkMode === 'boolean' ? raw.darkMode : defaults.darkMode,
    humanizerEnabled:
      typeof raw.humanizerEnabled === 'boolean' ? raw.humanizerEnabled : defaults.humanizerEnabled,
    preferredWritingStyle: VALID_WRITING_STYLES.includes(raw.preferredWritingStyle as HumanizerStyle)
      ? (raw.preferredWritingStyle as HumanizerStyle)
      : defaults.preferredWritingStyle,
    autoScientificVerification:
      typeof raw.autoScientificVerification === 'boolean'
        ? raw.autoScientificVerification
        : defaults.autoScientificVerification,
    autoReferenceVerification:
      typeof raw.autoReferenceVerification === 'boolean'
        ? raw.autoReferenceVerification
        : defaults.autoReferenceVerification,
    showOriginalVsRevised:
      typeof raw.showOriginalVsRevised === 'boolean'
        ? raw.showOriginalVsRevised
        : defaults.showOriginalVsRevised,
  };
}

export async function ensureUserProfileDoc(
  firebaseUser: User,
  preferredRole: UserProfile['role'] = 'researcher'
): Promise<UserProfile | null> {
  if (!firebaseUser.emailVerified || !VALID_ID_RE.test(firebaseUser.uid)) {
    return null;
  }
  const uid = firebaseUser.uid;
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  const safeEmail = clampString(firebaseUser.email, 254, `${uid}@researcher.local`);
  const safeDisplayName = clampString(
    firebaseUser.displayName || safeEmail.split('@')[0],
    120,
    'Researcher'
  );
  const safeRole = VALID_ROLES.includes(preferredRole) ? preferredRole : 'researcher';

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(userRef, {
        uid,
        email: safeEmail,
        displayName: safeDisplayName,
        role: safeRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
    return {
      id: uid,
      email: safeEmail,
      displayName: safeDisplayName,
      role: safeRole,
      createdAt: new Date().toISOString(),
    };
  }

  const data = existingSnap.data();
  const resolvedRole = VALID_ROLES.includes(data.role) ? (data.role as UserProfile['role']) : safeRole;
  if (data.displayName !== safeDisplayName || data.email !== safeEmail) {
    try {
      await updateDoc(userRef, {
        email: safeEmail,
        displayName: safeDisplayName,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  return {
    id: uid,
    email: typeof data.email === 'string' ? data.email : safeEmail,
    displayName: typeof data.displayName === 'string' ? data.displayName : safeDisplayName,
    role: resolvedRole,
    createdAt: timestampToIso(data.createdAt),
  };
}

export async function loadPreferencesFromFirestore(): Promise<UserPreferences | null> {
  const uid = requireVerifiedUid();
  if (!uid) return null;
  const path = `users/${uid}/preferences/default`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'preferences', 'default'));
    if (!snap.exists()) return null;
    return normalizePreferences(snap.data() as Partial<UserPreferences>);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function savePreferencesToFirestore(prefs: UserPreferences): Promise<UserPreferences> {
  const uid = requireVerifiedUid();
  if (!uid) return normalizePreferences(prefs);

  const normalized = normalizePreferences(prefs);
  const path = `users/${uid}/preferences/default`;
  const prefRef = doc(db, 'users', uid, 'preferences', 'default');

  let existingSnap;
  try {
    existingSnap = await getDoc(prefRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(prefRef, {
        ownerId: uid,
        ...normalized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(prefRef, {
        ...normalized,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }

  return normalized;
}

export async function loadProjectsFromFirestore(): Promise<ResearchProject[]> {
  const uid = requireVerifiedUid();
  if (!uid) return [];
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const items: ResearchProject[] = [];
    for (const d of snap.docs) {
      const raw = d.data();
      items.push({
        id: typeof raw.id === 'string' ? raw.id : d.id,
        title: typeof raw.title === 'string' ? raw.title : 'Research Dossier',
        query: typeof raw.query === 'string' ? raw.query : '',
        medication: typeof raw.medication === 'string' ? raw.medication : 'None',
        disease: typeof raw.disease === 'string' ? raw.disease : 'Unspecified',
        drugClass: typeof raw.drugClass === 'string' ? raw.drugClass : 'Unspecified',
        version: typeof raw.version === 'number' ? raw.version : 1,
        lastVerifiedAt: typeof raw.lastVerifiedAt === 'string' ? raw.lastVerifiedAt : new Date().toISOString(),
        createdAt: timestampToIso(raw.createdAt),
        updatedAt: timestampToIso(raw.updatedAt),
        data: (raw.data || {}) as ResearchProject['data'],
      });
    }
    return items.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncProjectToFirestore(project: ResearchProject): Promise<void> {
  const uid = requireVerifiedUid();
  if (!uid) return;

  const projectId = toSafeFirestoreId(project.id, `proj_${Date.now()}`);
  const path = `users/${uid}/projects/${projectId}`;
  const projRef = doc(db, 'users', uid, 'projects', projectId);

  const sanitizedData = ensureWithinDocBudget(
    sanitizeForFirestore((project.data || {}) as unknown as Record<string, unknown>)
  );

  const payload = {
    title: clampString(project.title, 240, 'Pharmaceutical Research'),
    query: clampString(project.query, 2000, 'Pharmaceutical Inquiry'),
    medication: clampString(project.medication, 200, 'Unspecified'),
    disease: clampString(project.disease, 240, 'Unspecified'),
    drugClass: clampString(project.drugClass, 240, 'Unspecified'),
    version: Math.min(10000, Math.max(1, Math.trunc(project.version || 1))),
    lastVerifiedAt: clampString(project.lastVerifiedAt, 64, new Date().toISOString()),
    data: sanitizedData,
  };

  let existingSnap;
  try {
    existingSnap = await getDoc(projRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(projRef, {
        id: projectId,
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(projRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function deleteProjectFromFirestore(projectIdRaw: string): Promise<void> {
  const uid = requireVerifiedUid();
  if (!uid) return;
  const projectId = toSafeFirestoreId(projectIdRaw);
  const path = `users/${uid}/projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', projectId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function mapMonitorTargetToRule(
  targetType: ResearchMonitor['targetType']
): 'medication' | 'disease' | 'drug_class' | 'clinical_trial_topic' {
  if (targetType === 'medication' || targetType === 'disease' || targetType === 'drug_class') {
    return targetType;
  }
  if (targetType === 'clinical_trial') return 'clinical_trial_topic';
  return 'disease';
}

function mapMonitorStatusToRule(
  status: ResearchMonitor['lastStatus']
): 'ok' | 'error' | 'never_run' {
  if (status === 'success' || status === 'partial') return 'ok';
  if (status === 'failed') return 'error';
  return 'never_run';
}

function mapRuleStatusToMonitor(status: unknown): ResearchMonitor['lastStatus'] {
  if (status === 'ok') return 'success';
  if (status === 'error') return 'failed';
  return 'never_run';
}

export async function loadMonitorsFromFirestore(): Promise<ResearchMonitor[]> {
  const uid = requireVerifiedUid();
  if (!uid) return [];
  const path = `users/${uid}/monitors`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data();
      const targetTypeRaw = raw.targetType;
      const mappedType: ResearchMonitor['targetType'] =
        targetTypeRaw === 'clinical_trial_topic'
          ? 'clinical_trial'
          : targetTypeRaw === 'medication' ||
              targetTypeRaw === 'disease' ||
              targetTypeRaw === 'drug_class'
            ? targetTypeRaw
            : 'medication';
      const freqRaw = raw.frequency;
      const frequency: MonitorFrequency =
        freqRaw === 'daily' || freqRaw === 'weekly' || freqRaw === 'monthly' ? freqRaw : 'weekly';
      return {
        id: typeof raw.id === 'string' ? raw.id : d.id,
        targetName: typeof raw.targetName === 'string' ? raw.targetName : 'Research Monitor',
        targetType: mappedType,
        query: typeof raw.query === 'string' ? raw.query : '',
        frequency,
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
        createdAt: timestampToIso(raw.createdAt),
        lastCheckedAt: null,
        lastSuccessfulUpdateAt: null,
        nextRunAt: null,
        lastStatus: mapRuleStatusToMonitor(raw.lastStatus),
        lastError: null,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncMonitorToFirestore(monitor: ResearchMonitor): Promise<void> {
  const uid = requireVerifiedUid();
  if (!uid) return;
  const monitorId = toSafeFirestoreId(monitor.id, `mon_${Date.now()}`);
  const path = `users/${uid}/monitors/${monitorId}`;
  const monRef = doc(db, 'users', uid, 'monitors', monitorId);

  const frequency: MonitorFrequency =
    monitor.frequency === 'daily' || monitor.frequency === 'weekly' || monitor.frequency === 'monthly'
      ? monitor.frequency
      : 'weekly';

  const payload = {
    targetName: clampString(monitor.targetName, 240, 'Target'),
    targetType: mapMonitorTargetToRule(monitor.targetType),
    query: clampString(monitor.query, 500, monitor.targetName || 'Research monitor'),
    frequency,
    enabled: Boolean(monitor.enabled),
    lastStatus: mapMonitorStatusToRule(monitor.lastStatus),
  };

  let existingSnap;
  try {
    existingSnap = await getDoc(monRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(monRef, {
        id: monitorId,
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(monRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function deleteMonitorFromFirestore(monitorIdRaw: string): Promise<void> {
  const uid = requireVerifiedUid();
  if (!uid) return;
  const monitorId = toSafeFirestoreId(monitorIdRaw);
  const path = `users/${uid}/monitors/${monitorId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'monitors', monitorId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadReportsFromFirestore(): Promise<GeneratedReport[]> {
  const uid = requireVerifiedUid();
  if (!uid) return [];
  const path = `users/${uid}/reports`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const raw = d.data();
        const sections = (raw.sections || {}) as GeneratedReport['sections'] & {
          _meta?: {
            config?: GeneratedReport['config'];
            evidenceTable?: GeneratedReport['evidenceTable'];
            analoguesTable?: GeneratedReport['analoguesTable'];
          };
        };
        const meta = sections._meta;
        const citationStyle: CitationStyle = raw.citationStyle === 'APA' ? 'APA' : 'Vancouver';
        return {
          id: typeof raw.id === 'string' ? raw.id : d.id,
          projectId: typeof raw.projectId === 'string' ? raw.projectId : '',
          title: typeof raw.title === 'string' ? raw.title : 'Scientific Report',
          subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : '',
          config: meta?.config || {
            style: 'Detailed pharmaceutical report',
            length: 'Standard',
            depth: 'Graduate / PharmD',
            citationStyle,
            language: typeof raw.language === 'string' ? raw.language : 'English',
          },
          createdAt: timestampToIso(raw.createdAt),
          lastVerifiedAt: timestampToIso(raw.updatedAt),
          keywords: Array.isArray(raw.keywords) ? (raw.keywords as string[]) : [],
          sections,
          evidenceTable: meta?.evidenceTable || [],
          analoguesTable: meta?.analoguesTable || [],
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function syncReportToFirestore(report: GeneratedReport): Promise<void> {
  const uid = requireVerifiedUid();
  if (!uid) return;
  const reportId = toSafeFirestoreId(report.id, `rep_${Date.now()}`);
  const path = `users/${uid}/reports/${reportId}`;
  const repRef = doc(db, 'users', uid, 'reports', reportId);

  const keywords = (Array.isArray(report.keywords) ? report.keywords : [])
    .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
    .slice(0, 30)
    .map((k) => k.trim().slice(0, 120));

  const citationStyle: CitationStyle =
    report.config?.citationStyle === 'APA' ? 'APA' : 'Vancouver';

  const sectionsWithMeta = ensureWithinDocBudget(
    sanitizeForFirestore({
      ...(report.sections || {}),
      _meta: {
        config: report.config,
        evidenceTable: (report.evidenceTable || []).slice(0, 20),
        analoguesTable: (report.analoguesTable || []).slice(0, 15),
      },
    }) as Record<string, unknown>
  );

  const payload = {
    projectId: clampOptionalString(report.projectId, 128),
    title: clampString(report.title, 240, 'Scientific Dossier'),
    subtitle: clampOptionalString(report.subtitle, 400),
    citationStyle,
    language: clampString(report.config?.language, 40, 'English'),
    keywords,
    sections: sectionsWithMeta,
  };

  let existingSnap;
  try {
    existingSnap = await getDoc(repRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(repRef, {
        id: reportId,
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(repRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}
