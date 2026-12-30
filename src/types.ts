export type StatusKey =
  | 'manager'
  | 'leader'
  | 'staff'
  | 'karyawan'
  | 'magang'
  | 'hl'
  | 'pkl';

export type ReportingGroup = 'Direct' | 'Supporting' | 'Staff/Office' | 'Other';
export type CapacityStream = 'None' | 'Export' | 'HeDom';
export type RoleCategory =
  | 'Management'
  | 'Leader / Supervisory'
  | 'Staff'
  | 'Operator'
  | 'Trainee'
  | 'Other';
export type EmploymentCategory = 'Core' | 'Flexible' | 'Training' | 'Other';

export type MoveType =
  | 'growth_hire'
  | 'replacement_hire'
  | 'transfer_in'
  | 'conversion_in'
  | 'exit'
  | 'transfer_out'
  | 'conversion_out';

export type CohortSource = 'movement_in' | 'manual' | 'auto_override';

export interface ProcessConfig {
  id: string;
  name: string;
  group: ReportingGroup;
  capacityStream: CapacityStream;
  criticality: number; // 1..5
  active: boolean;
}

export interface StatusConfig {
  role: RoleCategory;
  employment: EmploymentCategory;
  skillTrack: boolean;
  capacityEligible: boolean;
}

export interface SkillBand {
  label: string;
  min: number;
  max: number;
  target: number; // % (also linked to Capacity Factor %)
}

export interface CapacitySettings {
  ratePerHour: number;
  hoursPerDay: number;
  defaultWorkingDays: number;
  linkedToSkillRamp: boolean;
}

export interface StatusCostConfig {
  recruitment: number;
  onboarding: number;
  trainingHours: number;
  trainingMaterial: number;
  separation: number;
}

export interface CostSettings {
  valuePerCircuit: number;
  trainerCostPerHour: number;
  otCostPerHour: number;
  defaultVacancyDays: number;
  salaryBurdenPct: number;
  salary: Record<StatusKey, number>;
  status: Record<StatusKey, StatusCostConfig>;
}

export interface PlantSettings {
  status: Record<StatusKey, StatusConfig>;
  skillBands: SkillBand[];
  thresholdUnder6: number;
  thresholdSkillGap: number;
  capacity: CapacitySettings;
  cost: CostSettings;
}

export interface PlantConfig {
  plantId?: string;
  ownerId: string;
  plantName: string;
  baselineSeeded: boolean;
  processes: ProcessConfig[];
  settings: PlantSettings;
  capacityDays: Record<string, number>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PeriodRow {
  process: string;
  manager: number;
  leader: number;
  staff: number;
  karyawan: number;
  magang: number;
  hl: number;
  pkl: number;
  remarks: string;
}

export interface PeriodBaseline {
  plantId?: string;
  ownerId: string;
  periodKey: string; // YYYY-MM
  year: number;
  month: number;
  label: string;
  source: string;
  rows: PeriodRow[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComputedPeriod {
  periodKey: string;
  year: number;
  month: number;
  label: string;
  source: string;
  isLedgerComputed: boolean;
  hasBaseline: boolean;
  rows: PeriodRow[];
}

export interface ManpowerMovement {
  id: string;
  plantId?: string;
  ownerId: string;
  date: string; // YYYY-MM-DD
  year: number;
  month: number;
  periodKey: string; // YYYY-MM
  process: string;
  status: StatusKey;
  type: MoveType;
  qty: number;
  batchLabel: string;
  linkedCohortId: string;
  vacancyDays: number; // -1 means use default
  otHours: number;
  qualityCost: number;
  otherCost: number;
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TenureCohort {
  id: string;
  plantId?: string;
  ownerId: string;
  source: CohortSource;
  movementId: string;
  autoRefId: string;
  joinDate: string; // YYYY-MM-DD
  joinYear: number;
  joinMonth: number;
  process: string;
  status: StatusKey;
  batchLabel: string;
  initialCount: number;
  adjustedActive: number;
  actualSkill: number; // -1 means not assessed
  notes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ComputedCohortRow {
  id: string;
  docId: string | null; // null if purely virtual auto-cohort not yet overridden
  sourceType: 'movement_in' | 'manual' | 'auto_estimate';
  sourceLabel: string;
  movementId: string;
  autoRefId: string;
  joinDate: string;
  joinYear: number;
  joinMonth: number;
  process: string;
  status: StatusKey;
  batchLabel: string;
  initialCount: number;
  active: number;
  activeCapped: number;
  tenure: number;
  band: string;
  target: number;
  actualSkill: number | null;
  gap: number | null;
  effective: number;
  effectiveCapped: number;
  notes: string;
}

export interface PeriodCalc {
  total: number;
  manager: number;
  direct: number;
  supporting: number;
  staffOffice: number;
  other: number;
  nonCore: number;
  groupedTotal: number;
  leader: number;
  staff: number;
  karyawan: number;
  magang: number;
  hl: number;
  pkl: number;
}

export interface TenureMetrics {
  rows: ComputedCohortRow[];
  eligible: number;
  under6: number;
  b01: number;
  b23: number;
  b45: number;
  trackedEff: number;
  unifiedSkillEff: number;
  matureResidual: number;
  below: number;
  unknown: number;
  under6Ratio: number;
  suppressedAutoCount: number;
}

export interface StreamCapacity {
  name: string;
  stream?: CapacityStream;
  mp: number;
  effective: number;
  hour: number;
  day: number;
  month: number;
  nominalDay: number;
  lossDay: number;
  readiness: number;
  bands: Record<string, number>;
}

export interface CapacityAnalysis {
  Export: StreamCapacity;
  HeDom: StreamCapacity;
  processes: StreamCapacity[];
  total: {
    mp: number;
    effective: number;
    hour: number;
    day: number;
    month: number;
    nominalDay: number;
    lossDay: number;
    readiness: number;
  };
  rate: number;
  hours: number;
  days: number;
}

export interface MovementCostBreakdown {
  recruitment: number;
  onboarding: number;
  training: number;
  separation: number;
  ot: number;
  quality: number;
  other: number;
  direct: number;
  vacancyLostCct: number;
  vacancyOpportunity: number;
}

export interface WorkforceCostMetrics {
  periodKey: string;
  opening: number;
  closing: number;
  growth: number;
  replacement: number;
  exit: number;
  transferIn: number;
  transferOut: number;
  conversionIn: number;
  conversionOut: number;
  totalIn: number;
  totalOut: number;
  expected: number;
  variance: number;
  turnoverRate: number;
  newHire: number;
  components: MovementCostBreakdown;
  hireCash: number;
  costPerHire: number;
  turnoverDirect: number;
  rampLostCct: number;
  rampOpportunity: number;
  totalEconomic: number;
  moves: ManpowerMovement[];
}

export interface SalaryStatusRow {
  status: StatusKey;
  hc: number;
  payroll: number;
  productionMp: number;
  effectiveMp: number;
  rampExposure: number;
}

export interface SalaryStructureMetrics {
  totalPayroll: number;
  productionPayroll: number;
  rampExposure: number;
  effectiveSalaryEquivalent: number;
  salaryPerEffectiveMp: number;
  salaryPerCircuit: number;
  salaryReadiness: number;
  byStatus: Record<StatusKey, SalaryStatusRow>;
  capacity: CapacityAnalysis;
}

export interface AlignmentMetrics {
  periodKey: string;
  period: string;
  realCapacity: number;
  productionPayroll: number;
  directCash: number;
  workforceCash: number;
  cctPerMillion: number;
  rpPerCct: number;
  capacityGrowth: number | null;
  costGrowth: number | null;
  gap: number | null;
  status: 'Baseline' | 'Selaras' | 'Waspada' | 'Tidak Selaras';
  statusTone: 'neutral' | 'good' | 'warn' | 'bad';
}

export interface WhatIfScenario {
  targetExportDailyCct: number;
  targetHedomDailyCct: number;
  plannedExportHires: number;
  plannedHedomHires: number;
  hireStatus: 'karyawan' | 'magang' | 'hl';
  monthlyTurnoverPct: number;
  workingDays: number;
}

export interface WhatIfProjectionMonth {
  monthOffset: number;
  label: string;
  exportEffectiveMp: number;
  hedomEffectiveMp: number;
  exportDailyCct: number;
  hedomDailyCct: number;
  totalDailyCct: number;
  targetTotalDailyCct: number;
  dailyGapCct: number;
  monthlyCct: number;
  projectedPayroll: number;
  projectedHireCash: number;
}

export type UserRole = 'general_admin' | 'dept_admin' | 'unauthorized';

export type EmploymentState = 'active' | 'pending_exit' | 'exited';

export type ExitMoveType = 'exit' | 'transfer_out' | 'conversion_out';

export type ExitRequestStatus = 'pending' | 'approved' | 'rejected';

export interface DeptAdminAssignment {
  id: string; // sanitized lowercase email key
  plantId: string;
  email: string;
  displayName: string;
  departments: string[];
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserAccessContext {
  role: UserRole;
  departments: string[]; // empty for general_admin (meaning all), assigned list for dept_admin
  assignment: DeptAdminAssignment | null;
}

export type GenderCode = '' | 'L' | 'P';

export interface EmployeeRecord {
  id: string;
  plantId: string;
  nik: string;
  name: string;
  gender?: GenderCode;
  process: string;
  status: StatusKey;
  position: string;
  line: string;
  email: string;
  phone: string;
  joinDate: string; // YYYY-MM-DD
  joinYear: number;
  joinMonth: number;
  employmentState: EmploymentState;
  exitDate: string; // '' or YYYY-MM-DD
  exitReason: string;
  actualSkill: number; // -1 means not assessed
  batchLabel: string;
  linkedCohortId: string;
  linkedInMovementId: string;
  linkedOutMovementId: string;
  notes: string;
  nameLower?: string;
  searchTokens?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeServerCounts {
  total: number;
  active: number;
  pendingExit: number;
  exited: number;
}

export interface EmployeeSearchMatch {
  employee: EmployeeRecord;
  matchType: 'exact' | 'close' | 'filter';
  score: number;
}

export interface SectionTransfer {
  id: string;
  plantId: string;
  employeeId: string;
  employeeNik: string;
  employeeName: string;
  fromDept: string;
  toDept: string;
  fromLine: string;
  toLine: string;
  transferDate: string; // YYYY-MM-DD
  notes: string;
  performedByUid: string;
  performedByName: string;
  createdAt?: unknown;
}

export interface ExitRequest {
  id: string;
  plantId: string;
  employeeId: string;
  employeeNik: string;
  employeeName: string;
  process: string;
  status: StatusKey;
  exitDate: string; // YYYY-MM-DD
  exitType: ExitMoveType;
  reason: string;
  vacancyDays: number; // -1 means default
  requestedByUid: string;
  requestedByName: string;
  requestStatus: ExitRequestStatus;
  reviewedByUid: string;
  reviewedByName: string;
  reviewNotes: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ParsedMpInRow {
  tempId: string;
  nik: string;
  name: string;
  gender: GenderCode;
  process: string;
  matchedProcess: boolean;
  status: StatusKey;
  position: string;
  line: string;
  email: string;
  phone: string;
  joinDate: string;
  actualSkill: number | null;
  notes: string;
}

export interface EmployeeTenureRow {
  employee: EmployeeRecord;
  tenureMonths: number;
  band: string;
  targetSkill: number;
  actualSkill: number | null;
  gap: number | null;
  effectiveContribution: number;
}

export interface EmployeeTenureSummary {
  rows: EmployeeTenureRow[];
  eligibleCount: number;
  under6Count: number;
  b01Count: number;
  b23Count: number;
  b45Count: number;
  b612Count: number;
  b13PlusCount: number;
  effectiveMp: number;
  avgReadiness: number;
  belowTargetCount: number;
  unassessedCount: number;
  under6Ratio: number;
}

export type AppView =
  | 'overview'
  | 'database'
  | 'mp_in'
  | 'mutasi'
  | 'approvals'
  | 'mgr_overview'
  | 'mgr_tenure'
  | 'mgr_capacity'
  | 'mgr_cost'
  | 'mgr_whatif'
  | 'admin_access'
  | 'settings';

