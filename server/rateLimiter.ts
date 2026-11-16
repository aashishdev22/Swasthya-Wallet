/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Backend Authentication Rate Limiter
 * Official Slogan: Digital Health Locker for Citizens
 */

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
  reason?: string;
}

interface WindowBucket {
  count: number;
  resetAt: number;
}

interface FailureBucket {
  failedAttempts: number;
  lockedUntil: number | null;
  lastAttemptAt: number;
}

export class AuthRateLimiter {
  private readonly ipWindowBuckets = new Map<string, WindowBucket>();
  private readonly failedBuckets = new Map<string, FailureBucket>();
  private readonly maxIpRequests: number;
  private readonly ipWindowMs: number;
  private readonly maxFailedAttempts: number;
  private readonly lockoutDurationMs: number;

  constructor(options?: {
    maxIpRequests?: number;
    ipWindowMs?: number;
    maxFailedAttempts?: number;
    lockoutDurationMs?: number;
  }) {
    this.maxIpRequests = options?.maxIpRequests ?? 30;
    this.ipWindowMs = options?.ipWindowMs ?? 15 * 60 * 1000;
    this.maxFailedAttempts = options?.maxFailedAttempts ?? 5;
    this.lockoutDurationMs = options?.lockoutDurationMs ?? 60 * 1000;
  }

  public checkIpQuota(clientIp: string, now = Date.now()): RateLimitDecision {
    const key = (clientIp || 'unknown').trim();
    const existing = this.ipWindowBuckets.get(key);

    if (!existing || now >= existing.resetAt) {
      this.ipWindowBuckets.set(key, {
        count: 1,
        resetAt: now + this.ipWindowMs,
      });
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: Math.max(0, this.maxIpRequests - 1),
      };
    }

    if (existing.count >= this.maxIpRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        remainingAttempts: 0,
        reason: `Too many authentication requests from this device. Please wait ${retryAfterSeconds} seconds before retrying.`,
      };
    }

    existing.count += 1;
    this.ipWindowBuckets.set(key, existing);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remainingAttempts: Math.max(0, this.maxIpRequests - existing.count),
    };
  }

  public checkLoginLock(key: string, now = Date.now()): RateLimitDecision {
    const bucket = this.failedBuckets.get(key);
    if (!bucket) {
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: this.maxFailedAttempts,
      };
    }

    if (bucket.lockedUntil && bucket.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        remainingAttempts: 0,
        reason: `Too many failed login attempts. Account access is temporarily locked for ${retryAfterSeconds} seconds.`,
      };
    }

    if (bucket.lockedUntil && bucket.lockedUntil <= now) {
      this.failedBuckets.delete(key);
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: this.maxFailedAttempts,
      };
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remainingAttempts: Math.max(0, this.maxFailedAttempts - bucket.failedAttempts),
    };
  }

  public recordFailedAttempt(key: string, now = Date.now()): RateLimitDecision {
    let bucket = this.failedBuckets.get(key);
    if (!bucket || (bucket.lockedUntil && bucket.lockedUntil <= now)) {
      bucket = { failedAttempts: 0, lockedUntil: null, lastAttemptAt: now };
    }

    bucket.failedAttempts += 1;
    bucket.lastAttemptAt = now;

    if (bucket.failedAttempts >= this.maxFailedAttempts) {
      bucket.lockedUntil = now + this.lockoutDurationMs;
      this.failedBuckets.set(key, bucket);
      const retryAfterSeconds = Math.max(1, Math.ceil(this.lockoutDurationMs / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        remainingAttempts: 0,
        reason: `Too many failed login attempts. Access temporarily locked for ${retryAfterSeconds} seconds.`,
      };
    }

    this.failedBuckets.set(key, bucket);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remainingAttempts: Math.max(0, this.maxFailedAttempts - bucket.failedAttempts),
    };
  }

  public resetFailures(key: string): void {
    this.failedBuckets.delete(key);
  }
}
