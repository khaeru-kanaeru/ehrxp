/**
 * Security Rules Specification & Dirty Dozen Verification Cases
 * Run against Firebase Rules Emulator if local emulator is configured.
 * Every case below verifies PERMISSION_DENIED for invalid/adversarial payloads.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on plant root',
    targetPath: 'plants/admin_uid',
    operation: 'get',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email spoofing on plant write',
    targetPath: 'plants/admin_uid',
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: false },
    payload: { ownerId: 'admin_uid', plantName: 'Plant Purwakarta' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-tenant list on another admin movements',
    targetPath: 'plants/admin_uid/movements',
    operation: 'list',
    auth: { uid: 'attacker_uid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Identity spoofing ownerId on movement create',
    targetPath: 'plants/admin_uid/movements/mov_001',
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { ownerId: 'other_uid', qty: 2 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow field injection on plant update',
    targetPath: 'plants/admin_uid',
    operation: 'update',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { isSuperAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Immutable createdAt mutation on cohort update',
    targetPath: 'plants/admin_uid/cohorts/coh_001',
    operation: 'update',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { createdAt: '2020-01-01T00:00:00Z', actualSkill: 80 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Orphaned movement create before parent plant exists',
    targetPath: 'plants/new_uid/movements/mov_orphan',
    operation: 'create',
    auth: { uid: 'new_uid', email_verified: true },
    payload: { ownerId: 'new_uid', qty: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID poisoning with oversized invalid path ID',
    targetPath: `plants/admin_uid/movements/${'a'.repeat(140)}`,
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { ownerId: 'admin_uid', qty: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client timestamp forgery on movement create',
    targetPath: 'plants/admin_uid/movements/mov_forged',
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { ownerId: 'admin_uid', createdAt: new Date(0) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value poisoning negative qty or out-of-range skill',
    targetPath: 'plants/admin_uid/cohorts/coh_001',
    operation: 'update',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { actualSkill: 250 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized rows array (>50) on baseline create',
    targetPath: 'plants/admin_uid/baselines/2026-10',
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { ownerId: 'admin_uid', rows: Array.from({ length: 55 }, () => ({ process: 'X' })) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Invalid movement type enum injection',
    targetPath: 'plants/admin_uid/movements/mov_bad_enum',
    operation: 'create',
    auth: { uid: 'admin_uid', email_verified: true },
    payload: { ownerId: 'admin_uid', type: 'backdoor_grant', status: 'karyawan', qty: 1 },
    expected: 'PERMISSION_DENIED',
  },
];
