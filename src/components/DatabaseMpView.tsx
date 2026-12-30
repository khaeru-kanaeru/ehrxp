import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ChevronDown,
  Download,
  Edit3,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type {
  EmployeeRecord,
  EmployeeSearchMatch,
  EmployeeServerCounts,
  ExitMoveType,
  GenderCode,
  PlantConfig,
  StatusKey,
} from '../types';
import { fmt, getOrderedProcessNames, monthDiff } from '../lib/analytics';
import { exportEmployeesToExcel } from '../lib/excelUtils';
import { isQuotaExceededError } from '../lib/firebase';
import { searchEmployeesServerSide } from '../lib/firestoreService';
import {
  buildSearchCacheKey,
  getCachedSearchResult,
  setCachedSearchResult,
} from '../lib/localQuotaCache';
import { ConfirmDialog, KpiTile, NoticeRow, Panel } from './UiPrimitives';

export interface EmployeeMutationEvent {
  seq: number;
  type: 'patch' | 'reset';
  employeeId?: string;
  patch?: Partial<EmployeeRecord>;
}

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  counts: EmployeeServerCounts;
  isGeneralAdmin: boolean;
  allowedDepartments: string[];
  busy: boolean;
  clearProgress: string | null;
  mutationEvent: EmployeeMutationEvent;
  onGoToMpIn: () => void;
  onUpdateEmployee: (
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
  ) => Promise<void>;
  onSubmitExitRequest: (
    employee: EmployeeRecord,
    input: {
      exitDate: string;
      exitType: ExitMoveType;
      reason: string;
    }
  ) => Promise<void>;
  onClearAllData: () => Promise<void>;
}

const PAGE_SIZE = 25;

export function DatabaseMpView({
  config,
  selectedMonthKey,
  counts,
  isGeneralAdmin,
  allowedDepartments,
  busy,
  clearProgress,
  mutationEvent,
  onGoToMpIn,
  onUpdateEmployee,
  onSubmitExitRequest,
  onClearAllData,
}: Props) {
  const allProcesses = useMemo(() => getOrderedProcessNames(config), [config]);
  const visibleProcesses = useMemo(
    () =>
      isGeneralAdmin
        ? allProcesses
        : allProcesses.filter((p) => allowedDepartments.includes(p)),
    [allProcesses, isGeneralAdmin, allowedDepartments]
  );

  const todayStr = new Date().toISOString().slice(0, 10);
  const [refYear, refMonth] = useMemo(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const now = new Date();
    return [y || now.getFullYear(), m || now.getMonth() + 1];
  }, [selectedMonthKey]);

  // Filter inputs (never fire Firestore reads on keystrokes!)
  const [queryText, setQueryText] = useState('');
  const [filterDept, setFilterDept] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState<'ALL' | StatusKey>('ALL');
  const [filterState, setFilterState] = useState<
    'ALL' | 'active' | 'pending_exit' | 'exited'
  >('active');

  // Committed query snapshot (for pagination & post-mutation refresh)
  const [committedQuery, setCommittedQuery] = useState<{
    queryText: string;
    deptFilter: string;
    statusFilter: 'ALL' | StatusKey;
    stateFilter: 'ALL' | 'active' | 'pending_exit' | 'exited';
  } | null>(null);

  const [results, setResults] = useState<EmployeeSearchMatch[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [docsRead, setDocsRead] = useState(0);
  const [servedFromCache, setServedFromCache] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hintMsg, setHintMsg] = useState<string | null>(null);

  // Confirm delete-all dialog
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // Edit Modal (General Admin)
  const [editEmp, setEditEmp] = useState<EmployeeRecord | null>(null);
  const [editForm, setEditForm] = useState({
    nik: '',
    name: '',
    gender: '' as GenderCode,
    process: '',
    status: 'karyawan' as StatusKey,
    position: '',
    line: '',
    email: '',
    phone: '',
    joinDate: '',
    actualSkill: '',
    batchLabel: '',
    notes: '',
  });

  // Resign Request Modal
  const [exitTarget, setExitTarget] = useState<EmployeeRecord | null>(null);
  const [exitDate, setExitDate] = useState(todayStr);
  const [exitType, setExitType] = useState<ExitMoveType>('exit');
  const [exitReason, setExitReason] = useState('');

  const scopeKey = `${isGeneralAdmin}:${allowedDepartments.join(',')}`;

  const executeQuery = useCallback(
    async (
      params: {
        queryText: string;
        deptFilter: string;
        statusFilter: 'ALL' | StatusKey;
        stateFilter: 'ALL' | 'active' | 'pending_exit' | 'exited';
      },
      cursor: QueryDocumentSnapshot | null,
      append: boolean
    ) => {
      setSearchError(null);
      setHintMsg(null);

      // Serve fresh first-page search from LRU cache with ZERO Firestore reads!
      const cacheKey = buildSearchCacheKey({
        scopeKey,
        queryText: params.queryText,
        deptFilter: params.deptFilter,
        statusFilter: params.statusFilter,
        stateFilter: params.stateFilter,
        pageSize: PAGE_SIZE,
      });

      if (!append && !cursor) {
        const cached = getCachedSearchResult(cacheKey);
        if (cached) {
          setCommittedQuery(params);
          setResults(cached.matches);
          setLastDoc(null);
          setHasMore(false);
          setDocsRead(0);
          setServedFromCache(true);
          return;
        }
      }

      if (append) setLoadingMore(true);
      else setSearching(true);
      try {
        const res = await searchEmployeesServerSide({
          queryText: params.queryText,
          deptFilter: params.deptFilter,
          statusFilter: params.statusFilter,
          stateFilter: params.stateFilter,
          pageSize: PAGE_SIZE,
          cursorDoc: cursor,
          isGeneralAdmin,
          allowedDepartments,
        });
        setCommittedQuery(params);
        setResults((prev) => (append ? [...prev, ...res.matches] : res.matches));
        setLastDoc(res.lastDoc);
        setHasMore(res.hasMore);
        setDocsRead((prev) => (append ? prev + res.docsRead : res.docsRead));
        setServedFromCache(false);

        if (!append && !cursor) {
          setCachedSearchResult(cacheKey, {
            matches: res.matches,
            hasMore: res.hasMore,
            docsRead: res.docsRead,
            usedFallback: res.usedFallback,
          });
        }
      } catch (err) {
        setSearchError(
          isQuotaExceededError(err)
            ? 'Kuota baca harian Firebase sedang mencapai batas. Gunakan pencarian yang sudah pernah dibuka (cache lokal) atau coba lagi setelah reset kuota.'
            : err instanceof Error
              ? err.message
              : 'Gagal mencari data di server.'
        );
      } finally {
        setSearching(false);
        setLoadingMore(false);
      }
    },
    [scopeKey, isGeneralAdmin, allowedDepartments]
  );

  // Zero-read surgical patching when a single employee is edited, transferred, or resigns!
  const lastMutationSeqRef = useRef(mutationEvent.seq);
  useEffect(() => {
    if (lastMutationSeqRef.current === mutationEvent.seq) return;
    lastMutationSeqRef.current = mutationEvent.seq;

    if (mutationEvent.type === 'reset' || counts.total === 0) {
      setResults([]);
      setCommittedQuery(null);
      setLastDoc(null);
      setHasMore(false);
      setDocsRead(0);
      setServedFromCache(false);
      return;
    }

    if (mutationEvent.type === 'patch' && mutationEvent.employeeId && mutationEvent.patch) {
      const targetId = mutationEvent.employeeId;
      const empPatch = mutationEvent.patch;
      setResults((prev) =>
        prev
          .map((item) =>
            item.employee.id === targetId
              ? { ...item, employee: { ...item.employee, ...empPatch } }
              : item
          )
          .filter((item) => {
            if (!committedQuery) return true;
            if (
              committedQuery.deptFilter !== 'ALL' &&
              item.employee.process !== committedQuery.deptFilter
            ) {
              return false;
            }
            if (
              committedQuery.statusFilter !== 'ALL' &&
              item.employee.status !== committedQuery.statusFilter
            ) {
              return false;
            }
            if (
              committedQuery.stateFilter !== 'ALL' &&
              item.employee.employmentState !== committedQuery.stateFilter
            ) {
              return false;
            }
            return true;
          })
      );
    }
  }, [mutationEvent, counts.total, committedQuery]);

  // Reset search results if role scope changes (e.g. preview dept switch)
  const prevScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setFilterDept('ALL');
      setResults([]);
      setCommittedQuery(null);
      setLastDoc(null);
      setHasMore(false);
      setDocsRead(0);
      setServedFromCache(false);
    }
  }, [scopeKey]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = queryText.trim();
    if (trimmed.length === 1) {
      setHintMsg('Ketik minimal 2 huruf untuk mencari nama/NIK, atau kosongkan teks untuk memfilter.');
      return;
    }
    const hasSpecificFilter =
      trimmed.length >= 2 ||
      filterDept !== 'ALL' ||
      filterStatus !== 'ALL' ||
      filterState !== 'ALL';

    if (!hasSpecificFilter) {
      setHintMsg(
        'Pilih minimal satu filter (Dept/Status/Kondisi) atau ketik kata kunci, lalu klik Cari MP.'
      );
      return;
    }

    void executeQuery(
      {
        queryText: trimmed,
        deptFilter: filterDept,
        statusFilter: filterStatus,
        stateFilter: filterState,
      },
      null,
      false
    );
  };

  const handleBrowse25 = () => {
    setQueryText('');
    void executeQuery(
      {
        queryText: '',
        deptFilter: filterDept,
        statusFilter: filterStatus,
        stateFilter: filterState,
      },
      null,
      false
    );
  };

  const handleResetFilters = () => {
    setQueryText('');
    setFilterDept('ALL');
    setFilterStatus('ALL');
    setFilterState('active');
    setCommittedQuery(null);
    setResults([]);
    setLastDoc(null);
    setHasMore(false);
    setDocsRead(0);
    setSearchError(null);
    setHintMsg(null);
  };

  const handleLoadMore = () => {
    if (!committedQuery || !lastDoc || !hasMore || loadingMore) return;
    void executeQuery(committedQuery, lastDoc, true);
  };

  const openEditModal = (emp: EmployeeRecord) => {
    setEditEmp(emp);
    setEditForm({
      nik: emp.nik,
      name: emp.name,
      gender: emp.gender === 'L' || emp.gender === 'P' ? emp.gender : '',
      process: emp.process,
      status: emp.status,
      position: emp.position || '',
      line: emp.line || '',
      email: emp.email || '',
      phone: emp.phone || '',
      joinDate: emp.joinDate,
      actualSkill: emp.actualSkill >= 0 ? String(emp.actualSkill) : '',
      batchLabel: emp.batchLabel || '',
      notes: emp.notes || '',
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editEmp) return;
    await onUpdateEmployee(editEmp.id, {
      nik: editForm.nik.trim(),
      name: editForm.name.trim(),
      gender: editForm.gender,
      process: editForm.process,
      status: editForm.status,
      position: editForm.position.trim(),
      line: editForm.line.trim(),
      email: editForm.email.trim(),
      phone: editForm.phone.trim(),
      joinDate: editForm.joinDate,
      actualSkill:
        editForm.actualSkill.trim() !== ''
          ? Math.max(0, Math.min(100, Math.round(Number(editForm.actualSkill))))
          : null,
      batchLabel: editForm.batchLabel.trim(),
      notes: editForm.notes.trim(),
    });
    setEditEmp(null);
  };

  const openExitModal = (emp: EmployeeRecord) => {
    setExitTarget(emp);
    setExitDate(todayStr);
    setExitType('exit');
    setExitReason('');
  };

  const handleExitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exitTarget || !exitReason.trim()) return;
    await onSubmitExitRequest(exitTarget, {
      exitDate,
      exitType,
      reason: exitReason.trim(),
    });
    setExitTarget(null);
  };

  const loadedEmployees = useMemo(() => results.map((r) => r.employee), [results]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
            Database Manpower (MP)
          </h2>
          <p className="text-xs text-[#6E6E73] mt-1">
            {isGeneralAdmin
              ? 'Pencarian server-side hemat kuota Firebase · Hanya memuat data yang cocok atau hampir cocok (maks. 25 baris per halaman)'
              : `Akses read-only departemen Anda (${allowedDepartments.join(' · ')}) · Cari atau filter karyawan lalu klik Ajukan Resign jika diperlukan`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGeneralAdmin ? (
            <>
              <button
                type="button"
                onClick={onGoToMpIn}
                className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Input MP In
              </button>
              {counts.total > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmClearOpen(true)}
                  className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold text-[#D70015] border-[#D70015]/25 hover:bg-[#D70015]/[0.06] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Kosongkan Semua Data MP
                </button>
              ) : null}
            </>
          ) : null}
          {loadedEmployees.length > 0 ? (
            <button
              type="button"
              onClick={() => exportEmployeesToExcel(loadedEmployees, refYear, refMonth)}
              className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Hasil ({loadedEmployees.length})
            </button>
          ) : null}
        </div>
      </div>

      {clearProgress ? (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-[#FF9500]/[0.09] border border-[#FF9500]/25 rounded-[10px] text-xs text-[#B25000] font-medium">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{clearProgress}</span>
        </div>
      ) : null}

      {/* Server-Side Aggregate KPI Strip (~4 read units total!) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Total MP di Database"
          value={fmt(counts.total)}
          foot={
            isGeneralAdmin
              ? `Lintas ${allProcesses.length} departemen`
              : `${allowedDepartments.length} departemen Anda`
          }
        />
        <KpiTile
          label="MP Aktif"
          value={fmt(counts.active)}
          foot="Status aktif bekerja"
          tone={counts.active > 0 ? 'good' : 'neutral'}
        />
        <KpiTile
          label="Pending Approval Resign"
          value={fmt(counts.pendingExit)}
          foot="Menunggu persetujuan General Admin"
          tone={counts.pendingExit > 0 ? 'warn' : 'neutral'}
        />
        <KpiTile
          label="Sudah MP Out / Exited"
          value={fmt(counts.exited)}
          foot="Tercatat keluar dari database aktif"
        />
      </div>

      {/* Filter-First Server-Side Search Panel */}
      <Panel
        title="Pencarian & Filter Master Data Karyawan"
        subtitle={
          committedQuery
            ? servedFromCache
              ? `Menampilkan ${fmt(results.length)} hasil cocok · Dimuat instan dari cache lokal (0 bacaan server)`
              : `Menampilkan ${fmt(results.length)} hasil cocok · ${fmt(docsRead)} dokumen dibaca dari Firebase`
            : 'Data tidak dimuat otomatis agar aplikasi tidak freeze dan hemat kuota Firebase'
        }
      >
        <form onSubmit={handleSearchSubmit} className="space-y-3 mb-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
            <div className="lg:col-span-5 relative">
              <Search className="w-3.5 h-3.5 text-[#8E8E93] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Ketik Nama, NIK, atau Line Detail (mendukung ejaan mirip/typo)..."
                className="w-full h-9 pl-8 pr-3 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F] placeholder:text-[#8E8E93]"
              />
            </div>

            <div className="lg:col-span-3">
              <select
                aria-label="Filter Dept"
                value={filterDept}
                onChange={(e) => setFilterDept(e.target.value)}
                className="w-full h-9 px-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F]"
              >
                <option value="ALL">
                  {isGeneralAdmin ? 'Semua Dept.' : 'Semua Dept Anda'}
                </option>
                {visibleProcesses.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter Status"
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as 'ALL' | StatusKey)}
                className="w-full h-9 px-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F]"
              >
                <option value="ALL">Semua Status</option>
                {STATUS_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {STATUS_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-2">
              <select
                aria-label="Filter Kondisi"
                value={filterState}
                onChange={(e) =>
                  setFilterState(
                    e.target.value as 'ALL' | 'active' | 'pending_exit' | 'exited'
                  )
                }
                className="w-full h-9 px-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F]"
              >
                <option value="active">Kondisi: Aktif</option>
                <option value="pending_exit">Pending Resign</option>
                <option value="exited">MP Out / Exited</option>
                <option value="ALL">Semua Kondisi</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={searching || counts.total === 0}
                className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                {searching ? 'Mencari di Server...' : 'Cari MP'}
              </button>

              <button
                type="button"
                disabled={searching || counts.total === 0}
                onClick={handleBrowse25}
                className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                Tampilkan 25 Data Sesuai Filter
              </button>

              {committedQuery || queryText ? (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.045] rounded-[8px] cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              ) : null}
            </div>

            <div className="text-[11px] text-[#6E6E73]">
              Tekan <kbd className="px-1.5 py-0.5 bg-[#F5F5F7] border border-black/[0.1] rounded-[5px] font-mono text-[10px] text-[#1D1D1F]">Enter</kbd> atau klik <strong className="text-[#1D1D1F]">Cari MP</strong> untuk menjalankan query server-side
            </div>
          </div>
        </form>

        {hintMsg ? (
          <div className="mb-4">
            <NoticeRow tone="warn" label="Petunjuk Pencarian" text={hintMsg} />
          </div>
        ) : null}

        {searchError ? (
          <div className="mb-4">
            <NoticeRow tone="bad" label="Gagal Mencari" text={searchError} />
          </div>
        ) : null}

        {/* Empty / Initial Prompt / Results Table */}
        {counts.total === 0 ? (
          <div className="py-12 text-center border border-dashed border-black/[0.12] rounded-[12px] bg-[#F5F5F7]/60">
            <p className="text-sm font-semibold text-[#1D1D1F]">
              Database MP saat ini kosong (0 karyawan).
            </p>
            <p className="text-xs text-[#6E6E73] mt-1">
              {isGeneralAdmin
                ? 'Buka menu Input MP In untuk paste tabel Excel atau upload PDF LnD, atau muat sample data di Parameter Setting.'
                : 'Data MP akan muncul setelah General Admin menambahkan karyawan ke departemen Anda.'}
            </p>
          </div>
        ) : !committedQuery ? (
          <div className="py-12 px-4 text-center border border-dashed border-black/[0.12] rounded-[12px] bg-[#F5F5F7]/60 space-y-2">
            <p className="text-sm font-semibold text-[#1D1D1F]">
              Gunakan kolom pencarian atau filter di atas untuk menampilkan data MP
            </p>
            <p className="text-xs text-[#6E6E73] max-w-xl mx-auto leading-relaxed">
              Demi mencegah browser freeze saat data ribuan MP dan menghemat kuota baca Firebase, tabel tidak menampilkan seluruh{' '}
              <strong className="text-[#1D1D1F]">{fmt(counts.total)} karyawan</strong> sekaligus. Ketik nama/NIK (mendukung ejaan mirip) atau pilih departemen lalu klik{' '}
              <strong className="text-[#007AFF]">Cari MP</strong>.
            </p>
          </div>
        ) : searching ? (
          <div className="py-12 text-center text-xs text-[#6E6E73] flex flex-col items-center gap-2">
            <Loader2 className="w-5 h-5 text-[#007AFF] animate-spin" />
            <span>Menjalankan pencarian server-side di Firebase...</span>
          </div>
        ) : results.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-black/[0.12] rounded-[12px] bg-[#F5F5F7]/60">
            <p className="text-sm font-semibold text-[#1D1D1F]">
              Tidak ditemukan MP yang cocok atau hampir cocok dengan kriteria tersebut.
            </p>
            <p className="text-xs text-[#6E6E73] mt-1">
              Coba ubah ejaan nama, pilih <strong className="text-[#1D1D1F]">Semua Dept.</strong>, atau ganti filter{' '}
              <strong className="text-[#1D1D1F]">Kondisi</strong>.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto border border-black/[0.08] rounded-[10px] max-h-[560px]">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#F7F7F9]/95 backdrop-blur-sm border-b border-black/[0.07] text-[#6E6E73] z-10">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">Dept.</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                      Line Detail
                    </th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">NIK</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">Nama</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">JK</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">Status</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                      Join Date
                    </th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                      No. Telp
                    </th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">Email</th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">Skill</th>
                    <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                      Kondisi
                    </th>
                    <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {results.map(({ employee: emp, matchType }) => {
                    const ten = Math.max(
                      0,
                      monthDiff(emp.joinYear, emp.joinMonth, refYear, refMonth)
                    );
                    const isNoticePeriod =
                      emp.employmentState === 'exited' &&
                      Boolean(emp.exitDate) &&
                      emp.exitDate > todayStr;
                    const condColor =
                      emp.employmentState === 'active'
                        ? 'text-[#1D8348]'
                        : emp.employmentState === 'pending_exit' || isNoticePeriod
                          ? 'text-[#B25000]'
                          : 'text-[#D70015]';
                    const condLabel =
                      emp.employmentState === 'active'
                        ? 'Aktif'
                        : emp.employmentState === 'pending_exit'
                          ? 'Pending Resign'
                          : isNoticePeriod
                            ? `Approved · LWD ${emp.exitDate}`
                            : `MP Out (${emp.exitDate || '-'})`;

                    return (
                      <tr key={emp.id} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                        <td className="px-3 py-2 text-[#1D1D1F] font-medium whitespace-nowrap">
                          {emp.process}
                        </td>
                        <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                          {emp.line || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                          {emp.nik}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="font-medium text-[#1D1D1F]">{emp.name}</div>
                          {matchType === 'exact' ? (
                            <div className="text-[10px] font-medium text-[#1D8348]">
                              Cocok langsung
                            </div>
                          ) : matchType === 'close' ? (
                            <div className="text-[10px] font-medium text-[#B25000]">
                              Hampir cocok
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                          {emp.gender || '—'}
                        </td>
                        <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                          {STATUS_LABELS[emp.status]}
                        </td>
                        <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                          {emp.joinDate}{' '}
                          <span className="text-[#8E8E93] font-sans">({ten} bln)</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                          {emp.phone || '—'}
                        </td>
                        <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                          {emp.email || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap text-[#1D1D1F]">
                          {emp.actualSkill >= 0 ? `${emp.actualSkill}%` : '—'}
                        </td>
                        <td className={`px-3 py-2 font-semibold whitespace-nowrap ${condColor}`}>
                          {condLabel}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isGeneralAdmin ? (
                              <button
                                type="button"
                                onClick={() => openEditModal(emp)}
                                className="p-1.5 text-[#515154] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer transition-colors"
                                title="Edit data MP"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                            {emp.employmentState === 'active' ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openExitModal(emp)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#D70015] bg-[#FF3B30]/[0.08] hover:bg-[#FF3B30]/[0.15] border border-[#FF3B30]/20 rounded-[6px] cursor-pointer disabled:opacity-50 transition-colors"
                              >
                                <UserMinus className="w-3 h-3" />
                                Ajukan Resign
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
              <span>
                Menampilkan <strong className="text-[#1D1D1F]">{fmt(results.length)}</strong> hasil ·{' '}
                {servedFromCache ? (
                  <span className="text-[#1D8348] font-medium">Cache lokal (0 bacaan)</span>
                ) : (
                  <>
                    <span className="font-mono">{fmt(docsRead)}</span> dokumen dibaca dari Firebase
                  </>
                )}
              </span>

              {hasMore ? (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold text-[#007AFF] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {loadingMore ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  {loadingMore ? 'Memuat...' : `Muat ${PAGE_SIZE} Berikutnya`}
                </button>
              ) : null}
            </div>
          </div>
        )}
      </Panel>

      {/* Edit Modal (General Admin Only) */}
      {editEmp ? (
        <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[6px] flex items-center justify-center p-4">
          <form
            onSubmit={handleEditSubmit}
            className="mac-sheet w-full max-w-xl p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] pb-3">
              <h3 className="text-[15px] font-semibold text-[#1D1D1F] tracking-tight">
                Edit Data MP — {editEmp.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditEmp(null)}
                className="p-1 text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Dept.</label>
                <select
                  value={editForm.process}
                  onChange={(e) => setEditForm({ ...editForm, process: e.target.value })}
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {allProcesses.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Line Detail
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={editForm.line}
                  onChange={(e) => setEditForm({ ...editForm, line: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">NIK *</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={editForm.nik}
                  onChange={(e) => setEditForm({ ...editForm, nik: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nama Lengkap *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  JK (Jenis Kelamin)
                </label>
                <select
                  value={editForm.gender}
                  onChange={(e) =>
                    setEditForm({ ...editForm, gender: e.target.value as GenderCode })
                  }
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">— Pilih —</option>
                  <option value="L">L (Laki-laki)</option>
                  <option value="P">P (Perempuan)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Status Kerja
                </label>
                <select
                  value={editForm.status}
                  onChange={(e) =>
                    setEditForm({ ...editForm, status: e.target.value as StatusKey })
                  }
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {STATUS_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Join Date *
                </label>
                <input
                  type="date"
                  required
                  value={editForm.joinDate}
                  onChange={(e) => setEditForm({ ...editForm, joinDate: e.target.value })}
                  className="w-full h-8 px-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  No. Telp
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Email</label>
                <input
                  type="email"
                  maxLength={160}
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Skill LnD (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={editForm.actualSkill}
                  onChange={(e) => setEditForm({ ...editForm, actualSkill: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Keterangan
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.07]">
              <button
                type="button"
                onClick={() => setEditEmp(null)}
                className="mac-btn-secondary h-8 px-3.5 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="mac-btn-primary h-8 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Resign Submission Modal */}
      {exitTarget ? (
        <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[6px] flex items-center justify-center p-4">
          <form
            onSubmit={handleExitSubmit}
            className="mac-sheet w-full max-w-md p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] pb-3">
              <h3 className="text-[15px] font-semibold text-[#1D1D1F] tracking-tight">
                Ajukan Resign / Keluar MP
              </h3>
              <button
                type="button"
                onClick={() => setExitTarget(null)}
                className="p-1 text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-[#F5F5F7] border border-black/[0.07] rounded-[10px] text-xs space-y-1">
              <div className="font-semibold text-[#1D1D1F]">
                {exitTarget.name}{' '}
                <span className="font-mono font-normal text-[#6E6E73]">({exitTarget.nik})</span>
              </div>
              <div className="text-[#515154]">
                {exitTarget.process} · {exitTarget.line || 'Tanpa line'} · Join{' '}
                {exitTarget.joinDate}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#515154] mb-1">
                  Tgl Akhir Masa Kerja *
                </label>
                <input
                  type="date"
                  required
                  value={exitDate}
                  onChange={(e) => setExitDate(e.target.value)}
                  className="w-full h-8 px-2 text-xs font-mono border border-black/[0.12] rounded-[7px] bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#515154] mb-1">
                  Kategori Keluar
                </label>
                <select
                  value={exitType}
                  onChange={(e) => setExitType(e.target.value as ExitMoveType)}
                  className="w-full h-8 px-2 text-xs border border-black/[0.12] rounded-[7px] bg-white"
                >
                  <option value="exit">Resign / Habis Kontrak</option>
                  <option value="transfer_out">Transfer Out</option>
                  <option value="conversion_out">Conversion Out</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#515154] mb-1">
                Alasan Resign / Keterangan *
              </label>
              <textarea
                required
                rows={3}
                maxLength={300}
                value={exitReason}
                onChange={(e) => setExitReason(e.target.value)}
                placeholder="Mis: Mengundurkan diri / Habis kontrak PKWT"
                className="w-full p-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white"
              />
            </div>

            <div className="text-[11px] text-[#6E6E73] leading-relaxed">
              Pengajuan masuk ke menu <strong className="text-[#1D1D1F]">Approval Resign</strong> General Admin. Setelah
              disetujui dan melewati tanggal akhir masa kerja, MP otomatis tercatat sebagai{' '}
              <strong className="text-[#1D1D1F]">MP Out bulan berjalan</strong>.
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.07]">
              <button
                type="button"
                onClick={() => setExitTarget(null)}
                className="mac-btn-secondary h-8 px-3.5 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || !exitReason.trim()}
                className="mac-btn-danger h-8 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Mengirim...' : 'Kirim Pengajuan Resign'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Confirm Wipe All Data */}
      <ConfirmDialog
        open={confirmClearOpen}
        title="Hapus Seluruh Data MP dari Database?"
        message={`Semua ${fmt(counts.total)} data karyawan di Database MP beserta antrean resign, riwayat mutasi, log MP In/Out, dan kohort akan dihapus permanen secara bertahap (batch). Daftar departemen, pengaturan parameter, dan akun Admin Dept tetap aman.`}
        confirmLabel="Ya, Hapus Semua Data MP"
        danger={true}
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setConfirmClearOpen(false);
          void onClearAllData();
        }}
      />
    </div>
  );
}
