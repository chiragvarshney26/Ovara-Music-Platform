import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { OVARA_INTRO_VIDEO_SRC } from "./OvaraLogo";

const SPLASH_STORAGE_KEY = "ovara_intro_mp4_seen_v1";
const SPLASH_FALLBACK_MS = 5600;

function shouldShowIntroInitially(): boolean {
  try {
    return window.localStorage.getItem(SPLASH_STORAGE_KEY) !== "1";
  } catch {
    return true;
  }
}

export function IntroSplash() {
  const [visible, setVisible] = useState<boolean>(shouldShowIntroInitially);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(SPLASH_STORAGE_KEY, "1");
    } catch {
      // ignore storage errors
    }
    setVisible(false);
  }, []);

  useEffect(() => {
    if (!visible) return;
    try {
      window.localStorage.setItem(SPLASH_STORAGE_KEY, "1");
    } catch {
      // ignore
    }

    const vid = videoRef.current;
    if (vid) {
      vid.currentTime = 0;
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          // If autoplay is blocked, fallback timer dismisses cleanly
        });
      }
    }

    const fallbackTimer = window.setTimeout(dismiss, SPLASH_FALLBACK_MS);
    return () => window.clearTimeout(fallbackTimer);
  }, [visible, dismiss]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="ovara-intro-splash"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-[120] bg-[#2E2E2E] flex flex-col items-center justify-center overflow-hidden select-none"
          role="presentation"
        >
          <video
            ref={videoRef}
            src={OVARA_INTRO_VIDEO_SRC}
            autoPlay
            muted
            playsInline
            preload="metadata"
            onEnded={dismiss}
            onError={dismiss}
            className="w-[min(86vw,440px)] h-[min(86vw,440px)] object-contain pointer-events-none"
          />

          <button
            type="button"
            onClick={dismiss}
            className="absolute bottom-7 right-7 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white/50 hover:text-white hover:bg-white/[0.08] transition-colors"
          >
            Skip
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
