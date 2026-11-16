/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { AuthHeader, AuthScreenType } from './AuthHeader.tsx';
import { AuthFooter } from './AuthFooter.tsx';
import {
  detectIdentifierType,
  getRateLimitState,
  normalizeMobile,
  UserAccount,
  authenticateWithBiometrics,
} from '../../utils/auth.ts';
import { getFirebaseConfigError, isFirebaseConfigured } from '../../utils/firebase.ts';
import {
  loginWithFirebaseEmail,
  loginWithMobileAndPasswordFirebase,
  signInWithGoogleFirebase,
} from '../../utils/firebaseAuth.ts';
import { linkGoogleSignInIdentity } from '../../utils/googleDrive.ts';
import { SupportedLanguage } from '../../utils/i18n.ts';

interface PatientLoginViewProps {
  onSuccessLogin: (targetUser?: string, userAccount?: UserAccount) => void;
  onNavigate: (screen: AuthScreenType) => void;
  onReturnToPortal: () => void;
  initialAuthError?: string | null;
  currentLang?: SupportedLanguage;
  onSelectLang?: (lang: SupportedLanguage) => void;
}

export const PatientLoginView: React.FC<PatientLoginViewProps> = ({
  onSuccessLogin,
  onNavigate,
  onReturnToPortal,
  initialAuthError = null,
  currentLang = 'en',
  onSelectLang,
}) => {
  const [loginMethod, setLoginMethod] = useState<'mobile' | 'email'>('mobile');

  // Credentials
  const [mobileInput, setMobileInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Status & Feedback state
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isBiometricLoading, setIsBiometricLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialAuthError);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);

  const detectedType = detectIdentifierType(emailInput);

  // Check client rate-limit lockout on identifier change
  useEffect(() => {
    const activeId = loginMethod === 'mobile' ? mobileInput.trim() : emailInput.trim().toLowerCase();
    if (activeId) {
      const state = getRateLimitState(activeId);
      if (state.isLocked) {
        setLockoutSeconds(state.secondsRemaining);
      } else if (lockoutSeconds > 0 && state.secondsRemaining === 0) {
        // Keep backend lockout countdown intact if server triggered it
      }
    }
  }, [loginMethod, mobileInput, emailInput, lockoutSeconds]);

  // Countdown timer for lockout
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setErrorMessage(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const handleMobileLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessInfo(null);

    if (lockoutSeconds > 0) {
      setErrorMessage(
        `Too many failed login attempts. Please wait ${lockoutSeconds} seconds before retrying.`
      );
      return;
    }

    const normMob = normalizeMobile(mobileInput);
    if (!normMob) {
      setErrorMessage('Please enter a valid 10-digit Indian mobile number (+91).');
      return;
    }

    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setIsLoading(true);
    try {
      const result = await loginWithMobileAndPasswordFirebase(normMob, password);

      if (!result.success || !result.user) {
        setIsLoading(false);
        if (result.lockedSeconds && result.lockedSeconds > 0) {
          setLockoutSeconds(result.lockedSeconds);
        }
        setErrorMessage(result.error || 'Invalid mobile number or password.');
        return;
      }

      linkGoogleSignInIdentity(null);
      setSuccessInfo(`Signed in with +91 ${normMob}! Unlocking locker...`);

      setTimeout(() => {
        setIsLoading(false);
        onSuccessLogin(result.user?.fullName, result.user);
      }, 300);
    } catch {
      setIsLoading(false);
      setErrorMessage('Authentication service could not be reached. Please try again.');
    }
  };

  const handleEmailLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessInfo(null);

    if (lockoutSeconds > 0) {
      setErrorMessage(
        `Account temporarily locked due to too many failed attempts. Please wait ${lockoutSeconds} seconds.`
      );
      return;
    }

    const trimmed = emailInput.trim();
    if (!trimmed) {
      setErrorMessage('Please enter your registered email address.');
      return;
    }

    if (detectedType === 'mobile') {
      const mob = normalizeMobile(trimmed);
      if (mob) {
        setLoginMethod('mobile');
        setMobileInput(mob);
        setErrorMessage('Detected Indian mobile number — switched to Mobile + Password login.');
        return;
      }
    }

    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setIsLoading(true);

    try {
      const result = await loginWithFirebaseEmail(trimmed, password);

      if (!result.success || !result.user) {
        setIsLoading(false);
        setErrorMessage(result.error || 'Authentication failed. Please verify your email and password.');
        return;
      }

      linkGoogleSignInIdentity(null);
      setSuccessInfo(`Authenticated via Firebase Email! Welcome, ${result.user.fullName}.`);

      setTimeout(() => {
        setIsLoading(false);
        onSuccessLogin(result.user?.fullName, result.user);
      }, 300);
    } catch {
      setIsLoading(false);
      setErrorMessage('A secure Firebase authentication error occurred. Please try again.');
    }
  };

  // Direct Google Sign-In via Firebase
  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setSuccessInfo(null);
    setIsGoogleLoading(true);

    try {
      const result = await signInWithGoogleFirebase();
      if (!result.success) {
        setIsGoogleLoading(false);
        setErrorMessage(result.error || 'Google Sign-In failed. Please try again.');
        return;
      }

      if (result.redirectPending) {
        setSuccessInfo('Redirecting to Google Account verification...');
        return;
      }

      if (result.account) {
        if (result.account.email) {
          linkGoogleSignInIdentity(result.account.email, result.account.fullName);
        }
        setIsGoogleLoading(false);
        onSuccessLogin(result.account.fullName, result.account);
        return;
      }

      setIsGoogleLoading(false);
      setErrorMessage('Google authentication completed without a citizen profile.');
    } catch {
      setIsGoogleLoading(false);
      setErrorMessage('Google authentication service encountered an error.');
    }
  };

  // Biometric / Fingerprint Unlock (WebAuthn / Passkeys)
  const handleBiometricUnlock = async () => {
    setErrorMessage(null);
    setSuccessInfo(null);
    setIsBiometricLoading(true);

    try {
      const activeIdentifier =
        (loginMethod === 'mobile' ? mobileInput.trim() : emailInput.trim()) || undefined;
      const result = await authenticateWithBiometrics(activeIdentifier);

      if (!result.success || !result.user) {
        setIsBiometricLoading(false);
        setErrorMessage(
          result.error ||
            'Fingerprint / Biometric authentication not available on this device. Please sign in with your password or Google.'
        );
        return;
      }

      setSuccessInfo(`Biometric Passkey Verified! Welcome, ${result.user.fullName}.`);

      setTimeout(() => {
        setIsBiometricLoading(false);
        onSuccessLogin(result.user?.fullName, result.user);
      }, 450);
    } catch {
      setIsBiometricLoading(false);
      setErrorMessage('Biometric sensor timed out or was cancelled. Please try password or Google.');
    }
  };

  const firebaseReady = isFirebaseConfigured();

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 flex flex-col justify-between selection:bg-blue-100">
      {/* Top Header */}
      <AuthHeader
        currentScreen="login"
        onNavigate={onNavigate}
        onReturnToPortal={onReturnToPortal}
        currentLang={currentLang}
        onSelectLang={onSelectLang}
      />

      {/* Main Container */}
      <main className="w-full py-6 sm:py-10 flex-1 flex flex-col justify-center items-center px-4 sm:px-6">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Header Banner */}
          <div className="bg-blue-600 px-6 py-6 text-white text-center">
            <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center mx-auto mb-3 shadow-2xs">
              <span className="material-symbols-outlined text-[28px]">health_and_safety</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Welcome Back</h1>
            <p className="text-blue-100 text-xs sm:text-sm mt-1">
              Swasthya Wallet — Digital Health Locker for Citizens
            </p>
          </div>

          {!firebaseReady && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
              <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">warning</span>
              <span>{getFirebaseConfigError()}</span>
            </div>
          )}

          <div className="p-6 sm:p-7 space-y-4">
            {/* Login Method Tabs: Mobile + Password vs Email + Password (Zero OTP) */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('mobile');
                  setErrorMessage(null);
                  setSuccessInfo(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  loginMethod === 'mobile'
                    ? 'bg-white text-blue-700 shadow-xs border border-blue-100'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">smartphone</span>
                <span>Mobile + Password</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMethod('email');
                  setErrorMessage(null);
                  setSuccessInfo(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  loginMethod === 'email'
                    ? 'bg-white text-blue-700 shadow-xs border border-blue-100'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="material-symbols-outlined text-[16px]">mail</span>
                <span>Email + Password</span>
              </button>
            </div>

            {/* Error Message */}
            {errorMessage && (
              <div
                role="alert"
                className="bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm rounded-xl p-3 flex items-start gap-2 animate-fadeIn"
              >
                <span className="material-symbols-outlined text-[18px] text-red-500 shrink-0">error</span>
                <span className="font-medium">{errorMessage}</span>
              </div>
            )}

            {/* Lockout Warning */}
            {lockoutSeconds > 0 && (
              <div className="bg-amber-50 border border-amber-300 text-amber-900 text-xs rounded-xl p-3 flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-amber-600">timer</span>
                <span>
                  Too many failed attempts. Try again in <strong>{lockoutSeconds} seconds</strong>.
                </span>
              </div>
            )}

            {/* Success Feedback */}
            {successInfo && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm rounded-xl p-3 flex items-center gap-2 animate-fadeIn">
                <span className="material-symbols-outlined text-[18px] text-emerald-600 shrink-0">check_circle</span>
                <span className="font-medium">{successInfo}</span>
              </div>
            )}

            {loginMethod === 'mobile' ? (
              <form onSubmit={handleMobileLoginSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="login-mobile" className="block text-xs font-semibold text-slate-700">
                    Registered Mobile Number (+91) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 text-xs font-semibold text-slate-600 bg-slate-100 border border-r-0 border-slate-300 rounded-l-xl">
                      +91
                    </span>
                    <input
                      id="login-mobile"
                      type="tel"
                      required
                      maxLength={14}
                      value={mobileInput}
                      onChange={(e) => {
                        setMobileInput(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="10-digit registered mobile"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-r-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="login-password-mobile" className="block text-xs font-semibold text-slate-700">
                    Password <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="login-password-mobile"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[11px] text-slate-500">Password-authenticated citizen access</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('recovery')}
                    className="text-xs text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline underline-offset-2"
                  >
                    Forgot Password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={isLoading || lockoutSeconds > 0}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-3 px-4 rounded-xl text-sm transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                      <span>Verifying Credentials...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[18px]">login</span>
                      <span>Login with Mobile &amp; Password</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleEmailLoginSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700">
                      Registered Email Address <span className="text-red-500">*</span>
                    </label>
                    {emailInput.trim().length > 0 && detectedType === 'email' && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full font-medium inline-flex items-center gap-1 bg-blue-100 text-blue-800 border border-blue-200">
                        <span className="material-symbols-outlined text-[12px]">mail</span>
                        <span>Firebase Email</span>
                      </span>
                    )}
                  </div>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                    Password <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[11px] text-slate-500">Persistent encrypted device session</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('recovery')}
                    className="text-xs text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline underline-offset-2"
                  >
                    Forgot Password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={isLoading || lockoutSeconds > 0}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-3 px-4 rounded-xl text-sm transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isLoading ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[18px]">login</span>
                      <span>Login with Email &amp; Password</span>
                    </>
                  )}
                </button>
              </form>
            )}

            {/* Divider: OR CONTINUE WITH */}
            <div className="relative my-2">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200"></div>
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-white px-2.5 text-slate-400 font-bold">OR CONTINUE WITH</span>
              </div>
            </div>

            {/* Secondary Authentication Options */}
            <div className="space-y-2.5">
              {/* Continue with Google */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isGoogleLoading}
                className="w-full bg-white hover:bg-slate-50 text-slate-700 font-semibold py-2.5 px-4 rounded-xl text-xs sm:text-sm border border-slate-300 transition-colors shadow-2xs flex items-center justify-center gap-2.5 cursor-pointer"
                title="Sign in with your verified Google Account via Firebase"
              >
                {isGoogleLoading ? (
                  <span className="w-4 h-4 border-2 border-slate-400 border-t-blue-600 rounded-full animate-spin"></span>
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                    />
                  </svg>
                )}
                <span>{isGoogleLoading ? 'Connecting with Google...' : 'Continue with Google'}</span>
              </button>

              {/* Unlock with Fingerprint */}
              <button
                type="button"
                onClick={handleBiometricUnlock}
                disabled={isBiometricLoading}
                className="w-full bg-blue-50/80 hover:bg-blue-100/80 text-blue-800 font-semibold py-2.5 px-4 rounded-xl text-xs sm:text-sm border border-blue-200 transition-colors shadow-2xs flex items-center justify-center gap-2 cursor-pointer"
                title="Authenticate with enrolled device passkey (WebAuthn)"
              >
                {isBiometricLoading ? (
                  <span className="w-4 h-4 border-2 border-blue-400 border-t-blue-800 rounded-full animate-spin"></span>
                ) : (
                  <span className="material-symbols-outlined text-[20px] text-blue-700">fingerprint</span>
                )}
                <span>Unlock with Fingerprint</span>
              </button>
            </div>

            {/* Bottom Link: Create Swasthya Wallet */}
            <div className="text-center text-xs text-slate-600 pt-2 border-t border-slate-100">
              Don't have an account?{' '}
              <button
                type="button"
                onClick={() => onNavigate('register')}
                className="text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline underline-offset-2"
              >
                Create Swasthya Wallet
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <AuthFooter />
    </div>
  );
};
