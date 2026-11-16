/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Backend Authentication API Routes
 * Official Slogan: Digital Health Locker for Citizens
 */

import express from 'express';
import type { Request, Response } from 'express';
import {
  createCitizenAuthStore,
  normalizeIndianMobileBackend,
  toPublicAuthSummary,
  validateDobBackend,
  validateEmailBackend,
  validatePasswordPolicyBackend,
  verifyPasswordScrypt,
} from './authStore.ts';
import type { CitizenAuthStoreAdapter } from './authStore.ts';
import { AuthRateLimiter } from './rateLimiter.ts';
import {
  createFirebaseUserServerSide,
  getFirebaseAdminSummary,
  mintFirebaseSessionForVerifiedUser,
  verifyFirebasePasswordDirectly,
} from './firebaseAdminBridge.ts';

function resolveClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export interface FirebaseAuthServerBridge {
  getFirebaseAdminSummary: typeof getFirebaseAdminSummary;
  createFirebaseUserServerSide: typeof createFirebaseUserServerSide;
  mintFirebaseSessionForVerifiedUser: typeof mintFirebaseSessionForVerifiedUser;
  verifyFirebasePasswordDirectly: typeof verifyFirebasePasswordDirectly;
}

export function createAuthRouter(options?: {
  store?: CitizenAuthStoreAdapter;
  rateLimiter?: AuthRateLimiter;
  firebaseBridge?: Partial<FirebaseAuthServerBridge>;
}): { router: express.Router; store: CitizenAuthStoreAdapter; rateLimiter: AuthRateLimiter } {
  const store = options?.store || createCitizenAuthStore();
  const rateLimiter = options?.rateLimiter || new AuthRateLimiter();
  const bridge: FirebaseAuthServerBridge = {
    getFirebaseAdminSummary: options?.firebaseBridge?.getFirebaseAdminSummary || getFirebaseAdminSummary,
    createFirebaseUserServerSide: options?.firebaseBridge?.createFirebaseUserServerSide || createFirebaseUserServerSide,
    mintFirebaseSessionForVerifiedUser:
      options?.firebaseBridge?.mintFirebaseSessionForVerifiedUser || mintFirebaseSessionForVerifiedUser,
    verifyFirebasePasswordDirectly:
      options?.firebaseBridge?.verifyFirebasePasswordDirectly || verifyFirebasePasswordDirectly,
  };
  const router = express.Router();

  router.get('/health', async (_req: Request, res: Response) => {
    const summary = bridge.getFirebaseAdminSummary();
    const storageInfo = store.getStorageInfo();
    let databaseConnected = false;
    try {
      databaseConnected = await store.checkConnectivity();
    } catch {
      return res.status(503).json({
        ok: false,
        service: 'swasthya-wallet-auth',
        firebaseProjectId: summary.projectId || null,
        firebaseAdminActive: summary.adminSdkActive,
        storageBackend: storageInfo.backend,
        persistentStorageConfigured: storageInfo.persistent,
        databaseConnected: false,
        otpEnabled: false,
        mobilePasswordAuthEnabled: true,
        error: 'PostgreSQL / auth database connectivity check failed.',
      });
    }

    return res.json({
      ok: true,
      service: 'swasthya-wallet-auth',
      firebaseProjectId: summary.projectId || null,
      firebaseAdminActive: summary.adminSdkActive,
      storageBackend: storageInfo.backend,
      persistentStorageConfigured: storageInfo.persistent,
      databaseConnected,
      otpEnabled: false,
      mobilePasswordAuthEnabled: true,
    });
  });

  router.post('/register', async (req: Request, res: Response) => {
    const ip = resolveClientIp(req);
    const ipLimit = rateLimiter.checkIpQuota(`register:${ip}`);
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: ipLimit.reason || 'Too many registration requests. Please wait before trying again.',
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const dobRaw = typeof body.dob === 'string' ? body.dob.trim() : '';
    const mobileRaw = typeof body.mobileNumber === 'string' ? body.mobileNumber : '';
    const emailRaw = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (fullName.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Please enter your Full Legal Name (at least 2 characters).',
      });
    }

    const dobCheck = validateDobBackend(dobRaw);
    if (!dobCheck.valid) {
      return res.status(400).json({
        success: false,
        error: dobCheck.error || 'Please enter a valid Date of Birth (DD/MM/YYYY).',
      });
    }

    const normalizedMobile = normalizeIndianMobileBackend(mobileRaw);
    if (!normalizedMobile) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid 10-digit Indian mobile number (+91, starting with 6-9).',
      });
    }

    if (!validateEmailBackend(emailRaw)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address.',
      });
    }

    const passCheck = validatePasswordPolicyBackend(password);
    if (!passCheck.valid) {
      return res.status(400).json({
        success: false,
        error: `Password does not meet security criteria: ${passCheck.errors.join(', ')}.`,
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        error: 'Passwords do not match. Please enter identical passwords.',
      });
    }

    try {
      if (await store.findByMobile(normalizedMobile)) {
        return res.status(409).json({
          success: false,
          error: 'This mobile number is already registered with Swasthya Wallet. Please sign in instead.',
        });
      }

      if (await store.findByEmail(emailRaw)) {
        return res.status(409).json({
          success: false,
          error: 'This email address is already registered with Swasthya Wallet. Please sign in instead.',
        });
      }

      const fbRes = await bridge.createFirebaseUserServerSide({
        email: emailRaw,
        password,
        displayName: fullName,
        phoneNumberE164: `+91${normalizedMobile}`,
      });

      if (!fbRes.success) {
        const status = fbRes.code === 'EMAIL_EXISTS' || fbRes.code === 'PHONE_EXISTS' ? 409 : 400;
        return res.status(status).json({
          success: false,
          error: fbRes.error,
        });
      }

      const created = await store.createAccount({
        firebaseUid: fbRes.firebaseUid,
        mobileNumber: normalizedMobile,
        email: emailRaw,
        fullName,
        dob: dobCheck.cleaned,
        password,
      });

      return res.status(201).json({
        success: true,
        mode: fbRes.mode,
        customToken: fbRes.customToken,
        signInEmail: fbRes.mode === 'email_bridge' ? emailRaw : undefined,
        account: toPublicAuthSummary(created),
      });
    } catch (err: any) {
      const msg = String(err?.message || '');
      const pgCode = String(err?.code || '');
      if (pgCode === '23505' || msg.toLowerCase().includes('unique')) {
        return res.status(409).json({
          success: false,
          error: 'An account with this mobile number or email address already exists.',
        });
      }
      return res.status(500).json({
        success: false,
        error: 'Could not finalize citizen authentication record. Please try again.',
      });
    }
  });

  router.post('/login-mobile', async (req: Request, res: Response) => {
    const ip = resolveClientIp(req);
    const ipLimit = rateLimiter.checkIpQuota(`login:${ip}`);
    if (!ipLimit.allowed) {
      res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        error: ipLimit.reason || 'Too many authentication attempts. Please try again later.',
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const mobileRaw = typeof body.mobileNumber === 'string' ? body.mobileNumber : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const normalizedMobile = normalizeIndianMobileBackend(mobileRaw);
    if (!normalizedMobile) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid 10-digit Indian mobile number (+91).',
      });
    }

    if (!password) {
      return res.status(400).json({
        success: false,
        error: 'Please enter your password.',
      });
    }

    const lockKey = `mobile:${normalizedMobile}:${ip}`;
    const lockDecision = rateLimiter.checkLoginLock(lockKey);
    if (!lockDecision.allowed) {
      res.setHeader('Retry-After', String(lockDecision.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        lockedSeconds: lockDecision.retryAfterSeconds,
        error: lockDecision.reason,
      });
    }

    try {
      const existing = await store.findByMobile(normalizedMobile);
      if (!existing) {
        const failedState = rateLimiter.recordFailedAttempt(lockKey);
        if (!failedState.allowed) {
          res.setHeader('Retry-After', String(failedState.retryAfterSeconds));
          return res.status(429).json({
            success: false,
            lockedSeconds: failedState.retryAfterSeconds,
            error: failedState.reason,
          });
        }
        return res.status(401).json({
          success: false,
          error: 'Invalid mobile number or password.',
        });
      }

      let passwordMatches = verifyPasswordScrypt(password, existing.passwordSalt, existing.passwordHash);

      // If citizen updated/reset their Firebase password via Email Reset link, re-sync scrypt hash upon verified Firebase check
      if (!passwordMatches) {
        const fbResetValid = await bridge.verifyFirebasePasswordDirectly({
          email: existing.email,
          password,
        });
        if (fbResetValid) {
          await store.updatePasswordHashForUid(existing.firebaseUid, password);
          passwordMatches = true;
        }
      }

      if (!passwordMatches) {
        const failedState = rateLimiter.recordFailedAttempt(lockKey);
        if (!failedState.allowed) {
          res.setHeader('Retry-After', String(failedState.retryAfterSeconds));
          return res.status(429).json({
            success: false,
            lockedSeconds: failedState.retryAfterSeconds,
            error: failedState.reason,
          });
        }
        return res.status(401).json({
          success: false,
          remainingAttempts: failedState.remainingAttempts,
          error: 'Invalid mobile number or password.',
        });
      }

      const sessionRes = await bridge.mintFirebaseSessionForVerifiedUser({
        firebaseUid: existing.firebaseUid,
        email: existing.email,
        password,
      });

      if (!sessionRes.success) {
        const failedState = rateLimiter.recordFailedAttempt(lockKey);
        return res.status(401).json({
          success: false,
          remainingAttempts: failedState.remainingAttempts,
          error: sessionRes.error || 'Invalid mobile number or password.',
        });
      }

      rateLimiter.resetFailures(lockKey);

      return res.json({
        success: true,
        mode: sessionRes.mode,
        customToken: sessionRes.customToken,
        signInEmail: sessionRes.signInEmail,
        account: toPublicAuthSummary(existing),
      });
    } catch {
      return res.status(500).json({
        success: false,
        error: 'Authentication database error. Please try again.',
      });
    }
  });

  return { router, store, rateLimiter };
}
