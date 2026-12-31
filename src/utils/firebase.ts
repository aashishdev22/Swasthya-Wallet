/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Firebase Initialization & Configuration Service
 * Official Slogan: Digital Health Locker for Citizens
 */

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  Auth,
  setPersistence,
  browserLocalPersistence,
} from 'firebase/auth';
import rawAppletConfig from '../../firebase-applet-config.json';

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
  oAuthClientId?: string;
}

const PLACEHOLDER_MARKERS = [
  'your-',
  'placeholder',
  'remixed-project-id',
  'example',
  'enter your',
  'changeme',
];

export function cleanEnvValue(val: unknown): string {
  if (typeof val !== 'string') return '';
  let cleaned = val.trim();
  // Strip accidental trailing commas/semicolons copied from JS firebaseConfig snippets
  cleaned = cleaned.replace(/[,;]+$/, '').trim();
  // Strip one or more layers of wrapping single/double quotes (e.g. "\"swasthya-wallet\"")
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

function isPlaceholder(value: string): boolean {
  if (!value) return true;
  const lower = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker));
}

export function resolveFirebaseConfig(
  envOverride?: Record<string, unknown>,
  jsonOverride?: Partial<FirebaseClientConfig>
): FirebaseClientConfig {
  const env = (envOverride || (import.meta as any).env || {}) as Record<string, unknown>;
  const jsonCfg = (jsonOverride || rawAppletConfig || {}) as Partial<FirebaseClientConfig>;

  const envProjectId = cleanEnvValue(env.VITE_FIREBASE_PROJECT_ID);
  const jsonProjectId = cleanEnvValue(jsonCfg.projectId);
  // Only fall back to firebase-applet-config.json when env doesn't target a different Firebase project
  const allowJsonFallback = !envProjectId || !jsonProjectId || envProjectId === jsonProjectId;
  const fallback = allowJsonFallback ? jsonCfg : {};

  const apiKey = cleanEnvValue(env.VITE_FIREBASE_API_KEY) || cleanEnvValue(fallback.apiKey);
  const authDomain = cleanEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN) || cleanEnvValue(fallback.authDomain);
  const projectId = envProjectId || cleanEnvValue(fallback.projectId);
  const storageBucket =
    cleanEnvValue(env.VITE_FIREBASE_STORAGE_BUCKET) || cleanEnvValue(fallback.storageBucket) || undefined;
  const messagingSenderId =
    cleanEnvValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID) || cleanEnvValue(fallback.messagingSenderId);
  const appId = cleanEnvValue(env.VITE_FIREBASE_APP_ID) || cleanEnvValue(fallback.appId);
  const measurementId =
    cleanEnvValue(env.VITE_FIREBASE_MEASUREMENT_ID) || cleanEnvValue(fallback.measurementId) || undefined;
  const oAuthClientId =
    cleanEnvValue(env.VITE_FIREBASE_WEB_CLIENT_ID) || cleanEnvValue(fallback.oAuthClientId) || undefined;

  return {
    apiKey,
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
    measurementId,
    oAuthClientId,
  };
}

export function isFirebaseConfigured(
  envOverride?: Record<string, unknown>,
  jsonOverride?: Partial<FirebaseClientConfig>
): boolean {
  const cfg = resolveFirebaseConfig(envOverride, jsonOverride);
  return (
    !isPlaceholder(cfg.apiKey) &&
    !isPlaceholder(cfg.authDomain) &&
    !isPlaceholder(cfg.projectId) &&
    !isPlaceholder(cfg.messagingSenderId) &&
    !isPlaceholder(cfg.appId)
  );
}

export function getFirebaseConfigError(): string | null {
  if (isFirebaseConfigured()) return null;
  return 'Firebase Authentication is not configured. Add VITE_FIREBASE_* keys (without surrounding quotes) or update firebase-applet-config.json with valid project credentials.';
}

export function getFirebaseWebClientId(): string | null {
  const cfg = resolveFirebaseConfig();
  return cfg.oAuthClientId && !isPlaceholder(cfg.oAuthClientId) ? cfg.oAuthClientId : null;
}

export function getFirebaseConfigSummary(): {
  configured: boolean;
  projectId: string | null;
  authDomain: string | null;
  hasWebOAuthClientId: boolean;
} {
  const cfg = resolveFirebaseConfig();
  const configured = isFirebaseConfigured();
  return {
    configured,
    projectId: configured ? cfg.projectId : null,
    authDomain: configured ? cfg.authDomain : null,
    hasWebOAuthClientId: Boolean(getFirebaseWebClientId()),
  };
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let persistenceConfigured = false;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) {
    return null;
  }
  if (!cachedApp) {
    const cfg = resolveFirebaseConfig();
    cachedApp =
      getApps().length === 0
        ? initializeApp({
            apiKey: cfg.apiKey,
            authDomain: cfg.authDomain,
            projectId: cfg.projectId,
            storageBucket: cfg.storageBucket,
            messagingSenderId: cfg.messagingSenderId,
            appId: cfg.appId,
            measurementId: cfg.measurementId,
          })
        : getApp();
  }
  return cachedApp;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;

  if (!cachedAuth) {
    cachedAuth = getAuth(app);
    try {
      cachedAuth.useDeviceLanguage();
    } catch {
      // Safe fallback in non-DOM test runtimes
    }
  }

  if (!persistenceConfigured && typeof window !== 'undefined') {
    persistenceConfigured = true;
    setPersistence(cachedAuth, browserLocalPersistence).catch(() => {
      // Keep default persistence if browser blocks IndexedDB/localStorage persistence
    });
  }

  return cachedAuth;
}
