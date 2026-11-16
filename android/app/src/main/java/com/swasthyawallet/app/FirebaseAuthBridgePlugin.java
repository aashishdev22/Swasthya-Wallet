package com.swasthyawallet.app;

import android.text.TextUtils;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.auth.UserProfileChangeRequest;

/**
 * Native Android Firebase Authentication bridge for Swasthya Wallet (com.swasthyawallet.app).
 * Supports Google Sign-In (GoogleAuthProvider) and Email/Password authentication only.
 * Phone OTP authentication is intentionally excluded.
 */
@CapacitorPlugin(name = "FirebaseAuthBridge")
public class FirebaseAuthBridgePlugin extends Plugin {

    private FirebaseAuth getAuthOrReject(PluginCall call) {
        try {
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                FirebaseApp.initializeApp(getContext());
            }
            return FirebaseAuth.getInstance();
        } catch (Exception ex) {
            call.reject("Firebase Android SDK failed to initialize: " + ex.getMessage(), ex);
            return null;
        }
    }

    private JSObject serializeUser(FirebaseUser user) {
        JSObject obj = new JSObject();
        if (user == null) {
            return obj;
        }
        obj.put("uid", user.getUid());
        obj.put("email", user.getEmail() != null ? user.getEmail() : "");
        obj.put("displayName", user.getDisplayName() != null ? user.getDisplayName() : "");
        obj.put("emailVerified", user.isEmailVerified());
        obj.put("photoUrl", user.getPhotoUrl() != null ? user.getPhotoUrl().toString() : "");
        return obj;
    }

    @PluginMethod
    public void getConfigurationStatus(PluginCall call) {
        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        FirebaseApp app = FirebaseApp.getInstance();
        FirebaseOptions options = app.getOptions();

        JSObject result = new JSObject();
        result.put("configured", true);
        result.put("packageName", getContext().getPackageName());
        result.put("projectId", options.getProjectId() != null ? options.getProjectId() : "");
        result.put("applicationId", options.getApplicationId());
        result.put("googleSignInSupported", true);
        result.put("emailPasswordSupported", true);
        result.put("phoneOtpSupported", false);

        FirebaseUser currentUser = auth.getCurrentUser();
        result.put("signedIn", currentUser != null);
        if (currentUser != null) {
            result.put("user", serializeUser(currentUser));
        }

        call.resolve(result);
    }

    @PluginMethod
    public void signInWithGoogleIdToken(PluginCall call) {
        String idToken = call.getString("idToken", "");
        if (TextUtils.isEmpty(idToken)) {
            call.reject("Google ID token is required.");
            return;
        }

        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        AuthCredential credential = GoogleAuthProvider.getCredential(idToken, null);
        auth.signInWithCredential(credential)
            .addOnSuccessListener(authResult -> {
                JSObject result = new JSObject();
                result.put("user", serializeUser(authResult.getUser()));
                boolean isNewUser =
                    authResult.getAdditionalUserInfo() != null &&
                    authResult.getAdditionalUserInfo().isNewUser();
                result.put("isNewUser", isNewUser);
                call.resolve(result);
            })
            .addOnFailureListener(err ->
                call.reject("Firebase Google Sign-In failed: " + err.getLocalizedMessage(), err)
            );
    }

    @PluginMethod
    public void signInWithEmailAndPassword(PluginCall call) {
        String email = call.getString("email", "").trim();
        String password = call.getString("password", "");
        if (TextUtils.isEmpty(email) || TextUtils.isEmpty(password)) {
            call.reject("Email and password are required.");
            return;
        }

        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        auth.signInWithEmailAndPassword(email, password)
            .addOnSuccessListener(authResult -> {
                JSObject result = new JSObject();
                result.put("user", serializeUser(authResult.getUser()));
                call.resolve(result);
            })
            .addOnFailureListener(err ->
                call.reject("Firebase Email/Password sign-in failed: " + err.getLocalizedMessage(), err)
            );
    }

    @PluginMethod
    public void registerWithEmailAndPassword(PluginCall call) {
        String email = call.getString("email", "").trim();
        String password = call.getString("password", "");
        String fullName = call.getString("fullName", "").trim();
        if (TextUtils.isEmpty(email) || TextUtils.isEmpty(password)) {
            call.reject("Email and password are required.");
            return;
        }

        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        auth.createUserWithEmailAndPassword(email, password)
            .addOnSuccessListener(authResult -> {
                FirebaseUser user = authResult.getUser();
                if (user != null && !TextUtils.isEmpty(fullName)) {
                    UserProfileChangeRequest profileUpdates = new UserProfileChangeRequest.Builder()
                        .setDisplayName(fullName)
                        .build();
                    user.updateProfile(profileUpdates);
                }
                if (user != null) {
                    user.sendEmailVerification();
                }
                JSObject result = new JSObject();
                result.put("user", serializeUser(user));
                call.resolve(result);
            })
            .addOnFailureListener(err ->
                call.reject("Firebase Email/Password registration failed: " + err.getLocalizedMessage(), err)
            );
    }

    @PluginMethod
    public void sendPasswordResetEmail(PluginCall call) {
        String email = call.getString("email", "").trim();
        if (TextUtils.isEmpty(email)) {
            call.reject("Email address is required.");
            return;
        }

        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        auth.sendPasswordResetEmail(email)
            .addOnSuccessListener(unused -> {
                JSObject result = new JSObject();
                result.put("sent", true);
                call.resolve(result);
            })
            .addOnFailureListener(err ->
                call.reject("Failed to send password reset email: " + err.getLocalizedMessage(), err)
            );
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        FirebaseAuth auth = getAuthOrReject(call);
        if (auth == null) return;

        auth.signOut();
        JSObject result = new JSObject();
        result.put("signedOut", true);
        call.resolve(result);
    }
}
