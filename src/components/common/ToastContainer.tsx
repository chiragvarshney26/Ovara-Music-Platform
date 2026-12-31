import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useToast } from "../../context/ToastContext";
import { toRenderableText } from "../../utils/errorUtils";

export function ToastContainer() {
  const { toasts, dismissToast } = useToast();

  return (
    <div
      className="fixed top-4 right-4 z-[80] flex flex-col gap-2 max-w-[90vw] sm:max-w-sm pointer-events-none"
      role="status"
      aria-live="polite"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl border backdrop-blur-md text-sm shadow-xl dark:shadow-2xl ${
              toast.tone === "error"
                ? "bg-[#FFF1F3]/95 border-[#FF1738]/35 text-[#111111] dark:bg-[#1c1012]/95 dark:border-[#FF253A]/40 dark:text-white"
                : toast.tone === "success"
                ? "bg-white/95 border-black/[0.12] text-[#111111] dark:bg-[#161616]/95 dark:border-white/15 dark:text-white"
                : "bg-white/95 border-black/[0.09] text-[#111111] dark:bg-[#161616]/95 dark:border-white/10 dark:text-white"
            }`}
          >
            {toast.tone === "error" ? (
              <AlertCircle className="w-4 h-4 text-[#FF1738] shrink-0" />
            ) : toast.tone === "success" ? (
              <CheckCircle2 className="w-4 h-4 text-[#FF1738] shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-[#666666] dark:text-[#A1A1A1] shrink-0" />
            )}
            <span className="flex-1 leading-snug">{toRenderableText(toast.message, "Notification")}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="text-[#666666] hover:text-[#111111] dark:text-[#A1A1A1] dark:hover:text-white p-1 -mr-1"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
