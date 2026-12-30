import React, { useMemo, useState } from 'react';
import { MONTHS } from '../data/baseline';
import type {
  ComputedPeriod,
  EmployeeTenureSummary,
  PlantConfig,
  ReportingGroup,
} from '../types';
import {
  fmt,
  fmtDec,
  getProcessParam,
  n,
  operationalTotalRow,
  pct,
  periodCalc,
} from '../lib/analytics';
import { KpiTile, NoticeRow, Panel, type Tone } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  trailingPeriods: ComputedPeriod[];
  tenure: EmployeeTenureSummary;
}

const STATUS_SLICE_COLORS: Array<{
  key: 'karyawan' | 'magang' | 'hl' | 'pkl' | 'leader' | 'staff';
  label: string;
  color: string;
}> = [
  { key: 'karyawan', label: 'Karyawan', color: '#007AFF' },
  { key: 'magang', label: 'Magang', color: '#34C759' },
  { key: 'hl', label: 'HL', color: '#FF9500' },
  { key: 'pkl', label: 'PKL', color: '#AF52DE' },
  { key: 'leader', label: 'Leader', color: '#5AC8FA' },
  { key: 'staff', label: 'Staff', color: '#8E8E93' },
];

const GROUP_COLORS = {
  direct: '#007AFF',
  supporting: '#AF52DE',
  staffOffice: '#8E8E93',
};

function groupTextColor(group: ReportingGroup): string {
  if (group === 'Direct') return 'text-[#007AFF]';
  if (group === 'Supporting') return 'text-[#AF52DE]';
  if (group === 'Staff/Office') return 'text-[#6E6E73]';
  return 'text-[#8E8E93]';
}

export function ExecutiveOverviewView({
  config,
  selectedMonthKey,
  trailingPeriods,
  tenure,
}: Props) {
  const [groupFilter, setGroupFilter] = useState<'ALL' | ReportingGroup>('ALL');

  const [refYear, refMonth] = useMemo(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const now = new Date();
    return [y || now.getFullYear(), m || now.getMonth() + 1];
  }, [selectedMonthKey]);
  const monthLabel = `${MONTHS[(refMonth || 1) - 1] || 'Januari'} ${refYear}`;

  const currentPeriod =
    trailingPeriods[trailingPeriods.length - 1] || null;
  const prevPeriod =
    trailingPeriods.length >= 2
      ? trailingPeriods[trailingPeriods.length - 2]
      : null;

  const periodStats = useMemo(
    () =>
      trailingPeriods.map((p) => ({
        period: p,
        calc: periodCalc(config, p),
      })),
    [config, trailingPeriods]
  );

  const curCalc = useMemo(
    () => (currentPeriod ? periodCalc(config, currentPeriod) : null),
    [config, currentPeriod]
  );
  const prevCalc = useMemo(
    () => (prevPeriod ? periodCalc(config, prevPeriod) : null),
    [config, prevPeriod]
  );

  const momDelta =
    curCalc && prevCalc ? curCalc.total - prevCalc.total : null;
  const momPct =
    momDelta !== null && prevCalc && prevCalc.total > 0
      ? momDelta / prevCalc.total
      : null;

  const under6Threshold = n(config.settings.thresholdUnder6);
  const gapThreshold = n(config.settings.thresholdSkillGap);
  const under6PctNum = tenure.under6Ratio * 100;

  // Largest process movements vs previous month
  const movementsList = useMemo(() => {
    if (!currentPeriod || !prevPeriod) return [];
    const prevMap = new Map(
      prevPeriod.rows.map((r) => [r.process, operationalTotalRow(r)])
    );
    return currentPeriod.rows
      .map((r) => {
        const cur = operationalTotalRow(r);
        const prev = prevMap.get(r.process) || 0;
        return { name: r.process, cur, prev, delta: cur - prev };
      })
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.cur - a.cur)
      .slice(0, 8);
  }, [currentPeriod, prevPeriod]);

  const maxMovementAbs = useMemo(
    () => Math.max(1, ...movementsList.map((m) => Math.abs(m.delta))),
    [movementsList]
  );

  // Auto-generated Management Signals (matching original HTML logic)
  const signals = useMemo(() => {
    if (!curCalc) return [];
    const list: Array<{ tone: Tone; label: string; text: string }> = [];

    const groupDiff = Math.round((curCalc.groupedTotal - curCalc.total) * 100) / 100;
    if (Math.abs(groupDiff) < 0.001) {
      list.push({
        tone: 'good',
        label: 'Rekonsiliasi Grup OK',
        text: `Direct (${fmt(curCalc.direct)}) + Supporting (${fmt(curCalc.supporting)}) + Staff/Office (${fmt(curCalc.staffOffice)}) + Other (${fmt(curCalc.other)}) = Operational MP (${fmt(curCalc.total)}).`,
      });
    } else {
      list.push({
        tone: 'bad',
        label: 'Selisih Rekonsiliasi',
        text: `Terdeteksi selisih ${fmt(groupDiff)} MP antara total grup proses dan Operational MP. Periksa klasifikasi departemen.`,
      });
    }

    if (under6PctNum >= under6Threshold && tenure.eligibleCount > 0) {
      list.push({
        tone: 'warn',
        label: 'Risiko Tenure ≤6 Bulan',
        text: `Rasio tenaga kerja ≤6 bulan (${pct(tenure.under6Ratio)}) mencapai atau melebihi batas peringatan ${under6Threshold}%.`,
      });
    } else {
      list.push({
        tone: 'good',
        label: 'Rasio Tenure Stabil',
        text: `Rasio tenaga kerja ≤6 bulan (${pct(tenure.under6Ratio)}) berada di bawah batas peringatan ${under6Threshold}%.`,
      });
    }

    if (tenure.unassessedCount > 0) {
      list.push({
        tone: 'warn',
        label: 'Belum Asesmen Skill',
        text: `${fmt(tenure.unassessedCount)} dari ${fmt(tenure.eligibleCount)} MP skill-tracked belum memiliki nilai asesmen Skill Aktual.`,
      });
    }

    if (tenure.belowTargetCount > 0) {
      list.push({
        tone: 'bad',
        label: 'Gap Skill Di Bawah Target',
        text: `${fmt(tenure.belowTargetCount)} MP memiliki nilai skill aktual lebih dari ${gapThreshold} poin di bawah target ramp-up masa kerja.`,
      });
    } else if (tenure.eligibleCount > 0 && tenure.unassessedCount < tenure.eligibleCount) {
      list.push({
        tone: 'good',
        label: 'Kepatuhan Target Skill',
        text: `Seluruh MP yang sudah dinilai berada dalam toleransi target skill (gap ≤ ${gapThreshold} poin).`,
      });
    }

    return list;
  }, [curCalc, under6PctNum, under6Threshold, tenure, gapThreshold]);

  // Department detail rows
  const detailRows = useMemo(() => {
    if (!currentPeriod) return [];
    const prevMap = new Map(
      (prevPeriod ? prevPeriod.rows : []).map((r) => [
        r.process,
        operationalTotalRow(r),
      ])
    );
    return currentPeriod.rows
      .map((r) => {
        const total = operationalTotalRow(r);
        const group = getProcessParam(config, r.process).group;
        const delta = prevPeriod ? total - (prevMap.get(r.process) || 0) : null;
        return { row: r, group, total, delta };
      })
      .filter((item) => groupFilter === 'ALL' || item.group === groupFilter);
  }, [config, currentPeriod, prevPeriod, groupFilter]);

  const detailTotals = useMemo(() => {
    return detailRows.reduce(
      (acc, item) => {
        acc.manager += n(item.row.manager);
        acc.leader += n(item.row.leader);
        acc.staff += n(item.row.staff);
        acc.karyawan += n(item.row.karyawan);
        acc.magang += n(item.row.magang);
        acc.hl += n(item.row.hl);
        acc.pkl += n(item.row.pkl);
        acc.total += item.total;
        acc.delta += item.delta ?? 0;
        return acc;
      },
      {
        manager: 0,
        leader: 0,
        staff: 0,
        karyawan: 0,
        magang: 0,
        hl: 0,
        pkl: 0,
        total: 0,
        delta: 0,
      }
    );
  }, [detailRows]);

  // --- SVG Chart 1: Monthly Operational MP Trend ---
  const trendGeometry = useMemo(() => {
    const W = 540;
    const H = 220;
    const L = 44;
    const R = 20;
    const T = 24;
    const B = 32;
    const pw = W - L - R;
    const ph = H - T - B;
    const vals = periodStats.map((s) => s.calc.total);
    const rawMin = vals.length ? Math.min(...vals) : 0;
    const rawMax = vals.length ? Math.max(...vals) : 10;
    const pad = Math.max(5, Math.ceil((rawMax - rawMin) * 0.25));
    const min = Math.max(0, Math.floor((rawMin - pad) / 5) * 5);
    const max = Math.max(min + 10, Math.ceil((rawMax + pad) / 5) * 5);

    const xOf = (i: number) =>
      L + (vals.length <= 1 ? pw / 2 : (pw * i) / (vals.length - 1));
    const yOf = (v: number) => T + ((max - v) / (max - min)) * ph;

    const points = periodStats.map((s, i) => ({
      x: xOf(i),
      y: yOf(s.calc.total),
      val: s.calc.total,
      label: s.period.label,
    }));

    const linePath = points
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(T + ph).toFixed(1)} L ${points[0].x.toFixed(1)} ${(T + ph).toFixed(1)} Z`
        : '';

    const ticks = Array.from({ length: 5 }, (_, i) => {
      const val = max - ((max - min) * i) / 4;
      const y = T + (ph * i) / 4;
      return { val: Math.round(val), y };
    });

    return { W, H, L, R, T, B, ph, points, linePath, areaPath, ticks };
  }, [periodStats]);

  // --- SVG Chart 2: Process Group Trend (Direct / Supporting / Staff/Office) ---
  const groupGeometry = useMemo(() => {
    const W = 480;
    const H = 220;
    const L = 42;
    const R = 16;
    const T = 24;
    const B = 32;
    const pw = W - L - R;
    const ph = H - T - B;
    const allVals = periodStats.flatMap((s) => [
      s.calc.direct,
      s.calc.supporting,
      s.calc.staffOffice,
    ]);
    const rawMax = Math.max(5, ...allVals);
    const step = rawMax <= 20 ? 5 : rawMax <= 100 ? 20 : 50;
    const max = Math.ceil((rawMax * 1.15) / step) * step;

    const slotW = periodStats.length ? pw / periodStats.length : pw;
    const barW = Math.min(16, Math.max(7, slotW * 0.2));
    const gap = Math.min(3, barW * 0.2);

    const groups = periodStats.map((s, i) => {
      const cx = L + slotW * i + slotW / 2;
      const bars = [
        { key: 'direct', val: s.calc.direct, color: GROUP_COLORS.direct },
        { key: 'supporting', val: s.calc.supporting, color: GROUP_COLORS.supporting },
        { key: 'staffOffice', val: s.calc.staffOffice, color: GROUP_COLORS.staffOffice },
      ].map((b, j) => {
        const bh = max ? (b.val / max) * ph : 0;
        const x = cx + (j - 1) * (barW + gap) - barW / 2;
        const y = T + ph - bh;
        return { ...b, x, y, h: bh, w: barW };
      });
      return { cx, label: s.period.label, bars };
    });

    const ticks = Array.from({ length: 5 }, (_, i) => {
      const val = max - (max * i) / 4;
      const y = T + (ph * i) / 4;
      return { val: Math.round(val), y };
    });

    return { W, H, L, R, T, B, ph, groups, ticks };
  }, [periodStats]);

  // --- SVG Chart 3: Status Composition Donut ---
  const compositionSlices = useMemo(() => {
    if (!curCalc) return [];
    const total = STATUS_SLICE_COLORS.reduce((s, item) => s + curCalc[item.key], 0);
    const radius = 58;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    return STATUS_SLICE_COLORS.map((item) => {
      const count = curCalc[item.key];
      const frac = total > 0 ? count / total : 0;
      const dash = frac * circumference;
      const slice = {
        ...item,
        count,
        share: frac,
        dash,
        offset,
        circumference,
        radius,
      };
      offset += dash;
      return slice;
    });
  }, [curCalc]);

  const trendRangeText =
    trailingPeriods.length >= 2
      ? `${trailingPeriods[0].label} – ${trailingPeriods[trailingPeriods.length - 1].label}`
      : currentPeriod?.label || monthLabel;

  if (!currentPeriod || !curCalc) {
    return (
      <div className="mac-window-card p-10 text-center text-sm text-[#6E6E73]">
        Belum ada data Database MP untuk menampilkan Executive Overview.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[#007AFF]">
            Executive &amp; Manager · {monthLabel}
          </div>
          <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
            Executive Manpower Snapshot
          </h1>
          <p className="text-xs text-[#6E6E73] mt-1">
            Ringkasan operasional plant dari Database MP (Manager dikecualikan dari Operational MP) · Tren 6 bulan, komposisi status, pergerakan departemen, dan sinyal manajemen.
          </p>
        </div>
        <div className="text-xs text-[#6E6E73] whitespace-nowrap">
          Sumber: <strong className="text-[#1D1D1F] font-medium">{currentPeriod.source}</strong> ·{' '}
          Manager aktif: <span className="font-mono font-semibold text-[#1D1D1F]">{fmt(curCalc.manager)}</span>
        </div>
      </div>

      {/* 8 Executive KPI Tiles (2 rows x 4 cols on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Operational MP"
          value={fmt(curCalc.total)}
          foot="Manager dikecualikan (Total Operasional)"
          tone="neutral"
        />
        <KpiTile
          label="Manpower Change (MoM)"
          value={
            momDelta === null
              ? '—'
              : `${momDelta > 0 ? '+' : ''}${fmt(momDelta)}`
          }
          foot={
            prevPeriod && momPct !== null
              ? `${momDelta && momDelta > 0 ? '+' : ''}${(momPct * 100)
                  .toFixed(1)
                  .replace('.', ',')}% vs ${prevPeriod.label}`
              : 'Belum ada data bulan sebelumnya'
          }
          tone={
            momDelta === null
              ? 'neutral'
              : momDelta > 0
                ? 'good'
                : momDelta < 0
                  ? 'bad'
                  : 'neutral'
          }
        />
        <KpiTile
          label="Direct Production"
          value={fmt(curCalc.direct)}
          foot={`${pct(curCalc.total ? curCalc.direct / curCalc.total : 0)} dari Operational MP`}
          tone="neutral"
        />
        <KpiTile
          label="Supporting Process"
          value={fmt(curCalc.supporting)}
          foot={`${pct(curCalc.total ? curCalc.supporting / curCalc.total : 0)} · Berbasis grup proses`}
          tone="neutral"
        />
        <KpiTile
          label="Staff / Office Process"
          value={fmt(curCalc.staffOffice)}
          foot={`${pct(curCalc.total ? curCalc.staffOffice / curCalc.total : 0)} · Berbasis grup proses`}
          tone="neutral"
        />
        <KpiTile
          label="Non-Core MP"
          value={fmt(curCalc.nonCore)}
          foot={`Flexible + Training (${pct(curCalc.total ? curCalc.nonCore / curCalc.total : 0)})`}
          tone="neutral"
        />
        <KpiTile
          label="Tenure ≤ 6 Bulan"
          value={fmt(tenure.under6Count)}
          foot={`${pct(tenure.under6Ratio)} dari skill-eligible MP`}
          tone={
            tenure.eligibleCount > 0 && under6PctNum >= under6Threshold
              ? 'warn'
              : 'good'
          }
        />
        <KpiTile
          label="Skill-Adjusted MP"
          value={fmtDec(tenure.effectiveMp, 1)}
          foot={`Readiness rata-rata ${pct(tenure.avgReadiness)}`}
          tone={tenure.avgReadiness >= 0.8 ? 'good' : 'warn'}
        />
      </div>

      {/* Row 2: Monthly Operational MP Trend + Process Group Trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <Panel
            title="Monthly Operational MP Trend"
            subtitle={trendRangeText}
          >
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${trendGeometry.W} ${trendGeometry.H}`}
                className="w-full h-[220px] min-w-[360px]"
                role="img"
                aria-label="Grafik tren bulanan Operational MP"
              >
                <defs>
                  <linearGradient id="ovTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#007AFF" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#007AFF" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {trendGeometry.ticks.map((tk, i) => (
                  <g key={i}>
                    <line
                      x1={trendGeometry.L}
                      y1={tk.y}
                      x2={trendGeometry.W - trendGeometry.R}
                      y2={tk.y}
                      stroke="rgba(0,0,0,0.07)"
                      strokeWidth="1"
                    />
                    <text
                      x={trendGeometry.L - 8}
                      y={tk.y + 3.5}
                      textAnchor="end"
                      className="fill-[#8E8E93] text-[10px] font-mono"
                    >
                      {fmt(tk.val)}
                    </text>
                  </g>
                ))}

                {trendGeometry.areaPath ? (
                  <path d={trendGeometry.areaPath} fill="url(#ovTrendFill)" />
                ) : null}

                {trendGeometry.linePath ? (
                  <path
                    d={trendGeometry.linePath}
                    fill="none"
                    stroke="#007AFF"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}

                {trendGeometry.points.map((pt, i) => (
                  <g key={i}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="3.8"
                      fill="#FFFFFF"
                      stroke="#007AFF"
                      strokeWidth="2.2"
                    />
                    <text
                      x={pt.x}
                      y={pt.y - 9}
                      textAnchor="middle"
                      className="fill-[#1D1D1F] text-[10px] font-mono font-semibold"
                    >
                      {fmt(pt.val)}
                    </text>
                    <text
                      x={pt.x}
                      y={trendGeometry.H - 10}
                      textAnchor="middle"
                      className="fill-[#6E6E73] text-[10px]"
                    >
                      {pt.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-5">
          <Panel
            title="Process Group Trend"
            subtitle="Klasifikasi sama dengan Department Detail"
            action={
              <div className="flex items-center gap-3 text-[11px] text-[#515154]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#007AFF]" />
                  Direct
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#AF52DE]" />
                  Support
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-[#8E8E93]" />
                  Office
                </span>
              </div>
            }
          >
            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${groupGeometry.W} ${groupGeometry.H}`}
                className="w-full h-[220px] min-w-[320px]"
                role="img"
                aria-label="Grafik tren Process Group"
              >
                {groupGeometry.ticks.map((tk, i) => (
                  <g key={i}>
                    <line
                      x1={groupGeometry.L}
                      y1={tk.y}
                      x2={groupGeometry.W - groupGeometry.R}
                      y2={tk.y}
                      stroke="#E2E8F0"
                      strokeWidth="1"
                    />
                    <text
                      x={groupGeometry.L - 7}
                      y={tk.y + 3.5}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {fmt(tk.val)}
                    </text>
                  </g>
                ))}

                {groupGeometry.groups.map((grp, i) => (
                  <g key={i}>
                    {grp.bars.map((b) => (
                      <rect
                        key={b.key}
                        x={b.x}
                        y={b.y}
                        width={b.w}
                        height={Math.max(0, b.h)}
                        rx="1.5"
                        fill={b.color}
                      >
                        <title>{`${grp.label} · ${b.key}: ${fmt(b.val)} MP`}</title>
                      </rect>
                    ))}
                    <text
                      x={grp.cx}
                      y={groupGeometry.H - 10}
                      textAnchor="middle"
                      className="fill-slate-500 text-[10px]"
                    >
                      {grp.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </Panel>
        </div>
      </div>

      {/* Row 3: Status Composition + Largest Process Movement + Management Signals */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Status Composition */}
        <Panel
          title="Status Composition"
          subtitle={`Periode ${monthLabel}`}
        >
          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-5">
            <div className="relative w-36 h-36 shrink-0">
              <svg viewBox="0 0 148 148" className="w-full h-full -rotate-90">
                <circle
                  cx="74"
                  cy="74"
                  r="58"
                  fill="none"
                  stroke="#F1F5F9"
                  strokeWidth="18"
                />
                {compositionSlices.map((s) =>
                  s.count > 0 ? (
                    <circle
                      key={s.key}
                      cx="74"
                      cy="74"
                      r={s.radius}
                      fill="none"
                      stroke={s.color}
                      strokeWidth="18"
                      strokeDasharray={`${s.dash} ${s.circumference - s.dash}`}
                      strokeDashoffset={-s.offset}
                    >
                      <title>{`${s.label}: ${fmt(s.count)} MP (${pct(s.share)})`}</title>
                    </circle>
                  ) : null
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 leading-none">
                  {fmt(curCalc.total)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1">
                  Operational MP
                </span>
              </div>
            </div>

            <div className="flex-1 w-full divide-y divide-slate-100 text-xs">
              {compositionSlices.map((s) => (
                <div
                  key={s.key}
                  className="flex items-center justify-between py-1.5"
                >
                  <span className="inline-flex items-center gap-2 text-slate-700">
                    <span
                      className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                      style={{ backgroundColor: s.color }}
                    />
                    {s.label}
                  </span>
                  <span className="font-mono tabular-nums text-slate-900 font-semibold">
                    {fmt(s.count)}{' '}
                    <span className="text-slate-400 font-normal">
                      ({pct(s.share)})
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        {/* Largest Process Movement */}
        <Panel
          title="Largest Process Movement"
          subtitle={prevPeriod ? `vs ${prevPeriod.label}` : 'Perbandingan bulanan'}
        >
          {movementsList.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Belum ada data bulan pembanding.
            </div>
          ) : (
            <div className="space-y-2.5">
              {movementsList.map((m) => {
                const widthPct = (Math.abs(m.delta) / maxMovementAbs) * 100;
                const barColor =
                  m.delta > 0
                    ? 'bg-[#34C759]'
                    : m.delta < 0
                      ? 'bg-[#FF3B30]'
                      : 'bg-black/15';
                const txtColor =
                  m.delta > 0
                    ? 'text-[#1D8348]'
                    : m.delta < 0
                      ? 'text-[#D70015]'
                      : 'text-[#8E8E93]';
                return (
                  <div
                    key={m.name}
                    className="grid grid-cols-[110px_1fr_44px] items-center gap-2.5 text-xs"
                  >
                    <div className="truncate font-medium text-[#1D1D1F]" title={m.name}>
                      {m.name}
                    </div>
                    <div className="h-2 bg-black/[0.06] rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    <div
                      className={`text-right font-mono tabular-nums font-semibold ${txtColor}`}
                    >
                      {m.delta > 0 ? `+${fmt(m.delta)}` : fmt(m.delta)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* Management Signals */}
        <Panel
          title="Management Signals"
          subtitle="Dihasilkan otomatis dari Database MP"
        >
          <div className="space-y-2.5">
            {signals.map((sig, idx) => (
              <NoticeRow
                key={idx}
                tone={sig.tone}
                label={sig.label}
                text={sig.text}
              />
            ))}
          </div>
        </Panel>
      </div>

      {/* Row 4: Department Detail Table */}
      <Panel
        title="Department Detail"
        subtitle={`${monthLabel} · Breakdown status per departemen, porsi (%), dan perubahan MoM`}
        action={
          <div className="mac-segmented">
            {(['ALL', 'Direct', 'Supporting', 'Staff/Office'] as const).map(
              (grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setGroupFilter(grp)}
                  className={`mac-segmented-btn ${
                    groupFilter === grp ? 'mac-segmented-btn-active' : ''
                  }`}
                >
                  {grp === 'ALL' ? 'Semua' : grp}
                </button>
              )
            )}
          </div>
        }
      >
        <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73]">
                <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                  Process
                </th>
                <th className="text-left font-semibold px-3 py-2.5 whitespace-nowrap">
                  Group
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Mgr
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Leader
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Staff
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Karyawan
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Magang
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  HL
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  PKL
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">
                  Total
                </th>
                <th className="text-right font-semibold px-2.5 py-2.5 whitespace-nowrap">
                  Share
                </th>
                <th className="text-right font-semibold px-3 py-2.5 whitespace-nowrap">
                  Change
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05]">
              {detailRows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-8 text-center text-[#8E8E93]">
                    Tidak ada departemen pada grup yang dipilih.
                  </td>
                </tr>
              ) : (
                detailRows.map(({ row, group, total, delta }) => {
                  const share = curCalc.total ? total / curCalc.total : 0;
                  const deltaColor =
                    delta === null || delta === 0
                      ? 'text-[#8E8E93]'
                      : delta > 0
                        ? 'text-[#1D8348]'
                        : 'text-[#D70015]';
                  return (
                    <tr key={row.process} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                      <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                        {row.process}
                      </td>
                      <td
                        className={`px-3 py-2 font-medium whitespace-nowrap ${groupTextColor(
                          group
                        )}`}
                      >
                        {group}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#6E6E73]">
                        {fmt(row.manager)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {fmt(row.leader)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {fmt(row.staff)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#1D1D1F]">
                        {fmt(row.karyawan)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {fmt(row.magang)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {fmt(row.hl)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {fmt(row.pkl)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-bold text-[#1D1D1F]">
                        {fmt(total)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[#515154]">
                        {pct(share)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${deltaColor}`}
                      >
                        {delta === null
                          ? '—'
                          : delta > 0
                            ? `+${fmt(delta)}`
                            : fmt(delta)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {detailRows.length > 0 ? (
              <tfoot>
                <tr className="bg-[#F5F5F7] border-t border-black/[0.1] font-bold text-[#1D1D1F]">
                  <td className="px-3 py-2.5" colSpan={2}>
                    TOTAL ({groupFilter === 'ALL' ? 'All Operational' : groupFilter})
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums text-[#6E6E73]">
                    {fmt(detailTotals.manager)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.leader)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.staff)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.karyawan)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.magang)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.hl)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {fmt(detailTotals.pkl)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#007AFF]">
                    {fmt(detailTotals.total)}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-mono tabular-nums">
                    {pct(curCalc.total ? detailTotals.total / curCalc.total : 0)}
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                      detailTotals.delta > 0
                        ? 'text-[#1D8348]'
                        : detailTotals.delta < 0
                          ? 'text-[#D70015]'
                          : 'text-[#6E6E73]'
                    }`}
                  >
                    {prevPeriod
                      ? detailTotals.delta > 0
                        ? `+${fmt(detailTotals.delta)}`
                        : fmt(detailTotals.delta)
                      : '—'}
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Panel>
    </div>
  );
}
