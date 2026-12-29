import { Link } from "react-router-dom";
import { ArrowRight, Radio } from "lucide-react";
import { HERO_DJ_IMAGE } from "../../utils/catalog";

export function HeroAiDjCard() {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-black/[0.08] dark:border-white/[0.08] bg-[#121212] shadow-lg dark:shadow-none min-h-[250px] sm:min-h-[280px] lg:min-h-[300px] flex items-end sm:items-center">
      <img
        src={HERO_DJ_IMAGE}
        alt="OVARA AI DJ rotary mixing console in dark crimson studio lighting"
        className="absolute inset-0 w-full h-full object-cover object-center sm:object-right"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t sm:bg-gradient-to-r from-[#080808] via-[#080808]/85 sm:via-[#080808]/75 to-transparent"
      />

      <div className="relative z-10 w-full max-w-xl p-6 sm:p-9 lg:p-11">
        <p className="text-xs font-medium text-[#FF253A] tracking-wide mb-2.5 flex items-center gap-2">
          <Radio className="w-3.5 h-3.5" />
          <span>AI DJ Mode</span>
        </p>
        <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold text-white leading-[1.08] tracking-tight text-balance">
          Your Personal Music Experience
        </h1>
        <p className="text-sm sm:text-base text-[#A1A1A1] mt-3 max-w-md leading-relaxed">
          Discover, mix, and enjoy music tailored to your mood.
        </p>
        <div className="mt-6 flex items-center gap-3">
          <Link
            to="/ai-dj"
            className="inline-flex items-center gap-2 px-6 min-h-[46px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold whitespace-nowrap transition-all shadow-[0_0_24px_rgba(255,37,58,0.35)] hover:shadow-[0_0_30px_rgba(255,37,58,0.5)]"
          >
            <span>Start DJ</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            to="/explore"
            className="inline-flex items-center px-5 min-h-[46px] rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-white text-sm font-medium whitespace-nowrap transition-colors"
          >
            Explore
          </Link>
        </div>
      </div>
    </section>
  );
}
