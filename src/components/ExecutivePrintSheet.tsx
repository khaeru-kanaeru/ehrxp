import React from 'react';
import { Printer, X } from 'lucide-react';
import { MONTHS, STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type {
  AlignmentMetrics,
  CapacityAnalysis,
  ComputedPeriod,
  EmployeeTenureSummary,
  PlantConfig,
  SalaryStructureMetrics,
  WorkforceCostMetrics,
} from '../types';
import {
  fmt,
  fmtDec,
  fmtRp,
  fmtRpCompact,
  operationalTotalRow,
  pct,
} from '../lib/analytics';

interface Props {
  open: boolean;
  onClose: () => void;
  config: PlantConfig;
  period: ComputedPeriod;
  tenure: EmployeeTenureSummary;
  capacity: CapacityAnalysis;
  cost: WorkforceCostMetrics;
  salary: SalaryStructureMetrics;
  alignment: AlignmentMetrics[];
}

export function ExecutivePrintSheet({
  open,
  onClose,
  config,
  period,
  tenure,
  capacity,
  cost,
  salary,
  alignment,
}: Props) {
  if (!open) return null;

  const monthLabel = `${MONTHS[(period.month || 1) - 1] || 'Januari'} ${period.year}`;
  const totalPlantMp = period.rows.reduce(
    (s, r) => s + operationalTotalRow(r) + r.manager,
    0
  );
  const latestAlign = alignment[alignment.length - 1];

  return (
    <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-[6px] overflow-y-auto p-4 md:p-8">
      <div className="max-w-5xl mx-auto mac-sheet overflow-hidden">
        {/* Toolbar (hidden on print) */}
        <div className="px-6 py-3.5 bg-[#F7F7F9]/90 border-b border-black/[0.08] flex items-center justify-between no-print">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <button
                type="button"
                onClick={onClose}
                className="w-3 h-3 rounded-full bg-[#FF5F57] border border-black/15 cursor-pointer hover:brightness-90"
                title="Tutup pratinjau"
              />
              <span className="w-3 h-3 rounded-full bg-[#FEBC2E] border border-black/15" />
              <span className="w-3 h-3 rounded-full bg-[#28C840] border border-black/15" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#1D1D1F]">
                Pratinjau Laporan Eksekutif (PDF / Cetak)
              </div>
              <div className="text-xs text-[#6E6E73]">
                BEI {config.plantName} · Periode {monthLabel}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Cetak / Simpan PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.06] rounded-[6px] cursor-pointer"
              aria-label="Tutup pratinjau"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document */}
        <div className="p-6 md:p-8 space-y-6 text-slate-900">
          <div className="border-b-2 border-[#0F4C81] pb-4 flex items-end justify-between">
            <div>
              <div className="text-xs font-semibold text-[#0F4C81] uppercase tracking-wider">
                Executive Manpower &amp; Capacity Brief
              </div>
              <h1 className="text-2xl font-bold tracking-tight mt-0.5">
                BEI {config.plantName} — {monthLabel}
              </h1>
            </div>
            <div className="text-right text-xs text-slate-500">
              <div>Sumber: Database MP (Live)</div>
              <div>Dicetak: {new Date().toISOString().slice(0, 10)}</div>
            </div>
          </div>

          {/* Summary KPI Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-slate-500">Total MP Aktif</div>
              <div className="text-xl font-bold font-mono mt-1">{fmt(totalPlantMp)}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                In: +{fmt(cost.totalIn)} · Out: -{fmt(cost.totalOut)}
              </div>
            </div>
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-slate-500">Effective MP / Readiness</div>
              <div className="text-xl font-bold font-mono text-[#0F4C81] mt-1">
                {fmtDec(tenure.effectiveMp, 1)} ({pct(tenure.avgReadiness)})
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                &lt;6 Bln: {fmt(tenure.under6Count)} ({pct(tenure.under6Ratio)})
              </div>
            </div>
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-slate-500">Kapasitas Riil / Hari</div>
              <div className="text-xl font-bold font-mono mt-1">
                {fmt(capacity.total.day)} cct
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Export {fmt(capacity.Export.day)} · HeDom {fmt(capacity.HeDom.day)}
              </div>
            </div>
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-slate-500">Payroll Plant / Rp per Cct</div>
              <div className="text-xl font-bold font-mono mt-1">
                {fmtRpCompact(salary.totalPayroll)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {latestAlign && latestAlign.rpPerCct > 0
                  ? `${fmtRp(latestAlign.rpPerCct)} / cct`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Headcount Matrix Table */}
          <div>
            <h2 className="text-sm font-bold text-slate-900 mb-2">
              1. Matrix Headcount per Departemen &amp; Status Kerja
            </h2>
            <table className="w-full text-[11px] border-collapse border border-slate-200">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="py-1.5 px-2 text-left font-semibold">Departemen</th>
                  {STATUS_KEYS.map((k) => (
                    <th key={k} className="py-1.5 px-2 text-right font-semibold">
                      {STATUS_LABELS[k]}
                    </th>
                  ))}
                  <th className="py-1.5 px-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {period.rows.map((r) => {
                  const rowTot = operationalTotalRow(r) + r.manager;
                  return (
                    <tr key={r.process}>
                      <td className="py-1.5 px-2 font-medium">{r.process}</td>
                      {STATUS_KEYS.map((k) => (
                        <td key={k} className="py-1.5 px-2 text-right font-mono tabular-nums">
                          {r[k] || '—'}
                        </td>
                      ))}
                      <td className="py-1.5 px-2 text-right font-mono tabular-nums font-bold">
                        {fmt(rowTot)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Capacity & Cost Side-by-Side */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 mb-2">
                2. Ringkasan Kapasitas Produksi ({capacity.days} Hari Kerja)
              </h2>
              <table className="w-full text-[11px] border-collapse border border-slate-200">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="py-1.5 px-2 text-left">Stream</th>
                    <th className="py-1.5 px-2 text-right">MP</th>
                    <th className="py-1.5 px-2 text-right">Eff. MP</th>
                    <th className="py-1.5 px-2 text-right">Cct/Hari</th>
                    <th className="py-1.5 px-2 text-right">Cct/Bulan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[capacity.Export, capacity.HeDom].map((st) => (
                    <tr key={st.name}>
                      <td className="py-1.5 px-2 font-medium">{st.name}</td>
                      <td className="py-1.5 px-2 text-right font-mono">{fmt(st.mp)}</td>
                      <td className="py-1.5 px-2 text-right font-mono">
                        {fmtDec(st.effective, 1)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono">{fmt(st.day)}</td>
                      <td className="py-1.5 px-2 text-right font-mono">{fmt(st.month)}</td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-1.5 px-2">Total</td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {fmt(capacity.total.mp)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {fmtDec(capacity.total.effective, 1)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {fmt(capacity.total.day)}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {fmt(capacity.total.month)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div>
              <h2 className="text-sm font-bold text-slate-900 mb-2">
                3. Ringkasan Biaya Workforce &amp; Alignment
              </h2>
              <div className="border border-slate-200 rounded text-[11px] divide-y divide-slate-100">
                <div className="px-3 py-1.5 flex justify-between">
                  <span>Total Payroll Plant</span>
                  <span className="font-mono font-semibold">{fmtRp(salary.totalPayroll)}</span>
                </div>
                <div className="px-3 py-1.5 flex justify-between">
                  <span>Payroll Produksi</span>
                  <span className="font-mono">{fmtRp(salary.productionPayroll)}</span>
                </div>
                <div className="px-3 py-1.5 flex justify-between">
                  <span>Ramp-Up Payroll Exposure</span>
                  <span className="font-mono text-[#B45309]">{fmtRp(salary.rampExposure)}</span>
                </div>
                <div className="px-3 py-1.5 flex justify-between">
                  <span>Biaya Cash In/Out Bulan Ini</span>
                  <span className="font-mono">{fmtRp(cost.components.direct)}</span>
                </div>
                <div className="px-3 py-1.5 flex justify-between font-semibold bg-slate-50">
                  <span>Status Alignment Kapasitas vs Biaya</span>
                  <span>{latestAlign?.status || 'Baseline'}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
