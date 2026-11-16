/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AuthHeader, AuthScreenType } from './AuthHeader.tsx';
import { AuthFooter } from './AuthFooter.tsx';
import {
  validateDob,
  normalizeMobile,
  validateEmail,
  validatePasswordStrength,
  generateSuggestedUsername,
  UserAccount,
} from '../../utils/auth.ts';
import { getFirebaseConfigError, isFirebaseConfigured } from '../../utils/firebase.ts';
import {
  registerCitizenWithBackendAndFirebase,
  signInWithGoogleFirebase,
} from '../../utils/firebaseAuth.ts';
import { linkGoogleSignInIdentity } from '../../utils/googleDrive.ts';
import { SupportedLanguage } from '../../utils/i18n.ts';

interface PatientRegistrationViewProps {
  onSuccessRegister: (userData: UserAccount) => void;
  onNavigate: (screen: AuthScreenType) => void;
  onReturnToPortal: () => void;
  initialAuthError?: string | null;
  currentLang?: SupportedLanguage;
  onSelectLang?: (lang: SupportedLanguage) => void;
}

export const PatientRegistrationView: React.FC<PatientRegistrationViewProps> = ({
  onSuccessRegister,
  onNavigate,
  onReturnToPortal,
  initialAuthError = null,
  currentLang = 'en',
  onSelectLang,
}) => {
  // 1. Full Legal Name
  const [fullName, setFullName] = useState('');
  // 2. Date of Birth (DD/MM/YYYY) - optional for medical indexing
  const [dob, setDob] = useState('');
  // 3. Mobile Number (+91 default, 10 digits)
  const [mobileNumber, setMobileNumber] = useState('');
  // 4. Email Address
  const [email, setEmail] = useState('');
  // 5. Password
  const [password, setPassword] = useState('');
  // 6. Confirm Password
  const [confirmPassword, setConfirmPassword] = useState('');

  // Optional Biometric Passkey enrollment preference
  const [enrollBiometrics, setEnrollBiometrics] = useState(false);
  // Required Terms & Privacy Consent
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  // UI state
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialAuthError);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [successAccount, setSuccessAccount] = useState<UserAccount | null>(null);
  const [emailLinkNotice, setEmailLinkNotice] = useState<string | null>(null);

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const markTouched = (field: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  };

  // Live password validation
  const passStrength = validatePasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  // Real-time suggested username preview
  const liveNormalizedMob = normalizeMobile(mobileNumber);
  const suggestedUsername =
    fullName.trim().length >= 2
      ? generateSuggestedUsername(fullName, liveNormalizedMob || undefined)
      : '';

  // Auto slash helper for DD/MM/YYYY
  const handleDobChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let val = e.target.value.replace(/[^\d/]/g, '');
    if (val.length === 2 && !val.includes('/') && e.target.value.length > dob.length) {
      val = val + '/';
    } else if (val.length === 5 && val.split('/').length === 2 && e.target.value.length > dob.length) {
      val = val + '/';
    }
    if (val.length <= 10) {
      setDob(val);
      if (errorMessage) setErrorMessage(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusNotice(null);

    if (!fullName.trim() || fullName.trim().length < 2) {
      setErrorMessage('Please enter your Full Legal Name (at least 2 characters).');
      return;
    }

    if (dob.trim().length > 0) {
      const dobCheck = validateDob(dob);
      if (!dobCheck.valid) {
        setErrorMessage(dobCheck.error || 'Please enter a valid Date of Birth in DD/MM/YYYY format.');
        return;
      }
    }

    const normMob = normalizeMobile(mobileNumber);
    if (!normMob) {
      setErrorMessage('Please enter a valid Indian 10-digit mobile number (+91, starting with 6, 7, 8, or 9).');
      return;
    }

    if (!validateEmail(email)) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    if (!passStrength.valid) {
      setErrorMessage(`Please satisfy all password security criteria: ${passStrength.errors.join('; ')}`);
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match. Please ensure both passwords match.');
      return;
    }

    if (!acceptedTerms) {
      setErrorMessage('Please accept the Terms of Service & Privacy Policy to create your Swasthya Wallet.');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await registerCitizenWithBackendAndFirebase({
        fullName,
        dob,
        mobileNumber: normMob,
        email,
        password,
        confirmPassword,
      });

      setIsSubmitting(false);

      if (!res.success || !res.user) {
        setErrorMessage(
          res.error || 'Could not create your Swasthya Wallet account. Please review your details and try again.'
        );
        return;
      }

      setEmailLinkNotice(
        res.verificationEmailSent
          ? `A Firebase email verification link has been sent to ${res.user.email}.`
          : null
      );
      setSuccessAccount(res.user);
    } catch {
      setIsSubmitting(false);
      setErrorMessage('An unexpected error occurred while creating your account. Please try again.');
    }
  };

  const handleGoogleSignUp = async () => {
    setErrorMessage(null);
    setStatusNotice(null);
    setIsGoogleLoading(true);

    try {
      const result = await signInWithGoogleFirebase();
      if (!result.success) {
        setIsGoogleLoading(false);
        setErrorMessage(
          result.error || 'Google authentication failed. Account and local vault were not created.'
        );
        return;
      }

      if (result.redirectPending) {
        setStatusNotice('Redirecting to Google account selection...');
        return;
      }

      if (result.account) {
        if (result.account.email) {
          linkGoogleSignInIdentity(result.account.email, result.account.fullName);
        }
        setIsGoogleLoading(false);
        onSuccessRegister(result.account);
        return;
      }

      setIsGoogleLoading(false);
      setErrorMessage('Google sign-up did not return an authenticated citizen profile.');
    } catch {
      setIsGoogleLoading(false);
      setErrorMessage('Google authentication failed. Please try again.');
    }
  };

  const firebaseReady = isFirebaseConfigured();

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 flex flex-col justify-between selection:bg-blue-100">
      {/* Top Header */}
      <AuthHeader
        currentScreen="register"
        onNavigate={onNavigate}
        onReturnToPortal={onReturnToPortal}
        currentLang={currentLang}
        onSelectLang={onSelectLang}
      />

      {/* Main Container */}
      <main className="w-full py-6 sm:py-10 flex-1 flex flex-col justify-center items-center px-4 sm:px-6">
        <div className="w-full max-w-2xl bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Header Banner */}
          <div className="bg-blue-600 px-6 py-6 sm:px-8 text-white">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Create Swasthya Wallet</h1>
              <p className="text-blue-100 text-xs sm:text-sm mt-1">
                Digital Health Locker for Citizens
              </p>
            </div>
          </div>

          {!firebaseReady && (
            <div className="bg-amber-50 border-b border-amber-200 px-5 py-3 text-xs text-amber-900 flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px] text-amber-700 shrink-0 mt-0.5">warning</span>
              <span>{getFirebaseConfigError()}</span>
            </div>
          )}

          {successAccount ? (
            <div className="p-6 sm:p-8 space-y-6 animate-fadeIn">
              <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                <span className="material-symbols-outlined text-[32px]">check_circle</span>
              </div>

              <div className="text-center space-y-2">
                <h2 className="text-xl font-bold text-slate-900">Swasthya Wallet Created Successfully!</h2>
                <p className="text-slate-600 text-sm max-w-md mx-auto">
                  {successAccount.mobileNumber
                    ? `Registered +91 ${successAccount.mobileNumber} and ${successAccount.email}. Your encrypted local health locker is ready.`
                    : `Your Firebase citizen account (${successAccount.email}) and encrypted local health locker are ready.`}
                </p>
              </div>

              {/* Account Credentials Summary Card */}
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 space-y-3">
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-800">
                  Your Citizen Health Locker Account
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div>
                    <span className="text-xs text-slate-500 block">Full Legal Name:</span>
                    <span className="font-semibold text-slate-800">{successAccount.fullName}</span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">Assigned Username:</span>
                    <span className="font-mono font-bold text-blue-700 bg-white px-2 py-0.5 rounded border border-blue-200 inline-block">
                      {successAccount.username}
                    </span>
                  </div>
                  {successAccount.mobileNumber && (
                    <div>
                      <span className="text-xs text-slate-500 block">Registered Mobile:</span>
                      <span className="font-semibold text-emerald-700 flex items-center gap-1">
                        <span>+91 {successAccount.mobileNumber}</span>
                        <span className="material-symbols-outlined text-[14px]">check_circle</span>
                      </span>
                    </div>
                  )}
                  <div>
                    <span className="text-xs text-slate-500 block">Email Address:</span>
                    <span className="font-semibold text-slate-800 break-all">{successAccount.email}</span>
                  </div>
                  <div className="sm:col-span-2 pt-2 border-t border-blue-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs text-slate-500 block">Local Vault Identity:</span>
                      <span className="font-mono text-xs font-semibold text-emerald-700">
                        UID {successAccount.firebaseUid?.slice(0, 12) || successAccount.id.slice(0, 12)}...
                      </span>
                    </div>
                    <span className="text-xs bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full font-medium">
                      Local-First Enclave
                    </span>
                  </div>
                </div>
              </div>

              {emailLinkNotice && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                  {emailLinkNotice}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onSuccessRegister(successAccount)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-4 rounded-xl text-sm transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Open Swasthya Wallet</span>
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 px-4 rounded-xl text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Go to Login</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5">
              {/* Error Alert */}
              {errorMessage && (
                <div
                  role="alert"
                  className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl p-3.5 flex items-start gap-2.5 animate-fadeIn"
                >
                  <span className="material-symbols-outlined text-[20px] text-red-500 shrink-0">error</span>
                  <div className="text-xs sm:text-sm font-medium">{errorMessage}</div>
                </div>
              )}

              {statusNotice && !errorMessage && (
                <div className="bg-blue-50 border border-blue-200 text-blue-900 text-xs rounded-xl p-3 flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-blue-600 shrink-0">sync</span>
                  <span>{statusNotice}</span>
                </div>
              )}

              {/* Option 1: Direct Google Sign-Up */}
              <section
                aria-label="Continue with Google Registration"
                className="p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold uppercase tracking-wider text-blue-800">
                    Option 1 • Instant Account Setup
                  </span>
                  <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    Firebase Google Auth
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleGoogleSignUp}
                  disabled={isGoogleLoading}
                  className="w-full bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-800 font-semibold py-3 px-4 rounded-xl text-sm border border-slate-300 transition-colors shadow-xs flex items-center justify-center gap-3 cursor-pointer"
                >
                  {isGoogleLoading ? (
                    <span className="w-4 h-4 border-2 border-slate-400 border-t-blue-600 rounded-full animate-spin"></span>
                  ) : (
                    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                  <span>{isGoogleLoading ? 'Opening Google Account Selection...' : 'Continue with Google'}</span>
                </button>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Automatically creates your Swasthya Wallet account and UID-isolated local health locker using your verified Google profile.
                </p>
              </section>

              {/* Divider */}
              <div className="relative my-2">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200"></div>
                </div>
                <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                  <span className="bg-white px-3 text-slate-500 font-bold text-center">
                    OR REGISTER WITH MOBILE &amp; EMAIL
                  </span>
                </div>
              </div>

              {/* Citizen Security Note */}
              <div className="bg-blue-50/60 border border-blue-200/80 rounded-xl p-3 flex items-start gap-2.5 text-xs text-slate-600">
                <span className="material-symbols-outlined text-[18px] text-blue-600 shrink-0 mt-0.5">shield_lock</span>
                <div>
                  Register once with your <strong>Mobile Number (+91)</strong>, <strong>Email Address</strong>, and strong password. Sign in directly using either your Mobile + Password or Email + Password.
                </div>
              </div>

              {/* Registration Fields */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Full Legal Name */}
                <div className="space-y-1.5">
                  <label htmlFor="reg-name" className="block text-xs font-semibold text-slate-700">
                    1. Full Legal Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    onBlur={() => markTouched('fullName')}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                  />
                  <p className="text-[11px] text-slate-500">
                    Used on your health locker profile card
                  </p>
                </div>

                {/* 2. Date of Birth (Optional) */}
                <div className="space-y-1.5">
                  <label htmlFor="reg-dob" className="block text-xs font-semibold text-slate-700">
                    2. Date of Birth (DD/MM/YYYY) <span className="text-slate-400">(Optional)</span>
                  </label>
                  <div className="relative">
                    <input
                      id="reg-dob"
                      type="text"
                      value={dob}
                      onChange={handleDobChange}
                      onBlur={() => markTouched('dob')}
                      placeholder="DD/MM/YYYY (e.g. 15/08/1992)"
                      maxLength={10}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                    <span className="absolute right-3 top-2.5 text-slate-400 material-symbols-outlined text-[18px]">
                      calendar_month
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">Optional • Format: DD/MM/YYYY</p>
                </div>

                {/* 3. Mobile Number */}
                <div className="space-y-1.5">
                  <label htmlFor="reg-mobile" className="block text-xs font-semibold text-slate-700">
                    3. Mobile Number (+91) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex">
                    <span className="inline-flex items-center px-3 text-xs font-semibold text-slate-600 bg-slate-100 border border-r-0 border-slate-300 rounded-l-xl">
                      +91
                    </span>
                    <input
                      id="reg-mobile"
                      type="tel"
                      required
                      value={mobileNumber}
                      onChange={(e) => {
                        setMobileNumber(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      onBlur={() => markTouched('mobileNumber')}
                      placeholder="10-digit mobile number"
                      maxLength={14}
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-r-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Valid 10-digit Indian mobile (starts with 6-9)
                    {touched.mobileNumber && mobileNumber.trim() && !liveNormalizedMob ? ' • Check format' : ''}
                  </p>
                </div>

                {/* 4. Email Address */}
                <div className="space-y-1.5">
                  <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                    4. Email Address <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    onBlur={() => markTouched('email')}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                  />
                  <p className="text-[11px] text-slate-500">For verification link, sign-in, and password reset</p>
                </div>

                {/* 5. Password */}
                <div className="space-y-1.5 md:col-span-1">
                  <div className="flex justify-between items-center">
                    <label htmlFor="reg-password" className="block text-xs font-semibold text-slate-700">
                      5. Password <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-medium cursor-pointer"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="reg-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      onBlur={() => markTouched('password')}
                      placeholder="Minimum 12 characters"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>

                  {/* Password Strength Indicator */}
                  {password.length > 0 && (
                    <div className="pt-1.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-500">Strength:</span>
                        <span className={`font-semibold ${passStrength.color}`}>
                          {passStrength.label} ({passStrength.score}/4)
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            passStrength.score >= 1 ? 'bg-orange-500' : 'bg-transparent'
                          }`}
                        ></div>
                        <div
                          className={`h-full rounded-full transition-all ${
                            passStrength.score >= 2 ? 'bg-amber-500' : 'bg-transparent'
                          }`}
                        ></div>
                        <div
                          className={`h-full rounded-full transition-all ${
                            passStrength.score >= 3 ? 'bg-blue-600' : 'bg-transparent'
                          }`}
                        ></div>
                        <div
                          className={`h-full rounded-full transition-all ${
                            passStrength.score >= 4 ? 'bg-emerald-600' : 'bg-transparent'
                          }`}
                        ></div>
                      </div>
                      <div className="text-[10px] text-slate-500 space-y-0.5">
                        <div className={passStrength.checks.minLength ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                          ✓ Minimum 12 characters
                        </div>
                        <div
                          className={
                            passStrength.checks.hasUpper && passStrength.checks.hasLower
                              ? 'text-emerald-600 font-medium'
                              : 'text-slate-400'
                          }
                        >
                          ✓ Upper &amp; lowercase letters
                        </div>
                        <div className={passStrength.checks.hasNumber ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                          ✓ At least 1 number (0-9)
                        </div>
                        <div className={passStrength.checks.hasSpecial ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                          ✓ At least 1 special character (!@#$%^&*)
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 6. Confirm Password */}
                <div className="space-y-1.5 md:col-span-1">
                  <div className="flex justify-between items-center">
                    <label htmlFor="reg-confirm-password" className="block text-xs font-semibold text-slate-700">
                      6. Confirm Password <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="text-[11px] text-blue-600 hover:text-blue-800 font-medium cursor-pointer"
                    >
                      {showConfirmPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="reg-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      onBlur={() => markTouched('confirmPassword')}
                      placeholder="Re-enter password"
                      className={`w-full px-3.5 py-2.5 pr-10 text-sm bg-white border rounded-xl focus:outline-none focus:ring-2 transition-colors ${
                        passwordsMismatch
                          ? 'border-red-400 focus:ring-red-400'
                          : passwordsMatch
                          ? 'border-emerald-400 focus:ring-emerald-400'
                          : 'border-slate-300 focus:ring-blue-500'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showConfirmPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>

                  {/* Password Match Status */}
                  {confirmPassword.length > 0 && (
                    <div className="text-[11px] pt-1">
                      {passwordsMatch ? (
                        <span className="text-emerald-600 font-medium flex items-center gap-1">
                          <span className="material-symbols-outlined text-[14px]">check</span>
                          Passwords match perfectly
                        </span>
                      ) : (
                        <span className="text-red-500 font-medium flex items-center gap-1">
                          <span className="material-symbols-outlined text-[14px]">close</span>
                          Passwords do not match
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Automatic Username Preview notice */}
              {suggestedUsername && (
                <div className="bg-blue-50/70 border border-blue-200/60 rounded-xl p-3 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-slate-600">
                    <span className="material-symbols-outlined text-[16px] text-blue-600">badge</span>
                    <span>Your Swasthya Wallet Username will be:</span>
                  </div>
                  <span className="font-mono font-bold text-blue-800 bg-white px-2 py-0.5 rounded border border-blue-200">
                    {suggestedUsername}
                  </span>
                </div>
              )}

              {/* Terms & Privacy Consent Checkbox (Required) + Optional Biometric Prompt */}
              <div className="pt-1 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700 bg-blue-50/50 p-3 rounded-xl border border-blue-200/80">
                  <input
                    id="reg-consent"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(e) => {
                      setAcceptedTerms(e.target.checked);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    className="w-4 h-4 mt-0.5 text-blue-600 rounded border-slate-300 focus:ring-blue-500 shrink-0"
                  />
                  <span className="leading-relaxed">
                    I agree to the <span className="font-semibold text-blue-900">Swasthya Wallet Terms of Service &amp; Privacy Notice</span> and consent to storing my personal health records locally on my device with optional encrypted cloud backup. <span className="text-red-500">*</span>
                  </span>
                </label>

                <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                  <input
                    type="checkbox"
                    checked={enrollBiometrics}
                    onChange={(e) => setEnrollBiometrics(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
                  />
                  <div className="flex items-center gap-1.5">
                    <span className="material-symbols-outlined text-[18px] text-blue-600">fingerprint</span>
                    <span className="font-medium">Prompt to enroll hardware Biometric / Passkey after registration</span>
                  </div>
                </label>
              </div>

              {/* Registration Button: Create Swasthya Wallet */}
              <div className="pt-2 space-y-3">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-3 px-4 rounded-xl text-sm transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
                      <span>Creating Swasthya Wallet...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[18px]">lock</span>
                      <span>Create Swasthya Wallet</span>
                    </>
                  )}
                </button>

                {/* Below the Form: Already have an account? Login */}
                <div className="text-center text-xs text-slate-600 pt-1">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => onNavigate('login')}
                    className="text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline underline-offset-2"
                  >
                    Login
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </main>

      {/* Footer */}
      <AuthFooter />
    </div>
  );
};
