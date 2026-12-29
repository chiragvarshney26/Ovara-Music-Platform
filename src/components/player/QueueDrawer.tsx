import { AnimatePresence, motion } from "framer-motion";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { QueuePanelContent } from "./QueuePanelContent";

export function QueueDrawer() {
  const { isQueueOpen, setQueueOpen } = useAudioPlayer();

  return (
    <AnimatePresence>
      {isQueueOpen && (
        <div
          className="fixed inset-0 z-[75] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Playback Queue"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setQueueOpen(false)}
            className="absolute inset-0 bg-black/40 dark:bg-black/65 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-sm h-full bg-white dark:bg-[#101010] border-l border-black/[0.09] dark:border-white/[0.08] shadow-2xl px-5 pt-4 pb-24 lg:pb-[92px] flex flex-col"
          >
            <QueuePanelContent onClose={() => setQueueOpen(false)} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
