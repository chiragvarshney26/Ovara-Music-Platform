import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { BHAKTI_CATALOG } from "../data/bhaktiCatalog.ts";
import type {
  BhaktiCategorySlug,
  BhaktiMood,
  BhaktiSongEntry,
  DeityId,
  SyncedLyricLine,
} from "../data/bhaktiCatalogTypes.ts";
import { isDatabaseConfigured, isDatabaseReady, upsertSongs } from "../db/index.ts";
import type { AlbumDTO, ArtistCropPosition, ArtistImageVerificationStatus, SongDTO } from "../providers/types.ts";
import { getVerifiedArtistPortrait } from "./artistPortraitService.ts";
import { classifyMusicContent } from "./musicContentVerifier.ts";

const __bhaktiFilename = fileURLToPath(import.meta.url);
const __bhaktiDirname = path.dirname(__bhaktiFilename);
const BHAKTI_SNAPSHOT_PATH = path.resolve(__bhaktiDirname, "../data/discoveredBhaktiSnapshot.json");

export interface BhaktiCategoryMeta {
  slug: BhaktiCategorySlug;
  title: string;
  shortTitle: string;
  subtitle: string;
  deityFocus: string;
  trackCount: number;
  playableCount: number;
  coverImage: string;
}

export interface BhaktiArtistProfile {
  slug: string;
  name: string;
  role: string;
  tradition: string;
  deitySpecialty: string[];
  bio: string;
  imageUrl: string;
  profileImage?: string;
  originalImageUrl?: string;
  optimizedImageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  imageQualityStatus?: "high" | "medium" | "low" | "unknown";
  cropPosition?: ArtistCropPosition;
  lastImageVerifiedAt?: string;
  trackCount: number;
  playableCount: number;
  languages: string[];
  featuredAlbums: Array<{ title: string; trackCount: number; coverUrl: string; releaseYear: string }>;
  popularBhajans: SongDTO[];
  playlists: Array<{ slug: string; title: string; subtitle: string; tracks: SongDTO[] }>;
  isFeaturedMaster: boolean;
}

export interface BhaktiExperience {
  slug: string;
  title: string;
  subtitle: string;
  kind: "experience" | "festival";
  scheduleHint: string;
  description: string;
  coverImage: string;
  tracks: SongDTO[];
}

export const BHAKTI_CATEGORY_DEFINITIONS: Array<{
  slug: BhaktiCategorySlug;
  title: string;
  shortTitle: string;
  subtitle: string;
  deityFocus: string;
}> = [
  {
    slug: "krishna-bhajans",
    title: "Krishna Bhajans",
    shortTitle: "Krishna",
    subtitle: "Soulful melodies dedicated to Shri Krishna, Govind, and Banke Bihari.",
    deityFocus: "Shri Krishna",
  },
  {
    slug: "radha-krishna-bhajans",
    title: "Radha Krishna Bhajans",
    shortTitle: "Radha Krishna",
    subtitle: "Vrindavan prem ras, Barsana sankirtan, and eternal Yugal Sarkar devotion.",
    deityFocus: "Radha Krishna",
  },
  {
    slug: "ram-bhajans",
    title: "Ram Bhajans",
    shortTitle: "Shri Ram",
    subtitle: "Ayodhya Ramayan chaupais, Raghupati Raghav, and serene Ram dhun.",
    deityFocus: "Shri Ram",
  },
  {
    slug: "shiv-bhajans",
    title: "Shiv Bhajans",
    shortTitle: "Mahadev",
    subtitle: "Meditative Shiva tandav, Rudrashtakam, Om Namah Shivaya, and Himalayan chants.",
    deityFocus: "Lord Shiva",
  },
  {
    slug: "hanuman-bhajans",
    title: "Hanuman Bhajans & Chalisa",
    shortTitle: "Hanuman",
    subtitle: "Hanuman Chalisa, Sankat Mochan Ashtak, Sundarkand, and Bajrang Bali bhajans.",
    deityFocus: "Shri Hanuman",
  },
  {
    slug: "mata-rani-durga-bhajans",
    title: "Mata Rani / Durga Bhajans",
    shortTitle: "Mata Rani",
    subtitle: "Sacred Devi bhents, Navratri garba, Vaishno Devi hymns, and Durga Stuti.",
    deityFocus: "Maa Durga",
  },
  {
    slug: "ganesh-bhajans",
    title: "Ganesh Bhajans",
    shortTitle: "Ganpati",
    subtitle: "Auspicious Ganesh Vandana, Sukhkarta Dukhharta, and Siddhivinayak aartis.",
    deityFocus: "Lord Ganesha",
  },
  {
    slug: "vishnu-narayan-bhajans",
    title: "Vishnu & Narayan Bhajans",
    shortTitle: "Vishnu",
    subtitle: "Vishnu Sahasranamam, Om Namo Bhagavate Vasudevaya, and Hari bhakti.",
    deityFocus: "Lord Vishnu",
  },
  {
    slug: "sai-baba-bhajans",
    title: "Sai Baba Bhajans",
    shortTitle: "Sai Baba",
    subtitle: "Shirdi Sai Kakad Aarti, Sai dhun, and peaceful Sabka Malik Ek prayers.",
    deityFocus: "Shirdi Sai Baba",
  },
  {
    slug: "shyam-baba-bhajans",
    title: "Shyam Baba / Khatu Shyam",
    shortTitle: "Khatu Shyam",
    subtitle: "Haare Ka Sahara sankirtan and heartfelt Khatu Shyam Baba bhajans.",
    deityFocus: "Khatu Shyam",
  },
  {
    slug: "morning-bhajans",
    title: "Morning Bhajans",
    shortTitle: "Morning",
    subtitle: "Dawn prabhati bhajans and peaceful ragas to begin your day with clarity.",
    deityFocus: "Morning Ragas",
  },
  {
    slug: "aarti-and-mantras",
    title: "Aarti and Mantras",
    shortTitle: "Aarti & Mantras",
    subtitle: "Traditional temple aartis, Gayatri Mantra, Mahamrityunjaya, and Vedic jaap.",
    deityFocus: "Sacred Rituals",
  },
  {
    slug: "sanskrit-stotras",
    title: "Sanskrit Stotras",
    shortTitle: "Stotras",
    subtitle: "Classical Sanskrit hymns including Shiv Tandav, Lingashtakam, and Madhurashtakam.",
    deityFocus: "Classical Sanskrit",
  },
  {
    slug: "bhagavad-gita",
    title: "Bhagavad Gita & Recitations",
    shortTitle: "Bhagavad Gita",
    subtitle: "Shrimad Bhagavad Gita shlokas, Geeta Saar, and contemplative discourse.",
    deityFocus: "Shrimad Bhagavad Gita",
  },
  {
    slug: "live-kirtans-satsang",
    title: "Live Kirtans & Satsang",
    shortTitle: "Live Kirtan",
    subtitle: "Vrindavan sankirtan gatherings, temple satsang halls, and communal naam jaap.",
    deityFocus: "Satsang & Kirtan",
  },
];

interface CuratedArtistDefinition {
  canonicalName: string;
  aliases: string[];
  role: string;
  tradition: string;
  deitySpecialty: string[];
  bio: string;
}

const FEATURED_BHAKTI_ARTISTS: CuratedArtistDefinition[] = [
  {
    canonicalName: "Indresh Upadhyay",
    aliases: ["Indresh Upadhyay", "Indresh Ji Upadhyay", "Bhaktipath"],
    role: "Katha Vachak & Bhajan Vocalist",
    tradition: "Vrindavan Rasik Parampara",
    deitySpecialty: ["Shri Krishna", "Radha Krishna", "Shrimad Bhagavad Gita"],
    bio: "Born in Vrindavan, Acharya Indresh Upadhyay is celebrated for heartfelt Krishna sankirtan, Bhaktipath katha narrations, and deeply serene Braj bhajans.",
  },
  {
    canonicalName: "Anuradha Paudwal",
    aliases: ["Anuradha Paudwal"],
    role: "Devotional & Classical Playback Legend",
    tradition: "Sacred Aarti, Chalisa & Stotra",
    deitySpecialty: ["Maa Durga", "Lord Shiva", "Lord Ganesha", "Shri Hanuman"],
    bio: "Padma Shri awardee Anuradha Paudwal voiced India's most iconic morning aartis, Durga Saptashati, Gayatri Mantra, and classical Sanskrit stotras.",
  },
  {
    canonicalName: "Anup Jalota",
    aliases: ["Anup Jalota", "Anoop Jalota"],
    role: "Bhajan Samrat",
    tradition: "Classical Hindustani Bhajan & Nirgun",
    deitySpecialty: ["Shri Krishna", "Shri Ram", "Vedic Devotion"],
    bio: "Honored as Bhajan Samrat and recipient of the Padma Shri, Anup Jalota popularized timeless Krishna and Nirgun bhajans like Aisi Lagi Lagan.",
  },
  {
    canonicalName: "Hariharan",
    aliases: ["Hariharan"],
    role: "Padma Shri Vocalist & Composer",
    tradition: "Chalisa, Hindustani & Carnatic Bhakti",
    deitySpecialty: ["Shri Hanuman", "Shri Ram", "Lord Shiva"],
    bio: "Renowned classical and playback maestro Hariharan delivered the universally revered Hanuman Chalisa and meditative Sanskrit hymns.",
  },
  {
    canonicalName: "Narendra Chanchal",
    aliases: ["Narendra Chanchal"],
    role: "Mata Ki Bhents Maestro",
    tradition: "Vaishno Devi & Shakti Jagran",
    deitySpecialty: ["Maa Durga", "Mata Rani"],
    bio: "Narendra Chanchal became synonymous with Navratri jagrans and Vaishno Devi yatras through decades of soaring, devotional Mata Rani bhents.",
  },
  {
    canonicalName: "Lakhbir Singh Lakha",
    aliases: ["Lakhbir Singh Lakha", "Lakhbir Singh Lakkha"],
    role: "Devotional & Jagran Vocalist",
    tradition: "Mata Ki Bhents & Hanuman Bhakti",
    deitySpecialty: ["Maa Durga", "Shri Hanuman", "Khatu Shyam"],
    bio: "Famous for Pyara Saja Hai Tera Dwar Bhawani and Keejo Kesari Ke Laal, Lakhbir Singh Lakha brings exuberant devotion to millions of households.",
  },
  {
    canonicalName: "Jagjit Singh",
    aliases: ["Jagjit Singh"],
    role: "Master of Serene Bhajan & Ghazal",
    tradition: "Contemplative Acoustic Bhakti",
    deitySpecialty: ["Shri Krishna", "Shri Ram", "Morning Meditations"],
    bio: "Jagjit Singh's velvety baritone brought unmatched intimacy and calm to classics such as Hey Govind Hey Gopal and Hare Krishna Hare Murari.",
  },
  {
    canonicalName: "Kumar Vishu",
    aliases: ["Kumar Vishu"],
    role: "Senior Devotional Singer",
    tradition: "T-Series Bhakti & Temple Classics",
    deitySpecialty: ["Shri Ram", "Shri Hanuman", "Shri Krishna"],
    bio: "A beloved voice across 1990s and 2000s temple recordings, Kumar Vishu is known for heartfelt Ram, Krishna, and Hanuman devotional albums.",
  },
  {
    canonicalName: "Devi Chitralekha",
    aliases: ["Devi Chitralekha", "Devi Chitralekhaji"],
    role: "Spiritual Orator & Sankirtan Vocalist",
    tradition: "Gaudiya & Braj Sankirtan",
    deitySpecialty: ["Radha Krishna", "Shri Krishna", "Live Kirtan"],
    bio: "Hailing from Braj, Devi Chitralekha shares Shrimad Bhagavatam wisdom and soulful Radha Krishna sankirtan across India and worldwide.",
  },
  {
    canonicalName: "Jaya Kishori",
    aliases: ["Jaya Kishori", "Jaya Kishori Ji"],
    role: "Motivational & Spiritual Storyteller",
    tradition: "Nani Bai Ko Mayro & Krishna Bhakti",
    deitySpecialty: ["Shri Krishna", "Radha Krishna", "Shyam Baba"],
    bio: "Jaya Kishori inspires listeners with soulful Krishna bhajans, Meera Bai compositions, and spiritual reflections rooted in Gita teachings.",
  },
  {
    canonicalName: "Prem Bhushan Maharaj",
    aliases: ["Prem Bhushan Maharaj", "Prembhushan Maharaj"],
    role: "Ram Katha Vyas & Singer",
    tradition: "Awadhi Ramcharitmanas Parampara",
    deitySpecialty: ["Shri Ram", "Shri Hanuman"],
    bio: "Pujya Prem Bhushan Maharaj is revered for melodic Ram Katha renditions and soothing bhajans centered on Maryada Purushottam Shri Ram.",
  },
  {
    canonicalName: "Chitra Vichitra Ji",
    aliases: ["Chitra Vichitra Ji", "Chitra Vichitra Maharaj", "Baba Chitra Vichitra Ji", "Baba Chitra Vichitra"],
    role: "Vrindavan Rasik Singers",
    tradition: "Banke Bihari Dham Sankirtan",
    deitySpecialty: ["Radha Krishna", "Shri Krishna"],
    bio: "Vrindavan duo Chitra Vichitra Ji Maharaj are celebrated for deeply emotional Banke Bihari and Radha Rani padavali bhajans.",
  },
  {
    canonicalName: "Sanjay Mittal",
    aliases: ["Sanjay Mittal"],
    role: "Khatu Shyam & Sankirtan Maestro",
    tradition: "Khatu Dham & Marwari Bhakti",
    deitySpecialty: ["Khatu Shyam", "Shri Krishna", "Shri Hanuman"],
    bio: "Sanjay Mittal is one of the foremost voices of Khatu Shyam Baba sankirtan, known for soulful evening kirtans and Shyam Vandana.",
  },
  {
    canonicalName: "Suresh Wadkar",
    aliases: ["Suresh Wadkar"],
    role: "Padma Shri Classical Playback Maestro",
    tradition: "Marathi & Hindi Sacred Classics",
    deitySpecialty: ["Lord Ganesha", "Lord Vishnu", "Lord Shiva"],
    bio: "Trained in Hindustani classical music, Suresh Wadkar brings luminous precision to Ganesh Aarti, Omkar Swarupa, and Vishwanath stotras.",
  },
  {
    canonicalName: "Ravindra Jain",
    aliases: ["Ravindra Jain"],
    role: "Legendary Composer & Lyricist",
    tradition: "Ramayan & Epics Devotional Music",
    deitySpecialty: ["Shri Ram", "Shri Krishna"],
    bio: "Padma Shri composer Ravindra Jain created the immortal melodies of Ramanand Sagar's Ramayan and countless timeless Ram and Krishna bhajans.",
  },
  {
    canonicalName: "Vinod Agarwal",
    aliases: ["Vinod Agarwal", "Vinod Aggarwal"],
    role: "Braj Bhav Samrat",
    tradition: "Vrindavan Bhava & Kirtan",
    deitySpecialty: ["Radha Krishna", "Shri Krishna"],
    bio: "Remembered lovingly as the voice of Braj devotion, Vinod Agarwal moved audiences to tears with Mero Radha Raman Giridhari and Govind Mero Hai.",
  },
  {
    canonicalName: "Pujya Rajan Ji",
    aliases: ["Pujya Rajan Ji", "Pujya Rajan Ji Maharaj", "Rajan Ji Maharaj", "Rajan Ji"],
    role: "Ram Katha Vyas & Bhajan Singer",
    tradition: "Ayodhya & Bhojpuri Ram Bhakti",
    deitySpecialty: ["Shri Ram", "Shri Hanuman", "Lord Shiva"],
    bio: "Pujya Rajan Ji Maharaj is beloved nationwide for tender Awadhi Ram bhajans, Manas chaupais, and deeply moving Ram Katha kirtans.",
  },
  {
    canonicalName: "Pujya Devkinandan Thakur",
    aliases: ["Pujya Devkinandan Thakur", "Devkinandan Thakur Ji", "Devkinandan Thakur", "Thakur Devkinandan Ji"],
    role: "Bhagavat Katha Vachak & Singer",
    tradition: "Braj Dham & Shrimad Bhagavatam",
    deitySpecialty: ["Shri Krishna", "Radha Krishna", "Bhagavad Gita"],
    bio: "Shrimad Bhagavatam exponent Pujya Devkinandan Thakur Ji Maharaj delivers uplifting Krishna sankirtans and sacred vrindavan bhajans.",
  },
  {
    canonicalName: "Maithili Thakur",
    aliases: ["Maithili Thakur"],
    role: "Folk, Classical & Bhakti Vocalist",
    tradition: "Mithila Lok & Ramcharitmanas",
    deitySpecialty: ["Shri Ram", "Lord Shiva", "Mata Rani"],
    bio: "Maithili Thakur brings crystalline classical training and Mithila folk warmth to Ram Vivah geet, Shiv bhajans, and timeless chalisas.",
  },
  {
    canonicalName: "Hansraj Raghuwanshi",
    aliases: ["Hansraj Raghuwanshi", "Babaji Hansraj"],
    role: "Mahadev Devotional Singer",
    tradition: "Himalayan Shiv Bhakti",
    deitySpecialty: ["Lord Shiva", "Shri Ram"],
    bio: "Known across India as Babaji, Hansraj Raghuwanshi inspired modern Shiva devotion with Mera Bhola Hai Bhandari and soulful Pahadi bhajans.",
  },
  {
    canonicalName: "Kanhaiya Mittal",
    aliases: ["Kanhaiya Mittal", "Kanhiya Mittal"],
    role: "Khatu Shyam & Sanatan Sankirtan Singer",
    tradition: "Khatu Shyam Dham Kirtan",
    deitySpecialty: ["Khatu Shyam", "Shri Ram", "Shri Hanuman"],
    bio: "Kanhaiya Mittal is an iconic contemporary sankirtan singer celebrated for Jo Ram Ko Laye Hain and stirring Khatu Shyam Baba bhajans.",
  },
  {
    canonicalName: "Jubin Nautiyal",
    aliases: ["Jubin Nautiyal"],
    role: "Devotional & Playback Vocalist",
    tradition: "Contemporary Sacred Bhakti",
    deitySpecialty: ["Shri Ram", "Lord Shiva", "Shri Krishna"],
    bio: "Jubin Nautiyal's verified devotional repertoire includes Mere Ghar Ram Aaye Hain, Meri Maa Ke Barabar Koi Nahi, and serene Shiva chants.",
  },
  {
    canonicalName: "Sachet Tandon",
    aliases: ["Sachet Tandon", "Sachet-Parampara", "Sachet Parampara"],
    role: "Devotional Composer & Vocalist",
    tradition: "Sanskrit Stotra & Modern Bhakti",
    deitySpecialty: ["Lord Shiva", "Shri Ram", "Shri Hanuman"],
    bio: "Sachet Tandon's devotional works like Shiv Tandav Stotram and Ram Siya Ram blend orchestral grandeur with ancient sacred Sanskrit verses.",
  },
  {
    canonicalName: "Shankar Mahadevan",
    aliases: ["Shankar Mahadevan"],
    role: "Padma Shri Classical & Devotional Maestro",
    tradition: "Vedic Chants, Ganesha & Shiva Bhakti",
    deitySpecialty: ["Lord Ganesha", "Lord Shiva", "Shri Hanuman"],
    bio: "Shankar Mahadevan's powerhouse breath-control brings unforgettable reverence to Ganesh Vandana, Shiv Tandav, and sacred Sanskrit stotras.",
  },
  {
    canonicalName: "Sonu Nigam",
    aliases: ["Sonu Nigam"],
    role: "Devotional & Classical Vocalist",
    tradition: "Temple Aarti & Sacred Mantra",
    deitySpecialty: ["Lord Shiva", "Shri Krishna", "Maa Durga"],
    bio: "Sonu Nigam's devotional recordings span Gayatri Mantra, Jai Hanuman Gyan Gun Sagar, and serene morning temple prayers.",
  },
  {
    canonicalName: "Hari Om Sharan",
    aliases: ["Hari Om Sharan"],
    role: "Pioneer of Modern Hindi Bhajan",
    tradition: "Classical Ram, Krishna & Hanuman Bhakti",
    deitySpecialty: ["Shri Krishna", "Shri Ram", "Shri Hanuman"],
    bio: "Legend of Indian devotional music Hari Om Sharan gave generations beloved hymns like Maili Chadar Odhke Kaise and Hanuman Chalisa.",
  },
  {
    canonicalName: "Anuradha Sriram",
    aliases: ["Anuradha Sriram"],
    role: "Carnatic & Devotional Vocalist",
    tradition: "Vedic Slokas & South-North Sacred Hymns",
    deitySpecialty: ["Lord Vishnu", "Lord Ganesha", "Maa Durga"],
    bio: "Trained in Carnatic and Western classical music, Anuradha Sriram brings radiant clarity to Vishnu Sahasranamam and sacred devi stotrams.",
  },
  {
    canonicalName: "Alka Yagnik",
    aliases: ["Alka Yagnik"],
    role: "Melodic Devotional Vocalist",
    tradition: "Temple Aarti, Krishna & Devi Bhakti",
    deitySpecialty: ["Shri Krishna", "Maa Durga", "Shri Ram"],
    bio: "Alka Yagnik's serene devotional recordings celebrate Radha Krishna prem bhajans, Durga aartis, and soulful morning prayers.",
  },
  {
    canonicalName: "Mohammed Rafi",
    aliases: ["Mohammed Rafi", "Mohd Rafi", "Mohammad Rafi"],
    role: "Immortal Golden-Era Bhajan Legend",
    tradition: "Classic Hindi Sacred Hymns",
    deitySpecialty: ["Shri Ram", "Shri Krishna", "Lord Shiva"],
    bio: "Mohammed Rafi's timeless devotional classics including Sukh Ke Sab Saathi and Man Tarpat Hari Darshan Ko Aaj remain pillars of Indian bhakti.",
  },
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "bhakti";
}

const NON_SINGER_CHANNEL_REGEX =
  /^(saregama\s+bhakti|shemaroo(\s+sai)?\s+bhakti|t-series\s+bhakti(\s+sagar)?|rajshri\s+soul|tips\s+devotional|tips\s+bhakti.*|venus\s+devotional|times\s+music\s+spiritual|sonotek(\s+bhakti)?|zee\s+music\s+devotional|ultra\s+bhakti|bhakti\s+sagar|unknown(\s+artist)?|various\s+artists?|chorus|traditional(\s+devotional)?|backstage\s+siblings|chinnmayachannel|chinmayachannel|dadabhagwan|music\s+is\s+love|jmd\s+(?:music|bhakti).*|red\s+ribbon.*|nova\s+.*bhakti.*|nova\s+bhajan.*|divy\s+aradhna.*|vianet\s+lofi.*|sloka\s+sagar|bhakti\s+bhajan.*|bhajan\s+gangaa|bhakti\s+rasdhara.*|nav\s+bhakti|nupur\s+bhakti.*|sony\s+music\s+india|jai\s+jai\s+tv|shirdi\s+tv|om\s+bhajan\s+bhakti|hindi\s+serial\s+bhajan|study\s+with\s+fun|superhit\s+gaane|90'?s\s+gaane|dard\s+bhare\s+songs|spiritual\s+activity|shubh\s+bhakti.*|top\s+saawariya.*|khatu\s+shyam\s+(?:ji|sarkar|bhajan\s+sonotek)|saawariya|ardaas\s+bhakti|vaishno\s+bhakti|easy\s+treasure|vok\s+bhakti|nikava\s+music.*|tune\s+lyrico|som\s+bhakti.*|mks\s+gods|shirdi\s+ke\s+sai\s+baba|sai\s+baba|ganesh\s+aarti|bhakti|lofi\s+spiritual.*|pmd\s+bhakti.*|the\s+house\s+of.*|music\s+concert.*|music\s+bank.*|chapter\s+\d+|श्लोक\s*\d+|मराठी\s+आरती|ovara\s+featured\s+artist)$/i;

function isRecordLabelOrChannel(name: string): boolean {
  const clean = name.trim();
  if (!clean || clean.length < 2) return true;
  if (clean.startsWith("@")) return true;
  if (/^(chapter\s*\d+|श्लोक\s*\d+)/i.test(clean)) return true;
  if (
    /\b(official\s+channel|bhakti\s+sagar|spiritual|bhajan\s+kirtan|music\s+group|records|entertainments?|infotainment|comedy|shraddha|mantram|darshan|sangeet|sagar|bhakti|satsang|kirtan|tv|studio|zone|radio|gaane|bhojpuri|series|vibes|feel music|sanskar)\b/i.test(
      clean
    ) &&
    !FEATURED_BHAKTI_ARTISTS.some((f) => clean.toLowerCase().includes(f.canonicalName.toLowerCase()))
  ) {
    return true;
  }
  return NON_SINGER_CHANNEL_REGEX.test(clean);
}

function inferSingerFromLabelTrack(entry: BhaktiSongEntry): string {
  if (entry.singer && !isRecordLabelOrChannel(entry.singer)) {
    return canonicalizeArtistName(entry.singer);
  }
  const searchPool = `${entry.title} ${(entry.artists || []).join(" ")} ${entry.album}`.toLowerCase();
  for (const def of FEATURED_BHAKTI_ARTISTS) {
    if (
      searchPool.includes(def.canonicalName.toLowerCase()) ||
      def.aliases.some((a) => searchPool.includes(a.toLowerCase()))
    ) {
      return def.canonicalName;
    }
  }
  return entry.singer;
}

function canonicalizeArtistName(name: string): string {
  const trimmed = name.replace(/[\s\-–—|:]+$/g, "").replace(/^[\s\-–—|:]+/g, "").trim();
  const lower = trimmed.toLowerCase();
  for (const def of FEATURED_BHAKTI_ARTISTS) {
    if (
      def.canonicalName.toLowerCase() === lower ||
      def.aliases.some((a) => a.toLowerCase() === lower || lower.includes(a.toLowerCase()))
    ) {
      return def.canonicalName;
    }
  }
  return trimmed;
}

function mapBhaktiEntryToSongDTO(entry: BhaktiSongEntry): SongDTO {
  const isPlayable = Boolean(entry.playable && (entry.youtubeVideoId || entry.audioUrl));
  const canonicalSinger = inferSingerFromLabelTrack(entry);
  const artistList = entry.artists.map(canonicalizeArtistName).filter((a) => !isRecordLabelOrChannel(a));
  const artistDisplay = artistList.length > 0 ? artistList.join(", ") : canonicalSinger;
  const isJamendo = entry.provider === "jamendo" && Boolean(entry.audioUrl);

  return {
    id: entry.id,
    providerTrackId: entry.youtubeVideoId || (entry.id.includes(":") ? entry.id.slice(entry.id.indexOf(":") + 1) : entry.id),
    title: entry.title,
    singer: canonicalSinger,
    artists: artistList,
    singers: artistList,
    artist: artistDisplay || canonicalSinger,
    artistId: `bhakti-artist:${slugify(canonicalSinger)}`,
    album: entry.album,
    albumId: `bhakti-album:${slugify(entry.album)}`,
    coverUrl: entry.coverImage,
    coverImage: entry.coverImage,
    durationMs: entry.duration * 1000,
    duration: entry.duration,
    genre: "Devotional",
    language: entry.language,
    releaseDate: entry.releaseDate,
    releaseYear: entry.releaseYear,
    audioUrl: entry.audioUrl || "",
    provider: isJamendo ? "jamendo" : "youtube",
    providerLabel: isJamendo ? "Jamendo" : entry.officialLabel || "YouTube IFrame",
    officialLabel: entry.officialLabel,
    playable: isPlayable,
    playbackType: isPlayable ? "full" : "unavailable",
    playbackAvailability: isPlayable ? "full_available" : "unavailable",
    verificationStatus: entry.verificationStatus,
    verifiedAt: entry.verifiedAt,
    fullPlaybackAvailable: isPlayable,
    playbackSource: isPlayable ? (isJamendo ? "jamendo_stream" : "youtube_iframe") : "none",
    fullTrackStatus: isPlayable ? (isJamendo ? "full_stream" : "full_youtube_iframe") : "metadata_only",
    youtubeVideoId: entry.youtubeVideoId || undefined,
    license: isJamendo
      ? {
          name: "Jamendo Creative Commons",
          url: entry.externalUrl,
          attribution: `${canonicalSinger} via Jamendo`,
          terms: "Full-length licensed Creative Commons devotional audio stream.",
        }
      : {
          name: "YouTube Official IFrame Embed",
          url: entry.externalUrl,
          attribution: `${entry.channelTitle} — Official YouTube IFrame Player API`,
          terms: "Played strictly via official YouTube IFrame Player API.",
        },
    externalUrl: entry.externalUrl,
    reason: entry.unavailableReason,
    deity: entry.deity,
    bhaktiCategory: entry.bhaktiCategory,
    bhaktiCategories: entry.bhaktiCategories,
    isLiveKirtan: entry.isLiveKirtan,
    mood: entry.mood,
    festivalTags: entry.festivalTags,
    lyrics: entry.lyrics,
    syncedLyrics: entry.syncedLyrics,
    lyricsSource: entry.lyricsSource,
  };
}

interface IndexedBhaktiTrack {
  entry: BhaktiSongEntry;
  dto: SongDTO;
  canonicalSinger: string;
  artistSlugs: string[];
  searchBlob: string;
}

const STATIC_BHAKTI_IDS = new Set<string>(BHAKTI_CATALOG.map((e) => e.id));
const bhaktiById = new Map<string, SongDTO>();
const bhaktiByVideoId = new Set<string>();
const bhaktiByNormKey = new Set<string>();
const bhaktiIndex: IndexedBhaktiTrack[] = [];
const discoveredBhaktiEntries: BhaktiSongEntry[] = [];
const cacheStore = new Map<string, { expiresAt: number; value: unknown }>();
let indexWarmed = false;

function bhaktiNormKey(title: string, singer: string): string {
  return `${title.toLowerCase().replace(/[^a-z0-9]+/g, "")}::${singer.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
}

function addBhaktiEntryToIndex(raw: BhaktiSongEntry, isDiscovered: boolean): boolean {
  if (!raw?.id || !raw?.title?.trim()) return false;
  if (bhaktiById.has(raw.id)) return false;
  if (raw.youtubeVideoId && bhaktiByVideoId.has(raw.youtubeVideoId)) return false;

  const contentVerdict = classifyMusicContent(
    {
      id: raw.id,
      title: raw.title,
      artist: raw.singer,
      singer: raw.singer,
      album: raw.album,
      genre: raw.genre,
      language: raw.language,
      duration: raw.duration,
      channelTitle: raw.channelTitle,
      officialLabel: raw.officialLabel,
      provider: raw.provider,
    },
    { isBhaktiCollection: true }
  );
  if (!contentVerdict.allowed) return false;

  const dto: SongDTO = {
    ...mapBhaktiEntryToSongDTO(raw),
    contentClassification: contentVerdict.classification,
  };
  const canonicalSinger = dto.singer || canonicalizeArtistName(raw.singer);
  const nKey = bhaktiNormKey(dto.title, canonicalSinger);
  if (bhaktiByNormKey.has(nKey)) return false;

  const artistSlugs = Array.from(
    new Set([slugify(canonicalSinger), ...(dto.artists || []).map(slugify)])
  );
  const searchBlob = [
    dto.title,
    canonicalSinger,
    ...(dto.artists || []),
    dto.album,
    raw.deity,
    raw.bhaktiCategory,
    ...raw.bhaktiCategories,
    raw.language,
    raw.mood,
    ...raw.festivalTags,
    raw.officialLabel,
  ]
    .join(" ")
    .toLowerCase();

  bhaktiById.set(dto.id, dto);
  if (raw.youtubeVideoId) bhaktiByVideoId.add(raw.youtubeVideoId);
  bhaktiByNormKey.add(nKey);
  bhaktiIndex.push({
    entry: raw,
    dto,
    canonicalSinger,
    artistSlugs,
    searchBlob,
  });
  if (isDiscovered && !STATIC_BHAKTI_IDS.has(raw.id)) {
    discoveredBhaktiEntries.push(raw);
  }
  return true;
}

export function persistDiscoveredBhaktiSnapshot(): number {
  try {
    fs.mkdirSync(path.dirname(BHAKTI_SNAPSHOT_PATH), { recursive: true });
    fs.writeFileSync(
      BHAKTI_SNAPSHOT_PATH,
      JSON.stringify(
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          count: discoveredBhaktiEntries.length,
          entries: discoveredBhaktiEntries,
        },
        null,
        2
      ),
      "utf8"
    );
    return discoveredBhaktiEntries.length;
  } catch {
    return 0;
  }
}

export function ingestDiscoveredBhaktiSongs(
  entries: BhaktiSongEntry[],
  options?: { persistSnapshot?: boolean; persistToDb?: boolean }
): { added: number; duplicatesSkipped: number; addedDtos: SongDTO[] } {
  warmBhaktiCatalogIndex();
  let added = 0;
  let duplicatesSkipped = 0;
  const addedDtos: SongDTO[] = [];

  for (const entry of entries) {
    if (addBhaktiEntryToIndex(entry, true)) {
      added += 1;
      const dto = bhaktiById.get(entry.id);
      if (dto) addedDtos.push(dto);
    } else {
      duplicatesSkipped += 1;
    }
  }

  if (added > 0) {
    cacheStore.clear();
    if (options?.persistSnapshot !== false) {
      persistDiscoveredBhaktiSnapshot();
    }
    if (options?.persistToDb !== false && isDatabaseConfigured() && isDatabaseReady() && addedDtos.length > 0) {
      void upsertSongs(addedDtos);
    }
  }

  return { added, duplicatesSkipped, addedDtos };
}

function getCached<T>(key: string): T | null {
  const hit = cacheStore.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T;
  }
  return null;
}

function setCached<T>(key: string, value: T, ttlMs = 60_000): T {
  cacheStore.set(key, { expiresAt: Date.now() + ttlMs, value });
  return value;
}

export function warmBhaktiCatalogIndex(): {
  totalBhajans: number;
  verifiedPlayableCount: number;
  unavailableCount: number;
} {
  if (!indexWarmed) {
    indexWarmed = true;
    for (const raw of BHAKTI_CATALOG) {
      addBhaktiEntryToIndex(raw, false);
    }
    try {
      if (fs.existsSync(BHAKTI_SNAPSHOT_PATH)) {
        const rawText = fs.readFileSync(BHAKTI_SNAPSHOT_PATH, "utf8");
        const parsed = JSON.parse(rawText) as { entries?: BhaktiSongEntry[] };
        if (Array.isArray(parsed.entries)) {
          for (const e of parsed.entries) {
            addBhaktiEntryToIndex(e, true);
          }
        }
      }
    } catch {
      // Non-fatal if snapshot missing
    }
  }
  const totalBhajans = bhaktiIndex.length;
  const verifiedPlayableCount = bhaktiIndex.filter((t) => t.dto.fullPlaybackAvailable).length;
  return {
    totalBhajans,
    verifiedPlayableCount,
    unavailableCount: totalBhajans - verifiedPlayableCount,
  };
}

// Warm immediately on module load
warmBhaktiCatalogIndex();

export function getBhaktiSongById(id: string): SongDTO | null {
  warmBhaktiCatalogIndex();
  return bhaktiById.get(id) || null;
}

export function getAllBhaktiSongsSnapshot(): SongDTO[] {
  warmBhaktiCatalogIndex();
  return bhaktiIndex.map((x) => x.dto);
}

function getCuratedArtistDef(nameOrSlug: string): CuratedArtistDefinition | undefined {
  const lower = nameOrSlug.toLowerCase();
  const s = slugify(nameOrSlug);
  return FEATURED_BHAKTI_ARTISTS.find(
    (def) =>
      def.canonicalName.toLowerCase() === lower ||
      slugify(def.canonicalName) === s ||
      def.aliases.some((a) => a.toLowerCase() === lower || slugify(a) === s)
  );
}

function trackMatchesArtistSlug(track: IndexedBhaktiTrack, artistSlug: string): boolean {
  if (track.artistSlugs.includes(artistSlug)) return true;
  const def = getCuratedArtistDef(artistSlug);
  if (!def) return false;
  return def.aliases.some(
    (alias) =>
      track.canonicalSinger.toLowerCase() === alias.toLowerCase() ||
      track.searchBlob.includes(alias.toLowerCase())
  );
}

export function getBhaktiCategories(): BhaktiCategoryMeta[] {
  warmBhaktiCatalogIndex();
  const cached = getCached<BhaktiCategoryMeta[]>("categories");
  if (cached) return cached;

  const list: BhaktiCategoryMeta[] = BHAKTI_CATEGORY_DEFINITIONS.map((def) => {
    const matches = bhaktiIndex.filter((t) => t.entry.bhaktiCategories.includes(def.slug));
    const playableMatches = matches.filter((t) => t.dto.fullPlaybackAvailable);
    const coverTrack = playableMatches.find((t) => Boolean(t.dto.coverUrl)) || matches[0];
    return {
      slug: def.slug,
      title: def.title,
      shortTitle: def.shortTitle,
      subtitle: def.subtitle,
      deityFocus: def.deityFocus,
      trackCount: matches.length,
      playableCount: playableMatches.length,
      coverImage: coverTrack?.dto.coverUrl || "",
    };
  });

  return setCached("categories", list, 5 * 60_000);
}

export function getBhaktiCategoryMeta(slug: string): BhaktiCategoryMeta | null {
  warmBhaktiCatalogIndex();
  const clean = slug.trim().toLowerCase();
  if (clean === "morning-and-evening-bhajans") {
    const matches = bhaktiIndex.filter(
      (t) =>
        t.entry.bhaktiCategories.includes("morning-bhajans") ||
        t.entry.bhaktiCategories.includes("aarti-and-mantras") ||
        t.entry.mood === "Morning Awakening" ||
        /\b(aarti|sandhya|morning|prabhat|suprabhat)\b/i.test(t.dto.title)
    );
    const playableMatches = matches.filter((t) => t.dto.fullPlaybackAvailable);
    const coverTrack = playableMatches.find((t) => Boolean(t.dto.coverUrl)) || matches[0];
    return {
      slug: "morning-bhajans",
      title: "Morning and Evening Bhajans",
      shortTitle: "Morning & Evening",
      subtitle: "Dawn prabhati ragas, Gayatri Mantra, and serene Sandhya aartis for sunrise and dusk prayer.",
      deityFocus: "Dawn & Sandhya Aarti",
      trackCount: matches.length,
      playableCount: playableMatches.length,
      coverImage: coverTrack?.dto.coverUrl || "",
    };
  }
  return getBhaktiCategories().find((c) => c.slug === clean) || null;
}

export interface BhaktiQueryFilters {
  q?: string;
  category?: string;
  deity?: string;
  singer?: string;
  language?: string;
  mood?: string;
  festival?: string;
  playableOnly?: boolean;
  sort?: "popular" | "newest" | "oldest" | "title" | "duration";
  page?: number;
  limit?: number;
}

export function queryBhaktiSongs(filters: BhaktiQueryFilters) {
  warmBhaktiCatalogIndex();
  const page = Math.max(1, Math.floor(Number(filters.page) || 1));
  const limit = Math.min(Math.max(1, Math.floor(Number(filters.limit) || 24)), 100);
  const offset = (page - 1) * limit;

  let items = bhaktiIndex;

  if (filters.category?.trim() && filters.category !== "all") {
    const rawCat = filters.category.trim().toLowerCase();
    if (rawCat === "morning-and-evening-bhajans") {
      items = items.filter(
        (t) =>
          t.entry.bhaktiCategories.includes("morning-bhajans") ||
          t.entry.bhaktiCategories.includes("aarti-and-mantras") ||
          t.entry.mood === "Morning Awakening" ||
          /\b(aarti|sandhya|morning|prabhat|suprabhat)\b/i.test(t.dto.title)
      );
    } else {
      const cat = rawCat as BhaktiCategorySlug;
      items = items.filter(
        (t) => t.entry.bhaktiCategory === cat || t.entry.bhaktiCategories.includes(cat)
      );
    }
  }
  if (filters.deity?.trim() && filters.deity !== "all") {
    const d = filters.deity.trim().toLowerCase();
    items = items.filter((t) => t.entry.deity.toLowerCase() === d);
  }
  if (filters.singer?.trim()) {
    const sSlug = slugify(filters.singer);
    const sLower = filters.singer.trim().toLowerCase();
    items = items.filter(
      (t) =>
        trackMatchesArtistSlug(t, sSlug) ||
        t.canonicalSinger.toLowerCase().includes(sLower) ||
        (t.dto.artists || []).some((a) => a.toLowerCase().includes(sLower))
    );
  }
  if (filters.language?.trim() && filters.language !== "all") {
    const l = filters.language.trim().toLowerCase();
    items = items.filter((t) => t.entry.language.toLowerCase().includes(l));
  }
  if (filters.mood?.trim() && filters.mood !== "all") {
    const m = filters.mood.trim().toLowerCase();
    items = items.filter((t) => t.entry.mood.toLowerCase().includes(m));
  }
  if (filters.festival?.trim()) {
    const f = filters.festival.trim().toLowerCase();
    items = items.filter((t) => t.entry.festivalTags.some((ft) => ft.toLowerCase().includes(f)));
  }
  if (filters.playableOnly) {
    items = items.filter((t) => t.dto.fullPlaybackAvailable);
  }
  if (filters.q?.trim()) {
    const tokens = filters.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    items = items.filter((t) => tokens.every((tok) => t.searchBlob.includes(tok)));
  }

  const sorted = [...items];
  if (filters.sort === "newest") {
    sorted.sort((a, b) => (b.entry.releaseDate || "").localeCompare(a.entry.releaseDate || ""));
  } else if (filters.sort === "oldest") {
    sorted.sort((a, b) => (a.entry.releaseDate || "").localeCompare(b.entry.releaseDate || ""));
  } else if (filters.sort === "title") {
    sorted.sort((a, b) => a.dto.title.localeCompare(b.dto.title));
  } else if (filters.sort === "duration") {
    sorted.sort((a, b) => b.dto.duration - a.dto.duration);
  } else {
    sorted.sort((a, b) => {
      const playDiff = Number(b.dto.fullPlaybackAvailable) - Number(a.dto.fullPlaybackAvailable);
      if (playDiff !== 0) return playDiff;
      const lyricsDiff = Number(Boolean(b.entry.syncedLyrics)) - Number(Boolean(a.entry.syncedLyrics));
      if (lyricsDiff !== 0) return lyricsDiff;
      const featA = FEATURED_BHAKTI_ARTISTS.some((f) => f.canonicalName === a.canonicalSinger) ? 1 : 0;
      const featB = FEATURED_BHAKTI_ARTISTS.some((f) => f.canonicalName === b.canonicalSinger) ? 1 : 0;
      if (featB !== featA) return featB - featA;
      return (b.entry.releaseDate || "").localeCompare(a.entry.releaseDate || "");
    });
  }

  const total = sorted.length;
  const pageSongs = sorted.slice(offset, offset + limit).map((t) => t.dto);

  return {
    total,
    playableTotal: sorted.filter((t) => t.dto.fullPlaybackAvailable).length,
    page,
    limit,
    hasMore: offset + pageSongs.length < total,
    songs: pageSongs,
  };
}

export function getBhaktiArtistsDirectory(q?: string, limit = 60): BhaktiArtistProfile[] {
  warmBhaktiCatalogIndex();
  const fullKey = `artists:directory:full:${bhaktiIndex.length}`;
  let baseProfiles = getCached<BhaktiArtistProfile[]>(fullKey);

  if (!baseProfiles) {
    const map = new Map<
      string,
      {
        name: string;
        slug: string;
        tracks: IndexedBhaktiTrack[];
        seenIds: Set<string>;
        curated?: CuratedArtistDefinition;
      }
    >();

    // Always seed all featured masters first so every requested master appears cleanly
    for (const def of FEATURED_BHAKTI_ARTISTS) {
      const slug = slugify(def.canonicalName);
      map.set(slug, {
        name: def.canonicalName,
        slug,
        tracks: [],
        seenIds: new Set<string>(),
        curated: def,
      });
    }

    const featuredBuckets = FEATURED_BHAKTI_ARTISTS.map((def) => {
      const slug = slugify(def.canonicalName);
      return { slug, bucket: map.get(slug)! };
    });

    // Single pass over bhaktiIndex (avoids repeated O(featured * N) rescans)
    for (const track of bhaktiIndex) {
      const rawName = track.canonicalSinger;
      if (rawName && !isRecordLabelOrChannel(rawName)) {
        const name = canonicalizeArtistName(rawName) || rawName;
        const slug = slugify(name);
        let bucket = map.get(slug);
        if (!bucket) {
          bucket = {
            name,
            slug,
            tracks: [],
            seenIds: new Set<string>(),
            curated: getCuratedArtistDef(name) || getCuratedArtistDef(rawName),
          };
          map.set(slug, bucket);
        }
        if (!bucket.seenIds.has(track.dto.id)) {
          bucket.seenIds.add(track.dto.id);
          bucket.tracks.push(track);
        }
      }

      // Attach featured master aliases/collaborations inside the same pass
      for (const { slug, bucket } of featuredBuckets) {
        if (bucket.seenIds.has(track.dto.id)) continue;
        if (trackMatchesArtistSlug(track, slug)) {
          bucket.seenIds.add(track.dto.id);
          bucket.tracks.push(track);
        }
      }
    }

    baseProfiles = [];

    for (const bucket of map.values()) {
      if (bucket.tracks.length === 0 && !bucket.curated) continue;
      // Exclude non-curated one-off noise unless they have >= 2 verified devotional tracks
      if (!bucket.curated && bucket.tracks.length < 2) continue;

      const sortedTracks = [...bucket.tracks].sort(
        (a, b) =>
          Number(b.dto.fullPlaybackAvailable) - Number(a.dto.fullPlaybackAvailable) ||
          Number(b.canonicalSinger === bucket.name) - Number(a.canonicalSinger === bucket.name) ||
          (b.entry.releaseDate || "").localeCompare(a.entry.releaseDate || "")
      );
      const playableCount = sortedTracks.filter((t) => t.dto.fullPlaybackAvailable).length;
      const portrait = getVerifiedArtistPortrait(bucket.name);

      const deityCount = new Map<string, number>();
      const langs = new Set<string>();
      const albumMap = new Map<string, { title: string; trackCount: number; coverUrl: string; releaseYear: string }>();

      for (const t of sortedTracks) {
        deityCount.set(t.entry.deity, (deityCount.get(t.entry.deity) || 0) + 1);
        langs.add(t.entry.language);
        const alb = t.dto.album || "Devotional Collection";
        const prevAlb = albumMap.get(alb.toLowerCase());
        if (prevAlb) {
          prevAlb.trackCount += 1;
        } else {
          albumMap.set(alb.toLowerCase(), {
            title: alb,
            trackCount: 1,
            coverUrl: t.dto.coverUrl,
            releaseYear: t.dto.releaseYear,
          });
        }
      }

      const topDeities =
        bucket.curated?.deitySpecialty ||
        Array.from(deityCount.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([d]) => d.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()));

      baseProfiles.push({
        slug: bucket.slug,
        name: bucket.name,
        role: bucket.curated?.role || "Devotional Vocalist",
        tradition: bucket.curated?.tradition || "Indian Bhakti & Sacred Music",
        deitySpecialty: topDeities,
        bio:
          bucket.curated?.bio ||
          `${bucket.name} brings heartfelt devotional singing across ${sortedTracks.length} verified tracks in OVARA Bhakti.`,
        imageUrl: portrait.profileImage,
        profileImage: portrait.profileImage,
        originalImageUrl: portrait.originalImageUrl,
        optimizedImageUrl: portrait.optimizedImageUrl,
        imageSource: portrait.imageSource,
        imageAttribution: portrait.imageAttribution,
        imageVerificationStatus: portrait.imageVerificationStatus,
        imageQualityStatus: portrait.imageQualityStatus,
        cropPosition: portrait.cropPosition,
        lastImageVerifiedAt: portrait.lastImageVerifiedAt,
        trackCount: sortedTracks.length,
        playableCount,
        languages: Array.from(langs),
        featuredAlbums: Array.from(albumMap.values()).slice(0, 4),
        // Directory cards do not render popularBhajans; detail endpoint populates full track list.
        popularBhajans: [],
        playlists: [],
        isFeaturedMaster: Boolean(bucket.curated),
      });
    }

    baseProfiles.sort((a, b) => {
      if (a.isFeaturedMaster !== b.isFeaturedMaster) return a.isFeaturedMaster ? -1 : 1;
      return b.trackCount - a.trackCount;
    });

    setCached(fullKey, baseProfiles, 5 * 60_000);
  }

  const needle = (q || "").trim().toLowerCase();
  if (!needle) {
    return baseProfiles.slice(0, limit);
  }

  return baseProfiles
    .filter((a) => {
      const hay = `${a.name} ${a.tradition} ${a.deitySpecialty.join(" ")}`.toLowerCase();
      return hay.includes(needle);
    })
    .slice(0, limit);
}

export function getBhaktiArtistProfile(slug: string): BhaktiArtistProfile | null {
  warmBhaktiCatalogIndex();
  const cleanSlug = slugify(slug);
  const all = getBhaktiArtistsDirectory(undefined, 200);
  const found = all.find((a) => a.slug === cleanSlug || slugify(a.name) === cleanSlug);
  if (!found) return null;

  const matchingTracks = bhaktiIndex
    .filter((t) => trackMatchesArtistSlug(t, found.slug))
    .sort(
      (a, b) =>
        Number(b.dto.fullPlaybackAvailable) - Number(a.dto.fullPlaybackAvailable) ||
        (b.entry.releaseDate || "").localeCompare(a.entry.releaseDate || "")
    )
    .map((t) => t.dto);

  const playlists: BhaktiArtistProfile["playlists"] = [];
  if (matchingTracks.length > 0) {
    playlists.push({
      slug: `${found.slug}-essentials`,
      title: `${found.name} Essentials`,
      subtitle: `Signature bhajans and sacred chants curated from ${found.name}'s verified repertoire.`,
      tracks: matchingTracks.slice(0, 20),
    });
  }
  const peaceful = matchingTracks.filter(
    (t) => t.mood === "Peaceful & Meditative" || t.mood === "Morning Awakening"
  );
  if (peaceful.length >= 3) {
    playlists.push({
      slug: `${found.slug}-morning-dhyan`,
      title: `${found.name}: Morning & Dhyan`,
      subtitle: "Gentle contemplative bhajans for dawn prayer and quiet reflection.",
      tracks: peaceful.slice(0, 15),
    });
  }

  return {
    ...found,
    popularBhajans: matchingTracks,
    playlists,
  };
}

export function getBhaktiExperiencesList(): BhaktiExperience[] {
  warmBhaktiCatalogIndex();
  const cached = getCached<BhaktiExperience[]>("experiences");
  if (cached) return cached;

  const pick = (pred: (t: IndexedBhaktiTrack) => boolean, limit = 24): SongDTO[] =>
    bhaktiIndex
      .filter((t) => t.dto.fullPlaybackAvailable && pred(t))
      .sort(
        (a, b) =>
          Number(Boolean(b.entry.syncedLyrics)) - Number(Boolean(a.entry.syncedLyrics)) ||
          (b.entry.releaseDate || "").localeCompare(a.entry.releaseDate || "")
      )
      .slice(0, limit)
      .map((t) => t.dto);

  const specs: Array<Omit<BhaktiExperience, "tracks" | "coverImage"> & { filter: (t: IndexedBhaktiTrack) => boolean }> = [
    {
      slug: "morning-bhakti",
      title: "Morning Bhakti",
      subtitle: "Prabhati bhajans, Gayatri Mantra & dawn ragas",
      kind: "experience",
      scheduleHint: "Dawn · 5:00 AM – 9:00 AM",
      description: "Begin your morning in stillness with verified dawn bhajans, Suprabhatam, and uplifting Vedic chants.",
      filter: (t) =>
        t.entry.bhaktiCategories.includes("morning-bhajans") ||
        t.entry.mood === "Morning Awakening",
    },
    {
      slug: "krishna-bhakti-radio",
      title: "Krishna Bhakti Radio",
      subtitle: "Continuous Vrindavan ras, Banke Bihari & Govind melodies",
      kind: "experience",
      scheduleHint: "24/7 Continuous Flow",
      description: "Immerse in uninterrupted bhajans dedicated to Shri Krishna and Radha Rani by Indresh Upadhyay, Jaya Kishori, Anup Jalota, and Jagjit Singh.",
      filter: (t) =>
        t.entry.deity === "krishna" || t.entry.deity === "radha-krishna",
    },
    {
      slug: "ram-naam-jaap",
      title: "Ram Naam Jaap",
      subtitle: "Serene Ram dhun, Ramayan chaupais & Ayodhya bhajans",
      kind: "experience",
      scheduleHint: "Continuous Chanting",
      description: "Center your breath and awareness with soothing Shri Ram bhajans, Ramcharitmanas recitations, and Prem Bhushan Maharaj kirtans.",
      filter: (t) => t.entry.deity === "ram",
    },
    {
      slug: "shiv-dhun",
      title: "Shiv Dhun & Rudrashtakam",
      subtitle: "Om Namah Shivaya, Shiv Tandav & Himalayan dhyan",
      kind: "experience",
      scheduleHint: "Deep Meditation",
      description: "Enter meditative silence with ancient Sanskrit Shiva stotras, Mahamrityunjaya mantra, and sacred Mahadev dhuns.",
      filter: (t) => t.entry.deity === "shiv",
    },
    {
      slug: "hanuman-chalisa",
      title: "Hanuman Chalisa Sanctuary",
      subtitle: "Complete Chalisa renditions, Bajrang Baan & Sankat Mochan",
      kind: "experience",
      scheduleHint: "Tuesday & Saturday Special",
      description: "Revered complete renditions of Goswami Tulsidas's Hanuman Chalisa with synchronized sacred text.",
      filter: (t) =>
        t.entry.deity === "hanuman" || /chalisa/i.test(t.dto.title),
    },
    {
      slug: "evening-aarti",
      title: "Evening Sandhya Aarti",
      subtitle: "Om Jai Jagdish Hare, Ganesh Aarti & temple lamps",
      kind: "experience",
      scheduleHint: "Dusk · 6:00 PM – 8:30 PM",
      description: "Gather for evening Sandhya Aarti featuring beloved temple prayers with synchronized lyrics.",
      filter: (t) =>
        t.entry.bhaktiCategories.includes("aarti-and-mantras") ||
        /aarti/i.test(t.dto.title),
    },
    {
      slug: "peaceful-meditation",
      title: "Peaceful Meditation & Gita",
      subtitle: "Vedic mantras, Bhagavad Gita shlokas & sitar calm",
      kind: "experience",
      scheduleHint: "Calm & Contemplation",
      description: "Gentle Vedic mantras, Bhagavad Gita chanting, and serene acoustic devotional soundscapes.",
      filter: (t) =>
        t.entry.mood === "Peaceful & Meditative" ||
        t.entry.bhaktiCategories.includes("bhagavad-gita") ||
        t.dto.language === "Instrumental",
    },
    {
      slug: "live-kirtan-collection",
      title: "Live Kirtan & Satsang Hall",
      subtitle: "Vrindavan sankirtan, Khatu Dham & communal bhakti",
      kind: "experience",
      scheduleHint: "Congregational Singing",
      description: "Feel the warmth of live temple sankirtans and spiritual discourses from Vrindavan and across India.",
      filter: (t) =>
        t.entry.isLiveKirtan ||
        t.entry.bhaktiCategories.includes("live-kirtans-satsang"),
    },
    // Festival Specials
    {
      slug: "janmashtami",
      title: "Janmashtami Utsav",
      subtitle: "Midnight Nandotsav, Govind Aala Re & Krishna Kirtan",
      kind: "festival",
      scheduleHint: "Festival Collection",
      description: "Celebrate Shri Krishna Janmashtami with joyful Gokul, Mathura, and Vrindavan devotional songs.",
      filter: (t) =>
        t.entry.festivalTags.includes("Janmashtami") ||
        t.entry.deity === "krishna" ||
        t.entry.deity === "radha-krishna",
    },
    {
      slug: "ram-navami",
      title: "Ram Navami Celebrations",
      subtitle: "Bhaye Prakat Kripala, Ayodhya celebrations & Ram Stuti",
      kind: "festival",
      scheduleHint: "Festival Collection",
      description: "Sacred melodies honoring Shri Ram's birth with timeless Ramayan hymns and kirtans.",
      filter: (t) =>
        t.entry.festivalTags.includes("Ram Navami") || t.entry.deity === "ram",
    },
    {
      slug: "mahashivratri",
      title: "Mahashivratri Jagran",
      subtitle: "All-night Shiva Tandav, Rudra Abhishek & Om Namah Shivaya",
      kind: "festival",
      scheduleHint: "Festival Collection",
      description: "Sacred night vigil bhajans and Sanskrit stotras dedicated to Adi Yogi Mahadev.",
      filter: (t) =>
        t.entry.festivalTags.includes("Mahashivratri") || t.entry.deity === "shiv",
    },
    {
      slug: "navratri",
      title: "Navratri Devi Bhakti",
      subtitle: "Nine nights of Maa Durga, Ambe Aarti & Narendra Chanchal bhents",
      kind: "festival",
      scheduleHint: "Festival Collection",
      description: "Energetic and reverent Maa Durga bhajans, Stuti, and Navratri hymns.",
      filter: (t) =>
        t.entry.festivalTags.includes("Navratri") || t.entry.deity === "durga",
    },
    {
      slug: "diwali",
      title: "Diwali & Ganesh Lakshmi Puja",
      subtitle: "Ganesh Vandana, Mahalakshmi Aarti & Festival of Lights",
      kind: "festival",
      scheduleHint: "Festival Collection",
      description: "Auspicious Ganesh, Lakshmi, Vishnu, and Deepavali prayers to illuminate your home.",
      filter: (t) =>
        t.entry.festivalTags.includes("Diwali") ||
        t.entry.deity === "ganesh" ||
        t.entry.deity === "vishnu",
    },
  ];

  const built: BhaktiExperience[] = specs.map((spec) => {
    const tracks = pick(spec.filter, 28);
    return {
      slug: spec.slug,
      title: spec.title,
      subtitle: spec.subtitle,
      kind: spec.kind,
      scheduleHint: spec.scheduleHint,
      description: spec.description,
      coverImage: tracks[0]?.coverUrl || "",
      tracks,
    };
  });

  return setCached("experiences", built, 5 * 60_000);
}

export function getBhaktiExperienceBySlug(slug: string): BhaktiExperience | null {
  return getBhaktiExperiencesList().find((e) => e.slug === slug) || null;
}

export function getBhaktiOverview() {
  warmBhaktiCatalogIndex();
  const cached = getCached<Record<string, unknown>>("overview");
  if (cached) return cached;

  const totalBhajans = bhaktiIndex.length;
  const verifiedPlayableCount = bhaktiIndex.filter((t) => t.dto.fullPlaybackAvailable).length;
  const categories = getBhaktiCategories();
  const artists = getBhaktiArtistsDirectory(undefined, 32);
  const experiences = getBhaktiExperiencesList();
  const featuredBhajans = queryBhaktiSongs({ playableOnly: true, sort: "popular", page: 1, limit: 16 }).songs;

  const overview = {
    stats: {
      totalBhajans,
      verifiedPlayableCount,
      unavailableCount: totalBhajans - verifiedPlayableCount,
      categoryCount: categories.length,
      artistCount: getBhaktiArtistsDirectory(undefined, 500).length,
      featuredMasterCount: FEATURED_BHAKTI_ARTISTS.length,
    },
    categories,
    featuredArtists: artists.filter((a) => a.isFeaturedMaster),
    experiences: experiences.filter((e) => e.kind === "experience"),
    festivals: experiences.filter((e) => e.kind === "festival"),
    featuredBhajans,
  };

  return setCached("overview", overview, 3 * 60_000);
}

/**
 * Context-aware Devotional Recommendation Engine.
 * Strictly stays within verified devotional music — never mixes Bollywood/Hollywood pop tracks.
 * Scoring:
 * - Deity match: 35%
 * - Singer / Speaker match & spiritual lineage affinity: 25%
 * - Mood / Category / Live Kirtan alignment: 20%
 * - Language & Era alignment: 10%
 * - Recent devotional listening history affinity: 10%
 */
export function getBhaktiRecommendations(params: {
  currentTrack?: Partial<SongDTO>;
  deity?: string;
  singer?: string;
  mood?: string;
  recentlyPlayedIds?: string[];
  excludeIds?: string[];
  limit?: number;
}): {
  tracks: SongDTO[];
  contextSummary: string;
} {
  warmBhaktiCatalogIndex();
  const startedAt = Date.now();
  const limit = Math.min(Math.max(4, Number(params.limit) || 12), 30);
  const excludeSet = new Set(params.excludeIds || []);
  if (params.currentTrack?.id) excludeSet.add(params.currentTrack.id);

  // Infer active seed context from currentTrack or explicit query
  const currentEntry = params.currentTrack?.id ? bhaktiIndex.find((x) => x.dto.id === params.currentTrack!.id) : undefined;
  let targetDeity: DeityId | "" = (params.deity as DeityId) || (currentEntry?.entry.deity || (params.currentTrack?.deity as DeityId) || "");
  let targetSinger = params.singer || currentEntry?.canonicalSinger || params.currentTrack?.singer || params.currentTrack?.artist || "";
  let targetMood = params.mood || currentEntry?.entry.mood || params.currentTrack?.mood || "";
  let targetCategory = currentEntry?.entry.bhaktiCategory || (params.currentTrack?.bhaktiCategory as BhaktiCategorySlug | undefined);
  let targetLang = currentEntry?.entry.language || params.currentTrack?.language || "";

  // Infer deity from title/singer if currentTrack came from generic search
  if (!targetDeity && params.currentTrack?.title) {
    const t = `${params.currentTrack.title} ${targetSinger}`.toLowerCase();
    if (/radha\s*krishna|vrindavan|banke\s*bihari/i.test(t)) targetDeity = "radha-krishna";
    else if (/krishna|govind|gopal|kanha|indresh|jaya\s*kishori/i.test(t)) targetDeity = "krishna";
    else if (/hanuman|chalisa|bajrang/i.test(t)) targetDeity = "hanuman";
    else if (/ram\b|siyaram|prem\s*bhushan/i.test(t)) targetDeity = "ram";
    else if (/shiv|mahadev|bholenath/i.test(t)) targetDeity = "shiv";
    else if (/durga|mata|vaishno|navratri|chanchal|lakha/i.test(t)) targetDeity = "durga";
    else if (/shyam\s*baba|khatu|sanjay\s*mittal/i.test(t)) targetDeity = "shyam-baba";
    else if (/ganesh|ganpati/i.test(t)) targetDeity = "ganesh";
    else if (/vishnu|narayan/i.test(t)) targetDeity = "vishnu";
    else if (/sai/i.test(t)) targetDeity = "sai-baba";
  }

  // Analyze recent devotional history deities
  const historyDeities = new Map<string, number>();
  for (const rid of params.recentlyPlayedIds || []) {
    const hist = bhaktiIndex.find((x) => x.dto.id === rid);
    if (hist) {
      historyDeities.set(hist.entry.deity, (historyDeities.get(hist.entry.deity) || 0) + 1);
    }
  }

  const targetSingerLower = canonicalizeArtistName(targetSinger).toLowerCase();

  // Related deity companions (e.g. Krishna <-> Radha-Krishna)
  const relatedDeity = (d: DeityId): DeityId[] => {
    if (d === "krishna") return ["radha-krishna", "shyam-baba"];
    if (d === "radha-krishna") return ["krishna", "shyam-baba"];
    if (d === "ram") return ["hanuman"];
    if (d === "hanuman") return ["ram"];
    if (d === "vishnu") return ["krishna", "ram"];
    return [];
  };

  const companions = targetDeity ? relatedDeity(targetDeity as DeityId) : [];

  const scored: Array<{ dto: SongDTO; score: number; singer: string; deity: string }> = [];

  for (const item of bhaktiIndex) {
    if (!item.dto.fullPlaybackAvailable) continue;
    if (excludeSet.has(item.dto.id)) continue;

    let score = 0;

    // 1. Deity affinity (0..35)
    if (targetDeity) {
      if (item.entry.deity === targetDeity) score += 35;
      else if (companions.includes(item.entry.deity)) score += 24;
    } else {
      score += 15;
    }

    // 2. Singer / lineage match (0..25)
    const sLower = item.canonicalSinger.toLowerCase();
    if (targetSingerLower && sLower === targetSingerLower) {
      score += 25;
    } else if (
      targetSingerLower &&
      FEATURED_BHAKTI_ARTISTS.some((f) => f.canonicalName.toLowerCase() === sLower)
    ) {
      score += 10;
    }

    // 3. Mood & Category match (0..20)
    if (targetCategory && item.entry.bhaktiCategories.includes(targetCategory)) score += 12;
    if (targetMood && item.entry.mood === targetMood) score += 8;

    // 4. Language & synced lyrics bonus (0..10)
    if (targetLang && item.entry.language.toLowerCase() === targetLang.toLowerCase()) score += 6;
    if (item.entry.syncedLyrics) score += 4;

    // 5. Recent history deity match (0..10)
    const histHits = historyDeities.get(item.entry.deity) || 0;
    if (histHits > 0) score += Math.min(10, histHits * 4);

    if (score > 0) {
      scored.push({ dto: item.dto, score, singer: item.canonicalSinger, deity: item.entry.deity });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Enforce gentle singer variety (max 3 consecutive tracks by identical singer unless sparse)
  const picked: SongDTO[] = [];
  const singerCounts = new Map<string, number>();

  for (const cand of scored) {
    if (picked.length >= limit) break;
    const cnt = singerCounts.get(cand.singer) || 0;
    if (cnt >= 3) continue;
    singerCounts.set(cand.singer, cnt + 1);
    picked.push({
      ...cand.dto,
      reason:
        targetDeity && cand.deity === targetDeity
          ? `Recommended for ${targetDeity.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())} bhakti${
              cand.singer.toLowerCase() === targetSingerLower ? ` · ${cand.singer}` : ""
            }`
          : `Devotional recommendation · ${cand.singer}`,
    });
  }

  // Top-up if strict cap left slots open
  if (picked.length < limit) {
    const usedIds = new Set(picked.map((p) => p.id));
    for (const cand of scored) {
      if (picked.length >= limit) break;
      if (!usedIds.has(cand.dto.id)) {
        usedIds.add(cand.dto.id);
        picked.push(cand.dto);
      }
    }
  }

  const labelDeity = targetDeity
    ? targetDeity.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase())
    : "Devotional";
  return {
    tracks: picked,
    contextSummary: `${labelDeity} Bhakti Recommendations${
      targetSinger ? ` inspired by ${canonicalizeArtistName(targetSinger)}` : ""
    } (${Date.now() - startedAt}ms)`,
  };
}

export function getBhaktiAlbums(q?: string, limit = 40): AlbumDTO[] {
  warmBhaktiCatalogIndex();
  const needle = (q || "").trim().toLowerCase();
  const map = new Map<string, AlbumDTO>();
  for (const t of bhaktiIndex) {
    const title = t.dto.album || "OVARA Bhakti Collection";
    if (needle && !title.toLowerCase().includes(needle) && !t.canonicalSinger.toLowerCase().includes(needle)) {
      continue;
    }
    const key = title.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.trackCount += 1;
    } else {
      map.set(key, {
        id: `bhakti-album:${slugify(title)}`,
        title,
        artist: t.canonicalSinger,
        coverUrl: t.dto.coverUrl,
        genre: "Devotional",
        releaseYear: t.dto.releaseYear,
        trackCount: 1,
        provider: t.dto.provider || "youtube",
        externalUrl: t.dto.externalUrl,
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.trackCount - a.trackCount)
    .slice(0, limit);
}
