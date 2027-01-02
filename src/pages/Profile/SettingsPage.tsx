import { useState } from "react";
import { Link } from "react-router-dom";
import { Cloud, Lightbulb, Loader2, Moon, ShieldAlert, Sliders, Smartphone, Sun, User, Vibrate } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { syncCatalogToFirestore } from "../../services/firestoreSync";
import { isHapticsEnabled, setHapticsEnabled, triggerHaptic } from "../../utils/haptics";
import {
  getSavedMotionPermission,
  isDeviceMotionSupported,
  isSecureMotionContext,
  requestDeviceMotionPermission,
  requiresDeviceMotionPermission,
  SHAKE_SENSITIVITY_PRESETS,
  type MotionPermissionState,
} from "../../utils/shakeDetector";
import { PWAInstallCard } from "../../components/pwa/PWAInstallButton";
import type { ShakeSensitivity, ThemeMode } from "../../types/music";

export function SettingsPage() {
  const { settings, updateSettings, user, firebaseUser, isFirebaseAdmin, signInWithGoogle } = useAuth();
  const { showToast } = useToast();

  const [syncing, setSyncing] = useState(false);
  const [hapticsOn, setHapticsOn] = useState<boolean>(() => isHapticsEnabled());
  const motionSupported = isDeviceMotionSupported();
  const secureMotionContext = isSecureMotionContext();
  const needsIosPermission = requiresDeviceMotionPermission();
  const [motionPermission, setMotionPermission] = useState<MotionPermissionState>(() =>
    getSavedMotionPermission()
  );
  const [requestingMotionPerm, setRequestingMotionPerm] = useState(false);

  const shakeToCloseEnabled =
    Boolean(settings.shakeToClose) &&
    motionSupported &&
    secureMotionContext &&
    motionPermission !== "denied";

  const handleToggleHaptics = () => {
    const next = !hapticsOn;
    setHapticsOn(next);
    setHapticsEnabled(next);
    if (next) triggerHaptic("toggle");
    showToast(next ? "Vibrate mode enabled" : "Vibrate mode disabled");
  };

  const handleEnableShakeWithPermission = async () => {
    if (!motionSupported) {
      showToast("Motion sensors are not supported in this browser.", "error");
      return;
    }
    if (!secureMotionContext) {
      showToast("Motion detection requires a secure HTTPS connection.", "error");
      return;
    }

    if (needsIosPermission) {
      setRequestingMotionPerm(true);
      try {
        const perm = await requestDeviceMotionPermission();
        setMotionPermission(perm);
        if (perm === "granted") {
          updateSettings({ shakeToClose: true });
          triggerHaptic("toggle");
          showToast("Shake to quit playback enabled", "success");
        } else {
          updateSettings({ shakeToClose: false });
          showToast("Motion access denied. Check Safari permissions to use Shake to Quit.", "error");
        }
      } finally {
        setRequestingMotionPerm(false);
      }
      return;
    }

    updateSettings({ shakeToClose: true });
    triggerHaptic("toggle");
    showToast("Shake to quit playback enabled", "success");
  };

  const handleToggleShakeToClose = () => {
    if (shakeToCloseEnabled) {
      updateSettings({ shakeToClose: false });
      showToast("Shake to quit playback disabled");
      return;
    }

    if (!motionSupported) {
      showToast("Motion detection is not supported in this browser.", "error");
      return;
    }
    if (!secureMotionContext) {
      showToast("Motion detection requires a secure HTTPS connection.", "error");
      return;
    }

    if (needsIosPermission) {
      if (motionPermission === "denied") {
        showToast("Motion access is currently blocked. Tap Enable Shake below after allowing motion access.", "error");
        return;
      }
      void handleEnableShakeWithPermission();
      return;
    }

    updateSettings({ shakeToClose: true });
    triggerHaptic("toggle");
    showToast("Shake to quit playback enabled", "success");
  };

  const activeTheme: ThemeMode = settings.theme === "light" ? "light" : "dark";

  const handleThemeChange = (mode: ThemeMode) => {
    if (mode === activeTheme) return;
    updateSettings({ theme: mode });
    showToast(mode === "light" ? "Light Mode enabled" : "Dark Mode enabled");
  };

  const handleCloudSync = async () => {
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    if (!isFirebaseAdmin) {
      showToast("Your library is synced across your signed-in devices.", "success");
      return;
    }
    setSyncing(true);
    try {
      await syncCatalogToFirestore(firebaseUser.uid);
      showToast("Library & catalog synced", "success");
    } catch {
      showToast("Could not sync right now. Please try again later.", "error");
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-8 max-w-3xl">
      <div>
        <h1 className="font-display text-3xl font-bold text-[#111111] dark:text-white tracking-tight">
          Settings
        </h1>
        <p className="text-sm text-[#666666] dark:text-[#A0A0A0] mt-1">
          Manage your appearance, playback preferences, and account sync.
        </p>
      </div>

      {/* Appearance */}
      <section className="rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] p-6 space-y-5 shadow-[var(--ovara-shadow-soft)]">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Lightbulb
              className={`w-5 h-5 transition-colors ${
                activeTheme === "light" ? "text-[#FF1738] fill-[#FF1738]/15" : "text-[#FF1738]"
              }`}
            />
            <div>
              <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">
                Appearance
              </h2>
              <p className="text-xs text-[#666666] dark:text-[#A0A0A0] mt-0.5">
                Switch between OVARA Dark Mode and Light Mode instantly.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleThemeChange(activeTheme === "light" ? "dark" : "light")}
            aria-label={activeTheme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"}
            title={activeTheme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"}
            className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
              activeTheme === "light"
                ? "bg-[#F5F5F5] border-black/[0.09] text-[#111111] hover:bg-black/[0.06]"
                : "bg-[#111111] border-white/[0.12] text-white hover:bg-white/[0.08]"
            }`}
          >
            {activeTheme === "light" ? (
              <Sun className="w-5 h-5 text-[#FF1738]" />
            ) : (
              <Moon className="w-5 h-5 text-white" />
            )}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Theme selection">
          <button
            type="button"
            role="radio"
            aria-checked={activeTheme === "dark"}
            onClick={() => handleThemeChange("dark")}
            className={`group flex items-center gap-3.5 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
              activeTheme === "dark"
                ? "border-[#FF1738] bg-[#111111] ring-1 ring-[#FF1738]/40"
                : "border-black/[0.09] bg-[#F5F5F5] hover:bg-[#EFEFEF] dark:border-white/[0.10] dark:bg-[#111111]"
            }`}
          >
            <div className="w-12 h-10 rounded-xl bg-[#080808] border border-white/[0.12] flex flex-col justify-center gap-1 px-2 shrink-0">
              <div className="h-1.5 w-5 rounded-full bg-[#FF1738]" />
              <div className="h-1.5 w-8 rounded-full bg-white/80" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <Moon
                  className={`w-3.5 h-3.5 ${
                    activeTheme === "dark" ? "text-[#FF1738]" : "text-[#666666]"
                  }`}
                />
                <span
                  className={`text-sm font-semibold ${
                    activeTheme === "dark" ? "text-white" : "text-[#111111]"
                  }`}
                >
                  Dark Mode
                </span>
              </div>
              <p
                className={`text-xs mt-0.5 ${
                  activeTheme === "dark" ? "text-[#A0A0A0]" : "text-[#666666]"
                }`}
              >
                Deep obsidian studio
              </p>
            </div>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={activeTheme === "light"}
            onClick={() => handleThemeChange("light")}
            className={`group flex items-center gap-3.5 p-4 rounded-2xl border text-left transition-all cursor-pointer ${
              activeTheme === "light"
                ? "border-[#FF1738] bg-white ring-1 ring-[#FF1738]/35 shadow-sm"
                : "border-white/[0.10] bg-[#111111] hover:bg-[#1E1E1E]"
            }`}
          >
            <div className="w-12 h-10 rounded-xl bg-[#F5F5F5] border border-black/[0.10] flex flex-col justify-center gap-1 px-2 shrink-0">
              <div className="h-1.5 w-5 rounded-full bg-[#FF1738]" />
              <div className="h-1.5 w-8 rounded-full bg-[#111111]/80" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <Sun
                  className={`w-3.5 h-3.5 ${
                    activeTheme === "light" ? "text-[#FF1738]" : "text-[#A0A0A0]"
                  }`}
                />
                <span
                  className={`text-sm font-semibold ${
                    activeTheme === "light" ? "text-[#111111]" : "text-white"
                  }`}
                >
                  Light Mode
                </span>
              </div>
              <p
                className={`text-xs mt-0.5 ${
                  activeTheme === "light" ? "text-[#666666]" : "text-[#A0A0A0]"
                }`}
              >
                Clean gallery minimalism
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Playback Preferences */}
      <section className="rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] p-6 space-y-6 shadow-[var(--ovara-shadow-soft)]">
        <div className="flex items-center gap-2.5">
          <Sliders className="w-5 h-5 text-[#FF1738]" />
          <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">
            Playback
          </h2>
        </div>

        <div className="space-y-2.5">
          <p className="text-sm font-medium text-[#111111] dark:text-white">Audio Quality</p>
          <div className="grid grid-cols-3 gap-2">
            {(["standard", "high", "lossless"] as const).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  updateSettings({ audioQuality: q });
                  showToast(`Audio quality set to ${q}`);
                }}
                className={`min-h-[42px] rounded-xl text-sm font-medium capitalize border transition-colors cursor-pointer ${
                  settings.audioQuality === q
                    ? "bg-[#FF1738] border-[#FF1738] text-white"
                    : "bg-[#F5F5F5] dark:bg-[#111111] border-black/[0.09] dark:border-white/[0.10] text-[#666666] dark:text-[#A0A0A0] hover:text-[#111111] dark:hover:text-white"
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="crossfade-range" className="text-sm font-medium text-[#111111] dark:text-white">
              Track Fade Transition
            </label>
            <span className="text-xs text-[#666666] dark:text-[#A0A0A0] tabular-nums">
              {settings.crossfadeSeconds}s
            </span>
          </div>
          <input
            id="crossfade-range"
            type="range"
            min={0}
            max={8}
            step={1}
            value={settings.crossfadeSeconds}
            onChange={(e) => updateSettings({ crossfadeSeconds: Number(e.target.value) })}
            className="ovara-range w-full"
            style={{
              background: `linear-gradient(to right, #FF1738 ${(settings.crossfadeSeconds / 8) * 100}%, var(--ovara-track-bg) ${(settings.crossfadeSeconds / 8) * 100}%)`,
              height: "4px",
              borderRadius: "9999px",
            }}
          />
        </div>

        <div className="flex items-center justify-between gap-4 pt-3 border-t border-black/[0.07] dark:border-white/[0.08]">
          <div>
            <p className="text-sm font-medium text-[#111111] dark:text-white">
              Autoplay similar tracks
            </p>
            <p className="text-xs text-[#666666] dark:text-[#A0A0A0] mt-0.5">
              Keep music playing when your queue ends.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoplaySimilar}
            onClick={() => updateSettings({ autoplaySimilar: !settings.autoplaySimilar })}
            className={`w-12 h-7 rounded-full transition-colors relative shrink-0 cursor-pointer ${
              settings.autoplaySimilar ? "bg-[#FF1738]" : "bg-black/[0.15] dark:bg-white/[0.18]"
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                settings.autoplaySimilar ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pt-3 border-t border-black/[0.07] dark:border-white/[0.08]">
          <div className="flex items-start gap-2.5">
            <Vibrate className="w-4 h-4 text-[#FF1738] mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-[#111111] dark:text-white">
                Vibrate mode
              </p>
              <p className="text-xs text-[#666666] dark:text-[#A0A0A0] mt-0.5">
                Subtle vibration on play/pause and when swiping to change songs on mobile.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={hapticsOn}
            onClick={handleToggleHaptics}
            className={`w-12 h-7 rounded-full transition-colors relative shrink-0 cursor-pointer ${
              hapticsOn ? "bg-[#FF1738]" : "bg-black/[0.15] dark:bg-white/[0.18]"
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                hapticsOn ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* Shake to Close Player */}
        <div className="space-y-3 pt-3 border-t border-black/[0.07] dark:border-white/[0.08]">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Smartphone className="w-4 h-4 text-[#FF1738] mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-medium text-[#111111] dark:text-white">
                  Shake to Quit Playback
                </p>
                <p className="text-xs text-[#666666] dark:text-[#A0A0A0] mt-0.5">
                  Shake your phone while music is playing to end the session, stop audio, and hide the player.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Shake to Quit Playback"
              aria-checked={shakeToCloseEnabled}
              disabled={!motionSupported || !secureMotionContext || requestingMotionPerm}
              onClick={handleToggleShakeToClose}
              className={`w-12 h-7 rounded-full transition-colors relative shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                shakeToCloseEnabled ? "bg-[#FF1738]" : "bg-black/[0.15] dark:bg-white/[0.18]"
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                  shakeToCloseEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {!motionSupported && (
            <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#111111] border border-black/[0.07] dark:border-white/[0.08] px-3.5 py-2.5 text-xs text-[#666666] dark:text-[#A0A0A0] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#FF1738] shrink-0" />
              <span>Motion sensor detection is not supported on this browser or device.</span>
            </div>
          )}

          {motionSupported && !secureMotionContext && (
            <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#111111] border border-black/[0.07] dark:border-white/[0.08] px-3.5 py-2.5 text-xs text-[#666666] dark:text-[#A0A0A0] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#FF1738] shrink-0" />
              <span>Shake detection requires a secure HTTPS connection to access device motion sensors.</span>
            </div>
          )}

          {motionSupported && secureMotionContext && needsIosPermission && motionPermission !== "granted" && (
            <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#111111] border border-black/[0.08] dark:border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-[#111111] dark:text-white">
                  {motionPermission === "denied"
                    ? "Motion permission was denied"
                    : "Motion permission required on iOS"}
                </p>
                <p className="text-xs text-[#666666] dark:text-[#A0A0A0] leading-relaxed">
                  {motionPermission === "denied"
                    ? "Allow Motion & Orientation Access for this site in Safari or iOS Settings, then tap Enable Shake to try again."
                    : "Tap Enable Shake to grant Safari motion sensor access. Motion is only checked while audio is playing."}
                </p>
              </div>
              <button
                type="button"
                disabled={requestingMotionPerm}
                onClick={() => void handleEnableShakeWithPermission()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[36px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0"
              >
                {requestingMotionPerm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Enable Shake</span>
              </button>
            </div>
          )}

          {shakeToCloseEnabled && (
            <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#111111] border border-black/[0.07] dark:border-white/[0.08] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#111111] dark:text-white">
                  Shake Sensitivity
                </span>
                <span className="text-[11px] text-[#666666] dark:text-[#A0A0A0]">
                  {SHAKE_SENSITIVITY_PRESETS[settings.shakeSensitivity || "balanced"].description}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(["gentle", "balanced", "firm"] as ShakeSensitivity[]).map((level) => {
                  const active = (settings.shakeSensitivity || "balanced") === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => {
                        updateSettings({ shakeSensitivity: level });
                        showToast(`Shake sensitivity set to ${SHAKE_SENSITIVITY_PRESETS[level].label}`);
                      }}
                      className={`min-h-[34px] rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        active
                          ? "bg-[#FF1738] border-[#FF1738] text-white"
                          : "bg-white dark:bg-[#171717] border-black/[0.09] dark:border-white/[0.10] text-[#666666] dark:text-[#A0A0A0] hover:text-[#111111] dark:hover:text-white"
                      }`}
                    >
                      {SHAKE_SENSITIVITY_PRESETS[level].label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Install as App */}
      <PWAInstallCard />

      {/* Account & Sync */}
      <section className="rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] p-6 space-y-4 shadow-[var(--ovara-shadow-soft)]">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-[#FF1738]" />
            <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">
              Library Sync
            </h2>
          </div>
          {firebaseUser && (
            <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Active</span>
          )}
        </div>

        <p className="text-sm text-[#666666] dark:text-[#A0A0A0] leading-relaxed">
          {firebaseUser
            ? `Your liked songs, playlists, and listening history are synced to ${user?.email || "your account"}.`
            : "Sign in with Google to save your liked songs, playlists, and listening history across devices."}
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {!firebaseUser && (
            <Link
              to="/login"
              className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              <span>Sign In / Create Account</span>
            </Link>
          )}
          {(!firebaseUser || isFirebaseAdmin) && (
            <button
              type="button"
              disabled={syncing}
              onClick={handleCloudSync}
              className={`inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl disabled:opacity-50 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                firebaseUser
                  ? "bg-[#FF1738] hover:bg-[#D91028] text-white"
                  : "bg-[#F5F5F5] hover:bg-black/[0.08] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white"
              }`}
            >
              {syncing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {!firebaseUser
                  ? "Sign in with Google"
                  : syncing
                  ? "Syncing..."
                  : "Sync Now"}
              </span>
            </button>
          )}
          <Link
            to="/profile"
            className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#F5F5F5] hover:bg-black/[0.08] text-[#111111] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] dark:text-white text-xs font-medium whitespace-nowrap transition-colors"
          >
            <User className="w-3.5 h-3.5 text-[#FF1738]" />
            <span>Manage Profile</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
