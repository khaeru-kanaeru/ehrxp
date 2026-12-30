import {
  DEFAULT_PROCESSES,
  DEFAULT_SETTINGS,
  MONTHS,
  STATUS_KEYS,
  isInMove,
} from '../data/baseline';
import type {
  AlignmentMetrics,
  CapacityAnalysis,
  ComputedCohortRow,
  ComputedPeriod,
  ManpowerMovement,
  MovementCostBreakdown,
  PeriodBaseline,
  PeriodCalc,
  PeriodRow,
  PlantConfig,
  ProcessConfig,
  SalaryStatusRow,
  SalaryStructureMetrics,
  SkillBand,
  StatusKey,
  StreamCapacity,
  TenureCohort,
  TenureMetrics,
  WhatIfProjectionMonth,
  WhatIfScenario,
  WorkforceCostMetrics,
} from '../types';

export function n(x: unknown): number {
  const v = Number(x);
  return Number.isFinite(v) ? v : 0;
}

export function fmt(x: number): string {
  return Math.round(n(x)).toLocaleString('id-ID');
}

export function fmtDec(x: number, digits = 1): string {
  return n(x).toLocaleString('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function pct(x: number, d = 1): string {
  return `${(100 * n(x)).toFixed(d).replace('.', ',')}%`;
}

export function fmtRp(x: number): string {
  return `Rp ${Math.round(n(x)).toLocaleString('id-ID')}`;
}

export function fmtRpCompact(x: number): string {
  const val = n(x);
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `Rp ${(val / 1_000_000_000).toFixed(2).replace('.', ',')} M`;
  }
  if (abs >= 1_000_000) {
    return `Rp ${(val / 1_000_000).toFixed(1).replace('.', ',')} Jt`;
  }
  return fmtRp(val);
}

export function makePeriodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

export function fromMonthIndex(idx: number): { year: number; month: number } {
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  return { year, month };
}

export function monthDiff(y1: number, m1: number, y2: number, m2: number): number {
  return monthIndex(y2, m2) - monthIndex(y1, m1);
}

export function periodLabel(year: number, month: number): string {
  const m = MONTHS[month - 1] || 'Jan';
  return `${m.slice(0, 3)} ${year}`;
}

export function fullPeriodLabel(year: number, month: number): string {
  const m = MONTHS[month - 1] || 'Januari';
  return `${m} ${year}`;
}

export function operationalTotalRow(r: PeriodRow): number {
  return (
    n(r.leader) +
    n(r.staff) +
    n(r.karyawan) +
    n(r.magang) +
    n(r.hl) +
    n(r.pkl)
  );
}

export function blankRow(processName: string): PeriodRow {
  return {
    process: processName,
    manager: 0,
    leader: 0,
    staff: 0,
    karyawan: 0,
    magang: 0,
    hl: 0,
    pkl: 0,
    remarks: '',
  };
}

export function getProcessParam(
  config: PlantConfig,
  processName: string
): ProcessConfig {
  const found = (config.processes || DEFAULT_PROCESSES).find(
    (p) => p.name.toLowerCase() === processName.toLowerCase()
  );
  if (found) return found;
  return {
    id: `proc_${processName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    name: processName,
    group: 'Other',
    capacityStream: 'None',
    criticality: 3,
    active: true,
  };
}

export function getStatusParam(config: PlantConfig, k: StatusKey) {
  return config.settings.status[k] || DEFAULT_SETTINGS.status[k];
}

export function getOrderedProcessNames(
  config: PlantConfig,
  extraRows?: PeriodRow[]
): string[] {
  const list = (config.processes || DEFAULT_PROCESSES)
    .filter((p) => p.active !== false)
    .map((p) => p.name);
  const seen = new Set(list.map((s) => s.toLowerCase()));
  if (extraRows) {
    extraRows.forEach((r) => {
      if (!seen.has(r.process.toLowerCase())) {
        list.push(r.process);
        seen.add(r.process.toLowerCase());
      }
    });
  }
  return list;
}

/**
 * Reconstructs continuous monthly periods from Baselines + Event-Driven In/Out Ledger.
 * - Any month with an explicit PeriodBaseline uses that anchor snapshot.
 * - Any month WITHOUT a baseline (e.g. months after latest baseline, or from 0 if no baseline)
 *   is automatically computed as: Previous Month Closing + Sum(In Movements) - Sum(Out Movements).
 * - Guarantees seamless month-to-month continuity with zero gaps.
 */
export function computePeriods(
  config: PlantConfig,
  baselines: PeriodBaseline[],
  movements: ManpowerMovement[]
): ComputedPeriod[] {
  const baseMap = new Map<string, PeriodBaseline>();
  baselines.forEach((b) => baseMap.set(b.periodKey, b));

  const moveByPeriod = new Map<string, ManpowerMovement[]>();
  movements.forEach((m) => {
    const arr = moveByPeriod.get(m.periodKey) || [];
    arr.push(m);
    moveByPeriod.set(m.periodKey, arr);
  });

  const indices: number[] = [];
  baselines.forEach((b) => indices.push(monthIndex(b.year, b.month)));
  movements.forEach((m) => indices.push(monthIndex(m.year, m.month)));

  if (indices.length === 0) {
    return [];
  }

  const minIdx = Math.min(...indices);
  const maxIdx = Math.max(...indices);
  const processNames = getOrderedProcessNames(config);

  const result: ComputedPeriod[] = [];
  let prevRowsMap = new Map<string, PeriodRow>();

  for (let idx = minIdx; idx <= maxIdx; idx++) {
    const { year, month } = fromMonthIndex(idx);
    const periodKey = makePeriodKey(year, month);
    const baseline = baseMap.get(periodKey);
    const periodMoves = moveByPeriod.get(periodKey) || [];

    // Collect all known process names for this period
    const names = [...processNames];
    const nameSet = new Set(names.map((x) => x.toLowerCase()));
    const addName = (pName: string) => {
      if (!nameSet.has(pName.toLowerCase())) {
        names.push(pName);
        nameSet.add(pName.toLowerCase());
      }
    };
    prevRowsMap.forEach((r) => addName(r.process));
    baseline?.rows.forEach((r) => addName(r.process));
    periodMoves.forEach((m) => addName(m.process));

    if (baseline) {
      const baseRowMap = new Map(
        baseline.rows.map((r) => [r.process.toLowerCase(), r])
      );
      const rows: PeriodRow[] = names.map((procName) => {
        const found = baseRowMap.get(procName.toLowerCase());
        return found ? { ...found, process: procName } : blankRow(procName);
      });
      result.push({
        periodKey,
        year,
        month,
        label: baseline.label || periodLabel(year, month),
        source: baseline.source || 'Baseline Snapshot',
        isLedgerComputed: false,
        hasBaseline: true,
        rows,
      });
      prevRowsMap = new Map(rows.map((r) => [r.process.toLowerCase(), { ...r }]));
    } else {
      // Event-driven auto-computed period: Opening + In - Out
      const nextMap = new Map<string, PeriodRow>();
      names.forEach((procName) => {
        const prev = prevRowsMap.get(procName.toLowerCase());
        nextMap.set(
          procName.toLowerCase(),
          prev ? { ...prev, process: procName, remarks: '' } : blankRow(procName)
        );
      });

      const remarksByProc = new Map<string, string[]>();
      periodMoves.forEach((m) => {
        const key = m.process.toLowerCase();
        const row = nextMap.get(key) || blankRow(m.process);
        const delta = isInMove(m.type) ? n(m.qty) : -n(m.qty);
        row[m.status] = Math.max(0, n(row[m.status]) + delta);
        nextMap.set(key, row);

        if (m.notes) {
          const list = remarksByProc.get(key) || [];
          list.push(m.notes);
          remarksByProc.set(key, list);
        }
      });

      const rows: PeriodRow[] = names.map((procName) => {
        const key = procName.toLowerCase();
        const row = nextMap.get(key) || blankRow(procName);
        const notes = remarksByProc.get(key);
        if (notes && notes.length > 0) {
          row.remarks = notes.slice(0, 2).join('; ');
        }
        return row;
      });

      result.push({
        periodKey,
        year,
        month,
        label: periodLabel(year, month),
        source:
          periodMoves.length > 0
            ? `Auto-Ledger (${periodMoves.length} transaksi In/Out)`
            : 'Auto-Ledger (Carry Forward)',
        isLedgerComputed: true,
        hasBaseline: false,
        rows,
      });
      prevRowsMap = new Map(rows.map((r) => [r.process.toLowerCase(), { ...r }]));
    }
  }

  return result;
}

export function periodCalc(config: PlantConfig, p: ComputedPeriod): PeriodCalc {
  const c: PeriodCalc = {
    total: 0,
    manager: 0,
    direct: 0,
    supporting: 0,
    staffOffice: 0,
    other: 0,
    nonCore: 0,
    groupedTotal: 0,
    leader: 0,
    staff: 0,
    karyawan: 0,
    magang: 0,
    hl: 0,
    pkl: 0,
  };

  p.rows.forEach((r) => {
    STATUS_KEYS.forEach((k) => {
      c[k] += n(r[k]);
    });
    const rowTotal = operationalTotalRow(r);
    c.total += rowTotal;

    const pg = getProcessParam(config, r.process).group;
    if (pg === 'Direct') c.direct += rowTotal;
    else if (pg === 'Supporting') c.supporting += rowTotal;
    else if (pg === 'Staff/Office') c.staffOffice += rowTotal;
    else c.other += rowTotal;

    (['leader', 'staff', 'karyawan', 'magang', 'hl', 'pkl'] as StatusKey[]).forEach(
      (k) => {
        if (getStatusParam(config, k).employment !== 'Core') {
          c.nonCore += n(r[k]);
        }
      }
    );
  });

  c.groupedTotal = c.direct + c.supporting + c.staffOffice + c.other;
  return c;
}

export function bandForTenure(config: PlantConfig, tenure: number): SkillBand {
  const bands = (config.settings.skillBands || DEFAULT_SETTINGS.skillBands)
    .slice()
    .sort((a, b) => n(a.min) - n(b.min));
  return (
    bands.find((b) => tenure >= n(b.min) && tenure <= n(b.max)) ||
    bands[bands.length - 1]
  );
}

/**
 * Anti-Double-Count Cohort Engine:
 * 1. Explicit stored cohorts (`movement_in` and `manual`) always take priority.
 * 2. Historical `auto_estimate` cohorts are ONLY derived from consecutive Baseline snapshots
 *    and are AUTOMATICALLY SUPPRESSED for any `(year, month, process, status)` slot that
 *    already has an explicit `movement_in` cohort or movement hire record.
 */
export function buildCohortsAsOf(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[],
  asOfPeriod: ComputedPeriod
): { rows: ComputedCohortRow[]; suppressedAutoCount: number } {
  const asOfIdx = monthIndex(asOfPeriod.year, asOfPeriod.month);

  // Track slots covered by actual movement_in records to prevent double-counting
  const coveredSlots = new Set<string>();
  movements.forEach((m) => {
    if (m.type === 'growth_hire' || m.type === 'replacement_hire') {
      coveredSlots.add(
        `${m.year}|${m.month}|${m.process.toLowerCase()}|${m.status}`
      );
    }
  });
  storedCohorts.forEach((c) => {
    if (c.source === 'movement_in') {
      coveredSlots.add(
        `${c.joinYear}|${c.joinMonth}|${c.process.toLowerCase()}|${c.status}`
      );
    }
  });

  // Map stored overrides for historical auto-cohorts
  const autoOverrides = new Map<string, TenureCohort>();
  storedCohorts.forEach((c) => {
    if (c.source === 'auto_override' && c.autoRefId) {
      autoOverrides.set(c.autoRefId, c);
    }
  });

  const combined: ComputedCohortRow[] = [];
  let suppressedAutoCount = 0;

  // A. Explicit stored cohorts (movement_in + manual)
  storedCohorts
    .filter((c) => c.source !== 'auto_override')
    .forEach((c) => {
      if (monthIndex(c.joinYear, c.joinMonth) > asOfIdx) return;
      if (!getStatusParam(config, c.status).skillTrack) return;

      const tenure = Math.max(
        0,
        monthDiff(c.joinYear, c.joinMonth, asOfPeriod.year, asOfPeriod.month)
      );
      const b = bandForTenure(config, tenure);
      const target = n(b.target);
      const active = Math.max(0, n(c.adjustedActive));
      const actualSkill = c.actualSkill >= 0 ? n(c.actualSkill) : null;

      combined.push({
        id: c.id,
        docId: c.id,
        sourceType: c.source === 'movement_in' ? 'movement_in' : 'manual',
        sourceLabel:
          c.source === 'movement_in' ? 'In/Out Actual' : 'Manual Input',
        movementId: c.movementId || '',
        autoRefId: '',
        joinDate: c.joinDate,
        joinYear: c.joinYear,
        joinMonth: c.joinMonth,
        process: c.process,
        status: c.status,
        batchLabel: c.batchLabel || '',
        initialCount: n(c.initialCount),
        active,
        activeCapped: active,
        tenure,
        band: b.label,
        target,
        actualSkill,
        gap: actualSkill === null ? null : target - actualSkill,
        effective: (active * target) / 100,
        effectiveCapped: (active * target) / 100,
        notes: c.notes || '',
      });
    });

  // B. Historical Auto-Estimated cohorts ONLY for consecutive Baseline periods
  for (let i = 1; i < periods.length; i++) {
    const prev = periods[i - 1];
    const cur = periods[i];
    if (!cur.hasBaseline) continue; // Ledger-computed months already use exact movement_in cohorts!
    if (monthIndex(cur.year, cur.month) > asOfIdx) continue;

    const pm = new Map(prev.rows.map((r) => [r.process.toLowerCase(), r]));
    cur.rows.forEach((r) => {
      const pr = pm.get(r.process.toLowerCase());
      STATUS_KEYS.forEach((k) => {
        if (!getStatusParam(config, k).skillTrack) return;
        const delta = n(r[k]) - n(pr ? pr[k] : 0);
        if (delta <= 0) return;

        const slotKey = `${cur.year}|${cur.month}|${r.process.toLowerCase()}|${k}`;
        if (coveredSlots.has(slotKey)) {
          suppressedAutoCount += delta;
          return;
        }

        const autoRefId = `AUTO|${cur.year}|${cur.month}|${r.process}|${k}`;
        const override = autoOverrides.get(autoRefId);
        const tenure = Math.max(
          0,
          monthDiff(cur.year, cur.month, asOfPeriod.year, asOfPeriod.month)
        );
        const b = bandForTenure(config, tenure);
        const target = n(b.target);
        const active = override ? Math.max(0, n(override.adjustedActive)) : delta;
        const actualSkill =
          override && override.actualSkill >= 0 ? n(override.actualSkill) : null;

        combined.push({
          id: autoRefId,
          docId: override ? override.id : null,
          sourceType: 'auto_estimate',
          sourceLabel: 'Baseline Estimate',
          movementId: '',
          autoRefId,
          joinDate: `${cur.year}-${String(cur.month).padStart(2, '0')}-01`,
          joinYear: cur.year,
          joinMonth: cur.month,
          process: r.process,
          status: k,
          batchLabel: override?.batchLabel || '',
          initialCount: delta,
          active,
          activeCapped: active,
          tenure,
          band: b.label,
          target,
          actualSkill,
          gap: actualSkill === null ? null : target - actualSkill,
          effective: (active * target) / 100,
          effectiveCapped: (active * target) / 100,
          notes: override?.notes || '',
        });
      });
    });
  }

  // Conservative cap: cohort active count cannot exceed current headcount in same process/status
  const currentHeadcount = new Map<string, number>();
  asOfPeriod.rows.forEach((r) => {
    STATUS_KEYS.forEach((k) => {
      currentHeadcount.set(`${r.process.toLowerCase()}|${k}`, n(r[k]));
    });
  });

  const byGroup = new Map<string, ComputedCohortRow[]>();
  combined.forEach((row) => {
    const key = `${row.process.toLowerCase()}|${row.status}`;
    const arr = byGroup.get(key) || [];
    arr.push(row);
    byGroup.set(key, arr);
  });

  byGroup.forEach((arr, key) => {
    const cap = currentHeadcount.get(key) || 0;
    const total = arr.reduce((s, x) => s + n(x.active), 0);
    if (total > cap && total > 0) {
      const factor = cap / total;
      arr.forEach((x) => {
        x.activeCapped = n(x.active) * factor;
        x.effectiveCapped = (x.activeCapped * x.target) / 100;
      });
    } else {
      arr.forEach((x) => {
        x.activeCapped = n(x.active);
        x.effectiveCapped = (x.activeCapped * x.target) / 100;
      });
    }
  });

  return { rows: combined, suppressedAutoCount };
}

export function computeTenureMetrics(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[],
  p: ComputedPeriod
): TenureMetrics {
  const { rows, suppressedAutoCount } = buildCohortsAsOf(
    config,
    periods,
    movements,
    storedCohorts,
    p
  );

  let eligible = 0;
  p.rows.forEach((r) => {
    STATUS_KEYS.forEach((k) => {
      if (getStatusParam(config, k).skillTrack) {
        eligible += n(r[k]);
      }
    });
  });

  const under6 = rows
    .filter((x) => x.tenure <= 5)
    .reduce((s, x) => s + x.activeCapped, 0);
  const b01 = rows
    .filter((x) => x.tenure <= 1)
    .reduce((s, x) => s + x.activeCapped, 0);
  const b23 = rows
    .filter((x) => x.tenure >= 2 && x.tenure <= 3)
    .reduce((s, x) => s + x.activeCapped, 0);
  const b45 = rows
    .filter((x) => x.tenure >= 4 && x.tenure <= 5)
    .reduce((s, x) => s + x.activeCapped, 0);

  const trackedTotal = rows.reduce((s, x) => s + x.activeCapped, 0);
  const trackedEff = rows.reduce((s, x) => s + x.effectiveCapped, 0);
  const matureBand = bandForTenure(config, 999);
  const matureResidual = Math.max(0, eligible - trackedTotal);
  const unifiedSkillEff =
    trackedEff + (matureResidual * n(matureBand.target)) / 100;

  const known = rows.filter((x) => x.actualSkill !== null);
  const below = known
    .filter(
      (x) => (x.gap ?? 0) > n(config.settings.thresholdSkillGap)
    )
    .reduce((s, x) => s + x.activeCapped, 0);
  const unknown = rows
    .filter((x) => x.actualSkill === null)
    .reduce((s, x) => s + x.activeCapped, 0);

  return {
    rows,
    eligible,
    under6,
    b01,
    b23,
    b45,
    trackedEff,
    unifiedSkillEff,
    matureResidual,
    below,
    unknown,
    under6Ratio: eligible ? under6 / eligible : 0,
    suppressedAutoCount,
  };
}

export function getWorkingDays(config: PlantConfig, periodKey: string): number {
  if (
    config.capacityDays &&
    config.capacityDays[periodKey] !== undefined
  ) {
    return n(config.capacityDays[periodKey]);
  }
  return n(config.settings.capacity.defaultWorkingDays || 20);
}

export function computeCapacityAnalysis(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[],
  p: ComputedPeriod
): CapacityAnalysis {
  const cfg = config.settings.capacity || DEFAULT_SETTINGS.capacity;
  const rate = n(cfg.ratePerHour);
  const hours = n(cfg.hoursPerDay);
  const days = getWorkingDays(config, p.periodKey);

  const { rows: allCohorts } = buildCohortsAsOf(
    config,
    periods,
    movements,
    storedCohorts,
    p
  );

  const cohorts = allCohorts.filter((r) => {
    const stream = getProcessParam(config, r.process).capacityStream || 'None';
    return stream !== 'None' && getStatusParam(config, r.status).capacityEligible;
  });

  const byGroup = new Map<string, ComputedCohortRow[]>();
  cohorts.forEach((r) => {
    const key = `${r.process.toLowerCase()}|${r.status}`;
    const arr = byGroup.get(key) || [];
    arr.push(r);
    byGroup.set(key, arr);
  });

  const initStream = (name: string): StreamCapacity => ({
    name,
    mp: 0,
    effective: 0,
    hour: 0,
    day: 0,
    month: 0,
    nominalDay: 0,
    lossDay: 0,
    readiness: 0,
    bands: {},
  });

  const Export = initStream('Export');
  const HeDom = initStream('HeDom');
  const processes: StreamCapacity[] = [];
  const matureBand = bandForTenure(config, 999);

  const addToStream = (st: StreamCapacity, pr: StreamCapacity) => {
    st.mp += pr.mp;
    st.effective += pr.effective;
    st.hour += pr.hour;
    st.day += pr.day;
    st.month += pr.month;
    st.nominalDay += pr.nominalDay;
    st.lossDay += pr.lossDay;
    Object.entries(pr.bands).forEach(([b, q]) => {
      st.bands[b] = (st.bands[b] || 0) + q;
    });
    st.readiness = st.mp ? st.effective / st.mp : 0;
  };

  p.rows.forEach((r) => {
    const stream = getProcessParam(config, r.process).capacityStream || 'None';
    if (stream === 'None') return;
    const pr = initStream(r.process);
    pr.stream = stream;

    STATUS_KEYS.forEach((k) => {
      if (!getStatusParam(config, k).capacityEligible) return;
      const head = n(r[k]);
      if (!head) return;
      pr.mp += head;

      const arr = byGroup.get(`${r.process.toLowerCase()}|${k}`) || [];
      let identified = 0;
      arr.forEach((c) => {
        const qty = Math.max(0, n(c.activeCapped));
        identified += qty;
        const band = bandForTenure(config, c.tenure);
        pr.bands[band.label] = (pr.bands[band.label] || 0) + qty;
        pr.effective += (qty * n(band.target)) / 100;
      });

      const residual = Math.max(0, head - identified);
      if (residual > 0) {
        pr.bands[matureBand.label] = (pr.bands[matureBand.label] || 0) + residual;
        pr.effective += (residual * n(matureBand.target)) / 100;
      }
    });

    pr.hour = pr.effective * rate;
    pr.day = pr.hour * hours;
    pr.month = pr.day * days;
    pr.nominalDay = pr.mp * rate * hours;
    pr.lossDay = Math.max(0, pr.nominalDay - pr.day);
    pr.readiness = pr.mp ? pr.effective / pr.mp : 0;
    processes.push(pr);

    if (stream === 'Export') addToStream(Export, pr);
    else if (stream === 'HeDom') addToStream(HeDom, pr);
  });

  const totalMp = Export.mp + HeDom.mp;
  const totalEff = Export.effective + HeDom.effective;

  return {
    Export,
    HeDom,
    processes,
    total: {
      mp: totalMp,
      effective: totalEff,
      hour: Export.hour + HeDom.hour,
      day: Export.day + HeDom.day,
      month: Export.month + HeDom.month,
      nominalDay: Export.nominalDay + HeDom.nominalDay,
      lossDay: Export.lossDay + HeDom.lossDay,
      readiness: totalMp ? totalEff / totalMp : 0,
    },
    rate,
    hours,
    days,
  };
}

export function salaryPerMp(config: PlantConfig, k: StatusKey): number {
  const cfg = config.settings.cost || DEFAULT_SETTINGS.cost;
  const base = n(cfg.salary?.[k]);
  const burden = n(cfg.salaryBurdenPct) / 100;
  return base * (1 + burden);
}

export function computeSalaryMetrics(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[],
  p: ComputedPeriod
): SalaryStructureMetrics {
  const ca = computeCapacityAnalysis(config, periods, movements, storedCohorts, p);
  const { rows: coh } = buildCohortsAsOf(
    config,
    periods,
    movements,
    storedCohorts,
    p
  );

  const byGroup = new Map<string, ComputedCohortRow[]>();
  coh.forEach((r) => {
    const key = `${r.process.toLowerCase()}|${r.status}`;
    const arr = byGroup.get(key) || [];
    arr.push(r);
    byGroup.set(key, arr);
  });

  let totalPayroll = 0;
  let productionPayroll = 0;
  let rampExposure = 0;
  let effectiveSalaryEquivalent = 0;

  const byStatus = {} as Record<StatusKey, SalaryStatusRow>;
  STATUS_KEYS.forEach((k) => {
    byStatus[k] = {
      status: k,
      hc: 0,
      payroll: 0,
      productionMp: 0,
      effectiveMp: 0,
      rampExposure: 0,
    };
  });

  p.rows.forEach((r) => {
    STATUS_KEYS.forEach((k) => {
      const hc = n(r[k]);
      const sal = salaryPerMp(config, k);
      byStatus[k].hc += hc;
      byStatus[k].payroll += hc * sal;
      totalPayroll += hc * sal;

      const stream = getProcessParam(config, r.process).capacityStream || 'None';
      if (stream === 'None' || !getStatusParam(config, k).capacityEligible) return;

      productionPayroll += hc * sal;
      byStatus[k].productionMp += hc;

      const arr = byGroup.get(`${r.process.toLowerCase()}|${k}`) || [];
      let identified = 0;
      let eff = 0;
      let exposure = 0;
      arr.forEach((c) => {
        const qty = Math.max(0, n(c.activeCapped));
        identified += qty;
        const factor = n(bandForTenure(config, c.tenure).target) / 100;
        eff += qty * factor;
        exposure += qty * sal * (1 - factor);
      });
      const residual = Math.max(0, hc - identified);
      eff += residual;
      byStatus[k].effectiveMp += eff;
      byStatus[k].rampExposure += exposure;
      rampExposure += exposure;
      effectiveSalaryEquivalent += eff * sal;
    });
  });

  return {
    totalPayroll,
    productionPayroll,
    rampExposure,
    effectiveSalaryEquivalent,
    salaryPerEffectiveMp: ca.total.effective
      ? productionPayroll / ca.total.effective
      : 0,
    salaryPerCircuit: ca.total.month ? productionPayroll / ca.total.month : 0,
    salaryReadiness: productionPayroll
      ? effectiveSalaryEquivalent / productionPayroll
      : 0,
    byStatus,
    capacity: ca,
  };
}

export function movementCostComponents(
  config: PlantConfig,
  m: ManpowerMovement
): MovementCostBreakdown {
  const cfg = config.settings.cost || DEFAULT_SETTINGS.cost;
  const sp = cfg.status[m.status] || DEFAULT_SETTINGS.cost.status[m.status];
  const qty = n(m.qty);
  const isHire = m.type === 'growth_hire' || m.type === 'replacement_hire';

  const recruitment = isHire ? qty * n(sp.recruitment) : 0;
  const onboarding = isHire ? qty * n(sp.onboarding) : 0;
  const training = isHire
    ? qty *
      (n(sp.trainingMaterial) + n(sp.trainingHours) * n(cfg.trainerCostPerHour))
    : 0;
  const separation = m.type === 'exit' ? qty * n(sp.separation) : 0;
  const ot = n(m.otHours) * n(cfg.otCostPerHour);
  const quality = n(m.qualityCost);
  const other = n(m.otherCost);

  let vacancyLostCct = 0;
  if (
    m.type === 'exit' &&
    getStatusParam(config, m.status).capacityEligible &&
    (getProcessParam(config, m.process).capacityStream || 'None') !== 'None'
  ) {
    const days = m.vacancyDays < 0 ? n(cfg.defaultVacancyDays) : n(m.vacancyDays);
    vacancyLostCct =
      qty *
      days *
      n(config.settings.capacity.ratePerHour) *
      n(config.settings.capacity.hoursPerDay);
  }
  const vacancyOpportunity = vacancyLostCct * n(cfg.valuePerCircuit);
  const direct =
    recruitment + onboarding + training + separation + ot + quality + other;

  return {
    recruitment,
    onboarding,
    training,
    separation,
    ot,
    quality,
    other,
    direct,
    vacancyLostCct,
    vacancyOpportunity,
  };
}

export function computeWorkforceCost(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[],
  p: ComputedPeriod
): WorkforceCostMetrics {
  const idx = periods.findIndex((x) => x.periodKey === p.periodKey);
  const prev = idx > 0 ? periods[idx - 1] : null;
  const opening = prev
    ? periodCalc(config, prev).total
    : p.isLedgerComputed
      ? 0
      : periodCalc(config, p).total;
  const closing = periodCalc(config, p).total;

  // Exclude manager movements from operational bridge to match operational MP (manager excluded)
  const allMoves = movements.filter((m) => m.periodKey === p.periodKey);
  const opMoves = allMoves.filter((m) => m.status !== 'manager');

  const sumType = (list: ManpowerMovement[], t: ManpowerMovement['type']) =>
    list.filter((m) => m.type === t).reduce((s, m) => s + n(m.qty), 0);

  const growth = sumType(opMoves, 'growth_hire');
  const replacement = sumType(opMoves, 'replacement_hire');
  const exit = sumType(opMoves, 'exit');
  const transferIn = sumType(opMoves, 'transfer_in');
  const transferOut = sumType(opMoves, 'transfer_out');
  const conversionIn = sumType(opMoves, 'conversion_in');
  const conversionOut = sumType(opMoves, 'conversion_out');

  const totalIn = growth + replacement + transferIn + conversionIn;
  const totalOut = exit + transferOut + conversionOut;
  const expected = opening + totalIn - totalOut;
  const variance = closing - expected;
  const avg = (opening + closing) / 2;
  const turnoverRate = avg ? exit / avg : 0;

  const comp: MovementCostBreakdown = {
    recruitment: 0,
    onboarding: 0,
    training: 0,
    separation: 0,
    ot: 0,
    quality: 0,
    other: 0,
    direct: 0,
    vacancyLostCct: 0,
    vacancyOpportunity: 0,
  };

  let hireCash = 0;
  let turnoverDirect = 0;
  allMoves.forEach((m) => {
    const c = movementCostComponents(config, m);
    (Object.keys(comp) as (keyof MovementCostBreakdown)[]).forEach((k) => {
      comp[k] += n(c[k]);
    });
    if (m.type === 'growth_hire' || m.type === 'replacement_hire') {
      hireCash += c.recruitment + c.onboarding + c.training;
    }
    if (m.type === 'replacement_hire' || m.type === 'exit') {
      turnoverDirect += c.direct;
    }
  });

  const ca = computeCapacityAnalysis(config, periods, movements, storedCohorts, p);
  const rampLostCct = ca.total.lossDay * ca.days;
  const rampOpportunity =
    rampLostCct * n(config.settings.cost.valuePerCircuit);
  const newHire = growth + replacement;
  const totalEconomic = comp.direct + comp.vacancyOpportunity + rampOpportunity;

  return {
    periodKey: p.periodKey,
    opening,
    closing,
    growth,
    replacement,
    exit,
    transferIn,
    transferOut,
    conversionIn,
    conversionOut,
    totalIn,
    totalOut,
    expected,
    variance,
    turnoverRate,
    newHire,
    components: comp,
    hireCash,
    costPerHire: newHire ? hireCash / newHire : 0,
    turnoverDirect,
    rampLostCct,
    rampOpportunity,
    totalEconomic,
    moves: allMoves,
  };
}

export function computeAlignmentSeries(
  config: PlantConfig,
  periods: ComputedPeriod[],
  movements: ManpowerMovement[],
  storedCohorts: TenureCohort[]
): AlignmentMetrics[] {
  const out: AlignmentMetrics[] = [];

  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    const ca = computeCapacityAnalysis(config, periods, movements, storedCohorts, p);
    const sm = computeSalaryMetrics(config, periods, movements, storedCohorts, p);
    const wc = computeWorkforceCost(config, periods, movements, storedCohorts, p);

    const realCapacity = n(ca.total.month);
    const productionPayroll = n(sm.productionPayroll);
    const directCash = n(wc.components.direct);
    const workforceCash = productionPayroll + directCash;
    const cctPerMillion = workforceCash
      ? realCapacity / (workforceCash / 1_000_000)
      : 0;
    const rpPerCct = realCapacity ? workforceCash / realCapacity : 0;

    let capacityGrowth: number | null = null;
    let costGrowth: number | null = null;
    let gap: number | null = null;
    let status: AlignmentMetrics['status'] = 'Baseline';
    let statusTone: AlignmentMetrics['statusTone'] = 'neutral';

    if (i > 0) {
      const prev = out[i - 1];
      capacityGrowth = prev.realCapacity
        ? (realCapacity - prev.realCapacity) / prev.realCapacity
        : 0;
      costGrowth = prev.workforceCash
        ? (workforceCash - prev.workforceCash) / prev.workforceCash
        : 0;
      gap = capacityGrowth - costGrowth;
      if (gap >= 0) {
        status = 'Selaras';
        statusTone = 'good';
      } else if (gap >= -0.03) {
        status = 'Waspada';
        statusTone = 'warn';
      } else {
        status = 'Tidak Selaras';
        statusTone = 'bad';
      }
    }

    out.push({
      periodKey: p.periodKey,
      period: p.label,
      realCapacity,
      productionPayroll,
      directCash,
      workforceCash,
      cctPerMillion,
      rpPerCct,
      capacityGrowth,
      costGrowth,
      gap,
      status,
      statusTone,
    });
  }

  return out;
}

/**
 * 6-Month What-If Capacity & Hiring Ramp-Up Simulator
 */
export function runWhatIfSimulation(
  config: PlantConfig,
  basePeriod: ComputedPeriod,
  baseCapacity: CapacityAnalysis,
  baseSalary: SalaryStructureMetrics,
  scenario: WhatIfScenario
): {
  months: WhatIfProjectionMonth[];
  recommendedExportHires: number;
  recommendedHedomHires: number;
  monthToCloseGap: number | null;
} {
  const rate = n(config.settings.capacity.ratePerHour);
  const hours = n(config.settings.capacity.hoursPerDay);
  const cctPerMatureMpDay = rate * hours;
  const days = Math.max(1, n(scenario.workingDays));
  const turnover = Math.max(0, Math.min(25, n(scenario.monthlyTurnoverPct))) / 100;

  const hireSal = salaryPerMp(config, scenario.hireStatus);
  const costSt = config.settings.cost.status[scenario.hireStatus];
  const cashPerHire =
    n(costSt.recruitment) +
    n(costSt.onboarding) +
    n(costSt.trainingMaterial) +
    n(costSt.trainingHours) * n(config.settings.cost.trainerCostPerHour);

  const exportGapCct = Math.max(
    0,
    n(scenario.targetExportDailyCct) - baseCapacity.Export.day
  );
  const hedomGapCct = Math.max(
    0,
    n(scenario.targetHedomDailyCct) - baseCapacity.HeDom.day
  );
  // Recommended hires to reach target within 4-5 months (~70% ramp)
  const recommendedExportHires = cctPerMatureMpDay
    ? Math.ceil(exportGapCct / (cctPerMatureMpDay * 0.7))
    : 0;
  const recommendedHedomHires = cctPerMatureMpDay
    ? Math.ceil(hedomGapCct / (cctPerMatureMpDay * 0.7))
    : 0;

  const months: WhatIfProjectionMonth[] = [];
  let currentExportBaseEff = baseCapacity.Export.effective;
  let currentHedomBaseEff = baseCapacity.HeDom.effective;
  let monthToCloseGap: number | null = null;
  const baseIdx = monthIndex(basePeriod.year, basePeriod.month);

  for (let m = 1; m <= 6; m++) {
    const { year, month } = fromMonthIndex(baseIdx + m);
    // Natural attrition on existing pool
    currentExportBaseEff = currentExportBaseEff * (1 - turnover);
    currentHedomBaseEff = currentHedomBaseEff * (1 - turnover);

    // New wave hired in Month 1 matures each month along Skill Ramp Target
    const tenureMonths = m - 1;
    const rampFactor = n(bandForTenure(config, tenureMonths).target) / 100;
    const survivalFactor = Math.pow(1 - turnover, tenureMonths);

    const expWaveEff = n(scenario.plannedExportHires) * survivalFactor * rampFactor;
    const hedWaveEff = n(scenario.plannedHedomHires) * survivalFactor * rampFactor;

    const exportEffectiveMp = currentExportBaseEff + expWaveEff;
    const hedomEffectiveMp = currentHedomBaseEff + hedWaveEff;
    const exportDailyCct = exportEffectiveMp * cctPerMatureMpDay;
    const hedomDailyCct = hedomEffectiveMp * cctPerMatureMpDay;
    const totalDailyCct = exportDailyCct + hedomDailyCct;
    const targetTotalDailyCct =
      n(scenario.targetExportDailyCct) + n(scenario.targetHedomDailyCct);
    const dailyGapCct = totalDailyCct - targetTotalDailyCct;

    if (dailyGapCct >= 0 && monthToCloseGap === null) {
      monthToCloseGap = m;
    }

    const totalNewHires =
      n(scenario.plannedExportHires) + n(scenario.plannedHedomHires);
    const activeNewHires = totalNewHires * survivalFactor;
    const projectedPayroll =
      baseSalary.productionPayroll * Math.pow(1 - turnover, m) +
      activeNewHires * hireSal;
    const projectedHireCash = m === 1 ? totalNewHires * cashPerHire : 0;

    months.push({
      monthOffset: m,
      label: periodLabel(year, month),
      exportEffectiveMp,
      hedomEffectiveMp,
      exportDailyCct,
      hedomDailyCct,
      totalDailyCct,
      targetTotalDailyCct,
      dailyGapCct,
      monthlyCct: totalDailyCct * days,
      projectedPayroll,
      projectedHireCash,
    });
  }

  return {
    months,
    recommendedExportHires,
    recommendedHedomHires,
    monthToCloseGap,
  };
}
