export interface AmbientPalette {
  primary: string;
  secondary: string;
  accentGlow: string;
  accentRgb: string;
  primaryRgb: string;
  isDefault: boolean;
}

const DEFAULT_PALETTE: AmbientPalette = {
  primary: "rgba(182, 32, 48, 0.36)",
  secondary: "rgba(92, 24, 34, 0.24)",
  accentGlow: "rgba(255, 23, 56, 0.22)",
  accentRgb: "255, 23, 56",
  primaryRgb: "210, 38, 60",
  isDefault: true,
};

const BHAKTI_FALLBACK: AmbientPalette = {
  primary: "rgba(214, 108, 28, 0.36)",
  secondary: "rgba(130, 58, 18, 0.26)",
  accentGlow: "rgba(245, 185, 66, 0.22)",
  accentRgb: "245, 158, 56",
  primaryRgb: "214, 108, 28",
  isDefault: true,
};

const paletteCache = new Map<string, AmbientPalette>();

function clampChannel(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function toSpotlightRgb(r: number, g: number, b: number): string {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  let nr = r;
  let ng = g;
  let nb = b;

  // Lift very dark artwork colors so cursor spotlight border remains clearly visible on #0E0E0E
  if (luma < 92) {
    const boost = luma < 20 ? 2.4 : 112 / Math.max(24, luma);
    nr = clampChannel(nr * boost + 24, 48, 245);
    ng = clampChannel(ng * boost + 20, 44, 240);
    nb = clampChannel(nb * boost + 20, 44, 245);
  } else if (luma > 228) {
    const scale = 212 / luma;
    nr = clampChannel(nr * scale, 120, 235);
    ng = clampChannel(ng * scale, 120, 235);
    nb = clampChannel(nb * scale, 120, 235);
  }

  // Gently enrich muted monochrome covers toward warm OVARA crimson tint
  if (maxC - minC < 18) {
    nr = clampChannel(nr + 28, 70, 245);
    ng = clampChannel(ng * 0.88, 50, 210);
    nb = clampChannel(nb * 0.9, 55, 215);
  }

  return `${clampChannel(nr, 36, 250)}, ${clampChannel(ng, 36, 245)}, ${clampChannel(nb, 36, 250)}`;
}

/**
 * Ensures extracted color stays rich and dark-mode safe so matte-black contrast
 * and white typography remain clean and readable without washed-out brightness.
 */
function toSafeAmbientRgba(r: number, g: number, b: number, alpha: number): string {
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  let nr = r;
  let ng = g;
  let nb = b;

  // Boost subtle saturation slightly if nearly grayscale
  if (maxC - minC < 22) {
    nr = clampChannel(nr * 1.05 + 16, 24, 180);
    ng = clampChannel(ng * 0.92, 16, 150);
    nb = clampChannel(nb * 0.92, 16, 150);
  }

  // Tone down overly bright pastel/white values so ambient background never blinds white text
  if (luma > 168) {
    const scale = 152 / luma;
    nr = clampChannel(nr * scale, 22, 195);
    ng = clampChannel(ng * scale, 22, 185);
    nb = clampChannel(nb * scale, 22, 185);
  } else if (luma < 34) {
    const boost = 1.45;
    nr = clampChannel(nr * boost + 14, 24, 180);
    ng = clampChannel(ng * boost + 8, 16, 160);
    nb = clampChannel(nb * boost + 8, 16, 160);
  }

  return `rgba(${clampChannel(nr, 12, 210)}, ${clampChannel(ng, 12, 195)}, ${clampChannel(nb, 12, 195)}, ${alpha})`;
}

export async function extractAmbientPalette(
  coverUrl?: string,
  options?: { isBhakti?: boolean }
): Promise<AmbientPalette> {
  const fallback = options?.isBhakti ? BHAKTI_FALLBACK : DEFAULT_PALETTE;
  if (!coverUrl || typeof window === "undefined") return fallback;

  const cached = paletteCache.get(coverUrl);
  if (cached) return cached;

  return new Promise<AmbientPalette>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";

    const timeoutId = window.setTimeout(() => {
      resolve(fallback);
    }, 2400);

    img.onload = () => {
      window.clearTimeout(timeoutId);
      try {
        const size = 24;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // Bucket warm/vibrant pixels from upper and mid artwork regions
        let topR = 0;
        let topG = 0;
        let topB = 0;
        let topWeight = 0;

        let vibR = 0;
        let vibG = 0;
        let vibB = 0;
        let vibWeight = 0;

        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

          // Ignore near-black / near-white extremes when weighting dominant color
          if (luma < 18 || luma > 242) continue;

          const baseW = 0.4 + sat * 2.4;
          topR += r * baseW;
          topG += g * baseW;
          topB += b * baseW;
          topWeight += baseW;

          if (sat >= 0.25) {
            const vw = sat * sat * 3;
            vibR += r * vw;
            vibG += g * vw;
            vibB += b * vw;
            vibWeight += vw;
          }
        }

        if (topWeight < 1) {
          paletteCache.set(coverUrl, fallback);
          resolve(fallback);
          return;
        }

        const pR = topR / topWeight;
        const pG = topG / topWeight;
        const pB = topB / topWeight;

        const sR = vibWeight > 0.5 ? vibR / vibWeight : pR * 0.85;
        const sG = vibWeight > 0.5 ? vibG / vibWeight : pG * 0.85;
        const sB = vibWeight > 0.5 ? vibB / vibWeight : pB * 0.85;

        const result: AmbientPalette = {
          primary: toSafeAmbientRgba(pR, pG, pB, 0.46),
          secondary: toSafeAmbientRgba(sR, sG, sB, 0.28),
          accentGlow: toSafeAmbientRgba(sR, sG, sB, 0.24),
          accentRgb: toSpotlightRgb(sR, sG, sB),
          primaryRgb: toSpotlightRgb(pR, pG, pB),
          isDefault: false,
        };
        paletteCache.set(coverUrl, result);
        resolve(result);
      } catch {
        // Cross-origin image tainted canvas — gracefully fall back to subtle matte dark palette
        resolve(fallback);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeoutId);
      resolve(fallback);
    };

    img.src = coverUrl;
  });
}
