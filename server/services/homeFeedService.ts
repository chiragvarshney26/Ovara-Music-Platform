import type { AlbumDTO, ArtistCropPosition, ArtistImageVerificationStatus, SongDTO } from "../providers/types.ts";
import { getVerifiedArtistPortrait, isNonArtistCreditName, slugifyArtistName } from "./artistPortraitService.ts";
import { getAllBhaktiSongsSnapshot, getBhaktiArtistsDirectory, getBhaktiRecommendations } from "./bhaktiService.ts";
import { getAllCatalogSongsSnapshot, getCatalogAlbums, getCatalogArtists, getCatalogArtistTracks } from "./catalogImporter.ts";
import { getNewReleasesFeed } from "./newReleaseEngine.ts";
import {
  getMostListenedSoundtracksHome,
  type MostListenedPlaylistsHomeBlock,
} from "./movieSoundtrackService.ts";
import { inferProfile, normalizeArtistName, shareSimilarityCluster } from "./recommendationEngine.ts";
import { getTrendingSections } from "./trendingService.ts";
import { classifyTrackMood, enrichSongWithMoodMetadata, songMatchesMood, type MoodId } from "./moodClassifier.ts";

export interface UserHistorySignalSong {
  id?: string;
  title?: string;
  artist?: string;
  genre?: string;
  language?: string;
  coverUrl?: string;
  releaseYear?: string;
}

export interface UserHistoryCountEntry {
  song?: UserHistorySignalSong;
  playCount?: number;
  playedAt?: string;
}

export interface HomeFeedInput {
  recentlyPlayed?: UserHistorySignalSong[];
  listeningHistory?: UserHistoryCountEntry[];
  likedSongs?: UserHistorySignalSong[];
  followedArtists?: string[];
  focusArtist?: string;
  limitPerSection?: number;
}

export interface HomeArtistItem {
  id: string;
  name: string;
  genre: string;
  profileImage?: string;
  coverUrl: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
  trackCount: number;
  playCount: number;
  fromUserHistory: boolean;
  reason: string;
  isBhakti?: boolean;
}

export interface HomeCollectionItem {
  slug: string;
  title: string;
  subtitle: string;
  categoryTag: string;
  coverUrl: string;
  secondaryCovers: string[];
  trackCount: number;
  accentStyle: "image" | "punjabi" | "hollywood" | "party" | "default";
}

export interface HomeMoodGenreItem {
  id: string;
  label: string;
  subtitle: string;
  theme: "black" | "white" | "crimson";
  size: "wide" | "narrow" | "tall";
  trackCount: number;
  coverUrl: string;
  targetUrl: string;
}

export interface HomeCollectionDef {
  slug: string;
  title: string;
  subtitle: string;
  categoryTag: string;
  preferredCover?: string;
  accentStyle?: "image" | "punjabi" | "hollywood" | "party" | "default";
  matcher: (song: SongDTO) => boolean;
}

export interface HomeMoodDef {
  id: string;
  label: string;
  subtitle: string;
  theme: "black" | "white" | "crimson";
  size: "wide" | "narrow" | "tall";
  targetType: "category" | "playlist";
  targetSlug: string;
  matcher: (song: SongDTO) => boolean;
}

function haystack(song: SongDTO): string {
  return [
    song.title,
    song.artist,
    song.album,
    song.genre,
    song.language,
    song.mood,
    song.bhaktiCategory,
    ...(song.bhaktiCategories || []),
    song.deity,
    ...(song.singers || []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function parseYear(song: SongDTO): number {
  const y = Number(String(song.releaseYear || song.releaseDate || "").slice(0, 4));
  return Number.isFinite(y) && y > 1940 ? y : 0;
}

function isPlayableSong(song: SongDTO): boolean {
  return Boolean(
    song.id &&
      song.title &&
      song.artist &&
      (song.youtubeVideoId || song.audioUrl)
  );
}

function playbackPriorityRank(song: SongDTO): number {
  if (song.fullPlaybackAvailable && song.playbackSource === "youtube_iframe") return 4;
  if (song.fullPlaybackAvailable && song.playbackSource === "jamendo_stream") return 3;
  if (song.fullPlaybackAvailable) return 3;
  if (song.playbackType === "preview" || song.playbackSource === "itunes_preview" || song.isPreviewOnly) return 2;
  return 1;
}

function dedupeSongs(songs: SongDTO[]): SongDTO[] {
  const bestByKey = new Map<string, SongDTO>();
  const keyById = new Map<string, string>();
  const keyByYt = new Map<string, string>();
  const keyByIsrc = new Map<string, string>();

  const buildNormKey = (s: SongDTO): string => {
    const cleanTitle = s.title
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/[^a-z0-9]+/g, "")
      .trim();
    const firstArtist = (s.artist.split(/[,&]|\bfeat\.?\b|\bft\.?\b/i)[0] || s.artist)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .trim();
    return `${cleanTitle}::${firstArtist}`;
  };

  for (const s of songs) {
    if (!s?.id || !s.title || !s.artist) continue;
    const normKey = buildNormKey(s);
    const existingKey =
      keyById.get(s.id) ||
      (s.youtubeVideoId ? keyByYt.get(s.youtubeVideoId) : undefined) ||
      (s.isrc ? keyByIsrc.get(s.isrc.toUpperCase()) : undefined) ||
      (bestByKey.has(normKey) ? normKey : undefined);

    if (existingKey) {
      const existing = bestByKey.get(existingKey)!;
      if (playbackPriorityRank(s) > playbackPriorityRank(existing)) {
        // Keep winner's playback while preserving any richer existing artwork/metadata
        const merged: SongDTO = {
          ...s,
          coverUrl: hasValidCover(s) ? s.coverUrl : existing.coverUrl,
          album: s.album && s.album !== "Single" ? s.album : existing.album,
          releaseDate: s.releaseDate || existing.releaseDate,
          releaseYear: s.releaseYear || existing.releaseYear,
          isrc: s.isrc || existing.isrc,
        };
        bestByKey.set(existingKey, merged);
      }
      keyById.set(s.id, existingKey);
      if (s.youtubeVideoId) keyByYt.set(s.youtubeVideoId, existingKey);
      if (s.isrc) keyByIsrc.set(s.isrc.toUpperCase(), existingKey);
    } else {
      bestByKey.set(normKey, s);
      keyById.set(s.id, normKey);
      if (s.youtubeVideoId) keyByYt.set(s.youtubeVideoId, normKey);
      if (s.isrc) keyByIsrc.set(s.isrc.toUpperCase(), normKey);
    }
  }
  return Array.from(bestByKey.values());
}

function hasValidCover(song?: SongDTO): boolean {
  return Boolean(song?.coverUrl && !/no-image|placeholder|undefined|null/i.test(song.coverUrl));
}

function pickUniqueCovers(songs: SongDTO[], max = 3): string[] {
  const covers: string[] = [];
  const seen = new Set<string>();
  for (const s of songs) {
    if (!hasValidCover(s)) continue;
    if (!seen.has(s.coverUrl)) {
      seen.add(s.coverUrl);
      covers.push(s.coverUrl);
      if (covers.length >= max) break;
    }
  }
  return covers;
}

const BHOJPURI_REGEX = /\b(bhojpuri|pawan singh|khesari lal|nirahua|manoj tiwari|shilpi raj|akanksha dubey|neelkamal singh|pramod premi|arvind akela|kalpana patowary|ritesh pandey|gunjan singh|ankush raja|samar singh|antrasingh priyanka|gori tori|lolipop|lollipop lagelu)\b/i;
const HARYANVI_REGEX = /\b(haryanvi|sapna choudhary|masoom sharma|renuka panwar|khasa aala chahar|gulzaar chhaniwala|pranjal dahiya|diler kharkiya|kp kundu|ndee kundu|raju punjabi|sumit goswami|kd desi rock|ajay hooda|amit saini rohtakiya|mohit sharma|bintu pabra|rammehar mehla|manisha sharma|vicky kajla|bamanwas|52 gaj)\b/i;
const PUNJABI_REGEX = /\b(punjabi|diljit dosanjh|ap dhillon|karan aujla|sidhu moose|shubh|gurdas maan|ammy virk|satinder sartaaj|guru randhawa|hardy sandhu|harrdy sandhu|jass manak|bohemia|gippy grewal|parmish verma|nimrat khaira|sunanda sharma|babbu maan|garry sandhu|talwiinder|harnoor|prem dhillon)\b/i;
const DEVOTIONAL_REGEX = /\b(bhajan|bhakti|aarti|arti|chalisa|mantra|stotra|kirtan|devotional|krishna|radha|shiva|mahadev|hanuman|ram|durga|mata|ganesh|vishnu|sai baba|khatu shyam|indresh upadhyay|jaya kishori|anup jalota|hansraj raghuwanshi|kanhaiya mittal|aniruddhacharya|premanand|chitra vichitra|hariharan|pujya rajan|devkinandan thakur|hari om sharan|anuradha paudwal|lakhbir singh|narendra chanchal|sanjay mittal|devi chitralekha|prem bhushan|vinod agarwal|kumar vishu)\b/i;
const SUFI_REGEX = /\b(sufi|qawwali|nusrat fateh|rahat fateh|kailash kher|maula|kun faya|khwaja|bulleh shah|teri deewani|allah ke bande|saiyyan)\b/i;
const INDIE_REGEX = /\b(indie|prateek kuhad|anuv jain|when chai met toast|local train|ritviz|oaaff|kashish|darshan raval|zaeden|lucky ali|mitraz|aditya rikhari|bayaan|dikshant|telenor|indian independent)\b/i;
const ENGLISH_ARTIST_REGEX = /\b(the weeknd|dua lipa|taylor swift|billie eilish|ed sheeran|bruno mars|coldplay|imagine dragons|justin bieber|ariana grande|drake|kendrick lamar|post malone|charlie puth|lana del rey|maroon 5|shawn mendes|linkin park|chainsmokers|alan walker|martin garrix|calvin harris|selena gomez|olivia rodrigo|harry styles|sabrina carpenter|adele|eminem|rihanna|beyonce|katy perry|lady gaga|sia|avicii|marshmello|david guetta|john legend|sam smith|doja cat|sza|travis scott|kanye west|onerepublic)\b/i;
const PARTY_REGEX = /\b(party|club|disco|dj|badshah|honey singh|yo yo|neha kakkar|mika singh|sukhwinder|raftaar|guru randhawa|nucleya|bhangra|item|nachde|kar gayi chull|london thumakda|kala chashma|jugnu|party all night|bom diggy|dilliwaali|badtameez|nashe si|gallan goodiyaan|aankh marey|ghungroo|saturday saturday|abhi toh party)\b/i;
const DANCE_REGEX = /\b(dance|club|disco|dj|remix|bhangra|nach|naach|thumka|hook step|floor|groove|party|badshah|yo yo honey singh|neha kakkar|mika singh|guru randhawa|sunidhi chauhan|shalmali|benny dayal|vishal dadlani|nucleya)\b/i;
const SAD_REGEX = /\b(sad|heartbreak|dard|judai|broken|tanhai|bewafa|rona|ashq|channa mereya|agar tum saath|kabira|hamari adhuri|tujhe bhula|khairiyat|humdard|bhula dena|phir bhi tumko|main dhoondne|b praak|jaani|pachtaoge|thukra ke|bekhayali|kalank|tera yaar hoon|tadap|dil de diya|judaa|gham|tanha)\b/i;
const ROMANTIC_REGEX = /\b(romantic|love|ishq|pyar|pyaar|mohabbat|dil|tum hi ho|kesariya|raataan lambiyan|apna bana le|shayad|zaalima|tere sang|tera ban jaunga|pehle bhi main|tera fitoor|pehli nazar|mere bina|janam|ve maahi|sanam re|jeena jeena|hawayein|gerua|tum se hi)\b/i;
const WORKOUT_REGEX = /\b(workout|gym|fitness|motivation|energy|energetic|beast|run|training|cardio|pump|beast mode|chak de|zinda|bhaag milkha|kar har maidaan|sultan|dangal|brothers anthem|get ready to fight|apna time|sher aaya|malhari|khalibali|subha hone na de|divine|kr\$na|raftaar|sidhu moose|karan aujla|shubh|edm|hip-hop|hip hop|rap|electro)\b/i;
const CHILL_LOFI_REGEX = /\b(lofi|lo-fi|chill|chillout|downtempo|acoustic|unplugged|calm|peaceful|relax|sleep|midnight|rain|ambient|focus|study|meditation|instrumental|flute|sitar|piano|soft|soothing|sukoon|late night)\b/i;

function isNotDevotional(song: SongDTO): boolean {
  return !classifyTrackMood(song).isDevotional;
}

export const HOME_COLLECTIONS: HomeCollectionDef[] = [
  {
    slug: "bollywood-hits",
    title: "Bollywood Hits",
    subtitle: "Cinema anthems, timeless vocals, and chart-topping Hindi melodies.",
    categoryTag: "Bollywood",
    preferredCover: "/src/assets/images/playlist_bollywood_1797613401643.webp",
    accentStyle: "image",
    matcher: (s) => (/bollywood/i.test(s.genre || "") || (s.language === "Hindi" && parseYear(s) >= 2005)) && isNotDevotional(s),
  },
  {
    slug: "hindi-classics",
    title: "Hindi Classics",
    subtitle: "Evergreen golden-era vocals by Kishore Kumar, Lata Mangeshkar, and Rafi.",
    categoryTag: "Classics",
    matcher: (s) => {
      const y = parseYear(s);
      const h = haystack(s);
      return isNotDevotional(s) && (/retro|classic/i.test(s.genre || "") || /\b(kishore kumar|lata mangeshkar|mohammed rafi|asha bhosle|mukesh|rd burman|sd burman|jagjit singh)\b/i.test(h) || (y > 0 && y < 1990 && s.language === "Hindi"));
    },
  },
  {
    slug: "90s-bollywood",
    title: "90s Bollywood",
    subtitle: "Nostalgic 1990s duets from Kumar Sanu, Udit Narayan, and Alka Yagnik.",
    categoryTag: "90s Era",
    matcher: (s) => {
      const y = parseYear(s);
      const h = haystack(s);
      return isNotDevotional(s) && (/90s/i.test(s.genre || "") || /\b(kumar sanu|udit narayan|alka yagnik|abhijeet|kavita krishnamurthy|nadeem shravan|jatin lalit|anu malik)\b/i.test(h) || (y >= 1990 && y <= 1999 && s.language === "Hindi"));
    },
  },
  {
    slug: "2000s-bollywood",
    title: "2000s Bollywood",
    subtitle: "Iconic 2000–2009 soundtracks from KK, Shaan, Pritam, Sonu Nigam, and Atif Aslam.",
    categoryTag: "2000s Era",
    matcher: (s) => {
      const y = parseYear(s);
      const h = haystack(s);
      return (
        isNotDevotional(s) &&
        (/2000s/i.test(s.genre || "") ||
          ((y >= 2000 && y <= 2009) && (/hindi|bollywood/i.test(s.language || "") || /bollywood|romantic|hindi|sad|party|dance/i.test(s.genre || ""))) ||
          /\b(2000s bollywood|kal ho naa ho|veer zaara|jab we met|om shanti om|fanaa|kabhi khushi|rang de basanti|rock on|ghajini|3 idiots|love aaj kal|emraan hashmi|himesh reshammiya)\b/i.test(h))
      );
    },
  },
  {
    slug: "romantic-hits",
    title: "Romantic Hits",
    subtitle: "Velvet love ballads and soulful Bollywood duets.",
    categoryTag: "Romantic",
    matcher: (s) => songMatchesMood(s, "romantic"),
  },
  {
    slug: "sad-songs",
    title: "Sad Songs",
    subtitle: "Heartfelt melodies for quiet late-night reflection.",
    categoryTag: "Heartbreak",
    matcher: (s) => songMatchesMood(s, "sad"),
  },
  {
    slug: "punjabi-hits",
    title: "Punjabi Hits",
    subtitle: "Modern Punjabi hooks, bhangra grooves, and chart leaders.",
    categoryTag: "Punjabi",
    accentStyle: "punjabi",
    matcher: (s) => songMatchesMood(s, "punjabi"),
  },
  {
    slug: "haryanvi-hits",
    title: "Haryanvi Hits",
    subtitle: "High-energy Haryanvi folk-pop and regional favourites.",
    categoryTag: "Haryanvi",
    matcher: (s) => songMatchesMood(s, "haryanvi"),
  },
  {
    slug: "haryanvi-trending",
    title: "Haryanvi Trending",
    subtitle: "Most played Haryanvi charts heating up across North India.",
    categoryTag: "Haryanvi Charts",
    matcher: (s) => songMatchesMood(s, "haryanvi"),
  },
  {
    slug: "bhojpuri-hits",
    title: "Bhojpuri Hits",
    subtitle: "Energetic Bhojpuri rhythms and festival favourites.",
    categoryTag: "Bhojpuri",
    matcher: (s) => songMatchesMood(s, "bhojpuri"),
  },
  {
    slug: "english-hits",
    title: "English Hits",
    subtitle: "Global pop icons, alt anthems, and international studio hits.",
    categoryTag: "English",
    accentStyle: "hollywood",
    matcher: (s) => songMatchesMood(s, "english"),
  },
  {
    slug: "indie-india",
    title: "Indie India",
    subtitle: "Acoustic storytellers and independent Indian singer-songwriters.",
    categoryTag: "Indie",
    matcher: (s) => songMatchesMood(s, "indie"),
  },
  {
    slug: "party-anthems",
    title: "Party Anthems",
    subtitle: "Dancefloor starters spanning Bollywood, Punjabi, and EDM.",
    categoryTag: "Party",
    accentStyle: "party",
    matcher: (s) => songMatchesMood(s, "party"),
  },
  {
    slug: "dance-hits",
    title: "Dance Hits",
    subtitle: "Upbeat Bollywood chartbusters, bhangra beats, and club-ready grooves.",
    categoryTag: "Dance",
    accentStyle: "party",
    matcher: (s) => songMatchesMood(s, "dance"),
  },
  {
    slug: "workout-music",
    title: "Workout Music",
    subtitle: "Driving basslines and high-BPM adrenaline for training.",
    categoryTag: "Workout",
    preferredCover: "/src/assets/images/playlist_workout_1797613401624.webp",
    accentStyle: "image",
    matcher: (s) => songMatchesMood(s, "workout"),
  },
  {
    slug: "chill-music",
    title: "Chill Music",
    subtitle: "Warm unplugged vocals, lo-fi grooves, and late-night calm.",
    categoryTag: "Chill & LoFi",
    preferredCover: "/src/assets/images/playlist_lofi_1797613401724.webp",
    accentStyle: "image",
    matcher: (s) => songMatchesMood(s, "chill"),
  },
  {
    slug: "retro-classics",
    title: "Retro Classics",
    subtitle: "Timeless melodies from the 70s, 80s, and early 90s.",
    categoryTag: "Retro",
    matcher: (s) => songMatchesMood(s, "retro"),
  },
  {
    slug: "devotional",
    title: "Devotional",
    subtitle: "Sacred chants, temple aartis, and peaceful spiritual vocals.",
    categoryTag: "Devotional",
    preferredCover: "/src/assets/images/bhakti_krishna_flute_1797876281904.webp",
    accentStyle: "image",
    matcher: (s) => songMatchesMood(s, "devotional"),
  },
  {
    slug: "bhajan-collection",
    title: "Bhajan Collection",
    subtitle: "Peaceful sacred chants, morning aartis, and temple acoustics.",
    categoryTag: "Bhajans",
    preferredCover: "/src/assets/images/playlist_bhajan_1797613402542.webp",
    accentStyle: "image",
    matcher: (s) => songMatchesMood(s, "bhajan"),
  },
];

export const HOME_MOODS_AND_GENRES: HomeMoodDef[] = [
  {
    id: "party",
    label: "PARTY",
    subtitle: "High-energy dancefloor anthems",
    theme: "crimson",
    size: "wide",
    targetType: "category",
    targetSlug: "party",
    matcher: (s) => songMatchesMood(s, "party"),
  },
  {
    id: "chill",
    label: "CHILL",
    subtitle: "Laid-back midnight grooves",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "chill",
    matcher: (s) => songMatchesMood(s, "chill"),
  },
  {
    id: "romantic",
    label: "ROMANTIC",
    subtitle: "Velvet Hindi love ballads",
    theme: "white",
    size: "tall",
    targetType: "category",
    targetSlug: "romantic",
    matcher: (s) => songMatchesMood(s, "romantic"),
  },
  {
    id: "sad",
    label: "SAD",
    subtitle: "Raw heartbreak & quiet rain",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "sad",
    matcher: (s) => songMatchesMood(s, "sad"),
  },
  {
    id: "devotional",
    label: "DEVOTIONAL",
    subtitle: "Sacred chants & aartis",
    theme: "crimson",
    size: "wide",
    targetType: "category",
    targetSlug: "devotional",
    matcher: (s) => songMatchesMood(s, "devotional"),
  },
  {
    id: "workout",
    label: "WORKOUT",
    subtitle: "Peak BPM motivation",
    theme: "white",
    size: "narrow",
    targetType: "category",
    targetSlug: "workout",
    matcher: (s) => songMatchesMood(s, "workout"),
  },
  {
    id: "happy",
    label: "HAPPY",
    subtitle: "Feel-good sunny melodies",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "happy",
    matcher: (s) => songMatchesMood(s, "happy"),
  },
  {
    id: "travel",
    label: "TRAVEL",
    subtitle: "Open-road journeys & highway vibes",
    theme: "crimson",
    size: "wide",
    targetType: "category",
    targetSlug: "travel",
    matcher: (s) => songMatchesMood(s, "travel"),
  },
  {
    id: "heartbreak",
    label: "HEARTBREAK",
    subtitle: "Soulful echoes of longing",
    theme: "crimson",
    size: "tall",
    targetType: "category",
    targetSlug: "heartbreak",
    matcher: (s) => songMatchesMood(s, "heartbreak"),
  },
  {
    id: "motivation",
    label: "MOTIVATION",
    subtitle: "Unstoppable drive & grit",
    theme: "white",
    size: "wide",
    targetType: "category",
    targetSlug: "motivation",
    matcher: (s) => songMatchesMood(s, "motivation"),
  },
  {
    id: "relax",
    label: "RELAX",
    subtitle: "Calm soothing melodies to unwind",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "relax",
    matcher: (s) => songMatchesMood(s, "relax"),
  },
  {
    id: "focus",
    label: "FOCUS",
    subtitle: "Wordless keys & study calm",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "focus",
    matcher: (s) => songMatchesMood(s, "focus"),
  },
  {
    id: "dance",
    label: "DANCE",
    subtitle: "Floor-filling Bollywood & Punjabi",
    theme: "crimson",
    size: "narrow",
    targetType: "category",
    targetSlug: "dance",
    matcher: (s) => songMatchesMood(s, "dance"),
  },
  {
    id: "english",
    label: "ENGLISH",
    subtitle: "Global pop & international hits",
    theme: "white",
    size: "narrow",
    targetType: "playlist",
    targetSlug: "english-hits",
    matcher: (s) => songMatchesMood(s, "english"),
  },
  {
    id: "retro",
    label: "RETRO",
    subtitle: "70s, 80s & 90s golden gems",
    theme: "white",
    size: "narrow",
    targetType: "category",
    targetSlug: "retro",
    matcher: (s) => songMatchesMood(s, "retro"),
  },
  {
    id: "trending",
    label: "TRENDING",
    subtitle: "Fresh verified releases rising now",
    theme: "crimson",
    size: "wide",
    targetType: "category",
    targetSlug: "trending",
    matcher: (s) => songMatchesMood(s, "trending"),
  },
  {
    id: "classical",
    label: "CLASSICAL",
    subtitle: "Ragas, sitar, flute & heritage",
    theme: "black",
    size: "wide",
    targetType: "category",
    targetSlug: "classical",
    matcher: (s) => songMatchesMood(s, "classical"),
  },
  {
    id: "indie",
    label: "INDIE",
    subtitle: "Original Indian singer-songwriters",
    theme: "crimson",
    size: "narrow",
    targetType: "category",
    targetSlug: "indie",
    matcher: (s) => songMatchesMood(s, "indie"),
  },
  {
    id: "bollywood",
    label: "BOLLYWOOD",
    subtitle: "Iconic cinema soundtracks",
    theme: "white",
    size: "tall",
    targetType: "category",
    targetSlug: "bollywood",
    matcher: (s) => songMatchesMood(s, "bollywood"),
  },
  {
    id: "punjabi",
    label: "PUNJABI",
    subtitle: "Bhangra & urban Punjab",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "punjabi",
    matcher: (s) => songMatchesMood(s, "punjabi"),
  },
  {
    id: "haryanvi",
    label: "HARYANVI",
    subtitle: "Regional folk & modern hits",
    theme: "crimson",
    size: "narrow",
    targetType: "category",
    targetSlug: "haryanvi",
    matcher: (s) => songMatchesMood(s, "haryanvi"),
  },
  {
    id: "bhajan",
    label: "BHAJAN",
    subtitle: "Morning peace & temple bhakti",
    theme: "white",
    size: "wide",
    targetType: "playlist",
    targetSlug: "bhajan-collection",
    matcher: (s) => songMatchesMood(s, "bhajan"),
  },
  {
    id: "sufi",
    label: "SUFI",
    subtitle: "Mystic qawwalis & deep soul",
    theme: "black",
    size: "narrow",
    targetType: "category",
    targetSlug: "sufi",
    matcher: (s) => songMatchesMood(s, "sufi"),
  },
  {
    id: "lofi",
    label: "LOFI",
    subtitle: "Warm dusty late-night beats",
    theme: "crimson",
    size: "narrow",
    targetType: "category",
    targetSlug: "lofi",
    matcher: (s) => songMatchesMood(s, "lofi"),
  },
  {
    id: "energetic",
    label: "ENERGETIC",
    subtitle: "Adrenaline & upbeat hooks",
    theme: "white",
    size: "narrow",
    targetType: "category",
    targetSlug: "energetic",
    matcher: (s) => songMatchesMood(s, "energetic"),
  },
  {
    id: "peaceful",
    label: "PEACEFUL",
    subtitle: "Serene acoustics & calm chants",
    theme: "black",
    size: "wide",
    targetType: "category",
    targetSlug: "peaceful",
    matcher: (s) => songMatchesMood(s, "peaceful"),
  },
];

let cachedPlayablePool: { key: string; expiresAt: number; songs: SongDTO[] } | null = null;
let cachedAllPool: { key: string; expiresAt: number; songs: SongDTO[] } | null = null;

function getCombinedCatalogPool(): SongDTO[] {
  const main = getAllCatalogSongsSnapshot();
  const bhakti = getAllBhaktiSongsSnapshot();
  const key = `${main.length}:${bhakti.length}`;
  const now = Date.now();
  if (cachedPlayablePool && cachedPlayablePool.key === key && cachedPlayablePool.expiresAt > now) {
    return cachedPlayablePool.songs;
  }
  const songs = dedupeSongs([...main, ...bhakti]).filter(isPlayableSong);
  cachedPlayablePool = { key, expiresAt: now + 60_000, songs };
  return songs;
}

function getAllCombinedSongsIncludingMetadata(): SongDTO[] {
  const main = getAllCatalogSongsSnapshot();
  const bhakti = getAllBhaktiSongsSnapshot();
  const key = `${main.length}:${bhakti.length}`;
  const now = Date.now();
  if (cachedAllPool && cachedAllPool.key === key && cachedAllPool.expiresAt > now) {
    return cachedAllPool.songs;
  }
  const songs = dedupeSongs([...main, ...bhakti]);
  cachedAllPool = { key, expiresAt: now + 60_000, songs };
  return songs;
}

const COLLECTION_SLUG_ALIASES: Record<string, string> = {
  "punjabi-beats": "punjabi-hits",
  "workout-mix": "workout-music",
  "party-mix": "party-anthems",
  "hollywood-hits": "english-hits",
  "lofi-chill": "chill-music",
};

export function queryHomePlaylistBySlug(
  slug: string,
  options?: { page?: number; limit?: number }
): {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  categoryTag: string;
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  songs: SongDTO[];
} | null {
  const normalized = slug.trim().toLowerCase();
  const page = Math.max(1, Math.floor(Number(options?.page) || 1));
  const rawLimit = options?.limit;
  const limit = rawLimit === 0 ? 0 : Math.min(Math.max(1, Math.floor(Number(rawLimit) || 50)), 250);

  if (normalized.startsWith("mood-")) {
    const moodId = normalized.slice(5);
    const moodDef = HOME_MOODS_AND_GENRES.find((m) => m.id === moodId);
    const moodHit = queryHomeMoodCategory(moodId, page, limit === 0 ? 250 : limit);
    if (moodDef && moodHit && moodHit.songs.length > 0) {
      return {
        id: normalized,
        slug: normalized,
        title: `${moodHit.label} Mix`,
        subtitle: moodDef.subtitle,
        categoryTag: moodHit.label,
        total: moodHit.total,
        page,
        limit: limit === 0 ? moodHit.total : limit,
        hasMore: moodHit.hasMore,
        songs: moodHit.songs,
      };
    }
  }

  const alias = COLLECTION_SLUG_ALIASES[normalized] || normalized;
  const def = HOME_COLLECTIONS.find((c) => c.slug === normalized) || HOME_COLLECTIONS.find((c) => c.slug === alias);
  if (!def) return null;

  const pool = getCombinedCatalogPool();
  let matched = pool.filter(def.matcher);

  // Rank verified full-length playback FIRST, then mood relevance score, then release recency
  matched = [...matched].sort((a, b) => {
    const playDiff = Number(Boolean(b.fullPlaybackAvailable)) - Number(Boolean(a.fullPlaybackAvailable));
    if (playDiff !== 0) return playDiff;
    const moodKey = (def.categoryTag.toLowerCase().split(/\s+/)[0] || "") as MoodId;
    const scoreA = classifyTrackMood(a).moodScores[moodKey] || 0;
    const scoreB = classifyTrackMood(b).moodScores[moodKey] || 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (normalized === "haryanvi-trending" || normalized === "dance-hits" || normalized === "party-anthems") {
      return (b.releaseDate || "").localeCompare(a.releaseDate || "");
    }
    return 0;
  });

  if (matched.length === 0) return null;

  const total = matched.length;
  if (limit === 0) {
    return {
      id: normalized,
      slug: normalized,
      title: normalized === "lofi-chill" ? "LoFi Chill" : normalized === "hollywood-hits" ? "Hollywood Hits" : normalized === "punjabi-beats" ? "Punjabi Beats" : normalized === "workout-mix" ? "Workout Mix" : normalized === "party-mix" ? "Party Mix" : def.title,
      subtitle: def.subtitle,
      categoryTag: def.categoryTag,
      total,
      page: 1,
      limit: total,
      hasMore: false,
      songs: matched.map(enrichSongWithMoodMetadata),
    };
  }

  const offset = (page - 1) * limit;
  const paged = matched.slice(offset, offset + limit).map(enrichSongWithMoodMetadata);

  return {
    id: normalized,
    slug: normalized,
    title: normalized === "lofi-chill" ? "LoFi Chill" : normalized === "hollywood-hits" ? "Hollywood Hits" : normalized === "punjabi-beats" ? "Punjabi Beats" : normalized === "workout-mix" ? "Workout Mix" : normalized === "party-mix" ? "Party Mix" : def.title,
    subtitle: def.subtitle,
    categoryTag: def.categoryTag,
    total,
    page,
    limit,
    hasMore: offset + paged.length < total,
    songs: paged,
  };
}

export function auditAllHomeCollections(): Array<{
  slug: string;
  title: string;
  totalUnique: number;
  verifiedPlayable: number;
  previewOnly: number;
  metadataOrUnavailable: number;
  sampleArtists: string[];
}> {
  const pool = getAllCombinedSongsIncludingMetadata();
  return HOME_COLLECTIONS.map((def) => {
    const matched = pool.filter(def.matcher);
    const verifiedPlayable = matched.filter((s) => s.fullPlaybackAvailable).length;
    const previewOnly = matched.filter((s) => !s.fullPlaybackAvailable && (s.playbackType === "preview" || s.isPreviewOnly)).length;
    const metadataOrUnavailable = matched.length - verifiedPlayable - previewOnly;
    const artistSet = new Set<string>();
    for (const s of matched) {
      const a = (s.singer || s.artist || "").split(/[,&]/)[0]?.trim();
      if (a) artistSet.add(a);
      if (artistSet.size >= 6) break;
    }
    return {
      slug: def.slug,
      title: def.title,
      totalUnique: matched.length,
      verifiedPlayable,
      previewOnly,
      metadataOrUnavailable,
      sampleArtists: Array.from(artistSet),
    };
  });
}

export function queryHomeMoodCategory(
  category: string,
  page = 1,
  limit = 24,
  sort: "popular" | "newest" | "oldest" | "title" | "duration" = "popular",
  options?: { fullOnly?: boolean }
): { label: string; songs: SongDTO[]; total: number; hasMore: boolean } | null {
  const normalized = category.trim().toLowerCase();
  const def =
    HOME_MOODS_AND_GENRES.find((m) => m.id === normalized) ||
    HOME_MOODS_AND_GENRES.find((m) => m.id === normalized.replace(/s$/, ""));
  if (!def) return null;

  const pool = getCombinedCatalogPool();
  let matched = pool.filter(def.matcher);
  if (options?.fullOnly) {
    matched = matched.filter((s) => Boolean(s.fullPlaybackAvailable && s.playbackType === "full"));
  }

  const moodId = def.id as MoodId;
  if (sort === "newest") {
    matched = [...matched].sort((a, b) => {
      const playDiff = Number(Boolean(b.fullPlaybackAvailable)) - Number(Boolean(a.fullPlaybackAvailable));
      return playDiff !== 0 ? playDiff : parseYear(b) - parseYear(a);
    });
  } else if (sort === "oldest") {
    matched = [...matched].sort((a, b) => {
      const playDiff = Number(Boolean(b.fullPlaybackAvailable)) - Number(Boolean(a.fullPlaybackAvailable));
      return playDiff !== 0 ? playDiff : (parseYear(a) || 9999) - (parseYear(b) || 9999);
    });
  } else if (sort === "title") {
    matched = [...matched].sort((a, b) => a.title.localeCompare(b.title));
  } else if (sort === "duration") {
    matched = [...matched].sort((a, b) => (b.duration || 0) - (a.duration || 0));
  } else {
    // Default "popular": prioritize verified full-length playback, then mood confidence score
    matched = [...matched].sort((a, b) => {
      const playDiff = Number(Boolean(b.fullPlaybackAvailable)) - Number(Boolean(a.fullPlaybackAvailable));
      if (playDiff !== 0) return playDiff;
      const ca = classifyTrackMood(a);
      const cb = classifyTrackMood(b);
      const scoreDiff = (cb.moodScores[moodId] || 0) - (ca.moodScores[moodId] || 0);
      if (scoreDiff !== 0) return scoreDiff;
      return cb.moodConfidence - ca.moodConfidence;
    });
  }

  if (matched.length === 0) return null;

  const start = (Math.max(1, page) - 1) * limit;
  const paged = matched.slice(start, start + limit).map(enrichSongWithMoodMetadata);
  return {
    label: def.label.charAt(0) + def.label.slice(1).toLowerCase(),
    songs: paged,
    total: matched.length,
    hasMore: start + paged.length < matched.length,
  };
}

function splitArtistNames(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,&]|\bfeat\.?\b|\bft\.?\b|×/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !isNonArtistCreditName(s));
}

function buildUserArtistAffinities(input: HomeFeedInput) {
  const scoreMap = new Map<
    string,
    {
      displayName: string;
      playCount: number;
      likedCount: number;
      score: number;
      isFollowed: boolean;
      genres: Map<string, number>;
    }
  >();

  const touch = (rawName: string, weight: number, opts?: { plays?: number; liked?: boolean; followed?: boolean; genre?: string }) => {
    for (const part of splitArtistNames(rawName)) {
      const norm = normalizeArtistName(part);
      if (!norm) continue;
      const existing = scoreMap.get(norm) || {
        displayName: part,
        playCount: 0,
        likedCount: 0,
        score: 0,
        isFollowed: false,
        genres: new Map<string, number>(),
      };
      existing.score += weight;
      if (opts?.plays) existing.playCount += opts.plays;
      if (opts?.liked) existing.likedCount += 1;
      if (opts?.followed) existing.isFollowed = true;
      if (opts?.genre) {
        existing.genres.set(opts.genre, (existing.genres.get(opts.genre) || 0) + 1);
      }
      scoreMap.set(norm, existing);
    }
  };

  for (const entry of input.listeningHistory || []) {
    if (!entry?.song?.artist) continue;
    const plays = Math.max(1, Number(entry.playCount) || 1);
    touch(entry.song.artist, Math.min(plays, 15) * 3, { plays, genre: entry.song.genre });
  }

  for (const [idx, s] of (input.recentlyPlayed || []).slice(0, 20).entries()) {
    if (!s?.artist) continue;
    touch(s.artist, Math.max(1.5, 4 - idx * 0.15), { plays: 1, genre: s.genre });
  }

  for (const s of input.likedSongs || []) {
    if (!s?.artist) continue;
    touch(s.artist, 4.5, { liked: true, genre: s.genre });
  }

  for (const name of input.followedArtists || []) {
    if (!name) continue;
    touch(name, 5, { followed: true });
  }

  return Array.from(scoreMap.entries())
    .map(([norm, val]) => {
      const topGenre = Array.from(val.genres.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      return { norm, ...val, topGenre };
    })
    .sort((a, b) => b.score - a.score || b.playCount - a.playCount);
}

type HomeFeedResponsePayload = {
  generatedAt: string;
  hero: {
    featuredTrack: SongDTO;
    backingQueue: SongDTO[];
    reason: string;
    isPersonalized: boolean;
  };
  topArtists: HomeArtistItem[];
  collections: HomeCollectionItem[];
  becauseYouListen: {
    mode: "personalized" | "discovery";
    heading: string;
    seedArtist: string;
    seedArtistsAvailable: string[];
    artists: HomeArtistItem[];
    songs: SongDTO[];
  };
  moodsAndGenres: HomeMoodGenreItem[];
  dailyMix: {
    title: string;
    subtitle: string;
    isPersonalized: boolean;
    basedOn: string[];
    coverUrls: string[];
    tracks: SongDTO[];
  };
  freshFromIndia: {
    all: SongDTO[];
    bollywood: SongDTO[];
    punjabi: SongDTO[];
    haryanvi: SongDTO[];
    indie: SongDTO[];
    devotional: SongDTO[];
  };
  discoverySpotlight: {
    albums: AlbumDTO[];
  };
  mostListenedPlaylists: MostListenedPlaylistsHomeBlock;
};

const homeFeedCache = new Map<string, { expiresAt: number; data: HomeFeedResponsePayload }>();

function buildHomeFeedCacheKey(input: HomeFeedInput, catalogSizeKey: string): string {
  const r = (input.recentlyPlayed || []).slice(0, 12).map((s) => s.id || "").join(",");
  const l = (input.likedSongs || []).slice(0, 15).map((s) => s.id || "").join(",");
  const h = (input.listeningHistory || []).slice(0, 15).map((e) => e.song?.id || "").join(",");
  const f = (input.followedArtists || []).slice(0, 12).join(",");
  return `${catalogSizeKey}|${r}|${l}|${h}|${f}|${input.focusArtist || ""}`;
}

export async function buildHomeFeed(input: HomeFeedInput = {}) {
  const pool = getCombinedCatalogPool();
  const cacheKey = buildHomeFeedCacheKey(input, String(pool.length));
  const now = Date.now();
  const cached = homeFeedCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const catalogArtists = getCatalogArtists(undefined, 140);
  const bhaktiArtists = getBhaktiArtistsDirectory(undefined, 40);

  const artistLookup = new Map<string, HomeArtistItem>();
  for (const a of catalogArtists) {
    const norm = normalizeArtistName(a.name);
    if (!norm) continue;
    artistLookup.set(norm, {
      id: a.id,
      name: a.name,
      genre: a.genre || "Bollywood",
      profileImage: a.profileImage,
      coverUrl: a.coverUrl,
      cropPosition: a.cropPosition,
      imageVerificationStatus: a.imageVerificationStatus,
      trackCount: a.trackCount || 0,
      playCount: 0,
      fromUserHistory: false,
      reason: `${a.genre || "Indian Music"} · ${a.trackCount || 1}+ tracks`,
      isBhakti: /devotional|bhakti|bhajan/i.test(a.genre || ""),
    });
  }

  for (const b of bhaktiArtists) {
    const norm = normalizeArtistName(b.name);
    if (!norm || artistLookup.has(norm)) continue;
    artistLookup.set(norm, {
      id: b.slug,
      name: b.name,
      genre: "Devotional",
      profileImage: b.profileImage || b.imageUrl,
      coverUrl: b.imageUrl,
      cropPosition: b.cropPosition,
      imageVerificationStatus: b.imageVerificationStatus,
      trackCount: b.trackCount || 0,
      playCount: 0,
      fromUserHistory: false,
      reason: `Devotional · ${b.trackCount || 1}+ bhajans`,
      isBhakti: true,
    });
  }

  const resolveArtistCard = (name: string, overrides?: Partial<HomeArtistItem>): HomeArtistItem => {
    const norm = normalizeArtistName(name);
    const known = artistLookup.get(norm);
    const portrait = getVerifiedArtistPortrait(name);
    const artistTracks = known?.trackCount || getCatalogArtistTracks(name).length;

    return {
      id: known?.id || `artist:${slugifyArtistName(name)}`,
      name: known?.name || name,
      genre: overrides?.genre || known?.genre || "Indian Music",
      profileImage: portrait.profileImage || known?.profileImage,
      coverUrl: portrait.profileImage || known?.coverUrl || "",
      cropPosition: portrait.cropPosition || known?.cropPosition,
      imageVerificationStatus: portrait.imageVerificationStatus || known?.imageVerificationStatus,
      trackCount: artistTracks,
      playCount: overrides?.playCount ?? 0,
      fromUserHistory: Boolean(overrides?.fromUserHistory),
      reason: overrides?.reason || known?.reason || `${overrides?.genre || known?.genre || "Artist"}`,
      isBhakti: known?.isBhakti,
    };
  };

  // Load trending & new releases in parallel (both are instant memory/cached lookups)
  const [trendingData, newReleasesData] = await Promise.all([
    getTrendingSections({ limit: 24 }).catch(() => null),
    Promise.resolve(getNewReleasesFeed({ category: "all", limit: 24, page: 1 })),
  ]);

  const userAffinities = buildUserArtistAffinities(input);
  const hasRealHistory =
    (input.recentlyPlayed?.length || 0) > 0 ||
    (input.listeningHistory?.length || 0) > 0 ||
    (input.likedSongs?.length || 0) > 0;

  const historyTrackIds = new Set<string>([
    ...(input.recentlyPlayed || []).map((s) => String(s.id || "")).filter(Boolean),
    ...(input.likedSongs || []).map((s) => String(s.id || "")).filter(Boolean),
    ...(input.listeningHistory || []).map((e) => String(e.song?.id || "")).filter(Boolean),
  ]);

  // 1. TOP 5 ARTISTS (Genuine history first, cleanly filled from real catalog artists without fake play counts)
  const topArtists: HomeArtistItem[] = [];
  const usedArtistNorms = new Set<string>();

  for (const aff of userAffinities) {
    if (topArtists.length >= 5) break;
    const tracks = getCatalogArtistTracks(aff.displayName);
    const bhaktiHit = bhaktiArtists.find((b) => normalizeArtistName(b.name) === aff.norm);
    if (tracks.length === 0 && !bhaktiHit && !artistLookup.has(aff.norm)) continue;

    const playsLabel =
      aff.playCount > 0
        ? `${aff.playCount} ${aff.playCount === 1 ? "play" : "plays"}`
        : aff.likedCount > 0
        ? `${aff.likedCount} liked`
        : "Following";

    topArtists.push(
      resolveArtistCard(aff.displayName, {
        genre: aff.topGenre || undefined,
        playCount: aff.playCount,
        fromUserHistory: true,
        reason: `${playsLabel} · ${aff.topGenre || artistLookup.get(aff.norm)?.genre || "Artist"}`,
      })
    );
    usedArtistNorms.add(aff.norm);
  }

  for (const fallbackArtist of catalogArtists) {
    if (topArtists.length >= 5) break;
    const norm = normalizeArtistName(fallbackArtist.name);
    if (!norm || usedArtistNorms.has(norm)) continue;
    if ((fallbackArtist.trackCount || 0) < 2) continue;
    topArtists.push(
      resolveArtistCard(fallbackArtist.name, {
        fromUserHistory: false,
        reason: `${fallbackArtist.genre || "Featured"} · ${fallbackArtist.trackCount} tracks`,
      })
    );
    usedArtistNorms.add(norm);
  }

  // 2. HERO RECOMMENDATION (Derived from user taste when present, else top trending track with valid artwork)
  const trendingPool = dedupeSongs([
    ...(trendingData?.trendingInIndia || []),
    ...(trendingData?.viralHindiSongs || []),
    ...(newReleasesData?.allNewReleases || []),
    ...pool,
  ]).filter((s) => isPlayableSong(s) && hasValidCover(s));

  let heroTrack = trendingPool[0] || pool[0];
  let heroReason = "Trending Across India";
  if (userAffinities.length > 0) {
    const primaryAffinity = userAffinities[0];
    const affinitySongs = pool.filter((s) => {
      const pNorm = normalizeArtistName(s.artist.split(/[,&]/)[0] || s.artist);
      return pNorm === primaryAffinity.norm && hasValidCover(s);
    });
    const unseenHero = affinitySongs.find((s) => !historyTrackIds.has(s.id)) || affinitySongs[0];
    if (unseenHero) {
      heroTrack = unseenHero;
      heroReason = `Inspired by ${primaryAffinity.displayName}`;
    }
  }

  const usedSongIds = new Set<string>(heroTrack ? [heroTrack.id] : []);

  const heroBackingQueue = dedupeSongs([
    ...(heroTrack ? [heroTrack] : []),
    ...trendingPool.filter((s) => s.id !== heroTrack?.id).slice(0, 15),
  ]);

  // 3. EXPLORE YOUR MUSIC COLLECTIONS (Strict non-empty filter)
  const collections: HomeCollectionItem[] = [];
  for (const col of HOME_COLLECTIONS) {
    const matches = pool.filter(col.matcher);
    if (matches.length === 0) continue;
    const covers = pickUniqueCovers(matches, 3);
    const primaryCover = col.preferredCover || covers[0] || "";
    if (!primaryCover) continue;
    collections.push({
      slug: col.slug,
      title: col.title,
      subtitle: col.subtitle,
      categoryTag: col.categoryTag,
      coverUrl: primaryCover,
      secondaryCovers: covers.slice(0, 3),
      trackCount: matches.length,
      accentStyle: col.accentStyle || "image",
    });
  }

  // 4. BECAUSE YOU LISTEN TO [ARTIST] (Multi-artist support + clean discovery fallback)
  const seedCandidates = userAffinities.slice(0, 4).map((a) => a.displayName);
  const requestedFocus = input.focusArtist?.trim();
  let activeSeedArtist =
    requestedFocus && seedCandidates.some((c) => normalizeArtistName(c) === normalizeArtistName(requestedFocus))
      ? requestedFocus
      : seedCandidates[0] || "";

  const isBecausePersonalized = Boolean(activeSeedArtist);
  if (!activeSeedArtist) {
    activeSeedArtist = topArtists[0]?.name || "Arijit Singh";
  }

  const activeSeedNorm = normalizeArtistName(activeSeedArtist);
  const recommendedArtists: HomeArtistItem[] = [];
  const recArtistSeen = new Set<string>([activeSeedNorm]);

  for (const candidate of catalogArtists) {
    if (recommendedArtists.length >= 6) break;
    const norm = normalizeArtistName(candidate.name);
    if (!norm || recArtistSeen.has(norm)) continue;
    if (shareSimilarityCluster(activeSeedArtist, candidate.name)) {
      recommendedArtists.push(
        resolveArtistCard(candidate.name, {
          fromUserHistory: false,
          reason: isBecausePersonalized ? `Similar to ${activeSeedArtist}` : `${candidate.genre || "Artist"} · ${candidate.trackCount} tracks`,
        })
      );
      recArtistSeen.add(norm);
    }
  }

  if (recommendedArtists.length < 6) {
    const seedGenre = artistLookup.get(activeSeedNorm)?.genre?.toLowerCase() || "";
    for (const candidate of catalogArtists) {
      if (recommendedArtists.length >= 6) break;
      const norm = normalizeArtistName(candidate.name);
      if (!norm || recArtistSeen.has(norm)) continue;
      if (!seedGenre || (candidate.genre || "").toLowerCase().includes(seedGenre) || (candidate.trackCount || 0) >= 3) {
        recommendedArtists.push(
          resolveArtistCard(candidate.name, {
            fromUserHistory: false,
            reason: `${candidate.genre || "Recommended"} · ${candidate.trackCount} tracks`,
          })
        );
        recArtistSeen.add(norm);
      }
    }
  }

  const recArtistNormSet = new Set(recommendedArtists.map((a) => normalizeArtistName(a.name)));
  let recommendedSongs: SongDTO[] = [];

  if (DEVOTIONAL_REGEX.test(activeSeedArtist) || artistLookup.get(activeSeedNorm)?.isBhakti) {
    const bhaktiRecs = getBhaktiRecommendations({
      currentTrack: { artist: activeSeedArtist, title: activeSeedArtist },
      limit: 12,
    });
    recommendedSongs = bhaktiRecs.tracks.filter((s) => !usedSongIds.has(s.id));
  } else {
    const candidateRecSongs = pool.filter((s) => {
      if (usedSongIds.has(s.id)) return false;
      const pArtist = normalizeArtistName(s.artist.split(/[,&]/)[0] || s.artist);
      return recArtistNormSet.has(pArtist) || shareSimilarityCluster(activeSeedArtist, s.artist);
    });
    recommendedSongs = dedupeSongs(candidateRecSongs).slice(0, 12);
  }

  if (recommendedSongs.length < 8) {
    const fill = pool.filter((s) => !usedSongIds.has(s.id) && !recommendedSongs.some((r) => r.id === s.id));
    recommendedSongs = [...recommendedSongs, ...fill.slice(0, 8 - recommendedSongs.length)];
  }
  recommendedSongs = recommendedSongs.slice(0, 10);
  for (const s of recommendedSongs) usedSongIds.add(s.id);

  // 5. MOODS & GENRES ZIGZAG (Dynamic, non-empty only)
  const moodsAndGenres: HomeMoodGenreItem[] = [];
  for (const def of HOME_MOODS_AND_GENRES) {
    const matched = pool.filter(def.matcher);
    if (matched.length === 0) continue;
    const coverUrl = matched.find(hasValidCover)?.coverUrl || "";
    moodsAndGenres.push({
      id: def.id,
      label: def.label,
      subtitle: def.subtitle,
      theme: def.theme,
      size: def.size,
      trackCount: matched.length,
      coverUrl,
      targetUrl: def.targetType === "playlist" ? `/playlists/${def.targetSlug}` : `/playlists/mood-${def.id}`,
    });
  }

  // 6. YOUR DAILY MIX (Dynamic personalized mix built from favorite artists, liked genres, and history)
  const likedGenres = new Map<string, number>();
  for (const s of [...(input.likedSongs || []), ...(input.recentlyPlayed || [])]) {
    if (s.genre) likedGenres.set(s.genre.toLowerCase(), (likedGenres.get(s.genre.toLowerCase()) || 0) + 1);
  }
  const topArtistNorms = new Set(userAffinities.slice(0, 5).map((a) => a.norm));

  const scoredDaily = pool
    .filter((s) => !usedSongIds.has(s.id) && hasValidCover(s))
    .map((s) => {
      const pNorm = normalizeArtistName(s.artist.split(/[,&]/)[0] || s.artist);
      let score = 0;
      if (topArtistNorms.has(pNorm)) score += 32;
      if (userAffinities.some((a) => shareSimilarityCluster(a.displayName, s.artist))) score += 18;
      if (s.genre && likedGenres.has(s.genre.toLowerCase())) {
        score += Math.min(20, (likedGenres.get(s.genre.toLowerCase()) || 1) * 5);
      }
      if (!historyTrackIds.has(s.id)) score += 8; // keep mix fresh
      if (s.language === "Hindi" || s.language === "Punjabi") score += 4;
      const prof = inferProfile(s);
      if (prof.isBollywoodHindi) score += 3;
      return { song: s, score };
    })
    .sort((a, b) => b.score - a.score);

  // Enforce artist diversity inside Daily Mix (max 2 per primary artist)
  const dailyMixTracks: SongDTO[] = [];
  const dailyArtistCounts = new Map<string, number>();
  for (const item of scoredDaily) {
    if (dailyMixTracks.length >= 12) break;
    const pNorm = normalizeArtistName(item.song.artist.split(/[,&]/)[0] || item.song.artist);
    const count = dailyArtistCounts.get(pNorm) || 0;
    if (count >= 2) continue;
    dailyMixTracks.push(item.song);
    dailyArtistCounts.set(pNorm, count + 1);
    usedSongIds.add(item.song.id);
  }

  const dailyBasisArtists = userAffinities.slice(0, 3).map((a) => a.displayName);
  const dailyMix = {
    title: hasRealHistory ? "Your Daily Mix" : "OVARA Daily Mix",
    subtitle:
      hasRealHistory && dailyBasisArtists.length > 0
        ? `Built from ${dailyBasisArtists.join(", ")} and songs you replay.`
        : "Curated across today's standout Hindi, Indie, and Punjabi tracks.",
    isPersonalized: hasRealHistory,
    basedOn: dailyBasisArtists,
    coverUrls: pickUniqueCovers(dailyMixTracks, 4),
    tracks: dailyMixTracks,
  };

  // 7. FRESH FROM INDIA (Bollywood, Punjabi, Haryanvi, Indie, Devotional — compact tabbed payload)
  const filterFresh = (list: SongDTO[], max = 10) =>
    dedupeSongs(list).filter((s) => isPlayableSong(s) && hasValidCover(s)).slice(0, max);

  const freshBollywood = filterFresh([
    ...(newReleasesData.latestBollywood || []),
    ...(newReleasesData.latestHindiSingles || []),
    ...(trendingData?.bollywoodTrending || []),
  ]);
  const freshPunjabi = filterFresh([
    ...(newReleasesData.latestPunjabi || []),
    ...(trendingData?.punjabiTrending || []),
    ...pool.filter(HOME_COLLECTIONS.find((c) => c.slug === "punjabi-hits")!.matcher),
  ]);
  const freshHaryanvi = filterFresh([
    ...(newReleasesData.latestHaryanvi || []),
    ...(trendingData?.haryanviTrending || []),
    ...pool.filter(HOME_COLLECTIONS.find((c) => c.slug === "haryanvi-hits")!.matcher),
  ]);
  const freshIndie = filterFresh([
    ...pool.filter(HOME_COLLECTIONS.find((c) => c.slug === "indie-india")!.matcher),
  ]);
  const freshDevotional = filterFresh([
    ...(newReleasesData.latestDevotional || []),
    ...getAllBhaktiSongsSnapshot(),
  ]);

  const freshAll = filterFresh(
    [
      ...freshBollywood.slice(0, 4),
      ...freshPunjabi.slice(0, 3),
      ...freshHaryanvi.slice(0, 2),
      ...freshIndie.slice(0, 2),
      ...freshDevotional.slice(0, 2),
    ],
    12
  );

  // 8. DISCOVERY SPOTLIGHT (Compact Albums bridge, no duplicated song cards)
  const albums: AlbumDTO[] = getCatalogAlbums(undefined, 10).filter((a) => Boolean(a.coverUrl));

  const payload: HomeFeedResponsePayload = {
    generatedAt: new Date().toISOString(),
    hero: {
      featuredTrack: heroTrack,
      backingQueue: heroBackingQueue,
      reason: heroReason,
      isPersonalized: hasRealHistory,
    },
    topArtists,
    collections,
    becauseYouListen: {
      mode: isBecausePersonalized ? ("personalized" as const) : ("discovery" as const),
      heading: isBecausePersonalized
        ? `Because You Listen To ${activeSeedArtist}`
        : "Discover Artists You May Like",
      seedArtist: activeSeedArtist,
      seedArtistsAvailable: seedCandidates,
      artists: recommendedArtists,
      songs: recommendedSongs,
    },
    moodsAndGenres,
    dailyMix,
    freshFromIndia: {
      all: freshAll,
      bollywood: freshBollywood,
      punjabi: freshPunjabi,
      haryanvi: freshHaryanvi,
      indie: freshIndie,
      devotional: freshDevotional,
    },
    discoverySpotlight: {
      albums: albums.slice(0, 8),
    },
    mostListenedPlaylists: getMostListenedSoundtracksHome(10),
  };

  if (homeFeedCache.size >= 30) {
    const oldest = homeFeedCache.keys().next().value;
    if (oldest) homeFeedCache.delete(oldest);
  }
  homeFeedCache.set(cacheKey, { expiresAt: Date.now() + 45_000, data: payload });
  return payload;
}

export function buildArtistRadio(artistName: string, excludeIds: string[] = [], limit = 22) {
  const cleanName = artistName.trim();
  const targetNorm = normalizeArtistName(cleanName);
  const excludeSet = new Set(excludeIds);
  const pool = getCombinedCatalogPool();

  const artistPrimary = pool.filter((s) => {
    if (excludeSet.has(s.id)) return false;
    return splitArtistNames(s.artist).some((part) => normalizeArtistName(part) === targetNorm);
  });

  let similarTracks: SongDTO[] = [];
  if (DEVOTIONAL_REGEX.test(cleanName)) {
    const bhaktiRec = getBhaktiRecommendations({
      currentTrack: { artist: cleanName, title: cleanName },
      excludeIds,
      limit,
    });
    similarTracks = bhaktiRec.tracks;
  } else {
    similarTracks = pool.filter((s) => {
      if (excludeSet.has(s.id)) return false;
      if (artistPrimary.some((p) => p.id === s.id)) return false;
      return shareSimilarityCluster(cleanName, s.artist);
    });
  }

  // Fallback by matching genre if similar cluster is small
  if (artistPrimary.length + similarTracks.length < 10) {
    const seedGenre = artistPrimary[0]?.genre?.toLowerCase() || "";
    const extra = pool.filter((s) => {
      if (excludeSet.has(s.id)) return false;
      if (artistPrimary.some((p) => p.id === s.id)) return false;
      if (similarTracks.some((p) => p.id === s.id)) return false;
      return !seedGenre || (s.genre || "").toLowerCase() === seedGenre;
    });
    similarTracks = [...similarTracks, ...extra];
  }

  // Interleave artist tracks & compatible peer tracks so radio feels rich & authentic
  const queue: SongDTO[] = [];
  const primaryCopy = dedupeSongs(artistPrimary);
  const similarCopy = dedupeSongs(similarTracks);

  let pi = 0;
  let si = 0;
  while (queue.length < limit && (pi < primaryCopy.length || si < similarCopy.length)) {
    if (pi < primaryCopy.length) {
      queue.push(primaryCopy[pi++]);
    }
    if (queue.length < limit && pi < primaryCopy.length && queue.length <= 3) {
      queue.push(primaryCopy[pi++]);
    }
    if (queue.length < limit && si < similarCopy.length) {
      queue.push(similarCopy[si++]);
    }
  }

  const finalQueue = dedupeSongs(queue).slice(0, limit);
  const artistCard = getCatalogArtists(cleanName, 1)[0];

  return {
    artist: artistCard?.name || cleanName,
    stationTitle: `${artistCard?.name || cleanName} Radio`,
    tracks: finalQueue,
    total: finalQueue.length,
  };
}
