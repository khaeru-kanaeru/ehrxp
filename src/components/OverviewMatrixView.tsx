import React, { useMemo, useState } from 'react';
import { Download, UserPlus } from 'lucide-react';
import { MONTHS, STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type { EmployeeRecord, ExitRequest, PlantConfig, StatusKey } from '../types';
import { fmt, getOrderedProcessNames, monthDiff } from '../lib/analytics';
import { exportOverviewMatrixExcel } from '../lib/excelUtils';
import { isCountedActive, isEffectiveMpOut } from '../lib/firestoreService';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  employees: EmployeeRecord[];
  exitRequests: ExitRequest[];
  selectedMonthKey: string; // YYYY-MM
  isGeneralAdmin: boolean;
  allowedDepartments: string[];
  onGoToMpIn: () => void;
}

interface DeptMatrixRow {
  dept: string;
  byStatus: Record<StatusKey, number>;
  total: number;
  mpIn: number;
  mpOut: number;
  t0_1: number;
  t2_3: number;
  t4_5: number;
  t6_11: number;
  t12_23: number;
  t24p: number;
  avgSkill: number | null;
}

function emptyStatusMap(): Record<StatusKey, number> {
  return {
    manager: 0,
    leader: 0,
    staff: 0,
    karyawan: 0,
    magang: 0,
    hl: 0,
    pkl: 0,
  };
}

export function OverviewMatrixView({
  config,
  employees,
  exitRequests,
  selectedMonthKey,
  isGeneralAdmin,
  allowedDepartments,
  onGoToMpIn,
}: Props) {
  const [filterDept, setFilterDept] = useState<string>('ALL');

  const todayStr = new Date().toISOString().slice(0, 10);
  const [refYear, refMonth] = useMemo(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const now = new Date();
    return [y || now.getFullYear(), m || now.getMonth() + 1];
  }, [selectedMonthKey]);

  const monthLabel = `${MONTHS[refMonth - 1] || 'Januari'} ${refYear}`;

  const allProcesses = useMemo(() => {
    const base = getOrderedProcessNames(config);
    const set = new Set(base);
    employees.forEach((e) => {
      if (e.process && !set.has(e.process)) {
        base.push(e.process);
        set.add(e.process);
      }
    });
    return isGeneralAdmin
      ? base
      : base.filter((p) => allowedDepartments.includes(p));
  }, [config, employees, isGeneralAdmin, allowedDepartments]);

  const scopedEmployees = useMemo(() => {
    const base = isGeneralAdmin
      ? employees
      : employees.filter((e) => allowedDepartments.includes(e.process));
    return filterDept === 'ALL'
      ? base
      : base.filter((e) => e.process === filterDept);
  }, [employees, isGeneralAdmin, allowedDepartments, filterDept]);

  const targetDepts = useMemo(
    () => (filterDept === 'ALL' ? allProcesses : [filterDept]),
    [allProcesses, filterDept]
  );

  // Build Matrix 1 & 2 (Per Dept x Status & Per Dept x Tenure)
  const deptMatrix = useMemo(() => {
    const rows: DeptMatrixRow[] = targetDepts.map((dept) => {
      const byStatus = emptyStatusMap();
      let total = 0;
      let mpIn = 0;
      let mpOut = 0;
      let t0_1 = 0;
      let t2_3 = 0;
      let t4_5 = 0;
      let t6_11 = 0;
      let t12_23 = 0;
      let t24p = 0;
      let skillSum = 0;
      let skillCnt = 0;

      scopedEmployees.forEach((e) => {
        if (e.process !== dept) return;

        // MP In for selected month
        if (e.joinDate.startsWith(selectedMonthKey)) {
          mpIn++;
        }

        // Effective MP Out for selected month (approved resign whose exitDate has passed <= today)
        if (isEffectiveMpOut(e, todayStr) && e.exitDate.startsWith(selectedMonthKey)) {
          mpOut++;
        }

        if (!isCountedActive(e, todayStr)) return;

        total++;
        byStatus[e.status] = (byStatus[e.status] || 0) + 1;

        const ten = Math.max(0, monthDiff(e.joinYear, e.joinMonth, refYear, refMonth));
        if (ten <= 1) t0_1++;
        else if (ten <= 3) t2_3++;
        else if (ten <= 5) t4_5++;
        else if (ten <= 11) t6_11++;
        else if (ten <= 23) t12_23++;
        else t24p++;

        if (e.actualSkill >= 0) {
          skillSum += e.actualSkill;
          skillCnt++;
        }
      });

      return {
        dept,
        byStatus,
        total,
        mpIn,
        mpOut,
        t0_1,
        t2_3,
        t4_5,
        t6_11,
        t12_23,
        t24p,
        avgSkill: skillCnt > 0 ? Math.round(skillSum / skillCnt) : null,
      };
    });

    const totals: DeptMatrixRow = {
      dept: filterDept === 'ALL' ? 'TOTAL ALL DEPT' : `TOTAL ${filterDept}`,
      byStatus: emptyStatusMap(),
      total: 0,
      mpIn: 0,
      mpOut: 0,
      t0_1: 0,
      t2_3: 0,
      t4_5: 0,
      t6_11: 0,
      t12_23: 0,
      t24p: 0,
      avgSkill: null,
    };

    let totalSkillSum = 0;
    let totalSkillCnt = 0;
    scopedEmployees.forEach((e) => {
      if (isCountedActive(e, todayStr) && e.actualSkill >= 0) {
        totalSkillSum += e.actualSkill;
        totalSkillCnt++;
      }
    });

    rows.forEach((r) => {
      STATUS_KEYS.forEach((k) => {
        totals.byStatus[k] += r.byStatus[k];
      });
      totals.total += r.total;
      totals.mpIn += r.mpIn;
      totals.mpOut += r.mpOut;
      totals.t0_1 += r.t0_1;
      totals.t2_3 += r.t2_3;
      totals.t4_5 += r.t4_5;
      totals.t6_11 += r.t6_11;
      totals.t12_23 += r.t12_23;
      totals.t24p += r.t24p;
    });
    totals.avgSkill = totalSkillCnt > 0 ? Math.round(totalSkillSum / totalSkillCnt) : null;

    return { rows, totals };
  }, [targetDepts, scopedEmployees, selectedMonthKey, todayStr, refYear, refMonth, filterDept]);

  // Matrix 3: Per Status x Tenure Band
  const statusTenureMatrix = useMemo(() => {
    const rows = STATUS_KEYS.map((status) => {
      let t0_1 = 0;
      let t2_3 = 0;
      let t4_5 = 0;
      let t6_11 = 0;
      let t12_23 = 0;
      let t24p = 0;
      let total = 0;

      scopedEmployees.forEach((e) => {
        if (e.status !== status || !isCountedActive(e, todayStr)) return;
        total++;
        const ten = Math.max(0, monthDiff(e.joinYear, e.joinMonth, refYear, refMonth));
        if (ten <= 1) t0_1++;
        else if (ten <= 3) t2_3++;
        else if (ten <= 5) t4_5++;
        else if (ten <= 11) t6_11++;
        else if (ten <= 23) t12_23++;
        else t24p++;
      });

      return { status, t0_1, t2_3, t4_5, t6_11, t12_23, t24p, total };
    });

    const grandTotal = rows.reduce((s, r) => s + r.total, 0);
    return { rows, grandTotal };
  }, [scopedEmployees, todayStr, refYear, refMonth]);

  const pendingResignCount = useMemo(() => {
    const scoped = isGeneralAdmin
      ? exitRequests
      : exitRequests.filter((r) => allowedDepartments.includes(r.process));
    return scoped.filter(
      (r) =>
        r.requestStatus === 'pending' &&
        (filterDept === 'ALL' || r.process === filterDept)
    ).length;
  }, [exitRequests, isGeneralAdmin, allowedDepartments, filterDept]);

  const under6Total =
    deptMatrix.totals.t0_1 + deptMatrix.totals.t2_3 + deptMatrix.totals.t4_5;
  const under6Pct =
    deptMatrix.totals.total > 0
      ? ((under6Total / deptMatrix.totals.total) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
            Overview Matrix Manpower
          </h2>
          <p className="text-xs text-[#6E6E73] mt-1">
            Ringkasan jumlah MP aktif lintas departemen, per status kerja, per masa kerja (tenure), serta kedatangan &amp; pengeluaran bulan {monthLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter Departemen Overview"
            value={filterDept}
            onChange={(e) => setFilterDept(e.target.value)}
            className="h-8 px-2.5 text-xs border border-black/[0.12] rounded-[8px] bg-white shadow-[0_0.5px_1px_rgba(0,0,0,0.04)] text-[#1D1D1F]"
          >
            <option value="ALL">
              {isGeneralAdmin ? 'All Dept (Semua Departemen)' : 'Semua Dept Anda'}
            </option>
            {allProcesses.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() =>
              exportOverviewMatrixExcel(
                [...deptMatrix.rows, deptMatrix.totals],
                selectedMonthKey
              )
            }
            className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Matrix Excel
          </button>

          {isGeneralAdmin ? (
            <button
              type="button"
              onClick={onGoToMpIn}
              className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Input MP In
            </button>
          ) : null}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiTile
          label="Total MP Aktif"
          value={fmt(deptMatrix.totals.total)}
          foot={filterDept === 'ALL' ? `${allProcesses.length} departemen` : filterDept}
        />
        <KpiTile
          label={`MP In (${monthLabel})`}
          value={`+${fmt(deptMatrix.totals.mpIn)}`}
          foot="Kedatangan bulan berjalan"
          tone={deptMatrix.totals.mpIn > 0 ? 'good' : 'neutral'}
        />
        <KpiTile
          label={`MP Out (${monthLabel})`}
          value={fmt(deptMatrix.totals.mpOut)}
          foot="Resign efektif bulan ini"
          tone={deptMatrix.totals.mpOut > 0 ? 'bad' : 'neutral'}
        />
        <KpiTile
          label="Tenure < 6 Bulan"
          value={`${fmt(under6Total)} (${under6Pct}%)`}
          foot="0–5 bulan masa kerja"
          tone={Number(under6Pct) >= 25 ? 'warn' : 'neutral'}
        />
        <KpiTile
          label="Pending Resign"
          value={fmt(pendingResignCount)}
          foot="Menunggu approval GA"
          tone={pendingResignCount > 0 ? 'warn' : 'neutral'}
        />
        <KpiTile
          label="Rata-Rata Skill"
          value={
            deptMatrix.totals.avgSkill !== null
              ? `${deptMatrix.totals.avgSkill}%`
              : '—'
          }
          foot="Dari MP terskor LnD"
        />
      </div>

      {employees.length === 0 ? (
        <NoticeRow
          tone="neutral"
          label="Database MP Masih Kosong"
          text={
            isGeneralAdmin
              ? 'Mulai dengan membuka menu "Input MP In" untuk paste tabel raw Excel atau upload PDF LnD agar seluruh matrix terisi otomatis.'
              : 'Belum ada data karyawan di departemen Anda. Data akan muncul otomatis setelah General Admin memasukkan data MP.'
          }
        />
      ) : null}

      {/* MATRIX 1: All Dept / Per Dept x Status Kerja */}
      <Panel
        title="Matrix Manpower — Per Departemen × Status Kerja"
        subtitle={`Headcount aktif per departemen beserta status kedatangan (MP In) & keluar efektif (MP Out) bulan ${monthLabel}`}
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73]">
              <tr>
                <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                  Departemen
                </th>
                {STATUS_KEYS.map((k) => (
                  <th
                    key={k}
                    className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap"
                  >
                    {STATUS_LABELS[k]}
                  </th>
                ))}
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-black/[0.03] text-[#1D1D1F]">
                  Total Aktif
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap text-[#1D8348]">
                  MP In
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap text-[#D70015]">
                  MP Out
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {deptMatrix.rows.map((r) => (
                <tr key={r.dept} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                  <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                    {r.dept}
                  </td>
                  {STATUS_KEYS.map((k) => (
                    <td
                      key={k}
                      className={`px-2.5 py-2 text-right font-mono tabular-nums ${
                        r.byStatus[k] > 0 ? 'text-[#1D1D1F]' : 'text-black/20'
                      }`}
                    >
                      {fmt(r.byStatus[k])}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#1D1D1F] bg-black/[0.02]">
                    {fmt(r.total)}
                  </td>
                  <td
                    className={`px-2.5 py-2 text-right font-mono tabular-nums font-medium ${
                      r.mpIn > 0 ? 'text-[#1D8348]' : 'text-black/20'
                    }`}
                  >
                    {r.mpIn > 0 ? `+${fmt(r.mpIn)}` : '0'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                      r.mpOut > 0 ? 'text-[#D70015]' : 'text-black/20'
                    }`}
                  >
                    {r.mpOut > 0 ? `-${fmt(r.mpOut)}` : '0'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-[#F5F5F7] border-t border-black/[0.1] font-semibold text-[#1D1D1F]">
              <tr>
                <td className="px-3 py-2.5 whitespace-nowrap">{deptMatrix.totals.dept}</td>
                {STATUS_KEYS.map((k) => (
                  <td
                    key={k}
                    className="px-2.5 py-2.5 text-right font-mono tabular-nums"
                  >
                    {fmt(deptMatrix.totals.byStatus[k])}
                  </td>
                ))}
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#007AFF]">
                  {fmt(deptMatrix.totals.total)}
                </td>
                <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-[#1D8348]">
                  +{fmt(deptMatrix.totals.mpIn)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#D70015]">
                  -{fmt(deptMatrix.totals.mpOut)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      {/* MATRIX 2: Per Dept x Tenure Band */}
      <Panel
        title="Matrix Manpower — Per Departemen × Masa Kerja (Tenure)"
        subtitle={`Distribusi masa kerja MP aktif per departemen dihitung terhadap bulan ${monthLabel}`}
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73]">
              <tr>
                <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                  Departemen
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  0–1 Bln
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  2–3 Bln
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  4–5 Bln
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  6–11 Bln
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  12–23 Bln
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  ≥ 24 Bln
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">
                  Rasio &lt;6 Bln
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap bg-black/[0.03] text-[#1D1D1F]">
                  Total Aktif
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">
                  Avg Skill
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {deptMatrix.rows.map((r) => {
                const u6 = r.t0_1 + r.t2_3 + r.t4_5;
                const u6Pct = r.total > 0 ? (u6 / r.total) * 100 : 0;
                return (
                  <tr key={r.dept} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                      {r.dept}
                    </td>
                    {[r.t0_1, r.t2_3, r.t4_5, r.t6_11, r.t12_23, r.t24p].map((v, i) => (
                      <td
                        key={i}
                        className={`px-2.5 py-2 text-right font-mono tabular-nums ${
                          v > 0 ? 'text-[#1D1D1F]' : 'text-black/20'
                        }`}
                      >
                        {fmt(v)}
                      </td>
                    ))}
                    <td
                      className={`px-3 py-2 text-right font-mono tabular-nums font-medium ${
                        u6Pct >= 25
                          ? 'text-[#B25000]'
                          : u6 > 0
                            ? 'text-[#515154]'
                            : 'text-black/20'
                      }`}
                    >
                      {r.total > 0 ? `${u6Pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#1D1D1F] bg-black/[0.02]">
                      {fmt(r.total)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#515154]">
                      {r.avgSkill !== null ? `${r.avgSkill}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-[#F5F5F7] border-t border-black/[0.1] font-semibold text-[#1D1D1F]">
              <tr>
                <td className="px-3 py-2.5 whitespace-nowrap">{deptMatrix.totals.dept}</td>
                {[
                  deptMatrix.totals.t0_1,
                  deptMatrix.totals.t2_3,
                  deptMatrix.totals.t4_5,
                  deptMatrix.totals.t6_11,
                  deptMatrix.totals.t12_23,
                  deptMatrix.totals.t24p,
                ].map((v, i) => (
                  <td
                    key={i}
                    className="px-2.5 py-2.5 text-right font-mono tabular-nums"
                  >
                    {fmt(v)}
                  </td>
                ))}
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                  {deptMatrix.totals.total > 0 ? `${under6Pct}%` : '—'}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#007AFF]">
                  {fmt(deptMatrix.totals.total)}
                </td>
                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                  {deptMatrix.totals.avgSkill !== null
                    ? `${deptMatrix.totals.avgSkill}%`
                    : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>

      {/* MATRIX 3: Per Status Kerja x Tenure */}
      <Panel
        title="Matrix Manpower — Per Status Kerja × Masa Kerja (Tenure)"
        subtitle="Komposisi status kerja terhadap kelompok masa kerja MP aktif"
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73]">
              <tr>
                <th className="text-left font-semibold px-3 py-2.5">Status Kerja</th>
                <th className="text-right font-semibold px-2.5 py-2.5">0–1 Bln</th>
                <th className="text-right font-semibold px-2.5 py-2.5">2–3 Bln</th>
                <th className="text-right font-semibold px-2.5 py-2.5">4–5 Bln</th>
                <th className="text-right font-semibold px-2.5 py-2.5">6–11 Bln</th>
                <th className="text-right font-semibold px-2.5 py-2.5">12–23 Bln</th>
                <th className="text-right font-semibold px-2.5 py-2.5">≥ 24 Bln</th>
                <th className="text-right font-semibold px-3 py-2.5 bg-black/[0.03] text-[#1D1D1F]">
                  Total
                </th>
                <th className="text-right font-semibold px-3 py-2.5">Komposisi %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {statusTenureMatrix.rows.map((r) => {
                const share =
                  statusTenureMatrix.grandTotal > 0
                    ? (r.total / statusTenureMatrix.grandTotal) * 100
                    : 0;
                return (
                  <tr key={r.status} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="px-3 py-2 font-medium text-[#1D1D1F]">
                      {STATUS_LABELS[r.status]}
                    </td>
                    {[r.t0_1, r.t2_3, r.t4_5, r.t6_11, r.t12_23, r.t24p].map((v, i) => (
                      <td
                        key={i}
                        className={`px-2.5 py-2 text-right font-mono tabular-nums ${
                          v > 0 ? 'text-[#1D1D1F]' : 'text-black/20'
                        }`}
                      >
                        {fmt(v)}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#1D1D1F] bg-black/[0.02]">
                      {fmt(r.total)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#515154]">
                      {share.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
