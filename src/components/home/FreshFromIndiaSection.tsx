import { memo, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { SongCard } from "../music/SongCard";
import type { Song } from "../../types/music";

type FreshTabId = "all" | "bollywood" | "punjabi" | "haryanvi" | "indie" | "devotional";

interface FreshFromIndiaSectionProps {
  data: {
    all: Song[];
    bollywood: Song[];
    punjabi: Song[];
    haryanvi: Song[];
    indie: Song[];
    devotional: Song[];
  };
}

const TAB_LABELS: Array<{ id: FreshTabId; label: string }> = [
  { id: "all", label: "All India" },
  { id: "bollywood", label: "Bollywood" },
  { id: "punjabi", label: "Punjabi" },
  { id: "haryanvi", label: "Haryanvi" },
  { id: "indie", label: "Indie India" },
  { id: "devotional", label: "Devotional" },
];

export const FreshFromIndiaSection = memo(function FreshFromIndiaSection({
  data,
}: FreshFromIndiaSectionProps) {
  const availableTabs = useMemo(
    () => TAB_LABELS.filter((t) => (data[t.id]?.length || 0) > 0),
    [data]
  );
  const [activeTab, setActiveTab] = useState<FreshTabId>("all");

  if (availableTabs.length === 0) return null;

  const effectiveTab = data[activeTab]?.length ? activeTab : availableTabs[0].id;
  const activeSongs = data[effectiveTab] || [];

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#111111] dark:text-white tracking-tight">
            Fresh From India
          </h2>
          <p className="text-xs sm:text-sm text-[#666666] dark:text-[#999999] mt-0.5">
            New Bollywood, Punjabi, Haryanvi, Indie, and Devotional drops in one compact shelf.
          </p>
        </div>

        <Link
          to="/explore#new-releases"
          className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-[#666666] dark:text-[#999999] hover:text-[#FF1738] whitespace-nowrap shrink-0 transition-colors"
        >
          <span>See releases</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Interactive Region / Scene Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {availableTabs.map((tab) => {
          const isActive = tab.id === effectiveTab;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 min-h-[36px] rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                isActive
                  ? "bg-[#FF1738] border-[#FF1738] text-white font-semibold"
                  : "bg-white dark:bg-[#111111] hover:bg-[#FAFAFA] dark:hover:bg-[#171717] border-black/[0.09] dark:border-white/[0.08] text-[#666666] dark:text-[#999999] hover:text-[#111111] dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
        {activeSongs.map((song) => (
          <div key={`fresh-${effectiveTab}-${song.id}`} className="w-[152px] sm:w-[172px] lg:w-[184px] shrink-0">
            <SongCard song={song} queue={activeSongs} hideProvider />
          </div>
        ))}
      </div>
    </section>
  );
});
