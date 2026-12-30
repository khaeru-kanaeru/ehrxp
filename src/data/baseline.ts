import type {
  MoveType,
  PlantSettings,
  ProcessConfig,
  StatusKey,
} from '../types';

export const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export const STATUS_KEYS: StatusKey[] = [
  'manager',
  'leader',
  'staff',
  'karyawan',
  'magang',
  'hl',
  'pkl',
];

export const STATUS_LABELS: Record<StatusKey, string> = {
  manager: 'Manager',
  leader: 'Leader',
  staff: 'Staff',
  karyawan: 'Karyawan',
  magang: 'Magang',
  hl: 'HL',
  pkl: 'PKL',
};

export const MOVE_TYPES: Record<MoveType, string> = {
  growth_hire: 'Growth Hire (Masuk Baru)',
  replacement_hire: 'Replacement Hire (Pengganti)',
  transfer_in: 'Transfer In (Masuk Mutasi)',
  conversion_in: 'Conversion In (Alih Status +)',
  exit: 'Exit (Resign / Habis Kontrak)',
  transfer_out: 'Transfer Out (Keluar Mutasi)',
  conversion_out: 'Conversion Out (Alih Status -)',
};

export const MOVE_SHORT_LABELS: Record<MoveType, string> = {
  growth_hire: 'Growth Hire',
  replacement_hire: 'Replacement Hire',
  transfer_in: 'Transfer In',
  conversion_in: 'Conversion In',
  exit: 'Exit',
  transfer_out: 'Transfer Out',
  conversion_out: 'Conversion Out',
};

export const IN_MOVE_TYPES: MoveType[] = [
  'growth_hire',
  'replacement_hire',
  'transfer_in',
  'conversion_in',
];

export const OUT_MOVE_TYPES: MoveType[] = [
  'exit',
  'transfer_out',
  'conversion_out',
];

export function isInMove(type: MoveType): boolean {
  return IN_MOVE_TYPES.includes(type);
}

export const DEFAULT_PROCESSES: ProcessConfig[] = [
  { id: 'proc_engineering', name: 'Engineering', group: 'Supporting', capacityStream: 'None', criticality: 3, active: true },
  { id: 'proc_qc', name: 'QC', group: 'Direct', capacityStream: 'Export', criticality: 4, active: true },
  { id: 'proc_qa', name: 'QA', group: 'Supporting', capacityStream: 'None', criticality: 3, active: true },
  { id: 'proc_ppc_fg', name: 'PPC + FG', group: 'Supporting', capacityStream: 'None', criticality: 3, active: true },
  { id: 'proc_mcl', name: 'MCL', group: 'Supporting', capacityStream: 'None', criticality: 3, active: true },
  { id: 'proc_maintenance', name: 'Maintenance', group: 'Supporting', capacityStream: 'None', criticality: 4, active: true },
  { id: 'proc_warehouse', name: 'Warehouse', group: 'Supporting', capacityStream: 'None', criticality: 3, active: true },
  { id: 'proc_it', name: 'IT', group: 'Staff/Office', capacityStream: 'None', criticality: 2, active: true },
  { id: 'proc_exim', name: 'Exim', group: 'Staff/Office', capacityStream: 'None', criticality: 2, active: true },
  { id: 'proc_pp_export', name: 'PP Export', group: 'Direct', capacityStream: 'Export', criticality: 5, active: true },
  { id: 'proc_hav_export', name: 'HAV Export', group: 'Direct', capacityStream: 'Export', criticality: 5, active: true },
  { id: 'proc_pp_hedom', name: 'PP Hedom', group: 'Direct', capacityStream: 'HeDom', criticality: 4, active: true },
  { id: 'proc_hav_hedom', name: 'HAV Hedom', group: 'Direct', capacityStream: 'HeDom', criticality: 4, active: true },
];

export const DEFAULT_SETTINGS: PlantSettings = {
  status: {
    manager: { role: 'Management', employment: 'Core', skillTrack: false, capacityEligible: false },
    leader: { role: 'Leader / Supervisory', employment: 'Core', skillTrack: false, capacityEligible: false },
    staff: { role: 'Staff', employment: 'Core', skillTrack: false, capacityEligible: false },
    karyawan: { role: 'Operator', employment: 'Core', skillTrack: true, capacityEligible: true },
    magang: { role: 'Operator', employment: 'Flexible', skillTrack: true, capacityEligible: true },
    hl: { role: 'Operator', employment: 'Flexible', skillTrack: true, capacityEligible: true },
    pkl: { role: 'Trainee', employment: 'Training', skillTrack: true, capacityEligible: false },
  },
  skillBands: [
    { label: '0–1 Month', min: 0, max: 1, target: 30 },
    { label: '2–3 Months', min: 2, max: 3, target: 50 },
    { label: '4–5 Months', min: 4, max: 5, target: 70 },
    { label: '6–12 Months', min: 6, max: 12, target: 85 },
    { label: '>12 Months', min: 13, max: 999, target: 100 },
  ],
  thresholdUnder6: 25,
  thresholdSkillGap: 10,
  capacity: {
    ratePerHour: 12.7,
    hoursPerDay: 8,
    defaultWorkingDays: 21,
    linkedToSkillRamp: true,
  },
  cost: {
    valuePerCircuit: 3500,
    trainerCostPerHour: 85000,
    otCostPerHour: 42000,
    defaultVacancyDays: 10,
    salaryBurdenPct: 12,
    salary: {
      manager: 15500000,
      leader: 8200000,
      staff: 6400000,
      karyawan: 4750000,
      magang: 3900000,
      hl: 3500000,
      pkl: 1250000,
    },
    status: {
      manager: { recruitment: 4500000, onboarding: 1200000, trainingHours: 16, trainingMaterial: 500000, separation: 5000000 },
      leader: { recruitment: 2000000, onboarding: 800000, trainingHours: 24, trainingMaterial: 400000, separation: 2500000 },
      staff: { recruitment: 1500000, onboarding: 600000, trainingHours: 20, trainingMaterial: 350000, separation: 1800000 },
      karyawan: { recruitment: 650000, onboarding: 450000, trainingHours: 32, trainingMaterial: 300000, separation: 1200000 },
      magang: { recruitment: 400000, onboarding: 350000, trainingHours: 28, trainingMaterial: 250000, separation: 500000 },
      hl: { recruitment: 250000, onboarding: 200000, trainingHours: 16, trainingMaterial: 150000, separation: 250000 },
      pkl: { recruitment: 100000, onboarding: 150000, trainingHours: 12, trainingMaterial: 100000, separation: 0 },
    },
  },
};
