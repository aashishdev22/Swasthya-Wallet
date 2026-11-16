/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Native Android Encrypted SQLite Capacitor Bridge
 * Official Slogan: Digital Health Locker for Citizens
 */

import { registerPlugin } from '@capacitor/core';

export interface EncryptedVaultSqlitePluginInterface {
  putItem(options: {
    storeName: string;
    entryKey: string;
    userId?: string;
    value: Record<string, any>;
  }): Promise<void>;
  getAllItems(options: { storeName: string }): Promise<{ items: any[] }>;
  getByKey(options: { storeName: string; entryKey: string }): Promise<{ item: any | null }>;
  getAllByUser(options: { storeName: string; userId: string }): Promise<{ items: any[] }>;
  deleteItem(options: { storeName: string; entryKey: string }): Promise<void>;
  getDatabaseSizeBytes(): Promise<{ sizeBytes: number }>;
}

const EncryptedVaultSqlitePlugin = registerPlugin<EncryptedVaultSqlitePluginInterface>('EncryptedVaultSqlite');

export function isNativeAndroidEncryptedSqliteActive(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  if (!w.Capacitor) return false;
  const isNative = typeof w.Capacitor.isNativePlatform === 'function' ? w.Capacitor.isNativePlatform() : false;
  const platform = typeof w.Capacitor.getPlatform === 'function' ? w.Capacitor.getPlatform() : '';
  return Boolean(isNative && platform === 'android');
}

export function getNativeAndroidSqlitePlugin(): EncryptedVaultSqlitePluginInterface {
  return EncryptedVaultSqlitePlugin;
}
