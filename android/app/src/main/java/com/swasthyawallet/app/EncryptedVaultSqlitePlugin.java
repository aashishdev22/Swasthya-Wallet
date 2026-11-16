package com.swasthyawallet.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/**
 * Swasthya Wallet - Native Android Encrypted SQLite Medical Vault Plugin
 * Stores all local health records & citizen vault collections in on-device SQLite
 * with row-level AES-256-GCM encryption keys managed by AndroidKeyStore.
 */
@CapacitorPlugin(name = "EncryptedVaultSqlite")
public class EncryptedVaultSqlitePlugin extends Plugin {

    private static final String DB_NAME = "swasthya_wallet_encrypted_vault.db";
    private static final int DB_VERSION = 1;
    private static final String TABLE_NAME = "vault_entries";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "swasthya_wallet_vault_aes_key_v1";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private VaultDatabaseHelper dbHelper;

    @Override
    public void load() {
        dbHelper = new VaultDatabaseHelper(getContext().getApplicationContext());
    }

    private SecretKey getOrCreateVaultKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = keyStore.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }

        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    private String encryptPayload(String plainJson) throws Exception {
        Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateVaultKey());
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(plainJson.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
    }

    private String decryptPayload(String encodedPayload) throws Exception {
        String[] parts = encodedPayload.split(":", 2);
        if (parts.length != 2) {
            throw new IllegalStateException("Corrupt encrypted SQLite vault row format.");
        }
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] cipherBytes = Base64.decode(parts[1], Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
        GCMParameterSpec spec = new GCMParameterSpec(GCM_TAG_BITS, iv);
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateVaultKey(), spec);
        byte[] plainBytes = cipher.doFinal(cipherBytes);
        return new String(plainBytes, StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void putItem(PluginCall call) {
        String storeName = call.getString("storeName");
        String entryKey = call.getString("entryKey");
        String userId = call.getString("userId", "");
        JSObject value = call.getObject("value");

        if (storeName == null || entryKey == null || value == null) {
            call.reject("storeName, entryKey, and value are required.");
            return;
        }

        try {
            String cipherPayload = encryptPayload(value.toString());
            SQLiteDatabase db = dbHelper.getWritableDatabase();
            ContentValues cv = new ContentValues();
            cv.put("store_name", storeName);
            cv.put("entry_key", entryKey);
            cv.put("user_id", userId != null ? userId : "");
            cv.put("cipher_payload", cipherPayload);
            cv.put("updated_at", System.currentTimeMillis());

            db.insertWithOnConflict(TABLE_NAME, null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            call.resolve();
        } catch (Exception e) {
            call.reject("Encrypted SQLite write failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getAllItems(PluginCall call) {
        String storeName = call.getString("storeName");
        if (storeName == null) {
            call.reject("storeName is required.");
            return;
        }

        try {
            SQLiteDatabase db = dbHelper.getReadableDatabase();
            JSArray items = new JSArray();
            try (
                Cursor cursor = db.query(
                    TABLE_NAME,
                    new String[] { "cipher_payload" },
                    "store_name = ?",
                    new String[] { storeName },
                    null,
                    null,
                    "updated_at DESC"
                )
            ) {
                while (cursor.moveToNext()) {
                    String encrypted = cursor.getString(0);
                    String jsonStr = decryptPayload(encrypted);
                    items.put(new JSONObject(jsonStr));
                }
            }
            JSObject ret = new JSObject();
            ret.put("items", items);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Encrypted SQLite read failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getByKey(PluginCall call) {
        String storeName = call.getString("storeName");
        String entryKey = call.getString("entryKey");
        if (storeName == null || entryKey == null) {
            call.reject("storeName and entryKey are required.");
            return;
        }

        try {
            SQLiteDatabase db = dbHelper.getReadableDatabase();
            JSObject ret = new JSObject();
            try (
                Cursor cursor = db.query(
                    TABLE_NAME,
                    new String[] { "cipher_payload" },
                    "store_name = ? AND entry_key = ?",
                    new String[] { storeName, entryKey },
                    null,
                    null,
                    null,
                    "1"
                )
            ) {
                if (cursor.moveToFirst()) {
                    String jsonStr = decryptPayload(cursor.getString(0));
                    ret.put("item", JSObject.fromJSONObject(new JSONObject(jsonStr)));
                } else {
                    ret.put("item", JSONObject.NULL);
                }
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Encrypted SQLite key read failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getAllByUser(PluginCall call) {
        String storeName = call.getString("storeName");
        String userId = call.getString("userId");
        if (storeName == null || userId == null) {
            call.reject("storeName and userId are required.");
            return;
        }

        try {
            SQLiteDatabase db = dbHelper.getReadableDatabase();
            JSArray items = new JSArray();
            try (
                Cursor cursor = db.query(
                    TABLE_NAME,
                    new String[] { "cipher_payload" },
                    "store_name = ? AND user_id = ?",
                    new String[] { storeName, userId },
                    null,
                    null,
                    "updated_at DESC"
                )
            ) {
                while (cursor.moveToNext()) {
                    String jsonStr = decryptPayload(cursor.getString(0));
                    items.put(new JSONObject(jsonStr));
                }
            }
            JSObject ret = new JSObject();
            ret.put("items", items);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Encrypted SQLite user read failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void deleteItem(PluginCall call) {
        String storeName = call.getString("storeName");
        String entryKey = call.getString("entryKey");
        if (storeName == null || entryKey == null) {
            call.reject("storeName and entryKey are required.");
            return;
        }

        try {
            SQLiteDatabase db = dbHelper.getWritableDatabase();
            db.delete(TABLE_NAME, "store_name = ? AND entry_key = ?", new String[] { storeName, entryKey });
            call.resolve();
        } catch (Exception e) {
            call.reject("Encrypted SQLite delete failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getDatabaseSizeBytes(PluginCall call) {
        try {
            File dbFile = getContext().getApplicationContext().getDatabasePath(DB_NAME);
            long size = dbFile != null && dbFile.exists() ? dbFile.length() : 0L;
            JSObject ret = new JSObject();
            ret.put("sizeBytes", size);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("sizeBytes", 0);
            call.resolve(ret);
        }
    }

    private static final class VaultDatabaseHelper extends SQLiteOpenHelper {

        VaultDatabaseHelper(Context context) {
            super(context, DB_NAME, null, DB_VERSION);
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS " +
                TABLE_NAME +
                " (store_name TEXT NOT NULL, entry_key TEXT NOT NULL, user_id TEXT, cipher_payload TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (store_name, entry_key))"
            );
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS idx_vault_store_user ON " + TABLE_NAME + " (store_name, user_id)"
            );
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            // Preserve existing encrypted vault rows on schema upgrades
        }
    }
}
