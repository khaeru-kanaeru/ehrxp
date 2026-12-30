import React from 'react';
import { MONTHS, STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type {
  AlignmentMetrics,
  PlantConfig,
  SalaryStructureMetrics,
  WorkforceCostMetrics,
} from '../types';
import {
  fmt,
  fmtDec,
  fmtRp,
  fmtRpCompact,
  pct,
  salaryPerMp,
} from '../lib/analytics';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  cost: WorkforceCostMetrics;
  salary: SalaryStructureMetrics;
  alignment: AlignmentMetrics[];
}

export function WorkforceCostView({
  config,
  selectedMonthKey,
  cost,
  salary,
  alignment,
}: Props) {
  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const monthLabel = `${MONTHS[(refMonth || 1) - 1] || 'Januari'} ${refYear || ''}`;
  const latestAlign = alignment.length > 0 ? alignment[alignment.length - 1] : null;
  const maxCap = Math.max(1, ...alignment.map((a) => a.realCapacity));

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs font-semibold text-[#007AFF]">
          Executive &amp; Manager · {monthLabel}
        </div>
        <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
          Workforce Cost &amp; Capacity Alignment
        </h1>
        <p className="text-xs text-[#6E6E73] mt-1">
          Evaluasi beban payroll plant, eksposur biaya ramp-up operator baru, biaya turnover/rekrutmen, dan keselarasan biaya terhadap kapasitas riil.
        </p>
      </div>

      {salary.totalPayroll === 0 ? (
        <NoticeRow
          tone="warn"
          label="Parameter Gaji Belum Diisi"
          text="Parameter gaji per status masih Rp 0. Atur struktur gaji & biaya rekrutmen di menu Parameter Setting agar analisis Workforce Cost terhitung akurat."
        />
      ) : null}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Total Payroll Plant"
          value={fmtRpCompact(salary.totalPayroll)}
          foot={`Produksi: ${fmtRpCompact(salary.productionPayroll)} (+${config.settings.cost.salaryBurdenPct}% burden)`}
          tone="neutral"
        />
        <KpiTile
          label="Ramp-Up Payroll Exposure"
          value={fmtRpCompact(salary.rampExposure)}
          foot={`Salary Readiness ${pct(salary.salaryReadiness)}`}
          tone={salary.rampExposure > 0 ? 'warn' : 'good'}
        />
        <KpiTile
          label="Biaya Cash In/Out Bulan Ini"
          value={fmtRpCompact(cost.components.direct)}
          foot={`Hire: ${fmt(cost.newHire)} MP · Exit: ${fmt(cost.exit)} MP (${pct(cost.turnoverRate)})`}
          tone="neutral"
        />
        <KpiTile
          label="Biaya per Circuit Riil"
          value={latestAlign && latestAlign.rpPerCct > 0 ? fmtRp(latestAlign.rpPerCct) : '—'}
          foot={
            latestAlign
              ? `Output ${fmtDec(latestAlign.cctPerMillion, 1)} cct / Rp 1 Jt`
              : 'Belum ada output produksi'
          }
          tone={latestAlign?.statusTone || 'neutral'}
        />
      </div>

      {/* Payroll Structure & Movement Cost Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <Panel
            title="Struktur Payroll &amp; Ramp Exposure per Status"
            subtitle="Dihitung langsung dari headcount aktif di Database MP"
          >
            <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                    <th className="py-2.5 px-3 font-semibold">Status</th>
                    <th className="py-2.5 px-2 font-semibold text-right">HC</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Biaya/MP</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Total Payroll</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Eff. MP</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Ramp Exposure</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {STATUS_KEYS.map((k) => {
                    const row = salary.byStatus[k];
                    const unit = salaryPerMp(config, k);
                    return (
                      <tr key={k} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                        <td className="py-2 px-3 font-medium text-[#1D1D1F]">
                          {STATUS_LABELS[k]}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#1D1D1F]">
                          {fmt(row.hc)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                          {fmtRpCompact(unit)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium text-[#1D1D1F]">
                          {fmtRp(row.payroll)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-[#007AFF] font-semibold">
                          {row.productionMp > 0 ? fmtDec(row.effectiveMp, 1) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-[#B25000]">
                          {row.rampExposure > 0 ? fmtRp(row.rampExposure) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="border-t border-black/[0.1] bg-[#F5F5F7] font-semibold text-[#1D1D1F]">
                    <td className="py-2.5 px-3">Total Plant</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {fmt(STATUS_KEYS.reduce((s, k) => s + salary.byStatus[k].hc, 0))}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono text-[#8E8E93]">—</td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {fmtRp(salary.totalPayroll)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#007AFF]">
                      {fmtDec(salary.capacity.total.effective, 1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#B25000]">
                      {fmtRp(salary.rampExposure)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-5">
          <Panel
            title={`Rincian Dampak Ekonomi · ${monthLabel}`}
            subtitle="Biaya cash rekrutmen, pemisahan, dan opportunity loss kapasitas"
          >
            <dl className="divide-y divide-slate-100 text-xs">
              {[
                ['Biaya Rekrutmen', fmtRp(cost.components.recruitment)],
                ['Biaya Onboarding', fmtRp(cost.components.onboarding)],
                ['Biaya Training & Trainer', fmtRp(cost.components.training)],
                ['Biaya Separation (Exit)', fmtRp(cost.components.separation)],
                ['Total Biaya Cash In/Out', fmtRp(cost.components.direct), true],
                [
                  `Opportunity Loss Vacancy (${fmt(cost.components.vacancyLostCct)} cct)`,
                  fmtRp(cost.components.vacancyOpportunity),
                ],
                [
                  `Opportunity Loss Ramp-Up (${fmt(cost.rampLostCct)} cct)`,
                  fmtRp(cost.rampOpportunity),
                ],
                ['Total Dampak Ekonomi', fmtRp(cost.totalEconomic), true],
              ].map(([label, val, bold]) => (
                <div
                  key={String(label)}
                  className={`py-2 flex items-center justify-between gap-2 ${
                    bold ? 'font-semibold text-slate-900 bg-slate-50/80 px-2 -mx-2 rounded' : 'text-slate-600'
                  }`}
                >
                  <dt>{label}</dt>
                  <dd className="font-mono tabular-nums text-right text-slate-900">
                    {val}
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>

      {/* 6-Month Capacity vs Cost Alignment Table */}
      <Panel
        title="Tren 6 Bulan: Keselarasan Kapasitas Riil vs Biaya Workforce"
        subtitle="Rekonstruksi historis otomatis berdasarkan Join Date & Exit Date di Database MP"
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                <th className="py-2.5 px-3 font-semibold">Periode</th>
                <th className="py-2.5 px-2 font-semibold text-right">Kapasitas Riil (Cct)</th>
                <th className="py-2.5 px-2 font-semibold w-36">Visual Kapasitas</th>
                <th className="py-2.5 px-2 font-semibold text-right">Workforce Cash</th>
                <th className="py-2.5 px-2 font-semibold text-right">Rp / Cct</th>
                <th className="py-2.5 px-2 font-semibold text-right">Δ Kapasitas</th>
                <th className="py-2.5 px-2 font-semibold text-right">Δ Biaya</th>
                <th className="py-2.5 px-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {alignment.map((row) => (
                <tr key={row.periodKey} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                  <td className="py-2 px-3 font-medium text-[#1D1D1F] whitespace-nowrap">
                    {row.period}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-[#1D1D1F]">
                    {fmt(row.realCapacity)}
                  </td>
                  <td className="py-2 px-2">
                    <div className="h-2 w-full bg-black/[0.06] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#007AFF] rounded-full"
                        style={{
                          width: `${Math.min(100, (row.realCapacity / maxCap) * 100)}%`,
                        }}
                      />
                    </div>
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                    {fmtRpCompact(row.workforceCash)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                    {row.rpPerCct > 0 ? fmtRp(row.rpPerCct) : '—'}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                    {row.capacityGrowth !== null
                      ? `${row.capacityGrowth >= 0 ? '+' : ''}${(row.capacityGrowth * 100).toFixed(1)}%`
                      : '—'}
                  </td>
                  <td className="py-2 px-2 text-right font-mono tabular-nums text-[#515154]">
                    {row.costGrowth !== null
                      ? `${row.costGrowth >= 0 ? '+' : ''}${(row.costGrowth * 100).toFixed(1)}%`
                      : '—'}
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-semibold ${
                      row.statusTone === 'good'
                        ? 'text-[#1D8348]'
                        : row.statusTone === 'warn'
                          ? 'text-[#B25000]'
                          : row.statusTone === 'bad'
                            ? 'text-[#D70015]'
                            : 'text-[#6E6E73]'
                    }`}
                  >
                    {row.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
