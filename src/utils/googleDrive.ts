/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Google Drive Encrypted Cloud Backup & Restore
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Security model:
 * - User-held backup passphrase (never uploaded to Google Drive or saved in plaintext)
 * - PBKDF2-SHA-256 (210,000 iterations, random 16-byte salt) + AES-256-GCM + 12-byte IV
 * - SHA-256 plaintext integrity digest verified after decryption before restore
 */

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App for Google Drive OAuth flow
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
export const auth = getAuth(app);

const provider = new GoogleAuthProvider();
// Least privilege: drive.file allows app to create/read only its own created files/folders
provider.addScope('https://www.googleapis.com/auth/drive.file');

let cachedDriveToken: string | null = null;
let driveUser: User | null = null;
// Transient session-only user backup passphrase (never uploaded to Drive or persisted in localStorage)
let sessionBackupPassphrase: string | null = null;

export const PBKDF2_ITERATIONS = 210_000;

export interface DriveFolderMap {
  rootFolderId: string;
  subfolders: {
    healthRecordsId: string;
    prescriptionsId: string;
    labReportsId: string;
    medicalDocumentsId: string;
    backupsId: string;
  };
}

export interface DriveBackupMeta {
  id: string;
  name: string;
  createdTime: string;
  sizeBytes: string;
  recordsCount: number;
  mimeType: string;
}

export interface DriveStatus {
  isConnected: boolean;
  userEmail: string | null;
  userName: string | null;
  signedInGoogleEmail: string | null;
  lastBackupTime: string | null;
  totalBackupsCount: number;
  folderReady: boolean;
  passphraseConfigured: boolean;
}

export interface EncryptedDriveEnvelope {
  app: 'Swasthya Wallet';
  slogan: 'Digital Health Locker for Citizens';
  version: '3.0.0' | '2.1.0';
  backupId: string;
  encrypted: true;
  algorithm: 'AES-GCM-256';
  kdf?: 'PBKDF2-SHA256';
  iterations?: number;
  salt?: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
  recordsCount: number;
  digest: string;
}

const LAST_BACKUP_KEY = 'swasthya_drive_last_backup';
const DRIVE_FILE_MAP_KEY = 'swasthya_drive_file_map';
const DRIVE_DIGEST_MAP_KEY = 'swasthya_drive_digest_map';
const GOOGLE_IDENTITY_KEY = 'swasthya_google_login_identity';

const memoryFileMap = new Map<string, string>();
const memoryDigestMap = new Map<string, { sha256: string; version: number }>();

function readStorageJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function setSessionBackupPassphrase(passphrase: string | null): void {
  if (!passphrase || passphrase.trim().length === 0) {
    sessionBackupPassphrase = null;
    return;
  }
  sessionBackupPassphrase = passphrase;
}

export function hasSessionBackupPassphrase(): boolean {
  return Boolean(sessionBackupPassphrase && sessionBackupPassphrase.length >= 6);
}

/**
 * Remember Google account email from Google Sign-In without granting Drive OAuth scope.
 * Email/password login calls this with null so Drive is never falsely marked connected.
 */
export function linkGoogleSignInIdentity(email: string | null, name?: string | null): void {
  if (!email) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(GOOGLE_IDENTITY_KEY);
    } catch {
      // ignore
    }
    return;
  }
  writeStorageJson(GOOGLE_IDENTITY_KEY, { email, name: name || null });
}

export function getSignedInGoogleIdentity(): { email: string; name: string | null } | null {
  return readStorageJson<{ email: string; name: string | null } | null>(GOOGLE_IDENTITY_KEY, null);
}

export function getDriveFileId(recordId: string): string | null {
  if (memoryFileMap.has(recordId)) {
    return memoryFileMap.get(recordId) || null;
  }
  const map = readStorageJson<Record<string, string>>(DRIVE_FILE_MAP_KEY, {});
  return map[recordId] || null;
}

export function setDriveFileId(recordId: string, fileId: string | null): void {
  const map = readStorageJson<Record<string, string>>(DRIVE_FILE_MAP_KEY, {});
  if (fileId) {
    memoryFileMap.set(recordId, fileId);
    map[recordId] = fileId;
  } else {
    memoryFileMap.delete(recordId);
    delete map[recordId];
    memoryDigestMap.delete(recordId);
    const dMap = readStorageJson<Record<string, { sha256: string; version: number }>>(DRIVE_DIGEST_MAP_KEY, {});
    delete dMap[recordId];
    writeStorageJson(DRIVE_DIGEST_MAP_KEY, dMap);
  }
  writeStorageJson(DRIVE_FILE_MAP_KEY, map);
}

export function recordUploadedDigest(recordId: string, sha256: string, version: number): void {
  memoryDigestMap.set(recordId, { sha256, version });
  const dMap = readStorageJson<Record<string, { sha256: string; version: number }>>(DRIVE_DIGEST_MAP_KEY, {});
  dMap[recordId] = { sha256, version };
  writeStorageJson(DRIVE_DIGEST_MAP_KEY, dMap);
}

export function isDuplicateDriveUpload(record: { id: string; sha256?: string; version?: number }): boolean {
  const fileId = getDriveFileId(record.id);
  if (!fileId) return false;
  const cached =
    memoryDigestMap.get(record.id) ||
    readStorageJson<Record<string, { sha256: string; version: number }>>(DRIVE_DIGEST_MAP_KEY, {})[record.id];
  if (!cached) return false;
  return cached.sha256 === (record.sha256 || '') && cached.version === (record.version || 1);
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SHA-256 unavailable');
  }
  const digestBuf = await subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digestBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

async function deriveAesKeyPbkdf2(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API unavailable');
  }
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function deriveLegacyAesKey(seed: string): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API unavailable');
  }
  const encoder = new TextEncoder();
  const hash = await subtle.digest('SHA-256', encoder.encode(`swasthya-locker:${seed}`));
  return subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['decrypt']);
}

export async function encryptBackupEnvelope(
  records: any[],
  passphrase: string
): Promise<EncryptedDriveEnvelope> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('A user-held backup passphrase (minimum 6 characters) is required to encrypt backups.');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Zero-knowledge encryption requires Web Crypto subtle support');
  }

  const plaintext = JSON.stringify(records);
  const encoded = new TextEncoder().encode(plaintext);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKeyPbkdf2(passphrase, salt, PBKDF2_ITERATIONS);
  const cipherBuffer = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const digestHex = await computeSha256Hex(encoded);
  const backupId = `bkp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    app: 'Swasthya Wallet',
    slogan: 'Digital Health Locker for Citizens',
    version: '3.0.0',
    backupId,
    encrypted: true,
    algorithm: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    exportedAt: new Date().toISOString(),
    recordsCount: records.length,
    digest: digestHex,
  };
}

export async function decryptBackupEnvelope(envelope: any, passphrase: string): Promise<any[]> {
  if (!envelope) return [];
  if (Array.isArray(envelope)) return envelope;

  if (envelope.encrypted && envelope.ciphertext && envelope.iv) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      throw new Error('Web Crypto subtle support required to decrypt Drive backup');
    }
    if (!passphrase) {
      throw new Error('Enter your backup passphrase to decrypt and restore this archive.');
    }

    let key: CryptoKey;
    if (envelope.kdf === 'PBKDF2-SHA256' && envelope.salt) {
      const salt = base64ToBytes(envelope.salt);
      const iterations = typeof envelope.iterations === 'number' ? envelope.iterations : PBKDF2_ITERATIONS;
      key = await deriveAesKeyPbkdf2(passphrase, salt, iterations);
    } else {
      // Backward compatibility with legacy v2.1.0 archives
      key = await deriveLegacyAesKey(passphrase);
    }

    const iv = base64ToBytes(envelope.iv) as BufferSource;
    const cipherBytes = base64ToBytes(envelope.ciphertext) as BufferSource;

    let decrypted: ArrayBuffer;
    try {
      decrypted = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    } catch {
      throw new Error('Decryption failed: incorrect backup passphrase or tampered encrypted archive.');
    }

    const plainBytes = new Uint8Array(decrypted);
    if (envelope.digest) {
      const computedDigest = await computeSha256Hex(plainBytes);
      if (computedDigest !== String(envelope.digest).toUpperCase()) {
        throw new Error('Restore aborted: SHA-256 integrity verification digest mismatch.');
      }
    }

    const jsonStr = new TextDecoder().decode(plainBytes);
    const parsed = JSON.parse(jsonStr);
    return Array.isArray(parsed) ? parsed : [];
  }

  if (Array.isArray(envelope.payload)) {
    return envelope.payload;
  }
  return [];
}

export function getCachedDriveToken(): string | null {
  return cachedDriveToken;
}

export function getDriveStatus(): DriveStatus {
  const lastTime = typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_BACKUP_KEY) : null;
  const googleIdentity = getSignedInGoogleIdentity();
  const isConnected = Boolean(cachedDriveToken && driveUser);
  return {
    isConnected,
    userEmail: isConnected ? driveUser?.email || null : null,
    userName: isConnected ? driveUser?.displayName || null : null,
    signedInGoogleEmail: googleIdentity?.email || driveUser?.email || null,
    lastBackupTime: lastTime,
    totalBackupsCount: lastTime ? 1 : 0,
    folderReady: isConnected,
    passphraseConfigured: hasSessionBackupPassphrase(),
  };
}

/**
 * Connect to Google Drive via Google OAuth 2.0 with drive.file scope
 */
export async function connectGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google OAuth authorization did not return an access token.');
    }

    cachedDriveToken = credential.accessToken;
    driveUser = result.user;
    if (result.user.email) {
      linkGoogleSignInIdentity(result.user.email, result.user.displayName);
    }

    await ensureSwasthyaWalletFolders(cachedDriveToken);
    return { user: result.user, accessToken: cachedDriveToken };
  } catch (err: any) {
    cachedDriveToken = null;
    console.error('[Google Drive] Connection error:', err);
    throw err;
  }
}

export async function disconnectGoogleDrive(): Promise<void> {
  try {
    await signOut(auth);
  } catch {
    // ignore
  }
  cachedDriveToken = null;
  driveUser = null;
}

export function initGoogleDriveListener(onStateChange: (status: DriveStatus) => void): () => void {
  return onAuthStateChanged(auth, async (user) => {
    driveUser = user;
    onStateChange(getDriveStatus());
  });
}

export async function ensureSwasthyaWalletFolders(token: string): Promise<DriveFolderMap> {
  const rootFolderId = await getOrCreateFolder(token, 'Swasthya Wallet', null);

  const [healthRecordsId, prescriptionsId, labReportsId, medicalDocumentsId, backupsId] = await Promise.all([
    getOrCreateFolder(token, 'Health Records', rootFolderId),
    getOrCreateFolder(token, 'Prescriptions', rootFolderId),
    getOrCreateFolder(token, 'Lab Reports', rootFolderId),
    getOrCreateFolder(token, 'Medical Documents', rootFolderId),
    getOrCreateFolder(token, 'Backups', rootFolderId),
  ]);

  return {
    rootFolderId,
    subfolders: {
      healthRecordsId,
      prescriptionsId,
      labReportsId,
      medicalDocumentsId,
      backupsId,
    },
  };
}

async function getOrCreateFolder(token: string, folderName: string, parentId: string | null): Promise<string> {
  let q = `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and trashed=false`;
  q += parentId ? ` and '${parentId}' in parents` : ` and 'root' in parents`;

  const queryUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
  const res = await fetch(queryUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.ok) {
    const data = await res.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }
  }

  const metadata: any = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });

  if (!createRes.ok) {
    const errorText = await createRes.text();
    throw new Error(`Failed to create Drive folder ${folderName}: ${errorText}`);
  }

  const newFolder = await createRes.json();
  return newFolder.id;
}

function resolveBackupPassphrase(explicitPassphrase?: string): string {
  const resolved = (explicitPassphrase ?? sessionBackupPassphrase ?? '').trim();
  if (!resolved || resolved.length < 6) {
    throw new Error(
      'Enter your user-held backup passphrase (min 6 characters) in Backup Settings before encrypting or restoring Google Drive archives.'
    );
  }
  return resolved;
}

function selectTargetFolderForCategory(category: string, folders: DriveFolderMap): string {
  if (category === 'prescription') return folders.subfolders.prescriptionsId;
  if (category === 'lab') return folders.subfolders.labReportsId;
  if (category === 'imaging' || category === 'discharge') return folders.subfolders.medicalDocumentsId;
  return folders.subfolders.healthRecordsId;
}

async function multipartDriveUpload(
  token: string,
  metadata: Record<string, any>,
  fileContent: string,
  existingFileId?: string | null
): Promise<{ id: string }> {
  const boundary = 'swasthya_drive_boundary_8842';
  const delimiter = `\r\n--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const multipartRequestBody =
    delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    delimiter +
    'Content-Type: application/json\r\n\r\n' +
    fileContent +
    closeDelimiter;

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';

  const res = await fetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartRequestBody,
  });

  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Drive upload failed: ${errTxt}`);
  }

  return res.json();
}

export async function upsertRecordToDrive(
  record: any,
  explicitPassphrase?: string
): Promise<{ success: boolean; fileId?: string; skippedDuplicate?: boolean; error?: string }> {
  if (!cachedDriveToken || !driveUser) {
    return {
      success: false,
      error: 'Google Drive is not authorized. Please connect Google Drive in Settings.',
    };
  }

  if (isDuplicateDriveUpload(record)) {
    return {
      success: true,
      fileId: getDriveFileId(record.id) || undefined,
      skippedDuplicate: true,
    };
  }

  try {
    const passphrase = resolveBackupPassphrase(explicitPassphrase);
    const folders = await ensureSwasthyaWalletFolders(cachedDriveToken);
    const parentId = selectTargetFolderForCategory(record.category, folders);
    const existingFileId = record.driveFileId || getDriveFileId(record.id);
    const envelope = await encryptBackupEnvelope([record], passphrase);
    const fileName = `Swasthya_${record.id}.enc.json`;

    const metadata: Record<string, any> = {
      name: fileName,
      mimeType: 'application/json',
      description: `Swasthya Wallet Encrypted Record (${record.category})`,
    };
    if (!existingFileId) {
      metadata.parents = [parentId];
    }

    const uploaded = await multipartDriveUpload(
      cachedDriveToken,
      metadata,
      JSON.stringify(envelope, null, 2),
      existingFileId
    );

    setDriveFileId(record.id, uploaded.id);
    recordUploadedDigest(record.id, record.sha256 || '', record.version || 1);

    const nowIso = new Date().toISOString();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LAST_BACKUP_KEY, nowIso);
      }
    } catch {
      // ignore
    }

    return {
      success: true,
      fileId: uploaded.id,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Google Drive upload failed',
    };
  }
}

export async function deleteDriveFileForRecord(recordId: string): Promise<{ success: boolean; error?: string }> {
  const fileId = getDriveFileId(recordId);
  if (!fileId) {
    setDriveFileId(recordId, null);
    return { success: true };
  }
  if (!cachedDriveToken || !driveUser) {
    return { success: false, error: 'Google Drive is not authorized.' };
  }
  try {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cachedDriveToken}` },
    });
    if (!res.ok && res.status !== 404) {
      const errTxt = await res.text();
      throw new Error(`Drive delete failed: ${errTxt}`);
    }
    setDriveFileId(recordId, null);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'Failed to remove file from Google Drive' };
  }
}

/**
 * Backup Encrypted Health Locker archive to Google Drive in Swasthya Wallet/Backups
 */
export async function backupRecordsToDrive(
  records: any[],
  explicitPassphrase?: string
): Promise<{
  success: boolean;
  fileId?: string;
  fileName?: string;
  backupId?: string;
  digest?: string;
  exportedAt?: string;
  error?: string;
}> {
  if (!cachedDriveToken || !driveUser) {
    return {
      success: false,
      error: 'Google Drive is not connected. Please connect your Google account first.',
    };
  }

  try {
    const passphrase = resolveBackupPassphrase(explicitPassphrase);
    const folders = await ensureSwasthyaWalletFolders(cachedDriveToken);
    const timestampStr = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `Swasthya_Locker_Backup_${timestampStr}.enc.json`;
    const envelope = await encryptBackupEnvelope(records, passphrase);

    const metadata = {
      name: fileName,
      mimeType: 'application/json',
      parents: [folders.subfolders.backupsId],
      description: `Swasthya Wallet Encrypted Backup (${records.length} records, SHA-256 ${envelope.digest.slice(0, 12)})`,
    };

    const fileData = await multipartDriveUpload(
      cachedDriveToken,
      metadata,
      JSON.stringify(envelope, null, 2)
    );

    const nowIso = new Date().toISOString();
    try {
      localStorage.setItem(LAST_BACKUP_KEY, nowIso);
    } catch {
      // ignore
    }

    return {
      success: true,
      fileId: fileData.id,
      fileName,
      backupId: envelope.backupId,
      digest: envelope.digest,
      exportedAt: envelope.exportedAt,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Failed to complete Google Drive backup',
    };
  }
}

export async function listDriveBackups(): Promise<DriveBackupMeta[]> {
  if (!cachedDriveToken || !driveUser) {
    return [];
  }

  try {
    const folders = await ensureSwasthyaWalletFolders(cachedDriveToken);
    const q = `'${folders.subfolders.backupsId}' in parents and trashed=false`;
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,createdTime,size,mimeType,description)&orderBy=createdTime desc`,
      {
        headers: { Authorization: `Bearer ${cachedDriveToken}` },
      }
    );

    if (!res.ok) return [];
    const data = await res.json();
    return (data.files || []).map((f: any) => {
      const match = typeof f.description === 'string' ? f.description.match(/\((\d+) records/) : null;
      return {
        id: f.id,
        name: f.name,
        createdTime: f.createdTime,
        sizeBytes: f.size || '0',
        recordsCount: match ? parseInt(match[1], 10) : 0,
        mimeType: f.mimeType,
      };
    });
  } catch {
    return [];
  }
}

export async function restoreFromDrive(
  fileId: string,
  explicitPassphrase?: string
): Promise<{
  success: boolean;
  data?: any[];
  digest?: string;
  backupId?: string;
  exportedAt?: string;
  error?: string;
}> {
  if (!cachedDriveToken || !driveUser) {
    return { success: false, error: 'Google Drive is not connected.' };
  }

  try {
    const passphrase = resolveBackupPassphrase(explicitPassphrase);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${cachedDriveToken}` },
    });

    if (!res.ok) {
      throw new Error('Failed to download backup file from Google Drive');
    }

    const backupJson = await res.json();
    const restored = await decryptBackupEnvelope(backupJson, passphrase);
    return {
      success: true,
      data: restored,
      digest: backupJson?.digest || '',
      backupId: backupJson?.backupId || fileId,
      exportedAt: backupJson?.exportedAt || new Date().toISOString(),
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'Restoration failed.' };
  }
}
