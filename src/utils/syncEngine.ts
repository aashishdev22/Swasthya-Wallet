/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Local-First Vault Backup & Connectivity Engine
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Architecture:
 * - Primary medical source of truth: Local encrypted device vault (IndexedDB / Android SQLite adapter)
 * - Supabase is strictly decoupled from ongoing medical-data storage/sync (Firebase Auth & local vault active)
 * - Google Drive serves exclusively as encrypted user-controlled backup & restore with
 *   PBKDF2-SHA-256 + AES-256-GCM + SHA-256 integrity checks
 */

import {
  BackupHistoryEntry,
  localVaultDB,
  LocalStorageStats,
} from './indexedDb.ts';
import {
  upsertRecordToDrive,
  backupRecordsToDrive,
  deleteDriveFileForRecord,
  getDriveStatus,
  getDriveFileId,
  hasSessionBackupPassphrase,
  setSessionBackupPassphrase,
} from './googleDrive.ts';
import { MedicalRecord } from '../types/health.ts';

export type SyncStatusState =
  | 'Saved on this device'
  | 'Backing up...'
  | 'Backup pending'
  | 'Backup completed'
  | 'Backup failed'
  | 'Restore verified';

export interface SyncStatusInfo {
  state: SyncStatusState;
  lastSyncTimestamp: number | null;
  pendingCount: number;
  isOnline: boolean;
  driveConnected: boolean;
  driveAccount: string | null;
  scheduledBackupEnabled: boolean;
  passphraseConfigured: boolean;
  localStorageStats: LocalStorageStats | null;
  errorMessage?: string;
}

export interface ConflictResolutionResult {
  hasConflict: boolean;
  resolution: 'local_newer' | 'remote_newer' | 'equal' | 'diverged';
  winner: MedicalRecord;
}

const SCHEDULED_BACKUP_CONSENT_KEY = 'swasthya_scheduled_backup_consent_v1';
const LAST_BACKUP_TS_KEY = 'swasthya_last_backup_timestamp';

/**
 * Pure conflict-detection and version resolution helper.
 */
export function detectRecordConflict(
  localRecord: MedicalRecord,
  remoteRecord: MedicalRecord
): ConflictResolutionResult {
  const localVer = localRecord.version || 1;
  const remoteVer = remoteRecord.version || 1;
  const localTime = localRecord.updatedAt || 0;
  const remoteTime = remoteRecord.updatedAt || 0;

  if (localVer === remoteVer && localRecord.sha256 === remoteRecord.sha256) {
    return { hasConflict: false, resolution: 'equal', winner: localRecord };
  }

  if (localVer === remoteVer && localRecord.sha256 !== remoteRecord.sha256) {
    const winner = localTime >= remoteTime ? localRecord : remoteRecord;
    return {
      hasConflict: true,
      resolution: 'diverged',
      winner: { ...winner, version: Math.max(localVer, remoteVer) + 1 },
    };
  }

  if (localVer > remoteVer) {
    return { hasConflict: true, resolution: 'local_newer', winner: localRecord };
  }

  return { hasConflict: true, resolution: 'remote_newer', winner: remoteRecord };
}

/**
 * Exponential backoff delay calculation for optional consented Drive backup retries.
 */
export function nextRetryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.min(attempt, 6));
  return Math.min(60000, 1500 * Math.pow(2, safeAttempt));
}

type SyncStatusListener = (info: SyncStatusInfo) => void;

class LocalFirstBackupEngine {
  private currentState: SyncStatusState = 'Saved on this device';
  private lastSyncTimestamp: number | null = null;
  private pendingCount: number = 0;
  private isOnline: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private listeners: Set<SyncStatusListener> = new Set();
  private isBackingUp: boolean = false;
  private storageStats: LocalStorageStats | null = null;
  private retryTimer: any = null;
  private retryAttempt: number = 0;
  private lastErrorMessage: string | undefined = undefined;
  private activeUserId: string | null = null;
  private scheduledBackupEnabled: boolean = false;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleNetworkChange(true));
      window.addEventListener('offline', () => this.handleNetworkChange(false));

      try {
        const savedTime = localStorage.getItem(LAST_BACKUP_TS_KEY);
        if (savedTime) {
          this.lastSyncTimestamp = parseInt(savedTime, 10);
        }
        const savedConsent = localStorage.getItem(SCHEDULED_BACKUP_CONSENT_KEY);
        this.scheduledBackupEnabled = savedConsent === 'true';
      } catch {
        // ignore storage restrictions
      }
    }
  }

  public setActiveUserId(userId: string | null) {
    this.activeUserId = userId;
    this.refreshStats();
  }

  public setBackupPassphrase(passphrase: string | null) {
    setSessionBackupPassphrase(passphrase);
    this.notify();
  }

  public setScheduledBackupConsent(enabled: boolean) {
    this.scheduledBackupEnabled = enabled;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SCHEDULED_BACKUP_CONSENT_KEY, enabled ? 'true' : 'false');
      }
    } catch {
      // ignore
    }
    this.notify();
    if (enabled && this.isOnline && getDriveStatus().isConnected && hasSessionBackupPassphrase()) {
      this.processPendingQueue();
    }
  }

  public getScheduledBackupConsent(): boolean {
    return this.scheduledBackupEnabled;
  }

  public init() {
    this.refreshStats();
    this.registerBackgroundSyncTag();
    if (this.scheduledBackupEnabled) {
      setTimeout(() => {
        this.processPendingQueue();
      }, 1200);
    }
  }

  private async registerBackgroundSyncTag() {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg: any = await navigator.serviceWorker.getRegistration();
        if (reg && 'sync' in reg) {
          await reg.sync.register('swasthya-health-backup');
        }
      }
    } catch {
      // Foreground retry handles queued backups when online & consented
    }
  }

  public subscribe(listener: SyncStatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => this.listeners.delete(listener);
  }

  public getStatus(): SyncStatusInfo {
    const driveStatus = getDriveStatus();
    return {
      state: this.currentState,
      lastSyncTimestamp: this.lastSyncTimestamp,
      pendingCount: this.pendingCount,
      isOnline: this.isOnline,
      driveConnected: driveStatus.isConnected,
      driveAccount: driveStatus.userEmail,
      scheduledBackupEnabled: this.scheduledBackupEnabled,
      passphraseConfigured: hasSessionBackupPassphrase(),
      localStorageStats: this.storageStats,
      errorMessage: this.lastErrorMessage,
    };
  }

  private notify() {
    const info = this.getStatus();
    this.listeners.forEach((listener) => {
      try {
        listener(info);
      } catch (err) {
        console.error('[BackupEngine] Listener callback error:', err);
      }
    });
  }

  private setSyncState(newState: SyncStatusState, errorMessage?: string) {
    this.currentState = newState;
    this.lastErrorMessage = errorMessage;
    this.notify();
  }

  private clearRetryTimer() {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleRetry() {
    this.clearRetryTimer();
    if (!this.isOnline || !this.scheduledBackupEnabled || this.retryAttempt >= 5) return;
    const delay = nextRetryDelayMs(this.retryAttempt);
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.processPendingQueue();
    }, delay);
  }

  public async refreshStats() {
    try {
      this.storageStats = await localVaultDB.getStorageStats(this.activeUserId || undefined);
      const queue = await localVaultDB.getPendingSyncQueue(this.activeUserId || undefined);
      this.pendingCount = queue.length;
      if (this.pendingCount > 0 && this.currentState === 'Backup completed') {
        this.currentState = 'Backup pending';
      }
      this.notify();
    } catch {
      // ignore
    }
  }

  private handleNetworkChange(online: boolean) {
    this.isOnline = online;
    if (online) {
      this.retryAttempt = 0;
      this.setSyncState(this.pendingCount > 0 ? 'Backup pending' : 'Saved on this device');
      if (this.scheduledBackupEnabled) {
        this.processPendingQueue();
      }
    } else {
      this.clearRetryTimer();
      this.setSyncState(this.pendingCount > 0 ? 'Backup pending' : 'Saved on this device');
    }
  }

  /**
   * Local-First Save Workflow:
   * 1. Version and persist immediately to local device storage (IndexedDB).
   * 2. Never write medical data to Supabase.
   * 3. Only upload encrypted backup to Google Drive if user consented to scheduled backup,
   *    Google Drive is connected, and a backup passphrase is active in session.
   */
  public async autoSaveRecord(
    record: MedicalRecord,
    _patientName: string = 'Swasthya Citizen'
  ): Promise<{ localSuccess: boolean; cloudSuccess: boolean; versionedRecord: MedicalRecord; error?: string }> {
    const ownerId = this.activeUserId || record.userId;
    const versionedRecord: MedicalRecord = {
      ...record,
      userId: ownerId,
      version: (record.version || 0) + 1,
      updatedAt: Date.now(),
      driveFileId: record.driveFileId || getDriveFileId(record.id) || undefined,
    };

    const driveConnected = getDriveStatus().isConnected;
    const canAutoBackup = driveConnected && this.scheduledBackupEnabled && hasSessionBackupPassphrase();

    // 1. Primary persistent local save (must fail explicitly if persistent storage is unavailable)
    await localVaultDB.saveHealthRecord(
      versionedRecord,
      canAutoBackup ? 'pending' : 'synced',
      ownerId
    );
    const localSuccess = true;

    if (!canAutoBackup) {
      // Local-first default when Drive auto-backup is not enabled or passphrase not unlocked
      this.setSyncState('Saved on this device');
      await this.refreshStats();
      return { localSuccess, cloudSuccess: false, versionedRecord };
    }

    if (!this.isOnline) {
      await localVaultDB.enqueueSyncAction('insert', 'records', versionedRecord, ownerId);
      this.setSyncState('Backup pending', 'Offline — saved on this device. Encrypted backup queued.');
      await this.refreshStats();
      return { localSuccess, cloudSuccess: false, versionedRecord };
    }

    this.setSyncState('Backing up...');
    let cloudSuccess = false;
    try {
      const driveRes = await upsertRecordToDrive(versionedRecord);
      if (driveRes.success) {
        cloudSuccess = true;
        if (driveRes.fileId) {
          versionedRecord.driveFileId = driveRes.fileId;
        }
        await localVaultDB.saveHealthRecord(versionedRecord, 'synced', ownerId);
        this.lastSyncTimestamp = Date.now();
        this.retryAttempt = 0;
        this.clearRetryTimer();
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LAST_BACKUP_TS_KEY, String(this.lastSyncTimestamp));
        }
        this.setSyncState('Backup completed');
      } else {
        await localVaultDB.enqueueSyncAction('insert', 'records', versionedRecord, ownerId);
        this.setSyncState('Backup failed', driveRes.error || 'Encrypted Google Drive backup deferred.');
        this.scheduleRetry();
      }
    } catch (err: any) {
      await localVaultDB.enqueueSyncAction('insert', 'records', versionedRecord, ownerId);
      this.setSyncState('Backup failed', err?.message || 'Encrypted Google Drive backup failed.');
      this.scheduleRetry();
    }

    await this.refreshStats();
    return { localSuccess, cloudSuccess, versionedRecord };
  }

  /**
   * Delete record from primary local vault, and optionally remove encrypted Drive copy.
   */
  public async autoDeleteRecord(
    recordId: string,
    policy: 'delete_everywhere' | 'local_only' | 'archive' = 'delete_everywhere'
  ): Promise<void> {
    const ownerId = this.activeUserId || undefined;
    try {
      if (policy === 'delete_everywhere' || policy === 'local_only') {
        await localVaultDB.deleteHealthRecord(recordId, ownerId);
      }

      if (policy === 'delete_everywhere' && getDriveStatus().isConnected) {
        if (!this.isOnline) {
          await localVaultDB.enqueueSyncAction('delete', 'records', { id: recordId }, ownerId);
          this.setSyncState('Backup pending', 'Local deletion saved. Drive backup cleanup queued.');
        } else {
          this.setSyncState('Backing up...');
          const driveDel = await deleteDriveFileForRecord(recordId);
          if (driveDel.success) {
            this.setSyncState('Saved on this device');
          } else {
            await localVaultDB.enqueueSyncAction('delete', 'records', { id: recordId }, ownerId);
            this.setSyncState('Backup failed', driveDel.error || 'Drive deletion queued.');
          }
        }
      } else {
        this.setSyncState('Saved on this device');
      }
    } catch (err: any) {
      console.error('[BackupEngine] Delete failed:', err);
      this.setSyncState('Backup failed', err?.message || 'Delete operation failed.');
    }
    await this.refreshStats();
  }

  /**
   * Process queued Google Drive backups idempotently when consented & connected.
   */
  public async processPendingQueue(): Promise<number> {
    if (this.isBackingUp || !this.isOnline) return 0;

    const driveStatus = getDriveStatus();
    if (!driveStatus.isConnected || !this.scheduledBackupEnabled || !hasSessionBackupPassphrase()) {
      return 0;
    }

    this.isBackingUp = true;
    try {
      const queue = await localVaultDB.getPendingSyncQueue(this.activeUserId || undefined);
      if (queue.length === 0) {
        this.clearRetryTimer();
        return 0;
      }

      this.setSyncState('Backing up...');
      let processed = 0;

      const latestActionById = new Map<string, { action: string; payload: any; queueIds: string[] }>();
      for (const item of queue) {
        if (item.collection !== 'records' || !item.payload) continue;
        const recId = item.payload.id || item.id;
        const existing = latestActionById.get(recId);
        const queueIds = existing ? [...existing.queueIds, item.id] : [item.id];
        latestActionById.set(recId, { action: item.action, payload: item.payload, queueIds });
      }

      let anyFailure = false;
      let lastErr: string | undefined;

      for (const [, entry] of latestActionById.entries()) {
        if (entry.action === 'delete') {
          const driveDel = await deleteDriveFileForRecord(entry.payload.id);
          if (driveDel.success) {
            for (const qId of entry.queueIds) {
              await localVaultDB.clearSyncQueueItem(qId);
              processed++;
            }
          } else {
            anyFailure = true;
            lastErr = driveDel.error || 'Pending Drive cleanup failed';
          }
        } else {
          const driveRes = await upsertRecordToDrive(entry.payload);
          if (driveRes.success) {
            if (driveRes.fileId) {
              entry.payload.driveFileId = driveRes.fileId;
            }
            await localVaultDB.saveHealthRecord(
              entry.payload,
              'synced',
              this.activeUserId || entry.payload.userId
            );
            for (const qId of entry.queueIds) {
              await localVaultDB.clearSyncQueueItem(qId);
              processed++;
            }
          } else {
            anyFailure = true;
            lastErr = driveRes.error || 'Pending encrypted backup upload failed';
          }
        }
      }

      if (!anyFailure) {
        this.retryAttempt = 0;
        this.clearRetryTimer();
        this.lastSyncTimestamp = Date.now();
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LAST_BACKUP_TS_KEY, String(this.lastSyncTimestamp));
        }
        this.setSyncState('Backup completed');
      } else {
        this.setSyncState('Backup failed', lastErr);
        this.scheduleRetry();
      }
      return processed;
    } catch (err: any) {
      this.setSyncState('Backup failed', err?.message || 'Backup queue processing failed.');
      this.scheduleRetry();
      return 0;
    } finally {
      this.isBackingUp = false;
      await this.refreshStats();
    }
  }

  /**
   * Perform manual encrypted Google Drive snapshot backup (used in Settings).
   */
  public async triggerManualSync(
    allRecords: MedicalRecord[],
    explicitPassphrase?: string
  ): Promise<boolean> {
    if (!getDriveStatus().isConnected) {
      this.setSyncState(
        'Saved on this device',
        'Connect Google Drive in Settings to upload an encrypted backup.'
      );
      return false;
    }

    this.setSyncState('Backing up...');
    try {
      const res = await backupRecordsToDrive(allRecords, explicitPassphrase);
      if (res.success) {
        for (const rec of allRecords) {
          await localVaultDB.saveHealthRecord(rec, 'synced', this.activeUserId || rec.userId);
        }
        this.lastSyncTimestamp = Date.now();
        this.retryAttempt = 0;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LAST_BACKUP_TS_KEY, String(this.lastSyncTimestamp));
        }

        if (this.activeUserId && res.backupId && res.fileName) {
          const entry: BackupHistoryEntry = {
            backupId: res.backupId,
            userId: this.activeUserId,
            fileId: res.fileId,
            fileName: res.fileName,
            createdAt: res.exportedAt || new Date().toISOString(),
            recordsCount: allRecords.length,
            digest: res.digest || '',
            kdf: 'PBKDF2-SHA256',
            status: 'Backup completed',
          };
          await localVaultDB.recordBackupHistory(this.activeUserId, entry);
        }

        this.setSyncState('Backup completed');
        await this.refreshStats();
        return true;
      }

      if (this.activeUserId) {
        await localVaultDB.recordBackupHistory(this.activeUserId, {
          backupId: `bkp_fail_${Date.now()}`,
          userId: this.activeUserId,
          fileName: 'Failed backup attempt',
          createdAt: new Date().toISOString(),
          recordsCount: allRecords.length,
          digest: '',
          kdf: 'PBKDF2-SHA256',
          status: 'Backup failed',
        });
      }

      this.setSyncState('Backup failed', res.error || 'Google Drive backup failed.');
      await this.refreshStats();
      return false;
    } catch (err: any) {
      this.setSyncState('Backup failed', err?.message || 'Backup error.');
      await this.refreshStats();
      return false;
    }
  }

  public async markRestoreVerified(
    recordsCount: number,
    meta?: { backupId?: string; fileId?: string; fileName?: string; digest?: string }
  ): Promise<void> {
    if (this.activeUserId) {
      await localVaultDB.recordBackupHistory(this.activeUserId, {
        backupId: meta?.backupId || `restore_${Date.now()}`,
        userId: this.activeUserId,
        fileId: meta?.fileId,
        fileName: meta?.fileName || 'Google Drive Encrypted Restore',
        createdAt: new Date().toISOString(),
        recordsCount,
        digest: meta?.digest || 'SHA-256 VERIFIED',
        kdf: 'PBKDF2-SHA256',
        status: 'Restore verified',
      });
    }
    this.lastSyncTimestamp = Date.now();
    this.setSyncState('Restore verified');
    await this.refreshStats();
  }
}

export const syncEngine = new LocalFirstBackupEngine();
