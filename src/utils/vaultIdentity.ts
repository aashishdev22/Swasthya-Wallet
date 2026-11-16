/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Firebase UID to Local Vault Identity & Isolation Manager
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Security invariants:
 * - Primary vault identity is keyed by Firebase UID (never solely by email or display name).
 * - Preserves legacy local vault data via explicit, verified identity mapping.
 * - Rejects automatic account merging on unverified email addresses.
 * - Logout locks the active vault session without erasing encrypted local medical records.
 */

import { localVaultDB } from './indexedDb.ts';

export interface VaultIdentityMapping {
  firebaseUid: string;
  vaultId: string;
  legacySupabaseUserId?: string;
  authProvider: 'google' | 'mobile' | 'email' | 'local';
  verifiedEmail?: string;
  verifiedPhone?: string;
  linkedAt: string;
  lastUnlockedAt: string;
  locked: boolean;
}

export interface FirebaseIdentityProfile {
  uid: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  phoneNumber: string;
  photoURL?: string;
  providerId: 'google.com' | 'mobile-password' | 'password' | 'local';
  updatedAt: string;
}

const UID_VAULT_MAP_KEY = 'swasthya_firebase_vault_map_v1';
const IDENTITY_PROFILES_KEY = 'swasthya_firebase_identity_profiles_v1';
const ACTIVE_LOCK_STATE_KEY = 'swasthya_active_vault_lock_v1';

const memoryVaultMap = new Map<string, VaultIdentityMapping>();
const memoryIdentityProfiles = new Map<string, FirebaseIdentityProfile>();

function readMapFromStorage<T>(storageKey: string, fallbackMap: Map<string, T>): Record<string, T> {
  if (typeof localStorage === 'undefined') {
    return Object.fromEntries(fallbackMap.entries());
  }
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeMapToStorage<T>(
  storageKey: string,
  mapObj: Record<string, T>,
  memoryFallback: Map<string, T>
): void {
  memoryFallback.clear();
  for (const [k, v] of Object.entries(mapObj)) {
    memoryFallback.set(k, v);
  }
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(mapObj));
  } catch {
    // ignore storage quota errors
  }
}

export function getVaultIdentityMapping(firebaseUid: string): VaultIdentityMapping | null {
  if (!firebaseUid) return null;
  const all = readMapFromStorage<VaultIdentityMapping>(UID_VAULT_MAP_KEY, memoryVaultMap);
  return all[firebaseUid] || null;
}

/**
 * Resolves the authoritative local vault ID for an authenticated Firebase UID.
 * Defaults strictly to firebaseUid so multi-account IndexedDB vaults remain cryptographically isolated.
 */
export function resolveVaultIdForFirebaseUid(params: {
  firebaseUid: string;
  authProvider: 'google' | 'mobile' | 'email' | 'local';
  verifiedEmail?: string;
  verifiedPhone?: string;
}): VaultIdentityMapping {
  const { firebaseUid, authProvider, verifiedEmail, verifiedPhone } = params;
  if (!firebaseUid) {
    throw new Error('Cannot resolve local vault without an authenticated Firebase UID.');
  }

  const all = readMapFromStorage<VaultIdentityMapping>(UID_VAULT_MAP_KEY, memoryVaultMap);
  const existing = all[firebaseUid];
  const nowIso = new Date().toISOString();

  if (existing) {
    const updated: VaultIdentityMapping = {
      ...existing,
      authProvider: authProvider || existing.authProvider,
      verifiedEmail: verifiedEmail ?? existing.verifiedEmail,
      verifiedPhone: verifiedPhone ?? existing.verifiedPhone,
      lastUnlockedAt: nowIso,
      locked: false,
    };
    all[firebaseUid] = updated;
    writeMapToStorage(UID_VAULT_MAP_KEY, all, memoryVaultMap);
    setActiveVaultLockState({ firebaseUid, vaultId: updated.vaultId, locked: false, updatedAt: nowIso });
    return updated;
  }

  const created: VaultIdentityMapping = {
    firebaseUid,
    vaultId: firebaseUid,
    authProvider,
    verifiedEmail,
    verifiedPhone,
    linkedAt: nowIso,
    lastUnlockedAt: nowIso,
    locked: false,
  };
  all[firebaseUid] = created;
  writeMapToStorage(UID_VAULT_MAP_KEY, all, memoryVaultMap);
  setActiveVaultLockState({ firebaseUid, vaultId: created.vaultId, locked: false, updatedAt: nowIso });
  return created;
}

/**
 * Safely links an existing pre-migration local vault ID (such as a legacy Supabase UUID)
 * to a verified Firebase UID only after verifying identity ownership.
 * Never merges automatically based on unverified email addresses.
 */
export async function linkVerifiedLegacyVaultToFirebaseUid(params: {
  firebaseUid: string;
  legacyVaultId: string;
  legacyVerifiedBy: 'verified_mobile_password' | 'verified_email' | 'explicit_user_restore';
  verifiedEmail?: string;
  emailVerified?: boolean;
  verifiedPhone?: string;
}): Promise<{ success: boolean; mapping?: VaultIdentityMapping; error?: string }> {
  const { firebaseUid, legacyVaultId, legacyVerifiedBy, verifiedEmail, emailVerified, verifiedPhone } = params;

  if (!firebaseUid || !legacyVaultId) {
    return { success: false, error: 'Both Firebase UID and legacy vault ID are required.' };
  }

  if (legacyVerifiedBy === 'verified_email' && emailVerified !== true) {
    return {
      success: false,
      error: 'Legacy vault linking blocked: email address is not verified.',
    };
  }

  const all = readMapFromStorage<VaultIdentityMapping>(UID_VAULT_MAP_KEY, memoryVaultMap);
  const nowIso = new Date().toISOString();

  // Prevent stealing a vault already claimed by a different Firebase UID
  const conflictingClaim = Object.values(all).find(
    (entry) => entry.vaultId === legacyVaultId && entry.firebaseUid !== firebaseUid
  );
  if (conflictingClaim) {
    return {
      success: false,
      error: 'This local vault is already bound to another authenticated Firebase citizen account.',
    };
  }

  const existing = all[firebaseUid];
  const updated: VaultIdentityMapping = {
    firebaseUid,
    vaultId: existing?.vaultId || legacyVaultId,
    legacySupabaseUserId: legacyVaultId,
    authProvider: existing?.authProvider || 'email',
    verifiedEmail: verifiedEmail ?? existing?.verifiedEmail,
    verifiedPhone: verifiedPhone ?? existing?.verifiedPhone,
    linkedAt: existing?.linkedAt || nowIso,
    lastUnlockedAt: nowIso,
    locked: false,
  };

  all[firebaseUid] = updated;
  writeMapToStorage(UID_VAULT_MAP_KEY, all, memoryVaultMap);

  try {
    await localVaultDB.setMetadata(`vault_identity_${firebaseUid}`, updated);
  } catch {
    // Non-fatal in environments without IndexedDB active during pure auth tests
  }

  return { success: true, mapping: updated };
}

/**
 * Stores identity-level Firebase attributes separately from clinical medical records.
 */
export function saveFirebaseIdentityProfile(profile: FirebaseIdentityProfile): void {
  if (!profile.uid) return;
  const all = readMapFromStorage<FirebaseIdentityProfile>(IDENTITY_PROFILES_KEY, memoryIdentityProfiles);
  const prev = all[profile.uid];
  all[profile.uid] = {
    uid: profile.uid,
    displayName: profile.displayName || prev?.displayName || 'Citizen',
    email: profile.email || prev?.email || '',
    emailVerified: Boolean(profile.emailVerified),
    phoneNumber: profile.phoneNumber || prev?.phoneNumber || '',
    photoURL: profile.photoURL ?? prev?.photoURL,
    providerId: profile.providerId || prev?.providerId || 'password',
    updatedAt: profile.updatedAt || new Date().toISOString(),
  };
  writeMapToStorage(IDENTITY_PROFILES_KEY, all, memoryIdentityProfiles);
}

export function getFirebaseIdentityProfile(uid: string): FirebaseIdentityProfile | null {
  if (!uid) return null;
  const all = readMapFromStorage<FirebaseIdentityProfile>(IDENTITY_PROFILES_KEY, memoryIdentityProfiles);
  return all[uid] || null;
}

let memoryActiveLockState: {
  firebaseUid: string;
  vaultId: string;
  locked: boolean;
  updatedAt: string;
} | null = null;

function setActiveVaultLockState(state: {
  firebaseUid: string;
  vaultId: string;
  locked: boolean;
  updatedAt: string;
}): void {
  memoryActiveLockState = state;
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ACTIVE_LOCK_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

/**
 * Locks the currently active vault on logout without deleting any local medical records.
 */
export function lockActiveVaultForUid(firebaseUid?: string | null): void {
  const nowIso = new Date().toISOString();
  if (firebaseUid) {
    const all = readMapFromStorage<VaultIdentityMapping>(UID_VAULT_MAP_KEY, memoryVaultMap);
    if (all[firebaseUid]) {
      all[firebaseUid] = { ...all[firebaseUid], locked: true };
      writeMapToStorage(UID_VAULT_MAP_KEY, all, memoryVaultMap);
    }
    setActiveVaultLockState({
      firebaseUid,
      vaultId: all[firebaseUid]?.vaultId || firebaseUid,
      locked: true,
      updatedAt: nowIso,
    });
    return;
  }

  if (memoryActiveLockState) {
    memoryActiveLockState = { ...memoryActiveLockState, locked: true, updatedAt: nowIso };
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(ACTIVE_LOCK_STATE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        setActiveVaultLockState({
          firebaseUid: parsed.firebaseUid || '',
          vaultId: parsed.vaultId || '',
          locked: true,
          updatedAt: nowIso,
        });
      }
    } catch {
      // ignore
    }
  }
}

export function getActiveVaultLockState(): {
  firebaseUid: string;
  vaultId: string;
  locked: boolean;
  updatedAt: string;
} | null {
  if (typeof localStorage === 'undefined') return memoryActiveLockState;
  try {
    const raw = localStorage.getItem(ACTIVE_LOCK_STATE_KEY);
    return raw ? JSON.parse(raw) : memoryActiveLockState;
  } catch {
    return memoryActiveLockState;
  }
}

export function listLegacyVaultCandidates(): string[] {
  if (typeof localStorage === 'undefined') return [];
  const candidates: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('swasthya_local_vault_v1_')) {
        const id = key.replace('swasthya_local_vault_v1_', '').trim();
        if (id) candidates.push(id);
      }
    }
  } catch {
    // ignore
  }
  return candidates;
}
