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

function cleanEnvValue(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function isPlaceholder(value: string): boolean {
  if (!value) return true;
  const lower = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker));
}

export function resolveFirebaseConfig(): FirebaseClientConfig {
  const env = (import.meta as any).env || {};
  const jsonCfg = (rawAppletConfig || {}) as Partial<FirebaseClientConfig>;

  const apiKey = cleanEnvValue(env.VITE_FIREBASE_API_KEY) || cleanEnvValue(jsonCfg.apiKey);
  const authDomain = cleanEnvValue(env.VITE_FIREBASE_AUTH_DOMAIN) || cleanEnvValue(jsonCfg.authDomain);
  const projectId = cleanEnvValue(env.VITE_FIREBASE_PROJECT_ID) || cleanEnvValue(jsonCfg.projectId);
  const storageBucket =
    cleanEnvValue(env.VITE_FIREBASE_STORAGE_BUCKET) || cleanEnvValue(jsonCfg.storageBucket) || undefined;
  const messagingSenderId =
    cleanEnvValue(env.VITE_FIREBASE_MESSAGING_SENDER_ID) || cleanEnvValue(jsonCfg.messagingSenderId);
  const appId = cleanEnvValue(env.VITE_FIREBASE_APP_ID) || cleanEnvValue(jsonCfg.appId);
  const measurementId =
    cleanEnvValue(env.VITE_FIREBASE_MEASUREMENT_ID) || cleanEnvValue(jsonCfg.measurementId) || undefined;
  const oAuthClientId =
    cleanEnvValue(env.VITE_FIREBASE_WEB_CLIENT_ID) || cleanEnvValue(jsonCfg.oAuthClientId) || undefined;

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

export function isFirebaseConfigured(): boolean {
  const cfg = resolveFirebaseConfig();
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
  return 'Firebase Authentication is not configured. Add VITE_FIREBASE_* keys or update firebase-applet-config.json with valid project credentials.';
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
