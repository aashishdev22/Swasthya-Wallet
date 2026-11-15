/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPersistentBrowserStorageAvailable,
  localVaultDB,
  PersistentStorageUnavailableError,
} from './indexedDb.ts';
import { runLocalVaultMigration } from './vaultMigration.ts';
import { MedicalRecord, PatientProfile } from '../types/health.ts';

function sampleRecord(id: string, userId?: string, sha?: string): MedicalRecord {
  return {
    id,
    userId,
    title: `Record ${id}`,
    category: 'lab',
    code: 'LOINC 123',
    codeStandard: 'LOINC',
    date: '01/03/2026',
    clinician: 'Dr. Mehta',
    hospital: 'Care Clinic',
    integrityStatus: 'SHA-256 Valid',
    verified: true,
    sha256: sha || id.repeat(8).slice(0, 64).padEnd(64, 'A'),
    fileSize: '420 KB',
    fileFormat: 'PDF',
    version: 1,
    updatedAt: 1700000000000,
  };
}

function sampleProfile(id: string, name: string): PatientProfile {
  return {
    id,
    name,
    age: 30,
    dob: '01/01/1996',
    mrn: `SW-${id.slice(-4)}`,
    synthMrn: 'Not linked',
    verified: true,
    bloodType: 'O+',
    criticalAllergy: 'None reported',
    primaryAttending: 'Not assigned',
    clinicalNetwork: 'Not linked',
    insurance: 'Not linked',
    avatarUrl: '',
    sessionKey: 'local-session-test',
  };
}

test('Persistent storage refuses silent fallback when IndexedDB is unavailable', async () => {
  assert.equal(isPersistentBrowserStorageAvailable(), false);
  await assert.rejects(
    () => localVaultDB.saveHealthRecord(sampleRecord('no-driver-rec', 'u0'), 'pending', 'u0'),
    (err: unknown) => err instanceof PersistentStorageUnavailableError
  );
});

test('localVaultDB enforces strict multi-account isolation across records and collections', async () => {
  localVaultDB.enableIsolatedTestDriverForNode();
  localVaultDB.resetTestDriverForNode();

  const userA = 'citizen-alpha';
  const userB = 'citizen-beta';

  await localVaultDB.saveUserProfile(userA, sampleProfile(userA, 'Alpha Citizen'));
  await localVaultDB.saveUserProfile(userB, sampleProfile(userB, 'Beta Citizen'));

  await localVaultDB.saveHealthRecord(sampleRecord('rec-a1', userA), 'synced', userA);
  await localVaultDB.saveHealthRecord(sampleRecord('rec-b1', userB), 'synced', userB);

  await localVaultDB.saveScopedEntity(userA, 'user_medicines', {
    id: 'med-a1',
    name: 'Dolo 650',
    system: 'allopathy',
    genericOrActiveSalt: 'Paracetamol',
    dosageForm: 'Tablet',
    strengthOrPotency: '650 mg',
    isActive: true,
  });

  const vaultA = await localVaultDB.loadUserVault(userA);
  const vaultB = await localVaultDB.loadUserVault(userB);

  assert.equal(vaultA.profile?.name, 'Alpha Citizen');
  assert.equal(vaultB.profile?.name, 'Beta Citizen');
  assert.equal(vaultA.records.length, 1);
  assert.equal(vaultA.records[0].id, 'rec-a1');
  assert.equal(vaultB.records.length, 1);
  assert.equal(vaultB.records[0].id, 'rec-b1');
  assert.equal(vaultA.medicines.length, 1);
  assert.equal(vaultB.medicines.length, 0);
});

test('10-step runLocalVaultMigration deduplicates sources, snapshots pre-migration state, and verifies SHA-256 & counts', async () => {
  localVaultDB.enableIsolatedTestDriverForNode();
  localVaultDB.resetTestDriverForNode();

  const userId = 'citizen-migrate-1';
  const fallback = sampleProfile(userId, 'Migrating Citizen');
  const dupHash = 'F'.repeat(64);

  const report = await runLocalVaultMigration({
    userId,
    fallbackProfile: fallback,
    loadLegacyLocalVault: () => ({
      profile: null,
      records: [
        { ...sampleRecord('rec-m1', userId, dupHash), title: 'Shared Blood Report' },
      ],
      medicines: [],
      vaccines: [],
      appointments: [],
      delegations: [],
      auditLogs: [],
      notifications: [],
    }),
    loadRemoteBundle: async () => ({
      profile: fallback,
      records: [
        // Exact same ID -> deduplicated
        { ...sampleRecord('rec-m1', userId, dupHash), title: 'Shared Blood Report', updatedAt: 1700000005000 },
        // Same content hash & title under another ID -> deduplicated
        { ...sampleRecord('rec-m1-dup', userId, dupHash), title: 'Shared Blood Report' },
        // Distinct second record -> preserved
        { ...sampleRecord('rec-m2', userId, 'E'.repeat(64)), title: 'ECG Strip' },
      ],
      medicines: [
        {
          id: 'med-1',
          name: 'Metformin',
          system: 'allopathy',
          genericOrActiveSalt: 'Metformin HCl',
          dosageForm: 'Tablet',
          strengthOrPotency: '500 mg',
          isActive: true,
        },
      ],
      vaccines: [],
      appointments: [],
      delegations: [],
      auditLogs: [],
      notifications: [],
    }),
  });

  assert.equal(report.snapshotSaved, true);
  assert.equal(report.oldCloudDataRetained, true);
  assert.equal(report.verifiedCountsMatch, true);
  assert.equal(report.integrityCheckPassed, true);
  assert.equal(report.migratedCounts.records, 2);
  assert.equal(report.migratedCounts.medicines, 1);
  assert.equal(report.duplicatesSkipped, 2);

  const snapshot = await localVaultDB.getMetadata(`migration_snapshot_${userId}`);
  assert.ok(snapshot);
  assert.ok(snapshot.capturedAt);

  // Rerun should short-circuit idempotently using saved verified report
  const cachedReport = await runLocalVaultMigration({
    userId,
    fallbackProfile: fallback,
  });
  assert.equal(cachedReport.migratedAt, report.migratedAt);
});
