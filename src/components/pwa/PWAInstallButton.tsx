import { useState } from "react";
import { Download, Share, Smartphone } from "lucide-react";
import { usePWAInstall } from "../../hooks/usePWAInstall";
import { useToast } from "../../context/ToastContext";

export function PWAInstallCard() {
  const { canInstall, isInstalled, isIos, promptInstall } = usePWAInstall();
  const { showToast } = useToast();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled) return null;

  const handleInstallClick = async () => {
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome === "accepted") {
        showToast("OVARA added to your home screen.", "success");
      }
      return;
    }
    if (isIos) {
      setShowIosGuide((prev) => !prev);
      return;
    }
    showToast("Open your browser menu and choose \"Install app\" or \"Add to Home screen\".", "default");
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] p-6 space-y-4 shadow-[var(--ovara-shadow-soft)]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <Smartphone className="w-5 h-5 text-[#FF1738] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">
              Install OVARA App
            </h2>
            <p className="text-xs text-[#666666] dark:text-[#A0A0A0] mt-0.5 leading-relaxed">
              Add OVARA to your home screen for standalone playback, lock-screen media controls, and faster loading.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          {isIos && !canInstall ? (
            <Share className="w-3.5 h-3.5" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          <span>{canInstall ? "Install" : isIos ? "How to Install" : "Install App"}</span>
        </button>
      </div>

      {showIosGuide && (
        <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#111111] border border-black/[0.07] dark:border-white/[0.08] p-3.5 text-xs text-[#444444] dark:text-[#C5C5C5] leading-relaxed">
          In Safari, tap the <strong className="text-[#111111] dark:text-white">Share</strong> button and choose{" "}
          <strong className="text-[#111111] dark:text-white">Add to Home Screen</strong>.
        </div>
      )}
    </section>
  );
}
