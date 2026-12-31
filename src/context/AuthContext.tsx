import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  EmailAuthProvider,
  applyActionCode,
  browserLocalPersistence,
  browserSessionPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type ActionCodeSettings,
  type User,
} from "firebase/auth";
import type { LoginPayload, RegisterPayload } from "../services/authService";
import { setAuthToken } from "../services/api";
import { ADMIN_EMAIL, auth, ensureFirestoreOnline, googleProvider, isOfflineFirestoreError } from "../services/firebase";
import { ensureUserProfileDocs, loadUserProfileFromFirestore } from "../services/firestoreSync";
import type { AppSettings, UserProfile } from "../types/music";
import { getApiBaseUrl } from "../utils/format";
import { normalizeErrorMessage } from "../utils/errorUtils";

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
  verifyResetCode: (oobCode: string) => Promise<string | null>;
  confirmNewPassword: (oobCode: string, newPassword: string) => Promise<boolean>;
  verifyEmailWithCode: (oobCode: string) => Promise<boolean>;
  linkEmailPassword: (newPassword: string) => Promise<boolean>;
  resendVerificationEmail: () => Promise<boolean>;
  refreshVerificationStatus: () => Promise<boolean>;
  logout: () => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateLocalProfile: (name: string, email: string) => void;
  updateUserProfile: (patch: {
    displayName?: string;
    email?: string;
    avatarUrl?: string;
  }) => Promise<void>;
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
    case "auth/expired-action-code":
      return "This link has expired. Please request a new reset link.";
    case "auth/invalid-action-code":
      return "This link is invalid or has already been used. Request a new link below.";
    case "auth/provider-already-linked":
      return "Email & Password login is already enabled on this account.";
    case "auth/requires-recent-login":
      return "For security, please confirm your sign-in and try again.";
    default: {
      const normalized = normalizeErrorMessage(err, fallback);
      return (
        normalized
          .replace(/^Firebase:\s*/i, "")
          .replace(/\s*\(auth\/[^)]+\)\.?$/i, "")
          .trim() || fallback
      );
    }
  }
}

function readCachedExtendedProfile(uid: string): { displayName?: string; avatarUrl?: string } | null {
  try {
    const raw = localStorage.getItem(`ovara_profile_ext_v1:${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { displayName?: unknown; avatarUrl?: unknown };
    return {
      displayName: typeof parsed.displayName === "string" ? parsed.displayName.trim() : undefined,
      avatarUrl: typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : undefined,
    };
  } catch {
    return null;
  }
}

function buildUserProfileFromFirebase(
  fbUser: User,
  overrideName?: string,
  overrideAvatar?: string
): UserProfile {
  const cached = readCachedExtendedProfile(fbUser.uid);
  const resolvedAvatar =
    overrideAvatar !== undefined
      ? overrideAvatar
      : cached && cached.avatarUrl !== undefined
      ? cached.avatarUrl
      : fbUser.photoURL || undefined;

  return {
    id: fbUser.uid,
    name:
      (overrideName && overrideName.trim()) ||
      (cached?.displayName && cached.displayName.trim()) ||
      fbUser.displayName ||
      fbUser.email?.split("@")[0] ||
      "Listener",
    email: fbUser.email || "",
    avatarUrl: resolvedAvatar || undefined,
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
          const hydrateCloudProfile = async () => {
            await ensureUserProfileDocs(fbUser);
            const cloud = await loadUserProfileFromFirestore(fbUser.uid).catch(() => null);
            if (cloud && auth.currentUser?.uid === fbUser.uid) {
              setUser((prev) => {
                if (!prev || prev.id !== fbUser.uid) return prev;
                const cloudName = cloud.displayName?.trim() || prev.name;
                const cloudAvatar =
                  cloud.preferences !== undefined
                    ? cloud.preferences.avatarUrl || undefined
                    : cloud.photoURL !== undefined
                    ? cloud.photoURL || undefined
                    : prev.avatarUrl;
                return {
                  ...prev,
                  name: cloudName,
                  avatarUrl: cloudAvatar,
                };
              });
            }
          };

          try {
            await hydrateCloudProfile();
          } catch (err) {
            if (isOfflineFirestoreError(err)) {
              if (typeof window !== "undefined") {
                onlineListener = () => {
                  void ensureFirestoreOnline(true).then(() =>
                    hydrateCloudProfile().catch(() => {})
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
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setAuthError("Please enter your email address.");
      return false;
    }
    setLoading(true);
    setAuthError(null);
    try {
      auth.useDeviceLanguage();
      const continueUrl =
        typeof window !== "undefined" ? `${window.location.origin}/auth/action` : undefined;

      if (continueUrl) {
        const actionCodeSettings: ActionCodeSettings = {
          url: continueUrl,
          handleCodeInApp: true,
        };
        try {
          await sendPasswordResetEmail(auth, cleanEmail, actionCodeSettings);
          return true;
        } catch (err) {
          const code =
            typeof err === "object" && err !== null && "code" in err
              ? String((err as { code?: unknown }).code || "")
              : "";
          if (
            code !== "auth/unauthorized-continue-uri" &&
            code !== "auth/invalid-continue-uri" &&
            code !== "auth/missing-continue-uri"
          ) {
            throw err;
          }
        }
      }

      await sendPasswordResetEmail(auth, cleanEmail);
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not send password reset email."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const verifyResetCode = useCallback(async (oobCode: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      const accountEmail = await verifyPasswordResetCode(auth, oobCode);
      return accountEmail;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "This password reset link is invalid or expired."));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const confirmNewPassword = useCallback(async (oobCode: string, newPassword: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not update password. Request a new reset link."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const verifyEmailWithCode = useCallback(async (oobCode: string) => {
    setLoading(true);
    setAuthError(null);
    try {
      await applyActionCode(auth, oobCode);
      if (auth.currentUser) {
        await reload(auth.currentUser).catch(() => {});
        await auth.currentUser.getIdToken(true).catch(() => {});
        setFirebaseUser(auth.currentUser);
      }
      setAuthRevision((r) => r + 1);
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "This verification link is invalid or expired."));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  const linkEmailPassword = useCallback(async (newPassword: string) => {
    const current = auth.currentUser;
    if (!current || !current.email) {
      setAuthError("Please sign in with an email account first.");
      return false;
    }
    setLoading(true);
    setAuthError(null);
    try {
      const credential = EmailAuthProvider.credential(current.email, newPassword);
      try {
        await linkWithCredential(current, credential);
      } catch (err) {
        const code =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: unknown }).code || "")
            : "";
        if (code === "auth/requires-recent-login") {
          await reauthenticateWithPopup(current, googleProvider);
          await linkWithCredential(current, credential);
        } else {
          throw err;
        }
      }
      await reload(current).catch(() => {});
      setFirebaseUser(auth.currentUser);
      setAuthRevision((r) => r + 1);
      return true;
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err, "Could not add password login to your account."));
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
        avatarUrl: user?.avatarUrl,
        plan: user?.plan || "Local",
        joinedYear: user?.joinedYear || String(new Date().getFullYear()),
        source: user?.source || "local",
      };
      setUser(next);
      try {
        localStorage.setItem("ovara_user_profile", JSON.stringify(next));
      } catch {
        // Ignore storage quota errors cleanly
      }
    },
    [user]
  );

  const updateUserProfile = useCallback(
    async (patch: { displayName?: string; email?: string; avatarUrl?: string }) => {
      const cleanName =
        patch.displayName !== undefined
          ? patch.displayName.trim() || "Listener"
          : user?.name || "Listener";
      const hasAvatarPatch = patch.avatarUrl !== undefined;
      const cleanAvatar = hasAvatarPatch ? (patch.avatarUrl || "").trim() : user?.avatarUrl || "";
      const cleanEmail = patch.email !== undefined ? patch.email.trim() : user?.email || "";

      if (auth.currentUser) {
        const authPatch: { displayName?: string; photoURL?: string } = {};
        if (patch.displayName !== undefined) {
          authPatch.displayName = cleanName;
        }
        // Firebase Auth photoURL only accepts short HTTP(S) URLs or empty string (rejects data URIs)
        if (hasAvatarPatch) {
          if (cleanAvatar === "") {
            authPatch.photoURL = "";
          } else if (/^https?:\/\/.+/i.test(cleanAvatar) && cleanAvatar.length <= 500) {
            authPatch.photoURL = cleanAvatar;
          }
        }
        if (Object.keys(authPatch).length > 0) {
          try {
            await updateProfile(auth.currentUser, authPatch);
            setFirebaseUser(auth.currentUser);
          } catch (err) {
            console.warn("Firebase Auth updateProfile skipped:", err);
          }
        }
      }

      const next: UserProfile = {
        id: auth.currentUser?.uid || user?.id || "local-listener",
        name: cleanName,
        email: auth.currentUser?.email || cleanEmail,
        avatarUrl: cleanAvatar || undefined,
        plan: user?.plan || (auth.currentUser ? "Cloud Sync" : "Local"),
        joinedYear: user?.joinedYear || String(new Date().getFullYear()),
        source: auth.currentUser ? "firebase" : user?.source || "local",
      };

      setUser(next);
      try {
        localStorage.setItem("ovara_user_profile", JSON.stringify(next));
      } catch {
        // Ignore storage quota errors cleanly
      }
      setAuthRevision((r) => r + 1);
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
        verifyResetCode,
        confirmNewPassword,
        verifyEmailWithCode,
        linkEmailPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        logout,
        updateSettings,
        updateLocalProfile,
        updateUserProfile,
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
