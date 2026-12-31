/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Swasthya Wallet - Firebase Authentication Service (Web + Capacitor Android)
 * Official Slogan: Digital Health Locker for Citizens
 *
 * Implements (zero OTP):
 * - Google Sign-Up & Sign-In (Web popup/redirect + Android Credential Manager via SocialLogin)
 * - Mobile Number (+91) + Password registration & login backed by Express PostgreSQL scrypt + Firebase Auth
 * - Firebase Email & Password registration, login, and Email Password Reset
 * - Strict verified-email & UID-isolated local vault provisioning
 * - Safe session persistence and vault-locking logout without erasing local records
 */

import {
  GoogleAuthProvider,
  User as FirebaseUser,
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { SocialLogin } from '@capgo/capacitor-social-login';
import {
  cleanEnvValue,
  getFirebaseAuth,
  getFirebaseConfigError,
  getFirebaseWebClientId,
  isFirebaseConfigured,
} from './firebase.ts';
import { localVaultDB } from './indexedDb.ts';
import {
  getFirebaseIdentityProfile,
  lockActiveVaultForUid,
  resolveVaultIdForFirebaseUid,
  saveFirebaseIdentityProfile,
} from './vaultIdentity.ts';
import {
  UserAccount,
  generateSuggestedUsername,
  isNativeCapacitorAndroid,
  normalizeMobile,
  validateDob,
  validateEmail,
  validatePasswordStrength,
} from './auth.ts';
import { createCleanPatientProfile } from './supabaseService.ts';

let nativeGoogleInitialized = false;

const PRODUCTION_RENDER_API_BASE_URL = 'https://swasthya-wallet-api.onrender.com';

export function getAuthApiBaseUrl(): string {
  const envBase = cleanEnvValue((import.meta as any).env?.VITE_API_BASE_URL).replace(/\/+$/, '');
  if (envBase) return envBase;
  return PRODUCTION_RENDER_API_BASE_URL;
}

function buildAuthApiUrl(endpoint: string): string {
  const base = getAuthApiBaseUrl();
  const cleanPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  return `${base}${cleanPath}`;
}

export function classifyFirebaseAuthError(err: any, fallbackContext?: string): string {
  const code = String(err?.code || '').toLowerCase();
  const message = String(err?.message || '').trim();
  const lowerMsg = message.toLowerCase();

  if (code.includes('api-key-not-valid') || lowerMsg.includes('api-key-not-valid')) {
    return 'Firebase Web API key is invalid or misconfigured. Verify VITE_FIREBASE_API_KEY and VITE_FIREBASE_PROJECT_ID match your Firebase project without extra quotes.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || lowerMsg.includes('cancel')) {
    return 'Google authentication was cancelled before completion. No account or session was created.';
  }
  if (code === 'auth/popup-blocked') {
    return 'Popup window was blocked by the browser. Redirecting or allow popups for Swasthya Wallet.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This web domain is not authorized in Firebase Authentication. Add your domain in Firebase Console -> Authentication -> Settings -> Authorized domains.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This Firebase Authentication provider is not enabled yet. Enable Google and Email/Password in Firebase Console -> Authentication -> Sign-in method.';
  }
  if (code === 'auth/too-many-requests' || code === 'auth/quota-exceeded') {
    return 'Too many authentication attempts. Please wait a few minutes before retrying.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'This email address is already registered with a Firebase Swasthya Wallet account. Please sign in instead.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in method. Sign in with your verified provider first.';
  }
  if (code === 'auth/weak-password') {
    return 'Password does not meet security requirements. Use at least 12 characters with upper, lower, numeric, and special characters.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-login-credentials'
  ) {
    return 'Invalid credentials. Please check your mobile number/email and password.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while connecting to Firebase Authentication. Check your internet connection and retry.';
  }
  if (lowerMsg.includes('developer_error') || lowerMsg.includes('10:')) {
    return 'Android Google Sign-In configuration mismatch (DEVELOPER_ERROR). Register com.swasthyawallet.app + your SHA-1/SHA-256 fingerprint and Web Client ID in Google Cloud & Firebase Console.';
  }

  return message || fallbackContext || 'Firebase authentication could not be completed. Please try again.';
}

export function isFirebaseGoogleUser(fbUser: FirebaseUser | null | undefined): boolean {
  if (!fbUser) return false;
  return Array.isArray(fbUser.providerData) && fbUser.providerData.some((p) => p?.providerId === 'google.com');
}

export function resolveFirebaseProvider(fbUser: FirebaseUser | null | undefined): 'google' | 'mobile' | 'email' {
  if (!fbUser) return 'email';
  if (isFirebaseGoogleUser(fbUser)) return 'google';
  const cached = getFirebaseIdentityProfile(fbUser.uid);
  if (cached?.phoneNumber) return 'mobile';
  return 'email';
}

export function firebaseUserToUserAccount(
  fbUser: FirebaseUser,
  localProfile?: {
    name?: string;
    dob?: string;
    phone?: string;
    email?: string;
    synthMrn?: string;
    avatarUrl?: string;
  } | null
): UserAccount {
  const authProvider = resolveFirebaseProvider(fbUser);
  const googleInfo = fbUser.providerData?.find((p) => p?.providerId === 'google.com');
  const cachedIdentity = getFirebaseIdentityProfile(fbUser.uid);

  const vaultMapping = resolveVaultIdForFirebaseUid({
    firebaseUid: fbUser.uid,
    authProvider,
    verifiedEmail: fbUser.emailVerified && fbUser.email ? fbUser.email : undefined,
    verifiedPhone: fbUser.phoneNumber || cachedIdentity?.phoneNumber || undefined,
  });

  const email = (localProfile?.email || fbUser.email || googleInfo?.email || cachedIdentity?.email || '').trim();
  const fullName = (
    localProfile?.name ||
    fbUser.displayName ||
    googleInfo?.displayName ||
    cachedIdentity?.displayName ||
    (email ? email.split('@')[0] : 'Citizen')
  ).trim();
  const mobileNumber =
    normalizeMobile(localProfile?.phone || fbUser.phoneNumber || cachedIdentity?.phoneNumber || '') || '';
  const avatarUrl =
    (localProfile?.avatarUrl || fbUser.photoURL || googleInfo?.photoURL || cachedIdentity?.photoURL || '').trim() ||
    undefined;

  return {
    id: vaultMapping.vaultId,
    firebaseUid: fbUser.uid,
    username: generateSuggestedUsername(fullName, mobileNumber || undefined),
    fullName,
    dob: localProfile?.dob || '',
    mobileNumber,
    email,
    passwordHash: '',
    salt: '',
    abhaId: localProfile?.synthMrn || 'Not linked',
    avatarUrl,
    emailVerified: Boolean(fbUser.emailVerified),
    authProvider,
    createdAt: fbUser.metadata?.creationTime || new Date().toISOString(),
    googleId: googleInfo?.uid,
    googleEmail: authProvider === 'google' && fbUser.emailVerified && email ? email : undefined,
    biometricEnrolled: false,
    passkeyCredentialId: undefined,
  };
}

/**
 * Persists verified Google identity metadata and ensures isolated local vault provisioning
 * (auto-creates a clean account & vault on first-time Google sign-in).
 */
export async function ensureFirebaseGoogleUserInitialized(fbUser: FirebaseUser): Promise<{
  success: boolean;
  account?: UserAccount;
  isNewUser?: boolean;
  error?: string;
}> {
  if (!fbUser?.uid) {
    return {
      success: false,
      error: 'Google sign-in did not return a verified Firebase user ID. No session or vault was created.',
    };
  }

  if (fbUser.emailVerified !== true) {
    const auth = getFirebaseAuth();
    if (auth) {
      await signOut(auth).catch(() => null);
    }
    return {
      success: false,
      error: 'Google account email is not verified. Account creation and account merging were blocked for safety.',
    };
  }

  const googleInfo = fbUser.providerData?.find((p) => p?.providerId === 'google.com');
  const verifiedEmail = (fbUser.email || googleInfo?.email || '').trim().toLowerCase();
  const displayName = (
    fbUser.displayName ||
    googleInfo?.displayName ||
    (verifiedEmail ? verifiedEmail.split('@')[0] : 'Citizen')
  ).trim();
  const photoURL = (fbUser.photoURL || googleInfo?.photoURL || '').trim() || undefined;

  saveFirebaseIdentityProfile({
    uid: fbUser.uid,
    displayName,
    email: verifiedEmail,
    emailVerified: true,
    phoneNumber: fbUser.phoneNumber || '',
    photoURL,
    providerId: 'google.com',
    updatedAt: new Date().toISOString(),
  });

  const vaultMapping = resolveVaultIdForFirebaseUid({
    firebaseUid: fbUser.uid,
    authProvider: 'google',
    verifiedEmail: verifiedEmail || undefined,
    verifiedPhone: fbUser.phoneNumber || undefined,
  });

  let existingProfile = null;
  let isNewUser = false;

  if (localVaultDB.isPersistentStorageSupported()) {
    try {
      const existingVault = await localVaultDB.loadUserVault(vaultMapping.vaultId);
      existingProfile = existingVault.profile;
      const hasExistingData = Boolean(existingVault.profile || existingVault.records.length > 0);
      isNewUser = !hasExistingData;

      if (!existingVault.profile) {
        const cleanProfile = createCleanPatientProfile({
          id: vaultMapping.vaultId,
          username: generateSuggestedUsername(displayName),
          name: displayName,
          email: verifiedEmail,
          avatarUrl: photoURL,
        });
        await localVaultDB.saveUserProfile(vaultMapping.vaultId, cleanProfile);
        existingProfile = cleanProfile;
      } else if (photoURL && !existingVault.profile.avatarUrl) {
        const patched = { ...existingVault.profile, avatarUrl: photoURL };
        await localVaultDB.saveUserProfile(vaultMapping.vaultId, patched);
        existingProfile = patched;
      }
    } catch {
      // Non-fatal; hydrateUserSession surfaces PersistentStorageUnavailableError cleanly if needed
    }
  }

  const account = firebaseUserToUserAccount(fbUser, existingProfile);
  return {
    success: true,
    account,
    isNewUser,
  };
}

/**
 * Direct Google Sign-Up & Sign-In via Firebase Authentication.
 */
export async function signInWithGoogleFirebase(): Promise<{
  success: boolean;
  account?: UserAccount;
  isNewUser?: boolean;
  redirectPending?: boolean;
  error?: string;
}> {
  if (!isFirebaseConfigured()) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Auth client failed to initialize.',
    };
  }

  if (isNativeCapacitorAndroid()) {
    try {
      const webClientId = getFirebaseWebClientId();
      if (!webClientId) {
        return {
          success: false,
          error:
            'Android Google Sign-In requires Web OAuth Client ID (VITE_FIREBASE_WEB_CLIENT_ID or oAuthClientId in firebase-applet-config.json).',
        };
      }

      if (!nativeGoogleInitialized) {
        await SocialLogin.initialize({
          google: {
            webClientId,
            mode: 'online',
          },
        });
        nativeGoogleInitialized = true;
      }

      const nativeRes = await SocialLogin.login({
        provider: 'google',
        options: {
          scopes: ['email', 'profile'],
          filterByAuthorizedAccounts: false,
        },
      });

      const onlineResult = nativeRes?.result as
        | { idToken?: string | null; accessToken?: { token?: string } | null }
        | undefined;
      const idToken = onlineResult?.idToken || null;
      const accessToken = onlineResult?.accessToken?.token || null;

      if (!idToken) {
        return {
          success: false,
          error: 'Google Sign-In did not return a verified ID token on Android. No account or session was created.',
        };
      }

      const credential = GoogleAuthProvider.credential(idToken, accessToken || undefined);
      const userCred = await signInWithCredential(auth, credential);
      return ensureFirebaseGoogleUserInitialized(userCred.user);
    } catch (err: any) {
      return {
        success: false,
        error: classifyFirebaseAuthError(err, 'Android Google authentication failed or was cancelled.'),
      };
    }
  }

  const provider = new GoogleAuthProvider();
  provider.addScope('email');
  provider.addScope('profile');
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const result = await signInWithPopup(auth, provider);
    return ensureFirebaseGoogleUserInitialized(result.user);
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      try {
        await signInWithRedirect(auth, provider);
        return { success: true, redirectPending: true };
      } catch (redirectErr: any) {
        return {
          success: false,
          error: classifyFirebaseAuthError(redirectErr, 'Google redirect sign-in could not start.'),
        };
      }
    }
    return {
      success: false,
      error: classifyFirebaseAuthError(err),
    };
  }
}

export async function completeFirebaseRedirectIfPending(): Promise<{
  handled: boolean;
  success?: boolean;
  account?: UserAccount;
  isNewUser?: boolean;
  error?: string;
}> {
  const auth = getFirebaseAuth();
  if (!auth || isNativeCapacitorAndroid()) {
    return { handled: false };
  }

  try {
    const result = await getRedirectResult(auth);
    if (!result?.user) {
      return { handled: false };
    }
    const init = await ensureFirebaseGoogleUserInitialized(result.user);
    return {
      handled: true,
      success: init.success,
      account: init.account,
      isNewUser: init.isNewUser,
      error: init.error,
    };
  } catch (err: any) {
    return {
      handled: true,
      success: false,
      error: classifyFirebaseAuthError(err),
    };
  }
}

/**
 * Citizen Registration supporting Mobile Number (+91), Email, Password & Confirm Password (NO OTP).
 * Validates inputs on backend, hashes credentials cleanly with scrypt, registers Firebase Auth user,
 * and opens a real persisted Firebase session + isolated local vault.
 */
export async function registerCitizenWithBackendAndFirebase(params: {
  fullName: string;
  dob?: string;
  mobileNumber: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<{
  success: boolean;
  user?: UserAccount;
  verificationEmailSent?: boolean;
  error?: string;
}> {
  const { fullName, dob = '', mobileNumber, email, password, confirmPassword } = params;

  if (!fullName || fullName.trim().length < 2) {
    return { success: false, error: 'Please enter your Full Legal Name.' };
  }
  if (dob.trim()) {
    const dobCheck = validateDob(dob);
    if (!dobCheck.valid) {
      return { success: false, error: dobCheck.error || 'Please enter a valid Date of Birth (DD/MM/YYYY).' };
    }
  }
  const normalizedMob = normalizeMobile(mobileNumber);
  if (!normalizedMob) {
    return {
      success: false,
      error: 'Please enter a valid 10-digit Indian mobile number (+91, starting with 6-9).',
    };
  }
  if (!validateEmail(email)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }
  const passCheck = validatePasswordStrength(password);
  if (!passCheck.valid) {
    return {
      success: false,
      error: `Password does not meet security criteria: ${passCheck.errors.join(', ')}.`,
    };
  }
  if (password !== confirmPassword) {
    return { success: false, error: 'Passwords do not match. Please re-enter identical passwords.' };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }

  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    const cleanDob = dob.trim();
    const endpoint = buildAuthApiUrl('/api/auth/register');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: cleanName,
        dob: cleanDob,
        mobileNumber: normalizedMob,
        email: cleanEmail,
        password,
        confirmPassword,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      mode?: 'custom_token' | 'email_bridge';
      customToken?: string;
      signInEmail?: string;
      error?: string;
    };

    if (!response.ok || !data.success) {
      return {
        success: false,
        error: data.error || 'Registration failed validation. Please verify your details and try again.',
      };
    }

    const userCred =
      data.mode === 'custom_token' && data.customToken
        ? await signInWithCustomToken(auth, data.customToken)
        : await signInWithEmailAndPassword(auth, data.signInEmail || cleanEmail, password);

    const fbUser = userCred.user;
    await updateProfile(fbUser, { displayName: cleanName }).catch(() => null);

    let verificationEmailSent = false;
    try {
      await sendEmailVerification(fbUser);
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }

    const vaultMapping = resolveVaultIdForFirebaseUid({
      firebaseUid: fbUser.uid,
      authProvider: 'mobile',
      verifiedPhone: normalizedMob,
      verifiedEmail: fbUser.emailVerified ? cleanEmail : undefined,
    });

    saveFirebaseIdentityProfile({
      uid: fbUser.uid,
      displayName: cleanName,
      email: cleanEmail,
      emailVerified: Boolean(fbUser.emailVerified),
      phoneNumber: normalizedMob,
      providerId: 'mobile-password',
      updatedAt: new Date().toISOString(),
    });

    const profileObj = createCleanPatientProfile({
      id: vaultMapping.vaultId,
      username: generateSuggestedUsername(cleanName, normalizedMob),
      name: cleanName,
      dob: cleanDob,
      email: cleanEmail,
      phone: normalizedMob,
    });

    if (localVaultDB.isPersistentStorageSupported()) {
      await localVaultDB.saveUserProfile(vaultMapping.vaultId, profileObj).catch(() => null);
    }

    return {
      success: true,
      user: firebaseUserToUserAccount(fbUser, {
        name: cleanName,
        dob: cleanDob,
        phone: normalizedMob,
        email: cleanEmail,
      }),
      verificationEmailSent,
    };
  } catch (err: any) {
    return {
      success: false,
      error: classifyFirebaseAuthError(err, 'Could not complete registration. Please check your connection and try again.'),
    };
  }
}

/**
 * Mobile Number (+91) + Password Login without OTP, verified by the secure backend + Firebase Auth.
 */
export async function loginWithMobileAndPasswordFirebase(
  mobileNumber: string,
  password: string
): Promise<{
  success: boolean;
  user?: UserAccount;
  lockedSeconds?: number;
  error?: string;
}> {
  const normalizedMob = normalizeMobile(mobileNumber);
  if (!normalizedMob) {
    return {
      success: false,
      error: 'Please enter a valid 10-digit Indian mobile number (+91).',
    };
  }
  if (!password) {
    return {
      success: false,
      error: 'Please enter your password.',
    };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }

  try {
    const endpoint = buildAuthApiUrl('/api/auth/login-mobile');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mobileNumber: normalizedMob,
        password,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      mode?: 'custom_token' | 'email_bridge';
      customToken?: string;
      signInEmail?: string;
      lockedSeconds?: number;
      account?: {
        fullName?: string;
        dob?: string;
        mobileNumber?: string;
        email?: string;
      };
      error?: string;
    };

    if (!response.ok || !data.success) {
      return {
        success: false,
        lockedSeconds: data.lockedSeconds,
        error: data.error || 'Invalid mobile number or password.',
      };
    }

    const userCred =
      data.mode === 'custom_token' && data.customToken
        ? await signInWithCustomToken(auth, data.customToken)
        : data.signInEmail
        ? await signInWithEmailAndPassword(auth, data.signInEmail, password)
        : null;

    if (!userCred?.user) {
      return {
        success: false,
        error: 'Backend verification did not return a Firebase session. Please try again.',
      };
    }

    const fbUser = userCred.user;
    const vaultMapping = resolveVaultIdForFirebaseUid({
      firebaseUid: fbUser.uid,
      authProvider: 'mobile',
      verifiedPhone: normalizedMob,
      verifiedEmail: fbUser.emailVerified && fbUser.email ? fbUser.email : undefined,
    });

    let existingProfile = null;
    if (localVaultDB.isPersistentStorageSupported()) {
      const vault = await localVaultDB.loadUserVault(vaultMapping.vaultId).catch(() => null);
      existingProfile = vault?.profile || null;
      if (!existingProfile && data.account?.fullName) {
        const cleanProfile = createCleanPatientProfile({
          id: vaultMapping.vaultId,
          username: generateSuggestedUsername(data.account.fullName, normalizedMob),
          name: data.account.fullName,
          dob: data.account.dob || '',
          email: data.account.email || fbUser.email || '',
          phone: normalizedMob,
        });
        await localVaultDB.saveUserProfile(vaultMapping.vaultId, cleanProfile).catch(() => null);
        existingProfile = cleanProfile;
      }
    }

    saveFirebaseIdentityProfile({
      uid: fbUser.uid,
      displayName: existingProfile?.name || data.account?.fullName || fbUser.displayName || 'Citizen',
      email: existingProfile?.email || data.account?.email || fbUser.email || '',
      emailVerified: Boolean(fbUser.emailVerified),
      phoneNumber: normalizedMob,
      photoURL: existingProfile?.avatarUrl || fbUser.photoURL || undefined,
      providerId: 'mobile-password',
      updatedAt: new Date().toISOString(),
    });

    return {
      success: true,
      user: firebaseUserToUserAccount(fbUser, existingProfile),
    };
  } catch (err: any) {
    return {
      success: false,
      error: classifyFirebaseAuthError(err, 'Unable to verify mobile number and password right now.'),
    };
  }
}

/**
 * Direct Email & Password Registration via Firebase Authentication (legacy / direct email option)
 */
export async function registerWithFirebaseEmail(params: {
  fullName: string;
  dob?: string;
  mobileNumber?: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<{
  success: boolean;
  user?: UserAccount;
  verificationEmailSent?: boolean;
  error?: string;
}> {
  const { fullName, dob = '', mobileNumber = '', email, password, confirmPassword } = params;

  if (mobileNumber.trim()) {
    return registerCitizenWithBackendAndFirebase({
      fullName,
      dob,
      mobileNumber,
      email,
      password,
      confirmPassword,
    });
  }

  if (!fullName || fullName.trim().length < 2) {
    return { success: false, error: 'Please enter your Full Legal Name.' };
  }
  if (dob.trim()) {
    const dobCheck = validateDob(dob);
    if (!dobCheck.valid) {
      return { success: false, error: dobCheck.error || 'Invalid Date of Birth (DD/MM/YYYY).' };
    }
  }
  if (!validateEmail(email)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }
  const passCheck = validatePasswordStrength(password);
  if (!passCheck.valid) {
    return {
      success: false,
      error: `Password does not meet security criteria: ${passCheck.errors.join(', ')}.`,
    };
  }
  if (password !== confirmPassword) {
    return { success: false, error: 'Passwords do not match. Please re-enter identical passwords.' };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }

  try {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const fbUser = cred.user;

    await updateProfile(fbUser, { displayName: cleanName }).catch(() => null);
    let verificationEmailSent = false;
    try {
      await sendEmailVerification(fbUser);
      verificationEmailSent = true;
    } catch {
      verificationEmailSent = false;
    }

    const vaultMapping = resolveVaultIdForFirebaseUid({
      firebaseUid: fbUser.uid,
      authProvider: 'email',
      verifiedEmail: undefined,
    });

    saveFirebaseIdentityProfile({
      uid: fbUser.uid,
      displayName: cleanName,
      email: cleanEmail,
      emailVerified: Boolean(fbUser.emailVerified),
      phoneNumber: '',
      providerId: 'password',
      updatedAt: new Date().toISOString(),
    });

    const profileObj = createCleanPatientProfile({
      id: vaultMapping.vaultId,
      username: generateSuggestedUsername(cleanName),
      name: cleanName,
      dob: dob.trim(),
      email: cleanEmail,
      phone: '',
    });

    if (localVaultDB.isPersistentStorageSupported()) {
      await localVaultDB.saveUserProfile(vaultMapping.vaultId, profileObj).catch(() => null);
    }

    return {
      success: true,
      user: firebaseUserToUserAccount(fbUser, {
        name: cleanName,
        dob: dob.trim(),
        phone: '',
        email: cleanEmail,
      }),
      verificationEmailSent,
    };
  } catch (err: any) {
    return {
      success: false,
      error: classifyFirebaseAuthError(err),
    };
  }
}

/**
 * Email & Password Sign-In via Firebase Authentication
 */
export async function loginWithFirebaseEmail(
  email: string,
  password: string
): Promise<{
  success: boolean;
  user?: UserAccount;
  error?: string;
}> {
  if (!validateEmail(email)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }
  if (!password) {
    return { success: false, error: 'Please enter your password.' };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }

  try {
    const cleanEmail = email.trim().toLowerCase();
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    const fbUser = cred.user;

    const vaultMapping = resolveVaultIdForFirebaseUid({
      firebaseUid: fbUser.uid,
      authProvider: 'email',
      verifiedEmail: fbUser.emailVerified && fbUser.email ? fbUser.email : undefined,
    });

    let existingProfile = null;
    if (localVaultDB.isPersistentStorageSupported()) {
      const vault = await localVaultDB.loadUserVault(vaultMapping.vaultId).catch(() => null);
      existingProfile = vault?.profile || null;
    }

    saveFirebaseIdentityProfile({
      uid: fbUser.uid,
      displayName: existingProfile?.name || fbUser.displayName || cleanEmail.split('@')[0],
      email: fbUser.email || cleanEmail,
      emailVerified: Boolean(fbUser.emailVerified),
      phoneNumber: existingProfile?.phone || fbUser.phoneNumber || '',
      photoURL: existingProfile?.avatarUrl || fbUser.photoURL || undefined,
      providerId: 'password',
      updatedAt: new Date().toISOString(),
    });

    return {
      success: true,
      user: firebaseUserToUserAccount(fbUser, existingProfile),
    };
  } catch (err: any) {
    return {
      success: false,
      error: classifyFirebaseAuthError(err),
    };
  }
}

export async function sendFirebasePasswordResetEmail(email: string): Promise<{
  success: boolean;
  error?: string;
}> {
  if (!validateEmail(email)) {
    return { success: false, error: 'Please enter a valid registered email address.' };
  }
  const auth = getFirebaseAuth();
  if (!auth) {
    return {
      success: false,
      error: getFirebaseConfigError() || 'Firebase Authentication is not configured.',
    };
  }
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: classifyFirebaseAuthError(err),
    };
  }
}

export async function getActiveFirebaseUser(): Promise<UserAccount | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;

  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady();
    }
  } catch {
    // proceed with currentUser snapshot
  }

  const fbUser = auth.currentUser;
  if (!fbUser) return null;

  const vaultMapping = resolveVaultIdForFirebaseUid({
    firebaseUid: fbUser.uid,
    authProvider: resolveFirebaseProvider(fbUser),
    verifiedEmail: fbUser.emailVerified && fbUser.email ? fbUser.email : undefined,
    verifiedPhone: fbUser.phoneNumber || undefined,
  });

  let existingProfile = null;
  if (localVaultDB.isPersistentStorageSupported()) {
    const vault = await localVaultDB.loadUserVault(vaultMapping.vaultId).catch(() => null);
    existingProfile = vault?.profile || null;
  }

  return firebaseUserToUserAccount(fbUser, existingProfile);
}

export async function signOutFirebaseUser(): Promise<void> {
  const auth = getFirebaseAuth();
  const uid = auth?.currentUser?.uid || null;
  // Lock active local vault WITHOUT deleting encrypted medical records
  lockActiveVaultForUid(uid);

  if (auth) {
    try {
      await signOut(auth);
    } catch {
      // ignore signOut failure
    }
  }

  if (isNativeCapacitorAndroid() && nativeGoogleInitialized) {
    try {
      await SocialLogin.logout({ provider: 'google' });
    } catch {
      // ignore if Google wasn't the active provider
    }
  }
}
