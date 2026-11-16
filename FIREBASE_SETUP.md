# Swasthya Wallet — Firebase Authentication & Local Storage Setup Guide
**Official Slogan:** Digital Health Locker for Citizens  
**Android Application ID:** `com.swasthyawallet.app`

This guide covers every Firebase Console, server-side backend, Google Cloud, and Android Gradle/Signing configuration required for **Swasthya Wallet** Web + Capacitor Android builds.

---

## 1. Environment Variables & Config Files

Frontend Firebase settings read from `VITE_FIREBASE_*` environment variables first, falling back to `firebase-applet-config.json`:

```env
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=gen-lang-client-0909935422.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=gen-lang-client-0909935422
VITE_FIREBASE_STORAGE_BUCKET=gen-lang-client-0909935422.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=87460259103
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_MEASUREMENT_ID=
VITE_FIREBASE_WEB_CLIENT_ID=87460259103-lg3e5vvl88qf6p6qpecrda9ju111nri5.apps.googleusercontent.com
```

### Server-Only Credentials (`server.ts`)
Mobile Number (`+91`) + Password authentication runs on the Express backend (`server.ts`) with salted `scrypt` hashing stored in SQLite (`data/swasthya-auth.sqlite`) and strict rate limiting (`server/rateLimiter.ts`). **Never expose Firebase Admin credentials in frontend (`VITE_*`) code.**

Set one of these server-only environment variables when deploying Node/Express for full Firebase Admin Custom Token minting:
- `FIREBASE_SERVICE_ACCOUNT_JSON` (JSON string of your Firebase service account)
- `FIREBASE_SERVICE_ACCOUNT_PATH` (file path to your service account JSON)
- Or `GOOGLE_APPLICATION_CREDENTIALS`

For standalone Capacitor Android APKs that point at a hosted backend, set `VITE_API_BASE_URL="https://your-backend-host"` at build time (`npm run build`).

> **Note on Google Drive Encrypted Backup (`VITE_GOOGLE_CLIENT_ID`)**  
> Keep your Google Drive client ID configured if Drive backup scope (`https://www.googleapis.com/auth/drive.file`) is enabled in your OAuth client.

---

## 2. Enable Sign-In Providers in Firebase Console

Go to **Firebase Console → Project `gen-lang-client-0909935422` → Authentication → Sign-in method**:

1. **Google**:
   - Click **Add new provider → Google → Enable**.
   - Set **Support email** and verify **Web SDK configuration → Web client ID** (`VITE_FIREBASE_WEB_CLIENT_ID` / `oAuthClientId`).
   - First-time Google sign-ins automatically provision an isolated citizen account & local medical locker.
2. **Email/Password**:
   - Click **Add new provider → Email/Password → Enable**.
   - Mobile Number (`+91`) + Password login works without OTP via the backend SQLite `scrypt` store + Firebase Auth bridge.

---

## 3. Authorized Domains (Web)

Go to **Firebase Console → Authentication → Settings → Authorized domains** and ensure every hosting origin is listed:
- `localhost`
- `127.0.0.1`
- `gen-lang-client-0909935422.firebaseapp.com`
- Your production web / AI Studio / custom domains.

---

## 4. Android App Setup (`com.swasthyawallet.app`)

1. In **Firebase Console → Project Settings → Your apps**, register an **Android app** with package name **`com.swasthyawallet.app`**.
2. Obtain your keystore **SHA-1** and **SHA-256** fingerprints:
   ```bash
   # Debug keystore
   keytool -list -v -alias androiddebugkey -keystore ~/.android/debug.keystore -storepass android -keypass android

   # Release keystore
   keytool -list -v -alias <your-alias> -keystore <path-to-release-keystore.jks>
   ```
   - Add **both** SHA-1 and SHA-256 fingerprints into **Firebase Console → Project Settings → Android app**.
3. Download **`google-services.json`** from Firebase Console and place it at:
   ```
   android/app/google-services.json
   ```
4. Verify **`android/app/src/main/res/values/strings.xml`** contains your matching **Web OAuth Client ID** (`default_web_client_id` / `server_client_id`) to prevent `DEVELOPER_ERROR (10)` on Android Google Sign-In.

---

## 5. Local Encrypted Medical Storage & Android APK Build

- **Web**: IndexedDB (`src/utils/indexedDb.ts`) partitioned strictly per `firebaseUid`.
- **Android**: Native `EncryptedVaultSqlitePlugin.java` storing encrypted records inside Android SQLite using **AndroidKeyStore AES-256-GCM**.
- **Google Drive**: Optional zero-knowledge encrypted backup & restore only (`PBKDF2-SHA256` + `AES-256-GCM`).

Build commands:
```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

Generated debug APK location:
```
android/app/build/outputs/apk/debug/app-debug.apk
```
