# Swasthya Wallet — Digital Health Locker for Citizens

**Swasthya Wallet** is a local-first digital health locker web and Capacitor Android application (`com.swasthyawallet.app`) enabling citizens to securely store, verify, organize, and selectively share prescriptions, lab reports, radiology scans, immunizations, and medicine schedules.

---

## Architecture Highlights

- **Authentication (Firebase Authentication + Secure Backend Mobile Auth, Zero OTP)**:
  - **Continue with Google** sign-up & sign-in via Firebase Authentication (`signInWithPopup` + redirect fallback on Web; native Google Credential Manager via `@capgo/capacitor-social-login` on Android). First-time Google users get an automatic UID-isolated account & locker.
  - **Mobile Number (`+91`) + Password** registration and login without OTP, validated on the Express backend (`server.ts`) with per-user salted `crypto.scrypt` hashing (`N=16384, r=8, p=1`), SQLite storage (`data/swasthya-auth.sqlite`), and sliding-window + failed-attempt rate limiting (`server/rateLimiter.ts`), bridged to Firebase Auth sessions without exposing Firebase Admin credentials to the frontend.
  - **Email & Password** registration (with email verification link), sign-in, and password reset emails (`sendPasswordResetEmail`).
- **Storage (Local-First Architecture)**:
  - **Android**: Native encrypted SQLite (`EncryptedVaultSqlitePlugin.java`) using **AndroidKeyStore AES-256-GCM** encryption.
  - **Web**: **IndexedDB** (`src/utils/indexedDb.ts`) partitioned strictly per authenticated `firebaseUid` (`src/utils/vaultIdentity.ts`).
  - Optional encrypted **Google Drive backup & restore** using **PBKDF2 (100,000 iterations) + AES-256-GCM** client-side zero-knowledge encryption (`src/utils/googleDrive.ts`).
  - Existing Supabase medical data is never deleted and legacy read-only migration stays intact (`src/utils/vaultMigration.ts`).

---

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables (`.env.example`):
   - See **[FIREBASE_SETUP.md](./FIREBASE_SETUP.md)** for Firebase Console provider setup, server-only `FIREBASE_SERVICE_ACCOUNT_JSON`, and Android `google-services.json`.
3. Run development server (Express API + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
4. Run unit tests, lint & production build:
   ```bash
   npx tsx --test src/utils/*.test.ts src/components/CategoryIcon.test.ts server/*.test.ts
   npm run lint
   npm run build
   ```
5. Build Android APK (`com.swasthyawallet.app`):
   ```bash
   npm run build
   npx cap sync android
   cd android && ./gradlew assembleDebug
   ```
