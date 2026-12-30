import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { MONTHS } from '../data/baseline';
import type {
  CapacityAnalysis,
  ComputedPeriod,
  PlantConfig,
  SalaryStructureMetrics,
  WhatIfScenario,
} from '../types';
import {
  fmt,
  fmtDec,
  fmtRpCompact,
  runWhatIfSimulation,
} from '../lib/analytics';
import { KpiTile, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  basePeriod: ComputedPeriod;
  capacity: CapacityAnalysis;
  salary: SalaryStructureMetrics;
}

export function WhatIfView({ config, basePeriod, capacity, salary }: Props) {
  const [scenario, setScenario] = useState<WhatIfScenario>(() => ({
    targetExportDailyCct: Math.round(capacity.Export.day * 1.15) || 3500,
    targetHedomDailyCct: Math.round(capacity.HeDom.day * 1.1) || 800,
    plannedExportHires: 5,
    plannedHedomHires: 2,
    hireStatus: 'magang',
    monthlyTurnoverPct: 2.5,
    workingDays: capacity.days || 21,
  }));

  useEffect(() => {
    setScenario((prev) => ({
      ...prev,
      targetExportDailyCct:
        prev.targetExportDailyCct > 0
          ? prev.targetExportDailyCct
          : Math.round(capacity.Export.day * 1.15) || 3500,
      targetHedomDailyCct:
        prev.targetHedomDailyCct > 0
          ? prev.targetHedomDailyCct
          : Math.round(capacity.HeDom.day * 1.1) || 800,
      workingDays: capacity.days || 21,
    }));
  }, [capacity.Export.day, capacity.HeDom.day, capacity.days]);

  const sim = useMemo(
    () => runWhatIfSimulation(config, basePeriod, capacity, salary, scenario),
    [config, basePeriod, capacity, salary, scenario]
  );

  const monthLabel = `${MONTHS[(basePeriod.month || 1) - 1] || 'Januari'} ${basePeriod.year}`;
  const totalHireCash = sim.months[0]?.projectedHireCash || 0;
  const maxDaily = Math.max(
    1,
    ...sim.months.map((m) => Math.max(m.totalDailyCct, m.targetTotalDailyCct))
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold text-[#007AFF]">
          Executive &amp; Manager · Basis {monthLabel}
        </div>
        <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
          What-If Capacity &amp; Hiring Simulator (6 Bulan)
        </h1>
        <p className="text-xs text-[#6E6E73] mt-1">
          Simulasikan target output circuit harian Export &amp; HeDom untuk menghitung kebutuhan rekrutmen baru, kurva ramp-up skill 6 bulan, dan dampak biaya payroll.
        </p>
      </div>

      {/* Controls */}
      <Panel
        title="Parameter Skenario Simulasi"
        subtitle="Ubah target circuit harian, rencana rekrutmen, atau asumsi turnover bulanan"
        action={
          <button
            type="button"
            onClick={() =>
              setScenario((prev) => ({
                ...prev,
                plannedExportHires: sim.recommendedExportHires,
                plannedHedomHires: sim.recommendedHedomHires,
              }))
            }
            className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Terapkan Rekomendasi Hire
          </button>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Target Export (cct/hr)
            </label>
            <input
              type="number"
              min={0}
              step={100}
              value={scenario.targetExportDailyCct}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  targetExportDailyCct: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Target HeDom (cct/hr)
            </label>
            <input
              type="number"
              min={0}
              step={50}
              value={scenario.targetHedomDailyCct}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  targetHedomDailyCct: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Rencana Hire Export
            </label>
            <input
              type="number"
              min={0}
              value={scenario.plannedExportHires}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  plannedExportHires: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Rencana Hire HeDom
            </label>
            <input
              type="number"
              min={0}
              value={scenario.plannedHedomHires}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  plannedHedomHires: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Status Rekrutmen
            </label>
            <select
              value={scenario.hireStatus}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  hireStatus: e.target.value as 'karyawan' | 'magang' | 'hl',
                }))
              }
              className="w-full h-9 px-2 border border-slate-300 rounded-md bg-white"
            >
              <option value="karyawan">Karyawan</option>
              <option value="magang">Magang</option>
              <option value="hl">HL</option>
            </select>
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Turnover / Bln (%)
            </label>
            <input
              type="number"
              min={0}
              max={25}
              step={0.5}
              value={scenario.monthlyTurnoverPct}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  monthlyTurnoverPct: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block text-slate-600 font-medium mb-1">
              Hari Kerja / Bln
            </label>
            <input
              type="number"
              min={1}
              max={31}
              value={scenario.workingDays}
              onChange={(e) =>
                setScenario((p) => ({
                  ...p,
                  workingDays: Math.max(1, Number(e.target.value) || 21),
                }))
              }
              className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
            />
          </div>
        </div>
      </Panel>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Rekomendasi Hire Export"
          value={`${fmt(sim.recommendedExportHires)} MP`}
          foot={`Basis riil saat ini ${fmt(capacity.Export.day)} cct/hr`}
          tone="neutral"
        />
        <KpiTile
          label="Rekomendasi Hire HeDom"
          value={`${fmt(sim.recommendedHedomHires)} MP`}
          foot={`Basis riil saat ini ${fmt(capacity.HeDom.day)} cct/hr`}
          tone="neutral"
        />
        <KpiTile
          label="Target Tercapai Pada"
          value={sim.monthToCloseGap ? `Bulan ke-${sim.monthToCloseGap}` : 'Belum Tercapai'}
          foot="Dalam horizon proyeksi 6 bulan"
          tone={sim.monthToCloseGap ? 'good' : 'warn'}
        />
        <KpiTile
          label="Estimasi Biaya Cash Hiring"
          value={fmtRpCompact(totalHireCash)}
          foot={`Untuk ${fmt(scenario.plannedExportHires + scenario.plannedHedomHires)} MP baru`}
          tone="neutral"
        />
      </div>

      {/* 6-Month Projection Table */}
      <Panel
        title="Proyeksi Kapasitas &amp; Payroll 6 Bulan ke Depan"
        subtitle="Memperhitungkan kurva ramp-up skill batch baru serta atrisi alami bulanan"
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                <th className="py-2.5 px-3 font-semibold">Bulan Proyeksi</th>
                <th className="py-2.5 px-2 font-semibold text-right">Eff. Export</th>
                <th className="py-2.5 px-2 font-semibold text-right">Eff. HeDom</th>
                <th className="py-2.5 px-2 font-semibold text-right">Output Harian</th>
                <th className="py-2.5 px-2 font-semibold text-right">Target Harian</th>
                <th className="py-2.5 px-2 font-semibold w-36">Capaian vs Target</th>
                <th className="py-2.5 px-2 font-semibold text-right">Gap / Hari</th>
                <th className="py-2.5 px-2 font-semibold text-right">Output Bulanan</th>
                <th className="py-2.5 px-3 font-semibold text-right">Est. Payroll Prod</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {sim.months.map((m) => {
                const hit = m.dailyGapCct >= 0;
                const barPct = Math.min(100, (m.totalDailyCct / maxDaily) * 100);
                const targetMark = Math.min(100, (m.targetTotalDailyCct / maxDaily) * 100);
                return (
                  <tr key={m.monthOffset} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="py-2.5 px-3 font-medium text-[#1D1D1F] whitespace-nowrap">
                      +{m.monthOffset} Bln ({m.label})
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#515154]">
                      {fmtDec(m.exportEffectiveMp, 1)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#515154]">
                      {fmtDec(m.hedomEffectiveMp, 1)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#1D1D1F]">
                      {fmt(m.totalDailyCct)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#515154]">
                      {fmt(m.targetTotalDailyCct)}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="relative h-2.5 w-full bg-black/[0.06] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${hit ? 'bg-[#34C759]' : 'bg-[#007AFF]'}`}
                          style={{ width: `${barPct}%` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-[#1D1D1F]/70"
                          style={{ left: `${targetMark}%` }}
                          title={`Target: ${fmt(m.targetTotalDailyCct)} cct/hr`}
                        />
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${
                        hit ? 'text-[#1D8348]' : 'text-[#D70015]'
                      }`}
                    >
                      {m.dailyGapCct >= 0 ? `+${fmt(m.dailyGapCct)}` : fmt(m.dailyGapCct)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#515154]">
                      {fmt(m.monthlyCct)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#515154]">
                      {fmtRpCompact(m.projectedPayroll)}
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
