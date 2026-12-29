export const OVARA_INTRO_VIDEO_SRC = "/assets/aistudio/Ovara_6bc1ff65.mp4";

export function OvaraLogo({
  size = "md",
  showWordmark = true,
  forceLight = false,
}: {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  forceLight?: boolean;
}) {
  if (!showWordmark) {
    const compactSize =
      size === "sm" ? "w-7 h-7" : size === "lg" ? "w-10 h-10" : "w-8 h-8";
    return (
      <span className="inline-flex items-center justify-center shrink-0 select-none">
        <svg
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={compactSize}
          aria-hidden="true"
        >
          <rect x="6" y="20" width="9.5" height="24" rx="4.75" fill="#F5584E" />
          <circle cx="22.5" cy="32" r="4.2" fill="#703834" />
          <rect
            x="29.5"
            y="12"
            width="9.5"
            height="40"
            rx="4.75"
            fill={forceLight ? "#EFEDEE" : "var(--ovara-text)"}
          />
          <rect
            x="41.5"
            y="7"
            width="9.5"
            height="50"
            rx="4.75"
            fill={forceLight ? "#EFEDEE" : "var(--ovara-text)"}
          />
          <circle cx="56.5" cy="32" r="3.8" fill="#703834" />
        </svg>
      </span>
    );
  }

  const heightClass =
    size === "sm" ? "h-7" : size === "lg" ? "h-11" : "h-8";
  const wordmarkClass =
    size === "sm"
      ? "text-[20px] tracking-[0.04em]"
      : size === "lg"
      ? "text-[28px] tracking-[0.05em]"
      : "text-[22px] tracking-[0.045em]";
  const gapClass = size === "sm" ? "gap-2" : "gap-2.5";

  return (
    <span className={`inline-flex items-center ${gapClass} shrink-0 select-none`}>
      <svg
        viewBox="0 0 162 88"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${heightClass} w-auto shrink-0`}
        aria-hidden="true"
      >
        {/* O pill */}
        <rect x="2" y="19" width="27" height="50" rx="13.5" fill="#F5584E" />
        <text
          x="15.5"
          y="49.5"
          textAnchor="middle"
          fill="#1B1B1B"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize="16"
          fontWeight="600"
        >
          O
        </text>

        {/* V circle */}
        <circle cx="46.5" cy="44" r="13.5" fill="#F5584E" />
        <text
          x="46.5"
          y="49.5"
          textAnchor="middle"
          fill="#1B1B1B"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize="15.5"
          fontWeight="600"
        >
          V
        </text>

        {/* A tall white pill */}
        <rect x="64" y="8" width="27" height="72" rx="13.5" fill="#EFEDEE" />
        <text
          x="77.5"
          y="49.5"
          textAnchor="middle"
          fill="#1B1B1B"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize="16"
          fontWeight="600"
        >
          A
        </text>

        {/* R tallest white pill */}
        <rect x="95" y="2" width="27" height="84" rx="13.5" fill="#EFEDEE" />
        <text
          x="108.5"
          y="49.5"
          textAnchor="middle"
          fill="#1B1B1B"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize="16"
          fontWeight="600"
        >
          R
        </text>

        {/* A circle */}
        <circle cx="139.5" cy="44" r="13.5" fill="#F5584E" />
        <text
          x="139.5"
          y="49.5"
          textAnchor="middle"
          fill="#1B1B1B"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontSize="15.5"
          fontWeight="600"
        >
          A
        </text>
      </svg>

      <span
        className={`font-brand font-extrabold uppercase leading-none pt-[2px] whitespace-nowrap ${
          forceLight ? "text-[#EFEDEE]" : "text-[#111111] dark:text-[#EFEDEE]"
        } ${wordmarkClass}`}
      >
        OVARA
      </span>
    </span>
  );
}

export function OvaraLoader({
  label,
  size = "md",
}: {
  label?: string;
  size?: "sm" | "md" | "lg";
}) {
  const boxClass =
    size === "sm" ? "h-5 gap-1" : size === "lg" ? "h-12 gap-2" : "h-8 gap-1.5";
  const barW =
    size === "sm" ? "w-1.5" : size === "lg" ? "w-3.5" : "w-2.5";

  return (
    <div className="inline-flex flex-col items-center justify-center gap-3 select-none">
      <div className={`flex items-center ${boxClass}`} aria-label={label || "Loading"}>
        <span
          className={`${barW} h-[58%] rounded-full bg-[#FF1738] animate-ovara-pill`}
          style={{ animationDelay: "0ms" }}
        />
        <span
          className={`${barW} h-[34%] rounded-full bg-[#6B3632] animate-ovara-pill`}
          style={{ animationDelay: "140ms" }}
        />
        <span
          className={`${barW} h-[84%] rounded-full bg-[#111111] dark:bg-[#EFEDEE] animate-ovara-pill`}
          style={{ animationDelay: "280ms" }}
        />
        <span
          className={`${barW} h-full rounded-full bg-[#111111] dark:bg-[#EFEDEE] animate-ovara-pill`}
          style={{ animationDelay: "420ms" }}
        />
        <span
          className={`${barW} h-[34%] rounded-full bg-[#6B3632] animate-ovara-pill`}
          style={{ animationDelay: "560ms" }}
        />
      </div>
      {label && (
        <p className="text-xs font-medium tracking-[0.14em] text-[#666666] dark:text-white/55 lowercase">
          {label}
        </p>
      )}
    </div>
  );
}

export function PlayingWaveform({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-end gap-[2px] h-3.5 ${className}`} aria-label="Playing">
      <span
        className="w-[2.5px] h-full rounded-full bg-[#F5584E] animate-ovara-bar"
        style={{ animationDelay: "0ms" }}
      />
      <span
        className="w-[2.5px] h-full rounded-full bg-[#F5584E] animate-ovara-bar"
        style={{ animationDelay: "180ms" }}
      />
      <span
        className="w-[2.5px] h-full rounded-full bg-[#F5584E] animate-ovara-bar"
        style={{ animationDelay: "340ms" }}
      />
    </span>
  );
}
