/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'node:net';
import {
  CitizenAuthStore,
  PostgresCitizenAuthStore,
  createCitizenAuthStore,
  hashPasswordScrypt,
  normalizeIndianMobileBackend,
  resolvePostgresPoolConfig,
  validatePasswordPolicyBackend,
  verifyPasswordScrypt,
} from './authStore.ts';
import type { PgPoolLike } from './authStore.ts';
import { AuthRateLimiter } from './rateLimiter.ts';
import { createAuthRouter } from './authRoutes.ts';
import { isCorsOriginAllowed } from './cors.ts';

function createInMemoryMockPgPool(): { pool: PgPoolLike; queries: string[] } {
  const rows: Array<Record<string, unknown>> = [];
  const queries: string[] = [];

  const pool: PgPoolLike = {
    async query<T>(text: string, values: unknown[] = []): Promise<{ rows: T[] }> {
      queries.push(text.trim());
      const sql = text.trim().toUpperCase();

      if (sql.startsWith('CREATE TABLE')) {
        return { rows: [] as T[] };
      }

      if (sql === 'SELECT 1 AS OK') {
        return { rows: [{ ok: 1 }] as unknown as T[] };
      }

      if (sql.includes('WHERE MOBILE_NORMALIZED = $1')) {
        const match = rows.find((r) => r.mobile_normalized === values[0]);
        return { rows: (match ? [match] : []) as T[] };
      }

      if (sql.includes('WHERE EMAIL = $1')) {
        const match = rows.find((r) => r.email === values[0]);
        return { rows: (match ? [match] : []) as T[] };
      }

      if (sql.includes('WHERE FIREBASE_UID = $1')) {
        const match = rows.find((r) => r.firebase_uid === values[0]);
        return { rows: (match ? [match] : []) as T[] };
      }

      if (sql.startsWith('INSERT INTO CITIZEN_AUTH_ACCOUNTS')) {
        const [
          id,
          firebase_uid,
          mobile_normalized,
          mobile_e164,
          email,
          full_name,
          dob,
          password_hash,
          password_salt,
          password_kdf,
          created_at,
          updated_at,
        ] = values;

        if (rows.some((r) => r.mobile_normalized === mobile_normalized || r.email === email || r.firebase_uid === firebase_uid)) {
          const err = new Error('duplicate key value violates unique constraint') as Error & { code?: string };
          err.code = '23505';
          throw err;
        }

        rows.push({
          id,
          firebase_uid,
          mobile_normalized,
          mobile_e164,
          email,
          full_name,
          dob,
          password_hash,
          password_salt,
          password_kdf,
          created_at,
          updated_at,
        });
        return { rows: [] as T[] };
      }

      if (sql.startsWith('UPDATE CITIZEN_AUTH_ACCOUNTS')) {
        const [password_hash, password_salt, password_kdf, updated_at, firebase_uid] = values;
        const target = rows.find((r) => r.firebase_uid === firebase_uid);
        if (target) {
          target.password_hash = password_hash;
          target.password_salt = password_salt;
          target.password_kdf = password_kdf;
          target.updated_at = updated_at;
        }
        return { rows: [] as T[] };
      }

      throw new Error(`Unexpected SQL in test mock: ${text}`);
    },
    async end(): Promise<void> {
      // no-op
    },
  };

  return { pool, queries };
}

describe('Swasthya Wallet Backend Mobile + Password Security & Rate Limiting', () => {
  test('hashPasswordScrypt uses unique per-user salt, never stores plaintext, and verifies accurately', () => {
    const pw = 'Swasthya_Mobile2026!Secure';
    const h1 = hashPasswordScrypt(pw);
    const h2 = hashPasswordScrypt(pw);

    assert.notEqual(h1.salt, h2.salt);
    assert.notEqual(h1.hash, h2.hash);
    assert.notEqual(h1.hash, pw);
    assert.equal(h1.hash.includes(pw), false);
    assert.equal(h1.kdf, 'scrypt-N16384-r8-p1');

    assert.equal(verifyPasswordScrypt(pw, h1.salt, h1.hash), true);
    assert.equal(verifyPasswordScrypt('WrongPassword123!', h1.salt, h1.hash), false);
    assert.equal(verifyPasswordScrypt(pw, h2.salt, h1.hash), false);
  });

  test('normalizeIndianMobileBackend and validatePasswordPolicyBackend enforce strict validation', () => {
    assert.equal(normalizeIndianMobileBackend('+91 98765-43210'), '9876543210');
    assert.equal(normalizeIndianMobileBackend('09876543210'), '9876543210');
    assert.equal(normalizeIndianMobileBackend('5123456789'), null);

    assert.equal(validatePasswordPolicyBackend('Swasthya@2026!Strong').valid, true);
    assert.equal(validatePasswordPolicyBackend('short1!A').valid, false);
    assert.equal(validatePasswordPolicyBackend('NoSpecialChar2026A').valid, false);
  });

  test('resolvePostgresPoolConfig enables SSL for Render remote Postgres and disables only for local/explicit disable', () => {
    const renderCfg = resolvePostgresPoolConfig(
      'postgresql://swasthya_auth:secret@dpg-xyz-a.singapore-postgres.render.com/swasthya_wallet',
      {}
    );
    assert.deepEqual(renderCfg.ssl, { rejectUnauthorized: false });

    const strictCfg = resolvePostgresPoolConfig(
      'postgresql://swasthya_auth:secret@dpg-xyz-a.singapore-postgres.render.com/swasthya_wallet',
      { PGSSL_REJECT_UNAUTHORIZED: 'true' }
    );
    assert.deepEqual(strictCfg.ssl, { rejectUnauthorized: true });

    const localCfg = resolvePostgresPoolConfig('postgresql://postgres:pass@localhost:5432/swasthya_wallet', {});
    assert.equal(localCfg.ssl, false);

    const disabledCfg = resolvePostgresPoolConfig(
      'postgresql://user:pass@db.internal:5432/swasthya_wallet',
      { PGSSLMODE: 'disable' }
    );
    assert.equal(disabledCfg.ssl, false);
  });

  test('createCitizenAuthStore enforces mandatory Postgres DATABASE_URL on Render and returns non-mock static host adapter on non-Render prod web host', async () => {
    const pgStore = createCitizenAuthStore({
      NODE_ENV: 'production',
      RENDER: 'true',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/swasthya_wallet',
    });
    assert.deepEqual(pgStore.getStorageInfo(), { backend: 'postgres', persistent: true });
    await pgStore.close();

    assert.throws(
      () => createCitizenAuthStore({ NODE_ENV: 'production', RENDER: 'true' }),
      /DATABASE_URL is mandatory on Render/i
    );
    assert.throws(
      () => createCitizenAuthStore({ RENDER_SERVICE_ID: 'srv-123' }),
      /DATABASE_URL is mandatory on Render/i
    );
    assert.throws(
      () => createCitizenAuthStore({ NODE_ENV: 'production', REQUIRE_POSTGRES: 'true' }),
      /DATABASE_URL is mandatory on Render/i
    );
    assert.throws(
      () => createCitizenAuthStore({ DATABASE_URL: 'sqlite://local.db' }),
      /Invalid DATABASE_URL protocol/i
    );

    // Non-Render production static host (Cloud Run frontend) boots cleanly without falling back to SQLite/mocks
    const cloudRunWebStore = createCitizenAuthStore({ NODE_ENV: 'production' });
    assert.deepEqual(cloudRunWebStore.getStorageInfo(), {
      backend: 'external-postgres-required',
      persistent: false,
    });
    await assert.rejects(() => cloudRunWebStore.checkConnectivity(), /Render backend/i);
    await assert.rejects(() => cloudRunWebStore.findByMobile('9876543210'), /Render backend/i);
    await cloudRunWebStore.close();

    const devSqliteStore = createCitizenAuthStore({
      NODE_ENV: 'development',
      SWASTHYA_AUTH_DB_PATH: ':memory:',
    });
    assert.deepEqual(devSqliteStore.getStorageInfo(), { backend: 'sqlite', persistent: false });
    await devSqliteStore.close();
  });

  test('isCorsOriginAllowed enforces secure same-origin defaults and configurable CORS_ALLOWED_ORIGINS', () => {
    const prodEnv = {
      NODE_ENV: 'production',
      RENDER_EXTERNAL_URL: 'https://swasthya-wallet-api.onrender.com',
      CORS_ALLOWED_ORIGINS: 'https://ais-pre-custom.run.app, https://portal.swasthyawallet.in/',
    };

    // Exact same-origin Host and configured origins allowed
    assert.equal(
      isCorsOriginAllowed({
        origin: 'https://swasthya-wallet-api.onrender.com',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      true
    );
    assert.equal(
      isCorsOriginAllowed({
        origin: 'https://ais-pre-custom.run.app',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      true
    );
    assert.equal(
      isCorsOriginAllowed({
        origin: 'https://portal.swasthyawallet.in',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      true
    );
    // Capacitor WebView origins allowed
    assert.equal(
      isCorsOriginAllowed({
        origin: 'capacitor://localhost',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      true
    );
    // Third-party wildcard .onrender.com / .run.app / unknown origins blocked unless explicitly listed
    assert.equal(
      isCorsOriginAllowed({
        origin: 'https://unrelated-app.onrender.com',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      false
    );
    assert.equal(
      isCorsOriginAllowed({
        origin: 'https://untrusted.run.app',
        requestHost: 'swasthya-wallet-api.onrender.com',
        env: prodEnv,
      }),
      false
    );
  });

  test('PostgresCitizenAuthStore creates schema, hashes passwords, verifies duplicates (23505), and updates hashes', async () => {
    const { pool, queries } = createInMemoryMockPgPool();
    const pgStore = new PostgresCitizenAuthStore(pool);

    try {
      await pgStore.initialize();
      assert.ok(queries[0].includes('CREATE TABLE IF NOT EXISTS citizen_auth_accounts'));

      const pw = 'RenderPostgres#2026Vault';
      const created = await pgStore.createAccount({
        firebaseUid: 'fb-pg-uid-001',
        mobileNumber: '+91 98111 22334',
        email: 'kavya.nair@example.in',
        fullName: 'Kavya Nair',
        dob: '14/08/1992',
        password: pw,
      });

      assert.equal(created.mobileNormalized, '9811122334');
      assert.equal(created.mobileE164, '+919811122334');
      assert.notEqual(created.passwordHash, pw);
      assert.equal(verifyPasswordScrypt(pw, created.passwordSalt, created.passwordHash), true);

      const fetched = await pgStore.findByMobile('9811122334');
      assert.ok(fetched);
      assert.equal(fetched.firebaseUid, 'fb-pg-uid-001');

      await assert.rejects(
        () =>
          pgStore.createAccount({
            firebaseUid: 'fb-pg-uid-002',
            mobileNumber: '9811122334',
            email: 'other@example.in',
            fullName: 'Duplicate',
            password: pw,
          }),
        (err: Error & { code?: string }) => err.code === '23505'
      );

      const newPw = 'UpdatedRender#2026Vault';
      await pgStore.updatePasswordHashForUid('fb-pg-uid-001', newPw);
      const updated = await pgStore.findByFirebaseUid('fb-pg-uid-001');
      assert.ok(updated);
      assert.equal(verifyPasswordScrypt(newPw, updated.passwordSalt, updated.passwordHash), true);
    } finally {
      await pgStore.close();
    }
  });

  test('CitizenAuthStore (SQLite fallback) persists hashed accounts and blocks duplicate mobile/email', async () => {
    const store = new CitizenAuthStore(':memory:');
    try {
      const pw = 'CitizenPass#2026Vault';
      const created = await store.createAccount({
        firebaseUid: 'fb-uid-store-001',
        mobileNumber: '+91 98111 22334',
        email: 'ananya.verma@example.in',
        fullName: 'Ananya Verma',
        dob: '12/04/1994',
        password: pw,
      });

      assert.equal(created.mobileNormalized, '9811122334');
      assert.equal(created.mobileE164, '+919811122334');
      assert.notEqual(created.passwordHash, pw);
      assert.equal(verifyPasswordScrypt(pw, created.passwordSalt, created.passwordHash), true);

      const byMobile = await store.findByMobile('9811122334');
      assert.ok(byMobile);
      assert.equal(byMobile.firebaseUid, 'fb-uid-store-001');

      const byEmail = await store.findByEmail('ANANYA.VERMA@EXAMPLE.IN');
      assert.ok(byEmail);
      assert.equal(byEmail.id, created.id);

      await assert.rejects(
        () =>
          store.createAccount({
            firebaseUid: 'fb-uid-store-002',
            mobileNumber: '9811122334',
            email: 'different@example.in',
            fullName: 'Duplicate Mobile',
            password: pw,
          }),
        /UNIQUE/i
      );
    } finally {
      await store.close();
    }
  });

  test('AuthRateLimiter enforces failed-login lockout after 5 bad attempts and resets on success', () => {
    const limiter = new AuthRateLimiter({
      maxIpRequests: 100,
      maxFailedAttempts: 5,
      lockoutDurationMs: 60_000,
    });
    const t0 = 1_700_000_000_000;
    const key = 'mobile:9876543210:127.0.0.1';

    for (let i = 1; i <= 4; i++) {
      const decision = limiter.recordFailedAttempt(key, t0 + i * 100);
      assert.equal(decision.allowed, true);
      assert.equal(decision.remainingAttempts, 5 - i);
    }

    const locked = limiter.recordFailedAttempt(key, t0 + 500);
    assert.equal(locked.allowed, false);
    assert.equal(locked.retryAfterSeconds, 60);

    const stillLocked = limiter.checkLoginLock(key, t0 + 10_000);
    assert.equal(stillLocked.allowed, false);
    assert.equal(stillLocked.retryAfterSeconds, 51);

    const afterExpiry = limiter.checkLoginLock(key, t0 + 61_000);
    assert.equal(afterExpiry.allowed, true);

    limiter.recordFailedAttempt(key, t0 + 70_000);
    limiter.resetFailures(key);
    assert.equal(limiter.checkLoginLock(key, t0 + 70_100).remainingAttempts, 5);
  });

  test('Express /api/auth routes register hashed users, block duplicates (409), enforce rate limits (429), and authenticate Mobile+Password', async () => {
    const { pool } = createInMemoryMockPgPool();
    const store = new PostgresCitizenAuthStore(pool);
    await store.initialize();
    const rateLimiter = new AuthRateLimiter({
      maxIpRequests: 50,
      maxFailedAttempts: 5,
      lockoutDurationMs: 60_000,
    });
    const { router } = createAuthRouter({
      store,
      rateLimiter,
      firebaseBridge: {
        getFirebaseAdminSummary: () => ({ projectId: 'gen-lang-client-0909935422', adminSdkActive: true }),
        createFirebaseUserServerSide: async ({ email }) => ({
          success: true,
          firebaseUid: `fb-test-${email.split('@')[0]}`,
          customToken: `custom-token-${email}`,
          mode: 'custom_token',
        }),
        mintFirebaseSessionForVerifiedUser: async ({ firebaseUid }) => ({
          success: true,
          mode: 'custom_token',
          customToken: `session-token-${firebaseUid}`,
        }),
        verifyFirebasePasswordDirectly: async () => false,
      },
    });

    const app = express();
    app.use(express.json());
    app.use('/api/auth', router);

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}/api/auth`;

      // 1. Health endpoint confirms OTP disabled, persistent Postgres backend, & Mobile+Password active
      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as any;
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.otpEnabled, false);
      assert.equal(healthJson.mobilePasswordAuthEnabled, true);
      assert.equal(healthJson.storageBackend, 'postgres');
      assert.equal(healthJson.persistentStorageConfigured, true);
      assert.equal(healthJson.databaseConnected, true);

      // 2. Reject mismatched confirmPassword cleanly
      const mismatchRes = await fetch(`${baseUrl}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Vikram Patel',
          mobileNumber: '9822334455',
          email: 'vikram.patel@example.in',
          password: 'SwasthyaVault_2026!Vikram',
          confirmPassword: 'MismatchVault_2026!Vikram',
        }),
      });
      assert.equal(mismatchRes.status, 400);

      // 3. Valid registration stores scrypt hash (never plaintext password) & returns customToken
      const regRes = await fetch(`${baseUrl}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Vikram Patel',
          dob: '08/11/1990',
          mobileNumber: '+91 98223 34455',
          email: 'vikram.patel@example.in',
          password: 'SwasthyaVault_2026!Vikram',
          confirmPassword: 'SwasthyaVault_2026!Vikram',
        }),
      });
      assert.equal(regRes.status, 201);
      const regJson = (await regRes.json()) as any;
      assert.equal(regJson.success, true);
      assert.equal(regJson.customToken, 'custom-token-vikram.patel@example.in');
      assert.equal(regJson.account.mobileNumber, '9822334455');
      assert.equal(regJson.account.passwordHash, undefined);

      const storedRow = await store.findByMobile('9822334455');
      assert.ok(storedRow);
      assert.notEqual(storedRow.passwordHash, 'SwasthyaVault_2026!Vikram');
      assert.equal(storedRow.passwordHash.includes('SwasthyaVault_2026!Vikram'), false);

      // 4. Duplicate mobile registration rejected with 409
      const dupMobRes = await fetch(`${baseUrl}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Second User',
          mobileNumber: '9822334455',
          email: 'other@example.in',
          password: 'SwasthyaVault_2026!Vikram',
          confirmPassword: 'SwasthyaVault_2026!Vikram',
        }),
      });
      assert.equal(dupMobRes.status, 409);

      // 5. Wrong password attempts trigger 401 -> 429 lockout on 5th failure
      for (let attempt = 1; attempt <= 4; attempt++) {
        const badLogin = await fetch(`${baseUrl}/login-mobile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mobileNumber: '9822334455',
            password: 'WrongPassword_2026!',
          }),
        });
        assert.equal(badLogin.status, 401);
      }

      const fifthFail = await fetch(`${baseUrl}/login-mobile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobileNumber: '9822334455',
          password: 'WrongPassword_2026!',
        }),
      });
      assert.equal(fifthFail.status, 429);
      const fifthJson = (await fifthFail.json()) as any;
      assert.ok(fifthJson.lockedSeconds >= 55);

      // Even correct password is blocked while locked
      const lockedLogin = await fetch(`${baseUrl}/login-mobile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobileNumber: '9822334455',
          password: 'SwasthyaVault_2026!Vikram',
        }),
      });
      assert.equal(lockedLogin.status, 429);

      // Clear lockout for clean login check
      rateLimiter.resetFailures('mobile:9822334455:127.0.0.1');
      rateLimiter.resetFailures('mobile:9822334455:::ffff:127.0.0.1');

      const validLogin = await fetch(`${baseUrl}/login-mobile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mobileNumber: '+91 98223 34455',
          password: 'SwasthyaVault_2026!Vikram',
        }),
      });
      assert.equal(validLogin.status, 200);
      const validJson = (await validLogin.json()) as any;
      assert.equal(validJson.success, true);
      assert.equal(validJson.customToken, 'session-token-fb-test-vikram.patel');
      assert.equal(validJson.account.mobileNumber, '9822334455');
    } finally {
      server.close();
      await store.close();
    }
  });
});
