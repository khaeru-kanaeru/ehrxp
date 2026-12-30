import { STATUS_KEYS } from '../data/baseline';
import type {
  AlignmentMetrics,
  CapacityAnalysis,
  ComputedPeriod,
  EmployeeRecord,
  EmployeeTenureRow,
  EmployeeTenureSummary,
  ManpowerMovement,
  MovementCostBreakdown,
  PeriodRow,
  PlantConfig,
  SalaryStatusRow,
  SalaryStructureMetrics,
  StatusKey,
  StreamCapacity,
  WorkforceCostMetrics,
} from '../types';
import {
  bandForTenure,
  blankRow,
  fromMonthIndex,
  getOrderedProcessNames,
  getProcessParam,
  getStatusParam,
  getWorkingDays,
  makePeriodKey,
  monthDiff,
  monthIndex,
  movementCostComponents,
  n,
  periodLabel,
  salaryPerMp,
} from './analytics';

function getAsOfDateForMonth(monthKey: string, todayStr: string): string {
  const currentMonthKey = todayStr.slice(0, 7);
  if (monthKey === currentMonthKey) return todayStr;
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return todayStr;
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export function isActiveAsOfDate(emp: EmployeeRecord, asOfDate: string): boolean {
  if (!emp.joinDate || emp.joinDate > asOfDate) return false;
  if (emp.employmentState === 'exited' && emp.exitDate && emp.exitDate <= asOfDate) {
    return false;
  }
  return true;
}

export function getActiveEmployeesAsOf(
  employees: EmployeeRecord[],
  monthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): EmployeeRecord[] {
  const asOfDate = getAsOfDateForMonth(monthKey, todayStr);
  return employees.filter((e) => isActiveAsOfDate(e, asOfDate));
}

export function buildComputedPeriodFromEmployees(
  config: PlantConfig,
  employees: EmployeeRecord[],
  monthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): ComputedPeriod {
  const [yRaw, mRaw] = monthKey.split('-').map(Number);
  const now = new Date();
  const year = yRaw || now.getFullYear();
  const month = mRaw || now.getMonth() + 1;
  const asOfDate = getAsOfDateForMonth(monthKey, todayStr);

  const orderedDepts = getOrderedProcessNames(config);
  const rowMap = new Map<string, PeriodRow>();
  orderedDepts.forEach((d) => rowMap.set(d.toLowerCase(), blankRow(d)));

  employees.forEach((emp) => {
    if (!isActiveAsOfDate(emp, asOfDate)) return;
    const key = emp.process.toLowerCase();
    let row = rowMap.get(key);
    if (!row) {
      row = blankRow(emp.process);
      rowMap.set(key, row);
    }
    row[emp.status] = n(row[emp.status]) + 1;
  });

  const rows = Array.from(rowMap.values());
  return {
    periodKey: makePeriodKey(year, month),
    year,
    month,
    label: periodLabel(year, month),
    source: 'Database MP (Live)',
    isLedgerComputed: false,
    hasBaseline: false,
    rows,
  };
}

export function buildTrailingPeriodsFromEmployees(
  config: PlantConfig,
  employees: EmployeeRecord[],
  selectedMonthKey: string,
  count = 6,
  todayStr: string = new Date().toISOString().slice(0, 10)
): ComputedPeriod[] {
  const [yRaw, mRaw] = selectedMonthKey.split('-').map(Number);
  const now = new Date();
  const endIdx = monthIndex(yRaw || now.getFullYear(), mRaw || now.getMonth() + 1);
  const periods: ComputedPeriod[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const { year, month } = fromMonthIndex(endIdx - i);
    const key = makePeriodKey(year, month);
    periods.push(buildComputedPeriodFromEmployees(config, employees, key, todayStr));
  }
  return periods;
}

export function computeEmployeeTenureSummary(
  config: PlantConfig,
  employees: EmployeeRecord[],
  selectedMonthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): EmployeeTenureSummary {
  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const activeEmps = getActiveEmployeesAsOf(employees, selectedMonthKey, todayStr);

  const rows: EmployeeTenureRow[] = [];
  let under6Count = 0;
  let b01Count = 0;
  let b23Count = 0;
  let b45Count = 0;
  let b612Count = 0;
  let b13PlusCount = 0;
  let effectiveMp = 0;
  let belowTargetCount = 0;
  let unassessedCount = 0;

  const gapThreshold = n(config.settings.thresholdSkillGap);

  activeEmps.forEach((emp) => {
    if (!getStatusParam(config, emp.status).skillTrack) return;

    const tenureMonths = Math.max(
      0,
      monthDiff(emp.joinYear, emp.joinMonth, refYear, refMonth)
    );
    const bandObj = bandForTenure(config, tenureMonths);
    const targetSkill = n(bandObj.target);
    const actualSkill = emp.actualSkill >= 0 ? n(emp.actualSkill) : null;
    const gap = actualSkill === null ? null : targetSkill - actualSkill;
    const effectiveContribution = targetSkill / 100;

    if (tenureMonths <= 1) b01Count++;
    else if (tenureMonths <= 3) b23Count++;
    else if (tenureMonths <= 5) b45Count++;
    else if (tenureMonths <= 12) b612Count++;
    else b13PlusCount++;

    if (tenureMonths <= 5) under6Count++;
    effectiveMp += effectiveContribution;

    if (actualSkill === null) {
      unassessedCount++;
    } else if ((gap ?? 0) > gapThreshold) {
      belowTargetCount++;
    }

    rows.push({
      employee: emp,
      tenureMonths,
      band: bandObj.label,
      targetSkill,
      actualSkill,
      gap,
      effectiveContribution,
    });
  });

  rows.sort((a, b) => a.tenureMonths - b.tenureMonths || a.employee.name.localeCompare(b.employee.name));

  const eligibleCount = rows.length;
  return {
    rows,
    eligibleCount,
    under6Count,
    b01Count,
    b23Count,
    b45Count,
    b612Count,
    b13PlusCount,
    effectiveMp,
    avgReadiness: eligibleCount ? effectiveMp / eligibleCount : 0,
    belowTargetCount,
    unassessedCount,
    under6Ratio: eligibleCount ? under6Count / eligibleCount : 0,
  };
}

export function computeEmployeeCapacity(
  config: PlantConfig,
  employees: EmployeeRecord[],
  selectedMonthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): CapacityAnalysis {
  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const cfg = config.settings.capacity;
  const rate = n(cfg.ratePerHour);
  const hours = n(cfg.hoursPerDay);
  const days = getWorkingDays(config, selectedMonthKey);

  const activeEmps = getActiveEmployeesAsOf(employees, selectedMonthKey, todayStr);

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
  const procMap = new Map<string, StreamCapacity>();

  // Pre-seed all capacity-eligible processes in order
  getOrderedProcessNames(config).forEach((procName) => {
    const stream = getProcessParam(config, procName).capacityStream || 'None';
    if (stream !== 'None') {
      const pr = initStream(procName);
      pr.stream = stream;
      procMap.set(procName.toLowerCase(), pr);
    }
  });

  activeEmps.forEach((emp) => {
    const procParam = getProcessParam(config, emp.process);
    const stream = procParam.capacityStream || 'None';
    if (stream === 'None') return;
    if (!getStatusParam(config, emp.status).capacityEligible) return;

    let pr = procMap.get(emp.process.toLowerCase());
    if (!pr) {
      pr = initStream(emp.process);
      pr.stream = stream;
      procMap.set(emp.process.toLowerCase(), pr);
    }

    const tenureMonths = Math.max(
      0,
      monthDiff(emp.joinYear, emp.joinMonth, refYear, refMonth)
    );
    const band = bandForTenure(config, tenureMonths);
    const factor = cfg.linkedToSkillRamp ? n(band.target) / 100 : 1;

    pr.mp += 1;
    pr.effective += factor;
    pr.bands[band.label] = (pr.bands[band.label] || 0) + 1;
  });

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

  const processes: StreamCapacity[] = [];
  procMap.forEach((pr) => {
    pr.hour = pr.effective * rate;
    pr.day = pr.hour * hours;
    pr.month = pr.day * days;
    pr.nominalDay = pr.mp * rate * hours;
    pr.lossDay = Math.max(0, pr.nominalDay - pr.day);
    pr.readiness = pr.mp ? pr.effective / pr.mp : 0;
    processes.push(pr);

    if (pr.stream === 'Export') addToStream(Export, pr);
    else if (pr.stream === 'HeDom') addToStream(HeDom, pr);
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

export function computeEmployeeSalary(
  config: PlantConfig,
  employees: EmployeeRecord[],
  selectedMonthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): SalaryStructureMetrics {
  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const ca = computeEmployeeCapacity(config, employees, selectedMonthKey, todayStr);
  const activeEmps = getActiveEmployeesAsOf(employees, selectedMonthKey, todayStr);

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

  activeEmps.forEach((emp) => {
    const k = emp.status;
    const sal = salaryPerMp(config, k);
    byStatus[k].hc += 1;
    byStatus[k].payroll += sal;
    totalPayroll += sal;

    const stream = getProcessParam(config, emp.process).capacityStream || 'None';
    if (stream === 'None' || !getStatusParam(config, k).capacityEligible) return;

    const tenureMonths = Math.max(
      0,
      monthDiff(emp.joinYear, emp.joinMonth, refYear, refMonth)
    );
    const factor = config.settings.capacity.linkedToSkillRamp
      ? n(bandForTenure(config, tenureMonths).target) / 100
      : 1;
    const exposure = sal * (1 - factor);

    productionPayroll += sal;
    byStatus[k].productionMp += 1;
    byStatus[k].effectiveMp += factor;
    byStatus[k].rampExposure += exposure;
    rampExposure += exposure;
    effectiveSalaryEquivalent += factor * sal;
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

export function computeEmployeeWorkforceCost(
  config: PlantConfig,
  employees: EmployeeRecord[],
  movements: ManpowerMovement[],
  selectedMonthKey: string,
  todayStr: string = new Date().toISOString().slice(0, 10)
): WorkforceCostMetrics {
  const [yRaw, mRaw] = selectedMonthKey.split('-').map(Number);
  const now = new Date();
  const year = yRaw || now.getFullYear();
  const month = mRaw || now.getMonth() + 1;
  const prev = fromMonthIndex(monthIndex(year, month) - 1);
  const prevKey = makePeriodKey(prev.year, prev.month);

  const openingEmps = getActiveEmployeesAsOf(employees, prevKey, todayStr);
  const closingEmps = getActiveEmployeesAsOf(employees, selectedMonthKey, todayStr);
  const opening = openingEmps.filter((e) => e.status !== 'manager').length;
  const closing = closingEmps.filter((e) => e.status !== 'manager').length;

  const asOfDate = getAsOfDateForMonth(selectedMonthKey, todayStr);

  // Derive actual MP In & effective MP Out for selectedMonthKey
  const monthInEmps = employees.filter(
    (e) => e.joinDate.startsWith(selectedMonthKey) && e.joinDate <= asOfDate
  );
  const monthOutEmps = employees.filter(
    (e) =>
      e.employmentState === 'exited' &&
      Boolean(e.exitDate) &&
      e.exitDate.startsWith(selectedMonthKey) &&
      e.exitDate <= asOfDate
  );

  const periodMoves = movements.filter(
    (m) => m.periodKey === selectedMonthKey && m.date <= asOfDate
  );

  // Synthesize movement cost breakdown from stored movements OR directly from Database MP rows
  const effectiveMoves: ManpowerMovement[] = [];
  if (periodMoves.length > 0) {
    effectiveMoves.push(...periodMoves);
  } else {
    monthInEmps.forEach((e) => {
      effectiveMoves.push({
        id: `in_${e.id}`,
        ownerId: '',
        date: e.joinDate,
        year,
        month,
        periodKey: selectedMonthKey,
        process: e.process,
        status: e.status,
        type: 'growth_hire',
        qty: 1,
        batchLabel: e.batchLabel,
        linkedCohortId: e.linkedCohortId,
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: `MP In: ${e.name}`,
      });
    });
    monthOutEmps.forEach((e) => {
      effectiveMoves.push({
        id: `out_${e.id}`,
        ownerId: '',
        date: e.exitDate,
        year,
        month,
        periodKey: selectedMonthKey,
        process: e.process,
        status: e.status,
        type: 'exit',
        qty: 1,
        batchLabel: e.batchLabel,
        linkedCohortId: e.linkedCohortId,
        vacancyDays: -1,
        otHours: 0,
        qualityCost: 0,
        otherCost: 0,
        notes: `MP Out: ${e.name}`,
      });
    });
  }

  const sumType = (t: ManpowerMovement['type']) =>
    effectiveMoves
      .filter((m) => m.status !== 'manager' && m.type === t)
      .reduce((s, m) => s + n(m.qty), 0);

  const growth = sumType('growth_hire');
  const replacement = sumType('replacement_hire');
  const exit = sumType('exit');
  const transferIn = sumType('transfer_in');
  const transferOut = sumType('transfer_out');
  const conversionIn = sumType('conversion_in');
  const conversionOut = sumType('conversion_out');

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
  effectiveMoves.forEach((m) => {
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

  const ca = computeEmployeeCapacity(config, employees, selectedMonthKey, todayStr);
  const rampLostCct = ca.total.lossDay * ca.days;
  const rampOpportunity = rampLostCct * n(config.settings.cost.valuePerCircuit);
  const newHire = growth + replacement;
  const totalEconomic = comp.direct + comp.vacancyOpportunity + rampOpportunity;

  return {
    periodKey: selectedMonthKey,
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
    moves: effectiveMoves,
  };
}

export function computeEmployeeAlignmentSeries(
  config: PlantConfig,
  employees: EmployeeRecord[],
  movements: ManpowerMovement[],
  selectedMonthKey: string,
  count = 6,
  todayStr: string = new Date().toISOString().slice(0, 10)
): AlignmentMetrics[] {
  const periods = buildTrailingPeriodsFromEmployees(
    config,
    employees,
    selectedMonthKey,
    count,
    todayStr
  );

  const out: AlignmentMetrics[] = [];
  for (let i = 0; i < periods.length; i++) {
    const p = periods[i];
    const ca = computeEmployeeCapacity(config, employees, p.periodKey, todayStr);
    const sm = computeEmployeeSalary(config, employees, p.periodKey, todayStr);
    const wc = computeEmployeeWorkforceCost(
      config,
      employees,
      movements,
      p.periodKey,
      todayStr
    );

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
