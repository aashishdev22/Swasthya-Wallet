/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - 10-Step Safe Local-First Data Migration Engine
 * Official Slogan: Digital Health Locker for Citizens
 */

import {
  ActiveDelegation,
  AppointmentItem,
  AuditEvent,
  MedicalRecord,
  NotificationItem,
  PatientProfile,
  UserMedicine,
  VaccineItem,
} from '../types/health.ts';
import {
  localVaultDB,
  MigrationReport,
  UserLocalVaultBundle,
} from './indexedDb.ts';

export interface RemoteMigrationSourceBundle {
  profile: PatientProfile | null;
  records: MedicalRecord[];
  medicines: UserMedicine[];
  vaccines: VaccineItem[];
  appointments: AppointmentItem[];
  delegations: ActiveDelegation[];
  auditLogs: AuditEvent[];
  notifications: NotificationItem[];
  warnings?: string[];
}

export interface RunMigrationParams {
  userId: string;
  fallbackProfile: PatientProfile;
  loadLegacyLocalVault?: (userId: string) => UserLocalVaultBundle;
  loadRemoteBundle?: () => Promise<RemoteMigrationSourceBundle>;
  forceRerun?: boolean;
}

function toEpochMs(ts?: number | string): number {
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string' && ts.trim()) {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

function dedupeByIdAndContent<T extends { id: string; sha256?: string; updatedAt?: number | string }>(
  items: T[]
): { merged: T[]; duplicatesSkipped: number } {
  const byId = new Map<string, T>();
  const seenHashes = new Set<string>();
  let duplicatesSkipped = 0;

  for (const item of items) {
    if (!item || !item.id) continue;
    const contentKey = item.sha256 ? `${item.sha256.toUpperCase()}::${(item as any).title || ''}` : null;

    if (byId.has(item.id)) {
      const existing = byId.get(item.id)!;
      const existingTs = toEpochMs(existing.updatedAt);
      const incomingTs = toEpochMs(item.updatedAt);
      if (incomingTs > existingTs) {
        byId.set(item.id, item);
      }
      duplicatesSkipped++;
      continue;
    }

    if (contentKey && seenHashes.has(contentKey)) {
      duplicatesSkipped++;
      continue;
    }

    byId.set(item.id, item);
    if (contentKey) {
      seenHashes.add(contentKey);
    }
  }

  return { merged: Array.from(byId.values()), duplicatesSkipped };
}

async function computeCollectionIntegrityHash(records: MedicalRecord[]): Promise<string> {
  const normalized = records
    .map((r) => `${r.id}:${r.sha256 || ''}:${r.title || ''}:${r.updatedAt || 0}`)
    .sort()
    .join('|');
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return `LEN-${normalized.length}`;
  }
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(normalized));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function defaultLegacyLocalReader(userId: string): UserLocalVaultBundle {
  const empty: UserLocalVaultBundle = {
    profile: null,
    records: [],
    medicines: [],
    vaccines: [],
    appointments: [],
    delegations: [],
    auditLogs: [],
    notifications: [],
  };
  if (typeof localStorage === 'undefined') return empty;
  try {
    const raw = localStorage.getItem(`swasthya_local_vault_v1_${userId}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      profile: parsed.profile || null,
      records: Array.isArray(parsed.records) ? parsed.records : [],
      medicines: Array.isArray(parsed.medicines) ? parsed.medicines : [],
      vaccines: Array.isArray(parsed.vaccines) ? parsed.vaccines : [],
      appointments: Array.isArray(parsed.appointments) ? parsed.appointments : [],
      delegations: Array.isArray(parsed.delegations) ? parsed.delegations : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
    };
  } catch {
    return empty;
  }
}

/**
 * Execute the safe 10-step local-first migration workflow for a citizen account.
 * Runs idempotently and never deletes old source data before verification passes.
 */
export async function runLocalVaultMigration(params: RunMigrationParams): Promise<MigrationReport> {
  const { userId, fallbackProfile, loadLegacyLocalVault = defaultLegacyLocalReader, loadRemoteBundle, forceRerun } =
    params;

  if (!forceRerun) {
    const existingReport = await localVaultDB.getMigrationReport(userId);
    if (existingReport && existingReport.verifiedCountsMatch && existingReport.integrityCheckPassed) {
      return existingReport;
    }
  }

  const warnings: string[] = [];
  const sourcesInspected: string[] = ['IndexedDB (vault_v3)'];

  // Step 1: Inventory existing local & legacy sources
  const currentIdb = await localVaultDB.loadUserVault(userId);
  const legacyUnscopedRecords = await localVaultDB.getLegacyUnscopedHealthRecords();
  if (legacyUnscopedRecords.length > 0) {
    sourcesInspected.push('IndexedDB (legacy unscoped)');
  }

  const legacyLs = loadLegacyLocalVault(userId);
  const lsCount =
    legacyLs.records.length +
    legacyLs.medicines.length +
    legacyLs.vaccines.length +
    legacyLs.appointments.length +
    legacyLs.delegations.length;
  if (lsCount > 0) {
    sourcesInspected.push('localStorage (legacy vault)');
  }

  // Step 2: Optional initial read from remote source (e.g. Supabase prior to local-first cutover)
  let remoteBundle: RemoteMigrationSourceBundle | null = null;
  let supabaseCount = 0;
  if (loadRemoteBundle) {
    try {
      remoteBundle = await loadRemoteBundle();
      sourcesInspected.push('Supabase (initial one-time import)');
      supabaseCount =
        remoteBundle.records.length +
        remoteBundle.medicines.length +
        remoteBundle.vaccines.length +
        remoteBundle.appointments.length +
        remoteBundle.delegations.length;
      if (remoteBundle.warnings?.length) {
        warnings.push(...remoteBundle.warnings);
      }
    } catch (err: any) {
      warnings.push(err?.message || 'Remote source unavailable during migration; continued with local sources.');
    }
  }

  // Step 3: Save pre-migration snapshot before writing anything
  let snapshotSaved = false;
  try {
    await localVaultDB.setMetadata(`migration_snapshot_${userId}`, {
      capturedAt: new Date().toISOString(),
      currentIdb,
      legacyLs,
      legacyUnscopedRecords,
      supabaseCount,
    });
    snapshotSaved = true;
  } catch (err: any) {
    warnings.push(`Pre-migration snapshot warning: ${err?.message || 'could not store metadata'}`);
  }

  // Step 4 & 5: Merge preserving original IDs/timestamps & deduplicate
  const recordsMerge = dedupeByIdAndContent<MedicalRecord>([
    ...currentIdb.records,
    ...legacyLs.records,
    ...legacyUnscopedRecords,
    ...(remoteBundle?.records || []),
  ]);
  const medsMerge = dedupeByIdAndContent<UserMedicine>([
    ...currentIdb.medicines,
    ...legacyLs.medicines,
    ...(remoteBundle?.medicines || []),
  ]);
  const vaccinesMerge = dedupeByIdAndContent<VaccineItem>([
    ...currentIdb.vaccines,
    ...legacyLs.vaccines,
    ...(remoteBundle?.vaccines || []),
  ]);
  const apptsMerge = dedupeByIdAndContent<AppointmentItem>([
    ...currentIdb.appointments,
    ...legacyLs.appointments,
    ...(remoteBundle?.appointments || []),
  ]);
  const delegationsMerge = dedupeByIdAndContent<ActiveDelegation>([
    ...currentIdb.delegations,
    ...legacyLs.delegations,
    ...(remoteBundle?.delegations || []),
  ]);
  const auditMerge = dedupeByIdAndContent<AuditEvent>([
    ...currentIdb.auditLogs,
    ...legacyLs.auditLogs,
    ...(remoteBundle?.auditLogs || []),
  ]);
  const notifMerge = dedupeByIdAndContent<NotificationItem>([
    ...currentIdb.notifications,
    ...legacyLs.notifications,
    ...(remoteBundle?.notifications || []),
  ]);

  const totalDuplicatesSkipped =
    recordsMerge.duplicatesSkipped +
    medsMerge.duplicatesSkipped +
    vaccinesMerge.duplicatesSkipped +
    apptsMerge.duplicatesSkipped +
    delegationsMerge.duplicatesSkipped +
    auditMerge.duplicatesSkipped +
    notifMerge.duplicatesSkipped;

  const chosenProfile: PatientProfile =
    currentIdb.profile || remoteBundle?.profile || legacyLs.profile || fallbackProfile;

  // Step 6: Compute expected pre-write SHA-256 collection integrity hash
  const expectedDigest = await computeCollectionIntegrityHash(recordsMerge.merged);

  // Step 7: Write all migrated collections into account-isolated localVaultDB
  await localVaultDB.saveUserProfile(userId, chosenProfile);
  await Promise.all([
    localVaultDB.replaceUserCollection(userId, 'health_records', recordsMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'user_medicines', medsMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'vaccinations', vaccinesMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'appointments', apptsMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'shared_delegations', delegationsMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'audit_logs', auditMerge.merged),
    localVaultDB.replaceUserCollection(userId, 'notifications', notifMerge.merged),
  ]);

  // Step 8: Re-read localVaultDB and verify exact counts
  const verifiedVault = await localVaultDB.loadUserVault(userId);
  const verifiedCountsMatch =
    verifiedVault.records.length === recordsMerge.merged.length &&
    verifiedVault.medicines.length === medsMerge.merged.length &&
    verifiedVault.vaccines.length === vaccinesMerge.merged.length &&
    verifiedVault.appointments.length === apptsMerge.merged.length &&
    verifiedVault.delegations.length === delegationsMerge.merged.length;

  // Step 9: Verify post-write integrity hash
  const actualDigest = await computeCollectionIntegrityHash(verifiedVault.records);
  const integrityCheckPassed = expectedDigest === actualDigest;

  if (!verifiedCountsMatch) {
    warnings.push('Post-migration record count check differed from expected count.');
  }
  if (!integrityCheckPassed) {
    warnings.push('Post-migration SHA-256 collection integrity digest mismatch.');
  }

  // Step 10: Generate, persist, and return MigrationReport (retaining old cloud/source records safely)
  const report: MigrationReport = {
    userId,
    migratedAt: new Date().toISOString(),
    sourcesInspected,
    sourceCounts: {
      localStorage: lsCount,
      legacyIndexedDb: legacyUnscopedRecords.length,
      supabase: supabaseCount,
    },
    migratedCounts: {
      records: verifiedVault.records.length,
      medicines: verifiedVault.medicines.length,
      vaccinations: verifiedVault.vaccines.length,
      appointments: verifiedVault.appointments.length,
      delegations: verifiedVault.delegations.length,
      auditLogs: verifiedVault.auditLogs.length,
      notifications: verifiedVault.notifications.length,
    },
    duplicatesSkipped: totalDuplicatesSkipped,
    verifiedCountsMatch,
    integrityCheckPassed,
    snapshotSaved,
    oldCloudDataRetained: true,
    warnings,
  };

  await localVaultDB.saveMigrationReport(userId, report);
  return report;
}
