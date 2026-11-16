/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AuthHeader, AuthScreenType } from './AuthHeader.tsx';
import { AuthFooter } from './AuthFooter.tsx';
import { validateEmail } from '../../utils/auth.ts';
import { getFirebaseConfigError, isFirebaseConfigured } from '../../utils/firebase.ts';
import { sendFirebasePasswordResetEmail } from '../../utils/firebaseAuth.ts';
import { SupportedLanguage } from '../../utils/i18n.ts';

interface PasswordRecoveryViewProps {
  onNavigate: (screen: AuthScreenType) => void;
  onReturnToPortal: () => void;
  currentLang?: SupportedLanguage;
  onSelectLang?: (lang: SupportedLanguage) => void;
  initialResetStep?: boolean;
}

export const PasswordRecoveryView: React.FC<PasswordRecoveryViewProps> = ({
  onNavigate,
  onReturnToPortal,
  currentLang = 'en',
  onSelectLang,
}) => {
  const [emailInput, setEmailInput] = useState('');
  const [step, setStep] = useState<'input_email' | 'success'>('input_email');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [vaultNote, setVaultNote] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedEmail = emailInput.trim().toLowerCase();
    if (!validateEmail(trimmedEmail)) {
      setErrorMessage(
        'Please enter your registered email address to receive a Firebase password reset link.'
      );
      return;
    }

    if (!isFirebaseConfigured()) {
      setErrorMessage(getFirebaseConfigError() || 'Firebase Authentication is not configured.');
      return;
    }

    setIsLoading(true);
    const fbRes = await sendFirebasePasswordResetEmail(trimmedEmail);
    setIsLoading(false);

    if (!fbRes.success) {
      setErrorMessage(fbRes.error || 'Could not send Firebase password reset email.');
      return;
    }

    setVaultNote(
      `A Firebase password reset link has been sent to ${trimmedEmail}. Complete the reset in your inbox and sign back in using Mobile + Password or Email + Password. Your local encrypted health vault remains preserved.`
    );
    setStep('success');
  };

  const firebaseReady = isFirebaseConfigured();

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 flex flex-col justify-between selection:bg-blue-100">
      {/* Top Header */}
      <AuthHeader
        currentScreen="recovery"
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
              <span className="material-symbols-outlined text-[28px]">lock_reset</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Account Recovery</h1>
            <p className="text-blue-100 text-xs sm:text-sm mt-1">
              Reset your Swasthya Wallet password securely
            </p>
          </div>

          {!firebaseReady && (
            <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-[11px] text-amber-900 flex items-start gap-2">
              <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">warning</span>
              <span>{getFirebaseConfigError()}</span>
            </div>
          )}

          <div className="p-6 sm:p-7 space-y-4">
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

            {/* Zero-Knowledge Vault Notice */}
            <div className="bg-blue-50/70 border border-blue-200/70 rounded-xl p-3 flex items-start gap-2 text-xs text-slate-600">
              <span className="material-symbols-outlined text-[18px] text-blue-600 shrink-0 mt-0.5">shield</span>
              <div>
                <strong>Local Vault Preservation:</strong> Resetting your password via Firebase Email preserves all locally stored health records and encrypted Google Drive backup archives.
              </div>
            </div>

            {step === 'input_email' ? (
              <form onSubmit={handleResetSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="recovery-email" className="block text-xs font-semibold text-slate-700">
                    Registered Email Address <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="recovery-email"
                    type="email"
                    required
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                  <p className="text-[11px] text-slate-500">
                    Enter the email address registered on your Swasthya Wallet (including accounts signed up with Mobile Number + Email) to receive a Firebase reset link.
                  </p>
                </div>

                <div className="pt-2 space-y-3">
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-2.5 px-4 rounded-xl text-sm transition-colors shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isLoading ? 'Sending Reset Email...' : 'Send Password Reset Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('login')}
                    className="w-full text-center text-xs text-slate-600 hover:text-slate-900 font-semibold py-1 cursor-pointer"
                  >
                    Back to Login
                  </button>
                </div>
              </form>
            ) : (
              <div className="text-center space-y-4 animate-fadeIn">
                <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
                  <span className="material-symbols-outlined text-[28px]">check_circle</span>
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Password Reset Link Sent</h3>
                  <p className="text-xs text-slate-600 mt-1">
                    {vaultNote}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 px-4 rounded-xl text-sm transition-colors shadow-xs cursor-pointer"
                >
                  Proceed to Login
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Footer */}
      <AuthFooter />
    </div>
  );
};
