import type { SongDTO } from "../providers/types.ts";
import { classifyMusicContent } from "./musicContentVerifier.ts";

export type NewReleaseCategory =
  | "hindi"
  | "punjabi"
  | "english"
  | "haryanvi"
  | "devotional";

export const ALLOWED_NEW_RELEASE_CATEGORIES: readonly NewReleaseCategory[] = [
  "hindi",
  "punjabi",
  "english",
  "haryanvi",
  "devotional",
] as const;

export const NEW_RELEASE_CATEGORY_LABELS: Record<NewReleaseCategory, string> = {
  hindi: "Hindi New Releases",
  punjabi: "Punjabi New Releases",
  english: "English New Releases",
  haryanvi: "Haryanvi New Releases",
  devotional: "Bhajan & Devotional New Releases",
};

export const NEW_RELEASE_MAX_AGE_DAYS = 30;

export interface NewReleaseVerificationResult {
  eligible: boolean;
  category?: NewReleaseCategory;
  rejectionReason?:
    | "missing_metadata"
    | "non_music_genre"
    | "dialogue_or_scene"
    | "podcast_or_spoken"
    | "promo_or_trailer"
    | "non_song_audio"
    | "reupload_or_stale_classic"
    | "reupload_or_remaster"
    | "old_release"
    | "unverified_original_date"
    | "invalid_duration"
    | "category_not_permitted"
    | "invalid_release_date";
  detail?: string;
  isOfficialSource: boolean;
  hasRealPopularity: boolean;
  realViewCount?: number;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  releaseAgeDays?: number;
  recencyTier?: 0 | 1 | 2 | 3 | 4;
  rankScore: number;
}

const NON_MUSIC_GENRE_RX =
  /\b(podcast|podcasts|spoken[\s-]?word|comedy|stand[\s-]?up|audiobook|audiobooks|books|news|politics|talk[\s-]?show|drama|education|business|lecture|sermon|sports|commentary|radio[\s-]?drama|documentary|wellness|guided[\s-]?meditation|sleep)\b/i;

const DIALOGUE_OR_SCENE_RX =
  /\b(dialogues?|dialouges?|movie[\s-]+scenes?|deleted[\s-]+scenes?|comedy[\s-]+scenes?|action[\s-]+scenes?|climax[\s-]+scenes?|iconic[\s-]+scenes?|scene\s*\d+|scenes?\s*[-:|]|intro[\s-]+to[\s-]+|confession|signature[\s-]+argument|deadly[\s-]+comeback|final[\s-]+act[\s-]+of|veronica's[\s-]+plan|law[\s-]+vs[\s-]+justice|defense[\s-]+council|story[\s-]+of[\s-]+king)\b/i;

const PODCAST_OR_SPOKEN_RX =
  /\b(podcasts?|episodes?|ep\.?\s*\d+|interviews?|q\s*&\s*a|talk[\s-]+shows?|roundtable|unfiltered|monologues?|recitations?|(?:motivational|keynote|award|acceptance|political|full|inspirational)[\s-]+speech(?:es)?|speech(?:es)?[\s-]+(?:by|on|about|in)\b|lectures?|discourse|pravachan|katha\b|sermons?|debates?|commentary|news[\s-]+bulletin|headline|reactions?|reviews?|roasts?|stand[\s-]?up|pranks?|skits?|spoofs?|parody|audiobooks?|chapter\s*\d+|narrat(?:ion|ed)|shayari|poetry[\s-]+session)\b/i;

const PROMO_OR_TRAILER_RX =
  /\b(official[\s-]+trailers?|trailers?|official[\s-]+teasers?|teasers?|trailer[\s-]+blast|promo\b|promotional|behind[\s-]+the[\s-]+scenes|making[\s-]+of|first[\s-]+look|motion[\s-]+poster|glimpse\b|announcement|pre[\s-]?release[\s-]+event|audio[\s-]+launch|music[\s-]+launch|bts[\s-]+(?:making|shoot|video|movie|film|song|set|reel)|(?:making|shoot|movie|film|song|set)[\s-]+bts)\b/i;

const NON_SONG_AUDIO_RX =
  /\b(ringtones?|caller[\s-]?tune|karaoke|backing[\s-]?track|originally[\s-]+performed[\s-]+by|instrumental[\s-]+version|sound[\s-]?effects?|sfx\b|white[\s-]?noise|rain[\s-]?sounds?|sleep[\s-]?sounds?|disclaimer|full[\s-]?album|jukebox|nonstop|non[\s-]?stop|mashup[\s-]?nonstop|audio[\s-]?story|whatsapp[\s-]?status|status[\s-]?video)\b/i;

const NON_MUSIC_ARTIST_RX =
  /\b(backing[\s-]+business|karaoke|podcast|news\b|interviews?|clips\b|comedy[\s-]+club|stand[\s-]?up|reaction|ringtone|status[\s-]+hub|melody[\s-]+frames|whatsapp[\s-]+status)\b/i;

const OFFICIAL_LABEL_RX =
  /\b(t-series|tseries|sony[\s-]?music|zee[\s-]?music|saregama|yrf|yash[\s-]?raj|tips|speed[\s-]?records|desi[\s-]?music[\s-]?factory|white[\s-]?hill|geet[\s-]?mp3|vevo|universal[\s-]?music|warner[\s-]?music|atlantic|republic[\s-]?records|columbia[\s-]?records|interscope|def[\s-]?jam|polydor|island[\s-]?records|panorama[\s-]?music|times[\s-]?music|ishtar|vyrloriginals|vyrlo|vyrl|bhakti[\s-]?sagar|shemaroo[\s-]?bhakti|nav[\s-]?bharat|jass[\s-]?records|brown[\s-]?town|navrattan|dmf|sonotek|mor[\s-]?music|haryana[\s-]?records)\b/i;

const DISALLOWED_LANGUAGE_RX =
  /\b(tamil|telugu|malayalam|kannada|marathi|bengali|gujarati|bhojpuri|rajasthani|odia|oriya|assamese|k-pop|kpop|korean|japanese|j-pop|jpop|spanish|latin|urbano[\s-]?latino|french|german|italian|arabic|turkish|mandarin|cantonese|portuguese|russian|persian|thai|vietnamese|indonesian|philippine|tagalog|puerto[\s-]?rican|reggaeton|afrobeats|salsa|bachata)\b/i;

const KNOWN_HARYANVI_ARTISTS_RX =
  /\b(masoom[\s-]+sharma|dhanda[\s-]+nyoliwala|renuka[\s-]+panwar|sapna[\s-]+choudhary|ajay[\s-]+hooda|gulzaar[\s-]+chhaniwala|khasa[\s-]+aala[\s-]+chahar|sumit[\s-]+goswami|raju[\s-]+punjabi|pranjal[\s-]+dahiya|kd\b|bintu[\s-]+pabra|amit[\s-]+saini[\s-]+rohtakiya|vikram[\s-]+sarkar|mohit[\s-]+sharma|rp[\s-]+singh|kaka[\s-]+wrl|kay[\s-]+d|vicky[\s-]+kajla|anju[\s-]+dahiya|komal[\s-]+chaudhary|manisha[\s-]+sharma|amanraj[\s-]+gill|surender[\s-]+romio|dc[\s-]+madana)\b/i;

const KNOWN_PUNJABI_ARTISTS_RX =
  /\b(diljit[\s-]+dosanjh|karan[\s-]+aujla|ap[\s-]+dhillon|shubh\b|sidhu[\s-]+moose[\s-]+wala|moosewala|yo[\s-]+yo[\s-]+honey[\s-]+singh|honey[\s-]+singh|guru[\s-]+randhawa|harrdy[\s-]+sandhu|b[\s-]+praak|jassie[\s-]+gill|ammy[\s-]+virk|parmish[\s-]+verma|arjan[\s-]+dhillon|talwiinder|gurnazar|mankirt[\s-]+aulakh|amrit[\s-]+maan|babbu[\s-]+maan|jass[\s-]+manak|millind[\s-]+gaba|gippy[\s-]+grewal|nimrat[\s-]+khaira|sunanda[\s-]+sharma|jasmine[\s-]+sandlas|navaan[\s-]+sandhu|cheema[\s-]+y|amrinder[\s-]+gill|sharry[\s-]+mann|sartaj|satinder[\s-]+sartaaj|kulwinder[\s-]+billa|Jordan[\s-]+Sandhu|raanjhan|hardy[\s-]+sandhu|garry[\s-]+sandhu|ninja\b|prabh[\s-]+gill|banny[\s-]+a|khan[\s-]+bhaini|gulab[\s-]+sidhu|kaka\b)\b/i;

const DEVOTIONAL_CONTENT_RX =
  /\b(bhajan|bhakti|aarti|arti\b|chalisa|mantra|stotram|stotra|vandana|kirtan|sankirtan|dhun\b|hanuman[\s-]?(?:chalisa|ji|bhajan|aarti|ashtak)?|mahadev|bholenath|shambhu|khatu[\s-]+shyam|shyam[\s-]+baba|jai[\s-]+shree|jai[\s-]+shri|shri[\s-]+ram|sita[\s-]+ram|mata[\s-]+rani|ganpati[\s-]+bappa|sai[\s-]+baba|sanatan|gayatri[\s-]+mantra|mahamritunjay|namah[\s-]+shivay|om[\s-]+namah|har[\s-]+har[\s-]+mahadev|radhe[\s-]+radhe|radhe[\s-]+shyam|hare[\s-]+krishna|hare[\s-]+ram|bam[\s-]+bhole|hari[\s-]+om|navratri|shivratri|devotional|spiritual|gurbani|shabad|waheguru)\b/i;

const DEVOTIONAL_SPOKEN_EXCLUDE_RX =
  /\b(pravachan|katha\b|updesh|discourse|satsang[\s-]+talk|biography|life[\s-]+story|history[\s-]+of|interview|podcast|explanation|meaning[\s-]+of)\b/i;

const KNOWN_REUPLOAD_CLASSIC_RX =
  /\b(aashiqui[\s-]?2|hamari[\s-]+adhuri[\s-]+kahani|tum[\s-]+hi[\s-]+ho|channa[\s-]+mereya|kabir[\s-]+singh|dilwale[\s-]+dulhania|ddlj\b|kal[\s-]+ho[\s-]+naa[\s-]+ho|kabhi[\s-]+khushi|kuch[\s-]+kuch[\s-]+hota|sholay|rockstar|ae[\s-]+dil[\s-]+hai[\s-]+mushkil|sanam[\s-]+teri[\s-]+kasam|yeh[\s-]+jawaani|yjhd|90s[\s-]+hits|80s[\s-]+hits|old[\s-]+is[\s-]+gold|evergreen|retro[\s-]+hits|classic[\s-]+hits|best[\s-]+of[\s-]+201\d|best[\s-]+of[\s-]+200\d|slowed[\s+]+reverb|lofi[\s-]+flip|8d[\s-]+audio|melody[\s-]+frames|full[\s-]+song[\s-]+lyrics\s*\|)\b/i;

// Non-Hindi Bhojpuri indicators (avoid generic Hindi/Punjabi words like lehenga)
const BHOJPURI_RX =
  /\b(bhojpuri|khesari[\s-]+lal|pawan[\s-]+singh|dinesh[\s-]+lal|nirahua|ritesh[\s-]+pandey|pramod[\s-]+premi|arvind[\s-]+akela|kallu|neelkamal|samar[\s-]+singh|shilpi[\s-]+raj|akansha[\s-]+dubey|gunjan[\s-]+singh|pahuna|bear[\s-]+ke[\s-]+botal|choliya)\b/i;

const YEAR_MENTION_IN_TITLE_RX = /\b(19[6-9]\d|200\d|201\d|202[0-3])\b/;

export interface SongLikeForRelease {
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  language?: string;
  releaseDate?: string;
  releaseYear?: string;
  originalReleaseDate?: string;
  providerUploadDate?: string;
  releaseVerificationStatus?: string;
  releaseCountry?: string;
  releaseType?: string;
  duration?: number;
  durationMs?: number;
  isPreviewOnly?: boolean;
  playbackType?: string;
  playbackSource?: string;
  fullPlaybackAvailable?: boolean;
  provider?: string;
  providerLabel?: string;
  channelTitle?: string;
  viewCount?: number;
  popularity?: number;
  importedAt?: string;
  publishAtUtc?: string;
  coverUrl?: string;
}

const REMASTER_RECREATION_LYRIC_RX =
  /\b(remaster(?:ed)?|re[\s-]?upload(?:ed)?|lyric(?:s)?[\s-]+video|official[\s-]+lyric(?:s)?|8k\b|4k[\s-]+(?:video|remaster|full)|full[\s-]+video[\s-]+songs?|recreat(?:ed|ion)|remake|reprise|revisited|redux|revamped|2\.0\b|cover[\s-]+version|tribute[\s-]+to|greatest[\s-]+hits|best[\s-]+of|anthology|gold[\s-]+edition|reissue|anniversary[\s-]+edition)\b/i;

function computeRecencyTier(ageDays: number): 0 | 1 | 2 | 3 | 4 {
  if (ageDays <= 0) return 0; // Today
  if (ageDays === 1) return 1; // Yesterday
  if (ageDays <= 7) return 2; // Last 7 days
  if (ageDays <= 14) return 3; // Last 14 days
  return 4; // Last 30 days
}

function parseReleaseDateMs(dateStr?: string, yearFallback?: string): number | null {
  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    const ms = Date.parse(dateStr.slice(0, 10) + "T00:00:00Z");
    if (Number.isFinite(ms)) return ms;
  }
  if (yearFallback && /^\d{4}$/.test(yearFallback)) {
    const ms = Date.parse(`${yearFallback}-01-01T00:00:00Z`);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function hasSeoSpamPipeTitle(title: string): boolean {
  const pipes = (title.match(/\|/g) || []).length;
  const hashes = (title.match(/#[a-z0-9_]+/gi) || []).length;
  return pipes >= 3 || hashes >= 2 || /^\s*#video\b/i.test(title);
}

/**
 * Classifies a verified song strictly into one of the 5 allowed OVARA New Releases categories.
 * Returns null for Tamil, Telugu, Bhojpuri, Malayalam, Kannada, Marathi, K-Pop, Latin, etc.
 */
export function classifyAllowedNewReleaseCategory(
  song: SongLikeForRelease
): NewReleaseCategory | null {
  const title = (song.title || "").trim();
  const album = (song.album || "").trim();
  const artist = (song.artist || "").trim();
  const genre = (song.genre || "").trim();
  const lang = (song.language || "").trim();

  const langGenre = `${lang} ${genre}`.toLowerCase();
  const fullText = `${title} ${album} ${artist} ${genre} ${lang}`.toLowerCase();

  // Hard reject explicitly disallowed regional/foreign languages
  if (DISALLOWED_LANGUAGE_RX.test(langGenre)) return null;
  if (BHOJPURI_RX.test(fullText)) return null;
  if (/\b\[(tamil|telugu|malayalam|kannada|marathi|bengali|gujarati|bhojpuri|korean|japanese|spanish)\]/i.test(`${title} ${album}`)) {
    return null;
  }

  // 1. Bhajan / Devotional (strictly songs, not pravachan/katha)
  if (
    DEVOTIONAL_CONTENT_RX.test(fullText) &&
    !DEVOTIONAL_SPOKEN_EXCLUDE_RX.test(fullText)
  ) {
    return "devotional";
  }
  if (/\b(devotional|bhajan|bhakti|spiritual)\b/i.test(langGenre)) {
    if (DEVOTIONAL_SPOKEN_EXCLUDE_RX.test(fullText)) return null;
    return "devotional";
  }

  // 2. Explicit Haryanvi / Punjabi language+genre tags take priority
  if (/\bharyanvi\b/i.test(langGenre) || /\bharyanvi\s+song\b/i.test(title)) {
    return "haryanvi";
  }
  if (/\bpunjabi\b/i.test(langGenre) || /\bpunjabi\s+song\b/i.test(title)) {
    return "punjabi";
  }

  // 3. Explicit Hindi / Bollywood film soundtracks stay in Hindi even when featuring Punjabi/Haryanvi singers
  if (
    /\b(hindi|bollywood|indian[\s-]?pop|hindi[\s-]?pop|hindi[\s-]?rap|desi[\s-]?hip[\s-]?hop|hindustani|sufi|ghazal|qawwali|sad[\s-]?bollywood)\b/i.test(
      langGenre
    ) ||
    /\b(new[\s-]+hindi[\s-]+song|bollywood|from\s+"[^"]+")/i.test(`${title} ${album}`)
  ) {
    return "hindi";
  }

  // 4. Artist-based fallback only when language/genre metadata didn't specify Hindi/Bollywood
  if (KNOWN_HARYANVI_ARTISTS_RX.test(artist)) return "haryanvi";
  if (KNOWN_PUNJABI_ARTISTS_RX.test(artist)) return "punjabi";

  // 5. English (international pop/hip-hop/rock/R&B/indie/electronic/dance/country)
  const isEnglishLang = /^english$/i.test(lang);
  const isEnglishGenre =
    /\b(pop|rock|hip-hop|hip hop|rap|r&b|soul|electronic|dance|edm|indie|alternative|country|folk|jazz|blues|metal|punk|singer-songwriter|acoustic|holiday|christmas)\b/i.test(
      genre
    );
  const hasIndianScript = /[\u0900-\u097f\u0a00-\u0a7f\u0b80-\u0bff\u0c00-\u0c7f]/.test(
    `${title} ${artist}`
  );
  if (
    !hasIndianScript &&
    (isEnglishLang || (song.releaseCountry === "US" && isEnglishGenre) || (song.releaseCountry === "GB" && isEnglishGenre))
  ) {
    return "english";
  }

  // Ambiguous Indian pop/worldwide track from IN catalog without disallowed script
  if (/\b(worldwide|soundtrack|music)\b/i.test(genre) && /^hindi$/i.test(lang)) {
    return "hindi";
  }

  return null;
}

/**
 * Strictly verifies whether a track qualifies as a genuine, newly released music song
 * eligible for OVARA New Releases. Rejects dialogues, podcasts, interviews, movie scenes,
 * trailers, teasers, spoken-word, comedy, news, re-uploads, and disallowed categories.
 */
export function verifyNewReleaseSong(
  song: SongLikeForRelease,
  options?: {
    nowMs?: number;
    maxAgeDays?: number;
    allowFutureRelease?: boolean;
    requireVerifiedOriginal?: boolean;
    allowUnverifiedYouTubeUpload?: boolean;
  }
): NewReleaseVerificationResult {
  const nowMs = options?.nowMs ?? Date.now();
  const title = (song.title || "").trim();
  const artist = (song.artist || "").trim();
  const album = (song.album || "").trim();
  const genre = (song.genre || "").trim();
  const channelTitle = (song.channelTitle || "").trim();
  const providerLabel = (song.providerLabel || "").trim();

  const isOfficialSource = Boolean(
    OFFICIAL_LABEL_RX.test(channelTitle) ||
      OFFICIAL_LABEL_RX.test(artist) ||
      OFFICIAL_LABEL_RX.test(providerLabel) ||
      song.provider === "itunes" ||
      song.provider === "spotify"
  );

  // 1. Require minimum real metadata
  if (!song.id || title.length < 2 || artist.length < 2 || /^unknown/i.test(artist)) {
    return {
      eligible: false,
      rejectionReason: "missing_metadata",
      detail: "Missing song title or artist",
      isOfficialSource: false,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 2. Unified music-only content classifier (rejects ads, katha, pravachan, podcasts, speeches, skits, dialogues, pending_review)
  const contentVerdict = classifyMusicContent({
    id: song.id,
    title,
    artist,
    album,
    genre,
    language: song.language,
    duration: song.duration,
    durationMs: song.durationMs,
    channelTitle,
    officialLabel: providerLabel,
    provider: song.provider,
    playbackType: song.playbackType,
  });
  if (!contentVerdict.allowed) {
    const rejectionReason =
      contentVerdict.classification === "katha" ||
      contentVerdict.classification === "podcast" ||
      contentVerdict.classification === "speech"
        ? "podcast_or_spoken"
        : contentVerdict.classification === "advertisement"
        ? "promo_or_trailer"
        : "non_song_audio";
    return {
      eligible: false,
      rejectionReason,
      detail: contentVerdict.reason || `Excluded as ${contentVerdict.classification}`,
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 2b. Reject non-music genres immediately
  if (NON_MUSIC_GENRE_RX.test(genre)) {
    return {
      eligible: false,
      rejectionReason: "non_music_genre",
      detail: `Non-music genre: ${genre}`,
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  const combinedMeta = `${title} ${album} ${channelTitle}`;

  // 3. Reject dialogues & movie scenes (checks BOTH title AND album so "Sathyavan Savithiri - Dialogues" is caught!)
  if (DIALOGUE_OR_SCENE_RX.test(combinedMeta)) {
    return {
      eligible: false,
      rejectionReason: "dialogue_or_scene",
      detail: "Dialogue or movie scene clip excluded",
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 4. Reject podcasts, interviews, spoken-word, comedy, news, lectures, commentary
  if (PODCAST_OR_SPOKEN_RX.test(combinedMeta) || NON_MUSIC_ARTIST_RX.test(artist) || NON_MUSIC_ARTIST_RX.test(channelTitle)) {
    return {
      eligible: false,
      rejectionReason: "podcast_or_spoken",
      detail: "Podcast, interview, or spoken-word content excluded",
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 5. Reject trailers, teasers, promos, behind-the-scenes
  if (PROMO_OR_TRAILER_RX.test(combinedMeta)) {
    return {
      eligible: false,
      rejectionReason: "promo_or_trailer",
      detail: "Trailer, teaser, promo, or BTS clip excluded",
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 6. Reject ringtones, karaoke, backing tracks, sound effects, full-album jukeboxes, status videos
  if (NON_SONG_AUDIO_RX.test(combinedMeta)) {
    return {
      eligible: false,
      rejectionReason: "non_song_audio",
      detail: "Non-song audio clip excluded",
      isOfficialSource,
      hasRealPopularity: false,
      rankScore: 0,
    };
  }

  // 7. Reject remasters, recreations, lyric videos, reissues, compilations, and SEO spam
  if (
    song.releaseType === "remaster" ||
    song.releaseType === "recreation" ||
    song.releaseType === "compilation" ||
    REMASTER_RECREATION_LYRIC_RX.test(`${title} ${album}`) ||
    KNOWN_REUPLOAD_CLASSIC_RX.test(`${title} ${album}`) ||
    /\b(90s|80s|70s|60s|retro|evergreen|old[\s-]+is[\s-]+gold)\b/i.test(genre)
  ) {
    return {
      eligible: false,
      rejectionReason: "reupload_or_remaster",
      detail: "Remaster, recreation, lyric video, compilation, or classic re-upload excluded",
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate: song.originalReleaseDate,
      providerUploadDate: song.providerUploadDate || (song.provider === "youtube" ? song.releaseDate : undefined),
      rankScore: 0,
    };
  }

  // Strictly separate providerUploadDate from originalReleaseDate!
  // YouTube upload dates are NEVER trusted as originalReleaseDate.
  const isYouTube = song.provider === "youtube";
  const providerUploadDate = song.providerUploadDate || (isYouTube ? song.releaseDate?.slice(0, 10) : undefined);

  if (song.releaseVerificationStatus === "rejected_reupload") {
    return {
      eligible: false,
      rejectionReason: "reupload_or_remaster",
      detail: "Verified as a re-upload of an older recording",
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate: song.originalReleaseDate,
      providerUploadDate,
      rankScore: 0,
    };
  }

  if (song.releaseVerificationStatus === "rejected_old") {
    return {
      eligible: false,
      rejectionReason: "old_release",
      detail: "Original release date is older than the New Releases window",
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate: song.originalReleaseDate,
      providerUploadDate,
      rankScore: 0,
    };
  }

  if (
    options?.requireVerifiedOriginal &&
    song.releaseVerificationStatus !== "verified_original"
  ) {
    return {
      eligible: false,
      rejectionReason: "unverified_original_date",
      detail: "Original release date has not been independently verified",
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate: song.originalReleaseDate,
      providerUploadDate,
      rankScore: 0,
    };
  }

  if (
    isYouTube &&
    !song.originalReleaseDate &&
    !options?.allowUnverifiedYouTubeUpload
  ) {
    return {
      eligible: false,
      rejectionReason: "unverified_original_date",
      detail: "YouTube upload date is not accepted as the original release date",
      isOfficialSource,
      hasRealPopularity: false,
      providerUploadDate,
      rankScore: 0,
    };
  }

  const effectiveOriginalDate = song.originalReleaseDate || (!isYouTube ? song.releaseDate : undefined);
  const relMs = parseReleaseDateMs(effectiveOriginalDate, !isYouTube ? song.releaseYear : undefined);
  const releaseAgeDays =
    relMs !== null ? Math.floor((nowMs - relMs) / (24 * 60 * 60 * 1000)) : undefined;
  const originalReleaseDate =
    effectiveOriginalDate && /^\d{4}-\d{2}-\d{2}/.test(effectiveOriginalDate)
      ? effectiveOriginalDate.slice(0, 10)
      : undefined;

  if (
    (releaseAgeDays !== undefined && releaseAgeDays <= 365) &&
    ((song.provider === "youtube" && hasSeoSpamPipeTitle(title)) ||
      (song.provider === "youtube" && YEAR_MENTION_IN_TITLE_RX.test(title)))
  ) {
    return {
      eligible: false,
      rejectionReason: "reupload_or_stale_classic",
      detail: "Re-uploaded classic or promotional spam excluded from New Releases",
      isOfficialSource: false,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  // Reject unverified "2027" future-clickbait SEO uploads from YouTube
  if (
    song.provider === "youtube" &&
    /\b(2027|2028)\b/.test(title) &&
    /new\s+(?:year|song|bhojpuri|haryanvi|punjabi)/i.test(title) &&
    hasSeoSpamPipeTitle(title)
  ) {
    return {
      eligible: false,
      rejectionReason: "reupload_or_stale_classic",
      detail: "Clickbait upload excluded from New Releases",
      isOfficialSource: false,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  // 8. Validate genuine song duration bounds (allow 30s preview markers when real durationMs is song-length or unknown)
  const durSec =
    typeof song.durationMs === "number" && song.durationMs > 0
      ? Math.round(song.durationMs / 1000)
      : typeof song.duration === "number" && song.duration > 0
      ? Math.round(song.duration)
      : 0;
  const isPreviewOnly = Boolean(song.isPreviewOnly || song.playbackType === "preview");
  if (!isPreviewOnly && durSec > 0 && durSec < 75) {
    return {
      eligible: false,
      rejectionReason: "invalid_duration",
      detail: `Track too short (${durSec}s) to be a full song`,
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  // 9. Classify strictly into one of the 5 allowed music categories
  const category = classifyAllowedNewReleaseCategory(song);
  if (!category) {
    return {
      eligible: false,
      rejectionReason: "category_not_permitted",
      detail: `Language/category outside permitted 5 categories (${song.language || song.genre || "unknown"})`,
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  // Ultra-long tracks (> 15 min regular, > 20 min devotional) are usually podcasts/mixes/jukeboxes
  const maxDurSec = category === "devotional" ? 1200 : 900;
  if (durSec > maxDurSec) {
    return {
      eligible: false,
      rejectionReason: "non_song_audio",
      detail: `Track exceeds song duration limit (${durSec}s)`,
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  // 10. Validate original release date (reject missing/invalid/future dates; enforce strict maxAgeDays)
  if (relMs === null || !originalReleaseDate) {
    return {
      eligible: false,
      rejectionReason: "unverified_original_date",
      detail: `Missing exact original release date (YYYY-MM-DD): ${effectiveOriginalDate || "missing"}`,
      isOfficialSource,
      hasRealPopularity: false,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  if (!options?.allowFutureRelease && relMs > nowMs + 24 * 60 * 60 * 1000) {
    return {
      eligible: false,
      rejectionReason: "invalid_release_date",
      detail: `Unreleased future date: ${originalReleaseDate}`,
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  const maxAgeDays = options?.maxAgeDays ?? NEW_RELEASE_MAX_AGE_DAYS;
  if (maxAgeDays > 0 && releaseAgeDays !== undefined && releaseAgeDays > maxAgeDays) {
    return {
      eligible: false,
      rejectionReason: "old_release",
      detail: `Original release ${originalReleaseDate} is ${releaseAgeDays}d old (exceeds ${maxAgeDays}d window)`,
      isOfficialSource,
      hasRealPopularity: false,
      originalReleaseDate,
      providerUploadDate,
      releaseAgeDays,
      rankScore: 0,
    };
  }

  const clampedAge = Math.max(0, releaseAgeDays ?? 0);
  const recencyTier = computeRecencyTier(clampedAge);

  // 11. Honest popularity + recency ranking score (ZERO fabricated views!)
  const realViewCount =
    typeof song.viewCount === "number" && Number.isFinite(song.viewCount) && song.viewCount > 0
      ? Math.round(song.viewCount)
      : undefined;
  const realPopularity =
    typeof song.popularity === "number" && Number.isFinite(song.popularity) && song.popularity > 0
      ? song.popularity
      : undefined;
  const hasRealPopularity = realViewCount !== undefined || realPopularity !== undefined;

  // Freshness score strongly favors newer releases inside the 30-day window
  const freshnessScore = Math.max(0, 100 - clampedAge * 2.5);

  // Audience momentum score ONLY from verified real metrics (views / age velocity)
  let momentumScore = 0;
  if (realViewCount !== undefined) {
    const viewsPerDay = realViewCount / Math.max(1, clampedAge);
    momentumScore = Math.min(85, Math.log10(Math.max(1, viewsPerDay)) * 14);
  } else if (realPopularity !== undefined) {
    momentumScore = Math.min(60, realPopularity * 0.6);
  }

  const playbackBonus = song.fullPlaybackAvailable && song.playbackSource !== "none" ? 18 : 0;
  const officialBonus = isOfficialSource ? 12 : 0;
  const artworkBonus = song.coverUrl && /^https?:\/\//i.test(song.coverUrl) ? 5 : 0;

  const rankScore = Number(
    (freshnessScore + momentumScore + playbackBonus + officialBonus + artworkBonus).toFixed(2)
  );

  return {
    eligible: true,
    category,
    isOfficialSource,
    hasRealPopularity,
    realViewCount,
    originalReleaseDate,
    providerUploadDate,
    releaseAgeDays: clampedAge,
    recencyTier,
    rankScore,
  };
}

/**
 * Normalizes a song into a stable deduplication key so identical releases from different
 * providers or duplicate sync runs are never inserted twice.
 */
export function buildNewReleaseDedupKey(song: {
  isrc?: string;
  title?: string;
  artist?: string;
}): string {
  const isrc = (song.isrc || "").trim().toUpperCase();
  if (isrc.length >= 10) {
    return `isrc:${isrc}`;
  }
  const cleanTitle = (song.title || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(?:official|video|audio|full|song|lyrics?|remaster(?:ed)?|hd|4k|8k)\b/g, " ")
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f]/g, "");
  const primaryArtist = (song.artist || "")
    .split(/[,;&/]|\bfeat\.?\b|\bft\.?\b/i)[0]
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\u0a00-\u0a7f]/g, "");
  return `ta:${cleanTitle}::${primaryArtist}`;
}
