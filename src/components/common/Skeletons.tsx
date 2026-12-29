import { OvaraLoader } from "./OvaraLogo";

export function OvaraPageLoader({ label = "loading ovara" }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-12">
      <OvaraLoader size="lg" label={label} />
    </div>
  );
}

export function TrackRowSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-1">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="flex items-center gap-3.5 px-2 py-2.5">
          <div className="w-12 h-12 rounded-xl bg-black/[0.06] dark:bg-white/[0.06] ovara-shimmer shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="h-3.5 w-2/5 rounded bg-black/[0.08] dark:bg-white/[0.08] ovara-shimmer" />
            <div className="h-3 w-1/4 rounded bg-black/[0.05] dark:bg-white/[0.05] ovara-shimmer" />
          </div>
          <div className="w-10 h-3 rounded bg-black/[0.05] dark:bg-white/[0.05] ovara-shimmer hidden sm:block" />
        </div>
      ))}
    </div>
  );
}

export function SongCardSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="space-y-3">
          <div className="aspect-square rounded-2xl bg-black/[0.06] dark:bg-white/[0.06] ovara-shimmer" />
          <div className="h-3.5 w-3/4 rounded bg-black/[0.08] dark:bg-white/[0.08] ovara-shimmer" />
          <div className="h-3 w-1/2 rounded bg-black/[0.05] dark:bg-white/[0.05] ovara-shimmer" />
        </div>
      ))}
    </div>
  );
}
