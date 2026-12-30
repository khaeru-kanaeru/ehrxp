import type { User } from 'firebase/auth';
import {
  type QueryConstraint,
  type QueryDocumentSnapshot,
  Timestamp,
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { DEFAULT_PROCESSES, DEFAULT_SETTINGS } from '../data/baseline';
import {
  SAMPLE_EMPLOYEES,
  SAMPLE_EXIT_REQUESTS,
  SAMPLE_TRANSFERS,
  dateOffsetDays,
  dateOffsetMonths,
} from '../data/sampleDatabaseMp';
import type {
  DeptAdminAssignment,
  EmployeeRecord,
  EmployeeSearchMatch,
  EmployeeServerCounts,
  ExitMoveType,
  ExitRequest,
  GenderCode,
  ManpowerMovement,
  ParsedMpInRow,
  PlantConfig,
  PlantSettings,
  ProcessConfig,
  SectionTransfer,
  StatusKey,
  TenureCohort,
  UserAccessContext,
} from '../types';
import { makePeriodKey } from './analytics';
import {
  OperationType,
  db,
  handleFirestoreError,
  withResilientRetry,
} from './firebase';
import {
  type CachedAnalyticsBundle,
  type CachedCoreBundle,
  type CachedTransfersBundle,
  mergeRecordsById,
} from './localQuotaCache';
import {
  buildEmployeeSearchTokens,
  extractPrimaryQueryTokens,
  scoreEmployeeMatch,
} from './searchTokens';

export const PLANT_ID = 'plant_purwakarta';
export const GENERAL_ADMIN_EMAIL = 'khae229@gmail.com';

// Deduplicates concurrent identical Firestore read requests (e.g. StrictMode double-effect or rapid clicks)
const inFlightReads = new Map<string, Promise<unknown>>();
function dedupeInFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightReads.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inFlightReads.delete(key);
  });
  inFlightReads.set(key, p);
  return p;
}

// Once we see any employee doc containing searchTokens, we know the DB is token-indexed
// and can skip expensive 100-doc legacy scans on genuine zero-hit searches.
let hasConfirmedIndexedEmployees = false;

export function sanitizeEmailKey(email: string): string {
  return String(email || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_');
}

let idSeq = 0;

function makeSafeId(prefix: string): string {
  idSeq = (idSeq + 1) % 1000000;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now()}_${idSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function clampStr(val: string, maxLen: number): string {
  return String(val || '').trim().slice(0, maxLen);
}

function padNum(n: number): string {
  return String(n).padStart(3, '0');
}

function normalizeEmpDoc(id: string, raw: Record<string, unknown>): EmployeeRecord {
  const rawGender = raw.gender;
  const gender: GenderCode = rawGender === 'L' || rawGender === 'P' ? rawGender : '';
  return {
    ...(raw as unknown as Omit<EmployeeRecord, 'id'>),
    id,
    gender,
    email: String(raw.email || ''),
    phone: String(raw.phone || ''),
    line: String(raw.line || ''),
    position: String(raw.position || ''),
    notes: String(raw.notes || ''),
  };
}

/**
 * Helper: checks whether an employee is effectively counted as MP Out as of refDateStr.
 */
export function isEffectiveMpOut(
  emp: EmployeeRecord,
  refDateStr: string = new Date().toISOString().slice(0, 10)
): boolean {
  return (
    emp.employmentState === 'exited' &&
    Boolean(emp.exitDate) &&
    emp.exitDate <= refDateStr
  );
}

/**
 * Helper: checks whether an employee is currently active in headcount as of refDateStr.
 */
export function isCountedActive(
  emp: EmployeeRecord,
  refDateStr: string = new Date().toISOString().slice(0, 10)
): boolean {
  if (emp.employmentState === 'active' || emp.employmentState === 'pending_exit') {
    return true;
  }
  if (emp.employmentState === 'exited' && emp.exitDate && emp.exitDate > refDateStr) {
    return true;
  }
  return false;
}

export async function resolveUserAccess(user: User): Promise<UserAccessContext> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email || !user.emailVerified) {
    return { role: 'unauthorized', departments: [], assignment: null };
  }
  if (email === GENERAL_ADMIN_EMAIL) {
    return { role: 'general_admin', departments: [], assignment: null };
  }

  const key = sanitizeEmailKey(email);
  const path = `plants/${PLANT_ID}/deptAdmins/${key}`;
  return dedupeInFlight(`access:${key}`, async () => {
    try {
      const snap = await withResilientRetry(() =>
        getDoc(doc(db, 'plants', PLANT_ID, 'deptAdmins', key))
      );
      if (snap.exists()) {
        const data = snap.data() as Omit<DeptAdminAssignment, 'id'>;
        if (data.active && Array.isArray(data.departments) && data.departments.length > 0) {
          return {
            role: 'dept_admin',
            departments: data.departments,
            assignment: { ...data, id: snap.id },
          };
        }
      }
      return { role: 'unauthorized', departments: [], assignment: null };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        return { role: 'unauthorized', departments: [], assignment: null };
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

export async function loadOrInitPlant(
  user: User,
  isGeneralAdmin: boolean
): Promise<PlantConfig | null> {
  const path = `plants/${PLANT_ID}`;
  const ref = doc(db, 'plants', PLANT_ID);
  return dedupeInFlight(`plant:${PLANT_ID}`, async () => {
    try {
      const snap = await withResilientRetry(() => getDoc(ref));
      if (snap.exists()) {
        const data = snap.data() as PlantConfig;
        return {
          ...data,
          plantId: PLANT_ID,
          processes:
            Array.isArray(data.processes) && data.processes.length > 0
              ? data.processes
              : DEFAULT_PROCESSES,
          settings: data.settings || DEFAULT_SETTINGS,
          capacityDays: data.capacityDays || {},
        };
      }
      if (!isGeneralAdmin) return null;

      const fresh: PlantConfig = {
        plantId: PLANT_ID,
        ownerId: user.uid,
        plantName: 'Plant Purwakarta',
        baselineSeeded: false,
        processes: DEFAULT_PROCESSES,
        settings: DEFAULT_SETTINGS,
        capacityDays: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await withResilientRetry(() => setDoc(ref, fresh));
      return fresh;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

// ============================================================================
// Server-Side Aggregate Counts (Costs ~1 read unit per 1,000 docs!)
// ============================================================================
export async function getEmployeeCountsServerSide(
  isGeneralAdmin: boolean,
  allowedDepartments: string[]
): Promise<EmployeeServerCounts> {
  const colRef = collection(db, 'plants', PLANT_ID, 'employees');

  const countWithScope = async (
    extra?: QueryConstraint
  ): Promise<number> => {
    if (isGeneralAdmin) {
      const constraints: QueryConstraint[] = [where('plantId', '==', PLANT_ID)];
      if (extra) constraints.push(extra);
      const snap = await getCountFromServer(query(colRef, ...constraints));
      return snap.data().count;
    }

    if (allowedDepartments.length === 0) return 0;
    const chunks: string[][] = [];
    for (let i = 0; i < allowedDepartments.length; i += 30) {
      chunks.push(allowedDepartments.slice(i, i + 30));
    }
    let sum = 0;
    for (const chunk of chunks) {
      const constraints: QueryConstraint[] = [
        where('plantId', '==', PLANT_ID),
        where('process', 'in', chunk),
      ];
      if (extra) constraints.push(extra);
      const snap = await getCountFromServer(query(colRef, ...constraints));
      sum += snap.data().count;
    }
    return sum;
  };

  try {
    const [total, active, pendingExit, exited] = await Promise.all([
      countWithScope(),
      countWithScope(where('employmentState', '==', 'active')),
      countWithScope(where('employmentState', '==', 'pending_exit')),
      countWithScope(where('employmentState', '==', 'exited')),
    ]);
    return { total, active, pendingExit, exited };
  } catch {
    // Fallback if composite count index isn't present yet: return total count only
    try {
      const total = await countWithScope();
      return { total, active: total, pendingExit: 0, exited: 0 };
    } catch {
      return { total: 0, active: 0, pendingExit: 0, exited: 0 };
    }
  }
}

// ============================================================================
// Ultra-Lightweight Core Boot Loader (NO bulk employee downloads on boot!)
// ============================================================================
export async function loadCoreWorkspaceData(
  user: User,
  access: UserAccessContext,
  cachedCore?: CachedCoreBundle | null
): Promise<{
  config: PlantConfig | null;
  counts: EmployeeServerCounts;
  exitRequests: ExitRequest[];
  deptAdmins: DeptAdminAssignment[];
  syncedAt: number;
  usedDelta: boolean;
}> {
  const isGeneral = access.role === 'general_admin';
  const dedupeKey = `core:${isGeneral ? 'all' : access.departments.join(',')}:${cachedCore?.lastSyncedAt || 0}`;

  return dedupeInFlight(dedupeKey, async () => {
    const syncedAt = Date.now();
    const config = await loadOrInitPlant(user, isGeneral);
    if (!config) {
      return {
        config: null,
        counts: { total: 0, active: 0, pendingExit: 0, exited: 0 },
        exitRequests: [],
        deptAdmins: [],
        syncedAt,
        usedDelta: false,
      };
    }

    const exitReqPath = `plants/${PLANT_ID}/exitRequests`;
    const deptAdminsPath = `plants/${PLANT_ID}/deptAdmins`;

    let exitRequests: ExitRequest[] = cachedCore?.exitRequests || [];
    let deptAdmins: DeptAdminAssignment[] = cachedCore?.deptAdmins || [];
    let usedDelta = false;

    const counts = await withResilientRetry(() =>
      getEmployeeCountsServerSide(isGeneral, access.departments)
    );

    const deltaSince =
      cachedCore && cachedCore.lastSyncedAt > 0
        ? Timestamp.fromMillis(Math.max(0, cachedCore.lastSyncedAt - 5000))
        : null;

    if (isGeneral) {
      // Delta-sync exitRequests when we have a previous snapshot (costs 0-2 reads instead of up to 100!)
      let exitSyncedViaDelta = false;
      if (deltaSince && cachedCore && cachedCore.exitRequests.length > 0 && counts.total > 0) {
        try {
          const rDeltaSnap = await withResilientRetry(() =>
            getDocs(
              query(
                collection(db, exitReqPath),
                where('plantId', '==', PLANT_ID),
                where('updatedAt', '>', deltaSince),
                limit(100)
              )
            )
          );
          const deltaReqs = rDeltaSnap.docs.map((d) => ({
            ...(d.data() as Omit<ExitRequest, 'id'>),
            id: d.id,
          }));
          exitRequests = mergeRecordsById(cachedCore.exitRequests, deltaReqs, 200);
          exitSyncedViaDelta = true;
          usedDelta = true;
        } catch {
          // Fallback to bounded list below
        }
      }

      if (!exitSyncedViaDelta) {
        try {
          const rSnap = await withResilientRetry(() =>
            getDocs(
              query(collection(db, exitReqPath), where('plantId', '==', PLANT_ID), limit(100))
            )
          );
          exitRequests = rSnap.docs.map((d) => ({
            ...(d.data() as Omit<ExitRequest, 'id'>),
            id: d.id,
          }));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, exitReqPath);
        }
      }

      // Dept Admins list changes rarely; delta-sync if already cached
      let daSyncedViaDelta = false;
      if (deltaSince && cachedCore && cachedCore.deptAdmins.length > 0) {
        try {
          const daDeltaSnap = await withResilientRetry(() =>
            getDocs(
              query(
                collection(db, deptAdminsPath),
                where('plantId', '==', PLANT_ID),
                where('updatedAt', '>', deltaSince),
                limit(60)
              )
            )
          );
          const deltaAdmins = daDeltaSnap.docs.map((d) => ({
            ...(d.data() as Omit<DeptAdminAssignment, 'id'>),
            id: d.id,
          }));
          deptAdmins = mergeRecordsById(cachedCore.deptAdmins, deltaAdmins, 60);
          daSyncedViaDelta = true;
          usedDelta = true;
        } catch {
          // Fallback below
        }
      }

      if (!daSyncedViaDelta) {
        try {
          const daSnap = await withResilientRetry(() =>
            getDocs(
              query(collection(db, deptAdminsPath), where('plantId', '==', PLANT_ID), limit(60))
            )
          );
          deptAdmins = daSnap.docs.map((d) => ({
            ...(d.data() as Omit<DeptAdminAssignment, 'id'>),
            id: d.id,
          }));
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, deptAdminsPath);
        }
      }
    } else if (access.role === 'dept_admin' && access.departments.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < access.departments.length; i += 30) {
        chunks.push(access.departments.slice(i, i + 30));
      }

      let exitSyncedViaDelta = false;
      if (deltaSince && cachedCore && cachedCore.exitRequests.length > 0 && counts.total > 0) {
        try {
          const reqResults = await Promise.all(
            chunks.map((chunk) =>
              withResilientRetry(() =>
                getDocs(
                  query(
                    collection(db, exitReqPath),
                    where('plantId', '==', PLANT_ID),
                    where('process', 'in', chunk),
                    where('updatedAt', '>', deltaSince),
                    limit(100)
                  )
                )
              )
            )
          );
          const deltaReqs = reqResults.flatMap((snap) =>
            snap.docs.map((d) => ({
              ...(d.data() as Omit<ExitRequest, 'id'>),
              id: d.id,
            }))
          );
          exitRequests = mergeRecordsById(cachedCore.exitRequests, deltaReqs, 200);
          exitSyncedViaDelta = true;
          usedDelta = true;
        } catch {
          // Fallback below
        }
      }

      if (!exitSyncedViaDelta) {
        try {
          const reqResults = await Promise.all(
            chunks.map((chunk) =>
              withResilientRetry(() =>
                getDocs(
                  query(
                    collection(db, exitReqPath),
                    where('plantId', '==', PLANT_ID),
                    where('process', 'in', chunk),
                    limit(100)
                  )
                )
              )
            )
          );
          exitRequests = reqResults.flatMap((snap) =>
            snap.docs.map((d) => ({
              ...(d.data() as Omit<ExitRequest, 'id'>),
              id: d.id,
            }))
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.LIST, exitReqPath);
        }
      }
    }

    return { config, counts, exitRequests, deptAdmins, syncedAt, usedDelta };
  });
}

// ============================================================================
// Server-Side Filtered & Fuzzy Employee Search (Anti-Freeze + Minimal Reads)
// ============================================================================
export interface ServerEmployeeSearchOptions {
  queryText: string;
  deptFilter: string; // 'ALL' or department name
  statusFilter: 'ALL' | StatusKey;
  stateFilter: 'ALL' | 'active' | 'pending_exit' | 'exited';
  pageSize?: number;
  cursorDoc?: QueryDocumentSnapshot | null;
  isGeneralAdmin: boolean;
  allowedDepartments: string[];
}

export interface ServerEmployeeSearchResult {
  matches: EmployeeSearchMatch[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
  docsRead: number;
  usedFallback: boolean;
}

export async function searchEmployeesServerSide(
  opts: ServerEmployeeSearchOptions
): Promise<ServerEmployeeSearchResult> {
  const colRef = collection(db, 'plants', PLANT_ID, 'employees');
  const pageSize = Math.max(5, Math.min(50, opts.pageSize ?? 25));
  const rawQuery = opts.queryText.trim();
  const isDeptScoped = !opts.isGeneralAdmin;

  if (isDeptScoped && opts.allowedDepartments.length === 0) {
    return { matches: [], lastDoc: null, hasMore: false, docsRead: 0, usedFallback: false };
  }

  const passesClientFilters = (emp: EmployeeRecord): boolean => {
    if (isDeptScoped && !opts.allowedDepartments.includes(emp.process)) return false;
    if (opts.deptFilter !== 'ALL' && emp.process !== opts.deptFilter) return false;
    if (opts.statusFilter !== 'ALL' && emp.status !== opts.statusFilter) return false;
    if (opts.stateFilter !== 'ALL' && emp.employmentState !== opts.stateFilter) return false;
    return true;
  };

  let docsRead = 0;
  let usedFallback = false;

  // --- Mode 1: Text Search (Exact + Fuzzy / "Cocok atau Hampir Cocok") ---
  if (rawQuery.length >= 2) {
    const { primary, stem } = extractPrimaryQueryTokens(rawQuery);
    const seen = new Map<string, EmployeeRecord>();

    const runTokenQuery = async (tok: string): Promise<void> => {
      if (!tok || tok.length < 2) return;
      const baseConstraints: QueryConstraint[] = [
        where('plantId', '==', PLANT_ID),
        where('searchTokens', 'array-contains', tok),
        limit(60),
      ];
      if (isDeptScoped) {
        baseConstraints.splice(1, 0, where('process', 'in', opts.allowedDepartments.slice(0, 30)));
      }
      try {
        const snap = await withResilientRetry(() => getDocs(query(colRef, ...baseConstraints)));
        docsRead += snap.size;
        snap.docs.forEach((d) => {
          const emp = normalizeEmpDoc(d.id, d.data());
          if (Array.isArray(emp.searchTokens) && emp.searchTokens.length > 0) {
            hasConfirmedIndexedEmployees = true;
          }
          seen.set(d.id, emp);
        });
      } catch {
        // Fallback without composite filter if index missing (General Admin only; Dept Admin enforces process in)
        if (!isDeptScoped) {
          usedFallback = true;
          const snap = await withResilientRetry(() =>
            getDocs(
              query(
                colRef,
                where('plantId', '==', PLANT_ID),
                where('searchTokens', 'array-contains', tok),
                limit(60)
              )
            )
          );
          docsRead += snap.size;
          snap.docs.forEach((d) => {
            const emp = normalizeEmpDoc(d.id, d.data());
            if (Array.isArray(emp.searchTokens) && emp.searchTokens.length > 0) {
              hasConfirmedIndexedEmployees = true;
            }
            seen.set(d.id, emp);
          });
        }
      }
    };

    // 1. Primary token search (most selective)
    await runTokenQuery(primary);

    // 2. If few results and stem differs (e.g., typo like "marlena" -> stem "mar"), fetch fuzzy candidates!
    if (seen.size < 5 && stem && stem !== primary && stem.length >= 2) {
      await runTokenQuery(stem);
    }

    // 3. Backwards-compatible bounded fallback ONLY when we haven't confirmed token-indexed docs yet
    // (avoids burning 100 read units on every genuine zero-hit typo!)
    if (seen.size === 0 && !hasConfirmedIndexedEmployees) {
      usedFallback = true;
      const legacyConstraints: QueryConstraint[] = [where('plantId', '==', PLANT_ID)];
      if (isDeptScoped) {
        legacyConstraints.push(where('process', 'in', opts.allowedDepartments.slice(0, 30)));
      } else if (opts.deptFilter !== 'ALL') {
        legacyConstraints.push(where('process', '==', opts.deptFilter));
      }
      legacyConstraints.push(limit(50));
      try {
        const snap = await withResilientRetry(() => getDocs(query(colRef, ...legacyConstraints)));
        docsRead += snap.size;
        snap.docs.forEach((d) => {
          const emp = normalizeEmpDoc(d.id, d.data());
          if (Array.isArray(emp.searchTokens) && emp.searchTokens.length > 0) {
            hasConfirmedIndexedEmployees = true;
          }
          seen.set(d.id, emp);
        });
      } catch {
        // ignore
      }
    }

    const scored: EmployeeSearchMatch[] = [];
    seen.forEach((emp) => {
      if (!passesClientFilters(emp)) return;
      const match = scoreEmployeeMatch(emp, rawQuery);
      if (match) scored.push(match);
    });

    scored.sort(
      (a, b) =>
        b.score - a.score ||
        a.employee.name.localeCompare(b.employee.name)
    );

    return {
      matches: scored.slice(0, pageSize),
      lastDoc: null,
      hasMore: false,
      docsRead,
      usedFallback,
    };
  }

  // --- Mode 2: Server-Side Filtered / Paginated Browse (Max 25 docs per page) ---
  const buildFilterConstraints = (includeSecondary: boolean): QueryConstraint[] => {
    const c: QueryConstraint[] = [where('plantId', '==', PLANT_ID)];

    if (isDeptScoped) {
      if (opts.deptFilter !== 'ALL' && opts.allowedDepartments.includes(opts.deptFilter)) {
        c.push(where('process', '==', opts.deptFilter));
      } else {
        c.push(where('process', 'in', opts.allowedDepartments.slice(0, 30)));
      }
    } else if (opts.deptFilter !== 'ALL') {
      c.push(where('process', '==', opts.deptFilter));
    }

    if (includeSecondary) {
      if (opts.statusFilter !== 'ALL') {
        c.push(where('status', '==', opts.statusFilter));
      }
      if (opts.stateFilter !== 'ALL') {
        c.push(where('employmentState', '==', opts.stateFilter));
      }
    }

    if (opts.cursorDoc) {
      c.push(orderBy(documentId()));
      c.push(startAfter(opts.cursorDoc));
    } else {
      c.push(orderBy(documentId()));
    }
    c.push(limit(pageSize + 1));
    return c;
  };

  try {
    const snap = await withResilientRetry(() =>
      getDocs(query(colRef, ...buildFilterConstraints(true)))
    );
    docsRead += snap.size;
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const matches: EmployeeSearchMatch[] = pageDocs
      .map((d) => {
        const emp = normalizeEmpDoc(d.id, d.data());
        if (Array.isArray(emp.searchTokens) && emp.searchTokens.length > 0) {
          hasConfirmedIndexedEmployees = true;
        }
        return emp;
      })
      .filter(passesClientFilters)
      .map((employee) => ({ employee, matchType: 'filter', score: 1 }));

    return {
      matches,
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
      docsRead,
      usedFallback,
    };
  } catch {
    // Graceful fallback if combining multiple `where` filters + orderBy requires a custom index
    usedFallback = true;
    const fallbackConstraints = buildFilterConstraints(false).filter((c) => c.type !== 'orderBy');
    fallbackConstraints[fallbackConstraints.length - 1] = limit(pageSize * 2 + 1);
    const snap = await withResilientRetry(() =>
      getDocs(query(colRef, ...fallbackConstraints))
    );
    docsRead += snap.size;
    const rawDocs = snap.docs;
    const filtered: Array<{ doc: QueryDocumentSnapshot; emp: EmployeeRecord }> = [];
    for (const d of rawDocs) {
      const emp = normalizeEmpDoc(d.id, d.data());
      if (passesClientFilters(emp)) {
        filtered.push({ doc: d, emp });
      }
      if (filtered.length >= pageSize + 1) break;
    }
    const hasMore = filtered.length > pageSize || rawDocs.length > pageSize * 3;
    const pageItems = filtered.slice(0, pageSize);
    return {
      matches: pageItems.map((x) => ({
        employee: x.emp,
        matchType: 'filter',
        score: 1,
      })),
      lastDoc:
        pageItems.length > 0
          ? pageItems[pageItems.length - 1].doc
          : rawDocs.length > 0
            ? rawDocs[rawDocs.length - 1]
            : null,
      hasMore,
      docsRead,
      usedFallback,
    };
  }
}

// ============================================================================
// Targeted Lazy Loaders (Input MP In Arrivals, Recent Transfers, Analytics)
// ============================================================================
export async function loadMonthArrivalsServerSide(
  monthKey: string,
  maxRows = 60
): Promise<EmployeeRecord[]> {
  const path = `plants/${PLANT_ID}/employees`;
  const [yRaw, mRaw] = monthKey.split('-').map(Number);
  if (!yRaw || !mRaw) return [];

  try {
    const snap = await getDocs(
      query(
        collection(db, path),
        where('plantId', '==', PLANT_ID),
        where('joinYear', '==', yRaw),
        where('joinMonth', '==', mRaw),
        limit(maxRows)
      )
    );
    return snap.docs.map((d) => normalizeEmpDoc(d.id, d.data()));
  } catch {
    // Fallback single-field range on joinDate if composite index not built
    try {
      const snap = await getDocs(
        query(
          collection(db, path),
          where('plantId', '==', PLANT_ID),
          where('joinDate', '>=', `${monthKey}-01`),
          where('joinDate', '<=', `${monthKey}-31`),
          limit(maxRows)
        )
      );
      return snap.docs.map((d) => normalizeEmpDoc(d.id, d.data()));
    } catch {
      return [];
    }
  }
}

export async function loadRecentTransfersServerSide(
  maxRows = 40,
  cached?: CachedTransfersBundle | null
): Promise<{ rows: SectionTransfer[]; syncedAt: number; usedDelta: boolean }> {
  const path = `plants/${PLANT_ID}/transfers`;
  const syncedAt = Date.now();

  if (cached && cached.lastSyncedAt > 0 && cached.rows.length > 0) {
    try {
      const since = Timestamp.fromMillis(Math.max(0, cached.lastSyncedAt - 5000));
      const deltaSnap = await withResilientRetry(() =>
        getDocs(
          query(
            collection(db, path),
            where('plantId', '==', PLANT_ID),
            where('createdAt', '>', since),
            limit(maxRows)
          )
        )
      );
      const deltaRows = deltaSnap.docs.map((d) => ({
        ...(d.data() as Omit<SectionTransfer, 'id'>),
        id: d.id,
      }));
      return {
        rows: mergeRecordsById(cached.rows, deltaRows, maxRows),
        syncedAt,
        usedDelta: true,
      };
    } catch {
      // Fall back to bounded list
    }
  }

  try {
    const snap = await withResilientRetry(() =>
      getDocs(query(collection(db, path), where('plantId', '==', PLANT_ID), limit(maxRows)))
    );
    return {
      rows: snap.docs.map((d) => ({
        ...(d.data() as Omit<SectionTransfer, 'id'>),
        id: d.id,
      })),
      syncedAt,
      usedDelta: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Lazy-loads OR Delta-Syncs the dataset required for Overview Matrix & Executive/Manager Analytics.
 * When a cached IndexedDB snapshot exists and no deletions occurred, fetches ONLY documents
 * modified since `lastSyncedAt` (typically 0-10 reads instead of 5,000 reads!).
 */
export async function loadAnalyticsDataset(
  isGeneralAdmin: boolean,
  allowedDepartments: string[],
  maxEmployees = 5000,
  cached?: CachedAnalyticsBundle | null,
  expectedTotalCount?: number
): Promise<{
  employees: EmployeeRecord[];
  movements: ManpowerMovement[];
  cohorts: TenureCohort[];
  truncated: boolean;
  syncedAt: number;
  usedDelta: boolean;
  docsRead: number;
}> {
  const dedupeKey = `analytics:${isGeneralAdmin}:${allowedDepartments.join(',')}:${cached?.lastSyncedAt || 0}`;

  return dedupeInFlight(dedupeKey, async () => {
    const employeesPath = `plants/${PLANT_ID}/employees`;
    const movementsPath = `plants/${PLANT_ID}/movements`;
    const cohortsPath = `plants/${PLANT_ID}/cohorts`;
    const syncedAt = Date.now();

    // --- Fast Path: Delta Sync (Only read docs updated since lastSyncedAt!) ---
    const canTryDelta =
      Boolean(cached) &&
      (cached?.lastSyncedAt || 0) > 0 &&
      (cached?.employees.length || 0) > 0 &&
      (expectedTotalCount === undefined ||
        expectedTotalCount >= (cached?.employees.length || 0));

    if (canTryDelta && cached) {
      const since = Timestamp.fromMillis(Math.max(0, cached.lastSyncedAt - 5000));
      try {
        let deltaEmployees: EmployeeRecord[] = [];
        let deltaMovements: ManpowerMovement[] = [];
        let deltaCohorts: TenureCohort[] = [];
        let deltaDocsRead = 0;

        if (isGeneralAdmin) {
          const [eSnap, mSnap, cSnap] = await Promise.all([
            withResilientRetry(() =>
              getDocs(
                query(
                  collection(db, employeesPath),
                  where('plantId', '==', PLANT_ID),
                  where('updatedAt', '>', since),
                  limit(500)
                )
              )
            ),
            withResilientRetry(() =>
              getDocs(
                query(
                  collection(db, movementsPath),
                  where('plantId', '==', PLANT_ID),
                  where('updatedAt', '>', since),
                  limit(200)
                )
              )
            ),
            withResilientRetry(() =>
              getDocs(
                query(
                  collection(db, cohortsPath),
                  where('plantId', '==', PLANT_ID),
                  where('updatedAt', '>', since),
                  limit(200)
                )
              )
            ),
          ]);
          deltaDocsRead = eSnap.size + mSnap.size + cSnap.size;
          if (eSnap.size < 500) {
            deltaEmployees = eSnap.docs.map((d) => normalizeEmpDoc(d.id, d.data()));
            deltaMovements = mSnap.docs.map((d) => ({
              ...(d.data() as Omit<ManpowerMovement, 'id'>),
              id: d.id,
            }));
            deltaCohorts = cSnap.docs.map((d) => ({
              ...(d.data() as Omit<TenureCohort, 'id'>),
              id: d.id,
            }));

            const mergedEmployees = mergeRecordsById(
              cached.employees,
              deltaEmployees,
              maxEmployees
            );
            // Verify merged count matches expected total (detects hidden deletes safely)
            if (
              expectedTotalCount === undefined ||
              mergedEmployees.length === Math.min(expectedTotalCount, maxEmployees)
            ) {
              return {
                employees: mergedEmployees,
                movements: mergeRecordsById(cached.movements, deltaMovements, 600),
                cohorts: mergeRecordsById(cached.cohorts, deltaCohorts, 400),
                truncated:
                  cached.truncated ||
                  (expectedTotalCount !== undefined && expectedTotalCount > maxEmployees),
                syncedAt,
                usedDelta: true,
                docsRead: deltaDocsRead,
              };
            }
          }
        } else if (allowedDepartments.length > 0) {
          const chunks: string[][] = [];
          for (let i = 0; i < allowedDepartments.length; i += 30) {
            chunks.push(allowedDepartments.slice(i, i + 30));
          }
          const eSnaps = await Promise.all(
            chunks.map((chunk) =>
              withResilientRetry(() =>
                getDocs(
                  query(
                    collection(db, employeesPath),
                    where('plantId', '==', PLANT_ID),
                    where('process', 'in', chunk),
                    where('updatedAt', '>', since),
                    limit(500)
                  )
                )
              )
            )
          );
          deltaEmployees = eSnaps.flatMap((s) =>
            s.docs.map((d) => normalizeEmpDoc(d.id, d.data()))
          );
          deltaDocsRead = deltaEmployees.length;
          if (deltaEmployees.length < 500) {
            const mergedEmployees = mergeRecordsById(
              cached.employees,
              deltaEmployees,
              maxEmployees
            );
            if (
              expectedTotalCount === undefined ||
              mergedEmployees.length === Math.min(expectedTotalCount, maxEmployees)
            ) {
              return {
                employees: mergedEmployees,
                movements: cached.movements,
                cohorts: cached.cohorts,
                truncated: cached.truncated,
                syncedAt,
                usedDelta: true,
                docsRead: deltaDocsRead,
              };
            }
          }
        }
      } catch {
        // Delta index unavailable or transient mismatch — safely fall back to full bounded load
      }
    }

    // --- Full Bounded Load (First load or after bulk deletion / forced resync) ---
    let employees: EmployeeRecord[] = [];
    let movements: ManpowerMovement[] = [];
    let cohorts: TenureCohort[] = [];
    let truncated = false;
    let docsRead = 0;

    if (isGeneralAdmin) {
      try {
        const snap = await withResilientRetry(() =>
          getDocs(
            query(
              collection(db, employeesPath),
              where('plantId', '==', PLANT_ID),
              limit(maxEmployees + 1)
            )
          )
        );
        docsRead += snap.size;
        truncated = snap.docs.length > maxEmployees;
        employees = snap.docs.slice(0, maxEmployees).map((d) => {
          const emp = normalizeEmpDoc(d.id, d.data());
          if (Array.isArray(emp.searchTokens) && emp.searchTokens.length > 0) {
            hasConfirmedIndexedEmployees = true;
          }
          return emp;
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, employeesPath);
      }

      try {
        const mSnap = await withResilientRetry(() =>
          getDocs(
            query(collection(db, movementsPath), where('plantId', '==', PLANT_ID), limit(400))
          )
        );
        docsRead += mSnap.size;
        movements = mSnap.docs.map((d) => ({
          ...(d.data() as Omit<ManpowerMovement, 'id'>),
          id: d.id,
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, movementsPath);
      }

      try {
        const cSnap = await withResilientRetry(() =>
          getDocs(
            query(collection(db, cohortsPath), where('plantId', '==', PLANT_ID), limit(300))
          )
        );
        docsRead += cSnap.size;
        cohorts = cSnap.docs.map((d) => ({
          ...(d.data() as Omit<TenureCohort, 'id'>),
          id: d.id,
        }));
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, cohortsPath);
      }
    } else if (allowedDepartments.length > 0) {
      const chunks: string[][] = [];
      for (let i = 0; i < allowedDepartments.length; i += 30) {
        chunks.push(allowedDepartments.slice(i, i + 30));
      }
      try {
        const results = await Promise.all(
          chunks.map((chunk) =>
            withResilientRetry(() =>
              getDocs(
                query(
                  collection(db, employeesPath),
                  where('plantId', '==', PLANT_ID),
                  where('process', 'in', chunk),
                  limit(maxEmployees)
                )
              )
            )
          )
        );
        employees = results.flatMap((snap) => {
          docsRead += snap.size;
          return snap.docs.map((d) => normalizeEmpDoc(d.id, d.data()));
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.LIST, employeesPath);
      }
    }

    return {
      employees,
      movements,
      cohorts,
      truncated,
      syncedAt,
      usedDelta: false,
      docsRead,
    };
  });
}

// ============================================================================
// Dept Admin Access & Plant Department List (General Admin Only)
// ============================================================================
export async function savePlantDepartments(
  plantName: string,
  processes: ProcessConfig[]
): Promise<void> {
  const path = `plants/${PLANT_ID}`;
  try {
    await updateDoc(doc(db, 'plants', PLANT_ID), {
      plantName: clampStr(plantName, 120) || 'Plant Purwakarta',
      processes: processes.slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveDeptAdminAssignment(
  adminUid: string,
  input: {
    email: string;
    displayName: string;
    departments: string[];
    active: boolean;
    existsAlready?: boolean;
  }
): Promise<DeptAdminAssignment> {
  const email = input.email.trim().toLowerCase();
  const key = sanitizeEmailKey(email);
  const path = `plants/${PLANT_ID}/deptAdmins/${key}`;
  const cleanDepts = Array.from(
    new Set(input.departments.map((d) => clampStr(d, 80)).filter(Boolean))
  ).slice(0, 50);

  if (!email || !email.includes('@')) {
    throw new Error('Alamat email Google tidak valid.');
  }
  if (cleanDepts.length === 0) {
    throw new Error('Pilih minimal 1 departemen untuk Admin Dept.');
  }

  const displayName = clampStr(input.displayName, 120) || email.split('@')[0];

  try {
    const ref = doc(db, 'plants', PLANT_ID, 'deptAdmins', key);
    let alreadyExists = Boolean(input.existsAlready);
    if (!alreadyExists) {
      const snap = await withResilientRetry(() => getDoc(ref));
      alreadyExists = snap.exists();
    }
    if (alreadyExists) {
      await withResilientRetry(() =>
        updateDoc(ref, {
          displayName,
          departments: cleanDepts,
          active: input.active,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await withResilientRetry(() =>
        setDoc(ref, {
          plantId: PLANT_ID,
          email,
          displayName,
          departments: cleanDepts,
          active: input.active,
          createdBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    return {
      id: key,
      plantId: PLANT_ID,
      email,
      displayName,
      departments: cleanDepts,
      active: input.active,
      createdBy: adminUid,
      updatedAt: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDeptAdminAssignment(adminKey: string): Promise<void> {
  const path = `plants/${PLANT_ID}/deptAdmins/${adminKey}`;
  try {
    await deleteDoc(doc(db, 'plants', PLANT_ID, 'deptAdmins', adminKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Input MP In (Raw Excel Paste / Excel Upload / PDF LnD / Manual)
// ============================================================================
export async function importEmployeesMpInBatch(
  adminUid: string,
  rows: ParsedMpInRow[],
  moveType: 'growth_hire' | 'replacement_hire' | 'transfer_in' | 'conversion_in',
  batchLabel: string,
  onProgress?: (completed: number, total: number) => void
): Promise<{
  employeesInserted: number;
  movementsCreated: number;
  createdEmployees: EmployeeRecord[];
  createdMovements: ManpowerMovement[];
  createdCohorts: TenureCohort[];
}> {
  if (rows.length === 0) {
    throw new Error('Tidak ada baris karyawan untuk dimasukkan.');
  }

  const groups = new Map<string, ParsedMpInRow[]>();
  rows.forEach((r) => {
    const parts = r.joinDate.split('-');
    const y = Number(parts[0]) || new Date().getFullYear();
    const m = Number(parts[1]) || new Date().getMonth() + 1;
    const periodKey = makePeriodKey(y, m);
    const key = `${periodKey}__${r.process}__${r.status}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  });

  type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
  const ops: BatchOp[] = [];
  const createdEmployees: EmployeeRecord[] = [];
  const createdMovements: ManpowerMovement[] = [];
  const createdCohorts: TenureCohort[] = [];
  let employeesInserted = 0;
  let movementsCreated = 0;
  const nowMs = Date.now();

  const cleanBatchLabel = clampStr(batchLabel, 100);

  groups.forEach((groupRows) => {
    const first = groupRows[0];
    const sortedDates = groupRows.map((g) => g.joinDate).sort();
    const earliestDate = sortedDates[0];
    const parts = earliestDate.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const periodKey = makePeriodKey(year, month);

    const movId = makeSafeId('mov');
    const cohId = makeSafeId('coh');

    const assessedSkills = groupRows
      .map((g) => g.actualSkill)
      .filter((s): s is number => s !== null && Number.isFinite(s));
    const avgSkill =
      assessedSkills.length > 0
        ? Math.round(assessedSkills.reduce((a, b) => a + b, 0) / assessedSkills.length)
        : -1;

    const sampleNames = groupRows
      .slice(0, 3)
      .map((g) => g.name)
      .join(', ');
    const suffix = groupRows.length > 3 ? ` (+${groupRows.length - 3} lainnya)` : '';
    const autoNotes = clampStr(`MP In: ${sampleNames}${suffix}`, 300);
    const finalBatchLabel = cleanBatchLabel || `MP In ${periodKey}`;
    const cleanGroupProcess = clampStr(first.process, 80);

    createdCohorts.push({
      id: cohId,
      plantId: PLANT_ID,
      ownerId: adminUid,
      source: 'movement_in',
      movementId: movId,
      autoRefId: '',
      joinDate: earliestDate,
      joinYear: year,
      joinMonth: month,
      process: cleanGroupProcess,
      status: first.status,
      batchLabel: finalBatchLabel,
      initialCount: groupRows.length,
      adjustedActive: groupRows.length,
      actualSkill: avgSkill,
      notes: autoNotes,
      createdAt: nowMs,
      updatedAt: nowMs,
    });

    ops.push((batch) => {
      batch.set(doc(db, 'plants', PLANT_ID, 'cohorts', cohId), {
        plantId: PLANT_ID,
        ownerId: adminUid,
        source: 'movement_in',
        movementId: movId,
        autoRefId: '',
        joinDate: earliestDate,
        joinYear: year,
        joinMonth: month,
        process: cleanGroupProcess,
        status: first.status,
        batchLabel: finalBatchLabel,
        initialCount: groupRows.length,
        adjustedActive: groupRows.length,
        actualSkill: avgSkill,
        notes: autoNotes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    createdMovements.push({
      id: movId,
      plantId: PLANT_ID,
      ownerId: adminUid,
      date: earliestDate,
      year,
      month,
      periodKey,
      process: cleanGroupProcess,
      status: first.status,
      type: moveType,
      qty: groupRows.length,
      batchLabel: finalBatchLabel,
      linkedCohortId: cohId,
      vacancyDays: -1,
      otHours: 0,
      qualityCost: 0,
      otherCost: 0,
      notes: autoNotes,
      createdAt: nowMs,
      updatedAt: nowMs,
    });

    ops.push((batch) => {
      batch.set(doc(db, 'plants', PLANT_ID, 'movements', movId), {
        plantId: PLANT_ID,
        ownerId: adminUid,
        date: earliestDate,
        year,
        month,
        periodKey,
        process: cleanGroupProcess,
        status: first.status,
        type: moveType,
        qty: groupRows.length,
        batchLabel: finalBatchLabel,
        linkedCohortId: cohId,
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: autoNotes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    movementsCreated++;

    groupRows.forEach((emp) => {
      const empId = makeSafeId('emp');
      const empParts = emp.joinDate.split('-');
      const empYear = Number(empParts[0]) || year;
      const empMonth = Number(empParts[1]) || month;

      const cleanNik = clampStr(emp.nik, 60) || empId;
      const cleanName = clampStr(emp.name, 120);
      const cleanGender: GenderCode = emp.gender === 'L' || emp.gender === 'P' ? emp.gender : '';
      const cleanProcess = clampStr(emp.process, 80);
      const cleanPosition = clampStr(emp.position, 80);
      const cleanLine = clampStr(emp.line, 80);
      const cleanEmail = clampStr(emp.email, 160);
      const cleanPhone = clampStr(emp.phone, 40);
      const cleanNotes = clampStr(emp.notes, 300);
      const cleanSkill =
        emp.actualSkill !== null && Number.isFinite(emp.actualSkill)
          ? Math.max(0, Math.min(100, Math.round(emp.actualSkill)))
          : -1;
      const searchTokens = buildEmployeeSearchTokens({
        nik: cleanNik,
        name: cleanName,
        process: cleanProcess,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
      });

      createdEmployees.push({
        id: empId,
        plantId: PLANT_ID,
        nik: cleanNik,
        name: cleanName,
        gender: cleanGender,
        process: cleanProcess,
        status: emp.status,
        position: cleanPosition,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
        joinDate: emp.joinDate,
        joinYear: empYear,
        joinMonth: empMonth,
        employmentState: 'active',
        exitDate: '',
        exitReason: '',
        actualSkill: cleanSkill,
        batchLabel: finalBatchLabel,
        linkedCohortId: cohId,
        linkedInMovementId: movId,
        linkedOutMovementId: '',
        notes: cleanNotes,
        nameLower: cleanName.toLowerCase(),
        searchTokens,
        createdAt: nowMs,
        updatedAt: nowMs,
      });

      ops.push((batch) => {
        batch.set(doc(db, 'plants', PLANT_ID, 'employees', empId), {
          plantId: PLANT_ID,
          nik: cleanNik,
          name: cleanName,
          gender: cleanGender,
          process: cleanProcess,
          status: emp.status,
          position: cleanPosition,
          line: cleanLine,
          email: cleanEmail,
          phone: cleanPhone,
          joinDate: emp.joinDate,
          joinYear: empYear,
          joinMonth: empMonth,
          employmentState: 'active',
          exitDate: '',
          exitReason: '',
          actualSkill: cleanSkill,
          batchLabel: finalBatchLabel,
          linkedCohortId: cohId,
          linkedInMovementId: movId,
          linkedOutMovementId: '',
          notes: cleanNotes,
          nameLower: cleanName.toLowerCase(),
          searchTokens,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      employeesInserted++;
    });
  });

  const CHUNK_SIZE = 250;
  try {
    let completed = 0;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      await withResilientRetry(async () => {
        const batch = writeBatch(db);
        slice.forEach((fn) => fn(batch));
        await batch.commit();
      });
      completed += slice.length;
      onProgress?.(completed, ops.length);
    }
    hasConfirmedIndexedEmployees = true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `plants/${PLANT_ID}/employees`);
  }

  return {
    employeesInserted,
    movementsCreated,
    createdEmployees,
    createdMovements,
    createdCohorts,
  };
}

export async function updateEmployeeDetails(
  employeeId: string,
  patch: {
    nik: string;
    name: string;
    gender: GenderCode;
    process: string;
    status: StatusKey;
    position: string;
    line: string;
    email: string;
    phone: string;
    joinDate: string;
    actualSkill: number | null;
    batchLabel: string;
    notes: string;
  }
): Promise<Partial<EmployeeRecord>> {
  const path = `plants/${PLANT_ID}/employees/${employeeId}`;
  const parts = patch.joinDate.split('-');
  const joinYear = Number(parts[0]) || new Date().getFullYear();
  const joinMonth = Number(parts[1]) || new Date().getMonth() + 1;

  const cleanNik = clampStr(patch.nik, 60);
  const cleanName = clampStr(patch.name, 120);
  const cleanGender: GenderCode = patch.gender === 'L' || patch.gender === 'P' ? patch.gender : '';
  const cleanProcess = clampStr(patch.process, 80);
  const cleanPosition = clampStr(patch.position, 80);
  const cleanLine = clampStr(patch.line, 80);
  const cleanEmail = clampStr(patch.email, 160);
  const cleanPhone = clampStr(patch.phone, 40);
  const cleanBatchLabel = clampStr(patch.batchLabel, 100);
  const cleanNotes = clampStr(patch.notes, 300);
  const cleanSkill =
    patch.actualSkill !== null && Number.isFinite(patch.actualSkill)
      ? Math.max(0, Math.min(100, Math.round(patch.actualSkill)))
      : -1;
  const searchTokens = buildEmployeeSearchTokens({
    nik: cleanNik,
    name: cleanName,
    process: cleanProcess,
    line: cleanLine,
    email: cleanEmail,
    phone: cleanPhone,
  });

  try {
    await withResilientRetry(() =>
      updateDoc(doc(db, 'plants', PLANT_ID, 'employees', employeeId), {
        nik: cleanNik,
        name: cleanName,
        gender: cleanGender,
        process: cleanProcess,
        status: patch.status,
        position: cleanPosition,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
        joinDate: patch.joinDate,
        joinYear,
        joinMonth,
        actualSkill: cleanSkill,
        batchLabel: cleanBatchLabel,
        notes: cleanNotes,
        nameLower: cleanName.toLowerCase(),
        searchTokens,
        updatedAt: serverTimestamp(),
      })
    );
    return {
      nik: cleanNik,
      name: cleanName,
      gender: cleanGender,
      process: cleanProcess,
      status: patch.status,
      position: cleanPosition,
      line: cleanLine,
      email: cleanEmail,
      phone: cleanPhone,
      joinDate: patch.joinDate,
      joinYear,
      joinMonth,
      actualSkill: cleanSkill,
      batchLabel: cleanBatchLabel,
      notes: cleanNotes,
      nameLower: cleanName.toLowerCase(),
      searchTokens,
      updatedAt: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Mutasi Section (General Admin Only)
// ============================================================================
export async function transferEmployeeSection(
  employee: EmployeeRecord,
  input: {
    toDept: string;
    toLine: string;
    transferDate: string;
    notes: string;
  },
  performer: { uid: string; name: string }
): Promise<{
  createdTransfer: SectionTransfer;
  employeePatch: Partial<EmployeeRecord>;
}> {
  const toDept = clampStr(input.toDept, 80);
  if (!toDept || toDept === employee.process) {
    throw new Error('Pilih departemen tujuan yang berbeda dari departemen asal.');
  }

  const transferId = makeSafeId('mut');
  const path = `plants/${PLANT_ID}/transfers/${transferId}`;
  const nextLine = clampStr(input.toLine, 80);
  const cleanNotes = clampStr(input.notes, 300);
  const cleanPerformerName = clampStr(performer.name, 120) || 'General Admin';
  const nextTokens = buildEmployeeSearchTokens({
    nik: employee.nik,
    name: employee.name,
    process: toDept,
    line: nextLine,
    email: employee.email,
    phone: employee.phone,
  });

  try {
    await withResilientRetry(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'plants', PLANT_ID, 'employees', employee.id), {
        process: toDept,
        line: nextLine,
        searchTokens: nextTokens,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'plants', PLANT_ID, 'transfers', transferId), {
        plantId: PLANT_ID,
        employeeId: employee.id,
        employeeNik: employee.nik,
        employeeName: employee.name,
        fromDept: employee.process,
        toDept,
        fromLine: employee.line || '',
        toLine: nextLine,
        transferDate: input.transferDate,
        notes: cleanNotes,
        performedByUid: performer.uid,
        performedByName: cleanPerformerName,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
    });

    const nowMs = Date.now();
    return {
      createdTransfer: {
        id: transferId,
        plantId: PLANT_ID,
        employeeId: employee.id,
        employeeNik: employee.nik,
        employeeName: employee.name,
        fromDept: employee.process,
        toDept,
        fromLine: employee.line || '',
        toLine: nextLine,
        transferDate: input.transferDate,
        notes: cleanNotes,
        performedByUid: performer.uid,
        performedByName: cleanPerformerName,
        createdAt: nowMs,
      },
      employeePatch: {
        process: toDept,
        line: nextLine,
        searchTokens: nextTokens,
        updatedAt: nowMs,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Resign / Exit Request & Approval Workflow
// ============================================================================
export async function submitExitRequest(
  employee: EmployeeRecord,
  input: {
    exitDate: string;
    exitType: ExitMoveType;
    reason: string;
  },
  requester: { uid: string; name: string }
): Promise<{
  createdRequest: ExitRequest;
  employeePatch: Partial<EmployeeRecord>;
}> {
  const reqId = makeSafeId('exreq');
  const path = `plants/${PLANT_ID}/exitRequests/${reqId}`;
  const cleanReason = clampStr(input.reason, 300) || 'Resign';
  const cleanRequesterName = clampStr(requester.name, 120) || 'Admin Dept';

  try {
    await withResilientRetry(async () => {
      const batch = writeBatch(db);
      batch.set(doc(db, 'plants', PLANT_ID, 'exitRequests', reqId), {
        plantId: PLANT_ID,
        employeeId: employee.id,
        employeeNik: employee.nik,
        employeeName: employee.name,
        process: employee.process,
        status: employee.status,
        exitDate: input.exitDate,
        exitType: input.exitType,
        reason: cleanReason,
        vacancyDays: -1,
        requestedByUid: requester.uid,
        requestedByName: cleanRequesterName,
        requestStatus: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'plants', PLANT_ID, 'employees', employee.id), {
        employmentState: 'pending_exit',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
    });

    const nowMs = Date.now();
    return {
      createdRequest: {
        id: reqId,
        plantId: PLANT_ID,
        employeeId: employee.id,
        employeeNik: employee.nik,
        employeeName: employee.name,
        process: employee.process,
        status: employee.status,
        exitDate: input.exitDate,
        exitType: input.exitType,
        reason: cleanReason,
        vacancyDays: -1,
        requestedByUid: requester.uid,
        requestedByName: cleanRequesterName,
        requestStatus: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNotes: '',
        createdAt: nowMs,
        updatedAt: nowMs,
      },
      employeePatch: {
        employmentState: 'pending_exit',
        updatedAt: nowMs,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveExitRequest(
  req: ExitRequest,
  employee: EmployeeRecord | undefined,
  cohorts: TenureCohort[],
  reviewer: { uid: string; name: string },
  reviewNotes: string
): Promise<{
  updatedRequest: ExitRequest;
  createdMovement: ManpowerMovement;
  employeePatch: Partial<EmployeeRecord>;
  updatedCohortId: string | null;
}> {
  const path = `plants/${PLANT_ID}/exitRequests/${req.id}`;
  const movId = makeSafeId('mov');
  const parts = req.exitDate.split('-');
  const year = Number(parts[0]) || new Date().getFullYear();
  const month = Number(parts[1]) || new Date().getMonth() + 1;
  const periodKey = makePeriodKey(year, month);
  const cleanReviewerName = clampStr(reviewer.name, 120) || 'General Admin';
  const cleanReviewNotes = clampStr(reviewNotes, 300);
  const cleanExitReason = clampStr(req.reason, 240);

  // If employee wasn't loaded in memory, fetch single doc cleanly (1 read max)
  let targetEmp = employee;
  if (!targetEmp) {
    try {
      const empSnap = await withResilientRetry(() =>
        getDoc(doc(db, 'plants', PLANT_ID, 'employees', req.employeeId))
      );
      if (empSnap.exists()) {
        targetEmp = normalizeEmpDoc(empSnap.id, empSnap.data());
      }
    } catch {
      // continue without targetEmp
    }
  }

  const linkedCohortId = targetEmp?.linkedCohortId || '';
  const moveNote = clampStr(
    `MP Out (${req.employeeNik} - ${req.employeeName}): ${req.reason}`,
    300
  );
  const targetCohort = linkedCohortId
    ? cohorts.find((c) => c.id === linkedCohortId)
    : undefined;

  try {
    await withResilientRetry(async () => {
      const batch = writeBatch(db);

      batch.update(doc(db, 'plants', PLANT_ID, 'exitRequests', req.id), {
        requestStatus: 'approved',
        reviewedByUid: reviewer.uid,
        reviewedByName: cleanReviewerName,
        reviewNotes: cleanReviewNotes,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'plants', PLANT_ID, 'movements', movId), {
        plantId: PLANT_ID,
        ownerId: reviewer.uid,
        date: req.exitDate,
        year,
        month,
        periodKey,
        process: req.process,
        status: req.status,
        type: req.exitType,
        qty: 1,
        batchLabel: targetEmp?.batchLabel || '',
        linkedCohortId,
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: moveNote,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (targetEmp) {
        batch.update(doc(db, 'plants', PLANT_ID, 'employees', targetEmp.id), {
          employmentState: 'exited',
          exitDate: req.exitDate,
          exitReason: cleanExitReason,
          linkedOutMovementId: movId,
          updatedAt: serverTimestamp(),
        });
      }

      if (targetCohort && targetCohort.adjustedActive > 0) {
        batch.update(doc(db, 'plants', PLANT_ID, 'cohorts', targetCohort.id), {
          adjustedActive: Math.max(0, targetCohort.adjustedActive - 1),
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
    });

    const nowMs = Date.now();
    return {
      updatedRequest: {
        ...req,
        requestStatus: 'approved',
        reviewedByUid: reviewer.uid,
        reviewedByName: cleanReviewerName,
        reviewNotes: cleanReviewNotes,
        updatedAt: nowMs,
      },
      createdMovement: {
        id: movId,
        plantId: PLANT_ID,
        ownerId: reviewer.uid,
        date: req.exitDate,
        year,
        month,
        periodKey,
        process: req.process,
        status: req.status,
        type: req.exitType,
        qty: 1,
        batchLabel: targetEmp?.batchLabel || '',
        linkedCohortId,
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: moveNote,
        createdAt: nowMs,
        updatedAt: nowMs,
      },
      employeePatch: {
        employmentState: 'exited',
        exitDate: req.exitDate,
        exitReason: cleanExitReason,
        linkedOutMovementId: movId,
        updatedAt: nowMs,
      },
      updatedCohortId:
        targetCohort && targetCohort.adjustedActive > 0 ? targetCohort.id : null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectExitRequest(
  req: ExitRequest,
  reviewer: { uid: string; name: string },
  reviewNotes: string
): Promise<{
  updatedRequest: ExitRequest;
  employeePatch: Partial<EmployeeRecord>;
}> {
  const path = `plants/${PLANT_ID}/exitRequests/${req.id}`;
  const cleanReviewerName = clampStr(reviewer.name, 120) || 'General Admin';
  const cleanReviewNotes = clampStr(reviewNotes, 300);

  try {
    await withResilientRetry(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'plants', PLANT_ID, 'exitRequests', req.id), {
        requestStatus: 'rejected',
        reviewedByUid: reviewer.uid,
        reviewedByName: cleanReviewerName,
        reviewNotes: cleanReviewNotes,
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'plants', PLANT_ID, 'employees', req.employeeId), {
        employmentState: 'active',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
    });

    const nowMs = Date.now();
    return {
      updatedRequest: {
        ...req,
        requestStatus: 'rejected',
        reviewedByUid: reviewer.uid,
        reviewedByName: cleanReviewerName,
        reviewNotes: cleanReviewNotes,
        updatedAt: nowMs,
      },
      employeePatch: {
        employmentState: 'active',
        updatedAt: nowMs,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Plant Settings & Quick Employee Skill Update
// ============================================================================
export async function savePlantSettings(patch: {
  plantName?: string;
  processes?: ProcessConfig[];
  settings?: PlantSettings;
  capacityDays?: Record<string, number>;
}): Promise<void> {
  const path = `plants/${PLANT_ID}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.plantName !== undefined) {
    payload.plantName = clampStr(patch.plantName, 120) || 'Plant Purwakarta';
  }
  if (patch.processes !== undefined) {
    payload.processes = patch.processes.slice(0, 50);
  }
  if (patch.settings !== undefined) {
    payload.settings = patch.settings;
  }
  if (patch.capacityDays !== undefined) {
    payload.capacityDays = patch.capacityDays;
  }
  try {
    await updateDoc(doc(db, 'plants', PLANT_ID), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateEmployeeSkill(
  employeeId: string,
  actualSkill: number | null,
  notes: string
): Promise<void> {
  const path = `plants/${PLANT_ID}/employees/${employeeId}`;
  try {
    await updateDoc(doc(db, 'plants', PLANT_ID, 'employees', employeeId), {
      actualSkill:
        actualSkill !== null && Number.isFinite(actualSkill)
          ? Math.max(0, Math.min(100, Math.round(actualSkill)))
          : -1,
      notes: clampStr(notes, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Batch Delete All Manpower Data (Wipe Everything Cleanly Without Freezing!)
// ============================================================================
async function deleteAllDocsInSubcollection(
  subcol: string,
  onBatch?: (countInBatch: number) => void
): Promise<number> {
  const colPath = `plants/${PLANT_ID}/${subcol}`;
  let deleted = 0;
  const BATCH_LIMIT = 250;
  while (true) {
    const snap = await getDocs(
      query(collection(db, colPath), where('plantId', '==', PLANT_ID), limit(BATCH_LIMIT))
    );
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    onBatch?.(snap.size);
    if (snap.size < BATCH_LIMIT) break;
  }
  return deleted;
}

export async function clearAllManpowerData(
  config: PlantConfig,
  onProgress?: (deletedTotal: number, stage: string) => void
): Promise<{ totalDeleted: number }> {
  const path = `plants/${PLANT_ID}/employees`;
  let totalDeleted = 0;

  const stages: Array<[string, string]> = [
    ['employees', 'Menghapus Database MP'],
    ['exitRequests', 'Menghapus Antrean Resign'],
    ['transfers', 'Menghapus Riwayat Mutasi'],
    ['movements', 'Menghapus Log MP In/Out'],
    ['cohorts', 'Menghapus Kohort'],
    ['baselines', 'Menghapus Baseline Lama'],
  ];

  try {
    for (const [subcol, label] of stages) {
      onProgress?.(totalDeleted, label);
      await deleteAllDocsInSubcollection(subcol, (n) => {
        totalDeleted += n;
        onProgress?.(totalDeleted, label);
      });
    }

    await updateDoc(doc(db, 'plants', PLANT_ID), {
      baselineSeeded: false,
      processes:
        Array.isArray(config.processes) && config.processes.length > 0
          ? config.processes
          : DEFAULT_PROCESSES,
      settings: config.settings || DEFAULT_SETTINGS,
      capacityDays: config.capacityDays || {},
      updatedAt: serverTimestamp(),
    });

    return { totalDeleted };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Reset Legacy Placeholders & Seed New Unified Database MP Sample Data
// ============================================================================
export async function resetAndSeedSampleDatabaseMp(
  adminUid: string,
  adminName: string,
  config: PlantConfig,
  onProgress?: (deletedTotal: number, stage: string) => void
): Promise<{
  employeesSeeded: number;
  exitRequestsSeeded: number;
  transfersSeeded: number;
  legacyRemoved: number;
  seededEmployees: EmployeeRecord[];
  seededExitRequests: ExitRequest[];
  seededTransfers: SectionTransfer[];
  seededMovements: ManpowerMovement[];
  nextSettings: PlantSettings;
  counts: EmployeeServerCounts;
}> {
  const path = `plants/${PLANT_ID}/employees`;
  const now = new Date();
  const nowMs = Date.now();
  const cleanAdminName = clampStr(adminName, 120) || 'General Admin';

  try {
    const { totalDeleted: legacyRemoved } = await clearAllManpowerData(config, onProgress);
    onProgress?.(legacyRemoved, 'Menyimpan 64 Sample Database MP');

    const salaryVals = Object.values(config.settings?.cost?.salary || {});
    const allZeroSalary = salaryVals.length === 0 || salaryVals.every((v) => !v || v <= 0);
    const nextSettings: PlantSettings = allZeroSalary
      ? {
          ...config.settings,
          cost: DEFAULT_SETTINGS.cost,
          capacity: {
            ...DEFAULT_SETTINGS.capacity,
            ...(config.settings?.capacity || {}),
          },
        }
      : config.settings;

    await withResilientRetry(() =>
      updateDoc(doc(db, 'plants', PLANT_ID), {
        baselineSeeded: true,
        processes:
          Array.isArray(config.processes) && config.processes.length > 0
            ? config.processes
            : DEFAULT_PROCESSES,
        settings: nextSettings,
        capacityDays: config.capacityDays || {},
        updatedAt: serverTimestamp(),
      })
    );

    const exitReqEmpIds = new Set(SAMPLE_EXIT_REQUESTS.map((r) => r.employeeId));
    const empMap = new Map<string, EmployeeRecord>();
    const seededMovements: ManpowerMovement[] = [];
    const seededExitRequests: ExitRequest[] = [];
    const seededTransfers: SectionTransfer[] = [];

    const batchEmployees = writeBatch(db);
    SAMPLE_EMPLOYEES.forEach((item) => {
      const joinDate = dateOffsetMonths(item.monthsAgoJoin, item.joinDay, now);
      const [jy, jm] = joinDate.split('-').map(Number);

      const hasSampleReq = exitReqEmpIds.has(item.id);
      let initialState: 'active' | 'pending_exit' | 'exited' = 'active';
      let exitDate = '';
      let exitReason = '';

      if (!hasSampleReq && item.employmentState === 'exited') {
        initialState = 'exited';
        exitDate =
          item.exitMonthsAgo !== undefined
            ? dateOffsetMonths(item.exitMonthsAgo, 18, now)
            : dateOffsetDays(item.exitDayOffsetFromToday ?? -5, now);
        exitReason = clampStr(item.exitReason || 'Resign', 240);
      }

      const cleanNik = clampStr(item.nik, 60);
      const cleanName = clampStr(item.name, 120);
      const cleanProcess = clampStr(item.process, 80);
      const cleanPosition = clampStr(item.position, 80);
      const cleanLine = clampStr(item.line, 80);
      const cleanEmail = clampStr(item.email, 160);
      const cleanPhone = clampStr(item.phone, 40);
      const cleanBatchLabel = clampStr(item.batchLabel, 100);
      const cleanNotes = clampStr(item.notes, 300);
      const searchTokens = buildEmployeeSearchTokens({
        nik: cleanNik,
        name: cleanName,
        process: cleanProcess,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
      });

      const empRec: EmployeeRecord = {
        id: item.id,
        plantId: PLANT_ID,
        nik: cleanNik,
        name: cleanName,
        gender: '',
        process: cleanProcess,
        status: item.status,
        position: cleanPosition,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
        joinDate,
        joinYear: jy,
        joinMonth: jm,
        employmentState: initialState,
        exitDate,
        exitReason,
        actualSkill: item.actualSkill,
        batchLabel: cleanBatchLabel,
        linkedCohortId: '',
        linkedInMovementId: '',
        linkedOutMovementId: '',
        notes: cleanNotes,
        nameLower: cleanName.toLowerCase(),
        searchTokens,
        createdAt: nowMs,
        updatedAt: nowMs,
      };
      empMap.set(item.id, empRec);

      batchEmployees.set(doc(db, 'plants', PLANT_ID, 'employees', item.id), {
        plantId: PLANT_ID,
        nik: cleanNik,
        name: cleanName,
        process: cleanProcess,
        status: item.status,
        position: cleanPosition,
        line: cleanLine,
        email: cleanEmail,
        phone: cleanPhone,
        joinDate,
        joinYear: jy,
        joinMonth: jm,
        employmentState: initialState,
        exitDate,
        exitReason,
        actualSkill: item.actualSkill,
        batchLabel: cleanBatchLabel,
        linkedCohortId: '',
        linkedInMovementId: '',
        linkedOutMovementId: '',
        notes: cleanNotes,
        nameLower: cleanName.toLowerCase(),
        searchTokens,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    let moveSeq = 1;
    SAMPLE_EMPLOYEES.forEach((item) => {
      if (item.monthsAgoJoin === 0) {
        const joinDate = dateOffsetMonths(0, item.joinDay, now);
        const [jy, jm] = joinDate.split('-').map(Number);
        const movId = `mov_in_${padNum(moveSeq++)}`;
        const movNotes = clampStr(`MP In: ${item.name} (${item.nik})`, 300);
        seededMovements.push({
          id: movId,
          plantId: PLANT_ID,
          ownerId: adminUid,
          date: joinDate,
          year: jy,
          month: jm,
          periodKey: makePeriodKey(jy, jm),
          process: item.process,
          status: item.status,
          type: 'growth_hire',
          qty: 1,
          batchLabel: item.batchLabel,
          linkedCohortId: '',
          vacancyDays: -1,
          otHours: 0,
          qualityCost: 0,
          otherCost: 0,
          notes: movNotes,
          createdAt: nowMs,
          updatedAt: nowMs,
        });
        batchEmployees.set(doc(db, 'plants', PLANT_ID, 'movements', movId), {
          plantId: PLANT_ID,
          ownerId: adminUid,
          date: joinDate,
          year: jy,
          month: jm,
          periodKey: makePeriodKey(jy, jm),
          process: item.process,
          status: item.status,
          type: 'growth_hire',
          qty: 1,
          batchLabel: item.batchLabel,
          linkedCohortId: '',
          vacancyDays: -1,
          otHours: 0,
          qualityCost: 0,
          otherCost: 0,
          notes: movNotes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (!exitReqEmpIds.has(item.id) && item.employmentState === 'exited') {
        const exitDate =
          item.exitMonthsAgo !== undefined
            ? dateOffsetMonths(item.exitMonthsAgo, 18, now)
            : dateOffsetDays(item.exitDayOffsetFromToday ?? -5, now);
        const [ey, em] = exitDate.split('-').map(Number);
        const movId = `mov_out_${padNum(moveSeq++)}`;
        const movNotes = clampStr(
          `MP Out (${item.nik} - ${item.name}): ${item.exitReason || 'Resign'}`,
          300
        );
        seededMovements.push({
          id: movId,
          plantId: PLANT_ID,
          ownerId: adminUid,
          date: exitDate,
          year: ey,
          month: em,
          periodKey: makePeriodKey(ey, em),
          process: item.process,
          status: item.status,
          type: 'exit',
          qty: 1,
          batchLabel: item.batchLabel,
          linkedCohortId: '',
          vacancyDays: -1,
          otHours: 0,
          qualityCost: 0,
          otherCost: 0,
          notes: movNotes,
          createdAt: nowMs,
          updatedAt: nowMs,
        });
        batchEmployees.set(doc(db, 'plants', PLANT_ID, 'movements', movId), {
          plantId: PLANT_ID,
          ownerId: adminUid,
          date: exitDate,
          year: ey,
          month: em,
          periodKey: makePeriodKey(ey, em),
          process: item.process,
          status: item.status,
          type: 'exit',
          qty: 1,
          batchLabel: item.batchLabel,
          linkedCohortId: '',
          vacancyDays: -1,
          otHours: 0,
          qualityCost: 0,
          otherCost: 0,
          notes: movNotes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    await withResilientRetry(() => batchEmployees.commit());

    const batchRequests = writeBatch(db);
    SAMPLE_EXIT_REQUESTS.forEach((reqSeed) => {
      const emp = empMap.get(reqSeed.employeeId);
      if (!emp) return;
      const exitDate = dateOffsetDays(reqSeed.exitDayOffsetFromToday, now);
      const cleanReason = clampStr(reqSeed.reason, 300);
      const cleanReqName = clampStr(reqSeed.requestedByName, 120);

      seededExitRequests.push({
        id: reqSeed.id,
        plantId: PLANT_ID,
        employeeId: reqSeed.employeeId,
        employeeNik: emp.nik,
        employeeName: emp.name,
        process: emp.process,
        status: emp.status,
        exitDate,
        exitType: reqSeed.exitType,
        reason: cleanReason,
        vacancyDays: -1,
        requestedByUid: adminUid,
        requestedByName: cleanReqName,
        requestStatus: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNotes: '',
        createdAt: nowMs,
        updatedAt: nowMs,
      });
      emp.employmentState = 'pending_exit';

      batchRequests.set(doc(db, 'plants', PLANT_ID, 'exitRequests', reqSeed.id), {
        plantId: PLANT_ID,
        employeeId: reqSeed.employeeId,
        employeeNik: emp.nik,
        employeeName: emp.name,
        process: emp.process,
        status: emp.status,
        exitDate,
        exitType: reqSeed.exitType,
        reason: cleanReason,
        vacancyDays: -1,
        requestedByUid: adminUid,
        requestedByName: cleanReqName,
        requestStatus: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batchRequests.update(doc(db, 'plants', PLANT_ID, 'employees', reqSeed.employeeId), {
        employmentState: 'pending_exit',
        updatedAt: serverTimestamp(),
      });
    });

    SAMPLE_TRANSFERS.forEach((tr) => {
      const emp = empMap.get(tr.employeeId);
      if (!emp) return;
      const transferDate = dateOffsetDays(-tr.daysAgo, now);
      const cleanNotes = clampStr(tr.notes, 300);
      seededTransfers.push({
        id: tr.id,
        plantId: PLANT_ID,
        employeeId: tr.employeeId,
        employeeNik: emp.nik,
        employeeName: emp.name,
        fromDept: tr.fromDept,
        toDept: tr.toDept,
        fromLine: tr.fromLine,
        toLine: tr.toLine,
        transferDate,
        notes: cleanNotes,
        performedByUid: adminUid,
        performedByName: cleanAdminName,
        createdAt: nowMs,
      });
      batchRequests.set(doc(db, 'plants', PLANT_ID, 'transfers', tr.id), {
        plantId: PLANT_ID,
        employeeId: tr.employeeId,
        employeeNik: emp.nik,
        employeeName: emp.name,
        fromDept: tr.fromDept,
        toDept: tr.toDept,
        fromLine: tr.fromLine,
        toLine: tr.toLine,
        transferDate,
        notes: cleanNotes,
        performedByUid: adminUid,
        performedByName: cleanAdminName,
        createdAt: serverTimestamp(),
      });
    });

    await withResilientRetry(() => batchRequests.commit());

    const batchApprove = writeBatch(db);
    SAMPLE_EXIT_REQUESTS.filter((r) => r.requestStatus === 'approved').forEach((reqSeed) => {
      const emp = empMap.get(reqSeed.employeeId);
      if (!emp) return;
      const exitDate = dateOffsetDays(reqSeed.exitDayOffsetFromToday, now);
      const [ey, em] = exitDate.split('-').map(Number);
      const movId = `mov_out_appr_${reqSeed.id}`;
      const cleanReviewNotes = clampStr(reqSeed.reviewNotes || 'Disetujui General Admin', 300);
      const movNotes = clampStr(`MP Out (${emp.nik} - ${emp.name}): ${reqSeed.reason}`, 300);

      const reqObj = seededExitRequests.find((r) => r.id === reqSeed.id);
      if (reqObj) {
        reqObj.requestStatus = 'approved';
        reqObj.reviewedByUid = adminUid;
        reqObj.reviewedByName = cleanAdminName;
        reqObj.reviewNotes = cleanReviewNotes;
      }
      emp.employmentState = 'exited';
      emp.exitDate = exitDate;
      emp.exitReason = clampStr(reqSeed.reason, 240);
      emp.linkedOutMovementId = movId;

      seededMovements.push({
        id: movId,
        plantId: PLANT_ID,
        ownerId: adminUid,
        date: exitDate,
        year: ey,
        month: em,
        periodKey: makePeriodKey(ey, em),
        process: emp.process,
        status: emp.status,
        type: reqSeed.exitType,
        qty: 1,
        batchLabel: emp.batchLabel,
        linkedCohortId: '',
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: movNotes,
        createdAt: nowMs,
        updatedAt: nowMs,
      });

      batchApprove.update(doc(db, 'plants', PLANT_ID, 'exitRequests', reqSeed.id), {
        requestStatus: 'approved',
        reviewedByUid: adminUid,
        reviewedByName: cleanAdminName,
        reviewNotes: cleanReviewNotes,
        updatedAt: serverTimestamp(),
      });

      batchApprove.set(doc(db, 'plants', PLANT_ID, 'movements', movId), {
        plantId: PLANT_ID,
        ownerId: adminUid,
        date: exitDate,
        year: ey,
        month: em,
        periodKey: makePeriodKey(ey, em),
        process: emp.process,
        status: emp.status,
        type: reqSeed.exitType,
        qty: 1,
        batchLabel: emp.batchLabel,
        linkedCohortId: '',
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: movNotes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batchApprove.update(doc(db, 'plants', PLANT_ID, 'employees', reqSeed.employeeId), {
        employmentState: 'exited',
        exitDate,
        exitReason: clampStr(reqSeed.reason, 240),
        linkedOutMovementId: movId,
        updatedAt: serverTimestamp(),
      });
    });

    await withResilientRetry(() => batchApprove.commit());
    hasConfirmedIndexedEmployees = true;

    const seededEmployees = Array.from(empMap.values());
    const counts: EmployeeServerCounts = {
      total: seededEmployees.length,
      active: seededEmployees.filter((e) => e.employmentState === 'active').length,
      pendingExit: seededEmployees.filter((e) => e.employmentState === 'pending_exit').length,
      exited: seededEmployees.filter((e) => e.employmentState === 'exited').length,
    };

    return {
      employeesSeeded: seededEmployees.length,
      exitRequestsSeeded: seededExitRequests.length,
      transfersSeeded: seededTransfers.length,
      legacyRemoved,
      seededEmployees,
      seededExitRequests,
      seededTransfers,
      seededMovements,
      nextSettings,
      counts,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
