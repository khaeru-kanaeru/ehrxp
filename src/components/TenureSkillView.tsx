import React, { useMemo, useState } from 'react';
import { Edit3, Search, X } from 'lucide-react';
import { MONTHS, STATUS_LABELS } from '../data/baseline';
import type {
  EmployeeTenureRow,
  EmployeeTenureSummary,
  PlantConfig,
} from '../types';
import { fmt, fmtDec, getOrderedProcessNames, pct } from '../lib/analytics';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  tenure: EmployeeTenureSummary;
  busy: boolean;
  onUpdateSkill: (
    employeeId: string,
    actualSkill: number | null,
    notes: string
  ) => Promise<void>;
}

export function TenureSkillView({
  config,
  selectedMonthKey,
  tenure,
  busy,
  onUpdateSkill,
}: Props) {
  const [filterDept, setFilterDept] = useState('ALL');
  const [filterBand, setFilterBand] = useState('ALL');
  const [onlyGap, setOnlyGap] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [editingRow, setEditingRow] = useState<EmployeeTenureRow | null>(null);
  const [skillVal, setSkillVal] = useState('');
  const [notesVal, setNotesVal] = useState('');

  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const monthLabel = `${MONTHS[(refMonth || 1) - 1] || 'Januari'} ${refYear || ''}`;
  const allDepts = useMemo(() => getOrderedProcessNames(config), [config]);
  const bands = config.settings.skillBands;
  const under6Threshold = config.settings.thresholdUnder6;
  const gapThreshold = config.settings.thresholdSkillGap;

  const bandCounts = useMemo(() => {
    const map = new Map<string, number>();
    bands.forEach((b) => map.set(b.label, 0));
    tenure.rows.forEach((r) => {
      map.set(r.band, (map.get(r.band) || 0) + 1);
    });
    return bands.map((b) => ({
      label: b.label,
      target: b.target,
      count: map.get(b.label) || 0,
    }));
  }, [bands, tenure.rows]);

  const deptSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        dept: string;
        eligible: number;
        under6: number;
        effective: number;
        below: number;
        unassessed: number;
        skillSum: number;
        skillCount: number;
      }
    >();

    tenure.rows.forEach((r) => {
      const d = r.employee.process;
      const cur = map.get(d) || {
        dept: d,
        eligible: 0,
        under6: 0,
        effective: 0,
        below: 0,
        unassessed: 0,
        skillSum: 0,
        skillCount: 0,
      };
      cur.eligible += 1;
      if (r.tenureMonths <= 5) cur.under6 += 1;
      cur.effective += r.effectiveContribution;
      if (r.actualSkill === null) {
        cur.unassessed += 1;
      } else {
        cur.skillSum += r.actualSkill;
        cur.skillCount += 1;
        if ((r.gap ?? 0) > gapThreshold) cur.below += 1;
      }
      map.set(d, cur);
    });

    return Array.from(map.values()).sort((a, b) => b.eligible - a.eligible);
  }, [tenure.rows, gapThreshold]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenure.rows.filter((r) => {
      if (filterDept !== 'ALL' && r.employee.process !== filterDept) return false;
      if (filterBand !== 'ALL' && r.band !== filterBand) return false;
      if (onlyGap && !(r.gap !== null && r.gap > gapThreshold)) return false;
      if (q) {
        const hay = `${r.employee.nik} ${r.employee.name} ${r.employee.process} ${r.employee.line}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tenure.rows, filterDept, filterBand, onlyGap, search, gapThreshold]);

  const PAGE_SIZE = 25;
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage]
  );

  const openEdit = (row: EmployeeTenureRow) => {
    setEditingRow(row);
    setSkillVal(row.actualSkill !== null ? String(row.actualSkill) : '');
    setNotesVal(row.employee.notes || '');
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    const trimmed = skillVal.trim();
    const parsed = trimmed === '' ? null : Math.max(0, Math.min(100, Number(trimmed)));
    await onUpdateSkill(
      editingRow.employee.id,
      parsed !== null && Number.isFinite(parsed) ? parsed : null,
      notesVal.trim()
    );
    setEditingRow(null);
  };

  const under6Pct = tenure.under6Ratio * 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#007AFF]">
            Executive &amp; Manager · {monthLabel}
          </div>
          <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
            Tenure &amp; Skill Readiness
          </h1>
          <p className="text-xs text-[#6E6E73] mt-1">
            Analitik kesiapan skill individu berdasarkan masa kerja dari Database MP (Karyawan, Magang, HL, PKL).
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="MP Skill-Tracked"
          value={fmt(tenure.eligibleCount)}
          foot="Operator & Trainee aktif"
          tone="neutral"
        />
        <KpiTile
          label="Effective MP (Skill Ramp)"
          value={fmtDec(tenure.effectiveMp, 1)}
          foot={`Readiness rata-rata ${pct(tenure.avgReadiness)}`}
          tone={tenure.avgReadiness >= 0.8 ? 'good' : 'warn'}
        />
        <KpiTile
          label="Tenure < 6 Bulan"
          value={`${fmt(tenure.under6Count)} (${pct(tenure.under6Ratio)})`}
          foot={`Batas aman ≤ ${under6Threshold}%`}
          tone={under6Pct > under6Threshold ? 'bad' : 'good'}
        />
        <KpiTile
          label="Gap Skill / Belum Asesmen"
          value={`${fmt(tenure.belowTargetCount)} / ${fmt(tenure.unassessedCount)}`}
          foot={`Gap > ${gapThreshold}% di bawah target`}
          tone={tenure.belowTargetCount > 0 ? 'warn' : 'good'}
        />
      </div>

      {under6Pct > under6Threshold ? (
        <NoticeRow
          tone="warn"
          label="Risiko Tenure Baru"
          text={`Proporsi tenaga kerja masa kerja < 6 bulan (${pct(tenure.under6Ratio)}) melebihi batas risiko ${under6Threshold}%. Prioritaskan pendampingan line leader pada batch terbaru.`}
        />
      ) : null}

      {/* Band Distribution & Dept Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5">
          <Panel
            title="Distribusi Band Masa Kerja"
            subtitle="Proporsi MP aktif terhadap target ramp-up skill"
          >
            <div className="space-y-3">
              {bandCounts.map((b) => {
                const share = tenure.eligibleCount ? (b.count / tenure.eligibleCount) * 100 : 0;
                return (
                  <div key={b.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">
                        {b.label}{' '}
                        <span className="text-slate-400 font-normal">
                          · Target {b.target}%
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 font-semibold">
                        {fmt(b.count)} MP ({share.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full bg-black/[0.06] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#007AFF] rounded-full transition-all"
                        style={{ width: `${Math.min(100, share)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-7">
          <Panel
            title="Kesiapan Skill per Departemen"
            subtitle="Perbandingan headcount tracked, effective MP, dan gap skill"
          >
            <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                    <th className="py-2.5 px-3 font-semibold">Departemen</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Tracked</th>
                    <th className="py-2.5 px-2 font-semibold text-right">&lt;6 Bln</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Eff. MP</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Readiness</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Avg Aktual</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Gap &gt;{gapThreshold}%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {deptSummary.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#8E8E93]">
                        Belum ada MP skill-tracked di Database MP.
                      </td>
                    </tr>
                  ) : (
                    deptSummary.map((d) => {
                      const readiness = d.eligible ? d.effective / d.eligible : 0;
                      const avgAct = d.skillCount ? d.skillSum / d.skillCount : null;
                      return (
                        <tr key={d.dept} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                          <td className="py-2 px-3 font-medium text-[#1D1D1F]">{d.dept}</td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#1D1D1F]">
                            {fmt(d.eligible)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                            {fmt(d.under6)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#007AFF] font-semibold">
                            {fmtDec(d.effective, 1)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                            {pct(readiness)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                            {avgAct !== null ? `${avgAct.toFixed(0)}%` : '—'}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono tabular-nums font-semibold ${
                              d.below > 0 ? 'text-[#D70015]' : 'text-black/25'
                            }`}
                          >
                            {fmt(d.below)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </div>

      {/* Individual Skill Assessment Table */}
      <Panel
        title="Daftar Asesmen Skill Individu (Database MP)"
        subtitle="Klik Update Skill untuk memperbarui hasil asesmen aktual langsung ke Database MP"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari NIK / Nama / Line..."
                className="h-8 pl-8 pr-2.5 text-xs border border-slate-300 rounded-md bg-white w-48"
              />
            </div>
            <select
              value={filterDept}
              onChange={(e) => {
                setFilterDept(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="ALL">Semua Dept</option>
              {allDepts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={filterBand}
              onChange={(e) => {
                setFilterBand(e.target.value);
                setPage(1);
              }}
              className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="ALL">Semua Band</option>
              {bands.map((b) => (
                <option key={b.label} value={b.label}>
                  {b.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setOnlyGap((v) => !v);
                setPage(1);
              }}
              className={`h-8 px-2.5 text-xs font-medium rounded-[8px] border cursor-pointer transition-colors ${
                onlyGap
                  ? 'bg-[#FF3B30]/[0.1] border-[#FF3B30]/35 text-[#D70015]'
                  : 'mac-btn-secondary'
              }`}
            >
              Hanya Gap Skill
            </button>
          </div>
        }
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                <th className="py-2 pr-3 font-semibold">NIK &amp; Nama</th>
                <th className="py-2 px-2 font-semibold">Dept. / Line</th>
                <th className="py-2 px-2 font-semibold">Status</th>
                <th className="py-2 px-2 font-semibold">Join Date</th>
                <th className="py-2 px-2 font-semibold text-right">Tenure</th>
                <th className="py-2 px-2 font-semibold text-right">Target</th>
                <th className="py-2 px-2 font-semibold text-right">Aktual</th>
                <th className="py-2 px-2 font-semibold text-right">Gap</th>
                <th className="py-2 pl-2 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-slate-400">
                    Tidak ada karyawan yang sesuai filter.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row) => {
                  const isGap = row.gap !== null && row.gap > gapThreshold;
                  return (
                    <tr key={row.employee.id} className="hover:bg-slate-50/70">
                      <td className="py-2 pr-3">
                        <div className="font-medium text-slate-900">
                          {row.employee.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {row.employee.nik}
                        </div>
                      </td>
                      <td className="py-2 px-2">
                        <div className="text-slate-800 font-medium">
                          {row.employee.process}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.employee.line || '—'}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-slate-600">
                        {STATUS_LABELS[row.employee.status]}
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums text-slate-600">
                        {row.employee.joinDate}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700">
                        {row.tenureMonths} bln
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600">
                        {row.targetSkill}%
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.actualSkill !== null ? `${row.actualSkill}%` : 'Belum'}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono tabular-nums font-semibold ${
                          row.gap === null
                            ? 'text-[#8E8E93]'
                            : isGap
                              ? 'text-[#D70015]'
                              : row.gap <= 0
                                ? 'text-[#1D8348]'
                                : 'text-[#B25000]'
                        }`}
                      >
                        {row.gap === null
                          ? '—'
                          : row.gap > 0
                            ? `-${row.gap}%`
                            : `+${Math.abs(row.gap)}%`}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#007AFF] bg-[#007AFF]/[0.08] hover:bg-[#007AFF]/[0.15] border border-[#007AFF]/20 rounded-[6px] cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Edit3 className="w-3 h-3" />
                          Update Skill
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {filteredRows.length > PAGE_SIZE ? (
          <div className="mt-3 pt-3 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
            <span>
              Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredRows.length)} dari{' '}
              <strong className="text-[#1D1D1F]">{fmt(filteredRows.length)}</strong> MP
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="mac-btn-secondary h-7 px-2.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <span className="font-mono text-[#515154] px-1.5">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="mac-btn-secondary h-7 px-2.5 text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        ) : null}
      </Panel>

      {/* Inline Skill Assessment Modal */}
      {editingRow ? (
        <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[6px] flex items-center justify-center p-4">
          <div className="mac-sheet max-w-md w-full p-5">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-black/[0.07]">
              <div>
                <h3 className="text-[15px] font-semibold text-[#1D1D1F] tracking-tight">
                  Update Asesmen Skill Aktual
                </h3>
                <p className="text-xs text-[#6E6E73] mt-0.5">
                  {editingRow.employee.name} ({editingRow.employee.nik}) ·{' '}
                  {editingRow.employee.process}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1 text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSkill} className="mt-4 space-y-3 text-xs">
              <div className="flex items-center justify-between text-[#515154] bg-[#F5F5F7] border border-black/[0.07] rounded-[10px] px-3 py-2">
                <span>
                  Masa Kerja: <strong className="font-mono text-[#1D1D1F]">{editingRow.tenureMonths} bln</strong> ({editingRow.band})
                </span>
                <span>
                  Target: <strong className="font-mono text-[#007AFF]">{editingRow.targetSkill}%</strong>
                </span>
              </div>
              <div>
                <label className="block font-medium text-[#515154] mb-1">
                  Nilai Skill Aktual (0–100%, kosongkan jika belum asesmen)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={skillVal}
                  onChange={(e) => setSkillVal(e.target.value)}
                  placeholder="Contoh: 75"
                  className="w-full h-9 px-3 border border-black/[0.12] rounded-[8px] font-mono bg-white"
                />
              </div>
              <div>
                <label className="block font-medium text-[#515154] mb-1">
                  Catatan Asesmen / Pendampingan
                </label>
                <textarea
                  rows={2}
                  value={notesVal}
                  onChange={(e) => setNotesVal(e.target.value)}
                  placeholder="Opsional..."
                  className="w-full p-2.5 border border-black/[0.12] rounded-[8px] bg-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.07]">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="mac-btn-secondary h-8 px-3.5 text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="mac-btn-primary h-8 px-4 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Menyimpan...' : 'Simpan Asesmen'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
