package com.swasthyawallet.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.FirebaseApp;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        if (FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(this);
        }
        registerPlugin(EncryptedVaultSqlitePlugin.class);
        registerPlugin(FirebaseAuthBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

