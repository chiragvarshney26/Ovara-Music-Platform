import type { BhaktiCategorySlug, BhaktiMood, BhaktiSongEntry, DeityId } from "../data/bhaktiCatalogTypes.ts";
import { getJamendoProvider, getYouTubeProvider } from "../providers/providerRegistry.ts";
import type { SongDTO } from "../providers/types.ts";
import { resolveArtistPortraitsBatch } from "./artistPortraitService.ts";
import {
  getAllBhaktiSongsSnapshot,
  getBhaktiArtistsDirectory,
  getBhaktiCategories,
  ingestDiscoveredBhaktiSongs,
} from "./bhaktiService.ts";
import { ingestSongsIntoCatalog } from "./catalogImporter.ts";
import { auditAllHomeCollections } from "./homeFeedService.ts";
import { classifyTrackMood, enrichSongWithMoodMetadata } from "./moodClassifier.ts";

const NOISE_TITLE_REJECT_RE =
  /\b(karaoke|ringtone|status|shorts|whatsapp|reaction|tutorial|interview|podcast|news|trailer|teaser|making of|behind the scenes|8d audio|slowed\s*(?:&|\+|and)\s*reverb|jukebox|non\s*stop|nonstop|mashup|megamix|full\s+album|audio\s+jukebox|top\s+\d+|best\s+of|full\s+movie)\b/i;

const KNOWN_LABELS_RE =
  /^(t-series|t-series bhakti sagar|t-series haryanvi|t-series apna punjab|t-series bhojpuri|zee music company|sony music india|sony music|speed records|white hill music|white hill dhaakad|tips official|saregama music|saregama bhakti|saregama haryanvi|saregama hum bhojpuri|wave music|worldwide records bhojpuri|sonotek|sonotek music|sonotek bhojpuri|sonotek ragni|mor music|mor haryanvi|desimusicfactory|desi music factory|yrf|eros now|venus|shemaroo|shemaroo bhakti|rajshri soul|times music|times music spiritual|grs music|voila! digi|nav haryanvi|ndj film official|hombale films|geet mp3|jass records|single track studios|crown records|gully gang|kalamkaar|sony music vevo|vevo|unknown artist|various artists|official channel)$/i;

const BHAKTI_REJECT_BOLLYWOOD_RE =
  /\b(item song|bhojpuri hot|romantic movie|breakup song|party anthem|club mix|dj remix|kiss|love making|ashiqui)\b/i;

const BHAKTI_POSITIVE_HINT_RE =
  /\b(bhajan|bhakti|aarti|arti|chalisa|mantra|stotra|stotram|ashtakam|kirtan|sankirtan|shlok|shloka|gita|geeta|ramayan|sunderkand|sundarkand|hanuman|krishna|radha|shiva|shiv|mahadev|bholenath|shambhu|ram|siya ram|mata|durga|devi|vaishno|ganesh|ganpati|vishnu|narayan|hari|govind|gopal|khatu|shyam|sai baba|vandana|stuti|dhun|naam jaap|katha|satsang|bhent|amritwani|gayatri|mahamrityunjaya)\b/i;

function extractPrimaryPerformerFromYouTube(
  song: SongDTO,
  preferredArtist?: string
): { singer: string; cleanedTitle: string } {
  const rawTitle = song.title.trim();
  const channel = (song.artist || "").trim();

  if (preferredArtist && rawTitle.toLowerCase().includes(preferredArtist.toLowerCase())) {
    return { singer: preferredArtist, cleanedTitle: rawTitle };
  }

  // Common Indian YouTube title patterns:
  // "Song Title - Singer Name | Official Video" or "Singer Name: Song Title"
  const segments = rawTitle
    .split(/\s*[|｜]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  let candidateTitle = segments[0] || rawTitle;
  let candidateArtist = "";

  // Check for "Title - Artist" or "Artist - Title"
  const dashMatch = candidateTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    if (preferredArtist && left.toLowerCase().includes(preferredArtist.toLowerCase())) {
      candidateArtist = preferredArtist;
      candidateTitle = right;
    } else if (preferredArtist && right.toLowerCase().includes(preferredArtist.toLowerCase())) {
      candidateArtist = preferredArtist;
      candidateTitle = left;
    } else if (!/\b(official|full|video|song|audio|hd|4k|lyrics|new|latest|haryanvi|bhojpuri|punjabi|bhajan)\b/i.test(right) && right.length <= 42) {
      candidateTitle = left;
      candidateArtist = right;
    }
  }

  // Scan segments for "Singer: X" or "Ft. X"
  if (!candidateArtist) {
    for (const seg of segments.slice(1)) {
      const m = seg.match(/^(?:singer|vocal|by|artist|ft\.?|feat\.?)\s*[:\-–]?\s*(.+)$/i);
      if (m && m[1].trim().length >= 2 && m[1].trim().length <= 45) {
        candidateArtist = m[1].trim();
        break;
      }
    }
  }

  if (preferredArtist) {
    candidateArtist = preferredArtist;
  } else if (!candidateArtist) {
    if (!KNOWN_LABELS_RE.test(channel)) {
      candidateArtist = channel.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").replace(/\s+Official$/i, "").trim();
    } else {
      candidateArtist = channel;
    }
  }

  // Reject chapter / shloka / noise headings or record labels mistaken for artist names
  if (
    KNOWN_LABELS_RE.test(candidateArtist) ||
    /^(chapter\s*\d+|श्लोक\s*\d+|part\s*\d+|episode\s*\d+|bhajan|aarti|kirtan|official|sai baba|khatu shyam ji|ganesh aarti|bhakti|dard bhare songs|superhit gaane|90's gaane|study with fun|easy treasure|spiritual activity|bhakti bhajan mantra|divy aradhna bhakti|tips bhakti prem|saregama bhakti|shemaroo bhakti|shemaroo sai bhakti|rajshri soul|nova bhajan kirtan|nova marathi bhakti|sloka sagar|vok bhakti|jai jai tv|shirdi tv)$/i.test(
      candidateArtist
    )
  ) {
    candidateArtist = preferredArtist || "Traditional Devotional";
  }

  // Normalize common spelling variants
  if (/^kanhiya mittal$/i.test(candidateArtist)) candidateArtist = "Kanhaiya Mittal";
  if (/^sanjay mittal official$/i.test(candidateArtist)) candidateArtist = "Sanjay Mittal";
  if (/^lakhbir singh lakkha$/i.test(candidateArtist)) candidateArtist = "Lakhbir Singh Lakha";
  if (/^rahul vaidya/i.test(candidateArtist)) candidateArtist = "Rahul Vaidya";

  return {
    singer: candidateArtist || preferredArtist || "OVARA Featured Artist",
    cleanedTitle: candidateTitle.replace(/\s+/g, " ").trim() || rawTitle,
  };
}

interface PlaylistExpansionSeed {
  slug: string;
  genre: string;
  language: string;
  queries: Array<{ q: string; artistHint?: string; order?: "relevance" | "date" | "viewCount" }>;
  jamendoTags?: string[];
  allowLooseArtistFallback?: boolean;
}

const PLAYLIST_EXPANSION_SEEDS: PlaylistExpansionSeed[] = [
  {
    slug: "haryanvi-hits",
    genre: "Haryanvi",
    language: "Haryanvi",
    queries: [
      { q: "Masoom Sharma new Haryanvi song official video", artistHint: "Masoom Sharma" },
      { q: "Renuka Panwar Haryanvi song official video", artistHint: "Renuka Panwar" },
      { q: "Sapna Choudhary Haryanvi song official video", artistHint: "Sapna Choudhary" },
      { q: "Gulzaar Chhaniwala Haryanvi song official video", artistHint: "Gulzaar Chhaniwala" },
      { q: "Khasa Aala Chahar Sumita Goswami Haryanvi song", artistHint: "Khasa Aala Chahar" },
      { q: "Raju Punjabi Pranjal Dahiya Haryanvi song", artistHint: "Raju Punjabi" },
      { q: "Diler Kharkiya Ajay Hooda Haryanvi song official", artistHint: "Diler Kharkiya" },
      { q: "Amit Saini Rohtakiya KD Desi Rock Haryanvi song", artistHint: "Amit Saini Rohtakiya" },
    ],
  },
  {
    slug: "haryanvi-trending",
    genre: "Haryanvi",
    language: "Haryanvi",
    queries: [
      { q: "Latest Haryanvi songs 2024 2025 official video", order: "date" },
      { q: "Trending Haryanvi hit song Bintu Pabra Ndee Kundu", order: "viewCount" },
    ],
  },
  {
    slug: "bhojpuri-hits",
    genre: "Bhojpuri",
    language: "Bhojpuri",
    queries: [
      { q: "Pawan Singh Bhojpuri official song video", artistHint: "Pawan Singh" },
      { q: "Khesari Lal Yadav Bhojpuri official song video", artistHint: "Khesari Lal Yadav" },
      { q: "Shilpi Raj Neelkamal Singh Bhojpuri song official", artistHint: "Shilpi Raj" },
      { q: "Ritesh Pandey Pramod Premi Bhojpuri official song", artistHint: "Ritesh Pandey" },
      { q: "Arvind Akela Kallu Gunjan Singh Bhojpuri song", artistHint: "Arvind Akela Kallu" },
      { q: "Dinesh Lal Yadav Nirahua Samar Singh Bhojpuri song", artistHint: "Nirahua" },
    ],
  },
  {
    slug: "english-hits",
    genre: "Hollywood",
    language: "English",
    queries: [
      { q: "The Weeknd Dua Lipa Billie Eilish official music video", artistHint: "The Weeknd" },
      { q: "Taylor Swift Ed Sheeran Bruno Mars official music video", artistHint: "Taylor Swift" },
      { q: "Coldplay Imagine Dragons Maroon 5 official video", artistHint: "Coldplay" },
      { q: "Charlie Puth Justin Bieber Ariana Grande official video", artistHint: "Charlie Puth" },
      { q: "Alan Walker Martin Garrix Calvin Harris official video", artistHint: "Alan Walker" },
      { q: "Sabrina Carpenter Olivia Rodrigo Harry Styles official video", artistHint: "Harry Styles" },
    ],
  },
  {
    slug: "sad-songs",
    genre: "Sad Bollywood",
    language: "Hindi",
    queries: [
      { q: "Arijit Singh sad song Bollywood official video", artistHint: "Arijit Singh" },
      { q: "B Praak Jaani Darshan Raval sad Hindi song official", artistHint: "B Praak" },
      { q: "Jubin Nautiyal Vishal Mishra sad song official video", artistHint: "Jubin Nautiyal" },
      { q: "KK Atif Aslam Emraan Hashmi sad Bollywood song", artistHint: "KK" },
    ],
  },
  {
    slug: "workout-music",
    genre: "Workout",
    language: "Hindi",
    queries: [
      { q: "Bollywood gym workout motivation song official video" },
      { q: "Divine Kr$na Raftaar Indian hip hop workout song official", artistHint: "DIVINE" },
      { q: "Sidhu Moose Wala Shubh Karan Aujla workout Punjabi song", artistHint: "Shubh" },
      { q: "Bhaag Milkha Sultan Dangal Chak De workout motivation song" },
    ],
    jamendoTags: ["workout", "electronic", "energetic", "hiphop"],
  },
  {
    slug: "chill-music",
    genre: "LoFi",
    language: "Hindi",
    queries: [
      { q: "Hindi unplugged acoustic song Prateek Kuhad Anuv Jain", artistHint: "Anuv Jain" },
      { q: "Bollywood lo-fi chill acoustic official song", artistHint: "Arijit Singh" },
      { q: "Indian indie chill acoustic Lucky Ali Ritviz Mitraz", artistHint: "Mitraz" },
    ],
    jamendoTags: ["lofi", "chillout", "ambient", "acoustic"],
  },
  {
    slug: "2000s-bollywood",
    genre: "2000s Bollywood",
    language: "Hindi",
    queries: [
      { q: "2000s Bollywood hit songs KK Shaan Pritam official" },
      { q: "2000s Bollywood romantic hits Sonu Nigam Atif Aslam" },
    ],
  },
  {
    slug: "dance-hits",
    genre: "Dance Bollywood",
    language: "Hindi",
    queries: [
      { q: "Bollywood dance party hit songs Badshah Neha Kakkar official" },
      { q: "Bollywood dancefloor hits Sunidhi Chauhan Benny Dayal Vishal Shekhar" },
    ],
    jamendoTags: ["dance", "club"],
  },
];

function inferBhaktiCategoryAndDeity(
  title: string,
  hintDeity?: DeityId,
  hintCategory?: BhaktiCategorySlug
): {
  deity: DeityId;
  bhaktiCategory: BhaktiCategorySlug;
  bhaktiCategories: BhaktiCategorySlug[];
  mood: BhaktiMood;
  isLiveKirtan: boolean;
  festivalTags: string[];
} {
  const t = title.toLowerCase();
  const cats = new Set<BhaktiCategorySlug>();
  const festivals = new Set<string>();
  let deity: DeityId = hintDeity || "vedic-universal";

  if (/radha\s*krishna|radhe|barsana|yugal|banke\s*bihari|radha\s*rani|prem\s*mandir/i.test(t)) {
    deity = "radha-krishna";
    cats.add("radha-krishna-bhajans");
    cats.add("krishna-bhajans");
    festivals.add("Janmashtami");
  } else if (/khatu|shyam\s*baba|shyam\s*dhani|haare\s*ka\s*sahara|lakhdatar|ringas|sanjay\s*mittal|kanhaiya\s*mittal/i.test(t)) {
    deity = "shyam-baba";
    cats.add("shyam-baba-bhajans");
    cats.add("krishna-bhajans");
  } else if (/krishna|kanha|govind|gopal|murari|murlidhar|nandlal|vrindavan|dwarkadhish|madhav/i.test(t)) {
    deity = "krishna";
    cats.add("krishna-bhajans");
    festivals.add("Janmashtami");
  } else if (/hanuman|bajrang|chalisa|sankat\s*mochan|sundarkand|sunderkand|maruti|anjani|pawan\s*putra/i.test(t)) {
    deity = "hanuman";
    cats.add("hanuman-bhajans");
  } else if (/\bram\b|raghunath|siyaram|siya\s*ram|ayodhya|ramayan|ramcharitmanas|raghupati|kaushalya|awadh/i.test(t)) {
    deity = "ram";
    cats.add("ram-bhajans");
    festivals.add("Ram Navami");
  } else if (/shiv|shiva|mahadev|bholenath|shambhu|shankar|neelkanth|rudra|kedarnath|mahakal|tandav|om\s*namah\s*shivaya|mahamrityunjaya/i.test(t)) {
    deity = "shiv";
    cats.add("shiv-bhajans");
    festivals.add("Mahashivratri");
  } else if (/durga|mata|devi|ambe|vaishno|navratri|kali|bhawani|sherawali|maiya|ambey|jagdambe/i.test(t)) {
    deity = "durga";
    cats.add("mata-rani-durga-bhajans");
    festivals.add("Navratri");
  } else if (/ganesh|ganpati|vinayak|gajanana|sukhkarta|siddhivinayak|lambodar|vighnaharta|deva\s*shree/i.test(t)) {
    deity = "ganesh";
    cats.add("ganesh-bhajans");
    festivals.add("Diwali");
  } else if (/vishnu|narayan|sahasranama|lakshmi|satyanarayan|achyutam|om\s*jai\s*jagdish|hari\s*om|venkateswara/i.test(t)) {
    deity = "vishnu";
    cats.add("vishnu-narayan-bhajans");
    festivals.add("Diwali");
  } else if (/sai\s*baba|shirdi|sabka\s*malik|sai\s*ram|om\s*sai/i.test(t)) {
    deity = "sai-baba";
    cats.add("sai-baba-bhajans");
  }

  if (/geeta|gita|bhagavad|krishna\s*updesh|shloka|adhyay/i.test(t)) {
    cats.add("bhagavad-gita");
    if (deity === "vedic-universal") deity = "krishna";
  }
  if (/aarti|arti|mantra|gayatri|jaap|chalisa|vandana/i.test(t)) {
    cats.add("aarti-and-mantras");
  }
  if (/stotra|stotram|ashtakam|sahasranama|rudrashtakam|tandav|sanskrit|suprabhatam|suktam/i.test(t)) {
    cats.add("sanskrit-stotras");
  }
  if (/morning|prabhat|suprabhat|dawn|sunrise|subah/i.test(t)) {
    cats.add("morning-bhajans");
  }
  const isLiveKirtan = /\b(live|kirtan|sankirtan|satsang|katha|vrindavan\s*live|mahotsav|jagran)\b/i.test(t);
  if (isLiveKirtan) {
    cats.add("live-kirtans-satsang");
  }

  if (hintCategory) cats.add(hintCategory);
  if (cats.size === 0) {
    cats.add("morning-bhajans");
  }

  const primaryCat = hintCategory || Array.from(cats)[0];
  let mood: BhaktiMood = "Peaceful & Meditative";
  if (/aarti|arti/i.test(t)) mood = "Sacred Aarti";
  else if (isLiveKirtan) mood = "Ecstatic Kirtan";
  else if (/morning|prabhat|subah/i.test(t)) mood = "Morning Awakening";
  else if (/katha|gita|geeta/i.test(t)) mood = "Devotional Katha";
  else if (festivals.size > 0 && /navratri|garba|holi|janmashtami/i.test(t)) mood = "Festival Celebration";

  return {
    deity,
    bhaktiCategory: primaryCat,
    bhaktiCategories: Array.from(cats),
    mood,
    isLiveKirtan,
    festivalTags: Array.from(festivals),
  };
}

interface BhaktiDiscoveryTarget {
  singer?: string;
  query: string;
  hintDeity?: DeityId;
  hintCategory?: BhaktiCategorySlug;
  strictSingerMatch?: boolean;
}

const BHAKTI_SINGER_EXPANSION_TARGETS: BhaktiDiscoveryTarget[] = [
  { singer: "Pujya Rajan Ji", query: "Rajan Ji Maharaj Ram bhajan katha", hintDeity: "ram", hintCategory: "ram-bhajans", strictSingerMatch: true },
  { singer: "Pujya Rajan Ji", query: "Pujya Rajan Ji Maharaj bhajan", hintDeity: "ram", hintCategory: "ram-bhajans", strictSingerMatch: true },
  { singer: "Pujya Devkinandan Thakur", query: "Devkinandan Thakur bhajan Krishna", hintDeity: "krishna", hintCategory: "krishna-bhajans", strictSingerMatch: true },
  { singer: "Pujya Devkinandan Thakur", query: "Devkinandan Thakur Ji Maharaj kirtan", hintDeity: "krishna", hintCategory: "live-kirtans-satsang", strictSingerMatch: true },
  { singer: "Kanhaiya Mittal", query: "Kanhaiya Mittal Khatu Shyam bhajan official", hintDeity: "shyam-baba", hintCategory: "shyam-baba-bhajans", strictSingerMatch: true },
  { singer: "Indresh Upadhyay", query: "Indresh Upadhyay Krishna bhajan Bhaktipath official", hintDeity: "krishna", hintCategory: "krishna-bhajans", strictSingerMatch: true },
  { singer: "Jaya Kishori", query: "Jaya Kishori Krishna bhajan official", hintDeity: "krishna", hintCategory: "krishna-bhajans", strictSingerMatch: true },
  { singer: "Maithili Thakur", query: "Maithili Thakur Ram Vivah Shiv bhajan", hintDeity: "ram", hintCategory: "ram-bhajans", strictSingerMatch: true },
  { singer: "Hansraj Raghuwanshi", query: "Hansraj Raghuwanshi Shiv bhajan official", hintDeity: "shiv", hintCategory: "shiv-bhajans", strictSingerMatch: true },
  { singer: "Prem Bhushan Maharaj", query: "Prem Bhushan Maharaj Ram bhajan", hintDeity: "ram", hintCategory: "ram-bhajans", strictSingerMatch: true },
  { singer: "Chitra Vichitra Ji", query: "Baba Chitra Vichitra Ji Maharaj Radha Krishna bhajan", hintDeity: "radha-krishna", hintCategory: "radha-krishna-bhajans", strictSingerMatch: true },
  { singer: "Sanjay Mittal", query: "Sanjay Mittal Khatu Shyam bhajan official", hintDeity: "shyam-baba", hintCategory: "shyam-baba-bhajans", strictSingerMatch: true },
  { singer: "Devi Chitralekha", query: "Devi Chitralekha Ji sankirtan Radha Krishna bhajan", hintDeity: "radha-krishna", hintCategory: "live-kirtans-satsang", strictSingerMatch: true },
  { singer: "Hari Om Sharan", query: "Hari Om Sharan bhajan Hanuman Krishna Ram", hintDeity: "krishna", hintCategory: "krishna-bhajans", strictSingerMatch: true },
  { singer: "Jubin Nautiyal", query: "Jubin Nautiyal bhajan devotional Mere Ghar Ram", hintDeity: "ram", hintCategory: "ram-bhajans", strictSingerMatch: true },
  { singer: "Sachet Tandon", query: "Sachet Tandon devotional bhajan Shiv Ram", hintDeity: "shiv", hintCategory: "shiv-bhajans", strictSingerMatch: true },
  { singer: "Sonu Nigam", query: "Sonu Nigam bhajan aarti mantra devotional", hintDeity: "shiv", hintCategory: "aarti-and-mantras", strictSingerMatch: true },
  { singer: "Alka Yagnik", query: "Alka Yagnik devotional bhajan aarti Krishna Mata", hintDeity: "durga", hintCategory: "aarti-and-mantras", strictSingerMatch: true },
  { singer: "Anuradha Sriram", query: "Anuradha Sriram devotional sloka stotram bhajan", hintDeity: "vishnu", hintCategory: "sanskrit-stotras", strictSingerMatch: true },
  { singer: "Vinod Agarwal", query: "Vinod Agarwal Vrindavan Krishna bhajan", hintDeity: "radha-krishna", hintCategory: "krishna-bhajans", strictSingerMatch: true },
  { singer: "Shankar Mahadevan", query: "Shankar Mahadevan Ganesh Shiv devotional stotram", hintDeity: "ganesh", hintCategory: "ganesh-bhajans", strictSingerMatch: true },
];

const BHAKTI_CATEGORY_EXPANSION_TARGETS: BhaktiDiscoveryTarget[] = [
  { query: "Shirdi Sai Baba bhajan Kakad Aarti Sai dhun Anup Jalota Suresh Wadkar", hintDeity: "sai-baba", hintCategory: "sai-baba-bhajans" },
  { query: "Om Sai Namo Namah Shirdi Sai Baba bhajans full song", hintDeity: "sai-baba", hintCategory: "sai-baba-bhajans" },
  { query: "Khatu Shyam Baba bhajan Sanjay Mittal Kanhaiya Mittal Lakhbir Singh Lakha", hintDeity: "shyam-baba", hintCategory: "shyam-baba-bhajans" },
  { query: "Haare Ka Sahara Khatu Shyam Baba bhajan kirtan", hintDeity: "shyam-baba", hintCategory: "shyam-baba-bhajans" },
  { query: "Shrimad Bhagavad Gita chapter shlokas Geeta Saar Hindi Sanskrit", hintDeity: "krishna", hintCategory: "bhagavad-gita" },
  { query: "Bhagavad Gita path Adhyay chanting Krishna Updesh", hintDeity: "krishna", hintCategory: "bhagavad-gita" },
  { query: "Vishnu Sahasranamam Narayan bhajan Om Jai Jagdish Hare Lakshmi Narayan", hintDeity: "vishnu", hintCategory: "vishnu-narayan-bhajans" },
  { query: "Ganesh Vandana Aarti Sukhkarta Dukhharta Vakratunda Mahakaya", hintDeity: "ganesh", hintCategory: "ganesh-bhajans" },
  { query: "Guru Vandana Satsang Gurudev bhajan Sant Ravidas Kabir bhajan", hintDeity: "vedic-universal", hintCategory: "live-kirtans-satsang" },
];

export async function runPlaylistGapExpansionBatch(options?: {
  targetPerPlaylist?: number;
  maxSearchCalls?: number;
  slugs?: string[];
}): Promise<{
  totalInserted: number;
  totalUpgraded: number;
  duplicatesPrevented: number;
  searchCallsUsed: number;
  beforeCounts: Record<string, number>;
  afterCounts: Record<string, number>;
  quotaExhausted: boolean;
}> {
  const target = Math.max(20, options?.targetPerPlaylist ?? 108);
  const maxSearchCalls = Math.max(1, options?.maxSearchCalls ?? 40);
  const youtube = getYouTubeProvider();
  const jamendo = getJamendoProvider();

  const beforeAudit = auditAllHomeCollections();
  const beforeCounts = Object.fromEntries(beforeAudit.map((a) => [a.slug, a.totalUnique]));

  let totalInserted = 0;
  let totalUpgraded = 0;
  let duplicatesPrevented = 0;
  let searchCallsUsed = 0;
  let quotaExhausted = false;

  const targetSlugSet = options?.slugs ? new Set(options.slugs) : null;

  for (const seed of PLAYLIST_EXPANSION_SEEDS) {
    if (targetSlugSet && !targetSlugSet.has(seed.slug)) continue;

    const currentCount =
      auditAllHomeCollections().find((a) => a.slug === seed.slug)?.totalUnique ?? 0;
    if (currentCount >= target) continue;

    // 1. Free unlimited Jamendo full-length CC ingestion where suitable (Workout / Chill / Dance)
    if (jamendo.isConfigured() && seed.jamendoTags && seed.jamendoTags.length > 0) {
      for (const tag of seed.jamendoTags) {
        const latestCount =
          auditAllHomeCollections().find((a) => a.slug === seed.slug)?.totalUnique ?? 0;
        if (latestCount >= target + 8) break;
        try {
          const jRes = await jamendo.search({ query: "", genre: tag, page: 1, limit: 50 });
          const normalized = jRes.songs
            .filter((s) => !NOISE_TITLE_REJECT_RE.test(s.title) && s.duration >= 50)
            .map((s) => ({
              ...s,
              genre: seed.genre,
              language: s.language || (seed.slug === "chill-music" ? "Instrumental" : "English"),
            }));
          const ingested = ingestSongsIntoCatalog(normalized);
          totalInserted += ingested.inserted;
          totalUpgraded += ingested.upgraded;
          duplicatesPrevented += ingested.duplicates;
        } catch {
          // non-fatal
        }
      }
    }

    // 2. Official YouTube Data API v3 paginated search (50 items per page)
    if (!youtube.isConfigured() || quotaExhausted) continue;

    for (const qItem of seed.queries) {
      if (searchCallsUsed >= maxSearchCalls || quotaExhausted) break;
      const latestCount =
        auditAllHomeCollections().find((a) => a.slug === seed.slug)?.totalUnique ?? 0;
      if (latestCount >= target + 6) break;

      try {
        searchCallsUsed += 1;
        const ytSongs = await youtube.searchPaginated({
          query: qItem.q,
          genre: seed.genre,
          language: seed.language,
          maxPages: 1,
          maxResultsPerPage: 50,
          order: qItem.order || "relevance",
        });

        const cleaned: SongDTO[] = [];
        for (const s of ytSongs) {
          if (NOISE_TITLE_REJECT_RE.test(s.title)) continue;
          const { singer, cleanedTitle } = extractPrimaryPerformerFromYouTube(s, qItem.artistHint);
          // Only use the seed's era/regional genre as a neutral fallback — never blindly stamp mood genres (Sad/Party/Dance/Workout) onto arbitrary YouTube results!
          const candidateBase: SongDTO = {
            ...s,
            title: cleanedTitle,
            artist: singer,
            singer,
            artists: [singer],
            singers: [singer],
            genre:
              seed.slug === "sad-songs" ||
              seed.slug === "party-anthems" ||
              seed.slug === "dance-hits" ||
              seed.slug === "workout-music" ||
              seed.slug === "chill-music"
                ? s.genre && !/music/i.test(s.genre)
                  ? s.genre
                  : "Bollywood"
                : seed.slug === "2000s-bollywood"
                ? "2000s Bollywood"
                : seed.genre,
            language: seed.language,
          };
          const moodVerdict = classifyTrackMood(candidateBase);
          // Skip obvious cross-mood junk when expanding a specific mood query
          if (seed.slug === "sad-songs" && !moodVerdict.moodTags.includes("sad")) continue;
          if (seed.slug === "party-anthems" && !moodVerdict.moodTags.includes("party")) continue;
          if (seed.slug === "dance-hits" && !moodVerdict.moodTags.includes("dance")) continue;
          if (seed.slug === "workout-music" && !moodVerdict.moodTags.includes("workout")) continue;
          if (seed.slug === "chill-music" && !moodVerdict.moodTags.includes("chill")) continue;

          cleaned.push(enrichSongWithMoodMetadata(candidateBase));
        }

        const ingested = ingestSongsIntoCatalog(cleaned);
        totalInserted += ingested.inserted;
        totalUpgraded += ingested.upgraded;
        duplicatesPrevented += ingested.duplicates;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/quota|403|429/i.test(msg)) {
          quotaExhausted = true;
          break;
        }
      }
    }
  }

  const afterAudit = auditAllHomeCollections();
  const afterCounts = Object.fromEntries(afterAudit.map((a) => [a.slug, a.totalUnique]));

  return {
    totalInserted,
    totalUpgraded,
    duplicatesPrevented,
    searchCallsUsed,
    beforeCounts,
    afterCounts,
    quotaExhausted,
  };
}

export async function runBhajanCollectionExpansionBatch(options?: {
  minPerSinger?: number;
  minPerCategory?: number;
  maxSearchCalls?: number;
}): Promise<{
  bhajansAdded: number;
  duplicatesPrevented: number;
  addedPerSinger: Record<string, number>;
  searchCallsUsed: number;
  portraitsResolved: number;
  totalBhajansAfter: number;
  quotaExhausted: boolean;
}> {
  const minPerSinger = Math.max(5, options?.minPerSinger ?? 14);
  const minPerCategory = Math.max(20, options?.minPerCategory ?? 104);
  const maxSearchCalls = Math.max(1, options?.maxSearchCalls ?? 35);

  const youtube = getYouTubeProvider();
  const addedPerSinger: Record<string, number> = {};
  let bhajansAdded = 0;
  let duplicatesPrevented = 0;
  let searchCallsUsed = 0;
  let quotaExhausted = false;

  const existingArtistsMap = new Map(
    getBhaktiArtistsDirectory(undefined, 200).map((a) => [a.name.toLowerCase(), a.trackCount])
  );

  const processYouTubeCandidates = (
    songs: SongDTO[],
    target: BhaktiDiscoveryTarget
  ): BhaktiSongEntry[] => {
    const entries: BhaktiSongEntry[] = [];
    for (const s of songs) {
      if (NOISE_TITLE_REJECT_RE.test(s.title) || BHAKTI_REJECT_BOLLYWOOD_RE.test(s.title)) continue;
      // Strict devotional filter (mandatory for Bollywood playback artists like Sonu Nigam / Alka Yagnik / Jubin Nautiyal / Sachet)
      if (!BHAKTI_POSITIVE_HINT_RE.test(s.title)) continue;

      const { singer, cleanedTitle } = extractPrimaryPerformerFromYouTube(s, target.singer);
      if (target.strictSingerMatch && target.singer) {
        const hay = `${s.title} ${s.artist} ${singer}`.toLowerCase();
        const nameTokens = target.singer
          .toLowerCase()
          .replace(/\b(pujya|ji|maharaj|baba)\b/g, "")
          .trim()
          .split(/\s+/)
          .filter((t) => t.length >= 3);
        const matchesTarget = nameTokens.every((t) => hay.includes(t));
        if (!matchesTarget) continue;
      }

      const finalSinger = target.singer || singer;
      const inferred = inferBhaktiCategoryAndDeity(s.title, target.hintDeity, target.hintCategory);
      const vid = s.youtubeVideoId || s.providerTrackId;
      if (!vid) continue;

      entries.push({
        id: `youtube:${vid}`,
        title: cleanedTitle,
        singer: finalSinger,
        artists: [finalSinger],
        deity: inferred.deity,
        bhaktiCategory: inferred.bhaktiCategory,
        bhaktiCategories: inferred.bhaktiCategories,
        album: `${finalSinger} Bhakti Collection`,
        releaseYear: s.releaseYear || (s.releaseDate ? s.releaseDate.slice(0, 4) : "2024"),
        releaseDate: s.releaseDate || "2024-01-01",
        genre: "Devotional",
        language: inferred.bhaktiCategories.includes("sanskrit-stotras") ? "Sanskrit" : "Hindi",
        duration: s.duration || 240,
        coverImage: s.coverUrl,
        youtubeVideoId: vid,
        provider: "youtube",
        channelTitle: s.officialLabel || s.artist || "Official Devotional Channel",
        officialLabel: s.officialLabel || s.artist || "YouTube IFrame",
        playable: true,
        playbackAvailability: "full_available",
        verificationStatus: "verified_direct",
        verifiedAt: new Date().toISOString(),
        externalUrl: s.externalUrl || `https://www.youtube.com/watch?v=${vid}`,
        isLiveKirtan: inferred.isLiveKirtan,
        mood: inferred.mood,
        festivalTags: inferred.festivalTags,
        sourceCollection: "youtube-bhakti-expansion",
      });
    }
    return entries;
  };

  if (youtube.isConfigured()) {
    // 1. Singer-focused devotional expansion
    for (const target of BHAKTI_SINGER_EXPANSION_TARGETS) {
      if (searchCallsUsed >= maxSearchCalls || quotaExhausted) break;
      const currentSingerCount = target.singer
        ? existingArtistsMap.get(target.singer.toLowerCase()) || 0
        : 0;
      if (currentSingerCount >= minPerSinger) continue;

      try {
        searchCallsUsed += 1;
        const ytSongs = await youtube.searchPaginated({
          query: target.query,
          genre: "Devotional",
          language: "Hindi",
          maxPages: 1,
          maxResultsPerPage: 50,
          maxDurationSec: 1200, // Allow authentic longer Bhajans / Chalisas / Stotras up to 20 min
        });
        const entries = processYouTubeCandidates(ytSongs, target);
        const res = ingestDiscoveredBhaktiSongs(entries);
        bhajansAdded += res.added;
        duplicatesPrevented += res.duplicatesSkipped;
        if (target.singer && res.added > 0) {
          addedPerSinger[target.singer] = (addedPerSinger[target.singer] || 0) + res.added;
          existingArtistsMap.set(
            target.singer.toLowerCase(),
            currentSingerCount + res.added
          );
        }
      } catch (err) {
        if (/quota|403|429/i.test(err instanceof Error ? err.message : String(err))) {
          quotaExhausted = true;
          break;
        }
      }
    }

    // 2. Deity/tradition category gap fill (Sai Baba, Khatu Shyam, Bhagavad Gita, Vishnu, Ganesh)
    for (const target of BHAKTI_CATEGORY_EXPANSION_TARGETS) {
      if (searchCallsUsed >= maxSearchCalls || quotaExhausted) break;
      const catMeta = target.hintCategory
        ? getBhaktiCategories().find((c) => c.slug === target.hintCategory)
        : undefined;
      if (catMeta && catMeta.trackCount >= minPerCategory) continue;

      try {
        searchCallsUsed += 1;
        const ytSongs = await youtube.searchPaginated({
          query: target.query,
          genre: "Devotional",
          language: "Hindi",
          maxPages: 1,
          maxResultsPerPage: 50,
          maxDurationSec: 1200,
        });
        const entries = processYouTubeCandidates(ytSongs, target);
        const res = ingestDiscoveredBhaktiSongs(entries);
        bhajansAdded += res.added;
        duplicatesPrevented += res.duplicatesSkipped;
        for (const e of entries) {
          if (res.addedDtos.some((d) => d.id === e.id)) {
            addedPerSinger[e.singer] = (addedPerSinger[e.singer] || 0) + 1;
          }
        }
      } catch (err) {
        if (/quota|403|429/i.test(err instanceof Error ? err.message : String(err))) {
          quotaExhausted = true;
          break;
        }
      }
    }
  }

  // Resolve portraits for any newly added or pending devotional masters automatically
  const pendingMasters = getBhaktiArtistsDirectory(undefined, 80)
    .filter((a) => a.isFeaturedMaster && a.imageVerificationStatus !== "verified")
    .slice(0, 6)
    .map((a) => a.name);

  let portraitsResolved = 0;
  if (pendingMasters.length > 0) {
    const portraitRes = await resolveArtistPortraitsBatch(pendingMasters, {
      concurrency: 2,
      delayMs: 80,
      allowYouTubeSearch: true,
    }).catch(() => ({ verified: 0 }));
    portraitsResolved = portraitRes.verified;
  }

  return {
    bhajansAdded,
    duplicatesPrevented,
    addedPerSinger,
    searchCallsUsed,
    portraitsResolved,
    totalBhajansAfter: getAllBhaktiSongsSnapshot().length,
    quotaExhausted,
  };
}
