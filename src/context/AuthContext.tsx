import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import type { LoginPayload, RegisterPayload } from "../services/authService";
import { setAuthToken } from "../services/api";
import { ADMIN_EMAIL, auth, ensureFirestoreOnline, googleProvider, isOfflineFirestoreError } from "../services/firebase";
import { ensureUserProfileDocs } from "../services/firestoreSync";
import type { AppSettings, UserProfile } from "../types/music";
import { getApiBaseUrl } from "../utils/format";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  audioQuality: "high",
  crossfadeSeconds: 2,
  autoplaySimilar: true,
  normalizeVolume: true,
  shakeToClose: false,
  shakeSensitivity: "balanced",
  apiBaseUrl: getApiBaseUrl(),
};

function applyThemeToDocument(theme: "dark" | "light", animate = false) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-transitioning");
    window.setTimeout(() => {
      root.classList.remove("theme-transitioning");
    }, 280);
  }
  root.classList.remove("dark", "light");
  root.classList.add(theme);
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "light" ? "#F5F5F5" : "#080808");
  }
}

export interface LoginWithOptionsPayload extends LoginPayload {
  rememberMe?: boolean;
}

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: User | null;
  authReady: boolean;
  isAuthenticated: boolean;
  needsEmailVerification: boolean;
  isFirebaseAdmin: boolean;
  loading: boolean;
  authError: string | null;
  settings: AppSettings;
  clearAuthError: () => void;
  signInWithGoogle: (rememberMe?: boolean) => Promise<boolean>;
  login: (payload: LoginWithOptionsPayload) => Promise<boolean>;
  register: (payload: RegisterPayload) => Promise<boolean>;
  resetPassword: (email: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  refreshVerificationStatus: () => Promise<boolean>;
  logout: () => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateLocalProfile: (name: string, email: string) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function formatFirebaseAuthError(err: unknown, fallback = "Authentication failed. Please try again."): string {
  const code = typeof err === "object" && err !== null && "code" in err
    ? String((err as { code?: unknown }).code || "")
    : "";

  switch (code) {
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password must be at least 6 characters long.";
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Incorrect email or password. Please check your details and try again.";
    case "auth/user-disabled":
      return "This account has been disabled. Contact support for help.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment before trying again.";
    case "auth/network-request-failed":
      return "Network error while connecting. Check your internet connection and retry.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Google sign-in was cancelled.";
    case "auth/popup-blocked":
      return "Pop-up was blocked by your browser. Allow pop-ups for this site and try again.";
    case "auth/operation-not-allowed":
      return "Email/Password sign-in is not enabled in Firebase Authentication yet. Enable it in Firebase Console or continue with Google.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using a different sign-in method. Sign in with that method instead.";
    case "auth/missing-email":
      return "Please enter your email address.";
    default:
      if (err instanceof Error && err.message) {
        return err.message.replace(/^Firebase:\s*/i, "").replace(/\s*\(auth\/[^)]+\)\.?$/i, "").trim() || fallback;
      }
      return fallback;
  }
}

function buildUserProfileFromFirebase(fbUser: User, overrideName?: string): UserProfile {
  return {
    id: fbUser.uid,
    name:
      (overrideName && overrideName.trim()) ||
      fbUser.displayName ||
      fbUser.email?.split("@")[0] ||
      "Listener",
    email: fbUser.email || "",
    avatarUrl: fbUser.photoURL || undefined,
    plan: "Cloud Sync",
    joinedYear: String(new Date().getFullYear()),
    source: "firebase",
  };
}

function loadStoredUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem("ovara_user_profile");
    if (!raw) return null;
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

function loadStoredSettings(): AppSettings {
  try {
    const raw = localStorage.getItem("ovara_settings");
    if (!raw) return { ...DEFAULT_SETTINGS, apiBaseUrl: getApiBaseUrl() };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const theme: "dark" | "light" = parsed.theme === "light" ? "light" : "dark";
    const shakeToClose = typeof parsed.shakeToClose === "boolean" ? parsed.shakeToClose : false;
    const shakeSensitivity =
      parsed.shakeSensitivity === "gentle" ||
      parsed.shakeSensitivity === "balanced" ||
      parsed.shakeSensitivity === "firm"
        ? parsed.shakeSensitivity
        : "balanced";
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      theme,
      shakeToClose,
      shakeSensitivity,
      apiBaseUrl: getApiBaseUrl(),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, apiBaseUrl: getApiBaseUrl() };
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(loadStoredUser);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>(loadStoredSettings);
  const [, setAuthRevision] = useState(0);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  useEffect(() => {
    applyThemeToDocument(settings.theme === "light" ? "light" : "dark", false);
  }, []);

  useEffect(() => {
    let onlineListener: (() => void) | null = null;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (onlineListener && typeof window !== "undefined") {
        window.removeEventListener("online", onlineListener);
        onlineListener = null;
      }
      setFirebaseUser(fbUser);
      if (fbUser) {
        const next = buildUserProfileFromFirebase(fbUser);
        setUser(next);
        if (fbUser.emailVerified) {
          try {
            await ensureUserProfileDocs(fbUser);
          } catch (err) {
            if (isOfflineFirestoreError(err)) {
              if (typeof window !== "undefined") {
                onlineListener = () => {
                  void ensureFirestoreOnline(true).then(() =>
                    ensureUserProfileDocs(fbUser).catch(() => {})
                  );
                };
                window.addEventListener("online", onlineListener, { once: true });
              }
            } else {
              console.error("Failed to initialize profile docs:", err);
            }
          }
        }
      } else {
        setUser((prev) => (prev?.source === "firebase" ? null : prev));
      }
      setAuthReady(true);
    });
    return () => {
      if (onlineListener && typeof window !== "undefined") {
        window.removeEventListener("online", onlineListener);
      }
      unsubscribe();
    };
  }, []);

  const applyPersistence = useCallback(async (rememberMe = true) => {
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
    } catch {
      // Fallback safely if browser blocks storage persistence
    }
  }, []);

  const signInWithGoogle = useCallback(
    async (rememberMe = true) => {
      setLoading(true);
      setAuthError(null);
      try {
        await applyPersistence(rememberMe);
        const cred = await signInWithPopup(auth, googleProvider);
        if (cred.user.emailVerified) {
          await ensureUserProfileDocs(cred.user).catch((err) => {
            console.error("Deferred profile doc sync after Google sign-in:", err);
          });
        }
        setFirebaseUser(cred.user);
        setUser(buildUserProfileFromFirebase(cred.user));
        setAuthRevision((r) => r + 1);
        return true;
      } catch (err) {
        setAuthError(formatFirebaseAuthError(err, "Google sign-in failed."));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [applyPersistence]
  );

  const login = useCallback(
    async (payload: LoginWithOptionsPayload) => {
      setLoading(true);
      setAuthError(null);
      try {
        await applyPersistence(payload.rememberMe ?? true);
        const cred = await signInWithEmailAndPassword(
          auth,
          payload.email.trim(),
          payload.password
        );
        if (cred.user.emailVerified) {
          await ensureUserProfileDocs(cred.user).catch(() => {});
        }
        setFirebaseUser(cred.user);
        setUser(buildUserProfileFromFirebase(cred.user));
        setAuthRevision((r) => r + 1);
        return true;
      } catch (err) {
        setAuthError(formatFirebaseAuthError(err, "Unable to sign in."));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [applyPersistence]
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      setLoading(true);
      setAuthError(null);
      try {
        await applyPersistence(true);
        const cleanName = payload.name.trim();
        const cred = await createUserWithEmailAndPassword(
          auth,
          payload.email.trim(),
          payload.password
        );
        if (cleanName) {
          await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
        }
        if (!cred.user.emailVerified) {
          await sendEmailVerification(cred.user).catch(() => {});
        } else {
          await ensureUserProfileDocs(cred.user).catch(() => {});
        }
        setFirebaseUser(cred.user);
        setUser(buildUserProfileFromFirebase(cred.user, cleanName));
        setAuthRevision((r) => r + 1);
        return true;
      } catch (err) {
        setAuthError(formatFirebaseAuthError(err, "Unable to create account."));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [applyPersistence]
  );

  const resetPassword = useCallback(async (email: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not send password reset email."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) {
      setAuthError("Please sign in first to resend the verification email.");
      return false;
    }
    setLoading(true);
    setAuthError(null);
    try {
      await sendEmailVerification(auth.currentUser);
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not send verification email."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshVerificationStatus = useCallback(async () => {
    if (!auth.currentUser) return false;
    setLoading(true);
    setAuthError(null);
    try {
      await reload(auth.currentUser);
      const current = auth.currentUser;
      if (current.emailVerified) {
        await current.getIdToken(true);
        await ensureUserProfileDocs(current).catch(() => {});
        setFirebaseUser(current);
        setUser(buildUserProfileFromFirebase(current));
        setAuthRevision((r) => r + 1);
        return true;
      }
      setAuthError("Email is not verified yet. Check your inbox and click the verification link.");
      return false;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not verify email status."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const updateLocalProfile = useCallback(
    (name: string, email: string) => {
      const next: UserProfile = {
        id: user?.id || "local-listener",
        name: name.trim() || "Listener",
        email: email.trim(),
        plan: user?.plan || "Local",
        joinedYear: user?.joinedYear || String(new Date().getFullYear()),
        source: user?.source || "local",
      };
      setUser(next);
      localStorage.setItem("ovara_user_profile", JSON.stringify(next));
    },
    [user]
  );

  const logout = useCallback(() => {
    setAuthToken(null);
    try {
      localStorage.removeItem("ovara_user_profile");
    } catch {
      // Ignore storage errors
    }
    if (auth.currentUser) {
      void signOut(auth).catch(() => {});
    }
    setFirebaseUser(null);
    setUser(null);
    setAuthError(null);
    setAuthRevision((r) => r + 1);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem("ovara_settings", JSON.stringify(next));
      if (patch.theme !== undefined && patch.theme !== prev.theme) {
        applyThemeToDocument(patch.theme === "light" ? "light" : "dark", true);
      }
      if (patch.apiBaseUrl !== undefined) {
        if (patch.apiBaseUrl.trim()) {
          localStorage.setItem("ovara_api_base_url", patch.apiBaseUrl.trim());
        } else {
          localStorage.removeItem("ovara_api_base_url");
        }
      }
      return next;
    });
  }, []);

  const isFirebaseAdmin = Boolean(
    firebaseUser?.emailVerified && firebaseUser.email?.toLowerCase() === ADMIN_EMAIL
  );

  const needsEmailVerification = Boolean(firebaseUser && !firebaseUser.emailVerified);

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        authReady,
        isAuthenticated: Boolean(user?.source === "backend" || user?.source === "firebase"),
        needsEmailVerification,
        isFirebaseAdmin,
        loading,
        authError,
        settings,
        clearAuthError,
        signInWithGoogle,
        login,
        register,
        resetPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        logout,
        updateSettings,
        updateLocalProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
