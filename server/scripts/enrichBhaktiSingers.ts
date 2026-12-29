import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { BHAKTI_CATALOG } from "../data/bhaktiCatalog.ts";
import type { BhaktiSongEntry } from "../data/bhaktiCatalogTypes.ts";

const YOUTUBE_API_KEY = (process.env.YOUTUBE_API_KEY || "").trim();
const JAMENDO_CLIENT_ID = (process.env.JAMENDO_CLIENT_ID || "").trim();

const GENERIC_LABEL_SINGERS = new Set([
  "T",
  "Saregama",
  "Shemaroo",
  "Sonotek",
  "Ultra",
  "Yuki",
  "Rajshri Soul",
  "Nova Spiritual India",
  "Devotional Ensemble",
]);

function stripEmojisAndNoise(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractSingerFromDescription(desc: string, tags: string[] = []): string[] {
  const found: string[] = [];
  const patterns = [
    /(?:^|\n)\s*(?:singer|singers|vocalist|vocals|voice|artist|artists|by|sung by|recited by)\s*[:\-–]\s*([^\n|]+)/gi,
  ];
  for (const pat of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(desc)) !== null) {
      const raw = m[1]
        .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
        .trim();
      for (const part of raw.split(/[,&/]|\band\b/i)) {
        const clean = part.trim();
        if (
          clean.length >= 3 &&
          clean.length <= 42 &&
          !/^(traditional|unknown|various|t-series|shemaroo|saregama|bhakti|na|none|official)$/i.test(clean) &&
          !found.includes(clean)
        ) {
          found.push(clean);
        }
      }
    }
  }
  if (found.length > 0) return found.slice(0, 3);

  // Check tags against known singers
  const known = [
    "Indresh Upadhyay",
    "Anuradha Paudwal",
    "Anup Jalota",
    "Hariharan",
    "Narendra Chanchal",
    "Lakhbir Singh Lakha",
    "Jagjit Singh",
    "Kumar Vishu",
    "Devi Chitralekha",
    "Jaya Kishori",
    "Prem Bhushan Maharaj",
    "Chitra Vichitra Ji",
    "Sanjay Mittal",
    "Suresh Wadkar",
    "Ravindra Jain",
    "Vinod Agarwal",
    "Gulshan Kumar",
    "Hansraj Raghuwanshi",
    "Kanhaiya Mittal",
    "Maithili Thakur",
    "Rajan Ji Maharaj",
    "B Praak",
    "Jubin Nautiyal",
    "Kailash Kher",
    "Sonu Nigam",
    "Shankar Mahadevan",
    "Lata Mangeshkar",
    "Asha Bhosle",
    "Mohammed Rafi",
    "Mukesh",
    "Kavita Krishnamurthy",
    "Sadhana Sargam",
    "Udit Narayan",
    "Pt. Jasraj",
    "M.S. Subbulakshmi",
    "Alka Yagnik",
    "Pandit Sanjeev Abhyankar",
    "Rattan Mohan Sharma",
    "Ashwini Bhide Deshpande",
    "Pamela Jain",
    "Vipin Sachdeva",
    "Trilok Kapoor",
    "Debashish Dasgupta",
    "Sadhvi Purnima",
    "Poonam Didi",
    "Mridul Krishna Shastri",
    "Gaurav Krishna Goswami",
    "Brij Ras Rasik",
    "Rasraj Ji Maharaj",
    "Rakesh Kala",
    "Babla Mehta",
    "Tripti Shakya",
    "Swati Mishra",
    "Agam Aggarwal",
    "Sachet Tandon",
    "Parampara Tandon",
  ];
  const corpus = `${desc.slice(0, 600)} ${tags.join(" ")}`.toLowerCase();
  for (const name of known) {
    if (corpus.includes(name.toLowerCase()) && !found.includes(name)) {
      found.push(name);
    }
  }
  return found.slice(0, 3);
}

async function fetchSnippetDetails(videoIds: string[]): Promise<Map<string, { desc: string; tags: string[] }>> {
  const map = new Map<string, { desc: string; tags: string[] }>();
  if (!YOUTUBE_API_KEY) return map;

  for (let i = 0; i < videoIds.length; i += 50) {
    const slice = videoIds.slice(i, i + 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("id", slice.join(","));
    url.searchParams.set("key", YOUTUBE_API_KEY);
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(12000) });
    if (!res.ok) continue;
    const json = (await res.json()) as { items?: Array<{ id?: string; snippet?: { description?: string; tags?: string[] } }> };
    for (const item of json.items || []) {
      if (item.id) {
        map.set(item.id, {
          desc: item.snippet?.description || "",
          tags: item.snippet?.tags || [],
        });
      }
    }
  }
  return map;
}

async function fetchJamendoDevotional(): Promise<BhaktiSongEntry[]> {
  if (!JAMENDO_CLIENT_ID) return [];
  const tags = ["mantra", "meditation", "indian"];
  const collected: BhaktiSongEntry[] = [];
  const seen = new Set<string>();

  for (const tag of tags) {
    try {
      const url = new URL("https://api.jamendo.com/v3.0/tracks/");
      url.searchParams.set("client_id", JAMENDO_CLIENT_ID);
      url.searchParams.set("format", "json");
      url.searchParams.set("limit", "25");
      url.searchParams.set("tags", tag);
      url.searchParams.set("include", "musicinfo");
      url.searchParams.set("audioformat", "mp32");
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const json = (await res.json()) as { results?: any[] };
      for (const r of json.results || []) {
        const id = `jamendo:${r.id}`;
        if (seen.has(id) || !r.audio || !r.image) continue;
        const dur = Number(r.duration || 0);
        if (dur < 60 || dur > 2400) continue;
        seen.add(id);
        collected.push({
          id,
          title: String(r.name || "Sacred Instrumental").trim(),
          singer: String(r.artist_name || "Jamendo Artist").trim(),
          artists: [String(r.artist_name || "Jamendo Artist").trim()],
          deity: "vedic-universal",
          bhaktiCategory: tag === "mantra" ? "aarti-and-mantras" : "morning-bhajans",
          bhaktiCategories: [tag === "mantra" ? "aarti-and-mantras" : "morning-bhajans"],
          album: String(r.album_name || "Creative Commons Sacred Sounds").trim(),
          releaseYear: r.releasedate ? String(r.releasedate).slice(0, 4) : "",
          releaseDate: r.releasedate ? String(r.releasedate).slice(0, 10) : "",
          genre: "Devotional",
          language: tag === "mantra" ? "Sanskrit" : "Instrumental",
          duration: dur,
          coverImage: String(r.image),
          youtubeVideoId: "",
          audioUrl: String(r.audio),
          provider: "jamendo",
          channelTitle: "Jamendo Creative Commons",
          officialLabel: "Jamendo CC",
          playable: true,
          playbackAvailability: "full_available",
          verificationStatus: "verified_direct",
          verifiedAt: new Date().toISOString(),
          externalUrl: String(r.shareurl || `https://www.jamendo.com/track/${r.id}`),
          isLiveKirtan: false,
          mood: "Peaceful & Meditative",
          festivalTags: [],
          sourceCollection: `Jamendo ${tag}`,
        });
      }
    } catch {
      // ignore non-critical
    }
  }
  return collected;
}

async function main() {
  const needsSingerLookup = BHAKTI_CATALOG.filter((e) => GENERIC_LABEL_SINGERS.has(e.singer)).map((e) => e.youtubeVideoId);
  console.log(`Looking up descriptions/tags for ${needsSingerLookup.length} label-attributed devotional songs...`);

  const detailsMap = await fetchSnippetDetails(needsSingerLookup);
  const cleaned: BhaktiSongEntry[] = [];
  const seenIds = new Set<string>();

  for (const raw of BHAKTI_CATALOG) {
    if (seenIds.has(raw.id)) continue;

    // Filter out pure TV serial scene clips or upcoming festival announcements
    if (/\b(episode\s*\d+|scene\s*\d+|आगामी\s+.*\s+जयंती\s+20\d{2}|serial|mahapuran\s+episode)\b/i.test(raw.title)) {
      continue;
    }

    const cleanTitle = stripEmojisAndNoise(raw.title);
    if (!cleanTitle || cleanTitle.length < 3) continue;

    let singer = raw.singer;
    let artists = [...raw.artists];

    if (GENERIC_LABEL_SINGERS.has(singer)) {
      const det = detailsMap.get(raw.youtubeVideoId);
      const extracted = det ? extractSingerFromDescription(det.desc, det.tags) : [];
      if (extracted.length > 0) {
        singer = extracted[0];
        artists = extracted;
      } else {
        // Keep full official channel label instead of truncated "T"
        singer = raw.channelTitle || raw.officialLabel || "Bhakti Studio";
        artists = [singer];
      }
    }

    seenIds.add(raw.id);
    cleaned.push({
      ...raw,
      title: cleanTitle,
      singer,
      artists,
    });
  }

  const jamendoTracks = await fetchJamendoDevotional();
  for (const jt of jamendoTracks) {
    if (!seenIds.has(jt.id)) {
      seenIds.add(jt.id);
      cleaned.push(jt);
    }
  }

  // Rewrite modular batch files cleanly
  const dataDir = path.resolve(process.cwd(), "server/data");
  for (const f of fs.readdirSync(dataDir)) {
    if (/^bhaktiCatalogBatch\d+\.ts$/.test(f)) {
      fs.unlinkSync(path.join(dataDir, f));
    }
  }

  const chunkSize = 400;
  const batchImports: string[] = [];
  const batchNames: string[] = [];

  for (let i = 0; i < cleaned.length; i += chunkSize) {
    const batchNum = Math.floor(i / chunkSize) + 1;
    const varName = `BHAKTI_CATALOG_BATCH_${batchNum}`;
    const fileName = `bhaktiCatalogBatch${batchNum}.ts`;
    const slice = cleaned.slice(i, i + chunkSize);
    const content =
      `import type { BhaktiSongEntry } from "./bhaktiCatalogTypes.ts";\n\n` +
      `export const ${varName}: BhaktiSongEntry[] = ${JSON.stringify(slice, null, 2)};\n`;
    fs.writeFileSync(path.join(dataDir, fileName), content, "utf8");
    batchImports.push(`import { ${varName} } from "./${fileName}";`);
    batchNames.push(`...${varName}`);
  }

  const indexContent =
    `import type { BhaktiSongEntry } from "./bhaktiCatalogTypes.ts";\n` +
    batchImports.join("\n") +
    `\n\nexport const BHAKTI_CATALOG: BhaktiSongEntry[] = [\n  ${batchNames.join(",\n  ")},\n];\n\n` +
    `export function getBhaktiCatalogCounts() {\n` +
    `  const total = BHAKTI_CATALOG.length;\n` +
    `  const playable = BHAKTI_CATALOG.filter((s) => s.playable && (Boolean(s.youtubeVideoId) || Boolean(s.audioUrl))).length;\n` +
    `  return { total, playable, unavailable: total - playable };\n` +
    `}\n`;

  fs.writeFileSync(path.join(dataDir, "bhaktiCatalog.ts"), indexContent, "utf8");

  const byArtist: Record<string, number> = {};
  for (const e of cleaned) {
    byArtist[e.singer] = (byArtist[e.singer] || 0) + 1;
  }
  console.log(
    JSON.stringify(
      {
        cleanedTotal: cleaned.length,
        jamendoAdded: jamendoTracks.length,
        topArtists: Object.entries(byArtist).sort((a, b) => b[1] - a[1]).slice(0, 25),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
