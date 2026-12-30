import type {
  DeptAdminAssignment,
  EmployeeRecord,
  EmployeeSearchMatch,
  EmployeeServerCounts,
  ExitRequest,
  ManpowerMovement,
  PlantConfig,
  SectionTransfer,
  TenureCohort,
  UserAccessContext,
} from '../types';

const DB_NAME = 'bei_mp_quota_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

// Freshness windows (ms) that prevent unnecessary Firestore reads on F5 browser refresh
export const ACCESS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const CORE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const ANALYTICS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const LAZY_LIST_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_SEARCH_CACHE_ENTRIES = 30;

export interface CachedAccessBundle {
  access: UserAccessContext;
  savedAt: number;
}

export interface CachedCoreBundle {
  config: PlantConfig;
  counts: EmployeeServerCounts;
  exitRequests: ExitRequest[];
  deptAdmins: DeptAdminAssignment[];
  savedAt: number;
  lastSyncedAt: number;
}

export interface CachedAnalyticsBundle {
  employees: EmployeeRecord[];
  movements: ManpowerMovement[];
  cohorts: TenureCohort[];
  truncated: boolean;
  savedAt: number;
  lastSyncedAt: number;
}

export interface CachedArrivalsBundle {
  monthKey: string;
  rows: EmployeeRecord[];
  savedAt: number;
}

export interface CachedTransfersBundle {
  rows: SectionTransfer[];
  savedAt: number;
  lastSyncedAt: number;
}

export interface CachedSearchEntry {
  key: string;
  matches: EmployeeSearchMatch[];
  hasMore: boolean;
  docsRead: number;
  usedFallback: boolean;
  savedAt: number;
}

// In-memory fallback mirror for fast synchronous access & restricted-storage environments
const memoryStore = new Map<string, unknown>();
const searchLruCache = new Map<string, CachedSearchEntry>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * Strips Firestore Timestamp class methods / FieldValue sentinels into clean JSON-serializable values
 * so IndexedDB structured cloning never fails or bloats storage.
 */
function sanitizeForCache<T>(val: T): T {
  if (val === null || val === undefined) return val;
  if (typeof val !== 'object') return val;
  if (val instanceof Date) return val.toISOString() as unknown as T;
  if (
    'toMillis' in (val as Record<string, unknown>) &&
    typeof (val as unknown as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as unknown as { toMillis: () => number }).toMillis() as unknown as T;
  }
  if (Array.isArray(val)) {
    return val.map((item) => sanitizeForCache(item)) as unknown as T;
  }
  const obj = val as Record<string, unknown>;
  // Drop Firestore serverTimestamp FieldValue sentinel objects
  if ('_methodName' in obj) {
    return Date.now() as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'function') continue;
    out[k] = sanitizeForCache(v);
  }
  return out as T;
}

async function idbGet<T>(key: string): Promise<T | null> {
  if (memoryStore.has(key)) {
    return memoryStore.get(key) as T;
  }
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = (req.result as T | undefined) ?? null;
        if (result !== null) {
          memoryStore.set(key, result);
        }
        resolve(result);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const clean = sanitizeForCache(value);
  memoryStore.set(key, clean);
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(clean, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDeletePrefix(prefix: string): Promise<void> {
  for (const k of Array.from(memoryStore.keys())) {
    if (k.startsWith(prefix)) memoryStore.delete(k);
  }
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllLocalQuotaCaches(): Promise<void> {
  memoryStore.clear();
  searchLruCache.clear();
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function isFresh(savedAt: number | undefined, ttlMs: number): boolean {
  if (!savedAt) return false;
  return Date.now() - savedAt < ttlMs;
}

// --- Typed Cache Accessors ---

export function getCachedAccess(uid: string): Promise<CachedAccessBundle | null> {
  return idbGet<CachedAccessBundle>(`access:${uid}`);
}

export function setCachedAccess(uid: string, access: UserAccessContext): Promise<void> {
  return idbSet<CachedAccessBundle>(`access:${uid}`, {
    access,
    savedAt: Date.now(),
  });
}

export function getCachedCore(scopeKey: string): Promise<CachedCoreBundle | null> {
  return idbGet<CachedCoreBundle>(`core:${scopeKey}`);
}

export function setCachedCore(
  scopeKey: string,
  bundle: Omit<CachedCoreBundle, 'savedAt'> & { savedAt?: number }
): Promise<void> {
  const now = Date.now();
  return idbSet<CachedCoreBundle>(`core:${scopeKey}`, {
    ...bundle,
    savedAt: bundle.savedAt ?? now,
    lastSyncedAt: bundle.lastSyncedAt || now,
  });
}

export function getCachedAnalytics(scopeKey: string): Promise<CachedAnalyticsBundle | null> {
  return idbGet<CachedAnalyticsBundle>(`analytics:${scopeKey}`);
}

export function setCachedAnalytics(
  scopeKey: string,
  bundle: Omit<CachedAnalyticsBundle, 'savedAt'> & { savedAt?: number }
): Promise<void> {
  const now = Date.now();
  return idbSet<CachedAnalyticsBundle>(`analytics:${scopeKey}`, {
    ...bundle,
    savedAt: bundle.savedAt ?? now,
    lastSyncedAt: bundle.lastSyncedAt || now,
  });
}

export function getCachedArrivals(monthKey: string): Promise<CachedArrivalsBundle | null> {
  return idbGet<CachedArrivalsBundle>(`arrivals:${monthKey}`);
}

export function setCachedArrivals(monthKey: string, rows: EmployeeRecord[]): Promise<void> {
  return idbSet<CachedArrivalsBundle>(`arrivals:${monthKey}`, {
    monthKey,
    rows,
    savedAt: Date.now(),
  });
}

export function clearCachedArrivals(): Promise<void> {
  return idbDeletePrefix('arrivals:');
}

export function getCachedTransfers(): Promise<CachedTransfersBundle | null> {
  return idbGet<CachedTransfersBundle>('transfers:all');
}

export function setCachedTransfers(
  rows: SectionTransfer[],
  lastSyncedAt?: number
): Promise<void> {
  const now = Date.now();
  return idbSet<CachedTransfersBundle>('transfers:all', {
    rows,
    savedAt: now,
    lastSyncedAt: lastSyncedAt ?? now,
  });
}

// --- Deterministic Delta Merge Helper ---
export function mergeRecordsById<T extends { id: string }>(
  existing: T[],
  deltas: T[],
  maxItems?: number
): T[] {
  if (deltas.length === 0) return existing;
  const map = new Map<string, T>();
  for (const item of existing) {
    map.set(item.id, item);
  }
  for (const item of deltas) {
    map.set(item.id, item);
  }
  const merged = Array.from(map.values());
  return maxItems && merged.length > maxItems ? merged.slice(0, maxItems) : merged;
}

// --- LRU Search Cache (Eliminates Duplicate Search Reads + Tab Switch Refetches) ---

export function buildSearchCacheKey(params: {
  scopeKey: string;
  queryText: string;
  deptFilter: string;
  statusFilter: string;
  stateFilter: string;
  pageSize: number;
}): string {
  return [
    params.scopeKey,
    params.queryText.trim().toLowerCase(),
    params.deptFilter,
    params.statusFilter,
    params.stateFilter,
    String(params.pageSize),
  ].join('|');
}

export function getCachedSearchResult(key: string): CachedSearchEntry | null {
  const entry = searchLruCache.get(key);
  if (!entry) return null;
  if (!isFresh(entry.savedAt, SEARCH_CACHE_TTL_MS)) {
    searchLruCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  searchLruCache.delete(key);
  searchLruCache.set(key, entry);
  return entry;
}

export function setCachedSearchResult(
  key: string,
  entry: Omit<CachedSearchEntry, 'key' | 'savedAt'>
): void {
  if (searchLruCache.has(key)) {
    searchLruCache.delete(key);
  } else if (searchLruCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
    const oldestKey = searchLruCache.keys().next().value;
    if (oldestKey) searchLruCache.delete(oldestKey);
  }
  searchLruCache.set(key, {
    ...entry,
    key,
    savedAt: Date.now(),
  });
}

export function clearSearchCache(): void {
  searchLruCache.clear();
}

/**
 * Surgically patches a single modified employee across all cached search results so that
 * Edit MP, Mutasi Section, Resign Submission, Approval, Rejection, and Skill Assessment
 * require ZERO re-reads from Firestore!
 */
export function patchEmployeeInSearchCache(
  employeeId: string,
  patch: Partial<EmployeeRecord>
): void {
  for (const [key, entry] of searchLruCache.entries()) {
    let touched = false;
    const nextMatches = entry.matches
      .map((m) => {
        if (m.employee.id !== employeeId) return m;
        touched = true;
        return {
          ...m,
          employee: {
            ...m.employee,
            ...patch,
          },
        };
      })
      .filter((m) => {
        // Respect dept/state filter encoded in the cache key if those fields changed
        const parts = key.split('|');
        const deptFilter = parts[2] || 'ALL';
        const statusFilter = parts[3] || 'ALL';
        const stateFilter = parts[4] || 'ALL';
        if (deptFilter !== 'ALL' && m.employee.process !== deptFilter) return false;
        if (statusFilter !== 'ALL' && m.employee.status !== statusFilter) return false;
        if (stateFilter !== 'ALL' && m.employee.employmentState !== stateFilter) return false;
        return true;
      });
    if (touched) {
      searchLruCache.set(key, {
        ...entry,
        matches: nextMatches,
      });
    }
  }
}
