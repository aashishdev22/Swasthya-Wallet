/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Local-First Persistent Vault Storage Engine
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Implements:
 * - Account-isolated persistent Web IndexedDB storage (DB_VERSION 3)
 * - Structured repositories for Health Records, Medicines, Vaccinations, Appointments,
 *   Delegations, Audit Logs, Notifications, Citizen Profile, Backup History & Migration Reports
 * - Explicit non-silent failure if persistent browser storage (IndexedDB) is unavailable
 * - Clean LocalVaultAdapter contract ready for Capacitor Encrypted SQLite on Android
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
  getNativeAndroidSqlitePlugin,
  isNativeAndroidEncryptedSqliteActive,
} from './androidSqliteBridge.ts';

const DB_NAME = 'swasthya_wallet_vault_db';
const DB_VERSION = 3;

export class PersistentStorageUnavailableError extends Error {
  constructor(
    message = 'Persistent local device storage (IndexedDB) is unavailable or blocked in this browser. Swasthya Wallet will not silently store medical records in temporary memory.'
  ) {
    super(message);
    this.name = 'PersistentStorageUnavailableError';
  }
}

export interface StoredRecord {
  id: string;
  userId?: string;
  data: any;
  updatedAt: number;
  syncState: 'synced' | 'pending' | 'failed';
  version: number;
}

export interface SyncQueueItem {
  id: string;
  userId?: string;
  action: 'insert' | 'update' | 'delete';
  collection: 'records' | 'prescriptions' | 'reports';
  payload: any;
  timestamp: number;
  attempts: number;
}

export interface LocalStorageStats {
  recordsCount: number;
  prescriptionsCount: number;
  reportsCount: number;
  medicinesCount?: number;
  vaccinesCount?: number;
  appointmentsCount?: number;
  pendingSyncCount: number;
  databaseSizeBytes: number;
  lastLocalSaveTimestamp: number | null;
  storageEngine: 'IndexedDB' | 'AndroidSQLite' | 'Unavailable';
}

export interface BackupHistoryEntry {
  backupId: string;
  userId: string;
  fileId?: string;
  fileName: string;
  createdAt: string;
  recordsCount: number;
  digest: string;
  kdf: 'PBKDF2-SHA256' | 'SHA256-LEGACY';
  status: 'Backup completed' | 'Backup failed' | 'Restore verified';
}

export interface MigrationReport {
  userId: string;
  migratedAt: string;
  sourcesInspected: string[];
  sourceCounts: {
    localStorage: number;
    legacyIndexedDb: number;
    supabase: number;
  };
  migratedCounts: {
    records: number;
    medicines: number;
    vaccinations: number;
    appointments: number;
    delegations: number;
    auditLogs: number;
    notifications: number;
  };
  duplicatesSkipped: number;
  verifiedCountsMatch: boolean;
  integrityCheckPassed: boolean;
  snapshotSaved: boolean;
  oldCloudDataRetained: boolean;
  warnings: string[];
}

export interface UserLocalVaultBundle {
  profile: PatientProfile | null;
  records: MedicalRecord[];
  medicines: UserMedicine[];
  vaccines: VaccineItem[];
  appointments: AppointmentItem[];
  delegations: ActiveDelegation[];
  auditLogs: AuditEvent[];
  notifications: NotificationItem[];
}

export interface LocalVaultAdapter {
  readonly engineName: 'IndexedDB' | 'AndroidSQLite';
  isPersistentStorageSupported(): boolean;
  loadUserVault(userId: string): Promise<UserLocalVaultBundle>;
  saveUserProfile(userId: string, profile: PatientProfile): Promise<void>;
  saveHealthRecord(record: MedicalRecord, syncState?: 'synced' | 'pending' | 'failed', userId?: string): Promise<void>;
  getHealthRecords(userId?: string): Promise<MedicalRecord[]>;
  deleteHealthRecord(id: string, userId?: string): Promise<void>;
  replaceUserCollection<T extends { id: string }>(
    userId: string,
    storeName:
      | 'health_records'
      | 'user_medicines'
      | 'vaccinations'
      | 'appointments'
      | 'shared_delegations'
      | 'audit_logs'
      | 'notifications',
    items: T[]
  ): Promise<void>;
}

const USER_SCOPED_COLLECTIONS = [
  'user_profiles',
  'user_medicines',
  'vaccinations',
  'appointments',
  'shared_delegations',
  'audit_logs',
  'notifications',
  'migration_reports',
  'backup_history',
] as const;

export function makeUserScopedKey(userId: string, itemId: string): string {
  return `${userId}::${itemId}`;
}

export function isPersistentBrowserStorageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
}

export function isAndroidEncryptedSqliteAvailable(): boolean {
  return isNativeAndroidEncryptedSqliteActive();
}

class IndexedDBVault implements LocalVaultAdapter {
  public get engineName(): 'IndexedDB' | 'AndroidSQLite' {
    return isAndroidEncryptedSqliteAvailable() ? 'AndroidSQLite' : 'IndexedDB';
  }
  private db: IDBDatabase | null = null;
  private isReadyPromise: Promise<IDBDatabase>;
  private testMemoryOverride: {
    stores: Map<string, Map<string, any>>;
  } | null = null;

  constructor() {
    if (typeof window === 'undefined' || isAndroidEncryptedSqliteAvailable()) {
      this.isReadyPromise = Promise.reject(new PersistentStorageUnavailableError());
      this.isReadyPromise.catch(() => {});
    } else {
      this.isReadyPromise = this.init();
    }
  }

  public isPersistentStorageSupported(): boolean {
    return isAndroidEncryptedSqliteAvailable() || isPersistentBrowserStorageAvailable() || Boolean(this.testMemoryOverride);
  }

  public enableIsolatedTestDriverForNode(): void {
    if (typeof window !== 'undefined') {
      throw new Error('Test storage driver cannot be enabled inside browser runtime.');
    }
    this.testMemoryOverride = { stores: new Map() };
  }

  public resetTestDriverForNode(): void {
    if (this.testMemoryOverride) {
      this.testMemoryOverride.stores.clear();
    }
  }

  private getTestStore(storeName: string): Map<string, any> {
    if (!this.testMemoryOverride) {
      throw new PersistentStorageUnavailableError();
    }
    if (!this.testMemoryOverride.stores.has(storeName)) {
      this.testMemoryOverride.stores.set(storeName, new Map());
    }
    return this.testMemoryOverride.stores.get(storeName)!;
  }

  private init(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      if (!isPersistentBrowserStorageAvailable()) {
        reject(new PersistentStorageUnavailableError());
        return;
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains('health_records')) {
          const recStore = db.createObjectStore('health_records', { keyPath: 'id' });
          recStore.createIndex('syncState', 'syncState', { unique: false });
          recStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          recStore.createIndex('userId', 'userId', { unique: false });
        } else {
          const recStore = request.transaction?.objectStore('health_records');
          if (recStore && !recStore.indexNames.contains('userId')) {
            recStore.createIndex('userId', 'userId', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains('prescriptions')) {
          const presStore = db.createObjectStore('prescriptions', { keyPath: 'id' });
          presStore.createIndex('system', 'system', { unique: false });
          presStore.createIndex('syncState', 'syncState', { unique: false });
        }

        if (!db.objectStoreNames.contains('medical_reports')) {
          db.createObjectStore('medical_reports', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('sync_queue')) {
          const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id' });
          queueStore.createIndex('timestamp', 'timestamp', { unique: false });
        }

        if (!db.objectStoreNames.contains('medicine_cache')) {
          db.createObjectStore('medicine_cache', { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains('vault_metadata')) {
          db.createObjectStore('vault_metadata', { keyPath: 'key' });
        }

        for (const storeName of USER_SCOPED_COLLECTIONS) {
          if (!db.objectStoreNames.contains(storeName)) {
            const store = db.createObjectStore(storeName, { keyPath: 'scopedKey' });
            store.createIndex('userId', 'userId', { unique: false });
          }
        }
      };

      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };

      request.onerror = () => {
        reject(new PersistentStorageUnavailableError(request.error?.message || 'Failed to open IndexedDB vault.'));
      };
    });
  }

  private async requireDB(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    if (typeof window === 'undefined') {
      throw new PersistentStorageUnavailableError();
    }
    this.db = await this.isReadyPromise;
    return this.db;
  }

  private async putItem(storeName: string, value: any): Promise<void> {
    if (this.testMemoryOverride) {
      const store = this.getTestStore(storeName);
      const pk = value.scopedKey || value.id || value.key;
      store.set(String(pk), structuredClone(value));
      return;
    }
    if (isAndroidEncryptedSqliteAvailable()) {
      const pk = String(value.scopedKey || value.id || value.key);
      await getNativeAndroidSqlitePlugin().putItem({
        storeName,
        entryKey: pk,
        userId: typeof value.userId === 'string' ? value.userId : '',
        value,
      });
      return;
    }
    const db = await this.requireDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(value);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error(`Failed writing to ${storeName}`));
    });
  }

  private async getAllItems(storeName: string): Promise<any[]> {
    if (this.testMemoryOverride) {
      return Array.from(this.getTestStore(storeName).values()).map((v) => structuredClone(v));
    }
    if (isAndroidEncryptedSqliteAvailable()) {
      const res = await getNativeAndroidSqlitePlugin().getAllItems({ storeName });
      return Array.isArray(res?.items) ? res.items : [];
    }
    const db = await this.requireDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error || new Error(`Failed reading ${storeName}`));
    });
  }

  private async deleteItem(storeName: string, key: string): Promise<void> {
    if (this.testMemoryOverride) {
      this.getTestStore(storeName).delete(key);
      return;
    }
    if (isAndroidEncryptedSqliteAvailable()) {
      await getNativeAndroidSqlitePlugin().deleteItem({ storeName, entryKey: key });
      return;
    }
    const db = await this.requireDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error || new Error(`Failed deleting from ${storeName}`));
    });
  }

  private async getAllByUser<T>(storeName: string, userId: string): Promise<T[]> {
    if (this.testMemoryOverride) {
      return Array.from(this.getTestStore(storeName).values())
        .filter((row: any) => row.userId === userId)
        .map((row: any) => structuredClone(row.data as T));
    }
    if (isAndroidEncryptedSqliteAvailable()) {
      const res = await getNativeAndroidSqlitePlugin().getAllByUser({ storeName, userId });
      const rows = Array.isArray(res?.items) ? res.items : [];
      return rows.map((r: any) => (r?.data !== undefined ? (r.data as T) : (r as T)));
    }
    const db = await this.requireDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      if (store.indexNames.contains('userId')) {
        const idx = store.index('userId');
        const req = idx.getAll(userId);
        req.onsuccess = () => resolve((req.result || []).map((r: any) => r.data as T));
        req.onerror = () => reject(req.error);
      } else {
        const req = store.getAll();
        req.onsuccess = () =>
          resolve((req.result || []).filter((r: any) => r.userId === userId).map((r: any) => r.data as T));
        req.onerror = () => reject(req.error);
      }
    });
  }

  async setMetadata(key: string, value: any): Promise<void> {
    await this.putItem('vault_metadata', {
      key,
      value,
      updatedAt: Date.now(),
    });
  }

  async getMetadata<T = any>(key: string): Promise<T | null> {
    if (this.testMemoryOverride) {
      const hit = this.getTestStore('vault_metadata').get(key);
      return hit ? (structuredClone(hit.value) as T) : null;
    }
    if (isAndroidEncryptedSqliteAvailable()) {
      const res = await getNativeAndroidSqlitePlugin().getByKey({ storeName: 'vault_metadata', entryKey: key });
      return res?.item ? (res.item.value as T) : null;
    }
    const db = await this.requireDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('vault_metadata', 'readonly');
      const store = tx.objectStore('vault_metadata');
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? (req.result.value as T) : null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveUserProfile(userId: string, profile: PatientProfile): Promise<void> {
    await this.putItem('user_profiles', {
      scopedKey: makeUserScopedKey(userId, 'profile'),
      userId,
      data: profile,
      updatedAt: Date.now(),
    });
    await this.setMetadata('last_local_save_ts', Date.now());
  }

  async getUserProfile(userId: string): Promise<PatientProfile | null> {
    const rows = await this.getAllByUser<PatientProfile>('user_profiles', userId);
    return rows[0] || null;
  }

  async saveHealthRecord(
    record: MedicalRecord,
    syncState: 'synced' | 'pending' | 'failed' = 'synced',
    explicitUserId?: string
  ): Promise<void> {
    const ownerId = explicitUserId || record.userId || 'local_default';
    const item: StoredRecord = {
      id: ownerId === 'local_default' ? record.id : makeUserScopedKey(ownerId, record.id),
      userId: ownerId,
      data: { ...record, userId: ownerId },
      updatedAt: record.updatedAt || Date.now(),
      syncState,
      version: Math.max(1, record.version || 1),
    };
    await this.putItem('health_records', item);
    await this.setMetadata('last_local_save_ts', Date.now());
  }

  async getHealthRecords(userId?: string): Promise<MedicalRecord[]> {
    const all: StoredRecord[] = await this.getAllItems('health_records');
    const filtered = userId
      ? all.filter((row) => row.userId === userId || row.data?.userId === userId)
      : all;
    return filtered.map((item) => item.data as MedicalRecord);
  }

  async getLegacyUnscopedHealthRecords(): Promise<MedicalRecord[]> {
    const all: StoredRecord[] = await this.getAllItems('health_records');
    return all
      .filter((row) => !row.userId && !row.data?.userId)
      .map((row) => row.data as MedicalRecord);
  }

  async deleteHealthRecord(id: string, userId?: string): Promise<void> {
    if (userId) {
      await this.deleteItem('health_records', makeUserScopedKey(userId, id));
    }
    await this.deleteItem('health_records', id);
    await this.setMetadata('last_local_save_ts', Date.now());
  }

  async saveScopedEntity(
    userId: string,
    storeName:
      | 'user_medicines'
      | 'vaccinations'
      | 'appointments'
      | 'shared_delegations'
      | 'audit_logs'
      | 'notifications',
    item: { id: string } & Record<string, any>
  ): Promise<void> {
    await this.putItem(storeName, {
      scopedKey: makeUserScopedKey(userId, item.id),
      id: item.id,
      userId,
      data: { ...item, userId },
      updatedAt: Date.now(),
    });
    await this.setMetadata('last_local_save_ts', Date.now());
  }

  async deleteScopedEntity(
    userId: string,
    storeName:
      | 'user_medicines'
      | 'vaccinations'
      | 'appointments'
      | 'shared_delegations'
      | 'audit_logs'
      | 'notifications',
    itemId: string
  ): Promise<void> {
    await this.deleteItem(storeName, makeUserScopedKey(userId, itemId));
    await this.setMetadata('last_local_save_ts', Date.now());
  }

  async replaceUserCollection<T extends { id: string }>(
    userId: string,
    storeName:
      | 'health_records'
      | 'user_medicines'
      | 'vaccinations'
      | 'appointments'
      | 'shared_delegations'
      | 'audit_logs'
      | 'notifications',
    items: T[]
  ): Promise<void> {
    if (storeName === 'health_records') {
      const existing = await this.getHealthRecords(userId);
      for (const old of existing) {
        if (!items.some((i) => i.id === old.id)) {
          await this.deleteHealthRecord(old.id, userId);
        }
      }
      for (const item of items) {
        await this.saveHealthRecord(item as unknown as MedicalRecord, 'synced', userId);
      }
      return;
    }

    const existing = await this.getAllByUser<T>(storeName, userId);
    for (const old of existing) {
      if (!items.some((i) => i.id === old.id)) {
        await this.deleteScopedEntity(userId, storeName, old.id);
      }
    }
    for (const item of items) {
      await this.saveScopedEntity(userId, storeName, item);
    }
  }

  async loadUserVault(userId: string): Promise<UserLocalVaultBundle> {
    const [profile, records, medicines, vaccines, appointments, delegations, auditLogs, notifications] =
      await Promise.all([
        this.getUserProfile(userId),
        this.getHealthRecords(userId),
        this.getAllByUser<UserMedicine>('user_medicines', userId),
        this.getAllByUser<VaccineItem>('vaccinations', userId),
        this.getAllByUser<AppointmentItem>('appointments', userId),
        this.getAllByUser<ActiveDelegation>('shared_delegations', userId),
        this.getAllByUser<AuditEvent>('audit_logs', userId),
        this.getAllByUser<NotificationItem>('notifications', userId),
      ]);

    return {
      profile,
      records,
      medicines,
      vaccines,
      appointments,
      delegations,
      auditLogs,
      notifications,
    };
  }

  async saveMigrationReport(userId: string, report: MigrationReport): Promise<void> {
    await this.putItem('migration_reports', {
      scopedKey: makeUserScopedKey(userId, 'latest_migration'),
      userId,
      data: report,
      updatedAt: Date.now(),
    });
  }

  async getMigrationReport(userId: string): Promise<MigrationReport | null> {
    const rows = await this.getAllByUser<MigrationReport>('migration_reports', userId);
    return rows[0] || null;
  }

  async recordBackupHistory(userId: string, entry: BackupHistoryEntry): Promise<void> {
    await this.putItem('backup_history', {
      scopedKey: makeUserScopedKey(userId, entry.backupId),
      userId,
      data: entry,
      updatedAt: Date.now(),
    });
  }

  async getBackupHistory(userId: string): Promise<BackupHistoryEntry[]> {
    const rows = await this.getAllByUser<BackupHistoryEntry>('backup_history', userId);
    return rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async savePrescription(prescription: any, syncState: 'synced' | 'pending' = 'pending'): Promise<void> {
    await this.putItem('prescriptions', {
      id: prescription.id,
      data: prescription,
      system: prescription.medicalSystem,
      syncState,
      updatedAt: Date.now(),
    });
  }

  async getPrescriptions(): Promise<any[]> {
    const rows = await this.getAllItems('prescriptions');
    return rows.map((item: any) => item.data);
  }

  async enqueueSyncAction(
    action: 'insert' | 'update' | 'delete',
    collection: 'records' | 'prescriptions' | 'reports',
    payload: any,
    userId?: string
  ): Promise<void> {
    const queueItem: SyncQueueItem = {
      id: `sync_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      action,
      collection,
      payload,
      timestamp: Date.now(),
      attempts: 0,
    };
    await this.putItem('sync_queue', queueItem);
  }

  async getPendingSyncQueue(userId?: string): Promise<SyncQueueItem[]> {
    const rows: SyncQueueItem[] = await this.getAllItems('sync_queue');
    if (!userId) return rows;
    return rows.filter((r) => !r.userId || r.userId === userId);
  }

  async clearSyncQueueItem(id: string): Promise<void> {
    await this.deleteItem('sync_queue', id);
  }

  async getStorageStats(userId?: string): Promise<LocalStorageStats> {
    try {
      if (this.testMemoryOverride) {
        const records = await this.getHealthRecords(userId);
        const queue = await this.getPendingSyncQueue(userId);
        const medicinesCount = userId ? (await this.getAllByUser('user_medicines', userId)).length : 0;
        const vaccinesCount = userId ? (await this.getAllByUser('vaccinations', userId)).length : 0;
        const appointmentsCount = userId ? (await this.getAllByUser('appointments', userId)).length : 0;
        return {
          recordsCount: records.length,
          prescriptionsCount: records.filter((r) => r.category === 'prescription').length,
          reportsCount: records.filter((r) => r.category === 'lab' || r.category === 'imaging').length,
          medicinesCount,
          vaccinesCount,
          appointmentsCount,
          pendingSyncCount: queue.length,
          databaseSizeBytes: records.length * 1024,
          lastLocalSaveTimestamp: (await this.getMetadata<number>('last_local_save_ts')) || Date.now(),
          storageEngine: 'IndexedDB',
        };
      }

      if (isAndroidEncryptedSqliteAvailable()) {
        const records = await this.getHealthRecords(userId);
        const queue = await this.getPendingSyncQueue(userId);
        const medicinesCount = userId ? (await this.getAllByUser('user_medicines', userId)).length : 0;
        const vaccinesCount = userId ? (await this.getAllByUser('vaccinations', userId)).length : 0;
        const appointmentsCount = userId ? (await this.getAllByUser('appointments', userId)).length : 0;
        const sizeRes = await getNativeAndroidSqlitePlugin().getDatabaseSizeBytes().catch(() => ({ sizeBytes: 0 }));
        return {
          recordsCount: records.length,
          prescriptionsCount: records.filter((r) => r.category === 'prescription').length,
          reportsCount: records.filter((r) => r.category === 'lab' || r.category === 'imaging').length,
          medicinesCount,
          vaccinesCount,
          appointmentsCount,
          pendingSyncCount: queue.length,
          databaseSizeBytes: sizeRes?.sizeBytes || records.length * 4096,
          lastLocalSaveTimestamp: await this.getMetadata<number>('last_local_save_ts'),
          storageEngine: 'AndroidSQLite',
        };
      }

      const db = await this.requireDB();
      const records = await this.getHealthRecords(userId);
      const queue = await this.getPendingSyncQueue(userId);
      const prescriptionsCount =
        records.filter((r) => r.category === 'prescription').length || (await this.countStore(db, 'prescriptions'));
      const reportsCount =
        records.filter((r) => r.category === 'lab' || r.category === 'imaging').length ||
        (await this.countStore(db, 'medical_reports'));
      const medicinesCount = userId ? (await this.getAllByUser('user_medicines', userId)).length : 0;
      const vaccinesCount = userId ? (await this.getAllByUser('vaccinations', userId)).length : 0;
      const appointmentsCount = userId ? (await this.getAllByUser('appointments', userId)).length : 0;

      let databaseSizeBytes = records.length * 12000;
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
        try {
          const estimate = await navigator.storage.estimate();
          if (typeof estimate.usage === 'number') databaseSizeBytes = estimate.usage;
        } catch {
          // ignore
        }
      }

      return {
        recordsCount: records.length,
        prescriptionsCount,
        reportsCount,
        medicinesCount,
        vaccinesCount,
        appointmentsCount,
        pendingSyncCount: queue.length,
        databaseSizeBytes,
        lastLocalSaveTimestamp: await this.getMetadata<number>('last_local_save_ts'),
        storageEngine: isAndroidEncryptedSqliteAvailable() ? 'AndroidSQLite' : 'IndexedDB',
      };
    } catch {
      return {
        recordsCount: 0,
        prescriptionsCount: 0,
        reportsCount: 0,
        medicinesCount: 0,
        vaccinesCount: 0,
        appointmentsCount: 0,
        pendingSyncCount: 0,
        databaseSizeBytes: 0,
        lastLocalSaveTimestamp: null,
        storageEngine: 'Unavailable',
      };
    }
  }

  private countStore(db: IDBDatabase, storeName: string): Promise<number> {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
  }
}

export const localVaultDB = new IndexedDBVault();
