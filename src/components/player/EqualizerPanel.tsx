import { Info, RotateCcw, SlidersVertical, X } from "lucide-react";
import {
  EQ_LABELS,
  EQ_PRESETS,
  useAudioPlayer,
} from "../../context/AudioPlayerContext";
import type { EqPresetId } from "../../types/music";

interface EqualizerPanelProps {
  onClose?: () => void;
}

const PRESET_ORDER: Array<Exclude<EqPresetId, "custom">> = [
  "flat",
  "bass_boost",
  "treble",
  "vocal",
  "classical",
  "pop",
  "rock",
];

export function EqualizerPanel({ onClose }: EqualizerPanelProps) {
  const {
    eqSettings,
    eqSupported,
    eqUnsupportedReason,
    setEqEnabled,
    setEqPreset,
    setEqBandGain,
  } = useAudioPlayer();

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-black/[0.08] dark:border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <SlidersVertical className="w-4 h-4 text-[#FF1738] shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#111111] dark:text-white">5-Band Equalizer</p>
            <p className="text-[11px] text-[#666666] dark:text-white/50 truncate">
              {eqSupported
                ? eqSettings.enabled
                  ? `On · ${eqSettings.preset === "custom" ? "Custom" : EQ_PRESETS[eqSettings.preset].label}`
                  : "Off"
                : "Unavailable for this song"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setEqEnabled(!eqSettings.enabled)}
            role="switch"
            aria-checked={eqSettings.enabled}
            className={`px-3 h-8 rounded-full text-xs font-semibold transition-colors ${
              eqSettings.enabled
                ? "bg-[#FF1738] text-white"
                : "bg-black/[0.06] text-[#555555] hover:text-[#111111] dark:bg-white/[0.08] dark:text-white/70 dark:hover:text-white"
            }`}
          >
            {eqSettings.enabled ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => setEqPreset("flat")}
            aria-label="Reset equalizer to Flat"
            title="Reset to Flat"
            className="w-8 h-8 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/60 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close equalizer"
              className="w-8 h-8 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.06] dark:text-white/60 dark:hover:text-white dark:hover:bg-white/[0.08] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-4 space-y-5">
        {!eqSupported && eqUnsupportedReason && (
          <div className="flex items-start gap-2.5 rounded-2xl bg-[#F4F4F4] border border-black/[0.08] dark:bg-white/[0.05] dark:border-white/[0.08] p-3 text-xs text-[#444444] dark:text-white/75 leading-relaxed">
            <Info className="w-4 h-4 text-[#FF1738] shrink-0 mt-0.5" />
            <p>{eqUnsupportedReason}</p>
          </div>
        )}

        {/* Presets */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-[#666666] dark:text-white/55">Presets</p>
          <div className="flex flex-wrap gap-2">
            {PRESET_ORDER.map((id) => {
              const active = eqSettings.preset === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setEqPreset(id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? "bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white"
                      : "bg-black/[0.03] border-black/[0.09] text-[#555555] hover:text-[#111111] hover:bg-black/[0.06] dark:bg-white/[0.04] dark:border-white/[0.08] dark:text-white/70 dark:hover:text-white dark:hover:bg-white/[0.08]"
                  }`}
                >
                  {EQ_PRESETS[id].label}
                </button>
              );
            })}
            {eqSettings.preset === "custom" && (
              <span className="px-3.5 py-1.5 rounded-full text-xs font-medium border bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border-[#FF1738] text-[#111111] dark:text-white">
                Custom
              </span>
            )}
          </div>
        </div>

        {/* Interactive Frequency Sliders */}
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[#666666] dark:text-white/55">
            <span>Frequency Bands</span>
            <span>-12 dB to +12 dB</span>
          </div>

          <div className="space-y-3">
            {EQ_LABELS.map((label, idx) => {
              const gain = eqSettings.bands[idx] ?? 0;
              const pct = ((gain + 12) / 24) * 100;
              return (
                <div
                  key={label}
                  className={`flex items-center gap-3 ${!eqSupported ? "opacity-60" : ""}`}
                >
                  <span className="w-12 text-xs font-medium text-[#555555] dark:text-white/75 tabular-nums shrink-0">
                    {label}
                  </span>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={gain}
                    onChange={(e) => setEqBandGain(idx, Number(e.target.value))}
                    aria-label={`${label} gain`}
                    className="ovara-range flex-1"
                    style={{
                      background: `linear-gradient(to right, #FF1738 ${pct}%, var(--ovara-track-bg) ${pct}%)`,
                      height: "4px",
                      borderRadius: "9999px",
                    }}
                  />
                  <span className="w-14 text-right text-xs font-semibold text-[#111111] dark:text-white tabular-nums shrink-0">
                    {gain > 0 ? `+${gain.toFixed(1)}` : gain.toFixed(1)} dB
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
