/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Server-Side Firebase Admin & Identity Toolkit Bridge
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Security invariants:
 * - Firebase Admin credentials live strictly in server environment variables
 *   (FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS).
 * - Never imported or bundled into client/frontend assets.
 */

import fs from 'node:fs';
import path from 'node:path';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

interface FirebaseProjectPublicConfig {
  projectId: string;
  apiKey: string;
}

function stripWrappingQuotes(value: string): string {
  let cleaned = value.trim().replace(/[,;]+$/, '').trim();
  let changed = true;
  while (changed && cleaned.length >= 2) {
    changed = false;
    if (cleaned.startsWith('\\"') && cleaned.endsWith('\\"') && cleaned.length >= 4) {
      cleaned = cleaned.slice(2, -2).trim();
      changed = true;
    } else if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'"))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
      changed = true;
    }
  }
  return cleaned;
}

function loadPublicProjectConfig(): FirebaseProjectPublicConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let fileCfg: Record<string, string> = {};
  try {
    if (fs.existsSync(cfgPath)) {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    fileCfg = {};
  }

  const envProjectId = stripWrappingQuotes(process.env.VITE_FIREBASE_PROJECT_ID || '');
  const fileProjectId = stripWrappingQuotes(fileCfg.projectId || '');
  const allowFileFallback = !envProjectId || !fileProjectId || envProjectId === fileProjectId;

  return {
    projectId: envProjectId || fileProjectId,
    apiKey: stripWrappingQuotes(process.env.VITE_FIREBASE_API_KEY || (allowFileFallback ? fileCfg.apiKey || '' : '')),
  };
}

let adminInitAttempted = false;
let adminReady = false;

export function isFirebaseAdminConfigured(): boolean {
  if (!adminInitAttempted) {
    initFirebaseAdmin();
  }
  return adminReady;
}

function initFirebaseAdmin(): void {
  adminInitAttempted = true;
  if (getApps().length > 0) {
    adminReady = true;
    return;
  }

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;

  try {
    if (rawServiceAccount && rawServiceAccount.trim()) {
      const parsed = JSON.parse(rawServiceAccount);
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || loadPublicProjectConfig().projectId || undefined,
      });
      adminReady = true;
      return;
    }

    if (serviceAccountPath && fs.existsSync(serviceAccountPath)) {
      const parsed = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
      initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || loadPublicProjectConfig().projectId || undefined,
      });
      adminReady = true;
      return;
    }
  } catch (err) {
    console.error('[SwasthyaAuth] Failed to initialize Firebase Admin SDK:', (err as Error)?.message || err);
  }

  adminReady = false;
}

export function getFirebaseAdminSummary(): { projectId: string; adminSdkActive: boolean } {
  const pub = loadPublicProjectConfig();
  return {
    projectId: pub.projectId,
    adminSdkActive: isFirebaseAdminConfigured(),
  };
}

export async function createFirebaseUserServerSide(params: {
  email: string;
  password: string;
  displayName: string;
  phoneNumberE164?: string;
}): Promise<
  | {
      success: true;
      firebaseUid: string;
      customToken?: string;
      mode: 'custom_token' | 'email_bridge';
    }
  | { success: false; code: string; error: string }
> {
  if (isFirebaseAdminConfigured()) {
    try {
      const authAdmin = getAuth();
      const userRecord = await authAdmin.createUser({
        email: params.email,
        password: params.password,
        displayName: params.displayName,
        phoneNumber: params.phoneNumberE164,
        emailVerified: false,
      });
      const customToken = await authAdmin.createCustomToken(userRecord.uid);
      return {
        success: true,
        firebaseUid: userRecord.uid,
        customToken,
        mode: 'custom_token',
      };
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/email-already-exists') {
        return {
          success: false,
          code: 'EMAIL_EXISTS',
          error: 'This email address is already registered with Swasthya Wallet. Please log in instead.',
        };
      }
      if (code === 'auth/phone-number-already-exists') {
        return {
          success: false,
          code: 'PHONE_EXISTS',
          error: 'This mobile number is already registered with Swasthya Wallet.',
        };
      }
      return {
        success: false,
        code: code || 'FIREBASE_ADMIN_ERROR',
        error: err?.message || 'Firebase user creation failed.',
      };
    }
  }

  // Fallback via official Firebase Identity Toolkit REST endpoint (creates real Firebase user in the configured project)
  const pub = loadPublicProjectConfig();
  if (!pub.apiKey) {
    return {
      success: false,
      code: 'FIREBASE_NOT_CONFIGURED',
      error: 'Firebase Web API key is missing in server configuration.',
    };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(pub.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: params.email,
          password: params.password,
          displayName: params.displayName,
          returnSecureToken: true,
        }),
      }
    );

    const payload = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok || !payload.localId) {
      const fbMsg = String(payload?.error?.message || 'FIREBASE_SIGNUP_FAILED');
      if (fbMsg.includes('EMAIL_EXISTS')) {
        return {
          success: false,
          code: 'EMAIL_EXISTS',
          error: 'This email address is already registered with Swasthya Wallet. Please log in instead.',
        };
      }
      if (fbMsg.includes('WEAK_PASSWORD')) {
        return {
          success: false,
          code: 'WEAK_PASSWORD',
          error: 'Password does not meet Firebase Authentication security requirements.',
        };
      }
      if (fbMsg.includes('OPERATION_NOT_ALLOWED')) {
        return {
          success: false,
          code: 'OPERATION_NOT_ALLOWED',
          error:
            'Email/Password authentication is currently disabled in Firebase Console (OPERATION_NOT_ALLOWED). Enable Email/Password under Firebase Console -> Authentication -> Sign-in method or set FIREBASE_SERVICE_ACCOUNT_JSON on the backend server.',
        };
      }
      return {
        success: false,
        code: fbMsg,
        error: `Firebase registration could not be completed (${fbMsg}).`,
      };
    }

    return {
      success: true,
      firebaseUid: payload.localId,
      mode: 'email_bridge',
    };
  } catch (err: any) {
    return {
      success: false,
      code: 'NETWORK_ERROR',
      error: err?.message || 'Failed to connect to Firebase Authentication.',
    };
  }
}

export async function mintFirebaseSessionForVerifiedUser(params: {
  firebaseUid: string;
  email: string;
  password: string;
}): Promise<
  | {
      success: true;
      mode: 'custom_token' | 'email_bridge';
      customToken?: string;
      signInEmail?: string;
    }
  | { success: false; error: string }
> {
  if (isFirebaseAdminConfigured()) {
    try {
      const customToken = await getAuth().createCustomToken(params.firebaseUid);
      return {
        success: true,
        mode: 'custom_token',
        customToken,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Could not issue Firebase authentication token.',
      };
    }
  }

  const pub = loadPublicProjectConfig();
  if (!pub.apiKey) {
    return {
      success: false,
      error: 'Firebase project configuration is missing.',
    };
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(pub.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: params.email,
          password: params.password,
          returnSecureToken: true,
        }),
      }
    );

    const payload = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok || !payload.localId) {
      return {
        success: false,
        error: 'Invalid mobile number or password.',
      };
    }

    return {
      success: true,
      mode: 'email_bridge',
      signInEmail: params.email,
    };
  } catch {
    return {
      success: false,
      error: 'Unable to verify credentials with Firebase Authentication.',
    };
  }
}

export async function verifyFirebasePasswordDirectly(params: {
  email: string;
  password: string;
}): Promise<boolean> {
  const pub = loadPublicProjectConfig();
  if (!pub.apiKey) return false;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(pub.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: params.email,
          password: params.password,
          returnSecureToken: false,
        }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

export async function verifyFirebaseIdTokenServerSide(idToken: string): Promise<{
  valid: boolean;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  displayName?: string;
}> {
  if (!idToken) return { valid: false };

  if (isFirebaseAdminConfigured()) {
    try {
      const decoded = await getAuth().verifyIdToken(idToken);
      return {
        valid: true,
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: Boolean(decoded.email_verified),
        displayName: decoded.name,
      };
    } catch {
      return { valid: false };
    }
  }

  const pub = loadPublicProjectConfig();
  if (!pub.apiKey) return { valid: false };

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(pub.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    const payload = (await resp.json().catch(() => ({}))) as any;
    const user = Array.isArray(payload?.users) ? payload.users[0] : null;
    if (!resp.ok || !user?.localId) return { valid: false };
    return {
      valid: true,
      uid: user.localId,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      displayName: user.displayName,
    };
  } catch {
    return { valid: false };
  }
}
