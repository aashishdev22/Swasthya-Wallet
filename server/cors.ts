/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Secure CORS Policy with Same-Origin Defaults & Configurable Allowlist
 * Official Slogan: Digital Health Locker for Citizens
 */

const CAPACITOR_ORIGINS = new Set([
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
]);

export function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.protocol || !parsed.host) return null;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'capacitor:') {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

export function parseConfiguredCorsOrigins(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw || typeof raw !== 'string') return result;

  for (const part of raw.split(',')) {
    const normalized = normalizeOrigin(part);
    if (normalized) {
      result.add(normalized);
    }
  }
  return result;
}

export function isCorsOriginAllowed(params: {
  origin?: string;
  requestHost?: string;
  env?: Record<string, string | undefined>;
}): boolean {
  const normalizedOrigin = normalizeOrigin(params.origin);
  if (!normalizedOrigin) return false;

  const env = params.env || process.env;

  // 1. Secure same-origin default: allow Origin matching the request Host header
  const cleanHost = (params.requestHost || '').trim().toLowerCase();
  if (cleanHost) {
    if (normalizedOrigin === `https://${cleanHost}` || normalizedOrigin === `http://${cleanHost}`) {
      return true;
    }
  }

  // 2. Allow the service's own deployed URL / app URL if provided
  for (const ownUrl of [env.RENDER_EXTERNAL_URL, env.APP_URL]) {
    const normalizedOwn = normalizeOrigin(ownUrl);
    if (normalizedOwn && normalizedOrigin === normalizedOwn) {
      return true;
    }
  }

  // 3. Always permit Capacitor native Android/iOS WebView container origins
  if (CAPACITOR_ORIGINS.has(normalizedOrigin)) {
    return true;
  }

  // 4. Explicit comma-separated allowlist via CORS_ALLOWED_ORIGINS
  const configured = parseConfiguredCorsOrigins(env.CORS_ALLOWED_ORIGINS);
  if (configured.has(normalizedOrigin)) {
    return true;
  }

  // 5. Local development convenience (never enabled in production)
  if (env.NODE_ENV !== 'production') {
    if (
      normalizedOrigin.startsWith('http://localhost:') ||
      normalizedOrigin.startsWith('https://localhost:') ||
      normalizedOrigin.startsWith('http://127.0.0.1:')
    ) {
      return true;
    }
  }

  return false;
}
