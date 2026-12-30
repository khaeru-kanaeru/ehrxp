import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowRight,
  ArrowRightLeft,
  ChevronDown,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { STATUS_LABELS } from '../data/baseline';
import type {
  EmployeeRecord,
  EmployeeSearchMatch,
  EmployeeServerCounts,
  PlantConfig,
  SectionTransfer,
} from '../types';
import { fmt, getOrderedProcessNames } from '../lib/analytics';
import { isQuotaExceededError } from '../lib/firebase';
import { searchEmployeesServerSide } from '../lib/firestoreService';
import {
  buildSearchCacheKey,
  getCachedSearchResult,
  setCachedSearchResult,
} from '../lib/localQuotaCache';
import type { EmployeeMutationEvent } from './DatabaseMpView';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  counts: EmployeeServerCounts;
  transfers: SectionTransfer[];
  transfersLoading: boolean;
  selectedMonthKey: string;
  busy: boolean;
  mutationEvent: EmployeeMutationEvent;
  onTransferSection: (
    employee: EmployeeRecord,
    input: {
      toDept: string;
      toLine: string;
      transferDate: string;
      notes: string;
    }
  ) => Promise<void>;
}

const PAGE_SIZE = 25;

export function MutasiSectionView({
  config,
  counts,
  transfers,
  transfersLoading,
  selectedMonthKey,
  busy,
  mutationEvent,
  onTransferSection,
}: Props) {
  const allProcesses = useMemo(() => getOrderedProcessNames(config), [config]);
  const todayStr = new Date().toISOString().slice(0, 10);

  const [queryText, setQueryText] = useState('');
  const [filterDept, setFilterDept] = useState('ALL');
  const [committedQuery, setCommittedQuery] = useState<{
    queryText: string;
    deptFilter: string;
  } | null>(null);

  const [results, setResults] = useState<EmployeeSearchMatch[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [docsRead, setDocsRead] = useState(0);
  const [servedFromCache, setServedFromCache] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hintMsg, setHintMsg] = useState<string | null>(null);

  // Transfer Modal state
  const [targetEmp, setTargetEmp] = useState<EmployeeRecord | null>(null);
  const [toDept, setToDept] = useState('');
  const [toLine, setToLine] = useState('');
  const [transferDate, setTransferDate] = useState(todayStr);
  const [notes, setNotes] = useState('');

  const executeSearch = useCallback(
    async (
      params: { queryText: string; deptFilter: string },
      cursor: QueryDocumentSnapshot | null,
      append: boolean
    ) => {
      setHintMsg(null);
      const cacheKey = buildSearchCacheKey({
        scopeKey: 'true:',
        queryText: params.queryText,
        deptFilter: params.deptFilter,
        statusFilter: 'ALL',
        stateFilter: 'active',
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
          statusFilter: 'ALL',
          stateFilter: 'active',
          pageSize: PAGE_SIZE,
          cursorDoc: cursor,
          isGeneralAdmin: true,
          allowedDepartments: [],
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
        setHintMsg(
          isQuotaExceededError(err)
            ? 'Kuota baca harian Firebase sedang mencapai batas. Pencarian dari cache lokal tetap bisa digunakan.'
            : err instanceof Error
              ? err.message
              : 'Gagal mencari MP aktif di server.'
        );
      } finally {
        setSearching(false);
        setLoadingMore(false);
      }
    },
    []
  );

  // Zero-read surgical patching when an employee is mutated/transferred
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
            if (item.employee.employmentState !== 'active') return false;
            if (
              committedQuery &&
              committedQuery.deptFilter !== 'ALL' &&
              item.employee.process !== committedQuery.deptFilter
            ) {
              return false;
            }
            return true;
          })
      );
    }
  }, [mutationEvent, counts.total, committedQuery]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = queryText.trim();
    if (trimmed.length === 1) {
      setHintMsg('Ketik minimal 2 huruf nama/NIK, atau pilih departemen asal lalu klik Cari MP.');
      return;
    }
    if (!trimmed && filterDept === 'ALL') {
      setHintMsg('Ketik nama/NIK atau pilih Dept. Asal terlebih dahulu untuk menghemat bacaan Firebase.');
      return;
    }
    void executeSearch({ queryText: trimmed, deptFilter: filterDept }, null, false);
  };

  const handleBrowse25 = () => {
    setQueryText('');
    void executeSearch({ queryText: '', deptFilter: filterDept }, null, false);
  };

  const handleReset = () => {
    setQueryText('');
    setFilterDept('ALL');
    setCommittedQuery(null);
    setResults([]);
    setLastDoc(null);
    setHasMore(false);
    setDocsRead(0);
    setHintMsg(null);
  };

  const sortedTransfers = useMemo(
    () => transfers.slice().sort((a, b) => b.transferDate.localeCompare(a.transferDate)),
    [transfers]
  );

  const transfersThisMonth = useMemo(
    () => sortedTransfers.filter((t) => t.transferDate.startsWith(selectedMonthKey)).length,
    [sortedTransfers, selectedMonthKey]
  );

  const openTransferModal = (emp: EmployeeRecord) => {
    const firstOther = allProcesses.find((p) => p !== emp.process) || '';
    setTargetEmp(emp);
    setToDept(firstOther);
    setToLine(emp.line || '');
    setTransferDate(todayStr);
    setNotes('');
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetEmp || !toDept || toDept === targetEmp.process) return;
    await onTransferSection(targetEmp, {
      toDept,
      toLine: toLine.trim(),
      transferDate,
      notes: notes.trim(),
    });
    setTargetEmp(null);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
          Mutasi Section (Pindah Departemen)
        </h2>
        <p className="text-xs text-[#6E6E73] mt-1">
          Cari karyawan aktif secara server-side untuk memindahkannya ke departemen tujuan · Hanya mengubah jumlah MP per departemen tanpa mengubah total MP plant
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Total MP Aktif"
          value={fmt(counts.active)}
          foot="Siap dicari untuk mutasi"
        />
        <KpiTile
          label="Mutasi Bulan Berjalan"
          value={fmt(transfersThisMonth)}
          foot={`Periode ${selectedMonthKey}`}
          tone={transfersThisMonth > 0 ? 'good' : 'neutral'}
        />
        <KpiTile
          label="Riwayat Mutasi Terbaru"
          value={fmt(sortedTransfers.length)}
          foot="Audit trail perpindahan dept"
        />
        <KpiTile
          label="Departemen Aktif"
          value={fmt(allProcesses.length)}
          foot="Daftar tujuan mutasi"
        />
      </div>

      {/* Search & Select MP Panel */}
      <Panel
        title="Cari MP untuk Mutasi Departemen"
        subtitle={
          committedQuery
            ? servedFromCache
              ? `Menampilkan ${fmt(results.length)} MP aktif yang cocok · Cache lokal (0 bacaan)`
              : `Menampilkan ${fmt(results.length)} MP aktif yang cocok · ${fmt(docsRead)} dokumen dibaca`
            : 'Ketik NIK / Nama MP atau pilih departemen asal lalu klik Cari MP'
        }
      >
        <form onSubmit={handleSubmitSearch} className="space-y-3 mb-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-7 relative">
              <Search className="w-3.5 h-3.5 text-[#8E8E93] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Ketik NIK, Nama, atau Line Detail MP yang akan dimutasi (mendukung ejaan mirip)..."
                className="w-full h-9 pl-8 pr-3 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F] placeholder:text-[#8E8E93]"
              />
            </div>
            <div className="sm:col-span-5">
              <select
                aria-label="Filter Dept Asal"
                value={filterDept}
                onChange={(e) => setFilterDept(e.target.value)}
                className="w-full h-9 px-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F]"
              >
                <option value="ALL">Semua Dept. Asal</option>
                {allProcesses.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={searching || counts.active === 0}
              className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {searching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              {searching ? 'Mencari...' : 'Cari MP'}
            </button>
            <button
              type="button"
              disabled={searching || counts.active === 0}
              onClick={handleBrowse25}
              className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Tampilkan 25 MP Aktif
            </button>
            {committedQuery || queryText ? (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.045] rounded-[8px] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            ) : null}
          </div>
        </form>

        {hintMsg ? (
          <div className="mb-4">
            <NoticeRow tone="warn" label="Petunjuk" text={hintMsg} />
          </div>
        ) : null}

        {counts.active === 0 ? (
          <div className="py-10 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Belum ada data MP aktif di Database MP.
          </div>
        ) : !committedQuery ? (
          <div className="py-10 px-4 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Masukkan nama/NIK karyawan atau pilih departemen asal lalu klik{' '}
            <strong className="text-[#007AFF]">Cari MP</strong> untuk mencari target mutasi tanpa memuat seluruh database.
          </div>
        ) : searching ? (
          <div className="py-10 text-center text-xs text-[#6E6E73] flex flex-col items-center gap-2">
            <Loader2 className="w-5 h-5 text-[#007AFF] animate-spin" />
            <span>Mencari karyawan aktif di server...</span>
          </div>
        ) : results.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Tidak ada karyawan aktif yang cocok atau hampir cocok dengan pencarian tersebut.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto border border-black/[0.08] rounded-[10px] max-h-[420px]">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-[#F7F7F9]/95 backdrop-blur-sm border-b border-black/[0.07] text-[#6E6E73] z-10">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2.5">NIK</th>
                    <th className="text-left font-semibold px-3 py-2.5">Nama</th>
                    <th className="text-left font-semibold px-3 py-2.5">Dept. Saat Ini</th>
                    <th className="text-left font-semibold px-3 py-2.5">Line Detail</th>
                    <th className="text-left font-semibold px-3 py-2.5">Status</th>
                    <th className="text-left font-semibold px-3 py-2.5">Join Date</th>
                    <th className="text-right font-semibold px-3 py-2.5">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {results.map(({ employee: emp, matchType }) => (
                    <tr key={emp.id} className="hover:bg-[#007AFF]/[0.04] transition-colors">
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
                      <td className="px-3 py-2 font-semibold text-[#007AFF] whitespace-nowrap">
                        {emp.process}
                      </td>
                      <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                        {emp.line || '—'}
                      </td>
                      <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                        {STATUS_LABELS[emp.status]}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                        {emp.joinDate}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={busy || allProcesses.length < 2}
                          onClick={() => openTransferModal(emp)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[#007AFF] bg-[#007AFF]/[0.08] hover:bg-[#007AFF]/[0.15] border border-[#007AFF]/20 rounded-[6px] cursor-pointer disabled:opacity-40 transition-colors"
                        >
                          <ArrowRightLeft className="w-3 h-3" />
                          Pindah Dept
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {hasMore ? (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => {
                    if (committedQuery && lastDoc) {
                      void executeSearch(committedQuery, lastDoc, true);
                    }
                  }}
                  className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold text-[#007AFF] cursor-pointer disabled:opacity-50"
                >
                  {loadingMore ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                  {loadingMore ? 'Memuat...' : `Muat ${PAGE_SIZE} Berikutnya`}
                </button>
              </div>
            ) : null}
          </div>
        )}

        <div className="mt-4">
          <NoticeRow
            tone="neutral"
            label="Dampak Mutasi"
            text="Mutasi section memindahkan data karyawan dari tampilan Dept Asal ke Dept Tujuan secara langsung. Total MP All Dept tetap sama (tidak menambah MP In ataupun MP Out)."
          />
        </div>
      </Panel>

      {/* Transfer History */}
      <Panel
        title="Riwayat Mutasi Section"
        subtitle="Catatan kronologis perpindahan departemen antar-section (maks. 40 terbaru)"
      >
        {transfersLoading ? (
          <div className="py-8 text-center text-xs text-[#6E6E73] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#007AFF]" />
            <span>Memuat riwayat mutasi...</span>
          </div>
        ) : sortedTransfers.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Belum ada riwayat mutasi section.
          </div>
        ) : (
          <div className="overflow-x-auto border border-black/[0.08] rounded-[10px] max-h-[340px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#F7F7F9]/95 backdrop-blur-sm border-b border-black/[0.07] text-[#6E6E73]">
                <tr>
                  <th className="text-left font-semibold px-3 py-2.5">Tgl Mutasi</th>
                  <th className="text-left font-semibold px-3 py-2.5">NIK</th>
                  <th className="text-left font-semibold px-3 py-2.5">Nama</th>
                  <th className="text-left font-semibold px-3 py-2.5">Perpindahan Dept.</th>
                  <th className="text-left font-semibold px-3 py-2.5">Line Detail Baru</th>
                  <th className="text-left font-semibold px-3 py-2.5">Catatan</th>
                  <th className="text-left font-semibold px-3 py-2.5">Oleh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {sortedTransfers.map((tr) => (
                  <tr key={tr.id} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {tr.transferDate}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {tr.employeeNik}
                    </td>
                    <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                      {tr.employeeName}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="text-[#515154]">{tr.fromDept}</span>
                      <ArrowRight className="w-3 h-3 inline mx-1.5 text-[#8E8E93]" />
                      <span className="font-semibold text-[#007AFF]">{tr.toDept}</span>
                    </td>
                    <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                      {tr.toLine || '—'}
                    </td>
                    <td className="px-3 py-2 text-[#515154] truncate max-w-[220px]">
                      {tr.notes || '—'}
                    </td>
                    <td className="px-3 py-2 text-[#6E6E73] whitespace-nowrap">
                      {tr.performedByName}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Transfer Confirmation Modal */}
      {targetEmp ? (
        <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[6px] flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitTransfer}
            className="mac-sheet w-full max-w-md p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] pb-3">
              <h3 className="text-[15px] font-semibold text-[#1D1D1F] tracking-tight">
                Mutasi Section — {targetEmp.name}
              </h3>
              <button
                type="button"
                onClick={() => setTargetEmp(null)}
                className="p-1 text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-[#F5F5F7] border border-black/[0.07] rounded-[10px] text-xs space-y-1">
              <div className="font-semibold text-[#1D1D1F]">
                {targetEmp.name}{' '}
                <span className="font-mono font-normal text-[#6E6E73]">({targetEmp.nik})</span>
              </div>
              <div className="text-[#515154]">
                Dept. Asal: <strong className="text-[#1D1D1F]">{targetEmp.process}</strong> · Line:{' '}
                {targetEmp.line || '—'}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#515154] mb-1">
                Dept. Tujuan *
              </label>
              <select
                required
                value={toDept}
                onChange={(e) => setToDept(e.target.value)}
                className="w-full h-8 px-2 text-xs border border-black/[0.12] rounded-[7px] bg-white"
              >
                {allProcesses
                  .filter((p) => p !== targetEmp.process)
                  .map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#515154] mb-1">
                  Line Detail Baru
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={toLine}
                  onChange={(e) => setToLine(e.target.value)}
                  placeholder="Line / Station tujuan"
                  className="w-full h-8 px-2.5 text-xs border border-black/[0.12] rounded-[7px] bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#515154] mb-1">
                  Tanggal Mutasi *
                </label>
                <input
                  type="date"
                  required
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full h-8 px-2 text-xs font-mono border border-black/[0.12] rounded-[7px] bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#515154] mb-1">
                Catatan Mutasi (Opsional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Mis: Rotasi beban kerja / dukungan line export"
                className="w-full h-8 px-2.5 text-xs border border-black/[0.12] rounded-[7px] bg-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.07]">
              <button
                type="button"
                onClick={() => setTargetEmp(null)}
                className="mac-btn-secondary h-8 px-3.5 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy || !toDept || toDept === targetEmp.process}
                className="mac-btn-primary h-8 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Memindahkan...' : 'Konfirmasi Mutasi Dept'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
