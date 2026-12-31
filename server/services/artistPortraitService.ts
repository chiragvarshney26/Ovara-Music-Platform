import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { sharedSpotifyProvider } from "../providers/spotifyProvider.ts";
import { isDatabaseReady, upsertArtistPortraitInDb } from "../db/index.ts";

const spotifyProvider = sharedSpotifyProvider;
import type {
  ArtistCropPosition,
  ArtistImageQualityStatus,
  ArtistImageVerificationStatus,
  ArtistPortraitMetadata,
} from "../providers/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORTRAITS_STORE_PATH = path.resolve(__dirname, "../data/artistPortraits.json");

const USER_AGENT = "OVARA-Music-Platform/1.0 (https://ovara.music; artist-portrait-verifier)";

export interface StoredArtistPortraitRecord extends ArtistPortraitMetadata {
  slug: string;
  canonicalName: string;
  aliases: string[];
  width?: number;
  height?: number;
  mimeType?: string;
  rejectionReason?: string;
}

interface PortraitStoreFile {
  version: number;
  updatedAt: string;
  artists: Record<string, StoredArtistPortraitRecord>;
}

const DEFAULT_CROP: ArtistCropPosition = {
  x: 50,
  y: 20,
  objectPosition: "50% 20%",
};

let storeLoaded = false;
let storeDirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const portraitMap = new Map<string, StoredArtistPortraitRecord>();
const aliasIndex = new Map<string, string>(); // normalized alias -> slug
const inFlightResolutions = new Map<string, Promise<StoredArtistPortraitRecord>>();

// Punctuation / spelling / stage-name canonical aliases
const ARTIST_CANONICAL_ALIASES: Record<string, string> = {
  "ar rahman": "A. R. Rahman",
  "a r rahman": "A. R. Rahman",
  "a. r. rahman": "A. R. Rahman",
  "a.r. rahman": "A. R. Rahman",
  "rd burman": "R. D. Burman",
  "r d burman": "R. D. Burman",
  "r. d. burman": "R. D. Burman",
  "r.d. burman": "R. D. Burman",
  "sd burman": "S. D. Burman",
  "s d burman": "S. D. Burman",
  "s. d. burman": "S. D. Burman",
  "sp balasubrahmanyam": "S. P. Balasubrahmanyam",
  "s p balasubrahmanyam": "S. P. Balasubrahmanyam",
  "s. p. balasubrahmanyam": "S. P. Balasubrahmanyam",
  "s.p. balasubrahmanyam": "S. P. Balasubrahmanyam",
  "kj yesudas": "K. J. Yesudas",
  "k j yesudas": "K. J. Yesudas",
  "k. j. yesudas": "K. J. Yesudas",
  "yesudas": "K. J. Yesudas",
  "ks chithra": "K. S. Chithra",
  "k s chithra": "K. S. Chithra",
  "k. s. chithra": "K. S. Chithra",
  "ms subbulakshmi": "M. S. Subbulakshmi",
  "m. s. subbulakshmi": "M. S. Subbulakshmi",
  "lakhbir singh lakha": "Lakhbir Singh Lakkha",
  "lakhbir singh lakkha": "Lakhbir Singh Lakkha",
  "nadeem shravan": "Nadeem-Shravan",
  "nadeem - shravan": "Nadeem-Shravan",
  "laxmikant pyarelal": "Laxmikant-Pyarelal",
  "laxmikant - pyarelal": "Laxmikant-Pyarelal",
  "kalyanji anandji": "Kalyanji-Anandji",
  "kalyanji - anandji": "Kalyanji-Anandji",
  "vishal shekhar": "Vishal-Shekhar",
  "vishal - shekhar": "Vishal-Shekhar",
  "salim sulaiman": "Salim-Sulaiman",
  "ajay atul": "Ajay-Atul",
  "sachet parampara": "Sachet-Parampara",
  "jatin lalit": "Jatin-Lalit",
  "sachin jigar": "Sachin-Jigar",
  "shankar ehsaan loy": "Shankar-Ehsaan-Loy",
  "shankar mahdevan": "Shankar Mahadevan",
  "tripti shaqya": "Tripti Shakya",
  "yo yo honey singh": "Yo Yo Honey Singh",
  "kk": "Krishnakumar Kunnath",
  "k k": "Krishnakumar Kunnath",
  "krishnakumar kunnath": "Krishnakumar Kunnath",
  "hardy sandhu": "Harrdy Sandhu",
  "babu maan": "Babbu Maan",
  "abhijeet": "Abhijeet Bhattacharya",
  "pandit bhimsen joshi": "Bhimsen Joshi",
  "pandit jasraj": "Jasraj",
  "premanand ji maharaj": "Premanand Ji Maharaj",
  "premanand maharaj": "Premanand Ji Maharaj",
  "premanand govind sharan": "Premanand Ji Maharaj",
  "shri hit premanand govind sharan": "Premanand Ji Maharaj",
  "aniruddhacharya": "Aniruddhacharya Ji",
  "aniruddhacharya ji": "Aniruddhacharya Ji",
  "aniruddhacharya ji maharaj": "Aniruddhacharya Ji",
  "pujya aniruddhacharya ji": "Aniruddhacharya Ji",
  "kanhaiya mittal": "Kanhaiya Mittal",
  "kanhiya mittal": "Kanhaiya Mittal",
  "kanhaiya mittal ji": "Kanhaiya Mittal",
  "indresh upadhyay": "Indresh Upadhyay",
  "indresh upadhyay ji": "Indresh Upadhyay",
  "acharya indresh upadhyay": "Indresh Upadhyay",
  "pujya indresh upadhyay ji": "Indresh Upadhyay",
  "dhirendra krishna shastri": "Dhirendra Krishna Shastri",
  "bageshwar dham": "Dhirendra Krishna Shastri",
  "pujya rajan ji maharaj": "Pujya Rajan Ji",
  "pujya rajan ji": "Pujya Rajan Ji",
  "rajan ji maharaj": "Pujya Rajan Ji",
  "pujya devkinandan thakur": "Pujya Devkinandan Thakur",
  "pujya devkinandan thakur ji": "Pujya Devkinandan Thakur",
  "devkinandan thakur ji": "Pujya Devkinandan Thakur",
  "devkinandan thakur": "Pujya Devkinandan Thakur",
  "pujya prembhushan ji maharaj": "Prembhushan Ji Maharaj",
  "prem bhushan maharaj": "Prembhushan Ji Maharaj",
  "baba chitra vichitra ji": "Chitra Vichitra Ji",
  "baba chitra vichitra": "Chitra Vichitra Ji",
  "hari om sharan": "Hari Om Sharan",
  "parampara thakur": "Parampara Tandon",
  "chinmayi": "Chinmayi Sripada",
  "shreya ghosal": "Shreya Ghoshal",
  "mm kreem": "M. M. Keeravani",
  "m m kreem": "M. M. Keeravani",
  "m.m.kreem": "M. M. Keeravani",
  "m.m. kreem": "M. M. Keeravani",
  "sukhbir": "Sukhbir",
  "sukhbir (singer)": "Sukhbir",
  "smt hema malini": "Hema Malini",
  "sajid - wajid": "Sajid-Wajid",
  "sajid wajid": "Sajid-Wajid",
  "shaan": "Shaan",
  "arko": "Arko Pravo Mukherjee",
  "akasa": "Akasa Singh",
  "wajid": "Wajid Khan",
  "taylor swi": "Taylor Swift",
  "amitabha bhattacharya": "Amitabh Bhattacharya",
  "akriti kakkar": "Akriti Kakar",
  "shailendra bharti": "Shailendra Bhartti",
  "shailendra bhartti": "Shailendra Bhartti",
  "sanjeev darshan": "Sanjeev-Darshan",
  "sanjeev - darshan": "Sanjeev-Darshan",
  "dilip sen sameer sen": "Dilip Sen-Sameer Sen",
  "dilip sen - sameer sen": "Dilip Sen-Sameer Sen",
  "sidhu moosewala": "Sidhu Moose Wala",
  "gulshan kumar": "Gulshan Kumar",
  "anuradha paudwal": "Anuradha Paudwal",
  "tulsi kumar": "Tulsi Kumar",
  "rochak kohli": "Rochak Kohli",
};

// Disambiguated Wikipedia queries (EN and optional regional wikis)
const WIKIPEDIA_DISAMBIGUATION: Record<string, { en?: string[]; hi?: string[]; pa?: string[] }> = {
  "krishnakumar kunnath": { en: ["KK (singer)", "Krishnakumar Kunnath"] },
  "kk": { en: ["KK (singer)", "Krishnakumar Kunnath"] },
  "pritam": { en: ["Pritam (composer)", "Pritam Chakraborty"] },
  "pritam chakraborty": { en: ["Pritam Chakraborty", "Pritam"] },
  "jagjit singh": { en: ["Jagjit Singh (singer)", "Jagjit Singh"] },
  "hariharan": { en: ["Hariharan (singer)"] },
  "mukesh": { en: ["Mukesh (singer)"] },
  "shaan": { en: ["Shaan (singer)"] },
  "sukhbir": { en: ["Sukhbir (singer)"] },
  "hema malini": { en: ["Hema Malini"] },
  "sajid wajid": { en: ["Sajid–Wajid", "Sajid-Wajid"] },
  "sajid-wajid": { en: ["Sajid–Wajid", "Sajid-Wajid"] },
  "dilip sen sameer sen": { en: ["Dilip Sen–Sameer Sen", "Dilip Sen-Sameer Sen"] },
  "dilip sen-sameer sen": { en: ["Dilip Sen–Sameer Sen", "Dilip Sen-Sameer Sen"] },
  "sanjeev darshan": { en: ["Sanjeev–Darshan", "Sanjeev-Darshan"] },
  "sanjeev-darshan": { en: ["Sanjeev–Darshan", "Sanjeev-Darshan"] },
  "arko pravo mukherjee": { en: ["Arko Pravo Mukherjee"] },
  "akasa singh": { en: ["Akasa Singh"] },
  "wajid khan": { en: ["Wajid Khan (composer)", "Sajid–Wajid"] },
  "rochak kohli": { en: ["Rochak Kohli"] },
  "gulshan kumar": { en: ["Gulshan Kumar"] },
  "taylor swift": { en: ["Taylor Swift"] },
  "hitesh sonik": { en: ["Hitesh Sonik"] },
  "labh janjua": { en: ["Labh Janjua"] },
  "mohammed irfan": { en: ["Mohammed Irfan (singer)", "Mohammed Irfan"] },
  "shilpi raj": { en: ["Shilpi Raj"], hi: ["शिल्पी राज"] },
  "amitabh bhattacharya": { en: ["Amitabh Bhattacharya"] },
  "akriti kakar": { en: ["Akriti Kakar"] },
  "vishal dadlani": { en: ["Vishal Dadlani"] },
  "neeti mohan": { en: ["Neeti Mohan"] },
  "tanishk bagchi": { en: ["Tanishk Bagchi"] },
  "himesh reshammiya": { en: ["Himesh Reshammiya"] },
  "anuradha paudwal": { en: ["Anuradha Paudwal"] },
  "tulsi kumar": { en: ["Tulsi Kumar"] },
  "amit kumar": { en: ["Amit Kumar (singer)", "Amit Kumar"] },
  "badshah": { en: ["Badshah (rapper)"] },
  "king": { en: ["King (Indian singer)", "Arpan Kumar Chandel"] },
  "divine": { en: ["Divine (rapper)"] },
  "shubh": { en: ["Shubh (singer)"] },
  "jaani": { en: ["Jaani (songwriter)"] },
  "vishal mishra": { en: ["Vishal Mishra (composer)"] },
  "papon": { en: ["Papon (singer)", "Angaraag Mahanta"] },
  "shankar": { en: ["Shankar Mahadevan"] },
  "devi chitralekha": { hi: ["देवी चित्रलेखा"], en: ["Devi Chitralekha"] },
  "aniruddhacharya": { hi: ["अनिरुद्धाचार्य"], en: ["Aniruddhacharya"] },
  "premanand govind sharan": { hi: ["प्रेमानंद गोविंद शरण", "प्रेमानंद जी महाराज"], en: ["Premanand Govind Sharan"] },
  "dhirendra krishna shastri": { en: ["Dhirendra Krishna Shastri"], hi: ["धीरेंद्र कृष्ण शास्त्री"] },
  "pujya rajan ji": { hi: ["राजन जी महाराज"], en: ["Rajan Ji Maharaj"] },
  "pujya devkinandan thakur": { hi: ["देवकीनंदन ठाकुर"], en: ["Devkinandan Thakur"] },
  "hari om sharan": { hi: ["हरि ओम शरण"], en: ["Hari Om Sharan"] },
  "lakhbir singh lakkha": { hi: ["लखबीर सिंह लक्खा"], en: ["Lakhbir Singh Lakkha (singer)"] },
  "narendra chanchal": { en: ["Narendra Chanchal"] },
  "ravindra jain": { en: ["Ravindra Jain"] },
  "jaya kishori": { en: ["Jaya Kishori"], hi: ["जया किशोरी"] },
  "anup jalota": { en: ["Anup Jalota"] },
  "suresh wadkar": { en: ["Suresh Wadkar"] },
  "kailash kher": { en: ["Kailash Kher"] },
  "hansraj raghuwanshi": { en: ["Hansraj Raghuwanshi"] },
  "sachet-parampara": { en: ["Sachet–Parampara", "Sachet-Parampara"] },
  "sachin-jigar": { en: ["Sachin–Jigar", "Sachin-Jigar"] },
  "shankar-ehsaan-loy": { en: ["Shankar–Ehsaan–Loy", "Shankar-Ehsaan-Loy"] },
  "vishal-shekhar": { en: ["Vishal–Shekhar", "Vishal-Shekhar"] },
  "nadeem-shravan": { en: ["Nadeem–Shravan", "Nadeem-Shravan"] },
  "laxmikant-pyarelal": { en: ["Laxmikant–Pyarelal", "Laxmikant-Pyarelal"] },
  "kalyanji-anandji": { en: ["Kalyanji–Anandji", "Kalyanji-Anandji"] },
  "salim-sulaiman": { en: ["Salim–Sulaiman", "Salim-Sulaiman"] },
  "ajay-atul": { en: ["Ajay–Atul", "Ajay-Atul"] },
  "jatin-lalit": { en: ["Jatin–Lalit", "Jatin-Lalit"] },
  "krsna": { en: ["KR$NA", "Krishna Kaul"] },
  "kr$na": { en: ["KR$NA"] },
  "bhimsen joshi": { en: ["Bhimsen Joshi"] },
  "jasraj": { en: ["Jasraj", "Pandit Jasraj"] },
  "abhijeet bhattacharya": { en: ["Abhijeet Bhattacharya"] },
  "parampara tandon": { en: ["Parampara Thakur", "Parampara Tandon"] },
  "maithili thakur": { en: ["Maithili Thakur"] },
  "sapna choudhary": { en: ["Sapna Choudhary"] },
  "masoom sharma": { en: ["Masoom Sharma"], hi: ["मासूम शर्मा"] },
  "gulzaar chhaniwala": { en: ["Gulzaar Chhaniwala"], hi: ["गुलज़ार छानीवाला"] },
  "renuka panwar": { en: ["Renuka Panwar"], hi: ["रेणुका पंवार"] },
  "karan aujla": { en: ["Karan Aujla"], pa: ["ਕਰਨ ਔਜਲਾ"] },
  "ap dhillon": { en: ["AP Dhillon"] },
  "sidhu moose wala": { en: ["Sidhu Moose Wala"], pa: ["ਸਿੱਧੂ ਮੂਸੇ ਵਾਲਾ"] },
  "diljit dosanjh": { en: ["Diljit Dosanjh"], pa: ["ਦਿਲਜੀਤ ਦੋਸਾਂਝ"] },
  "babbu maan": { en: ["Babbu Maan"], pa: ["ਬੱਬੂ ਮਾਨ"] },
  "satinder sartaaj": { en: ["Satinder Sartaaj"], pa: ["ਸਤਿੰਦਰ ਸਰਤਾਜ"] },
  "gurdas maan": { en: ["Gurdas Maan"], pa: ["ਗੁਰਦਾਸ ਮਾਨ"] },
  "daler mehndi": { en: ["Daler Mehndi"], pa: ["ਦਲੇਰ ਮਹਿੰਦੀ"] },
  "ash king": { en: ["Ash King"] },
  "sanam puri": { en: ["Sanam Puri", "Sanam (band)"] },
  "mustafa zahid": { en: ["Mustafa Zahid"] },
  "madhushree": { en: ["Madhushree"] },
  "jyotica tangri": { en: ["Jyotica Tangri"] },
  "neelkamal singh": { en: ["Neelkamal Singh"], hi: ["नीलकमल सिंह"] },
  "mohan kanan": { en: ["Mohan Kanan", "Agnee (band)"] },
  "suzanne d mello": { en: ["Suzanne D'Mello"] },
};

// Label/channel names that are NOT real artists or singers
const NON_ARTIST_CREDITS = new Set([
  "unknown artist",
  "various artists",
  "t-series",
  "t series",
  "t-series bhakti sagar",
  "zee music",
  "zee music company",
  "sony music india",
  "sony music",
  "speed records",
  "tips official",
  "tips music",
  "saregama",
  "saregama bhakti",
  "shemaroo",
  "shemaroo bhakti",
  "yrf",
  "yash raj films",
  "bhajan marg",
  "pocket fun",
  "sonotek",
  "venus",
  "venus devotional",
  "rajshri soul",
  "times music",
  "times music spiritual",
  "spiritual mantra",
  "instrumental - topic",
  "instrumental",
  "various",
  "soundtrack",
  "original soundtrack",
  "bollywood",
  "traditional",
  "silence",
]);

const MUSIC_OR_SPIRITUAL_ROLE_REGEX =
  /\b(singer|playback|vocalist|musician|composer|rapper|songwriter|lyricist|band|musical|duo|trio|dj|record producer|music director|recording artist|ghazal|qawwali|bhajan|kirtan|devotional|spiritual|motivational speaker|religious speaker|public speaker|spiritual figure|preacher|orator|saint|katha|kathavachak|artist|performer|actor-singer|classical|hindustani|carnatic|sitar|tabla|flautist|flute)\b/i;

const NON_MUSIC_OR_DISAMBIG_REJECT_REGEX =
  /\b(disambiguation|refer to|may refer|19\d{2}\s+film|20\d{2}\s+film|indian\s+film|hindi\s+film|punjabi\s+film|television series|tv series|episode|album by|song by|soundtrack|field hockey|cricketer|footballer|kabushiki|corporation|limited|company|political party|village in|district in|railway station|uc berkeley|professor of)\b/i;

const HINDI_MUSIC_ROLE_REGEX =
  /(गायक|गायिका|पार्श्व|संगीतकार|गीतकार|रैपर|भजन|कीर्तन|कथावाचक|प्रवचन|संत|अभिनेता|कलाकार|म्यूजिक)/;

export function normalizeArtistMatchKey(raw: string): string {
  return String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/\b(official|vevo|music)\b/gi, (m) => (m.toLowerCase() === "music" ? "music" : ""))
    .replace(/&/g, " and ")
    .replace(/[^a-zA-Z0-9\u0900-\u097F\u0A00-\u0A7F]+/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifyArtistName(raw: string): string {
  const key = normalizeArtistMatchKey(raw);
  return key.replace(/\s+/g, "-") || "artist";
}

export function canonicalizeArtistName(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const compact = cleaned
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.\-_]/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
  if (ARTIST_CANONICAL_ALIASES[compact]) {
    return ARTIST_CANONICAL_ALIASES[compact];
  }
  const lower = cleaned.toLowerCase();
  if (ARTIST_CANONICAL_ALIASES[lower]) {
    return ARTIST_CANONICAL_ALIASES[lower];
  }
  return cleaned;
}

export function isNonArtistCreditName(raw: string): boolean {
  const lower = String(raw || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  if (!lower || lower.length < 2) return true;
  if (NON_ARTIST_CREDITS.has(lower)) return true;
  if (/\b(topic|records|films|entertainment|studios|channel|network|tv|media|productions|bhakti sagar)\b/i.test(lower)) {
    return true;
  }
  return false;
}

export function isDisallowedArtistPortraitUrl(url?: string | null): boolean {
  const raw = String(url || "").trim();
  if (!raw) return true;
  if (/^\/assets\/artists\/[a-z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(raw)) {
    return false;
  }
  if (!/^https?:\/\//i.test(raw)) return true;
  const lower = raw.toLowerCase();

  // Never allow YouTube video thumbnails
  if (
    lower.includes("i.ytimg.com") ||
    lower.includes("img.youtube.com") ||
    lower.includes("ytimg.com/vi")
  ) {
    return true;
  }

  // Never allow Apple Music / iTunes album or song artwork paths
  if (lower.includes("mzstatic.com") && /\/image\/thumb\/music\d*\//i.test(raw)) {
    return true;
  }
  if (lower.includes("coverartarchive.org")) {
    return true;
  }
  if (/\/(cover|album|artwork)\.(jpg|jpeg|png|webp)(\?|$)/i.test(lower)) {
    return true;
  }

  // Reject non-portrait formats & generic Wikimedia UI icons/placeholders
  if (/\.(svg|gif|ico|pdf|djvu|tif|tiff)(\?|$)/i.test(lower)) {
    return true;
  }
  if (
    /(flag_of_|commons-logo|wiki_letter|question_book|nuvola_|crystal_clear_|ambox_|symbol_|replace_this_image|no_image|placeholder|portrait_placeholder|default_avatar|silhouette|blue_pencil|oojs_ui|edit-clear|sound-icon)/i.test(
      lower
    )
  ) {
    return true;
  }

  return false;
}

export function isAllowedArtistPortraitUrl(url?: string | null): boolean {
  return !isDisallowedArtistPortraitUrl(url);
}

function ensureStoreLoaded(): void {
  if (storeLoaded) return;
  storeLoaded = true;
  try {
    if (!fs.existsSync(PORTRAITS_STORE_PATH)) return;
    const raw = fs.readFileSync(PORTRAITS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as PortraitStoreFile;
    if (!parsed || typeof parsed !== "object" || !parsed.artists) return;
    for (const [slug, rec] of Object.entries(parsed.artists)) {
      if (!rec || typeof rec !== "object") continue;
      // Enforce strict URL guard on load so polluted URLs can never sneak in
      const validUrl =
        rec.imageVerificationStatus === "verified" && isAllowedArtistPortraitUrl(rec.profileImage);
      const normalizedRec: StoredArtistPortraitRecord = {
        ...rec,
        slug,
        profileImage: validUrl ? rec.profileImage : "",
        imageVerificationStatus: validUrl
          ? "verified"
          : rec.imageVerificationStatus === "rejected"
          ? "rejected"
          : "image_pending",
        cropPosition: rec.cropPosition?.objectPosition ? rec.cropPosition : { ...DEFAULT_CROP },
        aliases: Array.isArray(rec.aliases) ? rec.aliases : [rec.canonicalName],
      };
      portraitMap.set(slug, normalizedRec);
      aliasIndex.set(normalizeArtistMatchKey(normalizedRec.canonicalName), slug);
      for (const alias of normalizedRec.aliases) {
        const k = normalizeArtistMatchKey(alias);
        if (k) aliasIndex.set(k, slug);
      }
    }
  } catch {
    // Start fresh if file missing or unreadable
  }
}

export function flushPortraitStoreNow(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  try {
    const dir = path.dirname(PORTRAITS_STORE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const serialized: PortraitStoreFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      artists: Object.fromEntries(portraitMap.entries()),
    };
    fs.writeFileSync(PORTRAITS_STORE_PATH, JSON.stringify(serialized, null, 2), "utf8");
    storeDirty = false;
  } catch {
    // Non-fatal persistence failure
  }
}

function scheduleStoreFlush(): void {
  storeDirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushPortraitStoreNow();
  }, 800);
}

function savePortraitRecord(record: StoredArtistPortraitRecord, syncDb = true): void {
  ensureStoreLoaded();
  portraitMap.set(record.slug, record);
  aliasIndex.set(normalizeArtistMatchKey(record.canonicalName), record.slug);
  for (const alias of record.aliases) {
    const k = normalizeArtistMatchKey(alias);
    if (k) aliasIndex.set(k, record.slug);
  }
  scheduleStoreFlush();

  if (syncDb && isDatabaseReady()) {
    void upsertArtistPortraitInDb({
      id: `artist:${record.slug}`,
      name: record.canonicalName,
      normalizedName: normalizeArtistMatchKey(record.canonicalName),
      profileImage: record.profileImage,
      originalImageUrl: record.originalImageUrl,
      optimizedImageUrl: record.optimizedImageUrl,
      imageSource: record.imageSource,
      imageAttribution: record.imageAttribution,
      imageVerificationStatus: record.imageVerificationStatus,
      imageQualityStatus: record.imageQualityStatus,
      cropPosition: record.cropPosition,
      lastImageVerifiedAt: record.lastImageVerifiedAt,
    });
  }
}

export function getStoredPortraitRecord(nameOrSlug: string): StoredArtistPortraitRecord | null {
  ensureStoreLoaded();
  const raw = String(nameOrSlug || "").trim();
  if (!raw) return null;

  const directSlug = slugifyArtistName(raw);
  if (portraitMap.has(directSlug)) {
    return portraitMap.get(directSlug) || null;
  }

  const canonical = canonicalizeArtistName(raw);
  const canonSlug = slugifyArtistName(canonical);
  if (portraitMap.has(canonSlug)) {
    return portraitMap.get(canonSlug) || null;
  }

  const key = normalizeArtistMatchKey(raw);
  const canonKey = normalizeArtistMatchKey(canonical);
  const mappedSlug = aliasIndex.get(key) || aliasIndex.get(canonKey);
  if (mappedSlug && portraitMap.has(mappedSlug)) {
    return portraitMap.get(mappedSlug) || null;
  }

  // Fallback compact matching ignoring punctuation/spaces (e.g. "arrahman" vs "a r rahman")
  const compact = key.replace(/\s+/g, "");
  if (compact.length >= 4) {
    for (const [aliasKey, slug] of aliasIndex.entries()) {
      if (aliasKey.replace(/\s+/g, "") === compact && portraitMap.has(slug)) {
        return portraitMap.get(slug) || null;
      }
    }
  }
  return null;
}

/**
 * Synchronous, zero-latency lookup used by all API endpoints & DTO builders.
 * STRICT RULE: Never returns song thumbnails, album covers, or unverified URLs.
 */
export function getVerifiedArtistPortrait(nameOrSlug: string): ArtistPortraitMetadata {
  const rec = getStoredPortraitRecord(nameOrSlug);
  if (rec && rec.imageVerificationStatus === "verified" && isAllowedArtistPortraitUrl(rec.profileImage)) {
    return {
      profileImage: rec.profileImage,
      originalImageUrl: rec.originalImageUrl || rec.profileImage,
      optimizedImageUrl: rec.optimizedImageUrl || rec.profileImage,
      imageSource: rec.imageSource,
      imageAttribution: rec.imageAttribution,
      imageVerificationStatus: "verified",
      imageQualityStatus: rec.imageQualityStatus || "medium",
      cropPosition: rec.cropPosition || { ...DEFAULT_CROP },
      lastImageVerifiedAt: rec.lastImageVerifiedAt,
    };
  }
  return {
    profileImage: "",
    originalImageUrl: "",
    optimizedImageUrl: "",
    imageSource: rec?.imageSource || "",
    imageAttribution: "",
    imageVerificationStatus: "image_pending",
    imageQualityStatus: "unknown",
    cropPosition: { ...DEFAULT_CROP },
    lastImageVerifiedAt: rec?.lastImageVerifiedAt,
  };
}

export function getAllStoredPortraitRecords(): StoredArtistPortraitRecord[] {
  ensureStoreLoaded();
  return Array.from(portraitMap.values());
}

// ============================================================================
// Pure-JS Raster Image Verification & Face-Aware Crop Positioning
// ============================================================================

function parseImageDimensions(buf: Buffer): { width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0 && width < 20000 && height < 20000) {
      return { width, height };
    }
  }

  // WebP signature: RIFF....WEBP
  if (
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      if (width > 0 && height > 0) return { width, height };
    }
    if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    }
    if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (((b1 & 0x3f) << 8) | b0);
      const height = 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
      if (width > 0 && height > 0) return { width, height };
    }
  }

  // JPEG signature: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const segmentLen = buf.readUInt16BE(offset + 2);
      if (segmentLen < 2) break;
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 9 <= buf.length) {
          const height = buf.readUInt16BE(offset + 5);
          const width = buf.readUInt16BE(offset + 7);
          if (width > 0 && height > 0 && width < 20000 && height < 20000) {
            return { width, height };
          }
        }
        break;
      }
      offset += 2 + segmentLen;
    }
  }

  return null;
}

export function computeFaceCropPosition(width?: number, height?: number): ArtistCropPosition {
  if (!width || !height || width <= 0 || height <= 0) {
    return { x: 50, y: 20, objectPosition: "50% 20%" };
  }
  const ratio = width / height;
  if (ratio < 0.85) {
    // Tall portrait (standard Wikipedia/Commons photo): anchor near upper-top to avoid clipping head/eyes
    return { x: 50, y: 16, objectPosition: "50% 16%" };
  }
  if (ratio <= 1.15) {
    // Square headshot (Apple Music 600x600 / YouTube avatar 800x800 / Spotify 640x640)
    return { x: 50, y: 22, objectPosition: "50% 22%" };
  }
  // Wide press/stage shot: center horizontally, bias upper-middle for heads
  return { x: 50, y: 26, objectPosition: "50% 26%" };
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      if (res.status === 429 || res.status === 503) {
        clearTimeout(timer);
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        return null;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 9000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function verifyAndInspectImage(
  candidateUrl: string
): Promise<{
  ok: boolean;
  finalUrl: string;
  width?: number;
  height?: number;
  mimeType?: string;
  qualityStatus: ArtistImageQualityStatus;
  cropPosition: ArtistCropPosition;
  reason?: string;
}> {
  if (!isAllowedArtistPortraitUrl(candidateUrl)) {
    return {
      ok: false,
      finalUrl: "",
      qualityStatus: "unknown",
      cropPosition: { ...DEFAULT_CROP },
      reason: "url_disallowed_by_portrait_policy",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  try {
    let res = await fetch(candidateUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8",
        Range: "bytes=0-131071",
      },
      redirect: "follow",
      signal: controller.signal,
    });

    if (res.status === 429 || res.status === 503) {
      await new Promise((r) => setTimeout(r, 900));
      res = await fetch(candidateUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8",
          Range: "bytes=0-131071",
        },
        redirect: "follow",
        signal: controller.signal,
      });
    }

    if (!res.ok && res.status !== 206) {
      return {
        ok: false,
        finalUrl: "",
        qualityStatus: "unknown",
        cropPosition: { ...DEFAULT_CROP },
        reason: `http_${res.status}`,
      };
    }

    const finalUrl = res.url || candidateUrl;
    if (!isAllowedArtistPortraitUrl(finalUrl)) {
      return {
        ok: false,
        finalUrl: "",
        qualityStatus: "unknown",
        cropPosition: { ...DEFAULT_CROP },
        reason: "redirected_to_disallowed_url",
      };
    }

    const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!mime.startsWith("image/") || mime.includes("svg") || mime.includes("gif") || mime.includes("icon")) {
      return {
        ok: false,
        finalUrl: "",
        qualityStatus: "unknown",
        cropPosition: { ...DEFAULT_CROP },
        reason: `invalid_mime_${mime || "none"}`,
      };
    }

    const arrBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (buf.length < 1500) {
      return {
        ok: false,
        finalUrl: "",
        qualityStatus: "low",
        cropPosition: { ...DEFAULT_CROP },
        reason: "image_payload_too_small",
      };
    }

    const dims = parseImageDimensions(buf);
    if (dims && (dims.width < 150 || dims.height < 150)) {
      return {
        ok: false,
        finalUrl: "",
        width: dims.width,
        height: dims.height,
        mimeType: mime,
        qualityStatus: "low",
        cropPosition: { ...DEFAULT_CROP },
        reason: `resolution_too_low_${dims.width}x${dims.height}`,
      };
    }

    const qualityStatus: ArtistImageQualityStatus =
      dims && dims.width >= 450 && dims.height >= 450
        ? "high"
        : dims && dims.width >= 250 && dims.height >= 250
        ? "medium"
        : dims
        ? "low"
        : "medium";
    const cropPosition = computeFaceCropPosition(dims?.width, dims?.height);

    return {
      ok: true,
      finalUrl: candidateUrl,
      width: dims?.width,
      height: dims?.height,
      mimeType: mime,
      qualityStatus,
      cropPosition,
    };
  } catch (err) {
    return {
      ok: false,
      finalUrl: "",
      qualityStatus: "unknown",
      cropPosition: { ...DEFAULT_CROP },
      reason: err instanceof Error ? err.message.slice(0, 80) : "fetch_failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Candidate Source 1: Wikipedia REST / Search + Wikidata QID Verification
// ============================================================================

interface WikiSummaryResponse {
  type?: string;
  title?: string;
  description?: string;
  extract?: string;
  wikibase_item?: string;
  thumbnail?: { source?: string; width?: number; height?: number };
  originalimage?: { source?: string; width?: number; height?: number };
}

function isArtistIdentityConfirmedByWikiText(
  requestedName: string,
  wikiTitle: string,
  description: string,
  extract: string,
  lang: string
): boolean {
  const combined = `${description} ${extract}`.toLowerCase();
  if (NON_MUSIC_OR_DISAMBIG_REJECT_REGEX.test(description.toLowerCase())) {
    return false;
  }
  if (/\bdisambiguation\b/i.test(wikiTitle) || /\bdisambiguation\b/i.test(combined)) {
    return false;
  }

  // Name match guard: ensure article title shares significant tokens with requested artist (unless disambiguated)
  const reqNorm = normalizeArtistMatchKey(requestedName);
  const titleNorm = normalizeArtistMatchKey(wikiTitle.replace(/\([^)]*\)/g, ""));
  const disambigList = WIKIPEDIA_DISAMBIGUATION[reqNorm]?.[lang as "en" | "hi" | "pa"] || [];
  const explicitlyMapped = disambigList.some(
    (mapped) => normalizeArtistMatchKey(mapped.replace(/\([^)]*\)/g, "")) === titleNorm
  );

  if (!explicitlyMapped) {
    const reqTokens = reqNorm.split(" ").filter((t) => t.length >= 2);
    const titleTokens = new Set(titleNorm.split(" ").filter((t) => t.length >= 2));
    if (reqTokens.length === 0) return false;
    const overlap = reqTokens.filter((t) => titleTokens.has(t)).length;
    if (overlap === 0) return false;
    if (reqTokens.length >= 2 && overlap < Math.min(2, reqTokens.length)) {
      return false;
    }
    if (reqTokens.length === 1 && reqTokens[0].length <= 3 && titleNorm !== reqNorm) {
      return false;
    }
  }

  if (explicitlyMapped) {
    return true;
  }
  if (lang === "en") {
    return MUSIC_OR_SPIRITUAL_ROLE_REGEX.test(combined);
  }
  return (
    MUSIC_OR_SPIRITUAL_ROLE_REGEX.test(combined) ||
    HINDI_MUSIC_ROLE_REGEX.test(`${description} ${extract}`)
  );
}

async function verifyWikidataMusicEntity(qid: string): Promise<{
  ok: boolean;
  p18Filename?: string;
  youtubeChannelId?: string;
}> {
  if (!/^Q\d+$/i.test(qid)) return { ok: false };
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
    qid
  )}&props=claims|descriptions&languages=en|hi&format=json`;
  const data = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      {
        descriptions?: Record<string, { value?: string }>;
        claims?: Record<
          string,
          Array<{
            mainsnak?: {
              datavalue?: {
                value?: string | { id?: string };
              };
            };
          }>
        >;
      }
    >;
  }>(url, 7000);

  const entity = data?.entities?.[qid];
  if (!entity) return { ok: false };

  const enDesc = (entity.descriptions?.en?.value || "").toLowerCase();
  const hiDesc = entity.descriptions?.hi?.value || "";
  if (NON_MUSIC_OR_DISAMBIG_REJECT_REGEX.test(enDesc)) {
    return { ok: false };
  }

  // P31 (instance of): Q5 human, or musical groups (Q215380, Q5741069, Q2088357, Q105756498)
  const p31Ids = (entity.claims?.P31 || [])
    .map((c) => {
      const val = c.mainsnak?.datavalue?.value;
      return typeof val === "object" && val?.id ? val.id : "";
    })
    .filter(Boolean);

  const validEntityTypes = new Set(["Q5", "Q215380", "Q5741069", "Q2088357", "Q105756498", "Q9212979"]);
  if (p31Ids.length > 0 && !p31Ids.some((id) => validEntityTypes.has(id))) {
    // Reject films, companies, places, etc.
    return { ok: false };
  }

  const p18Val = entity.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  const p18Filename = typeof p18Val === "string" ? p18Val : undefined;
  const p2397Val = entity.claims?.P2397?.[0]?.mainsnak?.datavalue?.value;
  const youtubeChannelId = typeof p2397Val === "string" ? p2397Val : undefined;

  // If human, check description or occupation claims if description wasn't explicit
  const p106Ids = new Set(
    (entity.claims?.P106 || [])
      .map((c) => {
        const val = c.mainsnak?.datavalue?.value;
        return typeof val === "object" && val?.id ? val.id : "";
      })
      .filter(Boolean)
  );
  // Common music/devotional Wikidata occupation QIDs:
  // Q177220 singer, Q488205 singer-songwriter, Q639669 musician, Q36834 composer,
  // Q2643890 playback singer, Q2252262 rapper, Q130857 DJ, Q753110 songwriter,
  // Q822146 lyricist, Q2865819 lyricist, Q183945 record producer, Q1238570 spiritual/preacher,
  // Q19829990 bhajan singer, Q33999 actor (many retro Bollywood singers like Kishore Kumar, Ayushmann, Diljit also act)
  const musicOccupations = new Set([
    "Q177220",
    "Q488205",
    "Q639669",
    "Q36834",
    "Q2643890",
    "Q2252262",
    "Q130857",
    "Q753110",
    "Q822146",
    "Q2865819",
    "Q183945",
    "Q1238570",
    "Q19829990",
    "Q855091",
    "Q49757",
    "Q158852",
    "Q10800557",
    "Q28225750",
  ]);
  const descOk =
    MUSIC_OR_SPIRITUAL_ROLE_REGEX.test(enDesc) ||
    HINDI_MUSIC_ROLE_REGEX.test(hiDesc) ||
    p106Ids.size === 0 ||
    Array.from(p106Ids).some((id) => musicOccupations.has(id));

  if (!descOk && p31Ids.includes("Q5")) {
    return { ok: false };
  }

  return { ok: true, p18Filename, youtubeChannelId };
}

async function resolveCommonsFilenameToImageUrl(filename: string): Promise<{
  optimizedUrl: string;
  originalUrl: string;
  attribution: string;
} | null> {
  const cleanTitle = filename.startsWith("File:") ? filename : `File:${filename}`;
  const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
    cleanTitle
  )}&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=500&format=json`;
  const data = await fetchJsonWithTimeout<{
    query?: {
      pages?: Record<
        string,
        {
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            mime?: string;
            width?: number;
            height?: number;
            extmetadata?: {
              Artist?: { value?: string };
              LicenseShortName?: { value?: string };
            };
          }>;
        }
      >;
    };
  }>(url, 7000);

  const pages = data?.query?.pages || {};
  const firstPage = Object.values(pages)[0];
  const info = firstPage?.imageinfo?.[0];
  if (!info?.url) return null;

  const mime = (info.mime || "").toLowerCase();
  if (!mime.startsWith("image/") || mime.includes("svg") || mime.includes("gif") || mime.includes("tiff")) {
    return null;
  }
  if ((info.width || 0) < 180 || (info.height || 0) < 180) {
    return null;
  }

  const optimizedUrl = info.thumburl || info.url;
  const originalUrl = info.url;
  if (!isAllowedArtistPortraitUrl(optimizedUrl)) return null;

  const rawAuthor = (info.extmetadata?.Artist?.value || "").replace(/<[^>]*>/g, "").trim();
  const license = (info.extmetadata?.LicenseShortName?.value || "Wikimedia Commons").trim();
  const attribution = rawAuthor ? `${rawAuthor} (${license})` : `Wikimedia Commons (${license})`;

  return { optimizedUrl, originalUrl, attribution };
}

interface CandidatePortrait {
  optimizedUrl: string;
  originalUrl: string;
  source: string;
  attribution: string;
  youtubeChannelIdHint?: string;
}

async function fetchWikipediaSummaryCandidate(
  wikiTitle: string,
  lang: string,
  requestedArtistName: string
): Promise<{ candidate?: CandidatePortrait; youtubeChannelIdHint?: string }> {
  const summaryUrl = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    wikiTitle.replace(/ /g, "_")
  )}`;
  const summary = await fetchJsonWithTimeout<WikiSummaryResponse>(summaryUrl, 6500);
  if (!summary || summary.type === "disambiguation" || !summary.title) {
    return {};
  }

  const confirmed = isArtistIdentityConfirmedByWikiText(
    requestedArtistName,
    summary.title,
    summary.description || "",
    summary.extract || "",
    lang
  );
  if (!confirmed) return {};

  let youtubeChannelIdHint: string | undefined;
  let wikidataAttribution = `${lang.toUpperCase()} Wikipedia`;

  if (summary.wikibase_item) {
    const wd = await verifyWikidataMusicEntity(summary.wikibase_item);
    if (!wd.ok) return {};
    youtubeChannelIdHint = wd.youtubeChannelId;
    if (wd.p18Filename && !summary.thumbnail?.source && !summary.originalimage?.source) {
      const commons = await resolveCommonsFilenameToImageUrl(wd.p18Filename);
      if (commons) {
        return {
          candidate: {
            optimizedUrl: commons.optimizedUrl,
            originalUrl: commons.originalUrl,
            source: "wikimedia_commons",
            attribution: commons.attribution,
            youtubeChannelIdHint,
          },
          youtubeChannelIdHint,
        };
      }
    }
  }

  const original = summary.originalimage?.source || "";
  const thumb = summary.thumbnail?.source || "";
  const chosen = isAllowedArtistPortraitUrl(thumb)
    ? thumb
    : isAllowedArtistPortraitUrl(original)
    ? original
    : "";

  if (!chosen || !isAllowedArtistPortraitUrl(chosen)) {
    return { youtubeChannelIdHint };
  }

  return {
    candidate: {
      optimizedUrl: chosen,
      originalUrl: isAllowedArtistPortraitUrl(original) ? original : chosen,
      source: lang === "en" ? "wikipedia_en" : `wikipedia_${lang}`,
      attribution: `${summary.title} — ${wikidataAttribution}`,
      youtubeChannelIdHint,
    },
    youtubeChannelIdHint,
  };
}

async function searchWikipediaCandidates(
  canonicalName: string
): Promise<{ candidate?: CandidatePortrait; youtubeChannelIdHint?: string }> {
  const key = normalizeArtistMatchKey(canonicalName);
  const disambig = WIKIPEDIA_DISAMBIGUATION[key];
  let youtubeChannelIdHint: string | undefined;

  // 1. Try curated disambiguated Wikipedia titles first
  if (disambig) {
    for (const lang of ["en", "hi", "pa"] as const) {
      const titles = disambig[lang] || [];
      for (const title of titles) {
        const res = await fetchWikipediaSummaryCandidate(title, lang, canonicalName);
        if (res.youtubeChannelIdHint && !youtubeChannelIdHint) {
          youtubeChannelIdHint = res.youtubeChannelIdHint;
        }
        if (res.candidate) return res;
      }
    }
  }

  // 2. Direct English summary attempts (with singer/musician disambiguation suffix fallback)
  const directCandidates = Array.from(
    new Set([
      canonicalName,
      `${canonicalName} (singer)`,
      `${canonicalName} (musician)`,
    ])
  );
  for (const title of directCandidates) {
    const res = await fetchWikipediaSummaryCandidate(title, "en", canonicalName);
    if (res.youtubeChannelIdHint && !youtubeChannelIdHint) {
      youtubeChannelIdHint = res.youtubeChannelIdHint;
    }
    if (res.candidate) return res;
  }

  // 3. OpenSearch / MediaWiki search on en.wikipedia + hi.wikipedia
  for (const lang of ["en", "hi"]) {
    const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      lang === "en" ? `${canonicalName} singer` : canonicalName
    )}&srlimit=3&format=json`;
    const searchRes = await fetchJsonWithTimeout<{
      query?: { search?: Array<{ title: string; snippet?: string }> };
    }>(searchUrl, 6000);
    const hits = searchRes?.query?.search || [];
    for (const hit of hits) {
      const res = await fetchWikipediaSummaryCandidate(hit.title, lang, canonicalName);
      if (res.youtubeChannelIdHint && !youtubeChannelIdHint) {
        youtubeChannelIdHint = res.youtubeChannelIdHint;
      }
      if (res.candidate) return res;
    }
  }

  return { youtubeChannelIdHint };
}

// ============================================================================
// Candidate Source 1b: Direct Wikidata Entity Search (catches artists with
// P18/P2397 even when English Wikipedia has no article, e.g. Jaya Kishori,
// Hansraj Raghuwanshi, regional/devotional artists)
// ============================================================================

async function searchWikidataEntityPortrait(
  canonicalName: string
): Promise<{ candidate?: CandidatePortrait; youtubeChannelIdHint?: string }> {
  const reqNorm = normalizeArtistMatchKey(canonicalName);
  const reqTokens = reqNorm.split(" ").filter((t) => t.length >= 2);
  if (reqTokens.length === 0) return {};

  const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
    canonicalName
  )}&language=en&limit=4&format=json`;
  const searchData = await fetchJsonWithTimeout<{
    search?: Array<{ id: string; label?: string; description?: string }>;
  }>(searchUrl, 6500);

  let youtubeChannelIdHint: string | undefined;

  for (const hit of searchData?.search || []) {
    const labelNorm = normalizeArtistMatchKey(hit.label || "");
    const labelTokens = new Set(labelNorm.split(" ").filter((t) => t.length >= 2));
    const overlap = reqTokens.filter((t) => labelTokens.has(t)).length;
    if (overlap < reqTokens.length) continue;

    const desc = (hit.description || "").toLowerCase();
    if (NON_MUSIC_OR_DISAMBIG_REJECT_REGEX.test(desc)) continue;
    if (desc && !MUSIC_OR_SPIRITUAL_ROLE_REGEX.test(desc) && !HINDI_MUSIC_ROLE_REGEX.test(desc)) {
      // Wait for P106 check below only if description wasn't clearly non-music
      if (/\b(politician|actor|cricketer|player|professor|businessman|writer|journalist|scientist)\b/i.test(desc)) {
        continue;
      }
    }

    const wd = await verifyWikidataMusicEntity(hit.id);
    if (!wd.ok) continue;
    if (wd.youtubeChannelId && !youtubeChannelIdHint) {
      youtubeChannelIdHint = wd.youtubeChannelId;
    }
    if (wd.p18Filename) {
      const commons = await resolveCommonsFilenameToImageUrl(wd.p18Filename);
      if (commons) {
        return {
          candidate: {
            optimizedUrl: commons.optimizedUrl,
            originalUrl: commons.originalUrl,
            source: "wikidata_commons",
            attribution: commons.attribution,
            youtubeChannelIdHint,
          },
          youtubeChannelIdHint,
        };
      }
    }
  }

  return { youtubeChannelIdHint };
}

// ============================================================================
// Candidate Source 2: Apple Music Official Artist Page JSON-LD
// STRICT RULE: ONLY accept /AMCArtistImages/ or /Features/
//              NEVER accept /Music\d+/ album/song covers!
// ============================================================================

async function extractAppleArtistJsonLd(
  artistPageUrl: string,
  reqNorm: string,
  fallbackName: string
): Promise<CandidatePortrait | null> {
  const html = await fetchTextWithTimeout(artistPageUrl, 8500);
  if (!html) return null;

  const ldMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of ldMatches) {
    try {
      const json = JSON.parse(m[1]) as {
        "@type"?: string;
        name?: string;
        image?: string | { url?: string };
      };
      const imgUrl = typeof json.image === "string" ? json.image : json.image?.url || "";
      if (!imgUrl) continue;

      // CRITICAL: Only accept genuine artist profile images, NEVER album cover fallbacks!
      const isGenuineArtistPortrait =
        /\/image\/thumb\/AMCArtistImages\d*\//i.test(imgUrl) ||
        /\/image\/thumb\/Features\d*\//i.test(imgUrl);

      if (!isGenuineArtistPortrait) continue;
      if (!isAllowedArtistPortraitUrl(imgUrl)) continue;

      const ldNameNorm = normalizeArtistMatchKey(canonicalizeArtistName(json.name || ""));
      if (
        ldNameNorm &&
        ldNameNorm !== reqNorm &&
        !ldNameNorm.includes(reqNorm) &&
        !reqNorm.includes(ldNameNorm)
      ) {
        continue;
      }

      const highResUrl = imgUrl.replace(/\/\d+x\d+[a-z]*\.(png|jpg|webp)$/i, "/600x600bb.jpg");
      return {
        optimizedUrl: highResUrl,
        originalUrl: imgUrl,
        source: "apple_music_artist",
        attribution: `${json.name || fallbackName} — Apple Music Artist Profile`,
      };
    } catch {
      // Ignore malformed JSON-LD script block
    }
  }
  return null;
}

async function searchAppleMusicArtistPortrait(canonicalName: string): Promise<CandidatePortrait | null> {
  const reqNorm = normalizeArtistMatchKey(canonicalName);
  const reqTokens = reqNorm.split(" ").filter((t) => t.length >= 2);
  if (!reqNorm || reqTokens.length === 0) return null;

  // Primary: Apple Music Web Search page (avoids itunes.apple.com/search 403 burst throttling)
  const webSearchUrl = `https://music.apple.com/in/search?term=${encodeURIComponent(canonicalName)}`;
  const searchHtml = await fetchTextWithTimeout(webSearchUrl, 8500);
  if (searchHtml) {
    const links = Array.from(
      new Set(
        Array.from(
          searchHtml.matchAll(/https:\/\/music\.apple\.com\/in\/artist\/([^/"\s<]+)\/\d+/gi)
        ).map((m) => ({ url: m[0], slugPart: normalizeArtistMatchKey(m[1].replace(/-/g, " ")) }))
      )
    );
    const matchingLinks = links.filter((l) => {
      const linkTokens = new Set(l.slugPart.split(" ").filter((t) => t.length >= 2));
      return reqTokens.every((t) => linkTokens.has(t));
    });
    for (const candidateLink of matchingLinks.slice(0, 2)) {
      const extracted = await extractAppleArtistJsonLd(candidateLink.url, reqNorm, canonicalName);
      if (extracted) return extracted;
    }
  }

  return null;
}

// ============================================================================
// Candidate Source 3: MusicBrainz -> Wikidata / Commons / YouTube Channel
// ============================================================================

async function searchMusicBrainzPortrait(
  canonicalName: string
): Promise<{ candidate?: CandidatePortrait; youtubeChannelIdHint?: string }> {
  const reqNorm = normalizeArtistMatchKey(canonicalName);
  const queryUrl = `https://musicbrainz.org/ws/2/artist/?query=artist:${encodeURIComponent(
    `"${canonicalName}"`
  )}&fmt=json&limit=5`;
  const searchData = await fetchJsonWithTimeout<{
    artists?: Array<{ id: string; name: string; score?: number; disambiguation?: string; type?: string }>;
  }>(queryUrl, 7000);

  const match = (searchData?.artists || []).find((a) => {
    const aNorm = normalizeArtistMatchKey(canonicalizeArtistName(a.name || ""));
    return (a.score || 0) >= 90 && (aNorm === reqNorm || aNorm.includes(reqNorm));
  });
  if (!match?.id) return {};

  const detailUrl = `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(match.id)}?inc=url-rels&fmt=json`;
  const detail = await fetchJsonWithTimeout<{
    relations?: Array<{
      type?: string;
      url?: { resource?: string };
    }>;
  }>(detailUrl, 7000);

  let youtubeChannelIdHint: string | undefined;
  const rels = detail?.relations || [];
  let wikidataQid = "";

  for (const rel of rels) {
    const resUrl = rel.url?.resource || "";
    const wdMatch = resUrl.match(/wikidata\.org\/wiki\/(Q\d+)/i);
    if (wdMatch) {
      wikidataQid = wdMatch[1];
    }
    const ytMatch = resUrl.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i);
    if (ytMatch && !youtubeChannelIdHint) {
      youtubeChannelIdHint = ytMatch[1];
    }
    if (rel.type === "image" && resUrl.includes("commons.wikimedia.org/wiki/File:")) {
      const filePart = decodeURIComponent(resUrl.split("/wiki/")[1] || "");
      if (filePart) {
        const commons = await resolveCommonsFilenameToImageUrl(filePart);
        if (commons) {
          return {
            candidate: {
              optimizedUrl: commons.optimizedUrl,
              originalUrl: commons.originalUrl,
              source: "musicbrainz_commons",
              attribution: commons.attribution,
              youtubeChannelIdHint,
            },
            youtubeChannelIdHint,
          };
        }
      }
    }
  }

  if (wikidataQid) {
    const wd = await verifyWikidataMusicEntity(wikidataQid);
    if (wd.ok) {
      if (wd.youtubeChannelId && !youtubeChannelIdHint) {
        youtubeChannelIdHint = wd.youtubeChannelId;
      }
      if (wd.p18Filename) {
        const commons = await resolveCommonsFilenameToImageUrl(wd.p18Filename);
        if (commons) {
          return {
            candidate: {
              optimizedUrl: commons.optimizedUrl,
              originalUrl: commons.originalUrl,
              source: "musicbrainz_wikidata",
              attribution: commons.attribution,
              youtubeChannelIdHint,
            },
            youtubeChannelIdHint,
          };
        }
      }
    }
  }

  return { youtubeChannelIdHint };
}

// ============================================================================
// Candidate Source 4: Spotify Artist API (when active & permitted)
// ============================================================================

async function searchSpotifyArtistPortrait(canonicalName: string): Promise<CandidatePortrait | null> {
  if (!spotifyProvider.isConfigured() || !spotifyProvider.isAvailableForAutoSearch()) return null;
  try {
    const reqNorm = normalizeArtistMatchKey(canonicalName);
    const results = await spotifyProvider.searchArtists(canonicalName, 5);
    const match = results.find((a) => {
      const aNorm = normalizeArtistMatchKey(canonicalizeArtistName(a.name));
      return aNorm === reqNorm;
    });
    if (match?.coverUrl && isAllowedArtistPortraitUrl(match.coverUrl)) {
      return {
        optimizedUrl: match.coverUrl,
        originalUrl: match.coverUrl,
        source: "spotify_artist",
        attribution: `${match.name} — Spotify Artist Profile`,
      };
    }
  } catch {
    // Spotify unavailable or restricted
  }
  return null;
}

// ============================================================================
// Candidate Source 5: Official Personal YouTube Artist Channel Avatar ONLY
// STRICT RULE: Reject "- Topic", labels, fan channels, and i.ytimg.com thumbnails!
// ============================================================================

async function resolveYouTubeChannelAvatarById(
  channelId: string,
  canonicalName: string
): Promise<CandidatePortrait | null> {
  const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();
  if (!apiKey || !channelId) return null;
  const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet&id=${encodeURIComponent(
    channelId
  )}&key=${encodeURIComponent(apiKey)}`;
  const data = await fetchJsonWithTimeout<{
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        description?: string;
        thumbnails?: {
          high?: { url?: string };
          medium?: { url?: string };
          default?: { url?: string };
        };
      };
    }>;
  }>(url, 6500);

  const item = data?.items?.[0];
  const title = item?.snippet?.title || "";
  if (!item || /\s-\s*topic$/i.test(title) || isNonArtistCreditName(title)) return null;

  const avatar =
    item.snippet?.thumbnails?.high?.url ||
    item.snippet?.thumbnails?.medium?.url ||
    "";
  if (!avatar || !isAllowedArtistPortraitUrl(avatar)) return null;

  return {
    optimizedUrl: avatar,
    originalUrl: avatar,
    source: "youtube_artist_channel",
    attribution: `${title || canonicalName} — Official YouTube Channel`,
  };
}

async function searchOfficialYouTubePersonalChannelPortrait(
  canonicalName: string
): Promise<CandidatePortrait | null> {
  const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();
  if (!apiKey) return null;
  const reqNorm = normalizeArtistMatchKey(canonicalName);
  const reqTokens = reqNorm.split(" ").filter((t) => t.length >= 2);
  if (reqTokens.length === 0) return null;

  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=channel&q=${encodeURIComponent(
    `${canonicalName} official`
  )}&maxResults=5&key=${encodeURIComponent(apiKey)}`;

  const data = await fetchJsonWithTimeout<{
    items?: Array<{
      id?: { channelId?: string };
      snippet?: {
        channelTitle?: string;
        title?: string;
        description?: string;
        thumbnails?: {
          high?: { url?: string };
          medium?: { url?: string };
        };
      };
    }>;
  }>(url, 7000);

  for (const item of data?.items || []) {
    const chId = item.id?.channelId || "";
    const chTitle = (item.snippet?.channelTitle || item.snippet?.title || "").trim();
    const chDesc = (item.snippet?.description || "").trim();
    if (!chId || !chTitle) continue;
    if (/\s-\s*topic$/i.test(chTitle) || isNonArtistCreditName(chTitle)) continue;
    if (/\b(news|vlogs?|podcast|gaming|reaction|fan\s*page|fan\s*club|dr\.?|doctor|hospital|bhaktipath)\b/i.test(chTitle)) {
      continue;
    }

    const titleNorm = normalizeArtistMatchKey(chTitle);
    const descNorm = normalizeArtistMatchKey(chDesc);
    const titleMatches =
      titleNorm === reqNorm ||
      titleNorm === `${reqNorm} official` ||
      titleNorm === `${reqNorm} music` ||
      (reqTokens.every((tok) => titleNorm.includes(tok)) &&
        titleNorm.split(" ").filter(Boolean).length <= reqTokens.length + 2);
    const descMatchesOfficial =
      reqTokens.every((tok) => descNorm.includes(tok)) &&
      /\b(official\s+(youtube\s+)?channel|official\s+page|singer|katha|pujya|maharaj)\b/i.test(chDesc);

    if (!titleMatches && !descMatchesOfficial) continue;

    const avatar = item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.medium?.url || "";
    if (!avatar || !isAllowedArtistPortraitUrl(avatar)) continue;

    return {
      optimizedUrl: avatar,
      originalUrl: avatar,
      source: "youtube_official_channel",
      attribution: `${chTitle} — Verified Artist Channel`,
    };
  }
  return null;
}

// ============================================================================
// Main Resolution Orchestrator
// ============================================================================

export async function resolveAndVerifyArtistPortrait(
  rawArtistName: string,
  options?: {
    forceRefresh?: boolean;
    allowYouTubeSearch?: boolean;
    syncDb?: boolean;
  }
): Promise<StoredArtistPortraitRecord> {
  ensureStoreLoaded();
  const trimmed = String(rawArtistName || "").trim();
  const canonical = canonicalizeArtistName(trimmed) || trimmed;
  const slug = slugifyArtistName(canonical);

  if (!options?.forceRefresh) {
    const existing = portraitMap.get(slug);
    if (
      existing &&
      existing.imageVerificationStatus === "verified" &&
      isAllowedArtistPortraitUrl(existing.profileImage)
    ) {
      return existing;
    }
  }

  if (inFlightResolutions.has(slug)) {
    return inFlightResolutions.get(slug)!;
  }

  const task = (async (): Promise<StoredArtistPortraitRecord> => {
    const nowIso = new Date().toISOString();
    const aliases = Array.from(new Set([trimmed, canonical].filter(Boolean)));

    if (!canonical || isNonArtistCreditName(canonical)) {
      const pendingRec: StoredArtistPortraitRecord = {
        slug,
        canonicalName: canonical || trimmed || "Artist",
        aliases,
        profileImage: "",
        originalImageUrl: "",
        optimizedImageUrl: "",
        imageSource: "",
        imageAttribution: "",
        imageVerificationStatus: "image_pending",
        imageQualityStatus: "unknown",
        cropPosition: { ...DEFAULT_CROP },
        lastImageVerifiedAt: nowIso,
        rejectionReason: "non_artist_credit_or_label",
      };
      savePortraitRecord(pendingRec, options?.syncDb !== false);
      return pendingRec;
    }

    const candidates: CandidatePortrait[] = [];
    let youtubeChannelHint: string | undefined;

    // 1. Wikipedia + Wikidata + Wikimedia Commons
    const wikiRes = await searchWikipediaCandidates(canonical);
    if (wikiRes.youtubeChannelIdHint) youtubeChannelHint = wikiRes.youtubeChannelIdHint;
    if (wikiRes.candidate) candidates.push(wikiRes.candidate);

    // 1b. Direct Wikidata entity search (finds P18/P2397 even when enwiki lacks an article)
    if (candidates.length === 0) {
      const wdRes = await searchWikidataEntityPortrait(canonical);
      if (wdRes.youtubeChannelIdHint && !youtubeChannelHint) {
        youtubeChannelHint = wdRes.youtubeChannelIdHint;
      }
      if (wdRes.candidate) candidates.push(wdRes.candidate);
    }

    // 2. Apple Music Official Artist Profile (AMCArtistImages / Features only)
    if (candidates.length === 0) {
      const appleCand = await searchAppleMusicArtistPortrait(canonical);
      if (appleCand) candidates.push(appleCand);
    }

    // 3. MusicBrainz + linked Wikidata/Commons (also finds YouTube channel ID for devotional/indie)
    if (candidates.length === 0) {
      const mbRes = await searchMusicBrainzPortrait(canonical);
      if (mbRes.youtubeChannelIdHint && !youtubeChannelHint) {
        youtubeChannelHint = mbRes.youtubeChannelIdHint;
      }
      if (mbRes.candidate) candidates.push(mbRes.candidate);
    }

    // 4. Spotify Artist API (if active)
    if (candidates.length === 0) {
      const spCand = await searchSpotifyArtistPortrait(canonical);
      if (spCand) candidates.push(spCand);
    }

    // 5. Verified Wikidata/MusicBrainz YouTube Channel ID (costs only 1 quota unit)
    if (candidates.length === 0 && youtubeChannelHint) {
      const ytById = await resolveYouTubeChannelAvatarById(youtubeChannelHint, canonical);
      if (ytById) candidates.push(ytById);
    }

    // 6. Optional personal YouTube artist channel search (strict personal identity filter)
    if (candidates.length === 0 && options?.allowYouTubeSearch) {
      const ytSearchCand = await searchOfficialYouTubePersonalChannelPortrait(canonical);
      if (ytSearchCand) candidates.push(ytSearchCand);
    }

    // Inspect and verify candidate raster image dimensions, MIME type & face crop framing
    for (const cand of candidates) {
      const check = await verifyAndInspectImage(cand.optimizedUrl);
      if (check.ok) {
        const verifiedRec: StoredArtistPortraitRecord = {
          slug,
          canonicalName: canonical,
          aliases,
          profileImage: check.finalUrl,
          originalImageUrl: cand.originalUrl || check.finalUrl,
          optimizedImageUrl: check.finalUrl,
          imageSource: cand.source,
          imageAttribution: cand.attribution,
          imageVerificationStatus: "verified",
          imageQualityStatus: check.qualityStatus,
          cropPosition: check.cropPosition,
          lastImageVerifiedAt: nowIso,
          width: check.width,
          height: check.height,
          mimeType: check.mimeType,
        };
        savePortraitRecord(verifiedRec, options?.syncDb !== false);
        return verifiedRec;
      }
      // If optimized Commons/Apple resize failed, fall back to original URL if different
      if (cand.originalUrl && cand.originalUrl !== cand.optimizedUrl) {
        const origCheck = await verifyAndInspectImage(cand.originalUrl);
        if (origCheck.ok) {
          const verifiedRec: StoredArtistPortraitRecord = {
            slug,
            canonicalName: canonical,
            aliases,
            profileImage: origCheck.finalUrl,
            originalImageUrl: cand.originalUrl,
            optimizedImageUrl: origCheck.finalUrl,
            imageSource: cand.source,
            imageAttribution: cand.attribution,
            imageVerificationStatus: "verified",
            imageQualityStatus: origCheck.qualityStatus,
            cropPosition: origCheck.cropPosition,
            lastImageVerifiedAt: nowIso,
            width: origCheck.width,
            height: origCheck.height,
            mimeType: origCheck.mimeType,
          };
          savePortraitRecord(verifiedRec, options?.syncDb !== false);
          return verifiedRec;
        }
      }
    }

    const pendingRec: StoredArtistPortraitRecord = {
      slug,
      canonicalName: canonical,
      aliases,
      profileImage: "",
      originalImageUrl: "",
      optimizedImageUrl: "",
      imageSource: "",
      imageAttribution: "",
      imageVerificationStatus: "image_pending",
      imageQualityStatus: "unknown",
      cropPosition: { ...DEFAULT_CROP },
      lastImageVerifiedAt: nowIso,
      rejectionReason: candidates.length > 0 ? "candidate_failed_image_verification" : "no_verified_portrait_found",
    };
    savePortraitRecord(pendingRec, options?.syncDb !== false);
    return pendingRec;
  })();

  inFlightResolutions.set(slug, task);
  try {
    return await task;
  } finally {
    inFlightResolutions.delete(slug);
  }
}

/**
 * Batch resolve pending artists up to `limit` items (concurrency = 3).
 * Used by scheduler and batch resolution scripts.
 */
export async function resolveArtistPortraitsBatch(
  artistNames: string[],
  options?: {
    forceRefresh?: boolean;
    allowYouTubeSearch?: boolean;
    concurrency?: number;
    delayMs?: number;
    onProgress?: (done: number, total: number, rec: StoredArtistPortraitRecord) => void;
  }
): Promise<{
  total: number;
  verified: number;
  imagePending: number;
  records: StoredArtistPortraitRecord[];
}> {
  ensureStoreLoaded();
  const uniqueNames: string[] = [];
  const seenSlugs = new Set<string>();
  for (const name of artistNames) {
    const canon = canonicalizeArtistName(name);
    const slug = slugifyArtistName(canon);
    if (!canon || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    uniqueNames.push(canon);
  }

  const concurrency = Math.max(1, Math.min(options?.concurrency ?? 3, 4));
  const delayMs = options?.delayMs ?? 120;
  const records: StoredArtistPortraitRecord[] = [];
  let cursor = 0;
  let completed = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= uniqueNames.length) return;
      const name = uniqueNames[idx];
      const rec = await resolveAndVerifyArtistPortrait(name, {
        forceRefresh: options?.forceRefresh,
        allowYouTubeSearch: options?.allowYouTubeSearch,
        syncDb: true,
      });
      records.push(rec);
      completed++;
      if (options?.onProgress) {
        options.onProgress(completed, uniqueNames.length, rec);
      }
      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  flushPortraitStoreNow();

  return {
    total: records.length,
    verified: records.filter((r) => r.imageVerificationStatus === "verified").length,
    imagePending: records.filter((r) => r.imageVerificationStatus !== "verified").length,
    records,
  };
}

export function getArtistPortraitStoreSummary() {
  ensureStoreLoaded();
  const all = Array.from(portraitMap.values());
  const verified = all.filter((r) => r.imageVerificationStatus === "verified");
  const pending = all.filter((r) => r.imageVerificationStatus !== "verified");
  const sourceBreakdown: Record<string, number> = {};
  for (const item of verified) {
    const src = item.imageSource || "unknown";
    sourceBreakdown[src] = (sourceBreakdown[src] || 0) + 1;
  }
  return {
    totalStored: all.length,
    verifiedCount: verified.length,
    imagePendingCount: pending.length,
    sourceBreakdown,
    dirty: storeDirty,
  };
}
