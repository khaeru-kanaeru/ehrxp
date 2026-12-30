import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  ArrowRightLeft,
  BarChart3,
  Calculator,
  Database,
  DollarSign,
  Factory,
  FileText,
  GraduationCap,
  LayoutGrid,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  PanelLeft,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AppView,
  DeptAdminAssignment,
  EmployeeRecord,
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
} from './types';
import { getOrderedProcessNames } from './lib/analytics';
import {
  buildComputedPeriodFromEmployees,
  buildTrailingPeriodsFromEmployees,
  computeEmployeeAlignmentSeries,
  computeEmployeeCapacity,
  computeEmployeeSalary,
  computeEmployeeTenureSummary,
  computeEmployeeWorkforceCost,
} from './lib/employeeAnalytics';
import { auth, googleProvider, isQuotaExceededError } from './lib/firebase';
import {
  GENERAL_ADMIN_EMAIL,
  approveExitRequest,
  clearAllManpowerData,
  deleteDeptAdminAssignment,
  getEmployeeCountsServerSide,
  importEmployeesMpInBatch,
  loadAnalyticsDataset,
  loadCoreWorkspaceData,
  loadMonthArrivalsServerSide,
  loadRecentTransfersServerSide,
  rejectExitRequest,
  resetAndSeedSampleDatabaseMp,
  resolveUserAccess,
  saveDeptAdminAssignment,
  savePlantDepartments,
  savePlantSettings,
  submitExitRequest,
  transferEmployeeSection,
  updateEmployeeDetails,
  updateEmployeeSkill,
} from './lib/firestoreService';
import {
  ACCESS_CACHE_TTL_MS,
  ANALYTICS_CACHE_TTL_MS,
  CORE_CACHE_TTL_MS,
  LAZY_LIST_CACHE_TTL_MS,
  clearAllLocalQuotaCaches,
  clearCachedArrivals,
  clearSearchCache,
  getCachedAccess,
  getCachedAnalytics,
  getCachedArrivals,
  getCachedCore,
  getCachedTransfers,
  isFresh,
  mergeRecordsById,
  patchEmployeeInSearchCache,
  setCachedAccess,
  setCachedAnalytics,
  setCachedArrivals,
  setCachedCore,
  setCachedTransfers,
} from './lib/localQuotaCache';
import { AdminAccessView } from './components/AdminAccessView';
import { ApprovalsView } from './components/ApprovalsView';
import { CapacityView } from './components/CapacityView';
import { DatabaseMpView, type EmployeeMutationEvent } from './components/DatabaseMpView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExecutiveOverviewView } from './components/ExecutiveOverviewView';
import { ExecutivePrintSheet } from './components/ExecutivePrintSheet';
import { MpInView } from './components/MpInView';
import { MutasiSectionView } from './components/MutasiSectionView';
import { OverviewMatrixView } from './components/OverviewMatrixView';
import { SettingsView } from './components/SettingsView';
import { TenureSkillView } from './components/TenureSkillView';
import {
  NoticeRow,
  type ToastItem,
  ToastStack,
  type Tone,
} from './components/UiPrimitives';
import { WhatIfView } from './components/WhatIfView';
import { WorkforceCostView } from './components/WorkforceCostView';

interface NavMeta {
  id: AppView;
  label: string;
  deptLabel?: string;
  category: 'Operasional Admin' | 'Executive & Manager' | 'Administrasi Sistem';
  icon: React.ComponentType<{ className?: string }>;
  deptAllowed: boolean;
}

const OPERATIONAL_NAV: NavMeta[] = [
  {
    id: 'database',
    label: 'Database MP',
    category: 'Operasional Admin',
    icon: Users,
    deptAllowed: true,
  },
  {
    id: 'overview',
    label: 'Overview',
    category: 'Operasional Admin',
    icon: LayoutGrid,
    deptAllowed: true,
  },
  {
    id: 'mp_in',
    label: 'Input MP In',
    category: 'Operasional Admin',
    icon: UserPlus,
    deptAllowed: false,
  },
  {
    id: 'mutasi',
    label: 'Mutasi Section',
    category: 'Operasional Admin',
    icon: ArrowRightLeft,
    deptAllowed: false,
  },
  {
    id: 'approvals',
    label: 'Approval Resign',
    deptLabel: 'Status Resign',
    category: 'Operasional Admin',
    icon: UserCheck,
    deptAllowed: true,
  },
];

const MANAGER_NAV: NavMeta[] = [
  {
    id: 'mgr_overview',
    label: 'Executive Overview',
    category: 'Executive & Manager',
    icon: BarChart3,
    deptAllowed: false,
  },
  {
    id: 'mgr_tenure',
    label: 'Tenure & Skill',
    category: 'Executive & Manager',
    icon: GraduationCap,
    deptAllowed: false,
  },
  {
    id: 'mgr_capacity',
    label: 'Production Capacity',
    category: 'Executive & Manager',
    icon: Factory,
    deptAllowed: false,
  },
  {
    id: 'mgr_cost',
    label: 'Workforce Cost',
    category: 'Executive & Manager',
    icon: DollarSign,
    deptAllowed: false,
  },
  {
    id: 'mgr_whatif',
    label: 'What-If Simulator',
    category: 'Executive & Manager',
    icon: Calculator,
    deptAllowed: false,
  },
];

const SYSTEM_NAV: NavMeta[] = [
  {
    id: 'admin_access',
    label: 'Akses Admin Dept',
    category: 'Administrasi Sistem',
    icon: ShieldCheck,
    deptAllowed: false,
  },
  {
    id: 'settings',
    label: 'Parameter Setting',
    category: 'Administrasi Sistem',
    icon: Settings,
    deptAllowed: false,
  },
];

const ALL_NAV: NavMeta[] = [...OPERATIONAL_NAV, ...MANAGER_NAV, ...SYSTEM_NAV];

const ANALYTICS_VIEWS: Set<AppView> = new Set([
  'overview',
  'mgr_overview',
  'mgr_tenure',
  'mgr_capacity',
  'mgr_cost',
  'mgr_whatif',
]);

const EMPTY_COUNTS: EmployeeServerCounts = {
  total: 0,
  active: 0,
  pendingExit: 0,
  exited: 0,
};

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function DashboardShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [accessLoading, setAccessLoading] = useState(false);
  const [access, setAccess] = useState<UserAccessContext | null>(null);

  const [loadingData, setLoadingData] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clearProgress, setClearProgress] = useState<string | null>(null);

  // Lightweight core workspace state (IndexedDB-hydrated, ZERO bulk downloads on boot/F5!)
  const [config, setConfig] = useState<PlantConfig | null>(null);
  const [counts, setCounts] = useState<EmployeeServerCounts>(EMPTY_COUNTS);
  const [scopedCounts, setScopedCounts] = useState<EmployeeServerCounts>(EMPTY_COUNTS);
  const [exitRequests, setExitRequests] = useState<ExitRequest[]>([]);
  const [deptAdmins, setDeptAdmins] = useState<DeptAdminAssignment[]>([]);

  // Lazy-loaded view caches (backed by IndexedDB + Delta Sync)
  const [arrivals, setArrivals] = useState<EmployeeRecord[]>([]);
  const [arrivalsLoadedMonth, setArrivalsLoadedMonth] = useState<string | null>(null);

  const [transfers, setTransfers] = useState<SectionTransfer[]>([]);
  const [transfersLoaded, setTransfersLoaded] = useState(false);
  const [transfersLoading, setTransfersLoading] = useState(false);

  const [analyticsEmployees, setAnalyticsEmployees] = useState<EmployeeRecord[]>([]);
  const [movements, setMovements] = useState<ManpowerMovement[]>([]);
  const [cohorts, setCohorts] = useState<TenureCohort[]>([]);
  const [analyticsLoadedScope, setAnalyticsLoadedScope] = useState<string | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsTruncated, setAnalyticsTruncated] = useState(false);

  // Surgical search-table patching event (avoids re-querying Firestore after CRUD edits!)
  const [mutationEvent, setMutationEvent] = useState<EmployeeMutationEvent>({
    seq: 0,
    type: 'reset',
  });

  // Sync timestamp refs for write-through cache persistence & anti-spam cooldown
  const coreLastSyncedAtRef = useRef<number>(0);
  const analyticsLastSyncedAtRef = useRef<number>(0);
  const transfersLastSyncedAtRef = useRef<number>(0);
  const lastManualSyncAtRef = useRef<number>(0);

  // General Admin optional Dept Admin preview simulator
  const [previewDept, setPreviewDept] = useState<string>('');

  const currentMonthKey = useMemo(() => getCurrentMonthKey(), []);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(currentMonthKey);

  // Default to Database MP so opening the app is instantaneous & zero-freeze
  const [activeView, setActiveView] = useState<AppView>('database');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((tone: Tone, message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const emitEmployeePatch = useCallback(
    (employeeId: string, patch: Partial<EmployeeRecord>) => {
      patchEmployeeInSearchCache(employeeId, patch);
      setMutationEvent((prev) => ({
        seq: prev.seq + 1,
        type: 'patch',
        employeeId,
        patch,
      }));
    },
    []
  );

  const emitSearchReset = useCallback(() => {
    clearSearchCache();
    setMutationEvent((prev) => ({
      seq: prev.seq + 1,
      type: 'reset',
    }));
  }, []);

  const invalidateLazyCaches = useCallback(() => {
    setArrivalsLoadedMonth(null);
    setTransfersLoaded(false);
    setAnalyticsLoadedScope(null);
    setAnalyticsTruncated(false);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const getBaseScopeKey = useCallback(
    (nextAccess: UserAccessContext) =>
      `${nextAccess.role}:${(nextAccess.departments || []).join(',')}`,
    []
  );

  const refreshCore = useCallback(
    async (
      currentUser: User,
      options?: { forceNetwork?: boolean; bypassDelta?: boolean; resetLazy?: boolean }
    ) => {
      const forceNetwork = Boolean(options?.forceNetwork);
      const bypassDelta = Boolean(options?.bypassDelta);
      const resetLazy = Boolean(options?.resetLazy);

      let nextAccess: UserAccessContext | null = null;
      if (!forceNetwork) {
        const cachedAccess = await getCachedAccess(currentUser.uid);
        if (cachedAccess && isFresh(cachedAccess.savedAt, ACCESS_CACHE_TTL_MS)) {
          nextAccess = cachedAccess.access;
          setAccess(nextAccess);
        }
      }

      if (!nextAccess) {
        setAccessLoading(true);
        try {
          nextAccess = await resolveUserAccess(currentUser);
          setAccess(nextAccess);
          if (nextAccess.role !== 'unauthorized') {
            await setCachedAccess(currentUser.uid, nextAccess);
          }
        } catch (err) {
          if (isQuotaExceededError(err)) {
            const staleAccess = await getCachedAccess(currentUser.uid);
            if (staleAccess) {
              nextAccess = staleAccess.access;
              setAccess(nextAccess);
              notify(
                'warn',
                'Kuota baca harian Firebase sedang penuh — sesi dilanjutkan memakai cache lokal.'
              );
            } else {
              throw err;
            }
          } else {
            throw err;
          }
        } finally {
          setAccessLoading(false);
        }
      }

      if (!nextAccess || nextAccess.role === 'unauthorized') {
        setConfig(null);
        setCounts(EMPTY_COUNTS);
        setScopedCounts(EMPTY_COUNTS);
        setExitRequests([]);
        setDeptAdmins([]);
        setArrivals([]);
        setTransfers([]);
        setAnalyticsEmployees([]);
        setMovements([]);
        setCohorts([]);
        invalidateLazyCaches();
        setLoadingData(false);
        return;
      }

      const baseScopeKey = getBaseScopeKey(nextAccess);
      const cachedCore = bypassDelta ? null : await getCachedCore(baseScopeKey);

      // Instant hydration from IndexedDB on F5 refresh (zero blank screen!)
      if (cachedCore) {
        setConfig(cachedCore.config);
        setCounts(cachedCore.counts);
        setScopedCounts(cachedCore.counts);
        setExitRequests(cachedCore.exitRequests);
        setDeptAdmins(cachedCore.deptAdmins);
        coreLastSyncedAtRef.current = cachedCore.lastSyncedAt;

        if (nextAccess.role === 'dept_admin') {
          setActiveView((prev) =>
            prev === 'database' || prev === 'approvals' || prev === 'overview'
              ? prev
              : 'database'
          );
        }

        // Fresh cache on browser refresh -> 0 Firestore reads!
        if (!forceNetwork && isFresh(cachedCore.savedAt, CORE_CACHE_TTL_MS)) {
          setLoadingData(false);
          return;
        }
      } else {
        setLoadingData(true);
      }

      try {
        const data = await loadCoreWorkspaceData(currentUser, nextAccess, cachedCore);
        if (data.config) {
          setConfig(data.config);
          setCounts(data.counts);
          setScopedCounts(data.counts);
          setExitRequests(data.exitRequests);
          setDeptAdmins(data.deptAdmins);
          coreLastSyncedAtRef.current = data.syncedAt;

          await setCachedCore(baseScopeKey, {
            config: data.config,
            counts: data.counts,
            exitRequests: data.exitRequests,
            deptAdmins: data.deptAdmins,
            lastSyncedAt: data.syncedAt,
          });
        }

        if (resetLazy) {
          invalidateLazyCaches();
          emitSearchReset();
        }

        if (nextAccess.role === 'dept_admin') {
          setActiveView((prev) =>
            prev === 'database' || prev === 'approvals' || prev === 'overview'
              ? prev
              : 'database'
          );
        }
      } catch (err) {
        if (cachedCore) {
          notify(
            'warn',
            isQuotaExceededError(err)
              ? 'Kuota baca harian Firebase tercapai — menampilkan data terakhir dari cache lokal.'
              : 'Koneksi sedang terbatas — menampilkan data terakhir dari cache lokal.'
          );
        } else {
          notify(
            'bad',
            isQuotaExceededError(err)
              ? 'Kuota baca harian Firebase tercapai. Kuota akan reset otomatis setiap hari (tengah malam waktu Pasifik).'
              : err instanceof Error
                ? err.message
                : 'Gagal memuat data workspace.'
          );
        }
      } finally {
        setAccessLoading(false);
        setLoadingData(false);
      }
    },
    [getBaseScopeKey, invalidateLazyCaches, emitSearchReset, notify]
  );

  useEffect(() => {
    if (!authReady || !user) {
      setAccess(null);
      setConfig(null);
      setCounts(EMPTY_COUNTS);
      setScopedCounts(EMPTY_COUNTS);
      setExitRequests([]);
      setDeptAdmins([]);
      setArrivals([]);
      setTransfers([]);
      setAnalyticsEmployees([]);
      setMovements([]);
      setCohorts([]);
      setPreviewDept('');
      invalidateLazyCaches();
      return;
    }
    void refreshCore(user, { forceNetwork: false, resetLazy: false });
  }, [authReady, user, refreshCore, invalidateLazyCaches]);

  // Effective role & scope
  const isTrueGeneralAdmin = access?.role === 'general_admin';
  const effectiveIsGeneralAdmin = isTrueGeneralAdmin && !previewDept;
  const effectiveAllowedDepartments = useMemo(() => {
    if (isTrueGeneralAdmin) {
      return previewDept ? [previewDept] : [];
    }
    return access?.departments || [];
  }, [isTrueGeneralAdmin, previewDept, access]);

  const effectiveScopeKey = `${effectiveIsGeneralAdmin}:${effectiveAllowedDepartments.join(',')}`;
  const baseScopeKey = useMemo(
    () => (access ? getBaseScopeKey(access) : ''),
    [access, getBaseScopeKey]
  );

  // Persist helper for Write-Through Core updates (0 Firestore reads!)
  const persistCoreWriteThrough = useCallback(
    (next: {
      config?: PlantConfig | null;
      counts?: EmployeeServerCounts;
      exitRequests?: ExitRequest[];
      deptAdmins?: DeptAdminAssignment[];
    }) => {
      if (!baseScopeKey) return;
      const finalConfig = next.config ?? config;
      if (!finalConfig) return;
      void setCachedCore(baseScopeKey, {
        config: finalConfig,
        counts: next.counts ?? counts,
        exitRequests: next.exitRequests ?? exitRequests,
        deptAdmins: next.deptAdmins ?? deptAdmins,
        lastSyncedAt: coreLastSyncedAtRef.current || Date.now(),
      });
    },
    [baseScopeKey, config, counts, exitRequests, deptAdmins]
  );

  // Update counts when General Admin switches preview department (prefers local analytics cache -> 0 reads!)
  useEffect(() => {
    if (!config || !access || access.role === 'unauthorized') return;
    if (isTrueGeneralAdmin && previewDept) {
      if (analyticsEmployees.length > 0 && analyticsLoadedScope === 'true:') {
        const deptRows = analyticsEmployees.filter((e) => e.process === previewDept);
        setScopedCounts({
          total: deptRows.length,
          active: deptRows.filter((e) => e.employmentState === 'active').length,
          pendingExit: deptRows.filter((e) => e.employmentState === 'pending_exit').length,
          exited: deptRows.filter((e) => e.employmentState === 'exited').length,
        });
        return;
      }
      let cancelled = false;
      void getEmployeeCountsServerSide(false, [previewDept]).then((c) => {
        if (!cancelled) setScopedCounts(c);
      });
      return () => {
        cancelled = true;
      };
    }
    setScopedCounts(counts);
  }, [
    config,
    access,
    isTrueGeneralAdmin,
    previewDept,
    counts,
    analyticsEmployees,
    analyticsLoadedScope,
  ]);

  const deptNavItems = useMemo(
    () => [OPERATIONAL_NAV[0], OPERATIONAL_NAV[4], OPERATIONAL_NAV[1]],
    []
  );

  useEffect(() => {
    const allowedIds: AppView[] = effectiveIsGeneralAdmin
      ? ALL_NAV.map((i) => i.id)
      : deptNavItems.map((i) => i.id);
    if (!allowedIds.includes(activeView)) {
      setActiveView('database');
    }
  }, [deptNavItems, activeView, effectiveIsGeneralAdmin]);

  // --- Lazy Loaders (IndexedDB-first + Delta Sync so refreshes & tab switches cost ~0 reads!) ---

  // 1. Input MP In arrivals for selected month
  useEffect(() => {
    if (!config || !effectiveIsGeneralAdmin || activeView !== 'mp_in') return;
    if (counts.total === 0) {
      setArrivals([]);
      setArrivalsLoadedMonth(selectedMonthKey);
      return;
    }
    if (arrivalsLoadedMonth === selectedMonthKey) return;
    let cancelled = false;

    void (async () => {
      const cached = await getCachedArrivals(selectedMonthKey);
      if (cancelled) return;
      if (cached) {
        setArrivals(cached.rows);
        if (isFresh(cached.savedAt, LAZY_LIST_CACHE_TTL_MS)) {
          setArrivalsLoadedMonth(selectedMonthKey);
          return;
        }
      }
      try {
        const rows = await loadMonthArrivalsServerSide(selectedMonthKey, 60);
        if (!cancelled) {
          setArrivals(rows);
          setArrivalsLoadedMonth(selectedMonthKey);
          await setCachedArrivals(selectedMonthKey, rows);
        }
      } catch (err) {
        if (!cancelled && !cached && isQuotaExceededError(err)) {
          notify('warn', 'Kuota baca harian tercapai — daftar MP In bulan ini belum dapat dimuat.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    config,
    effectiveIsGeneralAdmin,
    activeView,
    selectedMonthKey,
    counts.total,
    arrivalsLoadedMonth,
    notify,
  ]);

  // 2. Recent transfers for Mutasi Section (IndexedDB + Delta Sync!)
  useEffect(() => {
    if (!config || !effectiveIsGeneralAdmin || activeView !== 'mutasi') return;
    if (transfersLoaded) return;
    let cancelled = false;

    void (async () => {
      const cached = await getCachedTransfers();
      if (cancelled) return;
      if (cached) {
        setTransfers(cached.rows);
        transfersLastSyncedAtRef.current = cached.lastSyncedAt;
        if (isFresh(cached.savedAt, LAZY_LIST_CACHE_TTL_MS)) {
          setTransfersLoaded(true);
          return;
        }
      } else {
        setTransfersLoading(true);
      }

      try {
        const res = await loadRecentTransfersServerSide(40, cached);
        if (!cancelled) {
          setTransfers(res.rows);
          transfersLastSyncedAtRef.current = res.syncedAt;
          setTransfersLoaded(true);
          await setCachedTransfers(res.rows, res.syncedAt);
        }
      } catch (err) {
        if (!cancelled) {
          if (cached) {
            setTransfersLoaded(true);
          } else if (isQuotaExceededError(err)) {
            notify('warn', 'Kuota baca harian tercapai — riwayat mutasi belum dapat disinkronkan.');
          }
        }
      } finally {
        if (!cancelled) setTransfersLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [config, effectiveIsGeneralAdmin, activeView, transfersLoaded, notify]);

  // 3. Analytics dataset ONLY for Overview, Executive/Manager tabs, or Executive PDF
  // Uses IndexedDB persistent snapshot + Delta Sync (0 reads on fresh refresh, ~0-10 reads on delta!)
  const needsAnalytics = ANALYTICS_VIEWS.has(activeView) || printOpen;
  useEffect(() => {
    if (!config || !access || access.role === 'unauthorized' || !needsAnalytics) return;
    if (scopedCounts.total === 0) {
      setAnalyticsEmployees([]);
      setMovements([]);
      setCohorts([]);
      setAnalyticsTruncated(false);
      setAnalyticsLoadedScope(effectiveScopeKey);
      return;
    }
    if (analyticsLoadedScope === effectiveScopeKey) return;
    let cancelled = false;

    void (async () => {
      const cached = await getCachedAnalytics(effectiveScopeKey);
      if (cancelled) return;

      const expectedCapped = Math.min(scopedCounts.total, 5000);
      if (cached && cached.employees.length > 0) {
        setAnalyticsEmployees(cached.employees);
        setMovements(cached.movements);
        setCohorts(cached.cohorts);
        setAnalyticsTruncated(cached.truncated);
        analyticsLastSyncedAtRef.current = cached.lastSyncedAt;

        // Fresh IndexedDB snapshot matching server count -> 0 Firestore reads!
        if (
          isFresh(cached.savedAt, ANALYTICS_CACHE_TTL_MS) &&
          cached.employees.length === expectedCapped
        ) {
          setAnalyticsLoadedScope(effectiveScopeKey);
          return;
        }
      } else {
        setAnalyticsLoading(true);
      }

      try {
        const res = await loadAnalyticsDataset(
          effectiveIsGeneralAdmin,
          effectiveAllowedDepartments,
          5000,
          cached,
          scopedCounts.total
        );
        if (!cancelled) {
          setAnalyticsEmployees(res.employees);
          setMovements(res.movements);
          setCohorts(res.cohorts);
          setAnalyticsTruncated(res.truncated);
          analyticsLastSyncedAtRef.current = res.syncedAt;
          setAnalyticsLoadedScope(effectiveScopeKey);
          await setCachedAnalytics(effectiveScopeKey, {
            employees: res.employees,
            movements: res.movements,
            cohorts: res.cohorts,
            truncated: res.truncated,
            lastSyncedAt: res.syncedAt,
          });
        }
      } catch (err) {
        if (!cancelled) {
          if (cached && cached.employees.length > 0) {
            setAnalyticsLoadedScope(effectiveScopeKey);
            notify(
              'warn',
              isQuotaExceededError(err)
                ? 'Kuota baca harian Firebase tercapai — menampilkan analitik dari cache lokal.'
                : 'Gagal sinkronisasi analitik — menampilkan data dari cache lokal.'
            );
          } else {
            notify(
              'bad',
              isQuotaExceededError(err)
                ? 'Kuota baca harian Firebase tercapai. Analitik belum dapat dimuat dari server.'
                : err instanceof Error
                  ? err.message
                  : 'Gagal memuat dataset analitik.'
            );
          }
        }
      } finally {
        if (!cancelled) setAnalyticsLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    config,
    access,
    needsAnalytics,
    scopedCounts.total,
    analyticsLoadedScope,
    effectiveScopeKey,
    effectiveIsGeneralAdmin,
    effectiveAllowedDepartments,
    notify,
  ]);

  const pendingExitCount = useMemo(() => {
    const scoped = effectiveIsGeneralAdmin
      ? exitRequests
      : exitRequests.filter((r) => effectiveAllowedDepartments.includes(r.process));
    return scoped.filter((r) => r.requestStatus === 'pending').length;
  }, [exitRequests, effectiveIsGeneralAdmin, effectiveAllowedDepartments]);

  const orderedProcessNames = useMemo(
    () => (config ? getOrderedProcessNames(config) : []),
    [config]
  );

  // --- Live Employee-Driven Executive & Manager Analytics (Only computed when loaded) ---
  const todayStr = new Date().toISOString().slice(0, 10);

  const computedPeriod = useMemo(() => {
    if (!config || !needsAnalytics) return null;
    return buildComputedPeriodFromEmployees(
      config,
      analyticsEmployees,
      selectedMonthKey,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, selectedMonthKey, todayStr]);

  const tenureSummary = useMemo(() => {
    if (!config || !needsAnalytics) return null;
    return computeEmployeeTenureSummary(
      config,
      analyticsEmployees,
      selectedMonthKey,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, selectedMonthKey, todayStr]);

  const capacityMetrics = useMemo(() => {
    if (!config || !needsAnalytics) return null;
    return computeEmployeeCapacity(
      config,
      analyticsEmployees,
      selectedMonthKey,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, selectedMonthKey, todayStr]);

  const salaryMetrics = useMemo(() => {
    if (!config || !needsAnalytics) return null;
    return computeEmployeeSalary(
      config,
      analyticsEmployees,
      selectedMonthKey,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, selectedMonthKey, todayStr]);

  const costMetrics = useMemo(() => {
    if (!config || !needsAnalytics) return null;
    return computeEmployeeWorkforceCost(
      config,
      analyticsEmployees,
      movements,
      selectedMonthKey,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, movements, selectedMonthKey, todayStr]);

  const alignmentSeries = useMemo(() => {
    if (!config || !needsAnalytics) return [];
    return computeEmployeeAlignmentSeries(
      config,
      analyticsEmployees,
      movements,
      selectedMonthKey,
      6,
      todayStr
    );
  }, [config, needsAnalytics, analyticsEmployees, movements, selectedMonthKey, todayStr]);

  const trailingPeriods = useMemo(() => {
    if (!config || activeView !== 'mgr_overview') return [];
    return buildTrailingPeriodsFromEmployees(
      config,
      analyticsEmployees,
      selectedMonthKey,
      6,
      todayStr
    );
  }, [config, activeView, analyticsEmployees, selectedMonthKey, todayStr]);

  // --- Action Handlers (Write-Through Cache: ZERO unnecessary post-CRUD reads!) ---
  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk dengan Google.'
      );
    }
  };

  const handleSignOut = async () => {
    await clearAllLocalQuotaCaches();
    await signOut(auth);
  };

  const getIdToken = useCallback(async () => {
    if (!user) throw new Error('Sesi pengguna tidak aktif.');
    return user.getIdToken();
  }, [user]);

  // Smart Delta Sync (Toolbar button with 10s anti-spam cooldown!)
  const handleSmartSync = async () => {
    if (!user || syncing || busy) return;
    const now = Date.now();
    if (now - lastManualSyncAtRef.current < 10_000) {
      notify('neutral', 'Data baru saja disinkronkan. Tunggu beberapa detik sebelum sync ulang.');
      return;
    }
    lastManualSyncAtRef.current = now;
    setSyncing(true);
    try {
      await refreshCore(user, { forceNetwork: true, bypassDelta: false, resetLazy: false });
      clearSearchCache();

      // Delta-sync active lazy view if currently open
      if (needsAnalytics && scopedCounts.total > 0) {
        const cached = await getCachedAnalytics(effectiveScopeKey);
        const res = await loadAnalyticsDataset(
          effectiveIsGeneralAdmin,
          effectiveAllowedDepartments,
          5000,
          cached,
          scopedCounts.total
        );
        setAnalyticsEmployees(res.employees);
        setMovements(res.movements);
        setCohorts(res.cohorts);
        setAnalyticsTruncated(res.truncated);
        analyticsLastSyncedAtRef.current = res.syncedAt;
        setAnalyticsLoadedScope(effectiveScopeKey);
        await setCachedAnalytics(effectiveScopeKey, {
          employees: res.employees,
          movements: res.movements,
          cohorts: res.cohorts,
          truncated: res.truncated,
          lastSyncedAt: res.syncedAt,
        });
      } else if (activeView === 'mutasi' && effectiveIsGeneralAdmin) {
        const cachedTr = await getCachedTransfers();
        const res = await loadRecentTransfersServerSide(40, cachedTr);
        setTransfers(res.rows);
        transfersLastSyncedAtRef.current = res.syncedAt;
        setTransfersLoaded(true);
        await setCachedTransfers(res.rows, res.syncedAt);
      } else if (activeView === 'mp_in' && effectiveIsGeneralAdmin) {
        const rows = await loadMonthArrivalsServerSide(selectedMonthKey, 60);
        setArrivals(rows);
        setArrivalsLoadedMonth(selectedMonthKey);
        await setCachedArrivals(selectedMonthKey, rows);
      }

      notify('good', 'Sinkronisasi delta selesai · Data terbaru sudah dimuat hemat kuota.');
    } catch (err) {
      notify(
        'warn',
        isQuotaExceededError(err)
          ? 'Kuota baca harian Firebase tercapai — data lokal tetap dipertahankan.'
          : err instanceof Error
            ? err.message
            : 'Sinkronisasi gagal.'
      );
    } finally {
      setSyncing(false);
    }
  };

  // Explicit full cache reset + reload (available in Parameter Setting)
  const handleForceFullSync = async () => {
    if (!user || busy) return;
    setBusy(true);
    try {
      await clearAllLocalQuotaCaches();
      await refreshCore(user, { forceNetwork: true, bypassDelta: true, resetLazy: true });
      notify('good', 'Cache lokal dibersihkan dan data disinkronkan penuh dari Firebase.');
    } catch (err) {
      notify(
        'bad',
        isQuotaExceededError(err)
          ? 'Kuota baca harian Firebase tercapai.'
          : err instanceof Error
            ? err.message
            : 'Gagal melakukan sinkronisasi penuh.'
      );
    } finally {
      setBusy(false);
    }
  };

  // Helper to persist analytics cache if already loaded in memory
  const persistAnalyticsWriteThrough = useCallback(
    (nextEmployees: EmployeeRecord[], nextMovements?: ManpowerMovement[], nextCohorts?: TenureCohort[]) => {
      if (analyticsLoadedScope !== effectiveScopeKey) return;
      void setCachedAnalytics(effectiveScopeKey, {
        employees: nextEmployees,
        movements: nextMovements ?? movements,
        cohorts: nextCohorts ?? cohorts,
        truncated: analyticsTruncated,
        lastSyncedAt: analyticsLastSyncedAtRef.current || Date.now(),
      });
    },
    [analyticsLoadedScope, effectiveScopeKey, movements, cohorts, analyticsTruncated]
  );

  const handleClearAllData = async () => {
    if (!user || !config) return;
    setBusy(true);
    setClearProgress('Memulai penghapusan seluruh data MP...');
    try {
      const { totalDeleted } = await clearAllManpowerData(
        config,
        (deleted, stage) => {
          setClearProgress(`${stage}... (${deleted} dokumen terhapus)`);
        }
      );
      setClearProgress(null);
      await clearAllLocalQuotaCaches();

      const nextConfig: PlantConfig = { ...config, baselineSeeded: false };
      setConfig(nextConfig);
      setCounts(EMPTY_COUNTS);
      setScopedCounts(EMPTY_COUNTS);
      setExitRequests([]);
      setArrivals([]);
      setArrivalsLoadedMonth(selectedMonthKey);
      setTransfers([]);
      setTransfersLoaded(true);
      setAnalyticsEmployees([]);
      setMovements([]);
      setCohorts([]);
      setAnalyticsTruncated(false);
      setAnalyticsLoadedScope(effectiveScopeKey);
      emitSearchReset();

      const nowMs = Date.now();
      coreLastSyncedAtRef.current = nowMs;
      analyticsLastSyncedAtRef.current = nowMs;
      if (baseScopeKey) {
        await setCachedCore(baseScopeKey, {
          config: nextConfig,
          counts: EMPTY_COUNTS,
          exitRequests: [],
          deptAdmins,
          lastSyncedAt: nowMs,
        });
      }

      notify(
        'good',
        `Berhasil mengosongkan seluruh database (${totalDeleted} dokumen terhapus).`
      );
    } catch (err) {
      setClearProgress(null);
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal mengosongkan data database.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetAndSeedSample = async () => {
    if (!user || !config) return;
    setBusy(true);
    setClearProgress('Menghapus data lama & menyiapkan sample...');
    try {
      const res = await resetAndSeedSampleDatabaseMp(
        user.uid,
        user.displayName || user.email || 'General Admin',
        config,
        (deleted, stage) => {
          setClearProgress(`${stage}... (${deleted} dok diproses)`);
        }
      );
      setClearProgress(null);
      await clearAllLocalQuotaCaches();

      const nowMs = Date.now();
      const nextConfig: PlantConfig = {
        ...config,
        baselineSeeded: true,
        settings: res.nextSettings,
      };
      const [selY, selM] = selectedMonthKey.split('-').map(Number);
      const nextArrivals = res.seededEmployees
        .filter((e) => e.joinYear === selY && e.joinMonth === selM)
        .slice(0, 60);

      setConfig(nextConfig);
      setCounts(res.counts);
      setScopedCounts(res.counts);
      setExitRequests(res.seededExitRequests);
      setTransfers(res.seededTransfers);
      setTransfersLoaded(true);
      setArrivals(nextArrivals);
      setArrivalsLoadedMonth(selectedMonthKey);
      setAnalyticsEmployees(res.seededEmployees);
      setMovements(res.seededMovements);
      setCohorts([]);
      setAnalyticsTruncated(false);
      setAnalyticsLoadedScope(effectiveScopeKey);
      emitSearchReset();

      coreLastSyncedAtRef.current = nowMs;
      analyticsLastSyncedAtRef.current = nowMs;
      transfersLastSyncedAtRef.current = nowMs;

      // Write-through straight into IndexedDB (0 refetch reads!)
      await Promise.all([
        baseScopeKey
          ? setCachedCore(baseScopeKey, {
              config: nextConfig,
              counts: res.counts,
              exitRequests: res.seededExitRequests,
              deptAdmins,
              lastSyncedAt: nowMs,
            })
          : Promise.resolve(),
        setCachedAnalytics(effectiveScopeKey, {
          employees: res.seededEmployees,
          movements: res.seededMovements,
          cohorts: [],
          truncated: false,
          lastSyncedAt: nowMs,
        }),
        setCachedTransfers(res.seededTransfers, nowMs),
        setCachedArrivals(selectedMonthKey, nextArrivals),
      ]);

      notify(
        'good',
        `Data lama dihapus (${res.legacyRemoved} dok) · ${res.employeesSeeded} karyawan Database MP, ${res.exitRequestsSeeded} data resign, & ${res.transfersSeeded} mutasi berhasil dimuat.`
      );
    } catch (err) {
      setClearProgress(null);
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal memuat data sample Database MP.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCommitMpIn = async (
    rows: ParsedMpInRow[],
    moveType: 'growth_hire' | 'replacement_hire' | 'transfer_in' | 'conversion_in',
    batchLabel: string
  ) => {
    if (!user) return;
    setBusy(true);
    setClearProgress(
      rows.length > 50 ? `Menyimpan ${rows.length} MP In ke database...` : null
    );
    try {
      const res = await importEmployeesMpInBatch(
        user.uid,
        rows,
        moveType,
        batchLabel,
        (completed, total) => {
          if (total > 100) {
            setClearProgress(
              `Menyimpan data MP In secara bertahap... (${completed} / ${total} operasi selesai)`
            );
          }
        }
      );
      setClearProgress(null);

      // Write-through state & IndexedDB update -> 0 Firestore reads after MP In!
      const nextCounts: EmployeeServerCounts = {
        total: counts.total + res.employeesInserted,
        active: counts.active + res.employeesInserted,
        pendingExit: counts.pendingExit,
        exited: counts.exited,
      };
      setCounts(nextCounts);
      if (!previewDept) {
        setScopedCounts(nextCounts);
      }

      if (analyticsLoadedScope === effectiveScopeKey) {
        const nextAnalyticsEmps = mergeRecordsById(analyticsEmployees, res.createdEmployees, 5000);
        const nextMovs = mergeRecordsById(movements, res.createdMovements, 600);
        const nextCohorts = mergeRecordsById(cohorts, res.createdCohorts, 400);
        setAnalyticsEmployees(nextAnalyticsEmps);
        setMovements(nextMovs);
        setCohorts(nextCohorts);
        persistAnalyticsWriteThrough(nextAnalyticsEmps, nextMovs, nextCohorts);
      } else {
        // Patch cached analytics in IndexedDB if one exists, otherwise leave lazy
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            employees: mergeRecordsById(cachedAnalytics.employees, res.createdEmployees, 5000),
            movements: mergeRecordsById(cachedAnalytics.movements, res.createdMovements, 600),
            cohorts: mergeRecordsById(cachedAnalytics.cohorts, res.createdCohorts, 400),
            truncated: cachedAnalytics.truncated,
            lastSyncedAt: cachedAnalytics.lastSyncedAt,
          });
        }
      }

      const [selY, selM] = selectedMonthKey.split('-').map(Number);
      const addedThisMonth = res.createdEmployees.filter(
        (e) => e.joinYear === selY && e.joinMonth === selM
      );
      if (addedThisMonth.length > 0) {
        const nextArrivals = [...addedThisMonth, ...arrivals].slice(0, 60);
        setArrivals(nextArrivals);
        setArrivalsLoadedMonth(selectedMonthKey);
        await setCachedArrivals(selectedMonthKey, nextArrivals);
      } else {
        await clearCachedArrivals();
      }

      persistCoreWriteThrough({ counts: nextCounts });
      clearSearchCache();

      notify(
        'good',
        `${res.employeesInserted} MP baru masuk ke Database MP dan tercatat sebagai MP In bulan berjalan.`
      );
    } catch (err) {
      setClearProgress(null);
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan data MP In.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateEmployee = async (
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
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      const empPatch = await updateEmployeeDetails(employeeId, patch);

      // Write-through local patching -> 0 Firestore reads!
      if (analyticsEmployees.length > 0) {
        const nextAnalyticsEmps = analyticsEmployees.map((e) =>
          e.id === employeeId ? { ...e, ...empPatch } : e
        );
        setAnalyticsEmployees(nextAnalyticsEmps);
        persistAnalyticsWriteThrough(nextAnalyticsEmps);
      } else {
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            ...cachedAnalytics,
            employees: cachedAnalytics.employees.map((e) =>
              e.id === employeeId ? { ...e, ...empPatch } : e
            ),
          });
        }
      }

      if (arrivals.some((e) => e.id === employeeId)) {
        const nextArrivals = arrivals.map((e) =>
          e.id === employeeId ? { ...e, ...empPatch } : e
        );
        setArrivals(nextArrivals);
        await setCachedArrivals(selectedMonthKey, nextArrivals);
      }

      emitEmployeePatch(employeeId, empPatch);
      notify('good', `Data karyawan ${patch.name} berhasil diperbarui.`);
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal memperbarui data karyawan.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateSkill = async (
    employeeId: string,
    actualSkill: number | null,
    notes: string
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      await updateEmployeeSkill(employeeId, actualSkill, notes);
      const skillPatch: Partial<EmployeeRecord> = {
        actualSkill: actualSkill ?? -1,
        notes,
        updatedAt: Date.now(),
      };
      const nextAnalyticsEmps = analyticsEmployees.map((e) =>
        e.id === employeeId ? { ...e, ...skillPatch } : e
      );
      setAnalyticsEmployees(nextAnalyticsEmps);
      persistAnalyticsWriteThrough(nextAnalyticsEmps);
      emitEmployeePatch(employeeId, skillPatch);
      notify('good', 'Nilai asesmen skill karyawan berhasil disimpan ke Database MP.');
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan asesmen skill.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTransferSection = async (
    employee: EmployeeRecord,
    input: {
      toDept: string;
      toLine: string;
      transferDate: string;
      notes: string;
    }
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      const { createdTransfer, employeePatch } = await transferEmployeeSection(
        employee,
        input,
        {
          uid: user.uid,
          name: user.displayName || user.email || 'General Admin',
        }
      );

      // Write-through local patching -> 0 Firestore reads!
      const nextTransfers = [createdTransfer, ...transfers].slice(0, 40);
      setTransfers(nextTransfers);
      setTransfersLoaded(true);
      await setCachedTransfers(nextTransfers, transfersLastSyncedAtRef.current || Date.now());

      if (analyticsEmployees.length > 0) {
        const nextAnalyticsEmps = analyticsEmployees.map((e) =>
          e.id === employee.id ? { ...e, ...employeePatch } : e
        );
        setAnalyticsEmployees(nextAnalyticsEmps);
        persistAnalyticsWriteThrough(nextAnalyticsEmps);
      } else {
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            ...cachedAnalytics,
            employees: cachedAnalytics.employees.map((e) =>
              e.id === employee.id ? { ...e, ...employeePatch } : e
            ),
          });
        }
      }

      if (arrivals.some((e) => e.id === employee.id)) {
        const nextArrivals = arrivals.map((e) =>
          e.id === employee.id ? { ...e, ...employeePatch } : e
        );
        setArrivals(nextArrivals);
        await setCachedArrivals(selectedMonthKey, nextArrivals);
      }

      emitEmployeePatch(employee.id, employeePatch);
      notify(
        'good',
        `Mutasi ${employee.name} dari ${employee.process} ke ${input.toDept} berhasil dicatat.`
      );
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal memproses mutasi section.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitExitRequest = async (
    employee: EmployeeRecord,
    input: {
      exitDate: string;
      exitType: ExitMoveType;
      reason: string;
    }
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      const requesterName =
        access?.assignment?.displayName ||
        user.displayName ||
        user.email ||
        'Admin Dept';
      const { createdRequest, employeePatch } = await submitExitRequest(
        employee,
        input,
        {
          uid: user.uid,
          name: requesterName,
        }
      );

      // Write-through local patching -> 0 Firestore reads!
      const nextExitRequests = [createdRequest, ...exitRequests];
      const nextCounts: EmployeeServerCounts = {
        ...counts,
        active: Math.max(0, counts.active - 1),
        pendingExit: counts.pendingExit + 1,
      };
      setExitRequests(nextExitRequests);
      setCounts(nextCounts);
      if (!previewDept) {
        setScopedCounts(nextCounts);
      } else {
        setScopedCounts((prev) => ({
          ...prev,
          active: Math.max(0, prev.active - 1),
          pendingExit: prev.pendingExit + 1,
        }));
      }
      persistCoreWriteThrough({ counts: nextCounts, exitRequests: nextExitRequests });

      if (analyticsEmployees.length > 0) {
        const nextAnalyticsEmps = analyticsEmployees.map((e) =>
          e.id === employee.id ? { ...e, ...employeePatch } : e
        );
        setAnalyticsEmployees(nextAnalyticsEmps);
        persistAnalyticsWriteThrough(nextAnalyticsEmps);
      } else {
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            ...cachedAnalytics,
            employees: cachedAnalytics.employees.map((e) =>
              e.id === employee.id ? { ...e, ...employeePatch } : e
            ),
          });
        }
      }

      emitEmployeePatch(employee.id, employeePatch);
      notify(
        'good',
        `Pengajuan resign ${employee.name} (${employee.process}) dikirim ke antrean Approval General Admin.`
      );
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal mengirim pengajuan resign.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleApproveExitRequest = async (
    req: ExitRequest,
    reviewNotes: string
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      const emp = analyticsEmployees.find((e) => e.id === req.employeeId);
      const { updatedRequest, createdMovement, employeePatch, updatedCohortId } =
        await approveExitRequest(
          req,
          emp,
          cohorts,
          {
            uid: user.uid,
            name: user.displayName || user.email || 'General Admin',
          },
          reviewNotes
        );

      // Write-through local patching -> 0 extra post-approval reads!
      const nextExitRequests = exitRequests.map((r) =>
        r.id === req.id ? updatedRequest : r
      );
      const nextCounts: EmployeeServerCounts = {
        ...counts,
        pendingExit: Math.max(0, counts.pendingExit - 1),
        exited: counts.exited + 1,
      };
      setExitRequests(nextExitRequests);
      setCounts(nextCounts);
      if (!previewDept) setScopedCounts(nextCounts);
      persistCoreWriteThrough({ counts: nextCounts, exitRequests: nextExitRequests });

      const nextMovs = [createdMovement, ...movements];
      const nextCohorts = updatedCohortId
        ? cohorts.map((c) =>
            c.id === updatedCohortId
              ? { ...c, adjustedActive: Math.max(0, c.adjustedActive - 1) }
              : c
          )
        : cohorts;

      if (analyticsEmployees.length > 0) {
        const nextAnalyticsEmps = analyticsEmployees.map((e) =>
          e.id === req.employeeId ? { ...e, ...employeePatch } : e
        );
        setAnalyticsEmployees(nextAnalyticsEmps);
        setMovements(nextMovs);
        setCohorts(nextCohorts);
        persistAnalyticsWriteThrough(nextAnalyticsEmps, nextMovs, nextCohorts);
      } else {
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            ...cachedAnalytics,
            employees: cachedAnalytics.employees.map((e) =>
              e.id === req.employeeId ? { ...e, ...employeePatch } : e
            ),
            movements: [createdMovement, ...cachedAnalytics.movements],
          });
        }
      }

      emitEmployeePatch(req.employeeId, employeePatch);
      const effectiveNow = req.exitDate <= todayStr;
      notify(
        'good',
        effectiveNow
          ? `Resign ${req.employeeName} disetujui · MP resmi tercatat sebagai MP Out.`
          : `Resign ${req.employeeName} disetujui · Akan otomatis menjadi MP Out melewati LWD ${req.exitDate}.`
      );
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyetujui pengajuan resign.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRejectExitRequest = async (
    req: ExitRequest,
    reviewNotes: string
  ) => {
    if (!user) return;
    setBusy(true);
    try {
      const { updatedRequest, employeePatch } = await rejectExitRequest(
        req,
        {
          uid: user.uid,
          name: user.displayName || user.email || 'General Admin',
        },
        reviewNotes
      );

      // Write-through local patching -> 0 Firestore reads!
      const nextExitRequests = exitRequests.map((r) =>
        r.id === req.id ? updatedRequest : r
      );
      const nextCounts: EmployeeServerCounts = {
        ...counts,
        pendingExit: Math.max(0, counts.pendingExit - 1),
        active: counts.active + 1,
      };
      setExitRequests(nextExitRequests);
      setCounts(nextCounts);
      if (!previewDept) setScopedCounts(nextCounts);
      persistCoreWriteThrough({ counts: nextCounts, exitRequests: nextExitRequests });

      if (analyticsEmployees.length > 0) {
        const nextAnalyticsEmps = analyticsEmployees.map((e) =>
          e.id === req.employeeId ? { ...e, ...employeePatch } : e
        );
        setAnalyticsEmployees(nextAnalyticsEmps);
        persistAnalyticsWriteThrough(nextAnalyticsEmps);
      } else {
        const cachedAnalytics = await getCachedAnalytics(effectiveScopeKey);
        if (cachedAnalytics) {
          await setCachedAnalytics(effectiveScopeKey, {
            ...cachedAnalytics,
            employees: cachedAnalytics.employees.map((e) =>
              e.id === req.employeeId ? { ...e, ...employeePatch } : e
            ),
          });
        }
      }

      emitEmployeePatch(req.employeeId, employeePatch);
      notify(
        'warn',
        `Pengajuan resign ${req.employeeName} ditolak · Status MP kembali Aktif.`
      );
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menolak pengajuan resign.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDeptAdmin = async (input: {
    email: string;
    displayName: string;
    departments: string[];
    active: boolean;
    existsAlready?: boolean;
  }) => {
    if (!user) return;
    setBusy(true);
    try {
      const saved = await saveDeptAdminAssignment(user.uid, input);
      const existsInList = deptAdmins.some((a) => a.id === saved.id);
      const nextDeptAdmins = existsInList
        ? deptAdmins.map((a) => (a.id === saved.id ? saved : a))
        : [saved, ...deptAdmins];
      setDeptAdmins(nextDeptAdmins);
      persistCoreWriteThrough({ deptAdmins: nextDeptAdmins });
      notify('good', `Akses Admin Dept untuk ${input.email} berhasil disimpan.`);
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan Admin Dept.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDeptAdmin = async (adminKey: string) => {
    if (!user) return;
    setBusy(true);
    try {
      await deleteDeptAdminAssignment(adminKey);
      const nextDeptAdmins = deptAdmins.filter((a) => a.id !== adminKey);
      setDeptAdmins(nextDeptAdmins);
      persistCoreWriteThrough({ deptAdmins: nextDeptAdmins });
      notify('good', 'Akses Admin Dept berhasil dihapus.');
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menghapus Admin Dept.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDepartments = async (
    plantName: string,
    processes: ProcessConfig[]
  ) => {
    if (!user || !config) return;
    setBusy(true);
    try {
      await savePlantDepartments(plantName, processes);
      const nextConfig: PlantConfig = {
        ...config,
        plantName: plantName.trim() || 'Plant Purwakarta',
        processes: processes.slice(0, 50),
      };
      setConfig(nextConfig);
      persistCoreWriteThrough({ config: nextConfig });
      notify('good', 'Daftar departemen plant berhasil disimpan.');
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan daftar departemen.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWorkingDays = async (periodKey: string, days: number) => {
    if (!config) return;
    setBusy(true);
    try {
      const nextDays = { ...(config.capacityDays || {}), [periodKey]: days };
      await savePlantSettings({ capacityDays: nextDays });
      const nextConfig: PlantConfig = { ...config, capacityDays: nextDays };
      setConfig(nextConfig);
      persistCoreWriteThrough({ config: nextConfig });
      notify('good', `Hari kerja periode ${periodKey} diperbarui menjadi ${days} hari.`);
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan hari kerja.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (settings: PlantSettings) => {
    if (!user || !config) return;
    setBusy(true);
    try {
      await savePlantSettings({ settings });
      const nextConfig: PlantConfig = { ...config, settings };
      setConfig(nextConfig);
      persistCoreWriteThrough({ config: nextConfig });
      notify('good', 'Parameter analitik & biaya berhasil disimpan.');
    } catch (err) {
      notify(
        'bad',
        err instanceof Error ? err.message : 'Gagal menyimpan parameter.'
      );
    } finally {
      setBusy(false);
    }
  };

  // --- Auth & Access Gate Screens ---
  if (!authReady || (user && accessLoading && !access)) {
    return (
      <div className="min-h-screen mac-auth-backdrop flex items-center justify-center p-6">
        <div className="mac-sheet px-6 py-4 flex items-center gap-3 text-sm text-[#515154] font-medium">
          <Loader2 className="w-4 h-4 text-[#007AFF] animate-spin" />
          <span>Memeriksa sesi &amp; hak akses pengguna...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen mac-auth-backdrop flex items-center justify-center p-6">
        <div className="max-w-md w-full mac-sheet overflow-hidden">
          <div className="px-5 h-10 bg-black/[0.025] border-b border-black/[0.06] flex items-center justify-between">
            <div className="flex items-center gap-2" aria-hidden="true">
              <span className="w-3 h-3 rounded-full bg-[#FF5F57] border border-black/15" />
              <span className="w-3 h-3 rounded-full bg-[#FEBC2E] border border-black/15" />
              <span className="w-3 h-3 rounded-full bg-[#28C840] border border-black/15" />
            </div>
            <span className="text-[11px] font-medium text-[#6E6E73]">
              BEI Plant Purwakarta
            </span>
            <span className="w-11" aria-hidden="true" />
          </div>

          <div className="p-8">
            <div className="w-11 h-11 rounded-[12px] bg-gradient-to-b from-[#1E8BFF] to-[#007AFF] shadow-[0_4px_14px_rgba(0,122,255,0.28),inset_0_1px_0_rgba(255,255,255,0.28)] flex items-center justify-center text-white mb-5">
              <Factory className="w-5 h-5" />
            </div>

            <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight leading-snug">
              Manpower Operations &amp; Executive Platform
            </h1>
            <p className="mt-2.5 text-[13px] text-[#515154] leading-relaxed">
              Masuk dengan akun Google untuk mengelola Database MP, Input MP In,
              Mutasi Section, Approval Resign, serta analitik Executive &amp;
              Manager.
            </p>

            {authError ? (
              <div className="mt-4 border border-[#FF3B30]/25 bg-[#FF3B30]/[0.07] text-[#D70015] rounded-[10px] px-3.5 py-2.5 text-xs">
                {authError}
              </div>
            ) : null}

            <button
              type="button"
              onClick={handleSignIn}
              className="mt-6 w-full mac-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-semibold cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Masuk dengan Akun Google
            </button>

            <div className="mt-5 pt-4 border-t border-black/[0.06] text-xs text-[#6E6E73] leading-relaxed">
              <strong className="text-[#1D1D1F]">General Admin</strong> mengakses penuh kategori Operasional
              Admin &amp; Executive Manager. <strong className="text-[#1D1D1F]">Admin Departemen</strong>{' '}
              memiliki akses read-only departemennya dan dapat mengajukan resign.
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (access?.role === 'unauthorized') {
    return (
      <div className="min-h-screen mac-auth-backdrop flex items-center justify-center p-6">
        <div className="max-w-md w-full mac-sheet overflow-hidden">
          <div className="px-5 h-10 bg-black/[0.025] border-b border-black/[0.06] flex items-center justify-between">
            <div className="flex items-center gap-2" aria-hidden="true">
              <span className="w-3 h-3 rounded-full bg-[#FF5F57] border border-black/15" />
              <span className="w-3 h-3 rounded-full bg-[#FEBC2E] border border-black/15" />
              <span className="w-3 h-3 rounded-full bg-[#28C840] border border-black/15" />
            </div>
            <span className="text-[11px] font-medium text-[#6E6E73]">
              Akses Belum Terdaftar
            </span>
            <span className="w-11" aria-hidden="true" />
          </div>

          <div className="p-8">
            <div className="flex items-center gap-2 text-[#B25000] mb-2">
              <ShieldAlert className="w-5 h-5" />
              <span className="text-xs font-semibold">Verifikasi Akun</span>
            </div>
            <h1 className="text-lg font-bold text-[#1D1D1F]">
              Akun Anda Belum Terdaftar sebagai Admin Departemen
            </h1>
            <p className="mt-2.5 text-xs text-[#515154] leading-relaxed">
              Email <strong className="font-mono text-[#1D1D1F]">{user.email}</strong>{' '}
              belum terdaftar di daftar Admin Departemen BEI Plant Purwakarta.
              Hubungi <strong className="text-[#1D1D1F]">General Admin</strong> ({GENERAL_ADMIN_EMAIL}) agar
              email Anda didaftarkan melalui menu <strong className="text-[#1D1D1F]">Akses Admin Dept</strong>.
            </p>

            <div className="mt-6 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() =>
                  void refreshCore(user, { forceNetwork: true, bypassDelta: true, resetLazy: true })
                }
                className="flex-1 mac-btn-primary inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Cek Ulang Akses
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="mac-btn-secondary inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const activeNavMeta = ALL_NAV.find((i) => i.id === activeView) || OPERATIONAL_NAV[0];
  const activeNavTitle =
    !effectiveIsGeneralAdmin && activeNavMeta.deptLabel
      ? activeNavMeta.deptLabel
      : activeNavMeta.label;

  const renderNavButton = (item: NavMeta, closeMobile?: () => void) => {
    const Icon = item.icon;
    const active = activeView === item.id;
    const label =
      !effectiveIsGeneralAdmin && item.deptLabel ? item.deptLabel : item.label;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setActiveView(item.id);
          closeMobile?.();
        }}
        className={`w-full flex items-center justify-between gap-2 px-2.5 py-[7px] text-[12.5px] rounded-[8px] transition-colors duration-150 cursor-pointer whitespace-nowrap ${
          active
            ? 'bg-[#007AFF] text-white font-semibold shadow-[0_1px_3px_rgba(0,122,255,0.3)]'
            : 'text-[#1D1D1F]/85 hover:bg-black/[0.045] font-medium'
        }`}
      >
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <Icon
            className={`w-[15px] h-[15px] shrink-0 ${
              active ? 'text-white' : 'text-[#007AFF]'
            }`}
          />
          <span className="truncate">{label}</span>
        </span>
        {item.id === 'approvals' && pendingExitCount > 0 ? (
          <span
            className={`font-mono text-[11px] font-semibold tabular-nums ${
              active ? 'text-white/95' : 'text-[#B25000]'
            }`}
          >
            {pendingExitCount}
          </span>
        ) : null}
      </button>
    );
  };

  const renderSidebarNav = (closeMobile?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="Navigasi utama">
      {effectiveIsGeneralAdmin ? (
        <>
          <div>
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-black/45">
              Operasional Admin
            </div>
            <div className="space-y-0.5">
              {OPERATIONAL_NAV.map((item) => renderNavButton(item, closeMobile))}
            </div>
          </div>

          <div className="pt-3 border-t border-black/[0.06]">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-black/45">
              Executive &amp; Manager
            </div>
            <div className="space-y-0.5">
              {MANAGER_NAV.map((item) => renderNavButton(item, closeMobile))}
            </div>
          </div>

          <div className="pt-3 border-t border-black/[0.06]">
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-black/45">
              Administrasi Sistem
            </div>
            <div className="space-y-0.5">
              {SYSTEM_NAV.map((item) => renderNavButton(item, closeMobile))}
            </div>
          </div>
        </>
      ) : (
        <div>
          <div className="px-2.5 pb-1 text-[11px] font-semibold text-black/45">
            Menu Departemen
          </div>
          <div className="space-y-0.5">
            {deptNavItems.map((item) => renderNavButton(item, closeMobile))}
          </div>
        </div>
      )}
    </nav>
  );

  const renderAnalyticsLoadingCard = () => (
    <div className="mac-window-card py-16 px-6 text-center space-y-2.5">
      <Loader2 className="w-6 h-6 text-[#007AFF] animate-spin mx-auto" />
      <div className="text-sm font-semibold text-[#1D1D1F]">
        Menghitung analitik dari Database MP...
      </div>
      <div className="text-xs text-[#6E6E73]">
        Data analitik hanya dimuat saat menu Overview / Manager dibuka agar hemat kuota Firebase.
      </div>
    </div>
  );

  const displayUserName =
    access?.assignment?.displayName || user.displayName || 'Admin Plant';
  const userInitial = displayUserName.trim().charAt(0).toUpperCase() || 'A';

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F] flex">
      {/* Left macOS Translucent Sidebar (Desktop 252px, collapsible) */}
      {sidebarOpen ? (
        <aside className="hidden lg:flex lg:flex-col w-[252px] shrink-0 mac-sidebar sticky top-0 h-screen no-print">
          {/* macOS Window Chrome Header */}
          <div className="px-4 h-14 flex items-center justify-between border-b border-black/[0.06]">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex items-center gap-1.5 shrink-0 mr-1.5">
                <span
                  aria-hidden="true"
                  className="w-[11px] h-[11px] rounded-full bg-[#FF5F57] border border-black/15"
                />
                <span
                  aria-hidden="true"
                  className="w-[11px] h-[11px] rounded-full bg-[#FEBC2E] border border-black/15"
                />
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  title="Perluas ruang kerja (sembunyikan sidebar)"
                  aria-label="Sembunyikan sidebar"
                  className="w-[11px] h-[11px] rounded-full bg-[#28C840] border border-black/15 hover:brightness-90 cursor-pointer"
                />
              </div>
              <span className="text-[13.5px] font-bold tracking-tight text-[#1D1D1F] whitespace-nowrap truncate">
                BEI {config?.plantName || 'Plant Purwakarta'}
              </span>
            </div>
          </div>

          {renderSidebarNav()}

          <div className="p-3.5 border-t border-black/[0.06] text-xs space-y-2.5 bg-white/35">
            {isTrueGeneralAdmin && orderedProcessNames.length > 0 ? (
              <div className="pb-2.5 border-b border-black/[0.06]">
                <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                  Simulasi Tampilan
                </label>
                <select
                  aria-label="Simulasi tampilan role"
                  value={previewDept}
                  onChange={(e) => {
                    setPreviewDept(e.target.value);
                    setActiveView('database');
                  }}
                  className="w-full h-8 px-2 text-xs border border-black/[0.12] rounded-[7px] bg-white/90 text-[#1D1D1F] shadow-[0_0.5px_1px_rgba(0,0,0,0.05)]"
                >
                  <option value="">General Admin &amp; Manager</option>
                  {orderedProcessNames.map((p) => (
                    <option key={p} value={p}>
                      Pratinjau Dept: {p}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-gradient-to-b from-[#1E8BFF] to-[#007AFF] text-white text-xs font-semibold flex items-center justify-center shrink-0 shadow-[0_1px_3px_rgba(0,122,255,0.3)]">
                {userInitial}
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className="font-semibold text-[#1D1D1F] truncate leading-tight"
                  title={user.displayName || user.email || ''}
                >
                  {displayUserName}
                </div>
                <div className="text-[11px] text-[#6E6E73] truncate mt-0.5">
                  {effectiveIsGeneralAdmin
                    ? 'General Admin'
                    : effectiveAllowedDepartments.join(' · ')}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full mac-btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 text-[#6E6E73]" />
              Keluar
            </button>
          </div>
        </aside>
      ) : null}

      {/* Mobile Drawer (Frosted macOS Sheet) */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-black/25 backdrop-blur-[4px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-[264px] max-w-[82vw] mac-sidebar h-full flex flex-col z-10 shadow-2xl">
            <div className="px-4 h-14 flex items-center justify-between border-b border-black/[0.06]">
              <span className="text-sm font-bold text-[#1D1D1F]">
                BEI {config?.plantName || 'Plant Purwakarta'}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#6E6E73] hover:bg-black/[0.05] rounded-[7px]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarNav(() => setMobileMenuOpen(false))}
            <div className="p-4 border-t border-black/[0.06]">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full mac-btn-secondary inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* macOS Unified Frosted Toolbar */}
        <header className="sticky top-0 z-30 h-14 mac-toolbar px-4 md:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden p-1.5 text-[#515154] hover:bg-black/[0.05] rounded-[7px] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Sembunyikan sidebar' : 'Tampilkan sidebar'}
              aria-label={sidebarOpen ? 'Sembunyikan sidebar' : 'Tampilkan sidebar'}
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 text-[#515154] hover:text-[#1D1D1F] hover:bg-black/[0.05] rounded-[7px] transition-colors cursor-pointer shrink-0"
            >
              <PanelLeft className="w-[17px] h-[17px]" />
            </button>
            <span className="hidden lg:block w-px h-4 bg-black/[0.09]" aria-hidden="true" />
            <div className="flex items-center gap-2 text-[13px] min-w-0">
              <span className="text-[#6E6E73] hidden sm:inline whitespace-nowrap">
                {effectiveIsGeneralAdmin ? activeNavMeta.category : 'Departemen'}
              </span>
              <span className="text-black/25 hidden sm:inline">/</span>
              <span className="font-semibold text-[#1D1D1F] whitespace-nowrap truncate">
                {activeNavTitle}
              </span>
              {previewDept ? (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDept('');
                    setActiveView('database');
                  }}
                  className="ml-2 text-[11px] font-medium text-[#B25000] hover:underline whitespace-nowrap cursor-pointer"
                >
                  (Pratinjau Dept: {previewDept} · Kembali)
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <label htmlFor="period-month-picker" className="sr-only">
                Bulan berjalan
              </label>
              <input
                id="period-month-picker"
                type="month"
                value={selectedMonthKey}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonthKey(e.target.value);
                }}
                className="h-8 px-2.5 text-xs font-mono border border-black/[0.12] rounded-[7px] bg-white/90 text-[#1D1D1F] shadow-[0_0.5px_1px_rgba(0,0,0,0.05)]"
              />
              {selectedMonthKey !== currentMonthKey ? (
                <button
                  type="button"
                  onClick={() => setSelectedMonthKey(currentMonthKey)}
                  className="hidden sm:inline-flex h-8 mac-btn-secondary items-center px-2.5 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  Bulan Ini
                </button>
              ) : null}
            </div>

            <button
              type="button"
              disabled={syncing || busy}
              onClick={() => void handleSmartSync()}
              title="Sinkronkan perubahan terbaru (hemat kuota delta)"
              className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[#007AFF]' : ''}`} />
              <span className="hidden md:inline">{syncing ? 'Sinkron...' : 'Sinkronkan'}</span>
            </button>

            {effectiveIsGeneralAdmin && counts.total > 0 ? (
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                Executive PDF
              </button>
            ) : null}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 md:px-7 py-6 no-print">
          {loadingData || !config ? (
            <div className="space-y-4">
              <div className="h-7 w-72 bg-black/[0.06] rounded-lg animate-pulse" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-24 mac-tile animate-pulse"
                  />
                ))}
              </div>
              <div className="h-72 mac-window-card animate-pulse" />
            </div>
          ) : (
            <div className="space-y-5">
              {/* Empty Database Quick-Start Banner */}
              {effectiveIsGeneralAdmin && counts.total === 0 ? (
                <div className="mac-window-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#007AFF]">
                      Database MP Kosong
                    </div>
                    <div className="text-sm font-bold text-[#1D1D1F]">
                      Belum ada karyawan tersimpan — Input MP In atau Muat Sample Database MP
                    </div>
                    <p className="text-xs text-[#515154] max-w-2xl leading-relaxed">
                      Anda bisa langsung memasukkan data karyawan via paste tabel Excel / PDF LnD di menu <strong>Input MP In</strong>, atau memuat 64 data sample Database MP untuk uji coba.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveView('mp_in')}
                      className="mac-btn-primary inline-flex h-9 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Input MP In (Excel / PDF)
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleResetAndSeedSample()}
                      className="mac-btn-secondary inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Database className="w-3.5 h-3.5" />
                      {busy ? 'Memuat Sample...' : 'Muat 64 Sample MP'}
                    </button>
                  </div>
                </div>
              ) : null}

              {needsAnalytics && analyticsTruncated ? (
                <NoticeRow
                  tone="warn"
                  label="Batas Kuota Analitik"
                  text="Untuk mencegah browser freeze dan menghemat bacaan Firebase, tampilan analitik menghitung hingga 5.000 data karyawan pertama. Gunakan Database MP untuk pencarian server-side seluruh data."
                />
              ) : null}

              {/* Category 1: Operasional Admin */}
              {activeView === 'database' ? (
                <DatabaseMpView
                  config={config}
                  selectedMonthKey={selectedMonthKey}
                  counts={scopedCounts}
                  isGeneralAdmin={effectiveIsGeneralAdmin}
                  allowedDepartments={effectiveAllowedDepartments}
                  busy={busy}
                  clearProgress={clearProgress}
                  mutationEvent={mutationEvent}
                  onGoToMpIn={() => setActiveView('mp_in')}
                  onUpdateEmployee={handleUpdateEmployee}
                  onSubmitExitRequest={handleSubmitExitRequest}
                  onClearAllData={handleClearAllData}
                />
              ) : null}

              {activeView === 'overview' ? (
                analyticsLoading ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <OverviewMatrixView
                    config={config}
                    employees={analyticsEmployees}
                    exitRequests={exitRequests}
                    selectedMonthKey={selectedMonthKey}
                    isGeneralAdmin={effectiveIsGeneralAdmin}
                    allowedDepartments={effectiveAllowedDepartments}
                    onGoToMpIn={() => setActiveView('mp_in')}
                  />
                )
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mp_in' ? (
                <MpInView
                  config={config}
                  selectedMonthKey={selectedMonthKey}
                  employees={arrivals}
                  totalDatabaseCount={counts.total}
                  busy={busy}
                  saveProgress={clearProgress}
                  getIdToken={getIdToken}
                  onCommitMpIn={handleCommitMpIn}
                  onNotify={notify}
                />
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mutasi' ? (
                <MutasiSectionView
                  config={config}
                  counts={counts}
                  transfers={transfers}
                  transfersLoading={transfersLoading}
                  selectedMonthKey={selectedMonthKey}
                  busy={busy}
                  mutationEvent={mutationEvent}
                  onTransferSection={handleTransferSection}
                />
              ) : null}

              {activeView === 'approvals' ? (
                <ApprovalsView
                  exitRequests={exitRequests}
                  employees={analyticsEmployees}
                  selectedMonthKey={selectedMonthKey}
                  isGeneralAdmin={effectiveIsGeneralAdmin}
                  allowedDepartments={effectiveAllowedDepartments}
                  busy={busy}
                  onApprove={handleApproveExitRequest}
                  onReject={handleRejectExitRequest}
                />
              ) : null}

              {/* Category 2: Executive & Manager */}
              {effectiveIsGeneralAdmin && activeView === 'mgr_overview' ? (
                analyticsLoading || !tenureSummary ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <ExecutiveOverviewView
                    config={config}
                    selectedMonthKey={selectedMonthKey}
                    trailingPeriods={trailingPeriods}
                    tenure={tenureSummary}
                  />
                )
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mgr_tenure' ? (
                analyticsLoading || !tenureSummary ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <TenureSkillView
                    config={config}
                    selectedMonthKey={selectedMonthKey}
                    tenure={tenureSummary}
                    busy={busy}
                    onUpdateSkill={handleUpdateSkill}
                  />
                )
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mgr_capacity' ? (
                analyticsLoading || !capacityMetrics ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <CapacityView
                    config={config}
                    selectedMonthKey={selectedMonthKey}
                    capacity={capacityMetrics}
                    busy={busy}
                    onSaveWorkingDays={handleSaveWorkingDays}
                  />
                )
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mgr_cost' ? (
                analyticsLoading || !costMetrics || !salaryMetrics ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <WorkforceCostView
                    config={config}
                    selectedMonthKey={selectedMonthKey}
                    cost={costMetrics}
                    salary={salaryMetrics}
                    alignment={alignmentSeries}
                  />
                )
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'mgr_whatif' ? (
                analyticsLoading ||
                !computedPeriod ||
                !capacityMetrics ||
                !salaryMetrics ? (
                  renderAnalyticsLoadingCard()
                ) : (
                  <WhatIfView
                    config={config}
                    basePeriod={computedPeriod}
                    capacity={capacityMetrics}
                    salary={salaryMetrics}
                  />
                )
              ) : null}

              {/* Category 3: Administrasi Sistem */}
              {effectiveIsGeneralAdmin && activeView === 'admin_access' ? (
                <AdminAccessView
                  config={config}
                  deptAdmins={deptAdmins}
                  busy={busy}
                  onSaveDeptAdmin={handleSaveDeptAdmin}
                  onDeleteDeptAdmin={handleDeleteDeptAdmin}
                  onSaveDepartments={handleSaveDepartments}
                />
              ) : null}

              {effectiveIsGeneralAdmin && activeView === 'settings' ? (
                <SettingsView
                  config={config}
                  employeeCount={counts.total}
                  busy={busy}
                  clearProgress={clearProgress}
                  onSaveSettings={handleSaveSettings}
                  onResetAndSeedSample={handleResetAndSeedSample}
                  onClearAllData={handleClearAllData}
                  onForceFullSync={handleForceFullSync}
                />
              ) : null}
            </div>
          )}
        </main>
      </div>

      {/* Executive Print / PDF Sheet */}
      {effectiveIsGeneralAdmin &&
      config &&
      !analyticsLoading &&
      computedPeriod &&
      tenureSummary &&
      capacityMetrics &&
      costMetrics &&
      salaryMetrics ? (
        <ExecutivePrintSheet
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          config={config}
          period={computedPeriod}
          tenure={tenureSummary}
          capacity={capacityMetrics}
          cost={costMetrics}
          salary={salaryMetrics}
          alignment={alignmentSeries}
        />
      ) : null}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
    </ErrorBoundary>
  );
}
