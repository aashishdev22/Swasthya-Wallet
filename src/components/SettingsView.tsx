/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Citizen Profile, Photo Management & Settings
 * Official Slogan: Digital Health Locker for Citizens
 */

import React, { useState, useEffect } from 'react';
import {
  MedicalRecord,
  NotificationPreferences,
  PatientProfile,
} from '../types/health.ts';
import { SupportedLanguage, SUPPORTED_LANGUAGES, getTranslation } from '../utils/i18n.ts';
import {
  getDriveStatus,
  connectGoogleDrive,
  disconnectGoogleDrive,
  listDriveBackups,
  restoreFromDrive,
  DriveStatus,
  DriveBackupMeta,
} from '../utils/googleDrive.ts';
import { syncEngine, SyncStatusInfo } from '../utils/syncEngine.ts';
import {
  BackupHistoryEntry,
  localVaultDB,
  LocalStorageStats,
  MigrationReport,
} from '../utils/indexedDb.ts';
import { AvatarBadge } from './AvatarBadge.tsx';

interface SettingsViewProps {
  userId?: string;
  patient: PatientProfile;
  allRecords?: MedicalRecord[];
  migrationReport?: MigrationReport | null;
  onRestoreRecords?: (restored: MedicalRecord[]) => Promise<void> | void;
  onUpdateProfile?: (updated: PatientProfile) => Promise<{ success: boolean; error?: string }>;
  onOpenProfilePhotoModal?: (mode: 'upload' | 'view' | 'remove') => void;
  biometricUnlockEnabled?: boolean;
  onToggleBiometricUnlock?: (enabled: boolean) => void;
  onTestBiometricChallenge?: () => void;
  currentLang?: SupportedLanguage;
  onSelectLang?: (lang: SupportedLanguage) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  userId,
  patient,
  allRecords = [],
  migrationReport = null,
  onRestoreRecords,
  onUpdateProfile,
  onOpenProfilePhotoModal,
  biometricUnlockEnabled: controlledBiometric,
  onToggleBiometricUnlock,
  onTestBiometricChallenge,
  currentLang = 'en',
  onSelectLang,
}) => {
  const [localBiometric, setLocalBiometric] = useState(false);
  const biometricUnlockEnabled = controlledBiometric !== undefined ? controlledBiometric : localBiometric;
  const t = getTranslation(currentLang);

  // Editable Citizen Profile fields
  const [fullName, setFullName] = useState(patient.name || '');
  const [dob, setDob] = useState(patient.dob || '');
  const [phone, setPhone] = useState(patient.phone || '');
  const [bloodType, setBloodType] = useState(patient.bloodType || 'Not specified');
  const [abhaNumber, setAbhaNumber] = useState(
    patient.synthMrn && patient.synthMrn !== 'Not linked' ? patient.synthMrn : ''
  );
  const [clinicalNetwork, setClinicalNetwork] = useState(
    patient.clinicalNetwork && patient.clinicalNetwork !== 'Not linked' ? patient.clinicalNetwork : ''
  );
  const [primaryAttending, setPrimaryAttending] = useState(
    patient.primaryAttending && patient.primaryAttending !== 'Not assigned' ? patient.primaryAttending : ''
  );
  const [insurance, setInsurance] = useState(
    patient.insurance && patient.insurance !== 'Not linked' ? patient.insurance : ''
  );
  const [emergencyName, setEmergencyName] = useState(patient.emergencyContactName || '');
  const [emergencyPhone, setEmergencyPhone] = useState(patient.emergencyContactPhone || '');

  const prefs = patient.notificationPreferences || {
    smsEnabled: true,
    emailEnabled: true,
    pushEnabled: true,
  };
  const [smsAlerts, setSmsAlerts] = useState(prefs.smsEnabled);
  const [whatsappAlerts, setWhatsappAlerts] = useState(prefs.pushEnabled);
  const [emailAlerts, setEmailAlerts] = useState(prefs.emailEnabled);
  const [autoSyncAbha, setAutoSyncAbha] = useState(true);

  const [driveStatus, setDriveStatus] = useState<DriveStatus>(() => getDriveStatus());
  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>(() => syncEngine.getStatus());
  const [storageStats, setStorageStats] = useState<LocalStorageStats | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistoryEntry[]>([]);
  const [remoteBackups, setRemoteBackups] = useState<DriveBackupMeta[]>([]);
  const [selectedBackupId, setSelectedBackupId] = useState<string>('');
  const [backupPassphrase, setBackupPassphrase] = useState<string>('');
  const [showPassphrase, setShowPassphrase] = useState<boolean>(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [isDriveBusy, setIsDriveBusy] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    setFullName(patient.name || '');
    setDob(patient.dob || '');
    setPhone(patient.phone || '');
    setBloodType(patient.bloodType || 'Not specified');
    setAbhaNumber(patient.synthMrn && patient.synthMrn !== 'Not linked' ? patient.synthMrn : '');
    setClinicalNetwork(
      patient.clinicalNetwork && patient.clinicalNetwork !== 'Not linked' ? patient.clinicalNetwork : ''
    );
    setPrimaryAttending(
      patient.primaryAttending && patient.primaryAttending !== 'Not assigned' ? patient.primaryAttending : ''
    );
    setInsurance(patient.insurance && patient.insurance !== 'Not linked' ? patient.insurance : '');
    setEmergencyName(patient.emergencyContactName || '');
    setEmergencyPhone(patient.emergencyContactPhone || '');
    if (patient.notificationPreferences) {
      setSmsAlerts(patient.notificationPreferences.smsEnabled);
      setWhatsappAlerts(patient.notificationPreferences.pushEnabled);
      setEmailAlerts(patient.notificationPreferences.emailEnabled);
    }
  }, [patient]);

  useEffect(() => {
    localVaultDB.getStorageStats(userId).then((stats) => setStorageStats(stats));
    if (userId) {
      localVaultDB.getBackupHistory(userId).then((hist) => setBackupHistory(hist));
    }
    const unsub = syncEngine.subscribe((info) => {
      setSyncStatus(info);
      setDriveStatus(getDriveStatus());
      if (info.localStorageStats) {
        setStorageStats(info.localStorageStats);
      }
    });
    return () => unsub();
  }, [userId]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setIsSavingProfile(true);

    const nextPrefs: NotificationPreferences = {
      smsEnabled: smsAlerts,
      emailEnabled: emailAlerts,
      pushEnabled: whatsappAlerts,
    };

    const updatedProfile: PatientProfile = {
      ...patient,
      name: fullName.trim() || patient.name,
      dob: dob.trim(),
      phone: phone.trim(),
      bloodType: bloodType || 'Not specified',
      synthMrn: abhaNumber.trim() || 'Not linked',
      clinicalNetwork: clinicalNetwork.trim() || 'Not linked',
      primaryAttending: primaryAttending.trim() || 'Not assigned',
      insurance: insurance.trim() || 'Not linked',
      emergencyContactName: emergencyName.trim(),
      emergencyContactPhone: emergencyPhone.trim(),
      notificationPreferences: nextPrefs,
    };

    if (onUpdateProfile) {
      const res = await onUpdateProfile(updatedProfile);
      setIsSavingProfile(false);
      if (!res.success) {
        setSaveError(res.error || 'Could not save profile changes.');
        return;
      }
    } else {
      setIsSavingProfile(false);
    }

    showToast(t.success + ': ' + t.settingsTitle);
  };

  const handleApplyPassphrase = () => {
    setDriveError(null);
    if (backupPassphrase.trim().length < 6) {
      setDriveError('Backup passphrase must be at least 6 characters.');
      return;
    }
    syncEngine.setBackupPassphrase(backupPassphrase.trim());
    setDriveStatus(getDriveStatus());
    showToast('Backup passphrase loaded into session memory (never uploaded to Drive).');
  };

  const handleConnectDrive = async () => {
    setDriveError(null);
    setIsDriveBusy(true);
    try {
      const res = await connectGoogleDrive();
      setDriveStatus(getDriveStatus());
      const listed = await listDriveBackups();
      setRemoteBackups(listed);
      if (listed[0]) setSelectedBackupId(listed[0].id);
      showToast(`Connected to Google Drive as ${res.user.email}`);
    } catch (err: any) {
      setDriveStatus(getDriveStatus());
      const msg =
        err?.message || 'Google Drive authorization was cancelled or failed. Storage remains DISCONNECTED.';
      setDriveError(msg);
      showToast('Google Drive connection failed. Local storage remains active.');
    } finally {
      setIsDriveBusy(false);
    }
  };

  const handleManualBackup = async () => {
    setDriveError(null);
    const activePass = backupPassphrase.trim();
    if (activePass.length >= 6) {
      syncEngine.setBackupPassphrase(activePass);
    }
    setIsDriveBusy(true);
    const ok = await syncEngine.triggerManualSync(allRecords, activePass || undefined);
    setIsDriveBusy(false);
    setDriveStatus(getDriveStatus());
    if (userId) {
      setBackupHistory(await localVaultDB.getBackupHistory(userId));
    }
    if (ok) {
      const listed = await listDriveBackups();
      setRemoteBackups(listed);
      if (listed[0]) setSelectedBackupId(listed[0].id);
      showToast('Backup completed: Encrypted PBKDF2-AES-256-GCM archive uploaded.');
    } else {
      const errMsg = syncEngine.getStatus().errorMessage || 'Google Drive backup could not be completed.';
      setDriveError(errMsg);
      showToast(errMsg);
    }
  };

  const handleRestoreFromDrive = async () => {
    setDriveError(null);
    const activePass = backupPassphrase.trim();
    if (activePass.length >= 6) {
      syncEngine.setBackupPassphrase(activePass);
    }
    setIsDriveBusy(true);
    try {
      const backups = remoteBackups.length > 0 ? remoteBackups : await listDriveBackups();
      setRemoteBackups(backups);
      if (backups.length === 0) {
        setDriveError('No encrypted Swasthya Wallet backups found in your Google Drive folder.');
        showToast('No backups found in Google Drive.');
        return;
      }
      const target = backups.find((b) => b.id === selectedBackupId) || backups[0];
      const restored = await restoreFromDrive(target.id, activePass || undefined);
      if (!restored.success || !restored.data) {
        throw new Error(restored.error || 'Could not decrypt or verify backup integrity.');
      }
      if (onRestoreRecords) {
        await onRestoreRecords(restored.data);
      } else {
        for (const rec of restored.data) {
          await localVaultDB.saveHealthRecord(rec, 'synced', userId);
        }
      }
      await syncEngine.markRestoreVerified(restored.data.length, {
        backupId: restored.backupId,
        fileId: target.id,
        fileName: target.name,
        digest: restored.digest,
      });
      if (userId) {
        setBackupHistory(await localVaultDB.getBackupHistory(userId));
      }
      const stats = await localVaultDB.getStorageStats(userId);
      setStorageStats(stats);
      showToast(`Restore verified (SHA-256 matched): ${restored.data.length} record(s) restored.`);
    } catch (err: any) {
      const msg = err?.message || 'Restore from Google Drive failed.';
      setDriveError(msg);
      showToast(msg);
    } finally {
      setIsDriveBusy(false);
    }
  };

  return (
    <div className="flex flex-col w-full gap-5 pb-12">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-24 sm:bottom-6 right-4 sm:right-8 z-50 bg-slate-900 text-white text-xs sm:text-sm font-semibold px-4 py-2.5 rounded-xl shadow-lg border border-slate-700 animate-fadeIn">
          {toastMessage}
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200/80 shadow-xs flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-blue-800 text-[22px]">tune</span>
          <span className="text-xs font-bold text-blue-900 uppercase tracking-wider">
            {t.settingsTitle}
          </span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1">{t.settingsTitle}</h1>
        <p className="text-xs sm:text-sm text-slate-500">{t.settingsSubtitle}</p>
      </div>

      <form onSubmit={handleSave} className="flex flex-col gap-5">
        {saveError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
            <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0">error</span>
            <span>{saveError}</span>
          </div>
        )}

        {/* Section 0: Citizen Profile & Photo */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-5 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-blue-800">account_circle</span>
              <span className="font-bold text-sm text-slate-900">Citizen Profile & Photo</span>
            </div>
            <span className="text-[11px] bg-blue-50 text-blue-900 border border-blue-200 font-bold px-2.5 py-0.5 rounded-full">
              Private Avatar Storage
            </span>
          </div>

          {/* Photo Preview + Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
            <div className="flex items-center gap-4 min-w-0">
              <AvatarBadge
                name={fullName || patient.name}
                avatarUrl={patient.avatarUrl}
                sizeClass="w-16 h-16 sm:w-20 sm:h-20"
                textSizeClass="text-xl"
                roundedClass="rounded-2xl"
                onClick={() =>
                  onOpenProfilePhotoModal?.(patient.avatarUrl ? 'view' : 'upload')
                }
              />
              <div className="min-w-0">
                <div className="font-bold text-sm sm:text-base text-slate-900 truncate">
                  {fullName || patient.name}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 truncate">
                  {patient.email || 'No email linked'} • Username: {patient.username || 'Citizen'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Accepted formats: JPG, JPEG, PNG, WEBP (max 5 MB). Stored in private bucket.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                onClick={() => onOpenProfilePhotoModal?.('upload')}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <span className="material-symbols-outlined text-[16px]">add_a_photo</span>
                <span>{patient.avatarUrl ? 'Change Photo' : 'Upload Photo'}</span>
              </button>
              {patient.avatarUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenProfilePhotoModal?.('view')}
                    className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">visibility</span>
                    <span>View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProfilePhotoModal?.('remove')}
                    className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                    <span>Remove</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Editable Citizen Details Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Full Legal Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="Full name as on Aadhaar"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Date of Birth (DD/MM/YYYY)</label>
              <input
                type="text"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="DD/MM/YYYY"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Mobile Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="+91 10-digit mobile"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Blood Group</label>
              <select
                value={bloodType}
                onChange={(e) => setBloodType(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="Not specified">Not specified</option>
                <option value="A+">A+</option>
                <option value="A-">A-</option>
                <option value="B+">B+</option>
                <option value="B-">B-</option>
                <option value="O+">O+</option>
                <option value="O-">O-</option>
                <option value="AB+">AB+</option>
                <option value="AB-">AB-</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Primary Doctor</label>
              <input
                type="text"
                value={primaryAttending}
                onChange={(e) => setPrimaryAttending(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="Your family physician"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Insurance / PM-JAY Card</label>
              <input
                type="text"
                value={insurance}
                onChange={(e) => setInsurance(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="Insurance or PM-JAY policy"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Emergency Contact Name</label>
              <input
                type="text"
                value={emergencyName}
                onChange={(e) => setEmergencyName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="Relative or caregiver name"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Emergency Contact Phone</label>
              <input
                type="tel"
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                placeholder="+91 XXXXX XXXXX"
              />
            </div>
          </div>
        </div>

        {/* Section 1: 12 Indian Languages Preference */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-blue-800">translate</span>
              <span className="font-bold text-sm text-slate-900">{t.languageSection}</span>
            </div>
            <span className="text-[11px] bg-blue-50 text-blue-900 border border-blue-200 font-bold px-2.5 py-0.5 rounded-full">
              12 Official Indian Languages
            </span>
          </div>

          <p className="text-slate-500 text-xs">
            Choose your preferred language. The entire application will update instantly and save your choice.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 pt-1">
            {SUPPORTED_LANGUAGES.map((lang) => {
              const isSelected = currentLang === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    if (onSelectLang) {
                      onSelectLang(lang.code);
                    }
                    showToast(`Language changed to ${lang.nativeName} (${lang.name})`);
                  }}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between min-h-[58px] ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/80 ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm text-slate-900">{lang.nativeName}</span>
                    {isSelected && <span className="w-2 h-2 rounded-full bg-blue-600"></span>}
                  </div>
                  <span className={`text-[11px] mt-1 ${isSelected ? 'text-blue-800 font-medium' : 'text-slate-500'}`}>
                    {lang.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 2: Biometric Hardware Authentication */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-blue-800">fingerprint</span>
              <span className="font-bold text-sm text-slate-900">{t.biometricSection}</span>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                biometricUnlockEnabled
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {biometricUnlockEnabled ? t.biometricEnforced : t.biometricOptional}
            </span>
          </div>

          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="flex items-start gap-3 min-w-0 pr-2">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                  biometricUnlockEnabled ? 'bg-blue-900 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                <span className="material-symbols-outlined text-[22px]">fingerprint</span>
              </div>
              <div>
                <span className="font-bold text-xs sm:text-sm text-slate-900 block">
                  {t.biometricToggleLabel}
                </span>
                <span className="text-slate-500 text-xs mt-0.5 block leading-relaxed">
                  {t.biometricToggleDesc}
                </span>
              </div>
            </div>
            <button
              type="button"
              id="biometric-unlock-toggle"
              role="switch"
              aria-checked={biometricUnlockEnabled}
              onClick={() => {
                const nextVal = !biometricUnlockEnabled;
                if (onToggleBiometricUnlock) {
                  onToggleBiometricUnlock(nextVal);
                } else {
                  setLocalBiometric(nextVal);
                }
                showToast(`Biometric Unlock requirement ${nextVal ? 'enabled' : 'disabled'}`);
              }}
              className={`w-12 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                biometricUnlockEnabled ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                  biometricUnlockEnabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>

          {biometricUnlockEnabled && (
            <div className="flex flex-col gap-3 p-4 rounded-xl bg-blue-50/50 border border-blue-200/60 animate-fadeIn">
              <span className="text-[11px] text-blue-900 uppercase font-bold tracking-wider">
                Active Enclave Protection Scopes
              </span>

              <div className="flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-900 block">Prompt Biometric on Application Launch</span>
                  <span className="text-slate-500 text-[11px]">
                    Locks session whenever the application re-opens or switches identity
                  </span>
                </div>
                <span className="text-[10px] bg-blue-100 text-blue-900 font-bold px-2 py-0.5 rounded">
                  REQUIRED
                </span>
              </div>

              <div className="h-px bg-blue-100"></div>

              <div className="flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-900 block">Decryption of Sensitive Health Records</span>
                  <span className="text-slate-500 text-[11px]">
                    Requires hardware biometric attestation before decrypting lab tests or DICOM studies
                  </span>
                </div>
                <span className="text-[10px] bg-blue-100 text-blue-900 font-bold px-2 py-0.5 rounded">
                  REQUIRED
                </span>
              </div>

              {onTestBiometricChallenge && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onTestBiometricChallenge}
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-blue-50 text-blue-900 text-xs font-semibold border border-blue-200 shadow-2xs transition-all cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">verified_user</span>
                    <span>{t.testBiometric}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 3: Ayushman Bharat Health Account (ABHA) */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-emerald-700">id_card</span>
              <span className="font-bold text-sm text-slate-900">{t.abhaSection}</span>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                abhaNumber
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {abhaNumber ? 'ABHA LINKED' : 'NOT LINKED'}
            </span>
          </div>

          <p className="text-slate-500 text-xs">{t.abhaDesc}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
            <div>
              <label className="text-[11px] text-slate-500 block mb-1">ABHA Number</label>
              <input
                type="text"
                value={abhaNumber}
                onChange={(e) => setAbhaNumber(e.target.value)}
                placeholder="14-XXXX-XXXX-XXXX"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-500 block mb-1">Linked Health Facility</label>
              <input
                type="text"
                value={clinicalNetwork}
                onChange={(e) => setClinicalNetwork(e.target.value)}
                placeholder="Hospital or clinic network"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900"
              />
            </div>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
            <div>
              <span className="font-semibold text-slate-900 block">
                ABDM Health Information Consent Preference
              </span>
              <span className="text-slate-500 text-[11px]">
                Allows receiving ABHA-linked lab reports or discharge summaries when authorized ABDM integration is active
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAutoSyncAbha(!autoSyncAbha)}
              className={`w-11 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                autoSyncAbha ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                  autoSyncAbha ? 'translate-x-5' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>
        </div>

        {/* Section 4: Notifications */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-4 text-xs">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-blue-800">notifications</span>
              <span className="font-bold text-sm text-slate-900">{t.notificationPreferences}</span>
            </div>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
            <div>
              <span className="font-semibold text-slate-900 block">{t.smsAlerts}</span>
              <span className="text-slate-500 text-[11px]">Receive test results and visit reminders via SMS</span>
            </div>
            <button
              type="button"
              onClick={() => setSmsAlerts(!smsAlerts)}
              className={`w-11 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                smsAlerts ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                  smsAlerts ? 'translate-x-5' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
            <div>
              <span className="font-semibold text-slate-900 block">Email Notifications</span>
              <span className="text-slate-500 text-[11px]">Receive PDF summary confirmations by email</span>
            </div>
            <button
              type="button"
              onClick={() => setEmailAlerts(!emailAlerts)}
              className={`w-11 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                emailAlerts ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                  emailAlerts ? 'translate-x-5' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50">
            <div>
              <span className="font-semibold text-slate-900 block">{t.whatsappAlerts}</span>
              <span className="text-slate-500 text-[11px]">Receive PDF reports and appointment updates</span>
            </div>
            <button
              type="button"
              onClick={() => setWhatsappAlerts(!whatsappAlerts)}
              className={`w-11 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                whatsappAlerts ? 'bg-emerald-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                  whatsappAlerts ? 'translate-x-5' : 'translate-x-0'
                }`}
              ></span>
            </button>
          </div>
        </div>

        {/* Section 5: Local-First Vault Storage, Safe Migration & Encrypted Drive Backup */}
        <div
          id="storage-settings"
          className="bg-white rounded-2xl p-5 sm:p-6 shadow-xs border border-slate-200/80 flex flex-col gap-4 text-xs"
        >
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-blue-900">security</span>
              <span className="font-bold text-sm text-slate-900">Local Vault & Encrypted Backup Settings</span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                  syncStatus.state === 'Backup completed' || syncStatus.state === 'Restore verified'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : syncStatus.state === 'Backup failed'
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : syncStatus.state === 'Backup pending'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-blue-50 text-blue-900 border-blue-200'
                }`}
              >
                {syncStatus.state} {syncStatus.pendingCount > 0 ? `(${syncStatus.pendingCount} queued)` : ''}
              </span>
            </div>
          </div>

          <p className="text-slate-600 text-xs leading-relaxed">
            Your medical locker operates <strong>local-first</strong>: health records, prescriptions, vaccines, and appointments are persisted directly on this device ({storageStats?.storageEngine || 'IndexedDB'}). Cloud uploads to Google Drive are strictly optional, require your personal backup passphrase (PBKDF2-SHA-256 + AES-256-GCM), and never transmit unencrypted medical data to external servers.
          </p>

          {driveError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0">error</span>
              <span>{driveError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            {/* Column A: Primary Local Device Vault */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-xs sm:text-sm">
                    <span className="material-symbols-outlined text-blue-800 text-[18px]">smartphone</span>
                    <span>Primary Device Vault ({storageStats?.storageEngine || 'IndexedDB'})</span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                      storageStats?.storageEngine === 'Unavailable'
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {storageStats?.storageEngine === 'Unavailable' ? 'UNAVAILABLE' : 'PRIMARY ACTIVE'}
                  </span>
                </div>
                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Storage Usage:</span>
                    <span className="font-mono font-semibold text-slate-800">
                      {storageStats ? `${(storageStats.databaseSizeBytes / (1024 * 1024)).toFixed(2)} MB` : '0.00 MB'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Health Records:</span>
                    <span className="font-semibold text-slate-800">
                      {storageStats ? storageStats.recordsCount : allRecords.length} record(s)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Medicines / Vaccines / Visits:</span>
                    <span className="font-semibold text-slate-800">
                      {storageStats?.medicinesCount ?? 0} / {storageStats?.vaccinesCount ?? 0} / {storageStats?.appointmentsCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Connectivity:</span>
                    <span className={`font-medium ${syncStatus.isOnline ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {syncStatus.isOnline ? 'Online (Ready)' : 'Offline (Saved on this device)'}
                    </span>
                  </div>
                </div>
              </div>

              {migrationReport && (
                <div className="p-3 rounded-lg bg-white border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[11px] text-slate-800 flex items-center gap-1">
                      <span className="material-symbols-outlined text-[14px] text-emerald-600">verified</span>
                      Safe Local Migration Report
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        migrationReport.verifiedCountsMatch && migrationReport.integrityCheckPassed
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {migrationReport.integrityCheckPassed ? 'SHA-256 VERIFIED' : 'CHECK WARNING'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Migrated {migrationReport.migratedCounts.records} records, {migrationReport.migratedCounts.medicines} medicines • Duplicates skipped: {migrationReport.duplicatesSkipped} • Snapshot: {migrationReport.snapshotSaved ? 'Saved' : 'No'}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200/60">
                <span className="text-[11px] text-slate-500">
                  Firebase Auth &amp; mobile-password verification handle sign-in only; medical records stay encrypted on this device ({storageStats?.storageEngine === 'AndroidSQLite' ? 'Encrypted Android SQLite' : 'IndexedDB'}).
                </span>
              </div>
            </div>

            {/* Column B: Google Drive Encrypted Backup & Restore */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-xs sm:text-sm">
                    <span className="material-symbols-outlined text-emerald-700 text-[18px]">add_to_drive</span>
                    <span>Google Drive Encrypted Backup</span>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                      driveStatus.isConnected
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {driveStatus.isConnected ? 'CONNECTED' : 'DISCONNECTED'}
                  </span>
                </div>

                {/* User-Held Backup Passphrase */}
                <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="backup-passphrase-input" className="font-bold text-[11px] text-slate-800">
                      User-Held Backup Passphrase (PBKDF2 + AES-256-GCM)
                    </label>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        syncStatus.passphraseConfigured
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {syncStatus.passphraseConfigured ? 'SESSION READY' : 'NOT SET'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="backup-passphrase-input"
                      type={showPassphrase ? 'text' : 'password'}
                      value={backupPassphrase}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                      placeholder="Min 6 chars — never uploaded to Google Drive"
                      className="flex-1 h-9 px-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      className="h-9 px-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 cursor-pointer"
                      aria-label={showPassphrase ? 'Hide backup passphrase' : 'Show backup passphrase'}
                    >
                      <span className="material-symbols-outlined text-[16px]">
                        {showPassphrase ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyPassphrase}
                      className="h-9 px-3 rounded-lg bg-blue-900 hover:bg-blue-800 text-white font-semibold text-xs cursor-pointer"
                    >
                      Unlock
                    </button>
                  </div>
                </div>

                {/* Consent-based Scheduled Backup Toggle */}
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-slate-200">
                  <div className="pr-2">
                    <span className="font-semibold text-slate-900 block text-[11px]">
                      Optional Scheduled Cloud Backup (Consent-Based)
                    </span>
                    <span className="text-slate-500 text-[10px] block">
                      Only encrypts & uploads changes when Drive is connected and passphrase is unlocked
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={syncStatus.scheduledBackupEnabled}
                    onClick={() => {
                      const next = !syncStatus.scheduledBackupEnabled;
                      syncEngine.setScheduledBackupConsent(next);
                      showToast(
                        next
                          ? 'Optional scheduled Drive backup enabled for this browser.'
                          : 'Scheduled Drive backup disabled (manual backup still available).'
                      );
                    }}
                    className={`w-11 h-6 rounded-full relative transition-colors p-0.5 shrink-0 cursor-pointer ${
                      syncStatus.scheduledBackupEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 bg-white rounded-full shadow-xs transition-transform ${
                        syncStatus.scheduledBackupEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    ></span>
                  </button>
                </div>

                <div className="space-y-1 text-xs text-slate-600">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Drive Account:</span>
                    <span className="font-medium text-slate-800 truncate max-w-[180px]">
                      {driveStatus.isConnected && driveStatus.userEmail
                        ? driveStatus.userEmail
                        : driveStatus.signedInGoogleEmail
                        ? `${driveStatus.signedInGoogleEmail} (Drive scope pending)`
                        : 'Not connected'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Last Verified Action:</span>
                    <span className="font-mono text-slate-800">
                      {syncStatus.lastSyncTimestamp
                        ? new Date(syncStatus.lastSyncTimestamp).toLocaleString('en-IN')
                        : 'No Drive backup yet'}
                    </span>
                  </div>
                </div>

                {remoteBackups.length > 0 && (
                  <div>
                    <label htmlFor="drive-backup-version" className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Select Backup Snapshot to Restore & Verify (SHA-256)
                    </label>
                    <select
                      id="drive-backup-version"
                      value={selectedBackupId}
                      onChange={(e) => setSelectedBackupId(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                    >
                      {remoteBackups.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({new Date(b.createdTime).toLocaleDateString('en-IN')})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200/60 flex items-center justify-between gap-2 flex-wrap">
                {driveStatus.isConnected ? (
                  <>
                    <button
                      type="button"
                      disabled={isDriveBusy}
                      onClick={handleManualBackup}
                      className="px-3 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-800 text-white font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {isDriveBusy ? 'Backing up...' : 'Back Up Encrypted'}
                    </button>
                    <button
                      type="button"
                      disabled={isDriveBusy}
                      onClick={handleRestoreFromDrive}
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Restore & Verify
                    </button>
                    <button
                      type="button"
                      disabled={isDriveBusy}
                      onClick={async () => {
                        await disconnectGoogleDrive();
                        setDriveStatus(getDriveStatus());
                        showToast('Google Drive disconnected.');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs transition-colors cursor-pointer"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isDriveBusy}
                    onClick={handleConnectDrive}
                    className="px-4 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-800 text-white font-semibold text-xs transition-colors cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {isDriveBusy ? 'Authorizing...' : 'Connect Personal Google Drive'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Local Backup & Restore History Ledger */}
          {backupHistory.length > 0 && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
              <div className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-blue-800">history</span>
                <span>Backup & Restore Verification History</span>
              </div>
              <div className="space-y-1.5">
                {backupHistory.slice(0, 5).map((entry) => (
                  <div
                    key={entry.backupId}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white px-3 py-2 rounded-lg border border-slate-200/70"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-800 block truncate">{entry.fileName}</span>
                      <span className="text-slate-500">
                        {new Date(entry.createdAt).toLocaleString('en-IN')} • {entry.recordsCount} records • {entry.kdf}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        entry.status === 'Backup failed'
                          ? 'bg-rose-50 text-rose-800'
                          : 'bg-emerald-50 text-emerald-800'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Save Button */}
        <div className="flex justify-end gap-3">
          <button
            type="submit"
            disabled={isSavingProfile}
            className="px-6 py-2.5 bg-blue-900 hover:bg-blue-800 disabled:bg-blue-400 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-all cursor-pointer min-h-[44px]"
          >
            {isSavingProfile ? 'Saving...' : t.save}
          </button>
        </div>
      </form>
    </div>
  );
};
