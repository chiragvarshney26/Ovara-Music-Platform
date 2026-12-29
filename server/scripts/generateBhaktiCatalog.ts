import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import type {
  BhaktiCategorySlug,
  BhaktiMood,
  BhaktiSongEntry,
  DeityId,
} from "../data/bhaktiCatalogTypes.ts";

const YOUTUBE_API_KEY = (process.env.YOUTUBE_API_KEY || "").trim();
if (!YOUTUBE_API_KEY) {
  console.error("YOUTUBE_API_KEY is required to build the verified OVARA BHAKTI catalog.");
  process.exit(1);
}

interface ChannelSeed {
  label: string;
  handleOrId: string;
  isHandle: boolean;
  defaultSinger?: string;
  defaultDeity?: DeityId;
  defaultCategory?: BhaktiCategorySlug;
  defaultLanguage?: string;
}

const OFFICIAL_BHAKTI_CHANNELS: ChannelSeed[] = [
  { label: "T-Series Bhakti Sagar", handleOrId: "UCaayLD9i5x4MmIoVZxXSv_g", isHandle: false },
  { label: "Shemaroo Bhakti", handleOrId: "@ShemarooBhakti", isHandle: true },
  { label: "Saregama Bhakti", handleOrId: "@SaregamaBhakti", isHandle: true },
  { label: "Tips Bhakti", handleOrId: "@TipsBhakti", isHandle: true },
  { label: "Rajshri Soul", handleOrId: "@RajshriSoul", isHandle: true },
  { label: "Sonotek Bhakti", handleOrId: "@SonotekBhakti", isHandle: true },
  { label: "Sanskar TV", handleOrId: "@SanskarTV", isHandle: true },
  { label: "Venus Devotional", handleOrId: "@VenusDevotional", isHandle: true },
  { label: "Ultra Bhakti", handleOrId: "@UltraBhakti", isHandle: true },
  { label: "Nova Spiritual India", handleOrId: "@NovaSpiritualIndia", isHandle: true },
  { label: "Yuki Bhakti", handleOrId: "@YukiMusic", isHandle: true },
  {
    label: "Indresh Upadhyay Official",
    handleOrId: "@Bhaktipath",
    isHandle: true,
    defaultSinger: "Indresh Upadhyay",
    defaultDeity: "krishna",
    defaultCategory: "krishna-bhajans",
  },
  {
    label: "Jaya Kishori Official",
    handleOrId: "@iamjayakishori",
    isHandle: true,
    defaultSinger: "Jaya Kishori",
    defaultDeity: "krishna",
    defaultCategory: "krishna-bhajans",
  },
  {
    label: "Devi Chitralekha Ji",
    handleOrId: "@DeviChitralekhaji",
    isHandle: true,
    defaultSinger: "Devi Chitralekha",
    defaultDeity: "radha-krishna",
    defaultCategory: "radha-krishna-bhajans",
  },
  {
    label: "Chitra Vichitra Ji",
    handleOrId: "@ChitraVichitraMaharaj",
    isHandle: true,
    defaultSinger: "Chitra Vichitra Ji",
    defaultDeity: "radha-krishna",
    defaultCategory: "radha-krishna-bhajans",
  },
  {
    label: "Prem Bhushan Maharaj",
    handleOrId: "@PremBhushanMaharaj",
    isHandle: true,
    defaultSinger: "Prem Bhushan Maharaj",
    defaultDeity: "ram",
    defaultCategory: "ram-bhajans",
  },
];

// Targeted searches ONLY where playlist/channel discovery benefits from explicit artist/deity focus
const TARGETED_SEARCHES: Array<{
  query: string;
  singerHint?: string;
  deityHint?: DeityId;
  categoryHint?: BhaktiCategorySlug;
  languageHint?: string;
  maxResults?: number;
}> = [
  { query: "Indresh Upadhyay Krishna bhajan official", singerHint: "Indresh Upadhyay", deityHint: "krishna", categoryHint: "krishna-bhajans", maxResults: 35 },
  { query: "Anuradha Paudwal Shiv Durga Ganesh bhajan aarti official", singerHint: "Anuradha Paudwal", categoryHint: "aarti-and-mantras", maxResults: 35 },
  { query: "Anup Jalota Krishna bhajan official", singerHint: "Anup Jalota", deityHint: "krishna", categoryHint: "krishna-bhajans", maxResults: 30 },
  { query: "Hariharan Hanuman Chalisa Ram bhajan official", singerHint: "Hariharan", deityHint: "hanuman", categoryHint: "hanuman-bhajans", maxResults: 30 },
  { query: "Narendra Chanchal Mata Rani bhents Navratri official", singerHint: "Narendra Chanchal", deityHint: "durga", categoryHint: "mata-rani-durga-bhajans", maxResults: 30 },
  { query: "Lakhbir Singh Lakha Mata Rani Hanuman Shyam bhajan official", singerHint: "Lakhbir Singh Lakha", deityHint: "durga", categoryHint: "mata-rani-durga-bhajans", maxResults: 35 },
  { query: "Jagjit Singh Krishna Ram bhajan Hey Govind official", singerHint: "Jagjit Singh", deityHint: "krishna", categoryHint: "krishna-bhajans", maxResults: 30 },
  { query: "Kumar Vishu Ram Krishna Hanuman bhajan official", singerHint: "Kumar Vishu", deityHint: "ram", categoryHint: "ram-bhajans", maxResults: 30 },
  { query: "Devi Chitralekha Radha Krishna bhajan sankirtan", singerHint: "Devi Chitralekha", deityHint: "radha-krishna", categoryHint: "radha-krishna-bhajans", maxResults: 30 },
  { query: "Jaya Kishori Krishna bhajan Nani Bai Ko Mayro", singerHint: "Jaya Kishori", deityHint: "krishna", categoryHint: "krishna-bhajans", maxResults: 35 },
  { query: "Prem Bhushan Maharaj Ram bhajan katha official", singerHint: "Prem Bhushan Maharaj", deityHint: "ram", categoryHint: "ram-bhajans", maxResults: 30 },
  { query: "Chitra Vichitra Ji Radha Krishna Vrindavan bhajan", singerHint: "Chitra Vichitra Ji", deityHint: "radha-krishna", categoryHint: "radha-krishna-bhajans", maxResults: 30 },
  { query: "Sanjay Mittal Khatu Shyam Baba bhajan official", singerHint: "Sanjay Mittal", deityHint: "shyam-baba", categoryHint: "shyam-baba-bhajans", maxResults: 35 },
  { query: "Suresh Wadkar Ganesh Aarti Shiv Vishnu bhajan official", singerHint: "Suresh Wadkar", deityHint: "ganesh", categoryHint: "ganesh-bhajans", maxResults: 30 },
  { query: "Ravindra Jain Ramayan bhajan Krishna official", singerHint: "Ravindra Jain", deityHint: "ram", categoryHint: "ram-bhajans", maxResults: 30 },
  { query: "Vinod Agarwal Radha Krishna Vrindavan bhajan", singerHint: "Vinod Agarwal", deityHint: "radha-krishna", categoryHint: "radha-krishna-bhajans", maxResults: 35 },
  { query: "Vishnu Sahasranamam Narayan Hari bhajan M S Subbulakshmi Anuradha", deityHint: "vishnu", categoryHint: "vishnu-narayan-bhajans", maxResults: 30 },
  { query: "Sai Baba bhajan Shirdi Sai aarti kakad official", deityHint: "sai-baba", categoryHint: "sai-baba-bhajans", maxResults: 35 },
  { query: "Sanskrit Stotram Shiv Tandav Lingashtakam Mahishasura Mardini", deityHint: "shiv", categoryHint: "sanskrit-stotras", languageHint: "Sanskrit", maxResults: 35 },
  { query: "Bhagavad Gita chapter recitation Sanskrit Hindi chanting", deityHint: "krishna", categoryHint: "bhagavad-gita", languageHint: "Sanskrit", maxResults: 35 },
  { query: "Vrindavan live kirtan satsang Hare Krishna sankirtan", deityHint: "radha-krishna", categoryHint: "live-kirtans-satsang", maxResults: 35 },
  { query: "Morning bhajans sukh shanti prabhati Gayatri Mantra Suryashtakam", deityHint: "vedic-universal", categoryHint: "morning-bhajans", maxResults: 35 },
  { query: "Ganesh Chaturthi Diwali Janmashtami Ram Navami Mahashivratri bhajan", deityHint: "ganesh", categoryHint: "ganesh-bhajans", maxResults: 35 },
];

const KNOWN_BHAKTI_ARTISTS = [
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
  "Lata Mangeshkar",
  "Asha Bhosle",
  "Shankar Mahadevan",
  "Sonu Nigam",
  "Jubin Nautiyal",
  "Kailash Kher",
  "Pt. Jasraj",
  "M.S. Subbulakshmi",
  "Udit Narayan",
  "Sadhana Sargam",
  "Kavita Krishnamurthy",
  "Hansraj Raghuwanshi",
  "Kanhaiya Mittal",
  "Maithili Thakur",
  "Rajan Ji Maharaj",
  "B Praak",
  "Rasraj Ji Maharaj",
  "Gaurav Krishna Goswami",
  "Brij Ras Rasik",
  "Pankaj Udhas",
  "Mohammed Rafi",
  "Mukesh",
];

const ARTIST_ALIAS_MAP: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\bindresh\s*(?:ji\s*)?upadhyay\b|\bbhaktipath\b/i, canonical: "Indresh Upadhyay" },
  { pattern: /\banuradha\s*paudwal\b/i, canonical: "Anuradha Paudwal" },
  { pattern: /\banup\s*jalota\b|\banoop\s*jalota\b/i, canonical: "Anup Jalota" },
  { pattern: /\bhariharan\b/i, canonical: "Hariharan" },
  { pattern: /\bnarendra\s*chanchal\b/i, canonical: "Narendra Chanchal" },
  { pattern: /\blakhbir\s*singh\s*lakha\b|\blakha\b/i, canonical: "Lakhbir Singh Lakha" },
  { pattern: /\bjagjit\s*singh\b/i, canonical: "Jagjit Singh" },
  { pattern: /\bkumar\s*vishu\b/i, canonical: "Kumar Vishu" },
  { pattern: /\bdevi\s*chitralekha\b|\bchitralekha\b/i, canonical: "Devi Chitralekha" },
  { pattern: /\bjaya\s*kishori\b/i, canonical: "Jaya Kishori" },
  { pattern: /\bprem\s*bhushan\b/i, canonical: "Prem Bhushan Maharaj" },
  { pattern: /\bchitra\s*vichitra\b/i, canonical: "Chitra Vichitra Ji" },
  { pattern: /\bsanjay\s*mittal\b/i, canonical: "Sanjay Mittal" },
  { pattern: /\bsuresh\s*wadkar\b/i, canonical: "Suresh Wadkar" },
  { pattern: /\bravindra\s*jain\b/i, canonical: "Ravindra Jain" },
  { pattern: /\bvinod\s*agarwal\b|\bvinod\s*aggarwal\b/i, canonical: "Vinod Agarwal" },
  { pattern: /\bgulshan\s*kumar\b/i, canonical: "Gulshan Kumar" },
  { pattern: /\bhansraj\s*raghuwanshi\b/i, canonical: "Hansraj Raghuwanshi" },
  { pattern: /\bkanhaiya\s*mittal\b/i, canonical: "Kanhaiya Mittal" },
  { pattern: /\brajan\s*ji\s*maharaj\b/i, canonical: "Rajan Ji Maharaj" },
  { pattern: /\bmaithili\s*thakur\b/i, canonical: "Maithili Thakur" },
  { pattern: /\bgourav\s*krishna|\bgaurav\s*krishna/i, canonical: "Gaurav Krishna Goswami" },
  { pattern: /\bsubbulakshmi\b/i, canonical: "M.S. Subbulakshmi" },
  { pattern: /\bshankar\s*mahadevan\b/i, canonical: "Shankar Mahadevan" },
  { pattern: /\bkailash\s*kher\b/i, canonical: "Kailash Kher" },
  { pattern: /\bjubin\s*nautiyal\b/i, canonical: "Jubin Nautiyal" },
  { pattern: /\bsonu\s*nigam\b/i, canonical: "Sonu Nigam" },
  { pattern: /\blata\s*mangeshkar\b/i, canonical: "Lata Mangeshkar" },
  { pattern: /\bmohammed\s*rafi\b|\bmohd\.?\s*rafi\b/i, canonical: "Mohammed Rafi" },
  { pattern: /\bmukesh\b/i, canonical: "Mukesh" },
  { pattern: /\bjasraj\b/i, canonical: "Pt. Jasraj" },
];

const REJECT_PATTERNS =
  /\b(trailer|teaser|making of|behind the scenes|bts|karaoke|reaction|ringtone|status|shorts|promo|uncut|dialogue|news|debate|politics|roast|vlog|cooking|recipe|makeup|unboxing|gaming|free fire|bgmi|pubg|comedy|prank|horoscope|rashifal|astrology\s*prediction|telugu|tamil|malayalam|kannada|bhojpuri\s*dj|dj\s*remix\s*bass|full\s*movie|serial\s*episode)\b/i;

const OFFICIAL_LABEL_REGEX =
  /\b(t-series\s*bhakti|t-series|shemaroo\s*bhakti|saregama\s*bhakti|tips\s*bhakti|rajshri\s*soul|sonotek\s*bhakti|sanskar|venus\s*devotional|ultra\s*bhakti|nova\s*spiritual|bhaktipath|jaya\s*kishori|chitralekha|chitra\s*vichitra|prem\s*bhushan|zee\s*music|sony\s*music|yuki)\b/i;

const quotaStats = {
  channels: 0,
  playlists: 0,
  playlistItems: 0,
  search: 0,
  videos: 0,
};

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function decodeHtml(text?: string): string {
  if (!text) return "";
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function cleanBhajanTitle(raw: string): string {
  let cleaned = decodeHtml(raw);
  // Trim trailing channel promo pipes cleanly
  const segments = cleaned.split(/\s*[|｜]\s*/).map((s) => s.trim()).filter(Boolean);
  if (segments.length > 0) {
    cleaned = segments[0];
    if (segments[1] && segments[1].length <= 36 && !/bhakti|sagar|subscribe|channel|full\s*video|hd|4k/i.test(segments[1])) {
      // keep helpful second half like "Aarti" or "Hanuman Chalisa" if concise
      if (!/^(official|video|audio|bhajan|song)/i.test(segments[1])) {
        cleaned = `${segments[0]} - ${segments[1]}`;
      }
    }
  }
  cleaned = cleaned
    .replace(/\s*\((?:full\s*(?:video|audio|song|hd)|official\s*(?:video|audio|bhajan)|lyrical|4k|hd|audio|video)\)\s*/gi, " ")
    .replace(/\s*\[(?:full\s*(?:video|audio|song|hd)|official\s*(?:video|audio|bhajan)|lyrical|4k|hd)\]\s*/gi, " ")
    .replace(/\s*#\w+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return cleaned.slice(0, 140);
}

function normalizeDedupKey(title: string, singer: string): string {
  const t = title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(official|full|video|audio|bhajan|hd|4k|lyrical|song)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const s = singer
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${t}::${s}`.slice(0, 260);
}

function detectSingers(title: string, description: string, channelTitle: string, hint?: string): string[] {
  const corpus = `${title} ${channelTitle} ${description.slice(0, 350)}`;
  const found: string[] = [];
  for (const alias of ARTIST_ALIAS_MAP) {
    if (alias.pattern.test(corpus) && !found.includes(alias.canonical)) {
      found.push(alias.canonical);
    }
  }
  if (found.length === 0 && hint && !found.includes(hint)) {
    found.push(hint);
  }
  if (found.length === 0) {
    for (const artist of KNOWN_BHAKTI_ARTISTS) {
      if (corpus.toLowerCase().includes(artist.toLowerCase()) && !found.includes(artist)) {
        found.push(artist);
      }
    }
  }
  if (found.length === 0) {
    const cleanChannel = channelTitle
      .replace(/\s*[-–|]\s*.*$/, "")
      .replace(/\b(official|topic|bhakti|music|tv)\b/gi, "")
      .trim();
    found.push(cleanChannel || channelTitle || "Devotional Ensemble");
  }
  return found.slice(0, 4);
}

function classifyDeityAndCategory(
  title: string,
  description: string,
  collectionTitle: string,
  deityHint?: DeityId,
  categoryHint?: BhaktiCategorySlug
): {
  deity: DeityId;
  primaryCategory: BhaktiCategorySlug;
  categories: BhaktiCategorySlug[];
  isLiveKirtan: boolean;
  mood: BhaktiMood;
  festivalTags: string[];
  language: string;
} {
  const text = `${title} ${collectionTitle} ${description.slice(0, 240)}`.toLowerCase();

  let deity: DeityId = deityHint || "vedic-universal";
  if (/\bradha\s*krishna|\bradhika|\bbihari\s*ji|\bbanke\s*bihari|\bvrindavan|\bradhe\s*radhe|\bbarsana|\bmadhurashtakam/i.test(text)) {
    deity = "radha-krishna";
  } else if (/\bshyam\s*baba|\bkhatu\s*shyam|\bhaare\s*ka\s*sahara|\bshyam\s*dhani|\bbabbar\s*shyam/i.test(text)) {
    deity = "shyam-baba";
  } else if (/\bkrishna|\bgovind|\bgopal|\bkanha|\bmadhav|\bmurli|\bnand\s*lala|\bachyutam|\bvasudev|\byashoda|\bharibol|\bgita\b|\bbhagavad/i.test(text)) {
    deity = "krishna";
  } else if (/\bhanuman|\bbajrang\s*bali|\bchalisa|\bpawan\s*sut|\bankat\s*mochan|\bsankat\s*mochan|\bram\s*doot|\bsunderkand/i.test(text)) {
    deity = "hanuman";
  } else if (/\bram\b|\braghupati|\braghav|\bsiyaram|\bshree\s*ram|\bshri\s*ram|\bayodhya|\bramayan|\bram\s*siya|\bjanaki/i.test(text)) {
    deity = "ram";
  } else if (/\bshiv|\bshiva|\bshankar|\bmahadev|\bbholenath|\bkedarnath|\brudra|\blingashtakam|\btandav|\bom\s*namah\s*shivaya|\bmahakal|\bneelkanth/i.test(text)) {
    deity = "shiv";
  } else if (/\bdurga|\bmata\s*rani|\bambe|\bvaishno|\bsherawali|\bnavratri|\bmaa\b|\blakshmi|\bsaraswati|\bkali|\bchamunda|\bbhawani|\bmahishasura/i.test(text)) {
    deity = "durga";
  } else if (/\bganesh|\bganpati|\bvinayak|\bsiddhivinayak|\bvakratunda|\bgajanan|\bsukh\s*karta|\bjai\s*dev\s*jai\s*dev/i.test(text)) {
    deity = "ganesh";
  } else if (/\bvishnu|\bnarayana|\bnarayan|\bhari\b|\bsahasranamam|\bvenkateswara|\bshantakaram|\bjagdish/i.test(text)) {
    deity = "vishnu";
  } else if (/\bsai\s*baba|\bshirdi|\bom\s*sai|\bsai\s*ram|\bsai\s*nath/i.test(text)) {
    deity = "sai-baba";
  }

  const cats = new Set<BhaktiCategorySlug>();
  if (deity === "krishna") cats.add("krishna-bhajans");
  if (deity === "radha-krishna") {
    cats.add("radha-krishna-bhajans");
    cats.add("krishna-bhajans");
  }
  if (deity === "ram") cats.add("ram-bhajans");
  if (deity === "shiv") cats.add("shiv-bhajans");
  if (deity === "hanuman") cats.add("hanuman-bhajans");
  if (deity === "durga") cats.add("mata-rani-durga-bhajans");
  if (deity === "ganesh") cats.add("ganesh-bhajans");
  if (deity === "vishnu") cats.add("vishnu-narayan-bhajans");
  if (deity === "sai-baba") cats.add("sai-baba-bhajans");
  if (deity === "shyam-baba") cats.add("shyam-baba-bhajans");

  const isGita = /\bbhagavad\s*gita|\bshrimad\s*bhagavad|\bgeeta\s*saar|\bgita\s*(chapter|adhyay|shlok)/i.test(text);
  const isStotra = /\bstotra|\bstotram|\bashtakam|\bsahasranamam|\bkavach|\bchalisa|\bpanchakshara|\btandav|\brudrashtakam/i.test(text);
  const isAartiMantra = /\baarti|\barti\b|\bmantra|\bjaap|\bdhun|\bgayatri|\bmahamrityunjaya|\bom\s*jai\b|\bnamah\b/i.test(text);
  const isLiveKirtan = /\blive\b|\bkirtan|\bsatsang|\bsankirtan|\bkatha|\bvrindavan\s*live|\bpravachan/i.test(text);
  const isMorning = /\bmorning|\bprabhati|\bsubah|\bsuprabhat|\bgayatri|\bkakad|\bsurya/i.test(text);

  if (isGita) cats.add("bhagavad-gita");
  if (isStotra) cats.add("sanskrit-stotras");
  if (isAartiMantra) cats.add("aarti-and-mantras");
  if (isLiveKirtan) cats.add("live-kirtans-satsang");
  if (isMorning) cats.add("morning-bhajans");

  if (categoryHint) cats.add(categoryHint);
  if (cats.size === 0) cats.add("morning-bhajans");

  let primaryCategory: BhaktiCategorySlug = categoryHint || Array.from(cats)[0];
  if (isGita) primaryCategory = "bhagavad-gita";
  else if (isLiveKirtan && categoryHint === "live-kirtans-satsang") primaryCategory = "live-kirtans-satsang";
  else if (isStotra && !/\bchalisa\b/i.test(text) && deity === "vedic-universal") primaryCategory = "sanskrit-stotras";
  else if (deity === "radha-krishna") primaryCategory = "radha-krishna-bhajans";
  else if (deity === "shyam-baba") primaryCategory = "shyam-baba-bhajans";
  else if (deity === "hanuman") primaryCategory = "hanuman-bhajans";
  else if (deity === "krishna") primaryCategory = "krishna-bhajans";
  else if (deity === "ram") primaryCategory = "ram-bhajans";
  else if (deity === "shiv") primaryCategory = "shiv-bhajans";
  else if (deity === "durga") primaryCategory = "mata-rani-durga-bhajans";
  else if (deity === "ganesh") primaryCategory = "ganesh-bhajans";
  else if (deity === "vishnu") primaryCategory = "vishnu-narayan-bhajans";
  else if (deity === "sai-baba") primaryCategory = "sai-baba-bhajans";
  else if (isAartiMantra) primaryCategory = "aarti-and-mantras";

  const festivalTags: string[] = [];
  if (deity === "krishna" || deity === "radha-krishna") festivalTags.push("Janmashtami");
  if (deity === "ram" || deity === "hanuman") festivalTags.push("Ram Navami");
  if (deity === "shiv") festivalTags.push("Mahashivratri");
  if (deity === "durga") festivalTags.push("Navratri");
  if (deity === "ganesh" || deity === "vishnu" || /\blakshmi|\bdiwali|\bdeepavali/i.test(text)) {
    festivalTags.push("Diwali");
  }

  let mood: BhaktiMood = "Peaceful & Meditative";
  if (isLiveKirtan) mood = "Ecstatic Kirtan";
  else if (isAartiMantra) mood = "Sacred Aarti";
  else if (isMorning) mood = "Morning Awakening";
  else if (festivalTags.length > 0 && /\b(dance|dhol|garba|celebrat|holi|bhents|utsav)\b/i.test(text)) {
    mood = "Festival Celebration";
  }

  let language = "Hindi";
  if (/\bsanskrit|\bstotram|\bshloka|\bgeeta|\bgita|\bsahasranamam|\blingashtakam|\btandav|\bgayatri/i.test(text)) {
    language = "Sanskrit";
  } else if (/\bbraj|\bvrindavan|\bradh|\bbarsana/i.test(text)) {
    language = "Braj / Hindi";
  } else if (/\bawadhi|\bchalisa|\bramcharit|\bchaupai/i.test(text)) {
    language = "Awadhi / Hindi";
  }

  return {
    deity,
    primaryCategory,
    categories: Array.from(cats),
    isLiveKirtan,
    mood,
    festivalTags,
    language,
  };
}

async function resolveChannelDetails(seed: ChannelSeed): Promise<{ channelId: string; uploadsPlaylistId?: string } | null> {
  const url = new URL("https://www.googleapis.com/youtube/v3/channels");
  url.searchParams.set("part", "contentDetails,snippet");
  if (seed.isHandle) {
    url.searchParams.set("forHandle", seed.handleOrId.replace(/^@/, ""));
  } else {
    url.searchParams.set("id", seed.handleOrId);
  }
  url.searchParams.set("key", YOUTUBE_API_KEY);
  quotaStats.channels += 1;

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    items?: Array<{ id?: string; contentDetails?: { relatedPlaylists?: { uploads?: string } } }>;
  };
  const item = json.items?.[0];
  if (!item?.id) return null;
  return {
    channelId: item.id,
    uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads,
  };
}

async function fetchChannelPlaylists(channelId: string, max = 25): Promise<Array<{ id: string; title: string; count: number }>> {
  const url = new URL("https://www.googleapis.com/youtube/v3/playlists");
  url.searchParams.set("part", "snippet,contentDetails");
  url.searchParams.set("channelId", channelId);
  url.searchParams.set("maxResults", String(max));
  url.searchParams.set("key", YOUTUBE_API_KEY);
  quotaStats.playlists += 1;

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    items?: Array<{ id?: string; snippet?: { title?: string }; contentDetails?: { itemCount?: number } }>;
  };
  return (json.items || [])
    .filter((p) => Boolean(p.id))
    .map((p) => ({
      id: p.id!,
      title: decodeHtml(p.snippet?.title || "Devotional Collection"),
      count: Number(p.contentDetails?.itemCount || 0),
    }));
}

async function fetchPlaylistVideos(playlistId: string, maxItems = 100): Promise<string[]> {
  const ids: string[] = [];
  let pageToken = "";
  while (ids.length < maxItems) {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.searchParams.set("part", "contentDetails");
    url.searchParams.set("playlistId", playlistId);
    url.searchParams.set("maxResults", "50");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    url.searchParams.set("key", YOUTUBE_API_KEY);
    quotaStats.playlistItems += 1;

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
    if (!res.ok) break;
    const json = (await res.json()) as {
      nextPageToken?: string;
      items?: Array<{ contentDetails?: { videoId?: string } }>;
    };
    for (const item of json.items || []) {
      const vid = item.contentDetails?.videoId;
      if (vid && !ids.includes(vid)) ids.push(vid);
    }
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return ids.slice(0, maxItems);
}

async function fetchSearchVideoIds(query: string, maxResults = 35): Promise<string[]> {
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("type", "video");
  url.searchParams.set("videoEmbeddable", "true");
  url.searchParams.set("maxResults", String(Math.min(50, maxResults)));
  url.searchParams.set("q", query);
  url.searchParams.set("key", YOUTUBE_API_KEY);
  quotaStats.search += 1;

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`YouTube search ${res.status}: ${body.slice(0, 140)}`);
  }
  const json = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> };
  return (json.items || [])
    .map((item) => item.id?.videoId)
    .filter((id): id is string => Boolean(id));
}

async function fetchVideosBatch(videoIds: string[]): Promise<any[]> {
  const results: any[] = [];
  for (let i = 0; i < videoIds.length; i += 50) {
    const slice = videoIds.slice(i, i + 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet,contentDetails,status");
    url.searchParams.set("id", slice.join(","));
    url.searchParams.set("key", YOUTUBE_API_KEY);
    quotaStats.videos += 1;

    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(12000) });
    if (!res.ok) continue;
    const json = (await res.json()) as { items?: any[] };
    results.push(...(json.items || []));
  }
  return results;
}

async function verifyOEmbed(videoId: string): Promise<boolean> {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function mapConcurrent<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let idx = 0;
  async function worker() {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      out[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, worker));
  return out;
}

// Public-domain traditional sacred texts for classical chants/chalisas/aartis/mantras
function attachSacredPublicDomainLyrics(entry: BhaktiSongEntry): void {
  const titleLower = entry.title.toLowerCase();
  if (/hanuman\s*chalisa/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Public Domain Text (Goswami Tulsidas)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "श्रीगुरु चरन सरोज रज, निज मनु मुकुरु सुधारि।" },
      { timeSec: 12, text: "बरनउँ रघुबर बिमल जसु, जो दायकु फल चारि॥" },
      { timeSec: 26, text: "बुद्धिहीन तनु जानिके, सुमिरौं पवन-कुमार।" },
      { timeSec: 40, text: "बल बुधि बिद्या देहु मोहिं, हरहु कलेस बिकार॥" },
      { timeSec: 58, text: "जय हनुमान ज्ञान गुन सागर। जय कपीस तिहुँ लोक उजागर॥" },
      { timeSec: 78, text: "राम दूत अतुलित बल धामा। अंजनि-पुत्र पवनसुत नामा॥" },
      { timeSec: 100, text: "महाबीर बिक्रम बजरंगी। कुमति निवार सुमति के संगी॥" },
      { timeSec: 125, text: "संकट तें हनुमान छुड़ावै। मन क्रम बचन ध्यान जो लावै॥" },
      { timeSec: 155, text: "संकट कटै मिटै सब पीरा। जो सुमिरै हनुमत बलबीरा॥" },
      { timeSec: 190, text: "पवनतनय संकट हरन, मंगल मूरति रूप। राम लखन सीता सहित, हृदय बसहु सुर भूप॥" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  } else if (/gayatri\s*mantra/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Vedic Mantra (Rigveda 3.62.10)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "ॐ भूर्भुवः स्वः" },
      { timeSec: 8, text: "तत्सवितुर्वरेण्यं" },
      { timeSec: 16, text: "भर्गो देवस्य धीमहि" },
      { timeSec: 24, text: "धियो यो नः प्रचोदयात्॥" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  } else if (/om\s*jai\s*jagdish\s*hare/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Aarti (Pandit Shardha Ram Phillauri)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "ॐ जय जगदीश हरे, स्वामी जय जगदीश हरे।" },
      { timeSec: 18, text: "भक्त जनों के संकट, क्षण में दूर करे॥" },
      { timeSec: 38, text: "जो ध्यावे फल पावे, दुःख बिनसे मन का।" },
      { timeSec: 58, text: "सुख सम्पत्ति घर आवे, कष्ट मिटे तन का॥" },
      { timeSec: 80, text: "मात पिता तुम मेरे, शरण गहूँ किसकी।" },
      { timeSec: 102, text: "तुम बिन और न दूजा, आस करूँ जिसकी॥" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  } else if (/aarti\s*kunj\s*bihari/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Krishna Aarti (Public Domain)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "आरती कुंजबिहारी की, श्री गिरिधर कृष्ण मुरारी की।" },
      { timeSec: 22, text: "गले में बैजंती माला, बजावै मुरली मधुर बाला।" },
      { timeSec: 45, text: "श्रवण में कुण्डल झलकाला, नंद के आनंद नंदलाला।" },
      { timeSec: 70, text: "गगन सम अंग कांति काली, राधिका चमक रही आली।" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  } else if (/mahamrityunjaya/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Vedic Mantra (Rigveda 7.59.12)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "ॐ त्र्यम्बकं यजामहे सुगन्धिं पुष्टिवर्धनम्।" },
      { timeSec: 16, text: "उर्वारुकमिव बन्धनान्मृत्योर्मुक्षीय माऽमृतात्॥" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  } else if (/shiv\s*tandav/i.test(titleLower)) {
    entry.lyricsSource = "Traditional Sanskrit Stotram (Public Domain)";
    entry.syncedLyrics = [
      { timeSec: 0, text: "जटाटवीगलज्जलप्रवाहपावितस्थले गलेऽवलम्ब्य लम्बितां भुजङ्गतुङ्गमालिकाम्।" },
      { timeSec: 24, text: "डमड्डमड्डमड्डमन्निनादवड्डमर्वयं चकार चण्डताण्डवं तनोतु नः शिवः शिवम्॥" },
      { timeSec: 52, text: "जटाकटाहसम्भ्रमभ्रमन्निलिम्पनिर्झरी विलोलवीचिवल्लरीविराजमानमूर्धनि।" },
      { timeSec: 80, text: "धगद्धगद्धगज्ज्वलल्ललाटपट्टपावके किशोरचन्द्रशेखरे रतिः प्रतिक्षणं मम॥" },
    ];
    entry.lyrics = entry.syncedLyrics.map((l) => l.text).join("\n");
  }
}

async function main() {
  const candidates = new Map<
    string,
    {
      videoId: string;
      label: string;
      collectionTitle: string;
      singerHint?: string;
      deityHint?: DeityId;
      categoryHint?: BhaktiCategorySlug;
      languageHint?: string;
    }
  >();

  // 1. Channel uploads + official Bhakti playlists (low quota cost!)
  for (const ch of OFFICIAL_BHAKTI_CHANNELS) {
    try {
      const resolved = await resolveChannelDetails(ch);
      if (!resolved) {
        console.log(`Channel resolve skipped: ${ch.label}`);
        continue;
      }
      if (resolved.uploadsPlaylistId) {
        const vids = await fetchPlaylistVideos(resolved.uploadsPlaylistId, 120);
        for (const vid of vids) {
          if (!candidates.has(vid)) {
            candidates.set(vid, {
              videoId: vid,
              label: ch.label,
              collectionTitle: ch.label,
              singerHint: ch.defaultSinger,
              deityHint: ch.defaultDeity,
              categoryHint: ch.defaultCategory,
              languageHint: ch.defaultLanguage,
            });
          }
        }
      }
      const playlists = await fetchChannelPlaylists(resolved.channelId, 20);
      for (const pl of playlists) {
        if (pl.count < 4) continue;
        if (/\b(telugu|tamil|malayalam|kannada|oriya|bhojpuri|shorts|trailer)\b/i.test(pl.title)) continue;
        const vids = await fetchPlaylistVideos(pl.id, 60);
        for (const vid of vids) {
          if (!candidates.has(vid)) {
            candidates.set(vid, {
              videoId: vid,
              label: ch.label,
              collectionTitle: pl.title,
              singerHint: ch.defaultSinger,
              deityHint: ch.defaultDeity,
              categoryHint: ch.defaultCategory,
              languageHint: ch.defaultLanguage,
            });
          }
        }
        if (candidates.size >= 2400) break;
      }
      console.log(`Channel "${ch.label}" -> total candidates: ${candidates.size}`);
    } catch (err) {
      console.warn(`Channel "${ch.label}" error:`, err instanceof Error ? err.message : err);
    }
    await delay(80);
  }

  // 2. Targeted artist, category, Stotra, Bhagavad Gita, and Festival searches
  for (const sq of TARGETED_SEARCHES) {
    try {
      const vids = await fetchSearchVideoIds(sq.query, sq.maxResults || 30);
      for (const vid of vids) {
        if (!candidates.has(vid)) {
          candidates.set(vid, {
            videoId: vid,
            label: "YouTube Official Bhakti",
            collectionTitle: sq.query,
            singerHint: sq.singerHint,
            deityHint: sq.deityHint,
            categoryHint: sq.categoryHint,
            languageHint: sq.languageHint,
          });
        }
      }
    } catch (err) {
      console.warn(`Search stopped on "${sq.query}":`, err instanceof Error ? err.message : err);
      break;
    }
    await delay(80);
  }

  console.log(`Collected ${candidates.size} devotional candidate IDs. Validating via videos.list...`);

  const allIds = Array.from(candidates.keys());
  const videos = await fetchVideosBatch(allIds);
  console.log(`videos.list returned ${videos.length} entries`);

  const validRaw: Array<{ video: any; meta: NonNullable<ReturnType<typeof candidates.get>> }> = [];
  for (const v of videos) {
    const meta = candidates.get(v.id);
    if (!meta) continue;
    if (v.status?.privacyStatus !== "public" || v.status?.embeddable !== true) continue;
    const blocked = v.contentDetails?.regionRestriction?.blocked as string[] | undefined;
    if (blocked && (blocked.includes("IN") || blocked.includes("US"))) continue;

    const duration = parseIsoDurationSeconds(v.contentDetails?.duration);
    if (duration < 60 || duration > 3600) continue; // 1 min to 60 min (handles Chalisa/Stotras/Gita/Live Kirtan)

    const rawTitle = decodeHtml(v.snippet?.title || "");
    if (!rawTitle || REJECT_PATTERNS.test(rawTitle)) continue;

    // Must actually appear devotional unless coming directly from a dedicated Bhakti channel
    const isDedicatedChannel = /bhakti|devotional|soul|sanskar|bhaktipath|jaya\s*kishori|chitralekha|vichitra|bhushan/i.test(
      `${meta.label} ${v.snippet?.channelTitle || ""}`
    );
    const hasDevotionalKeyword =
      /bhajan|aarti|arti|chalisa|mantra|stotra|stotram|kirtan|sankirtan|satsang|katha|krishna|radha|ram|shiv|mahadev|bholenath|hanuman|durga|mata|ganesh|ganpati|vishnu|narayan|sai|shyam|khatu|gita|geeta|gayatri|jaap|dhun|govind|gopal|kanha|prabhu/i.test(
        `${rawTitle} ${meta.collectionTitle}`
      );
    if (!isDedicatedChannel && !hasDevotionalKeyword) continue;

    validRaw.push({ video: v, meta });
  }

  // Prefer official devotional label channels first during dedup
  validRaw.sort((a, b) => {
    const aOff = OFFICIAL_LABEL_REGEX.test(a.video.snippet?.channelTitle || "") ? 1 : 0;
    const bOff = OFFICIAL_LABEL_REGEX.test(b.video.snippet?.channelTitle || "") ? 1 : 0;
    return bOff - aOff;
  });

  const seenKeys = new Set<string>();
  const seenVids = new Set<string>();
  const entries: BhaktiSongEntry[] = [];

  for (const { video, meta } of validRaw) {
    const vid = String(video.id);
    if (seenVids.has(vid)) continue;

    const cleanTitle = cleanBhajanTitle(video.snippet?.title || "");
    if (!cleanTitle || cleanTitle.length < 3) continue;

    const channelTitle = decodeHtml(video.snippet?.channelTitle || meta.label);
    const officialLabel = OFFICIAL_LABEL_REGEX.test(channelTitle) ? channelTitle : meta.label;
    const description = decodeHtml(video.snippet?.description || "");

    const singers = detectSingers(cleanTitle, description, channelTitle, meta.singerHint);
    const primarySinger = singers[0] || "Devotional Ensemble";

    const normKey = normalizeDedupKey(cleanTitle, primarySinger);
    if (seenKeys.has(normKey)) continue;

    const coverImage =
      video.snippet?.thumbnails?.maxres?.url ||
      video.snippet?.thumbnails?.standard?.url ||
      video.snippet?.thumbnails?.high?.url ||
      video.snippet?.thumbnails?.medium?.url ||
      "";
    if (!coverImage) continue;

    const duration = parseIsoDurationSeconds(video.contentDetails?.duration);
    const publishedAt = String(video.snippet?.publishedAt || "");
    const releaseDate = publishedAt ? publishedAt.slice(0, 10) : "";
    const releaseYear = releaseDate ? releaseDate.slice(0, 4) : "";

    const classified = classifyDeityAndCategory(
      cleanTitle,
      description,
      meta.collectionTitle,
      meta.deityHint,
      meta.categoryHint
    );

    const entry: BhaktiSongEntry = {
      id: `youtube:${vid}`,
      title: cleanTitle,
      singer: primarySinger,
      artists: singers,
      deity: classified.deity,
      bhaktiCategory: classified.primaryCategory,
      bhaktiCategories: classified.categories,
      album: meta.collectionTitle && meta.collectionTitle.length <= 64 ? meta.collectionTitle : "OVARA Bhakti Collection",
      releaseYear,
      releaseDate,
      genre: "Devotional",
      language: meta.languageHint || classified.language,
      duration,
      coverImage,
      youtubeVideoId: vid,
      provider: "youtube",
      channelTitle,
      officialLabel,
      playable: true,
      playbackAvailability: "full_available",
      verificationStatus: "verified_direct",
      verifiedAt: new Date().toISOString(),
      externalUrl: `https://www.youtube.com/watch?v=${vid}`,
      isLiveKirtan: classified.isLiveKirtan,
      mood: classified.mood,
      festivalTags: classified.festivalTags,
      sourceCollection: meta.collectionTitle,
    };

    attachSacredPublicDomainLyrics(entry);

    seenVids.add(vid);
    seenKeys.add(normKey);
    entries.push(entry);
  }

  console.log(`Deduplicated ${entries.length} devotional songs. Verifying YouTube oEmbed live embeddability...`);

  const verifiedPlayable: BhaktiSongEntry[] = [];
  const oembedUnavailable: BhaktiSongEntry[] = [];

  const oembedResults = await mapConcurrent(entries, 24, async (item) => {
    const ok = await verifyOEmbed(item.youtubeVideoId);
    return { item, ok };
  });

  for (const { item, ok } of oembedResults) {
    if (ok) {
      verifiedPlayable.push(item);
    } else {
      oembedUnavailable.push({
        ...item,
        playable: false,
        playbackAvailability: "unavailable",
        verificationStatus: "unavailable",
        unavailableReason: "YouTube oEmbed rejected embedding for this devotional video.",
      });
    }
  }

  // Keep verified playable + up to 25 honest oEmbed-unavailable records for transparent badge accuracy
  const finalCatalog = [...verifiedPlayable, ...oembedUnavailable.slice(0, 25)];

  // Write modular TS batch files cleanly under server/data/
  const dataDir = path.resolve(process.cwd(), "server/data");
  fs.mkdirSync(dataDir, { recursive: true });

  // Clean old bhakti batch files if regenerating
  for (const f of fs.readdirSync(dataDir)) {
    if (/^bhaktiCatalogBatch\d+\.ts$/.test(f)) {
      fs.unlinkSync(path.join(dataDir, f));
    }
  }

  const chunkSize = 400;
  const batchImports: string[] = [];
  const batchNames: string[] = [];

  for (let i = 0; i < finalCatalog.length; i += chunkSize) {
    const batchNum = Math.floor(i / chunkSize) + 1;
    const varName = `BHAKTI_CATALOG_BATCH_${batchNum}`;
    const fileName = `bhaktiCatalogBatch${batchNum}.ts`;
    const slice = finalCatalog.slice(i, i + chunkSize);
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
    `  const playable = BHAKTI_CATALOG.filter((s) => s.playable && Boolean(s.youtubeVideoId)).length;\n` +
    `  return { total, playable, unavailable: total - playable };\n` +
    `}\n`;

  fs.writeFileSync(path.join(dataDir, "bhaktiCatalog.ts"), indexContent, "utf8");

  // Report per-category and per-requested-artist coverage
  const byCat: Record<string, number> = {};
  const byArtist: Record<string, number> = {};
  for (const e of finalCatalog) {
    for (const c of e.bhaktiCategories) {
      byCat[c] = (byCat[c] || 0) + 1;
    }
    byArtist[e.singer] = (byArtist[e.singer] || 0) + 1;
  }

  console.log(
    JSON.stringify(
      {
        stage: "completed",
        totalUniqueBhajans: finalCatalog.length,
        verifiedPlayableCount: verifiedPlayable.length,
        unavailableCount: finalCatalog.length - verifiedPlayable.length,
        quotaUnitsApprox:
          quotaStats.channels +
          quotaStats.playlists +
          quotaStats.playlistItems +
          quotaStats.videos +
          quotaStats.search * 100,
        categoriesCoverage: byCat,
        topArtists: Object.entries(byArtist)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 25),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error("Bhakti catalog generation failed:", err);
  process.exit(1);
});
