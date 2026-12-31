/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as authModule from './auth.ts';
import * as firebaseAuthModule from './firebaseAuth.ts';
import {
  detectIdentifierType,
  normalizeMobile,
  validateDob,
  validateEmail,
  validatePasswordStrength,
  registerUser,
  authenticateUser,
  DEFAULT_DEMO_USER,
  signInWithGoogle,
  authenticateWithBiometrics,
  requestPasswordReset,
  verifyResetToken,
  completePasswordReset,
  createSession,
  getCurrentSessionUser,
  destroySession,
  toIndianE164,
  maskIndianMobile,
  parseOAuthCallbackParams,
  ANDROID_APP_SCHEME,
  ANDROID_OAUTH_REDIRECT_URL,
} from './auth.ts';
import {
  resolveFirebaseConfig,
  isFirebaseConfigured,
  getFirebaseWebClientId,
} from './firebase.ts';
import {
  classifyFirebaseAuthError,
  firebaseUserToUserAccount,
  isFirebaseGoogleUser,
  loginWithMobileAndPasswordFirebase,
  registerCitizenWithBackendAndFirebase,
  registerWithFirebaseEmail,
  resolveFirebaseProvider,
} from './firebaseAuth.ts';
import {
  getActiveVaultLockState,
  linkVerifiedLegacyVaultToFirebaseUid,
  lockActiveVaultForUid,
  resolveVaultIdForFirebaseUid,
} from './vaultIdentity.ts';

describe('Swasthya Wallet Authentication Engine & Zero-OTP Firebase Tests', () => {
  test('All mobile OTP functions are completely removed from auth modules', () => {
    assert.equal('validateOtpCode' in authModule, false);
    assert.equal('getOtpResendCooldown' in authModule, false);
    assert.equal('verifyResetTokenOrOtp' in authModule, false);
    assert.equal('startFirebasePhoneRegistration' in firebaseAuthModule, false);
    assert.equal('verifyFirebasePhoneRegistrationOtp' in firebaseAuthModule, false);
    assert.equal('startFirebasePhoneOtpForLoginOrRecovery' in firebaseAuthModule, false);
    assert.equal('verifyFirebasePhoneOtpForLoginOrRecovery' in firebaseAuthModule, false);
    assert.equal('resendFirebasePhoneOtp' in firebaseAuthModule, false);
  });

  test('detectIdentifierType correctly identifies username, mobile, and email', () => {
    assert.equal(detectIdentifierType('aarav.sharma@health.in'), 'email');
    assert.equal(detectIdentifierType('user@example.com'), 'email');

    assert.equal(detectIdentifierType('9876543210'), 'mobile');
    assert.equal(detectIdentifierType('+91 98765 43210'), 'mobile');
    assert.equal(detectIdentifierType('+919876543210'), 'mobile');
    assert.equal(detectIdentifierType('09876543210'), 'mobile');
    assert.equal(detectIdentifierType('919876543210'), 'mobile');

    assert.equal(detectIdentifierType('aaravsharma'), 'username');
    assert.equal(detectIdentifierType('patient_rajesh'), 'username');
    assert.equal(detectIdentifierType('aarav123'), 'username');

    assert.equal(detectIdentifierType(''), 'empty');
    assert.equal(detectIdentifierType('   '), 'empty');
  });

  test('normalizeMobile handles standard Indian phone variations and rejects invalid', () => {
    assert.equal(normalizeMobile('9876543210'), '9876543210');
    assert.equal(normalizeMobile('+91 98765 43210'), '9876543210');
    assert.equal(normalizeMobile('+919876543210'), '9876543210');
    assert.equal(normalizeMobile('09876543210'), '9876543210');
    assert.equal(normalizeMobile('919876543210'), '9876543210');

    assert.equal(normalizeMobile('1234567890'), null);
    assert.equal(normalizeMobile('5552348901'), null);
    assert.equal(normalizeMobile('987654321'), null);
    assert.equal(normalizeMobile('98765432100'), null);
  });

  test('validateDob enforces DD/MM/YYYY format and valid dates', () => {
    assert.equal(validateDob('15/08/1992').valid, true);
    assert.equal(validateDob('29/02/2020').valid, true);
    assert.equal(validateDob('31/12/1985').valid, true);

    assert.equal(validateDob('32/01/1990').valid, false);
    assert.equal(validateDob('15/13/1990').valid, false);
    assert.equal(validateDob('29/02/2021').valid, false);
    assert.equal(validateDob('15/08/2099').valid, false);
    assert.equal(validateDob('invalid-date').valid, false);
  });

  test('validateEmail validates proper email addresses', () => {
    assert.equal(validateEmail('aarav.sharma@health.in'), true);
    assert.equal(validateEmail('user@domain.co.in'), true);
    assert.equal(validateEmail('invalid-email'), false);
    assert.equal(validateEmail('user@'), false);
    assert.equal(validateEmail('@domain.com'), false);
  });

  test('validatePasswordStrength checks all 5 security criteria', () => {
    const strong = validatePasswordStrength('SwasthyaKey_2024!Aarav');
    assert.equal(strong.valid, true);
    assert.equal(strong.checks.minLength, true);
    assert.equal(strong.checks.hasUpper, true);
    assert.equal(strong.checks.hasLower, true);
    assert.equal(strong.checks.hasNumber, true);
    assert.equal(strong.checks.hasSpecial, true);

    const short = validatePasswordStrength('Short1!Aa');
    assert.equal(short.valid, false);
    assert.equal(short.checks.minLength, false);

    const noSpecial = validatePasswordStrength('SwasthyaKey2024Aarav');
    assert.equal(noSpecial.valid, false);
    assert.equal(noSpecial.checks.hasSpecial, false);

    const noNumber = validatePasswordStrength('SwasthyaKey!AaravTest');
    assert.equal(noNumber.valid, false);
    assert.equal(noNumber.checks.hasNumber, false);
  });

  test('Default account authenticates cleanly and blocks invalid passwords', async () => {
    const password = 'SwasthyaKey_2024!Aarav';

    const authByUsername = await authenticateUser('aaravsharma', password);
    assert.equal(authByUsername.success, true);
    assert.equal(authByUsername.identifierType, 'username');
    assert.equal(authByUsername.user?.fullName, 'Aarav Sharma');

    const authByMobile = await authenticateUser('9876543210', password);
    assert.equal(authByMobile.success, true);
    assert.equal(authByMobile.identifierType, 'mobile');
    assert.equal(authByMobile.user?.id, authByUsername.user?.id);

    const authByEmail = await authenticateUser('aarav.sharma@health.in', password);
    assert.equal(authByEmail.success, true);
    assert.equal(authByEmail.identifierType, 'email');

    const failedAuth = await authenticateUser('aaravsharma', 'WrongPassword123!');
    assert.equal(failedAuth.success, false);
  });

  test('registerUser creates account without synthetic ABHA/passkey fields and prevents duplicates', async () => {
    const res = await registerUser({
      fullName: 'Priya Sharma',
      dob: '24/09/1996',
      mobileNumber: '+91 98234 56789',
      email: 'priya.sharma@swasthya.in',
      password: 'SwasthyaPass_2024!Priya',
      confirmPassword: 'SwasthyaPass_2024!Priya',
      enrollBiometrics: true,
    });

    assert.equal(res.success, true);
    assert.ok(res.user);
    assert.equal(res.user.fullName, 'Priya Sharma');
    assert.equal(res.user.mobileNumber, '9823456789');
    assert.equal(res.user.abhaId, 'Not linked');
    assert.equal(res.user.biometricEnrolled, false);
    assert.equal(res.user.passkeyCredentialId, undefined);

    const duplicateMobile = await registerUser({
      fullName: 'Another Person',
      dob: '10/01/1990',
      mobileNumber: '9823456789',
      email: 'another@example.com',
      password: 'SwasthyaPass_2024!Priya',
      confirmPassword: 'SwasthyaPass_2024!Priya',
    });
    assert.equal(duplicateMobile.success, false);
    assert.match(duplicateMobile.error || '', /mobile number is already registered/i);
  });

  test('Google Sign-In helper handles existing users, auto-accounts, and rejects unverified emails', async () => {
    const googleLogin = await signInWithGoogle({
      googleId: 'g_sub_123456',
      email: 'aarav.sharma@health.in',
      name: 'Aarav Sharma',
      emailVerified: true,
    });
    assert.equal(googleLogin.success, true);
    assert.equal(googleLogin.user?.id, DEFAULT_DEMO_USER.id);

    const newGoogleCitizen = await signInWithGoogle({
      googleId: 'g_sub_998877',
      email: 'kavita.deshmukh@gmail.com',
      name: 'Kavita Deshmukh',
      avatarUrl: 'https://lh3.googleusercontent.com/a/kavita-photo',
      emailVerified: true,
    });
    assert.equal(newGoogleCitizen.success, true);
    assert.equal(newGoogleCitizen.isNewUser, true);
    assert.equal(newGoogleCitizen.user?.abhaId, 'Not linked');
    assert.equal(newGoogleCitizen.user?.biometricEnrolled, false);

    const unverifiedMergeAttempt = await signInWithGoogle({
      googleId: 'g_sub_unverified_999',
      email: 'aarav.sharma@health.in',
      name: 'Spoofed User',
      emailVerified: false,
    });
    assert.equal(unverifiedMergeAttempt.success, false);
    assert.match(unverifiedMergeAttempt.error || '', /unverified email/i);
  });

  test('Firebase config resolves project credentials & Web OAuth Client ID cleanly', () => {
    const cfg = resolveFirebaseConfig();
    assert.ok(cfg.projectId);
    assert.ok(cfg.apiKey);
    assert.ok(cfg.appId);
    assert.equal(isFirebaseConfigured(), true);
    assert.ok(getFirebaseWebClientId());

    // Quoted AI Studio secret values (e.g. "\"swasthya-wallet\"") and trailing commas are stripped cleanly
    const quotedCfg = resolveFirebaseConfig(
      {
        VITE_FIREBASE_API_KEY: '"AIzaSyTestKey1234567890",',
        VITE_FIREBASE_AUTH_DOMAIN: '"swasthya-wallet.firebaseapp.com"',
        VITE_FIREBASE_PROJECT_ID: '"swasthya-wallet"',
        VITE_FIREBASE_STORAGE_BUCKET: '"swasthya-wallet.firebasestorage.app"',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '"191695726399"',
        VITE_FIREBASE_APP_ID: '"1:191695726399:web:c5f9ba445484fa4baf158a"',
        VITE_FIREBASE_MEASUREMENT_ID: '"G-79XW4W9XLL"',
      },
      {
        projectId: 'different-legacy-project',
        oAuthClientId: '999999-wrong.apps.googleusercontent.com',
      }
    );
    assert.equal(quotedCfg.apiKey, 'AIzaSyTestKey1234567890');
    assert.equal(quotedCfg.projectId, 'swasthya-wallet');
    assert.equal(quotedCfg.authDomain, 'swasthya-wallet.firebaseapp.com');
    assert.equal(quotedCfg.messagingSenderId, '191695726399');
    assert.equal(quotedCfg.appId, '1:191695726399:web:c5f9ba445484fa4baf158a');
    // Must NOT pull oAuthClientId from a mismatched fallback project
    assert.equal(quotedCfg.oAuthClientId, undefined);
    assert.equal(
      isFirebaseConfigured({
        VITE_FIREBASE_API_KEY: '"AIzaSyTestKey1234567890"',
        VITE_FIREBASE_AUTH_DOMAIN: '"swasthya-wallet.firebaseapp.com"',
        VITE_FIREBASE_PROJECT_ID: '"swasthya-wallet"',
        VITE_FIREBASE_MESSAGING_SENDER_ID: '"191695726399"',
        VITE_FIREBASE_APP_ID: '"1:191695726399:web:c5f9ba445484fa4baf158a"',
      }),
      true
    );
  });

  test('Firebase Google user mapper preserves verified Google identity without synthetic health fields', () => {
    const fakeFirebaseGoogleUser: any = {
      uid: 'fb-uid-google-001',
      displayName: 'Meera Iyer',
      email: 'meera.iyer@gmail.com',
      emailVerified: true,
      phoneNumber: null,
      photoURL: 'https://lh3.googleusercontent.com/a/meera-avatar',
      providerData: [
        {
          providerId: 'google.com',
          uid: 'google-oidc-sub-777',
          displayName: 'Meera Iyer',
          email: 'meera.iyer@gmail.com',
          photoURL: 'https://lh3.googleusercontent.com/a/meera-avatar',
        },
      ],
      metadata: {
        creationTime: '2026-11-15T10:00:00Z',
      },
    };

    assert.equal(isFirebaseGoogleUser(fakeFirebaseGoogleUser), true);
    assert.equal(resolveFirebaseProvider(fakeFirebaseGoogleUser), 'google');
    const mapped = firebaseUserToUserAccount(fakeFirebaseGoogleUser);
    assert.equal(mapped.id, 'fb-uid-google-001');
    assert.equal(mapped.firebaseUid, 'fb-uid-google-001');
    assert.equal(mapped.authProvider, 'google');
    assert.equal(mapped.fullName, 'Meera Iyer');
    assert.equal(mapped.email, 'meera.iyer@gmail.com');
    assert.equal(mapped.googleId, 'google-oidc-sub-777');
    assert.equal(mapped.abhaId, 'Not linked');
  });

  test('classifyFirebaseAuthError covers cancelled popup, invalid credentials, rate limit, and Android config mismatch', () => {
    assert.match(
      classifyFirebaseAuthError({ code: 'auth/popup-closed-by-user' }),
      /cancelled before completion/i
    );
    assert.match(
      classifyFirebaseAuthError({ code: 'auth/invalid-credential' }),
      /Invalid credentials/i
    );
    assert.match(
      classifyFirebaseAuthError({ code: 'auth/too-many-requests' }),
      /Too many authentication attempts/i
    );
    assert.match(
      classifyFirebaseAuthError({ message: '10: DEVELOPER_ERROR' }),
      /com\.swasthyawallet\.app|SHA-1/i
    );
  });

  test('vaultIdentity isolates multi-user Firebase UID vaults and locks on logout', async () => {
    const uidA = 'fb-uid-isolation-A';
    const uidB = 'fb-uid-isolation-B';

    const mapA = resolveVaultIdForFirebaseUid({
      firebaseUid: uidA,
      authProvider: 'google',
      verifiedEmail: 'usera@example.com',
    });
    const mapB = resolveVaultIdForFirebaseUid({
      firebaseUid: uidB,
      authProvider: 'mobile',
      verifiedPhone: '9876543210',
    });

    assert.equal(mapA.vaultId, uidA);
    assert.equal(mapB.vaultId, uidB);
    assert.notEqual(mapA.vaultId, mapB.vaultId);

    const unverifiedLegacy = await linkVerifiedLegacyVaultToFirebaseUid({
      firebaseUid: 'fb-uid-legacy-test',
      legacyVaultId: 'supa-uuid-legacy-999',
      legacyVerifiedBy: 'verified_email',
      verifiedEmail: 'citizen@example.com',
      emailVerified: false,
    });
    assert.equal(unverifiedLegacy.success, false);
    assert.match(unverifiedLegacy.error || '', /not verified/i);

    const verifiedLegacy = await linkVerifiedLegacyVaultToFirebaseUid({
      firebaseUid: 'fb-uid-legacy-verified',
      legacyVaultId: 'supa-uuid-legacy-999',
      legacyVerifiedBy: 'verified_mobile_password',
      verifiedPhone: '9876543210',
    });
    assert.equal(verifiedLegacy.success, true);

    const stealAttempt = await linkVerifiedLegacyVaultToFirebaseUid({
      firebaseUid: 'fb-uid-other-attacker',
      legacyVaultId: 'supa-uuid-legacy-999',
      legacyVerifiedBy: 'verified_mobile_password',
    });
    assert.equal(stealAttempt.success, false);
    assert.match(stealAttempt.error || '', /already bound/i);

    lockActiveVaultForUid(uidA);
    const lockState = getActiveVaultLockState();
    assert.equal(lockState?.firebaseUid, uidA);
    assert.equal(lockState?.locked, true);
  });

  test('Mobile+Password and Email registration/login helpers enforce strict input validation without OTP', async () => {
    const badMobileReg = await registerCitizenWithBackendAndFirebase({
      fullName: 'Kavita Deshmukh',
      dob: '14/05/1991',
      mobileNumber: '1234567890',
      email: 'kavita@example.com',
      password: 'SwasthyaKey_2026!Kavita',
      confirmPassword: 'SwasthyaKey_2026!Kavita',
    });
    assert.equal(badMobileReg.success, false);
    assert.match(badMobileReg.error || '', /10-digit Indian mobile/i);

    const mismatchPassReg = await registerCitizenWithBackendAndFirebase({
      fullName: 'Kavita Deshmukh',
      mobileNumber: '9876543210',
      email: 'kavita@example.com',
      password: 'SwasthyaKey_2026!Kavita',
      confirmPassword: 'DifferentKey_2026!Kavita',
    });
    assert.equal(mismatchPassReg.success, false);
    assert.match(mismatchPassReg.error || '', /do not match/i);

    const badMobileLogin = await loginWithMobileAndPasswordFirebase('12345', 'SwasthyaKey_2026!Kavita');
    assert.equal(badMobileLogin.success, false);
    assert.match(badMobileLogin.error || '', /10-digit Indian mobile/i);

    const weakEmailPass = await registerWithFirebaseEmail({
      fullName: 'Rohan Mehta',
      email: 'rohan@example.com',
      password: 'weak',
      confirmPassword: 'weak',
    });
    assert.equal(weakEmailPass.success, false);
    assert.match(weakEmailPass.error || '', /criteria/i);
  });

  test('parseOAuthCallbackParams & Android scheme constants work cleanly', () => {
    assert.equal(ANDROID_APP_SCHEME, 'com.swasthyawallet.app');
    assert.equal(ANDROID_OAUTH_REDIRECT_URL, 'com.swasthyawallet.app://auth/callback');

    const denied = parseOAuthCallbackParams(
      '?error=access_denied&error_description=User+denied+access',
      ''
    );
    assert.equal(denied.error, 'access_denied');
    assert.equal(denied.errorDescription, 'User denied access');
  });

  test('WebAuthn / Passkeys biometric unlock fails explicitly without verified hardware credential', async () => {
    const bioResult = await authenticateWithBiometrics('aaravsharma');
    assert.equal(bioResult.success, false);
    assert.match(bioResult.error || '', /WebAuthn|hardware|biometric/i);
  });

  test('Password recovery generates single-use expiring token (non-OTP) and invalidates after completion', async () => {
    const req = requestPasswordReset('aaravsharma');
    assert.equal(req.success, true);
    assert.ok(req.token);

    const verifyValid = verifyResetToken('aaravsharma', req.token!);
    assert.equal(verifyValid.success, true);

    const verifyInvalid = verifyResetToken('aaravsharma', 'rst_wrong_token');
    assert.equal(verifyInvalid.success, false);

    const resetRes = await completePasswordReset('aaravsharma', req.token!, 'NewSwasthya_2025!Key');
    assert.equal(resetRes.success, true);
    assert.ok(resetRes.vaultRecoveryNote);

    const secondAttempt = verifyResetToken('aaravsharma', req.token!);
    assert.equal(secondAttempt.success, false);

    const newLogin = await authenticateUser('aaravsharma', 'NewSwasthya_2025!Key');
    assert.equal(newLogin.success, true);
  });

  test('Session management creates, retrieves, and destroys session', () => {
    createSession(DEFAULT_DEMO_USER, true);
    const current = getCurrentSessionUser();
    assert.ok(current);
    assert.equal(current?.id, DEFAULT_DEMO_USER.id);

    destroySession();
    const afterLogout = getCurrentSessionUser();
    assert.equal(afterLogout, null);
  });

  test('Indian E.164 formatting and masked phone display work accurately', () => {
    assert.equal(toIndianE164('9876543210'), '+919876543210');
    assert.equal(toIndianE164('+91 98765 43210'), '+919876543210');
    assert.equal(toIndianE164('09876543210'), '+919876543210');
    assert.equal(toIndianE164('1234567890'), null);
    assert.equal(toIndianE164('98765'), null);

    assert.equal(maskIndianMobile('9876543210'), '+91 ******3210');
    assert.equal(maskIndianMobile('+919876543210'), '+91 ******3210');
    assert.equal(maskIndianMobile('invalid'), '+91 **********');
  });
});
