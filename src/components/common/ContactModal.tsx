import { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Instagram, Mail, Phone, X } from "lucide-react";
import { OvaraLogo } from "./OvaraLogo";

interface ContactModalProps {
  open: boolean;
  onClose: () => void;
}

const CONTACT_CHANNELS = [
  {
    id: "phone",
    label: "Contact Number",
    value: "8218549611",
    href: "tel:8218549611",
    icon: Phone,
    external: false,
  },
  {
    id: "email",
    label: "Email",
    value: "ovaramusicplatform2026@gmail.com",
    href: "mailto:ovaramusicplatform2026@gmail.com",
    icon: Mail,
    external: false,
  },
  {
    id: "instagram",
    label: "Instagram",
    value: "@ovara.music",
    href: "https://www.instagram.com/ovara.music/",
    icon: Instagram,
    external: true,
  },
] as const;

export function ContactModal({ open, onClose }: ContactModalProps) {
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ovara-contact-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/50 dark:bg-black/80 backdrop-blur-sm"
          />

          <motion.div
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.97 }}
            transition={{
              duration: prefersReducedMotion ? 0 : 0.22,
              ease: [0.16, 1, 0.3, 1],
            }}
            className="relative w-full sm:max-w-md overflow-hidden rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#101010] border border-black/[0.09] dark:border-white/[0.1] p-6 shadow-2xl"
          >
            {/* Subtle crimson top accent hairline */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#FF1738] to-transparent"
            />

            <div className="flex items-start justify-between gap-4 mb-6">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-[#111111] dark:bg-[#181818] border border-black/[0.1] dark:border-white/[0.1] flex items-center justify-center shrink-0 shadow-[0_6px_18px_rgba(255,23,56,0.16)]">
                  <OvaraLogo size="sm" showWordmark={false} forceLight />
                </div>
                <div className="min-w-0">
                  <h2
                    id="ovara-contact-modal-title"
                    className="font-display text-lg font-bold tracking-tight text-[#111111] dark:text-white truncate"
                  >
                    OVARA – Music Platform
                  </h2>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    Direct support &amp; official channels
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close contact dialog"
                className="w-11 h-11 -mr-1 -mt-1 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-[#A1A1A1] dark:hover:text-white dark:hover:bg-white/[0.07] transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              {CONTACT_CHANNELS.map((item) => {
                const Icon = item.icon;
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    target={item.external ? "_blank" : undefined}
                    rel={item.external ? "noopener noreferrer" : undefined}
                    className="group flex items-center gap-3.5 px-4 py-3.5 min-h-[60px] rounded-2xl bg-[#F5F5F5] hover:bg-[#ECECEC] dark:bg-[#161616] dark:hover:bg-[#1C1C1C] border border-black/[0.07] hover:border-[#FF1738]/40 dark:border-white/[0.08] dark:hover:border-[#FF1738]/45 transition-all"
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#FF1738]/10 dark:bg-[#FF1738]/14 border border-[#FF1738]/20 flex items-center justify-center text-[#FF1738] shrink-0 group-hover:bg-[#FF1738] group-hover:text-white transition-colors">
                      <Icon className="w-[18px] h-[18px]" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#666666] dark:text-[#9A9A9A]">
                        {item.label}
                      </p>
                      <p className="text-sm font-semibold text-[#111111] dark:text-white tabular-nums truncate mt-0.5">
                        {item.value}
                      </p>
                    </div>

                    <ArrowUpRight className="w-4 h-4 text-[#888888] dark:text-[#737373] group-hover:text-[#FF1738] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                  </a>
                );
              })}
            </div>

            <div className="mt-5 pt-4 border-t border-black/[0.07] dark:border-white/[0.07] flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white text-sm font-medium whitespace-nowrap transition-colors"
              >
                Close
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
