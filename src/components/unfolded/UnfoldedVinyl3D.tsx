import { memo, useEffect, useMemo, useState } from "react";
import { Disc3 } from "lucide-react";
import { getOptimizedArtworkSources } from "../../utils/imageOptimizer";

interface UnfoldedVinyl3DProps {
  coverUrl?: string;
  secondaryCoverUrl?: string;
  alt?: string;
  size?: "sm" | "md" | "lg";
  spinning?: boolean;
  theme?: "crimson" | "monochrome";
  preserveAspectRatio?: boolean;
  className?: string;
}

function inferRatio(src?: string): number {
  if (!src) return 1;
  if (/i\.ytimg\.com|img\.youtube\.com/i.test(src)) {
    if (/\/(sddefault|hqdefault|default)\./i.test(src)) return 4 / 3;
    return 16 / 9;
  }
  return 1;
}

function snapRatio(w: number, h: number): number {
  if (!w || !h) return 1;
  const r = w / h;
  if (Math.abs(r - 16 / 9) <= 0.16) return 16 / 9;
  if (Math.abs(r - 4 / 3) <= 0.1) return 4 / 3;
  if (Math.abs(r - 1) <= 0.1) return 1;
  return Math.max(0.75, Math.min(1.85, r));
}

export const UnfoldedVinyl3D = memo(function UnfoldedVinyl3D({
  coverUrl,
  secondaryCoverUrl,
  alt = "Album cover",
  size = "md",
  spinning = true,
  theme = "crimson",
  preserveAspectRatio = false,
  className = "",
}: UnfoldedVinyl3DProps) {
  const isMono = theme === "monochrome";

  const optimizedMain = useMemo(
    () => getOptimizedArtworkSources(coverUrl, size === "lg" ? 512 : 320),
    [coverUrl, size]
  );
  const optimizedSecondary = useMemo(
    () =>
      secondaryCoverUrl && secondaryCoverUrl !== coverUrl
        ? getOptimizedArtworkSources(secondaryCoverUrl, 180)
        : { src: "" },
    [secondaryCoverUrl, coverUrl]
  );

  const [mainFailed, setMainFailed] = useState(false);
  const [secondaryFailed, setSecondaryFailed] = useState(false);
  const [ratio, setRatio] = useState<number>(() => inferRatio(coverUrl));

  useEffect(() => {
    setMainFailed(false);
    setRatio(inferRatio(coverUrl));
  }, [coverUrl]);

  useEffect(() => {
    setSecondaryFailed(false);
  }, [secondaryCoverUrl]);

  const sleeveBasePx =
    size === "sm" ? 116 : size === "lg" ? 216 : 152;

  const sleeveDims =
    size === "sm"
      ? "w-24 h-24 sm:w-28 sm:h-28"
      : size === "lg"
        ? "w-44 h-44 sm:w-56 sm:h-56"
        : "w-32 h-32 sm:w-40 sm:h-40";

  const vinylDims =
    size === "sm"
      ? "w-22 h-22 sm:w-26 sm:h-26 translate-x-7 sm:translate-x-9"
      : size === "lg"
        ? "w-42 h-42 sm:w-52 sm:h-52 translate-x-14 sm:translate-x-20"
        : "w-30 h-30 sm:w-38 sm:h-38 translate-x-10 sm:translate-x-14";

  const labelDims =
    size === "sm"
      ? "w-8 h-8"
      : size === "lg"
        ? "w-16 h-16 sm:w-20 sm:h-20"
        : "w-12 h-12 sm:w-14 sm:h-14";

  const haloStyle = isMono
    ? "bg-[radial-gradient(circle,rgba(200,200,200,0.22)_0%,rgba(255,255,255,0.06)_44%,transparent_72%)]"
    : "bg-[radial-gradient(circle,rgba(255,23,56,0.28)_0%,rgba(169,0,32,0.12)_45%,transparent_72%)]";

  const vinylConeGradient = isMono
    ? "conic-gradient(from 18deg, rgba(255,255,255,0.16) 0deg, transparent 48deg, rgba(200,200,200,0.22) 128deg, transparent 184deg, rgba(255,255,255,0.14) 248deg, transparent 318deg, rgba(255,255,255,0.16) 360deg)"
    : "conic-gradient(from 0deg, rgba(255,255,255,0.09) 0deg, transparent 42deg, rgba(255,23,56,0.18) 120deg, transparent 180deg, rgba(200,200,200,0.12) 245deg, transparent 320deg, rgba(255,255,255,0.09) 360deg)";

  const vinylOuterShadow = isMono
    ? "inset 0 0 0 1px rgba(200,200,200,0.34), 0 18px 36px rgba(0,0,0,0.36)"
    : "inset 0 0 0 1px rgba(200,200,200,0.24), 0 18px 40px rgba(0,0,0,0.85), 0 0 28px rgba(255,23,56,0.2)";

  const activeMainSrc = !mainFailed && (optimizedMain.src || coverUrl) ? optimizedMain.src || coverUrl : "";
  const activeSecondarySrc =
    !secondaryFailed && optimizedSecondary.src ? optimizedSecondary.src : "";

  const effectiveWidth =
    preserveAspectRatio && ratio > 1.05
      ? Math.round(sleeveBasePx * Math.min(1.48, ratio * 0.85))
      : sleeveBasePx;

  return (
    <div
      className={`relative inline-flex items-center justify-center ovara-perspective select-none ${
        size === "lg" ? "pr-12 sm:pr-16" : size === "md" ? "pr-10 sm:pr-14" : "pr-6 sm:pr-8"
      } ${className}`}
    >
      {/* Ambient studio halo */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-5 rounded-full blur-xl ${haloStyle}`}
      />

      {/* Secondary overlapping sleeve / obsidian plinth plate (monochrome gallery depth) */}
      {isMono && (
        <div
          aria-hidden="true"
          className="absolute z-0 -left-3 sm:-left-4 bottom-0 sm:-bottom-1 rounded-[4px] overflow-hidden bg-[#171717] border border-white/[0.14] shadow-[0_18px_40px_rgba(0,0,0,0.82)] transition-transform duration-500 ease-out group-hover/banner:-translate-x-1.5 group-hover/banner:translate-y-1 motion-reduce:transition-none motion-reduce:transform-none"
          style={{
            width: Math.round(sleeveBasePx * 0.78),
            height: Math.round(sleeveBasePx * 0.78),
            transform: "perspective(1000px) rotateY(-10deg) rotateZ(-6deg)",
          }}
        >
          {activeSecondarySrc ? (
            <img
              src={activeSecondarySrc}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setSecondaryFailed(true)}
              className="w-full h-full object-cover opacity-55 grayscale-[35%]"
            />
          ) : (
            <div
              className="w-full h-full flex flex-col justify-between p-2.5"
              style={{
                background:
                  "linear-gradient(145deg, #1b1b1b 0%, #111111 55%, #080808 100%)",
              }}
            >
              <span className="text-[9px] tracking-[0.22em] text-[#A5A5A5] uppercase">
                ARCHIVE
              </span>
              <div className="space-y-1">
                <div className="h-px w-8 bg-white/25" />
                <div className="h-px w-5 bg-white/15" />
              </div>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-tr from-black/60 via-transparent to-white/[0.08]" />
        </div>
      )}

      {/* Emerging 3D vinyl record */}
      <div
        aria-hidden="true"
        className={`relative z-0 rounded-full flex items-center justify-center ${
          isMono
            ? "transition-transform duration-500 ease-out group-hover/banner:translate-x-11 sm:group-hover/banner:translate-x-15 motion-reduce:transition-none"
            : ""
        } ${vinylDims}`}
        style={{
          background: isMono
            ? "radial-gradient(circle at 50% 50%, #222222 0%, #090909 34%, #1a1a1a 42%, #080808 55%, #1d1d1d 64%, #080808 78%, #2a2a2a 94%, #C8C8C8 100%)"
            : "radial-gradient(circle at 50% 50%, #1c1c1c 0%, #090909 36%, #181818 42%, #0a0a0a 56%, #1c1c1c 62%, #070707 78%, #262626 95%, #C8C8C8 100%)",
          boxShadow: vinylOuterShadow,
        }}
      >
        <div
          className={`w-full h-full rounded-full flex items-center justify-center ${
            spinning
              ? isMono
                ? "animate-[spin_28s_linear_infinite] motion-reduce:animate-none"
                : "animate-[spin_16s_linear_infinite] motion-reduce:animate-none"
              : ""
          }`}
          style={{ background: vinylConeGradient }}
        >
          {/* Concentric groove rings */}
          <div className="w-[82%] h-[82%] rounded-full border border-white/[0.1] flex items-center justify-center">
            <div className="w-[73%] h-[73%] rounded-full border border-white/[0.08] flex items-center justify-center">
              {/* Center Record Label */}
              <div
                className={`${labelDims} rounded-full overflow-hidden border flex items-center justify-center shadow-inner relative ${
                  isMono
                    ? "border-[#C8C8C8]/55 bg-gradient-to-br from-[#2a2a2a] via-[#171717] to-[#080808]"
                    : "border-[#C8C8C8]/40 bg-gradient-to-br from-[#FF1738] to-[#A90020]"
                }`}
              >
                {activeMainSrc ? (
                  <img
                    src={activeMainSrc}
                    alt=""
                    referrerPolicy="no-referrer"
                    className={`w-full h-full object-cover ${isMono ? "opacity-80 grayscale-[20%]" : "opacity-85"}`}
                  />
                ) : (
                  <Disc3 className="w-1/2 h-1/2 text-[#C8C8C8]" />
                )}
                <span
                  className={`absolute w-2.5 h-2.5 rounded-full bg-[#080808] border ${
                    isMono ? "border-[#C8C8C8]/80" : "border-[#C8C8C8]/60"
                  }`}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Foreground Sculpted Album Sleeve */}
      <div
        className={`relative z-10 -ml-[58%] overflow-hidden bg-[#111111] shadow-[0_24px_56px_rgba(0,0,0,0.9)] transition-transform duration-500 ease-out group-hover/banner:-translate-y-1 motion-reduce:transition-none motion-reduce:transform-none ${
          isMono
            ? "rounded-[4px] border border-white/[0.18]"
            : `rounded-2xl border border-white/[0.16] ${sleeveDims}`
        }`}
        style={
          preserveAspectRatio
            ? {
                width: `min(${effectiveWidth}px, 54vw)`,
                aspectRatio: `${Number(ratio.toFixed(4))}`,
                transform: "perspective(1100px) rotateY(-9deg) rotateX(3deg)",
              }
            : {
                transform: "perspective(1000px) rotateY(-8deg) rotateX(2deg)",
              }
        }
      >
        {activeMainSrc ? (
          <img
            src={activeMainSrc}
            srcSet={optimizedMain.srcSet}
            sizes={`${effectiveWidth}px`}
            alt={alt}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              if (!preserveAspectRatio) return;
              const { naturalWidth, naturalHeight } = e.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0) {
                setRatio(snapRatio(naturalWidth, naturalHeight));
              }
            }}
            onError={() => setMainFailed(true)}
            className="w-full h-full object-contain bg-[#080808] block"
          />
        ) : (
          <div
            className={`w-full h-full flex flex-col items-center justify-center p-3 text-center ${
              isMono
                ? "bg-gradient-to-br from-[#1f1f1f] via-[#111111] to-[#080808]"
                : "bg-gradient-to-br from-[#1b080d] via-[#111111] to-[#070707]"
            }`}
          >
            <Disc3 className={`w-8 h-8 mb-1.5 ${isMono ? "text-[#C8C8C8]" : "text-[#FF1738]"}`} />
            <span className="text-[11px] font-display font-semibold tracking-[0.22em] text-[#C8C8C8] uppercase">
              OVARA
            </span>
          </div>
        )}

        {/* Metallic studio edge sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/30 via-transparent to-white/[0.18]"
        />
      </div>
    </div>
  );
});
