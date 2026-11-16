/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Secure Backend Auth Store (PostgreSQL Production + Local SQLite Fallback)
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Security invariants:
 * - Zero plaintext passwords persisted anywhere.
 * - Salted scrypt (N=16384, r=8, p=1, keylen=64) + crypto.timingSafeEqual verification.
 * - Strict backend normalization and validation for Indian (+91) mobile numbers & emails.
 * - Production deployments (e.g., Render Free) use persistent PostgreSQL via DATABASE_URL.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import type { PoolConfig, QueryResultRow } from 'pg';

const { Pool } = pg;

export interface StoredCitizenAuthRecord {
  id: string;
  firebaseUid: string;
  mobileNormalized: string;
  mobileE164: string;
  email: string;
  fullName: string;
  dob: string;
  passwordHash: string;
  passwordSalt: string;
  passwordKdf: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCitizenAuthSummary {
  id: string;
  firebaseUid: string;
  mobileNumber: string;
  mobileE164: string;
  email: string;
  fullName: string;
  dob: string;
  createdAt: string;
}

export interface AuthStorageInfo {
  backend: 'postgres' | 'sqlite' | 'external-postgres-required';
  persistent: boolean;
}

export interface PgPoolLike {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
  end(): Promise<void>;
}

export interface CitizenAuthStoreAdapter {
  initialize(): Promise<void>;
  checkConnectivity(): Promise<boolean>;
  findByMobile(mobileInput: string): Promise<StoredCitizenAuthRecord | null>;
  findByEmail(emailInput: string): Promise<StoredCitizenAuthRecord | null>;
  findByFirebaseUid(firebaseUid: string): Promise<StoredCitizenAuthRecord | null>;
  createAccount(params: {
    firebaseUid: string;
    mobileNumber: string;
    email: string;
    fullName: string;
    dob?: string;
    password: string;
  }): Promise<StoredCitizenAuthRecord>;
  updatePasswordHashForUid(firebaseUid: string, newPassword: string): Promise<void>;
  getStorageInfo(): AuthStorageInfo;
  close(): Promise<void>;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_KDF_LABEL = 'scrypt-N16384-r8-p1';

export function normalizeIndianMobileBackend(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  let cleaned = input.replace(/[\s\-\(\)\.]/g, '');
  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.slice(3);
  } else if (cleaned.startsWith('91') && cleaned.length === 12) {
    cleaned = cleaned.slice(2);
  } else if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = cleaned.slice(1);
  }
  return /^[6-9]\d{9}$/.test(cleaned) ? cleaned : null;
}

export function validateEmailBackend(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length > 254) return false;
  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/.test(
    trimmed
  );
}

export function validatePasswordPolicyBackend(password: string): { valid: boolean; errors: string[] } {
  const str = typeof password === 'string' ? password : '';
  const errors: string[] = [];
  if (str.length < 12) errors.push('Minimum 12 characters required');
  if (!/[A-Z]/.test(str)) errors.push('At least one uppercase letter (A-Z)');
  if (!/[a-z]/.test(str)) errors.push('At least one lowercase letter (a-z)');
  if (!/[0-9]/.test(str)) errors.push('At least one number (0-9)');
  if (!/[^A-Za-z0-9]/.test(str)) errors.push('At least one special character');
  return { valid: errors.length === 0, errors };
}

export function validateDobBackend(dob?: string): { valid: boolean; cleaned: string; error?: string } {
  const cleaned = typeof dob === 'string' ? dob.trim() : '';
  if (!cleaned) return { valid: true, cleaned: '' };
  const parts = cleaned.split(/[\/\-\.]/);
  if (parts.length !== 3) {
    return { valid: false, cleaned, error: 'Please enter Date of Birth in DD/MM/YYYY format.' };
  }
  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);
  if (Number.isNaN(day) || Number.isNaN(month) || Number.isNaN(year) || month < 1 || month > 12) {
    return { valid: false, cleaned, error: 'Invalid Date of Birth.' };
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) {
    return { valid: false, cleaned, error: 'Invalid day for the selected month.' };
  }
  const nowYear = new Date().getFullYear();
  if (year < nowYear - 125 || year > nowYear || new Date(year, month - 1, day) > new Date()) {
    return { valid: false, cleaned, error: 'Date of Birth cannot be in the future or out of range.' };
  }
  return { valid: true, cleaned };
}

export function hashPasswordScrypt(password: string, explicitSalt?: string): {
  salt: string;
  hash: string;
  kdf: string;
} {
  const salt = explicitSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return {
    salt,
    hash: derived.toString('hex'),
    kdf: SCRYPT_KDF_LABEL,
  };
}

export function verifyPasswordScrypt(password: string, salt: string, storedHexHash: string): boolean {
  if (!password || !salt || !storedHexHash) return false;
  try {
    const candidate = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    const storedBuf = Buffer.from(storedHexHash, 'hex');
    if (candidate.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(candidate, storedBuf);
  } catch {
    return false;
  }
}

export function toPublicAuthSummary(row: StoredCitizenAuthRecord): PublicCitizenAuthSummary {
  return {
    id: row.id,
    firebaseUid: row.firebaseUid,
    mobileNumber: row.mobileNormalized,
    mobileE164: row.mobileE164,
    email: row.email,
    fullName: row.fullName,
    dob: row.dob,
    createdAt: row.createdAt,
  };
}

function mapDbRow(row: Record<string, unknown>): StoredCitizenAuthRecord {
  return {
    id: String(row.id || ''),
    firebaseUid: String(row.firebase_uid || ''),
    mobileNormalized: String(row.mobile_normalized || ''),
    mobileE164: String(row.mobile_e164 || ''),
    email: String(row.email || ''),
    fullName: String(row.full_name || ''),
    dob: String(row.dob || ''),
    passwordHash: String(row.password_hash || ''),
    passwordSalt: String(row.password_salt || ''),
    passwordKdf: String(row.password_kdf || SCRYPT_KDF_LABEL),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

export function resolvePostgresPoolConfig(
  databaseUrl: string,
  env: Record<string, string | undefined> = process.env
): PoolConfig {
  const cleanUrl = databaseUrl.trim();
  const sslModeEnv = (env.PGSSLMODE || '').trim().toLowerCase();
  const strictVerify = (env.PGSSL_REJECT_UNAUTHORIZED || '').trim().toLowerCase() === 'true';

  let hostname = '';
  let urlSslMode = '';
  try {
    const parsed = new URL(cleanUrl);
    hostname = parsed.hostname.toLowerCase();
    urlSslMode = (parsed.searchParams.get('sslmode') || '').trim().toLowerCase();
  } catch {
    hostname = '';
  }

  const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  const sslDisabled = sslModeEnv === 'disable' || urlSslMode === 'disable' || (isLocalHost && sslModeEnv !== 'require');

  return {
    connectionString: cleanUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: sslDisabled ? false : { rejectUnauthorized: strictVerify },
  };
}

export class PostgresCitizenAuthStore implements CitizenAuthStoreAdapter {
  private readonly pool: PgPoolLike;
  private initPromise: Promise<void> | null = null;

  constructor(databaseUrlOrPool: string | PgPoolLike) {
    if (typeof databaseUrlOrPool === 'string') {
      this.pool = new Pool(resolvePostgresPoolConfig(databaseUrlOrPool));
    } else {
      this.pool = databaseUrlOrPool;
    }
  }

  public async initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.createSchema().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  public async checkConnectivity(): Promise<boolean> {
    await this.initialize();
    await this.pool.query('SELECT 1 AS ok');
    return true;
  }

  private async createSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS citizen_auth_accounts (
        id TEXT PRIMARY KEY,
        firebase_uid TEXT UNIQUE NOT NULL,
        mobile_normalized TEXT UNIQUE NOT NULL,
        mobile_e164 TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        dob TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_kdf TEXT NOT NULL DEFAULT 'scrypt-N16384-r8-p1',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_mobile ON citizen_auth_accounts (mobile_normalized);
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_email ON citizen_auth_accounts (email);
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_fb_uid ON citizen_auth_accounts (firebase_uid);
    `);
  }

  public async findByMobile(mobileInput: string): Promise<StoredCitizenAuthRecord | null> {
    const normalized = normalizeIndianMobileBackend(mobileInput);
    if (!normalized) return null;
    await this.initialize();
    const res = await this.pool.query(
      `SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
              password_hash, password_salt, password_kdf, created_at, updated_at
       FROM citizen_auth_accounts
       WHERE mobile_normalized = $1
       LIMIT 1`,
      [normalized]
    );
    return res.rows[0] ? mapDbRow(res.rows[0]) : null;
  }

  public async findByEmail(emailInput: string): Promise<StoredCitizenAuthRecord | null> {
    const cleanEmail = (emailInput || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    await this.initialize();
    const res = await this.pool.query(
      `SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
              password_hash, password_salt, password_kdf, created_at, updated_at
       FROM citizen_auth_accounts
       WHERE email = $1
       LIMIT 1`,
      [cleanEmail]
    );
    return res.rows[0] ? mapDbRow(res.rows[0]) : null;
  }

  public async findByFirebaseUid(firebaseUid: string): Promise<StoredCitizenAuthRecord | null> {
    if (!firebaseUid) return null;
    await this.initialize();
    const res = await this.pool.query(
      `SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
              password_hash, password_salt, password_kdf, created_at, updated_at
       FROM citizen_auth_accounts
       WHERE firebase_uid = $1
       LIMIT 1`,
      [firebaseUid]
    );
    return res.rows[0] ? mapDbRow(res.rows[0]) : null;
  }

  public async createAccount(params: {
    firebaseUid: string;
    mobileNumber: string;
    email: string;
    fullName: string;
    dob?: string;
    password: string;
  }): Promise<StoredCitizenAuthRecord> {
    const mobileNormalized = normalizeIndianMobileBackend(params.mobileNumber);
    if (!mobileNormalized) {
      throw new Error('Invalid Indian mobile number.');
    }
    await this.initialize();

    const mobileE164 = `+91${mobileNormalized}`;
    const cleanEmail = params.email.trim().toLowerCase();
    const { salt, hash, kdf } = hashPasswordScrypt(params.password);
    const nowIso = new Date().toISOString();
    const id = `auth_${crypto.randomUUID()}`;
    const cleanName = params.fullName.trim();
    const cleanDob = (params.dob || '').trim();

    await this.pool.query(
      `INSERT INTO citizen_auth_accounts (
        id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
        password_hash, password_salt, password_kdf, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [id, params.firebaseUid, mobileNormalized, mobileE164, cleanEmail, cleanName, cleanDob, hash, salt, kdf, nowIso, nowIso]
    );

    return {
      id,
      firebaseUid: params.firebaseUid,
      mobileNormalized,
      mobileE164,
      email: cleanEmail,
      fullName: cleanName,
      dob: cleanDob,
      passwordHash: hash,
      passwordSalt: salt,
      passwordKdf: kdf,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async updatePasswordHashForUid(firebaseUid: string, newPassword: string): Promise<void> {
    await this.initialize();
    const { salt, hash, kdf } = hashPasswordScrypt(newPassword);
    const nowIso = new Date().toISOString();
    await this.pool.query(
      `UPDATE citizen_auth_accounts
       SET password_hash = $1, password_salt = $2, password_kdf = $3, updated_at = $4
       WHERE firebase_uid = $5`,
      [hash, salt, kdf, nowIso, firebaseUid]
    );
  }

  public getStorageInfo(): AuthStorageInfo {
    return { backend: 'postgres', persistent: true };
  }

  public async close(): Promise<void> {
    await this.pool.end();
  }
}

export class CitizenAuthStore implements CitizenAuthStoreAdapter {
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const targetPath =
      dbPath || process.env.SWASTHYA_AUTH_DB_PATH || path.resolve(process.cwd(), 'data', 'swasthya-auth.sqlite');

    if (targetPath !== ':memory:') {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }

    this.db = new DatabaseSync(targetPath);
    this.initSchema();
  }

  public async initialize(): Promise<void> {
    // SQLite schema initialized synchronously during construction
  }

  public async checkConnectivity(): Promise<boolean> {
    this.db.prepare('SELECT 1').get();
    return true;
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS citizen_auth_accounts (
        id TEXT PRIMARY KEY,
        firebase_uid TEXT UNIQUE NOT NULL,
        mobile_normalized TEXT UNIQUE NOT NULL,
        mobile_e164 TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        full_name TEXT NOT NULL,
        dob TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        password_kdf TEXT NOT NULL DEFAULT 'scrypt-N16384-r8-p1',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_mobile ON citizen_auth_accounts (mobile_normalized);
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_email ON citizen_auth_accounts (email);
      CREATE INDEX IF NOT EXISTS idx_citizen_auth_fb_uid ON citizen_auth_accounts (firebase_uid);
    `);
  }

  public async findByMobile(mobileInput: string): Promise<StoredCitizenAuthRecord | null> {
    const normalized = normalizeIndianMobileBackend(mobileInput);
    if (!normalized) return null;
    const stmt = this.db.prepare(`
      SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
             password_hash, password_salt, password_kdf, created_at, updated_at
      FROM citizen_auth_accounts
      WHERE mobile_normalized = ?
      LIMIT 1
    `);
    const row = stmt.get(normalized) as Record<string, string> | undefined;
    return row ? mapDbRow(row) : null;
  }

  public async findByEmail(emailInput: string): Promise<StoredCitizenAuthRecord | null> {
    const cleanEmail = (emailInput || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    const stmt = this.db.prepare(`
      SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
             password_hash, password_salt, password_kdf, created_at, updated_at
      FROM citizen_auth_accounts
      WHERE email = ?
      LIMIT 1
    `);
    const row = stmt.get(cleanEmail) as Record<string, string> | undefined;
    return row ? mapDbRow(row) : null;
  }

  public async findByFirebaseUid(firebaseUid: string): Promise<StoredCitizenAuthRecord | null> {
    if (!firebaseUid) return null;
    const stmt = this.db.prepare(`
      SELECT id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
             password_hash, password_salt, password_kdf, created_at, updated_at
      FROM citizen_auth_accounts
      WHERE firebase_uid = ?
      LIMIT 1
    `);
    const row = stmt.get(firebaseUid) as Record<string, string> | undefined;
    return row ? mapDbRow(row) : null;
  }

  public async createAccount(params: {
    firebaseUid: string;
    mobileNumber: string;
    email: string;
    fullName: string;
    dob?: string;
    password: string;
  }): Promise<StoredCitizenAuthRecord> {
    const mobileNormalized = normalizeIndianMobileBackend(params.mobileNumber);
    if (!mobileNormalized) {
      throw new Error('Invalid Indian mobile number.');
    }
    const mobileE164 = `+91${mobileNormalized}`;
    const cleanEmail = params.email.trim().toLowerCase();
    const { salt, hash, kdf } = hashPasswordScrypt(params.password);
    const nowIso = new Date().toISOString();
    const id = `auth_${crypto.randomUUID()}`;

    const stmt = this.db.prepare(`
      INSERT INTO citizen_auth_accounts (
        id, firebase_uid, mobile_normalized, mobile_e164, email, full_name, dob,
        password_hash, password_salt, password_kdf, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      params.firebaseUid,
      mobileNormalized,
      mobileE164,
      cleanEmail,
      params.fullName.trim(),
      (params.dob || '').trim(),
      hash,
      salt,
      kdf,
      nowIso,
      nowIso
    );

    return {
      id,
      firebaseUid: params.firebaseUid,
      mobileNormalized,
      mobileE164,
      email: cleanEmail,
      fullName: params.fullName.trim(),
      dob: (params.dob || '').trim(),
      passwordHash: hash,
      passwordSalt: salt,
      passwordKdf: kdf,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  public async updatePasswordHashForUid(firebaseUid: string, newPassword: string): Promise<void> {
    const { salt, hash, kdf } = hashPasswordScrypt(newPassword);
    const nowIso = new Date().toISOString();
    const stmt = this.db.prepare(`
      UPDATE citizen_auth_accounts
      SET password_hash = ?, password_salt = ?, password_kdf = ?, updated_at = ?
      WHERE firebase_uid = ?
    `);
    stmt.run(hash, salt, kdf, nowIso, firebaseUid);
  }

  public getStorageInfo(): AuthStorageInfo {
    return { backend: 'sqlite', persistent: false };
  }

  public async close(): Promise<void> {
    this.db.close();
  }
}

/**
 * Guard adapter used strictly when a web-only production container (e.g., AI Studio Cloud Run)
 * serves the built frontend without local DATABASE_URL because citizen auth runs against Render PostgreSQL.
 * Never falls back to SQLite, IndexedDB, or mock storage in production.
 */
export class ExternalBackendAuthStore implements CitizenAuthStoreAdapter {
  private readonly errorMessage =
    'PostgreSQL DATABASE_URL is configured exclusively on the Render backend (https://swasthya-wallet-api.onrender.com).';

  public async initialize(): Promise<void> {
    console.info(`[SwasthyaAuth] Web container mode: ${this.errorMessage}`);
  }

  public async checkConnectivity(): Promise<boolean> {
    throw new Error(this.errorMessage);
  }

  public async findByMobile(): Promise<StoredCitizenAuthRecord | null> {
    throw new Error(this.errorMessage);
  }

  public async findByEmail(): Promise<StoredCitizenAuthRecord | null> {
    throw new Error(this.errorMessage);
  }

  public async findByFirebaseUid(): Promise<StoredCitizenAuthRecord | null> {
    throw new Error(this.errorMessage);
  }

  public async createAccount(): Promise<StoredCitizenAuthRecord> {
    throw new Error(this.errorMessage);
  }

  public async updatePasswordHashForUid(): Promise<void> {
    throw new Error(this.errorMessage);
  }

  public getStorageInfo(): AuthStorageInfo {
    return { backend: 'external-postgres-required', persistent: false };
  }

  public async close(): Promise<void> {
    // no-op
  }
}

export function isRenderRuntime(env: Record<string, string | undefined> = process.env): boolean {
  return env.RENDER === 'true' || Boolean(env.RENDER_SERVICE_ID) || env.REQUIRE_POSTGRES === 'true';
}

export function createCitizenAuthStore(
  env: Record<string, string | undefined> = process.env
): CitizenAuthStoreAdapter {
  const databaseUrl = (env.DATABASE_URL || '').trim();
  if (databaseUrl) {
    if (!databaseUrl.startsWith('postgres://') && !databaseUrl.startsWith('postgresql://')) {
      throw new Error(
        '[SwasthyaAuth] Invalid DATABASE_URL protocol. Expected postgres:// or postgresql:// connection string.'
      );
    }
    return new PostgresCitizenAuthStore(databaseUrl);
  }

  if (isRenderRuntime(env)) {
    throw new Error(
      '[SwasthyaAuth] Fatal: DATABASE_URL is mandatory on Render backend deployments. PostgreSQL persistent storage is required.'
    );
  }

  if (env.NODE_ENV === 'production') {
    return new ExternalBackendAuthStore();
  }

  console.warn(
    '[SwasthyaAuth] Development mode without DATABASE_URL: using temporary local SQLite fallback (not permitted in production/Render).'
  );
  return new CitizenAuthStore();
}
