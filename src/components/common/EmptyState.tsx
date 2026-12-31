import React from "react";
import { toRenderableText } from "../../utils/errorUtils";

interface EmptyStateProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ icon, title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#121212] shadow-sm dark:shadow-none">
      <div className="w-12 h-12 rounded-2xl bg-[#F4F4F4] dark:bg-[#191919] border border-black/[0.08] dark:border-white/[0.08] flex items-center justify-center text-[#666666] dark:text-[#A1A1A1] mb-4">
        {icon}
      </div>
      <h3 className="font-display text-lg font-semibold text-[#111111] dark:text-white mb-1.5">
        {toRenderableText(title, "Nothing to show")}
      </h3>
      <p className="text-sm text-[#666666] dark:text-[#A1A1A1] max-w-sm leading-relaxed">
        {toRenderableText(description)}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-5 py-2.5 rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors min-h-[44px]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
