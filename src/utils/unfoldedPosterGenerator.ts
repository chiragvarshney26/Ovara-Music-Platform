import type { UnfoldedYearRecap } from "../types/unfolded";
import { formatRecapDurationCompact } from "../services/unfoldedAnalytics";
import { buildApiAssetUrl } from "./format";

const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1920;

async function loadCorsSafeImage(rawUrl?: string): Promise<HTMLImageElement | null> {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const proxiedUrl = trimmed.startsWith("/")
    ? trimmed
    : buildApiAssetUrl(`/unfolded/poster-image?url=${encodeURIComponent(trimmed)}`);

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(proxiedUrl, { signal: controller.signal, mode: "cors" });
    window.clearTimeout(timer);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);

    return await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      };
      img.src = objectUrl;
    });
  } catch {
    return null;
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCroppedCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  focusTop = false
) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = focusTop ? Math.max(0, (ih - sh) * 0.16) : (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 3 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

function drawOvaraMark(ctx: CanvasRenderingContext2D, x: number, y: number, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Faithful OVARA pill/circle brand mark
  const drawPill = (px: number, py: number, pw: number, ph: number, color: string) => {
    ctx.fillStyle = color;
    drawRoundedRect(ctx, px, py, pw, ph, pw / 2);
    ctx.fill();
  };

  drawPill(0, 14, 18, 34, "#F5584E");
  ctx.fillStyle = "#F5584E";
  ctx.beginPath();
  ctx.arc(31, 31, 9, 0, Math.PI * 2);
  ctx.fill();
  drawPill(43, 6, 18, 50, "#EFEDEE");
  drawPill(65, 0, 18, 62, "#EFEDEE");
  ctx.fillStyle = "#F5584E";
  ctx.beginPath();
  ctx.arc(96, 31, 9, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export async function generateUnfoldedPosterBlob(
  recap: UnfoldedYearRecap,
  listenerName?: string
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas context unavailable");
  }

  const topArtist = recap.topArtists[0] || null;
  const topSong = recap.topSong || null;
  const topDirector = recap.topDirectors[0] || null;
  const topGenre = recap.topGenres[0] || null;

  const [songImg, artistImg] = await Promise.all([
    loadCorsSafeImage(topSong?.coverUrl),
    loadCorsSafeImage(topArtist?.profileImage),
  ]);

  // 1. Obsidian studio background + crimson radial lighting
  const bgGrad = ctx.createLinearGradient(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  bgGrad.addColorStop(0, "#070707");
  bgGrad.addColorStop(0.5, "#11080B");
  bgGrad.addColorStop(1, "#070707");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const halo1 = ctx.createRadialGradient(840, 360, 20, 840, 360, 620);
  halo1.addColorStop(0, "rgba(255, 23, 56, 0.34)");
  halo1.addColorStop(0.45, "rgba(169, 0, 32, 0.14)");
  halo1.addColorStop(1, "rgba(7, 7, 7, 0)");
  ctx.fillStyle = halo1;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const halo2 = ctx.createRadialGradient(220, 1480, 20, 220, 1480, 520);
  halo2.addColorStop(0, "rgba(200, 200, 200, 0.10)");
  halo2.addColorStop(1, "rgba(7, 7, 7, 0)");
  ctx.fillStyle = halo2;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Subtle architectural studio frame
  ctx.strokeStyle = "rgba(200, 200, 200, 0.18)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, 44, 44, CANVAS_WIDTH - 88, CANVAS_HEIGHT - 88, 36);
  ctx.stroke();

  // 2. Top Brand Header
  drawOvaraMark(ctx, 92, 94, 0.85);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 34px 'Bricolage Grotesque', 'Plus Jakarta Sans', sans-serif";
  ctx.fillText("OVARA", 192, 134);

  ctx.fillStyle = "#FF1738";
  ctx.font = "700 22px 'Plus Jakarta Sans', sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`UNFOLDED · ${recap.year}`, CANVAS_WIDTH - 92, 132);
  ctx.textAlign = "left";

  // Horizontal metallic hairline
  ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(92, 184);
  ctx.lineTo(CANVAS_WIDTH - 92, 184);
  ctx.stroke();

  // 3. Headline & Listener Name
  ctx.fillStyle = "#C8C8C8";
  ctx.font = "600 26px 'Plus Jakarta Sans', sans-serif";
  const ownerLine = listenerName ? `${listenerName.toUpperCase()} · ANNUAL EDITION` : "ANNUAL EDITION";
  ctx.fillText(fitText(ctx, ownerLine, 880), 92, 242);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 84px 'Bricolage Grotesque', 'Plus Jakarta Sans', sans-serif";
  ctx.fillText(`OVARA UNFOLDED`, 92, 336);
  ctx.fillStyle = "#FF1738";
  ctx.fillText(`${recap.year}`, 92, 424);

  // 4. Visual Centerpiece: Vinyl Disc + Featured Song Cover + Top Artist Portrait
  const artY = 480;
  const sleeveSize = 440;
  const sleeveX = 110;

  // Vinyl disc emerging right behind sleeve
  const discCx = sleeveX + sleeveSize + 100;
  const discCy = artY + sleeveSize / 2;
  const discR = 200;

  ctx.save();
  const discGrad = ctx.createRadialGradient(discCx, discCy, 24, discCx, discCy, discR);
  discGrad.addColorStop(0, "#1E1E1E");
  discGrad.addColorStop(0.35, "#0B0B0B");
  discGrad.addColorStop(0.55, "#191919");
  discGrad.addColorStop(0.85, "#0B0B0B");
  discGrad.addColorStop(1, "#C8C8C8");
  ctx.fillStyle = discGrad;
  ctx.beginPath();
  ctx.arc(discCx, discCy, discR, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(discCx, discCy, 152, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#FF1738";
  ctx.beginPath();
  ctx.arc(discCx, discCy, 64, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#070707";
  ctx.beginPath();
  ctx.arc(discCx, discCy, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Album Sleeve Card
  ctx.save();
  drawRoundedRect(ctx, sleeveX, artY, sleeveSize, sleeveSize, 28);
  ctx.clip();
  if (songImg) {
    drawCroppedCover(ctx, songImg, sleeveX, artY, sleeveSize, sleeveSize, false);
  } else {
    const fallbackGrad = ctx.createLinearGradient(sleeveX, artY, sleeveX + sleeveSize, artY + sleeveSize);
    fallbackGrad.addColorStop(0, "#2A0810");
    fallbackGrad.addColorStop(1, "#111111");
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(sleeveX, artY, sleeveSize, sleeveSize);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 42px 'Bricolage Grotesque', sans-serif";
    ctx.fillText("OVARA", sleeveX + 40, artY + 230);
  }
  ctx.restore();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, sleeveX, artY, sleeveSize, sleeveSize, 28);
  ctx.stroke();

  // Top Artist Circular Medallion floating lower-right
  const portraitR = 118;
  const portraitCx = 860;
  const portraitCy = artY + sleeveSize - 42;
  ctx.save();
  ctx.beginPath();
  ctx.arc(portraitCx, portraitCy, portraitR + 6, 0, Math.PI * 2);
  ctx.fillStyle = "#070707";
  ctx.fill();
  ctx.strokeStyle = "#FF1738";
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(portraitCx, portraitCy, portraitR, 0, Math.PI * 2);
  ctx.clip();
  if (artistImg) {
    drawCroppedCover(
      ctx,
      artistImg,
      portraitCx - portraitR,
      portraitCy - portraitR,
      portraitR * 2,
      portraitR * 2,
      true
    );
  } else {
    ctx.fillStyle = "#191919";
    ctx.fillRect(
      portraitCx - portraitR,
      portraitCy - portraitR,
      portraitR * 2,
      portraitR * 2
    );
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 72px 'Bricolage Grotesque', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((topArtist?.name || "O").slice(0, 1).toUpperCase(), portraitCx, portraitCy + 24);
    ctx.textAlign = "left";
  }
  ctx.restore();

  // 5. Editorial Stat Rows (Clean Two-Column Layout)
  const cardTop = 1040;
  const drawStatBlock = (
    bx: number,
    by: number,
    bw: number,
    label: string,
    val: string,
    sub: string,
    highlight = false
  ) => {
    ctx.fillStyle = "rgba(17, 17, 17, 0.92)";
    drawRoundedRect(ctx, bx, by, bw, 172, 24);
    ctx.fill();
    ctx.strokeStyle = highlight ? "rgba(255, 23, 56, 0.45)" : "rgba(255, 255, 255, 0.1)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = highlight ? "#FF1738" : "#C8C8C8";
    ctx.font = "600 20px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(label.toUpperCase(), bx + 28, by + 44);

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 36px 'Bricolage Grotesque', 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(fitText(ctx, val, bw - 56), bx + 28, by + 100);

    ctx.fillStyle = "#9A9A9A";
    ctx.font = "500 22px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(fitText(ctx, sub, bw - 56), bx + 28, by + 142);
  };

  const listenLabel =
    recap.summary.totalHoursDecimal >= 1
      ? `${recap.summary.totalHoursDecimal} hrs`
      : formatRecapDurationCompact(recap.summary.totalListeningSeconds);

  drawStatBlock(
    92,
    cardTop,
    438,
    "Top Artist",
    topArtist?.name || "Collecting",
    topArtist ? `${topArtist.playCount} plays · ${formatRecapDurationCompact(topArtist.listeningSeconds)}` : "Stream to unlock",
    true
  );

  drawStatBlock(
    550,
    cardTop,
    438,
    "Listening Time",
    listenLabel,
    `${recap.summary.meaningfulPlays} plays · ${recap.summary.uniqueArtistsCount} artists`,
    false
  );

  drawStatBlock(
    92,
    cardTop + 194,
    438,
    "Number One Song",
    topSong?.title || "Collecting",
    topSong ? topSong.artist : "Your #1 track awaits",
    false
  );

  drawStatBlock(
    550,
    cardTop + 194,
    438,
    topDirector ? "Top Music Director" : "Top Genre",
    topDirector ? topDirector.name : topGenre?.label || "Bollywood",
    topDirector
      ? `${topDirector.songCount} ${topDirector.songCount === 1 ? "song" : "songs"}`
      : topGenre
        ? `${topGenre.percentage}% of listening`
        : "Your core sound",
    false
  );

  // 6. Personality Callout Band
  const persY = cardTop + 408;
  ctx.fillStyle = "#12090C";
  drawRoundedRect(ctx, 92, persY, 896, 184, 26);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 23, 56, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#FF1738";
  ctx.font = "600 20px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText("MUSIC PERSONALITY", 124, persY + 46);

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 44px 'Bricolage Grotesque', 'Plus Jakarta Sans', sans-serif";
  ctx.fillText(
    fitText(ctx, recap.personality?.title || "The Listener", 832),
    124,
    persY + 106
  );

  ctx.fillStyle = "#C8C8C8";
  ctx.font = "500 24px 'Plus Jakarta Sans', sans-serif";
  ctx.fillText(
    fitText(
      ctx,
      recap.personality
        ? `${recap.personality.subtitle} · ${recap.personality.supportingStatValue}`
        : `Peak month: ${recap.summary.mostActiveMonthLabel}`,
      832
    ),
    124,
    persY + 150
  );

  // 7. Signature Tagline Footer
  ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
  ctx.beginPath();
  ctx.moveTo(92, 1732);
  ctx.lineTo(CANVAS_WIDTH - 92, 1732);
  ctx.stroke();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 32px 'Bricolage Grotesque', 'Plus Jakarta Sans', sans-serif";
  ctx.fillText("Your Year. Your Sound. Your Story.", 92, 1806);

  ctx.fillStyle = "#C8C8C8";
  ctx.font = "600 22px 'Plus Jakarta Sans', sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`OVARA · ${recap.year}`, CANVAS_WIDTH - 92, 1804);
  ctx.textAlign = "left";

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Poster generation failed"));
      },
      "image/png",
      0.96
    );
  });
}

export async function downloadUnfoldedPoster(
  recap: UnfoldedYearRecap,
  listenerName?: string
): Promise<void> {
  const blob = await generateUnfoldedPosterBlob(recap, listenerName);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `ovara-unfolded-${recap.year}.png`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareUnfoldedPoster(
  recap: UnfoldedYearRecap,
  listenerName?: string
): Promise<"shared" | "copied" | "downloaded"> {
  const topArtist = recap.topArtists[0]?.name || "OVARA";
  const topSong = recap.topSong?.title || "Music";
  const shareText = `My OVARA UNFOLDED ${recap.year}: Top Artist ${topArtist} · #1 Song "${topSong}" · ${recap.personality?.title || "OVARA Listener"}. Your Year. Your Sound. Your Story.`;

  try {
    const blob = await generateUnfoldedPosterBlob(recap, listenerName);
    const file = new File([blob], `ovara-unfolded-${recap.year}.png`, { type: "image/png" });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
    ) {
      await navigator.share({
        title: `OVARA UNFOLDED ${recap.year}`,
        text: shareText,
        files: [file],
      });
      return "shared";
    }
  } catch {
    // Fall through to text share / download
  }

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: `OVARA UNFOLDED ${recap.year}`,
        text: shareText,
      });
      return "shared";
    } catch {
      // User dismissed or share unavailable
    }
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      return "copied";
    } catch {
      // Fallback to PNG download
    }
  }

  await downloadUnfoldedPoster(recap, listenerName);
  return "downloaded";
}
