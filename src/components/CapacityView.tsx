import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { MONTHS } from '../data/baseline';
import type { CapacityAnalysis, PlantConfig } from '../types';
import { fmt, fmtDec, pct } from '../lib/analytics';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  capacity: CapacityAnalysis;
  busy: boolean;
  onSaveWorkingDays: (periodKey: string, days: number) => Promise<void>;
}

export function CapacityView({
  config,
  selectedMonthKey,
  capacity,
  busy,
  onSaveWorkingDays,
}: Props) {
  const [daysInput, setDaysInput] = useState(String(capacity.days));

  useEffect(() => {
    setDaysInput(String(capacity.days));
  }, [capacity.days, selectedMonthKey]);

  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const monthLabel = `${MONTHS[(refMonth || 1) - 1] || 'Januari'} ${refYear || ''}`;

  const handleSaveDays = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(1, Math.min(31, Math.round(Number(daysInput) || 21)));
    await onSaveWorkingDays(selectedMonthKey, parsed);
  };

  const streams = [capacity.Export, capacity.HeDom];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-[#007AFF]">
            Executive &amp; Manager · {monthLabel}
          </div>
          <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
            Production Capacity (Export &amp; HeDom)
          </h1>
          <p className="text-xs text-[#6E6E73] mt-1">
            Perhitungan kapasitas riil circuit berdasarkan Effective MP (Karyawan, Magang, HL) dari Database MP dengan rate{' '}
            <span className="font-mono">{fmtDec(capacity.rate, 1)}</span> cct/jam ×{' '}
            <span className="font-mono">{capacity.hours}</span> jam/hari ×{' '}
            <span className="font-mono">{capacity.days}</span> hari kerja.
          </p>
        </div>

        <form onSubmit={handleSaveDays} className="flex items-center gap-2 shrink-0">
          <label
            htmlFor="working-days-input"
            className="text-xs text-[#515154] whitespace-nowrap"
          >
            Hari Kerja {monthLabel}:
          </label>
          <input
            id="working-days-input"
            type="number"
            min={1}
            max={31}
            value={daysInput}
            onChange={(e) => setDaysInput(e.target.value)}
            className="w-16 h-8 px-2 text-xs font-mono border border-black/[0.12] rounded-[8px] bg-white text-right"
          />
          <button
            type="submit"
            disabled={busy}
            className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            Simpan
          </button>
        </form>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Production MP / Effective MP"
          value={`${fmt(capacity.total.mp)} / ${fmtDec(capacity.total.effective, 1)}`}
          foot={`Readiness kapasitas ${pct(capacity.total.readiness)}`}
          tone="neutral"
        />
        <KpiTile
          label="Kapasitas Riil / Hari"
          value={`${fmt(capacity.total.day)} cct`}
          foot={`Nominal penuh ${fmt(capacity.total.nominalDay)} cct/hari`}
          tone="good"
        />
        <KpiTile
          label="Kapasitas Riil / Bulan"
          value={`${fmt(capacity.total.month)} cct`}
          foot={`${capacity.days} hari kerja aktif`}
          tone="neutral"
        />
        <KpiTile
          label="Ramp-Up Loss / Hari"
          value={`${fmt(capacity.total.lossDay)} cct`}
          foot={`${fmt(capacity.total.lossDay * capacity.days)} cct / bulan`}
          tone={capacity.total.lossDay > 0 ? 'warn' : 'good'}
        />
      </div>

      {capacity.total.mp === 0 ? (
        <NoticeRow
          tone="warn"
          label="Data Produksi Kosong"
          text="Belum ada operator produksi aktif (Karyawan / Magang / HL) pada departemen stream Export atau HeDom di Database MP."
        />
      ) : null}

      {/* Stream Summary Comparison (Export vs HeDom) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {streams.map((st) => {
          const readinessPct = st.readiness * 100;
          return (
            <Panel
              key={st.name}
              title={`Stream ${st.name}`}
              subtitle={`${fmt(st.mp)} MP produksi · Effective ${fmtDec(st.effective, 1)} MP`}
            >
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3 text-xs border-b border-black/[0.06] pb-3">
                  <div>
                    <div className="text-[#6E6E73]">Cct / Jam</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#1D1D1F] mt-0.5">
                      {fmt(st.hour)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6E6E73]">Cct / Hari</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#007AFF] mt-0.5">
                      {fmt(st.day)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#6E6E73]">Cct / Bulan</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#1D1D1F] mt-0.5">
                      {fmt(st.month)}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[#515154]">
                      Readiness Kapasitas vs Nominal Penuh
                    </span>
                    <span className="font-mono font-semibold text-[#1D1D1F]">
                      {readinessPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full bg-black/[0.06] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#007AFF] rounded-full"
                      style={{ width: `${Math.min(100, readinessPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#6E6E73] mt-1.5 font-mono tabular-nums">
                    <span>Nominal: {fmt(st.nominalDay)} cct/hr</span>
                    <span className="text-[#B25000]">
                      Ramp Loss: -{fmt(st.lossDay)} cct/hr
                    </span>
                  </div>
                </div>
              </div>
            </Panel>
          );
        })}
      </div>

      {/* Per Process Detailed Breakdown */}
      <Panel
        title="Rincian Kapasitas per Proses Produksi"
        subtitle={`Linked ke Skill Ramp: ${config.settings.capacity.linkedToSkillRamp ? 'Aktif' : 'Non-aktif (100% nominal)'}`}
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73] text-left">
                <th className="py-2.5 px-3 font-semibold">Proses / Dept.</th>
                <th className="py-2.5 px-2.5 font-semibold">Stream</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">MP Prod</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Eff. MP</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Readiness</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Cct / Jam</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Cct / Hari</th>
                <th className="py-2.5 px-2.5 font-semibold text-right">Cct / Bulan</th>
                <th className="py-2.5 px-3 font-semibold text-right">Ramp Loss / Hr</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {capacity.processes.map((pr) => (
                <tr key={pr.name} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                  <td className="py-2 px-3 font-medium text-[#1D1D1F]">{pr.name}</td>
                  <td className="py-2 px-2.5 text-[#515154]">{pr.stream}</td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#1D1D1F]">
                    {fmt(pr.mp)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#007AFF]">
                    {fmtDec(pr.effective, 1)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#515154]">
                    {pct(pr.readiness)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#515154]">
                    {fmt(pr.hour)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-[#1D1D1F]">
                    {fmt(pr.day)}
                  </td>
                  <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#515154]">
                    {fmt(pr.month)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-[#B25000]">
                    -{fmt(pr.lossDay)}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-black/[0.1] bg-[#F5F5F7] font-semibold text-[#1D1D1F]">
                <td className="py-2.5 px-3">Total Kapasitas Produksi</td>
                <td className="py-2.5 px-2.5 text-[#6E6E73]">All</td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                  {fmt(capacity.total.mp)}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#007AFF]">
                  {fmtDec(capacity.total.effective, 1)}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                  {pct(capacity.total.readiness)}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                  {fmt(capacity.total.hour)}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                  {fmt(capacity.total.day)}
                </td>
                <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                  {fmt(capacity.total.month)}
                </td>
                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#B25000]">
                  -{fmt(capacity.total.lossDay)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
