import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Music,
  RefreshCw,
  User,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { OvaraLoader, OvaraLogo, PlayingWaveform } from "../../components/common/OvaraLogo";
import { auth } from "../../services/firebase";
import { toRenderableText } from "../../utils/errorUtils";

export type AuthViewMode = "login" | "signup" | "forgot" | "verify" | "action";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const AMBIENT_PARTICLES = [
  { left: "12%", bottom: "14%", delay: "0s", duration: "8.5s", size: "w-1.5 h-1.5", icon: false },
  { left: "24%", bottom: "8%", delay: "1.8s", duration: "10.5s", size: "w-3.5 h-3.5", icon: true },
  { left: "38%", bottom: "18%", delay: "3.2s", duration: "9s", size: "w-1 h-1", icon: false },
  { left: "56%", bottom: "10%", delay: "0.9s", duration: "11s", size: "w-3 h-3", icon: true },
  { left: "72%", bottom: "16%", delay: "2.4s", duration: "9.5s", size: "w-1.5 h-1.5", icon: false },
  { left: "84%", bottom: "12%", delay: "4.1s", duration: "10s", size: "w-3 h-3", icon: true },
];

const VISUALIZER_BARS = [
  { height: "38%", delay: "0ms" },
  { height: "64%", delay: "110ms" },
  { height: "46%", delay: "230ms" },
  { height: "86%", delay: "90ms" },
  { height: "54%", delay: "320ms" },
  { height: "94%", delay: "160ms" },
  { height: "68%", delay: "270ms" },
  { height: "42%", delay: "410ms" },
  { height: "78%", delay: "140ms" },
  { height: "58%", delay: "360ms" },
  { height: "90%", delay: "200ms" },
  { height: "48%", delay: "70ms" },
  { height: "72%", delay: "290ms" },
  { height: "40%", delay: "190ms" },
];

function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
} {
  if (!password) return { score: 0, label: "" };
  let score = 0;
  if (password.length >= 8) score += 1;
  if (/[A-Za-z]/.test(password) && /\d/.test(password)) score += 1;
  if (/[A-Z]/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  if (password.length >= 12) score += 1;

  if (password.length < 8) return { score: 1, label: "Use at least 8 characters" };
  if (score <= 2) return { score: 2, label: "Good" };
  if (score === 3) return { score: 3, label: "Strong" };
  return { score: 4, label: "Very strong" };
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.2-1.5 3.6-5.4 3.6-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-1.6H12z"
      />
      <path
        fill="#34A853"
        d="M3.4 7.4l3.2 2.3C7.5 7.9 9.6 6.7 12 6.7c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.2 12 2.2 8.2 2.2 4.9 4.4 3.4 7.4z"
      />
      <path
        fill="#FBBC05"
        d="M12 21.8c2.6 0 4.8-.9 6.4-2.4l-3-2.5c-.8.6-1.9 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2l-3.3 2.5c1.6 3.3 5 5.6 9 5.6z"
      />
      <path
        fill="#4285F4"
        d="M21.4 12.2c0-.7-.1-1.3-.2-2H12v3.9h5.4c-.3 1.3-1 2.4-2.1 3.1l3 2.5c1.8-1.7 3.1-4.2 3.1-7.5z"
      />
    </svg>
  );
}

export function AuthPage({ initialMode = "login" }: { initialMode?: AuthViewMode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    authReady,
    isAuthenticated,
    needsEmailVerification,
    firebaseUser,
    loading,
    authError,
    clearAuthError,
    login,
    register,
    signInWithGoogle,
    resetPassword,
    verifyResetCode,
    confirmNewPassword,
    verifyEmailWithCode,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
  } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState<AuthViewMode>(initialMode);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);
  const [verificationResent, setVerificationResent] = useState(false);
  const [actionEmail, setActionEmail] = useState<string | null>(null);
  const [actionChecking, setActionChecking] = useState(false);
  const [actionComplete, setActionComplete] = useState<"resetPassword" | "verifyEmail" | null>(null);

  const actionParams = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return {
      actionMode: params.get("mode") || "",
      oobCode: params.get("oobCode") || "",
    };
  }, [location.search]);

  const redirectTimeoutRef = useRef<number | null>(null);
  const redirectTarget = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const next = params.get("redirect");
    if (next && next.startsWith("/") && !next.startsWith("//")) return next;
    return "/";
  }, [location.search]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    return () => {
      if (redirectTimeoutRef.current) {
        window.clearTimeout(redirectTimeoutRef.current);
      }
    };
  }, []);

  // Handle Firebase email action links (/auth/action?mode=resetPassword|verifyEmail&oobCode=...)
  useEffect(() => {
    if (mode !== "action") return;
    const { actionMode, oobCode } = actionParams;
    if (!oobCode) {
      setLocalError("Invalid or incomplete link. Please request a fresh link.");
      return;
    }

    let active = true;
    setActionChecking(true);
    setLocalError(null);
    clearAuthError();

    if (actionMode === "resetPassword") {
      verifyResetCode(oobCode)
        .then((resolvedEmail) => {
          if (!active) return;
          if (resolvedEmail) {
            setActionEmail(resolvedEmail);
            setEmail(resolvedEmail);
          }
        })
        .finally(() => {
          if (active) setActionChecking(false);
        });
    } else if (actionMode === "verifyEmail") {
      verifyEmailWithCode(oobCode)
        .then((ok) => {
          if (!active) return;
          if (ok) {
            setActionComplete("verifyEmail");
            showToast("Email verified", "success");
          }
        })
        .finally(() => {
          if (active) setActionChecking(false);
        });
    } else {
      setLocalError("Unsupported authentication action link.");
      setActionChecking(false);
    }

    return () => {
      active = false;
    };
    // Run when entering action mode or changing query params
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, actionParams.actionMode, actionParams.oobCode]);

  // Redirect authenticated, verified users cleanly into OVARA; show verify view if email is unverified
  useEffect(() => {
    if (!authReady) return;
    if (mode === "action") return;
    if (isAuthenticated && needsEmailVerification && mode !== "verify") {
      setMode("verify");
      return;
    }
    if (
      isAuthenticated &&
      !needsEmailVerification &&
      !successNotice &&
      !submitting &&
      mode !== "verify"
    ) {
      navigate(redirectTarget, { replace: true });
    }
  }, [authReady, isAuthenticated, needsEmailVerification, navigate, redirectTarget, successNotice, submitting, mode]);

  const switchMode = (nextMode: AuthViewMode) => {
    clearAuthError();
    setLocalError(null);
    setSuccessNotice(null);
    setResetSentTo(null);
    setVerificationResent(false);
    setActionComplete(null);
    setActionEmail(null);
    setTouched({});
    setShowPassword(false);
    setShowConfirmPassword(false);
    setMode(nextMode);

    const routeMap: Record<AuthViewMode, string> = {
      login: "/login",
      signup: "/signup",
      forgot: "/forgot-password",
      verify: "/login",
      action: "/auth/action",
    };
    const targetPath = routeMap[nextMode];
    if (location.pathname !== targetPath && nextMode !== "verify" && nextMode !== "action") {
      navigate(`${targetPath}${location.search}`, { replace: true });
    }
  };

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      errs.email = "Email address is required.";
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      errs.email = "Enter a valid email address.";
    }

    if (mode === "login") {
      if (!password) {
        errs.password = "Password is required.";
      }
    }

    if (mode === "signup" || (mode === "action" && actionParams.actionMode === "resetPassword")) {
      if (mode === "signup" && fullName.trim().length < 2) {
        errs.fullName = "Enter your full name (at least 2 characters).";
      }
      if (!password) {
        errs.password = "Create a password.";
      } else if (password.length < 8) {
        errs.password = "Password must be at least 8 characters.";
      }
      if (!confirmPassword) {
        errs.confirmPassword = "Confirm your password.";
      } else if (confirmPassword !== password) {
        errs.confirmPassword = "Passwords do not match.";
      }
    }

    return errs;
  }, [mode, actionParams.actionMode, fullName, email, password, confirmPassword]);

  const passwordStrength = useMemo(() => evaluatePasswordStrength(password), [password]);

  const scheduleRedirect = (message: string) => {
    setSuccessNotice(message);
    showToast(message, "success");
    redirectTimeoutRef.current = window.setTimeout(() => {
      navigate(redirectTarget, { replace: true });
    }, 550);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loading) return;

    setTouched({ email: true, password: true });
    clearAuthError();
    setLocalError(null);

    if (fieldErrors.email || fieldErrors.password) {
      setLocalError(fieldErrors.email || fieldErrors.password);
      return;
    }

    setSubmitting(true);
    try {
      const ok = await login({ email: email.trim(), password, rememberMe });
      if (!ok) return;

      const currentUser = auth.currentUser;
      if (currentUser && !currentUser.emailVerified) {
        setMode("verify");
        showToast("Please verify your email to unlock full sync.");
        return;
      }

      scheduleRedirect("Welcome back to OVARA");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loading) return;

    setTouched({
      fullName: true,
      email: true,
      password: true,
      confirmPassword: true,
    });
    clearAuthError();
    setLocalError(null);

    if (
      fieldErrors.fullName ||
      fieldErrors.email ||
      fieldErrors.password ||
      fieldErrors.confirmPassword
    ) {
      setLocalError(
        fieldErrors.fullName ||
          fieldErrors.email ||
          fieldErrors.password ||
          fieldErrors.confirmPassword
      );
      return;
    }

    setSubmitting(true);
    try {
      const cleanName = fullName.trim();
      const ok = await register({
        name: cleanName,
        email: email.trim(),
        password,
      });
      if (!ok) return;

      const currentUser = auth.currentUser;
      if (currentUser) {
        try {
          const storageKey = `ovara_profile_ext_v1:${currentUser.uid}`;
          if (!localStorage.getItem(storageKey)) {
            localStorage.setItem(
              storageKey,
              JSON.stringify({
                displayName: cleanName,
                username: cleanName.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 18) || "listener",
                bio: "Curating late-night drives, Bollywood classics, and trending mixes.",
                avatarUrl: currentUser.photoURL || "",
                favoriteArtists: [],
                preferredGenres: ["Bollywood", "Punjabi"],
                preferredLanguages: ["Hindi", "Punjabi"],
                followedArtists: [],
              })
            );
          }
        } catch {
          // Ignore storage limit errors cleanly
        }
      }

      if (currentUser && !currentUser.emailVerified) {
        setMode("verify");
        showToast("Account created! Verify your email to finish setup.", "success");
        return;
      }

      scheduleRedirect("Account created — welcome to OVARA");
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loading) return;

    setTouched({ email: true });
    clearAuthError();
    setLocalError(null);

    if (fieldErrors.email) {
      setLocalError(fieldErrors.email);
      return;
    }

    setSubmitting(true);
    try {
      const targetEmail = email.trim();
      const ok = await resetPassword(targetEmail);
      if (ok) {
        setResetSentTo(targetEmail);
        showToast("Password reset request processed", "success");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendResetLink = async () => {
    if (submitting || loading || !resetSentTo) return;
    clearAuthError();
    setLocalError(null);
    setSubmitting(true);
    try {
      const ok = await resetPassword(resetSentTo);
      if (ok) {
        showToast("Reset email sent again", "success");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmNewPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || loading) return;

    setTouched({ password: true, confirmPassword: true });
    clearAuthError();
    setLocalError(null);

    if (fieldErrors.password || fieldErrors.confirmPassword) {
      setLocalError(fieldErrors.password || fieldErrors.confirmPassword);
      return;
    }
    if (!actionParams.oobCode) {
      setLocalError("Missing reset code. Request a new password reset link.");
      return;
    }

    setSubmitting(true);
    try {
      const ok = await confirmNewPassword(actionParams.oobCode, password);
      if (ok) {
        setActionComplete("resetPassword");
        setPassword("");
        setConfirmPassword("");
        showToast("Password updated! You can sign in now.", "success");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleContinue = async () => {
    if (submitting || loading) return;
    clearAuthError();
    setLocalError(null);
    setSubmitting(true);
    try {
      const ok = await signInWithGoogle(rememberMe);
      if (ok) {
        scheduleRedirect("Signed in with Google");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerified = async () => {
    if (submitting || loading) return;
    clearAuthError();
    setLocalError(null);
    setSubmitting(true);
    try {
      const verified = await refreshVerificationStatus();
      if (verified) {
        scheduleRedirect("Email verified — welcome to OVARA");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (submitting || loading) return;
    clearAuthError();
    setLocalError(null);
    setSubmitting(true);
    try {
      const ok = await resendVerificationEmail();
      if (ok) {
        setVerificationResent(true);
        showToast("Verification email resent", "success");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const rawActiveError = localError || authError;
  const activeError = rawActiveError
    ? toRenderableText(rawActiveError, "Authentication failed. Please try again.")
    : null;
  const isBusy = submitting || loading;

  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-[#F5F5F5] dark:bg-[#080808] flex items-center justify-center">
        <OvaraLoader size="lg" />
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#F5F5F5] dark:bg-[#080808] text-[#111111] dark:text-white grid grid-cols-1 lg:grid-cols-12 overflow-x-hidden">
      {/* LEFT STAGE: Cinematic Animated OVARA Music Atmosphere (Desktop) */}
      <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative flex-col justify-between overflow-hidden bg-[#FAFAFA] dark:bg-[#080808] border-r border-black/[0.08] dark:border-white/[0.06] p-10 xl:p-14">
        {/* Background Atmospheric Gradients & Breathing Crimson Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_24%_28%,rgba(255,23,56,0.10),transparent_52%),radial-gradient(circle_at_80%_78%,rgba(229,9,43,0.08),transparent_48%)] dark:bg-[radial-gradient(circle_at_24%_28%,rgba(255,23,56,0.18),transparent_52%),radial-gradient(circle_at_80%_78%,rgba(229,9,43,0.14),transparent_48%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/4 left-1/4 w-[440px] h-[440px] rounded-full bg-[#FF1738]/10 dark:bg-[#FF1738]/12 blur-[110px] animate-ovara-breathe"
        />

        {/* Slowly Moving Sound-Wave SVG Patterns */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-64 overflow-hidden opacity-70"
        >
          <svg
            viewBox="0 0 1600 220"
            preserveAspectRatio="none"
            className="w-[200%] h-full animate-ovara-wave"
          >
            <path
              d="M0,110 C130,40 270,180 400,110 C530,40 670,180 800,110 C930,40 1070,180 1200,110 C1330,40 1470,180 1600,110"
              fill="none"
              stroke="rgba(255, 23, 56, 0.28)"
              strokeWidth="2"
            />
            <path
              d="M0,124 C150,185 250,45 400,124 C550,185 650,45 800,124 C950,185 1050,45 1200,124 C1350,185 1450,45 1600,124"
              fill="none"
              stroke="currentColor"
              className="text-black/[0.08] dark:text-white/[0.08]"
              strokeWidth="1.5"
            />
          </svg>
          <svg
            viewBox="0 0 1600 220"
            preserveAspectRatio="none"
            className="w-[200%] h-full -mt-64 animate-ovara-wave-slow"
          >
            <path
              d="M0,104 C180,150 240,65 400,104 C560,150 640,65 800,104 C960,150 1040,65 1200,104 C1360,150 1440,65 1600,104"
              fill="none"
              stroke="rgba(255, 23, 56, 0.14)"
              strokeWidth="1.25"
            />
          </svg>
        </div>

        {/* Floating Music Particles */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {AMBIENT_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              className="absolute animate-ovara-particle"
              style={{
                left: p.left,
                bottom: p.bottom,
                animationDelay: p.delay,
                animationDuration: p.duration,
              }}
            >
              {p.icon ? (
                <Music className={`${p.size} text-[#FF1738]/45`} />
              ) : (
                <span className={`block rounded-full bg-black/20 dark:bg-white/35 ${p.size}`} />
              )}
            </span>
          ))}
        </div>

        {/* Top Bar on Visual Stage */}
        <div className="relative z-10 flex items-center justify-between gap-4">
          <Link to="/" aria-label="OVARA Home" className="inline-flex items-center">
            <OvaraLogo size="lg" />
          </Link>

          <Link
            to="/"
            className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-black/[0.04] hover:bg-black/[0.09] dark:bg-white/[0.05] dark:hover:bg-white/[0.1] border border-black/[0.08] dark:border-white/[0.08] text-xs font-medium text-[#333333] hover:text-[#111111] dark:text-[#D4D4D4] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Music</span>
          </Link>
        </div>

        {/* Centerpiece Minimal Animated OVARA Stage */}
        <div className="relative z-10 my-auto py-10 max-w-lg space-y-7">
          {/* Animated OVARA Equalizer Ring */}
          <div className="relative w-28 h-28 rounded-full bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] flex items-center justify-center shadow-[0_12px_40px_rgba(255,23,56,0.14)] dark:shadow-[0_0_50px_rgba(255,23,56,0.22)]">
            <div
              aria-hidden="true"
              className="absolute -inset-2 rounded-full border border-[#FF1738]/25 animate-ovara-breathe"
            />
            <OvaraLoader size="lg" />
          </div>

          <div className="space-y-3">
            <p className="font-brand text-xs font-bold uppercase tracking-[0.26em] text-[#FF1738]">
              MUSIC WITHOUT LIMITS
            </p>
            <h2 className="font-display text-4xl xl:text-5xl font-bold tracking-tight text-[#111111] dark:text-white leading-[1.08] text-balance">
              Every rhythm, seamlessly in tune with you.
            </h2>
            <p className="text-base text-[#555555] dark:text-[#A1A1A1] leading-relaxed max-w-md">
              Stream trending Indian hits, curate personal playlists, and experience intelligent AI DJ mixes built around your taste.
            </p>
          </div>
        </div>

        {/* Bottom Subtle Audio Waveform Visualizer */}
        <div className="relative z-10 flex items-end justify-between gap-6 pt-6 border-t border-black/[0.08] dark:border-white/[0.07]">
          <div className="flex items-end gap-1.5 h-9" aria-hidden="true">
            {VISUALIZER_BARS.map((bar, idx) => (
              <span
                key={idx}
                className="w-1 rounded-full bg-gradient-to-t from-[#FF1738] to-[#111111]/60 dark:to-white/80 animate-ovara-bar"
                style={{
                  height: bar.height,
                  animationDelay: bar.delay,
                }}
              />
            ))}
          </div>
          <p className="text-xs text-[#666666] dark:text-[#A1A1A1] tracking-wide whitespace-nowrap">
            Synced playlists · Liked tracks · Listening history
          </p>
        </div>
      </aside>

      {/* RIGHT STAGE: Responsive Authentication Experience */}
      <main className="lg:col-span-6 xl:col-span-5 relative flex flex-col justify-between min-h-screen bg-[#F5F5F5] dark:bg-[#080808] px-4 py-6 sm:px-8 sm:py-8 lg:px-10 xl:px-14">
        {/* Subtle Mobile Atmospheric Glow */}
        <div
          aria-hidden="true"
          className="lg:hidden pointer-events-none absolute top-0 inset-x-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(255,23,56,0.12),transparent_70%)] dark:bg-[radial-gradient(ellipse_at_top,rgba(255,23,56,0.2),transparent_70%)]"
        />

        {/* Mobile Compact Brand Header */}
        <header className="lg:hidden relative z-10 flex items-center justify-between gap-3 pb-6">
          <Link to="/" aria-label="OVARA Home" className="flex flex-col gap-1">
            <OvaraLogo size="sm" />
            <span className="font-brand text-[10px] font-bold uppercase tracking-[0.22em] text-[#FF1738]">
              MUSIC WITHOUT LIMITS
            </span>
          </Link>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] rounded-xl bg-white dark:bg-[#141414] border border-black/[0.09] dark:border-white/[0.08] text-xs font-medium text-[#333333] hover:text-[#111111] dark:text-[#D4D4D4] dark:hover:text-white shadow-xs dark:shadow-none whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Explore</span>
          </Link>
        </header>

        {/* Centered Auth Container */}
        <div className="relative z-10 my-auto w-full max-w-[448px] mx-auto">
          <div className="rounded-3xl bg-white dark:bg-[#141414] border border-black/[0.09] dark:border-white/[0.08] p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.08)] dark:shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
            <AnimatePresence mode="wait">
              {/* ==================== LOGIN VIEW ==================== */}
              {mode === "login" && (
                <motion.div
                  key="auth-login"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
                        Welcome Back
                      </h1>
                      <PlayingWaveform className="mb-0.5" />
                    </div>
                    <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">Your music is waiting.</p>
                  </div>

                  {successNotice && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="flex items-center gap-2.5 p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-sm text-emerald-700 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{successNotice}</span>
                    </motion.div>
                  )}

                  {activeError && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      role="alert"
                      className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 dark:border-[#FF1738]/35 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                    >
                      <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                      <span>{activeError}</span>
                    </motion.div>
                  )}

                  <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                    {/* Email */}
                    <div className="space-y-1.5">
                      <label htmlFor="login-email" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Email Address
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.email && fieldErrors.email
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <Mail className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="login-email"
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                          placeholder="you@example.com"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                      </div>
                      {touched.email && fieldErrors.email && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.email}</p>
                      )}
                    </div>

                    {/* Password */}
                    <div className="space-y-1.5">
                      <label htmlFor="login-password" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Password
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.password && fieldErrors.password
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <Lock className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="login-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                          placeholder="Enter your password"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#8E8E8E] hover:text-[#111111] dark:hover:text-white transition-colors"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {touched.password && fieldErrors.password && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.password}</p>
                      )}
                    </div>

                    {/* Remember Me + Forgot Password */}
                    <div className="flex items-center justify-between gap-3 pt-0.5">
                      <label className="inline-flex items-center gap-2.5 min-h-[40px] cursor-pointer select-none">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                            rememberMe
                              ? "bg-[#FF1738] border-[#FF1738]"
                              : "bg-[#F5F5F5] dark:bg-[#0D0D0D] border-black/25 dark:border-white/25"
                          }`}
                        >
                          {rememberMe && <Check className="w-3 h-3 text-white stroke-[3]" />}
                        </span>
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="sr-only"
                        />
                        <span className="text-xs text-[#4A4A4A] dark:text-[#CFCFCF]">Remember me</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => switchMode("forgot")}
                        className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF1738] transition-colors min-h-[40px] px-1 whitespace-nowrap"
                      >
                        Forgot Password?
                      </button>
                    </div>

                    {/* Submit */}
                    <motion.button
                      type="submit"
                      disabled={isBusy}
                      whileTap={{ scale: 0.985 }}
                      className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_8px_28px_rgba(255,23,56,0.3)]"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Signing in...</span>
                        </>
                      ) : (
                        <>
                          <span>Sign In</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </motion.button>
                  </form>

                  {/* Divider */}
                  <div className="relative flex items-center justify-center">
                    <div className="w-full border-t border-black/[0.09] dark:border-white/[0.08]" />
                    <span className="px-3 bg-white dark:bg-[#141414] text-[11px] uppercase tracking-[0.14em] text-[#888888] dark:text-[#737373] whitespace-nowrap">
                      or
                    </span>
                  </div>

                  {/* Google Sign In */}
                  <motion.button
                    type="button"
                    onClick={handleGoogleContinue}
                    disabled={isBusy}
                    whileTap={{ scale: 0.985 }}
                    className="w-full min-h-[48px] rounded-xl bg-[#111111] hover:bg-[#2A2A2A] dark:bg-white dark:hover:bg-white/90 disabled:opacity-60 disabled:cursor-not-allowed text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors"
                  >
                    <GoogleMark />
                    <span>Continue with Google</span>
                  </motion.button>

                  {/* Switch to Sign Up */}
                  <p className="text-center text-xs sm:text-sm text-[#666666] dark:text-[#A1A1A1] pt-1">
                    Don&apos;t have an account?{" "}
                    <button
                      type="button"
                      onClick={() => switchMode("signup")}
                      className="font-semibold text-[#111111] dark:text-white hover:text-[#FF1738] transition-colors"
                    >
                      Create Account
                    </button>
                  </p>
                </motion.div>
              )}

              {/* ==================== SIGN UP VIEW ==================== */}
              {mode === "signup" && (
                <motion.div
                  key="auth-signup"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
                        Join OVARA
                      </h1>
                      <PlayingWaveform className="mb-0.5" />
                    </div>
                    <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">Discover music without limits.</p>
                  </div>

                  {successNotice && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="flex items-center gap-2.5 p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-sm text-emerald-700 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{successNotice}</span>
                    </motion.div>
                  )}

                  {activeError && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      role="alert"
                      className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 dark:border-[#FF1738]/35 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                    >
                      <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p>{activeError}</p>
                        {/already exists/i.test(activeError) && (
                          <button
                            type="button"
                            onClick={() => switchMode("login")}
                            className="text-xs font-semibold text-[#FF1738] hover:underline"
                          >
                            Sign in with this email instead
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}

                  <form onSubmit={handleSignupSubmit} noValidate className="space-y-3.5">
                    {/* Full Name */}
                    <div className="space-y-1.5">
                      <label htmlFor="signup-name" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Full Name
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.fullName && fieldErrors.fullName
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <User className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="signup-name"
                          type="text"
                          autoComplete="name"
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, fullName: true }))}
                          placeholder="Your full name"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                      </div>
                      {touched.fullName && fieldErrors.fullName && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.fullName}</p>
                      )}
                    </div>

                    {/* Email */}
                    <div className="space-y-1.5">
                      <label htmlFor="signup-email" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Email Address
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.email && fieldErrors.email
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <Mail className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="signup-email"
                          type="email"
                          autoComplete="email"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                          placeholder="you@example.com"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                      </div>
                      {touched.email && fieldErrors.email && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.email}</p>
                      )}
                    </div>

                    {/* Password */}
                    <div className="space-y-1.5">
                      <label htmlFor="signup-password" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Password
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.password && fieldErrors.password
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <Lock className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="signup-password"
                          type={showPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                          placeholder="Minimum 8 characters"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#8E8E8E] hover:text-[#111111] dark:hover:text-white transition-colors"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>

                      {password.length > 0 && (
                        <div className="flex items-center justify-between gap-3 pt-0.5">
                          <div className="flex-1 grid grid-cols-4 gap-1 h-1">
                            {[1, 2, 3, 4].map((step) => (
                              <span
                                key={step}
                                className={`rounded-full transition-colors ${
                                  passwordStrength.score >= step
                                    ? passwordStrength.score === 1
                                      ? "bg-[#FF1738]"
                                      : passwordStrength.score === 2
                                      ? "bg-amber-400"
                                      : "bg-emerald-500 dark:bg-emerald-400"
                                    : "bg-black/[0.1] dark:bg-white/[0.1]"
                                }`}
                              />
                            ))}
                          </div>
                          <span className="text-[11px] text-[#666666] dark:text-[#A1A1A1] whitespace-nowrap">
                            {passwordStrength.label}
                          </span>
                        </div>
                      )}

                      {touched.password && fieldErrors.password && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.password}</p>
                      )}
                    </div>

                    {/* Confirm Password */}
                    <div className="space-y-1.5">
                      <label htmlFor="signup-confirm" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                        Confirm Password
                      </label>
                      <div
                        className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                          touched.confirmPassword && fieldErrors.confirmPassword
                            ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                            : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                        }`}
                      >
                        <Lock className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                        <input
                          id="signup-confirm"
                          type={showConfirmPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => {
                            setConfirmPassword(e.target.value);
                            if (localError || authError) {
                              setLocalError(null);
                              clearAuthError();
                            }
                          }}
                          onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                          placeholder="Re-enter your password"
                          required
                          className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword((v) => !v)}
                          aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                          className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#8E8E8E] hover:text-[#111111] dark:hover:text-white transition-colors"
                        >
                          {showConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {touched.confirmPassword && fieldErrors.confirmPassword && (
                        <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.confirmPassword}</p>
                      )}
                    </div>

                    {/* Submit */}
                    <motion.button
                      type="submit"
                      disabled={isBusy}
                      whileTap={{ scale: 0.985 }}
                      className="w-full min-h-[48px] mt-1 rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_8px_28px_rgba(255,23,56,0.3)]"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating account...</span>
                        </>
                      ) : (
                        <>
                          <span>Create Account</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </motion.button>
                  </form>

                  {/* Divider */}
                  <div className="relative flex items-center justify-center">
                    <div className="w-full border-t border-black/[0.09] dark:border-white/[0.08]" />
                    <span className="px-3 bg-white dark:bg-[#141414] text-[11px] uppercase tracking-[0.14em] text-[#888888] dark:text-[#737373] whitespace-nowrap">
                      or
                    </span>
                  </div>

                  {/* Google Sign Up */}
                  <motion.button
                    type="button"
                    onClick={handleGoogleContinue}
                    disabled={isBusy}
                    whileTap={{ scale: 0.985 }}
                    className="w-full min-h-[48px] rounded-xl bg-[#111111] hover:bg-[#2A2A2A] dark:bg-white dark:hover:bg-white/90 disabled:opacity-60 disabled:cursor-not-allowed text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors"
                  >
                    <GoogleMark />
                    <span>Sign up with Google</span>
                  </motion.button>

                  {/* Switch to Login */}
                  <p className="text-center text-xs sm:text-sm text-[#666666] dark:text-[#A1A1A1] pt-1">
                    Already have an account?{" "}
                    <button
                      type="button"
                      onClick={() => switchMode("login")}
                      className="font-semibold text-[#111111] dark:text-white hover:text-[#FF1738] transition-colors"
                    >
                      Sign In
                    </button>
                  </p>
                </motion.div>
              )}

              {/* ==================== FORGOT PASSWORD VIEW ==================== */}
              {mode === "forgot" && (
                <motion.div
                  key="auth-forgot"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
                        Reset Password
                      </h1>
                      <PlayingWaveform className="mb-0.5" />
                    </div>
                    <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">
                      Enter your email address and we will send you a password reset link.
                    </p>
                  </div>

                  {activeError && (
                    <motion.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      role="alert"
                      className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 dark:border-[#FF1738]/35 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                    >
                      <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                      <span>{activeError}</span>
                    </motion.div>
                  )}

                  {resetSentTo ? (
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2.5">
                        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Reset request submitted</span>
                        </div>
                        <p className="text-xs sm:text-sm text-[#4A4A4A] dark:text-[#CFCFCF] leading-relaxed">
                          If an Email &amp; Password account exists for{" "}
                          <strong className="text-[#111111] dark:text-white">{resetSentTo}</strong>, a reset link from{" "}
                          <span className="font-mono text-[11px]">noreply@gen-lang-client-0588448884.firebaseapp.com</span>{" "}
                          will arrive within 1–2 minutes.
                        </p>
                        <ul className="text-xs text-[#555555] dark:text-[#B0B0B0] space-y-1 list-disc pl-4">
                          <li>Check your <strong>Spam / Junk</strong> and <strong>Promotions</strong> folders.</li>
                          <li>
                            If you originally signed in with <strong>Google</strong> and never set a password, Firebase will not send a reset mail — sign in with Google below and add a password under <strong>Profile → Account Settings</strong>.
                          </li>
                        </ul>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="button"
                          onClick={handleResendResetLink}
                          disabled={isBusy}
                          className="flex-1 min-h-[44px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                          <span>Resend Link</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setResetSentTo(null)}
                          className="px-4 min-h-[44px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-xs sm:text-sm font-medium dark:text-white transition-colors"
                        >
                          Change Email
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={handleGoogleContinue}
                        disabled={isBusy}
                        className="w-full min-h-[46px] rounded-xl bg-[#111111] hover:bg-[#2A2A2A] dark:bg-white dark:hover:bg-white/90 disabled:opacity-60 text-white dark:text-[#0D0D0D] text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors"
                      >
                        <GoogleMark />
                        <span>Continue with Google Instead</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => switchMode("login")}
                        className="w-full min-h-[40px] text-xs font-medium text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Sign In</span>
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleForgotSubmit} noValidate className="space-y-4">
                      <div className="space-y-1.5">
                        <label htmlFor="forgot-email" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                          Email Address
                        </label>
                        <div
                          className={`flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border transition-all duration-200 ${
                            touched.email && fieldErrors.email
                              ? "border-[#FF1738] ring-2 ring-[#FF1738]/20"
                              : "border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20"
                          }`}
                        >
                          <Mail className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                          <input
                            id="forgot-email"
                            type="email"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              if (localError || authError) {
                                setLocalError(null);
                                clearAuthError();
                              }
                            }}
                            onBlur={() => setTouched((p) => ({ ...p, email: true }))}
                            placeholder="you@example.com"
                            required
                            className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white placeholder:text-[#888888] dark:placeholder:text-[#737373] focus:outline-none"
                          />
                        </div>
                        {touched.email && fieldErrors.email && (
                          <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.email}</p>
                        )}
                      </div>

                      <motion.button
                        type="submit"
                        disabled={isBusy}
                        whileTap={{ scale: 0.985 }}
                        className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-[0_8px_28px_rgba(255,23,56,0.3)]"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Sending link...</span>
                          </>
                        ) : (
                          <span>Send Reset Link</span>
                        )}
                      </motion.button>

                      <button
                        type="button"
                        onClick={handleGoogleContinue}
                        disabled={isBusy}
                        className="w-full min-h-[44px] rounded-xl bg-[#111111] hover:bg-[#2A2A2A] dark:bg-white dark:hover:bg-white/90 disabled:opacity-60 text-white dark:text-[#0D0D0D] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <GoogleMark />
                        <span>Signed up with Google? Continue with Google</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => switchMode("login")}
                        className="w-full min-h-[44px] rounded-xl bg-black/[0.05] hover:bg-black/[0.1] dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-xs sm:text-sm font-medium text-[#4A4A4A] hover:text-[#111111] dark:text-[#CFCFCF] dark:hover:text-white inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back to Sign In</span>
                      </button>
                    </form>
                  )}
                </motion.div>
              )}

              {/* ==================== EMAIL VERIFICATION VIEW ==================== */}
              {mode === "verify" && (
                <motion.div
                  key="auth-verify"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
                        Verify Your Email
                      </h1>
                      <PlayingWaveform className="mb-0.5" />
                    </div>
                    <p className="text-sm text-[#666666] dark:text-[#A1A1A1] leading-relaxed">
                      We sent a verification link to{" "}
                      <strong className="text-[#111111] dark:text-white">
                        {firebaseUser?.email || email || "your inbox"}
                      </strong>
                      . Confirm your email to unlock cloud library sync across devices.
                    </p>
                  </div>

                  {verificationResent && (
                    <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs sm:text-sm text-emerald-700 dark:text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>A fresh verification link was sent to your inbox.</span>
                    </div>
                  )}

                  {activeError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 dark:border-[#FF1738]/35 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                    >
                      <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                      <span>{activeError}</span>
                    </div>
                  )}

                  <div className="space-y-3">
                    <motion.button
                      type="button"
                      onClick={handleCheckVerified}
                      disabled={isBusy}
                      whileTap={{ scale: 0.985 }}
                      className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>I&apos;ve Verified — Continue</span>
                    </motion.button>

                    <button
                      type="button"
                      onClick={handleResendVerification}
                      disabled={isBusy}
                      className="w-full min-h-[44px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] disabled:opacity-60 dark:text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>Resend Verification Email</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const isProtectedRedirect = /^\/(profile|settings|library|liked)(\/|\?|$)/i.test(
                          redirectTarget
                        );
                        navigate(isProtectedRedirect ? "/" : redirectTarget, { replace: true });
                      }}
                      className="w-full min-h-[40px] text-xs font-medium text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white transition-colors"
                    >
                      Continue browsing OVARA for now
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        switchMode("login");
                      }}
                      className="w-full min-h-[36px] text-xs font-medium text-[#D91028] dark:text-[#FF4D64] hover:text-[#FF1738] transition-colors"
                    >
                      Sign out &amp; use a different account
                    </button>
                  </div>
                </motion.div>
              )}

              {/* ==================== EMAIL ACTION HANDLER (/auth/action) ==================== */}
              {mode === "action" && (
                <motion.div
                  key="auth-action"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-6"
                >
                  {actionChecking ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-4 text-center">
                      <OvaraLoader size="md" />
                      <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">
                        Verifying your link...
                      </p>
                    </div>
                  ) : actionComplete === "verifyEmail" ? (
                    <div className="space-y-5">
                      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Email verified</span>
                        </div>
                        <p className="text-xs sm:text-sm text-[#4A4A4A] dark:text-[#CFCFCF]">
                          Your email address has been confirmed and cloud library sync is now enabled.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(redirectTarget, { replace: true })}
                        className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-sm font-semibold transition-colors"
                      >
                        Continue to OVARA
                      </button>
                    </div>
                  ) : actionComplete === "resetPassword" ? (
                    <div className="space-y-5">
                      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 space-y-2">
                        <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold text-sm">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>Password updated</span>
                        </div>
                        <p className="text-xs sm:text-sm text-[#4A4A4A] dark:text-[#CFCFCF]">
                          Your password has been reset. You can now sign in with your new password.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => switchMode("login")}
                        className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-sm font-semibold transition-colors"
                      >
                        Sign In with New Password
                      </button>
                    </div>
                  ) : actionParams.actionMode === "resetPassword" && actionEmail ? (
                    <>
                      <div className="space-y-1.5">
                        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
                          Set New Password
                        </h1>
                        <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">
                          Create a new password for{" "}
                          <strong className="text-[#111111] dark:text-white">{actionEmail}</strong>.
                        </p>
                      </div>

                      {activeError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 dark:border-[#FF1738]/35 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                        >
                          <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                          <span>{activeError}</span>
                        </div>
                      )}

                      <form onSubmit={handleConfirmNewPasswordSubmit} noValidate className="space-y-4">
                        <div className="space-y-1.5">
                          <label htmlFor="action-password" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                            New Password
                          </label>
                          <div className="flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20">
                            <Lock className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                            <input
                              id="action-password"
                              type={showPassword ? "text" : "password"}
                              autoComplete="new-password"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              onBlur={() => setTouched((p) => ({ ...p, password: true }))}
                              placeholder="Minimum 8 characters"
                              required
                              className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((v) => !v)}
                              aria-label={showPassword ? "Hide password" : "Show password"}
                              className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#8E8E8E]"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                          {touched.password && fieldErrors.password && (
                            <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.password}</p>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <label htmlFor="action-confirm-password" className="block text-xs font-medium text-[#4A4A4A] dark:text-[#CFCFCF]">
                            Confirm New Password
                          </label>
                          <div className="flex items-center gap-3 min-h-[48px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#0D0D0D] border border-black/[0.1] dark:border-white/[0.1] focus-within:border-[#FF1738] focus-within:ring-2 focus-within:ring-[#FF1738]/20">
                            <Lock className="w-4 h-4 text-[#666666] dark:text-[#8E8E8E] shrink-0" />
                            <input
                              id="action-confirm-password"
                              type={showConfirmPassword ? "text" : "password"}
                              autoComplete="new-password"
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              onBlur={() => setTouched((p) => ({ ...p, confirmPassword: true }))}
                              placeholder="Re-enter new password"
                              required
                              className="w-full bg-transparent text-sm sm:text-[15px] text-[#111111] dark:text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword((v) => !v)}
                              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                              className="w-9 h-9 -mr-1.5 flex items-center justify-center rounded-lg text-[#666666] dark:text-[#8E8E8E]"
                            >
                              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                          {touched.confirmPassword && fieldErrors.confirmPassword && (
                            <p className="text-xs text-[#D91028] dark:text-[#FF4D64]">{fieldErrors.confirmPassword}</p>
                          )}
                        </div>

                        <button
                          type="submit"
                          disabled={isBusy}
                          className="w-full min-h-[48px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                        >
                          {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Save New Password</span>}
                        </button>
                      </form>
                    </>
                  ) : (
                    <div className="space-y-5">
                      <h1 className="font-display text-2xl font-bold text-[#111111] dark:text-white">
                        Link Expired or Invalid
                      </h1>
                      {activeError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF2F4] dark:bg-[#220C10] border border-[#FF1738]/40 text-xs sm:text-sm text-[#111111] dark:text-white/90"
                        >
                          <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
                          <span>{activeError}</span>
                        </div>
                      )}
                      <div className="flex flex-col gap-2.5">
                        <button
                          type="button"
                          onClick={() => switchMode("forgot")}
                          className="w-full min-h-[46px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-sm font-semibold transition-colors"
                        >
                          Request a New Reset Link
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode("login")}
                          className="w-full min-h-[44px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-sm font-medium text-[#111111] dark:text-white transition-colors"
                        >
                          Back to Sign In
                        </button>
                      </div>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Quiet Footer */}
        <footer className="relative z-10 pt-6 text-center text-xs text-[#666666] dark:text-[#737373]">
          OVARA · MUSIC WITHOUT LIMITS
        </footer>
      </main>
    </div>
  );
}
