export type ContentClassification =
  | "music"
  | "bhajan"
  | "instrumental"
  | "podcast"
  | "katha"
  | "advertisement"
  | "speech"
  | "other_non_music"
  | "pending_review";

export const ALLOWED_CONTENT_CLASSIFICATIONS = new Set<ContentClassification>([
  "music",
  "bhajan",
  "instrumental",
]);

export interface ContentVerificationInput {
  id: string;
  title: string;
  artist?: string;
  singer?: string;
  album?: string;
  genre?: string;
  language?: string;
  duration?: number;
  durationMs?: number;
  channelTitle?: string;
  officialLabel?: string;
  provider?: string;
  playbackType?: string;
  description?: string;
}

export interface ContentVerificationResult {
  allowed: boolean;
  classification: ContentClassification;
  confidence: "high" | "medium" | "low";
  reason?: string;
}

// Explicit confirmed non-music IDs verified during manual catalog inspection
const MANUAL_NON_MUSIC_OVERRIDES: Record<
  string,
  { classification: Exclude<ContentClassification, "music" | "bhajan" | "instrumental">; reason: string }
> = {
  // Indresh Upadhyay — Katha / Discourse / Ads / Event promos / Ritual recordings
  "youtube:KQjldcYJZHQ": { classification: "katha", reason: "Multi-day Katha session recording (Day - 6, 57 min)" },
  "youtube:Q-YvfznyTU8": { classification: "katha", reason: "Multi-day Katha session recording (Day - 7, 55 min)" },
  "youtube:eEdiVz7PhEY": { classification: "katha", reason: "Multi-day Katha session recording (Day - 4, 60 min)" },
  "youtube:Wsb5LkIsP9M": { classification: "podcast", reason: "Live talk/Q&A session (GenZ Charcha Live, 56 min)" },
  "youtube:xB2JslzIU3E": { classification: "advertisement", reason: "Educational event promo (Prince Education Sikar)" },
  "youtube:s_75yJ7pvmw": { classification: "advertisement", reason: "Mobile app advertisement (Download Bhaktipath App)" },
  "youtube:HR5z65cKBM0": { classification: "advertisement", reason: "City event announcement/ad clip (Ludhiana)" },
  "youtube:IesFtTQqVlw": { classification: "other_non_music", reason: "Temple ritual event recording (Maha Abhishek, 33 min)" },
  "youtube:GA0zVQwBtSA": { classification: "pending_review", reason: "Unverified 65s short clip without musical metadata" },

  // Jaya Kishori — Social reels / Event promos / Katha narration
  "youtube:gJo7mm1tqCo": { classification: "speech", reason: "Birthday greeting social reel (63s)" },
  "youtube:lIXoPHPsLCY": { classification: "advertisement", reason: "Event recap/promo reel (Divine Concert Kolkata)" },
  "youtube:7mvIQysOFSM": { classification: "speech", reason: "Social greeting reel (Mumbai!!)" },
  "youtube:iu7ifaVsbG0": { classification: "speech", reason: "Milestone thank-you announcement (100 Million Views)" },
  "youtube:94pYFeiLi_c": { classification: "speech", reason: "Short social commentary reel (80s)" },
  "youtube:JhDRlViHYbY": { classification: "speech", reason: "Milestone thank-you announcement (90 Million Views)" },
  "youtube:Nfb5_9w8EUo": { classification: "katha", reason: "32-minute Nani Bai Ka Mayro narrative Katha recording" },

  // Prem Bhushan Maharaj — Ram Katha & discourse sessions
  "youtube:fFKkWveWWyw": { classification: "katha", reason: "38-minute Vivah Panchami Katha recording" },
  "youtube:yNFiZhf_XcE": { classification: "katha", reason: "32-minute Ram Katha satsang discourse" },
  "youtube:QxRW1Hzo8IU": { classification: "katha", reason: "56-minute Ramcharitmanas discourse (Part 1)" },
  "youtube:6RWaWTrs4mM": { classification: "katha", reason: "56-minute live Ram Katha recording (Day-1)" },
  "youtube:oqvqs95cqn8": { classification: "katha", reason: "15-minute Ramrajyabhishek Katha narration" },

  // Other Bhakti ads, lectures, milestone clips, Puja checklists, Shorts, logo idents
  "youtube:zXnPnXfSjDg": { classification: "speech", reason: "Milestone thank-you announcement (6 Billion Views)" },
  "youtube:cNochWtTcHY": { classification: "advertisement", reason: "Festival puja samagri guide/info clip" },
  "youtube:4oURcV6r2yc": { classification: "speech", reason: "Spoken dietary/moral lecture clip" },
  "youtube:pQNUaqlvfIs": { classification: "advertisement", reason: "Promotional commentary Short (74s)" },
  "jamendo:2238431": { classification: "advertisement", reason: "Corporate logo/ident/intro audio clip" },
  "youtube:-XIHCtvB3KE": { classification: "pending_review", reason: "Unverified 60s live Aarti Short clip" },
  "youtube:cEuAHcOcEq0": { classification: "pending_review", reason: "Unverified short social clip (78s)" },
  "youtube:8q0KC1mBSJI": { classification: "pending_review", reason: "Unverified 61s short chant clip" },

  // Main catalog confirmed non-music
  "youtube:krvpepYdjrE": { classification: "podcast", reason: "Unfiltered/unscripted interview conversation" },
  "youtube:uBmLPJ9cCLY": { classification: "speech", reason: "Entertainment news clip (Jatt & Juliet 3 News)" },
  "youtube:oGwZPrQca24": { classification: "other_non_music", reason: "Movie action scenes compilation clip" },
  "youtube:V07-8qDBK_A": { classification: "other_non_music", reason: "Movie action scenes compilation clip" },
  "youtube:B3ti8Fv60cI": { classification: "other_non_music", reason: "Movie action scenes compilation (Part 1)" },
  "youtube:dhzjwuWCWu4": { classification: "other_non_music", reason: "Movie action scenes compilation (Part 1)" },
  "itunes:1554228751": { classification: "other_non_music", reason: "Third-party karaoke backing track" },
  "itunes:1848715407": { classification: "advertisement", reason: "Movie trailer blast promotional audio" },

  // Additional Bhakti Katha / Puran narration / Vrat Katha / guided meditation talks
  "youtube:9tyYW4kURa4": { classification: "katha", reason: "Narrated mythological story (Amrit Gaathayein: Amar Katha)" },
  "youtube:kFtlcD5JYSA": { classification: "katha", reason: "Narrated mythological story (Amrit Gaathayein: Lord Ganesha)" },
  "youtube:ysFsL7aeE1g": { classification: "katha", reason: "40-minute Hanuman Katha narration" },
  "youtube:FW0xm8YM4FI": { classification: "katha", reason: "Ya Yati Katha narration" },
  "youtube:o5Ox84p1SZs": { classification: "katha", reason: "Narrated story episode (Vishnu Puran Q&A)" },
  "youtube:8MpgT0HEnQs": { classification: "katha", reason: "Narrated story episode (Vishnu Puran)" },
  "youtube:IXdGtAdS-aI": { classification: "katha", reason: "Narrated story episode (Vishnu Puran Katha)" },
  "youtube:IlmwWp36fmg": { classification: "katha", reason: "Shiv Puran Katha narration" },
  "youtube:8wKUnoPHjUo": { classification: "katha", reason: "Shiv Puran narration" },
  "youtube:LmCzh89VzoM": { classification: "katha", reason: "20-minute Shanidev Katha narration" },
  "youtube:twWARPxi0L0": { classification: "katha", reason: "38-minute Maa Santoshi Vrat Ki Katha narration" },
  "youtube:rlfSu3-x_PE": { classification: "katha", reason: "34-minute Vitthalnath Ki Katha narration" },
  "youtube:0wYkP74xONI": { classification: "katha", reason: "20-minute Kalbhairav Ki Katha narration" },
  "youtube:Jzkn40Bzm6E": { classification: "katha", reason: "Mahalaxmi Katha narration with promoter contact number" },
  "youtube:szUmhRx6sFo": { classification: "katha", reason: "18-minute Ma Jwala Katha narration" },
  "youtube:sgvf89-hB-M": { classification: "speech", reason: "32-minute guided spoken meditation talk" },
};

// Known genuine songs whose titles happen to contain words like "speech", "katha", "scene", "mela", "part", "episode", "caller tune"
const GENUINE_MUSIC_ALLOWLIST_RX =
  /\b(winning\s+speech|needhe\s+katha|big\s+scene|hum\s+katha\s+sun(?:a|aa)te|duniya\s+haseeno\s+ka\s+mela|hanuman\s+amritwani\s+part\s*1|movie\s+scene|caller\s+tune)\b/i;

const AD_OR_PROMO_RX =
  /\b(download\s+[\w\s]+app\b|ios\s*\/\s*android|available\s+on\s*:\s*ios|advertisement|\bpromo\b|promotional\s+(?:clip|video|audio)|event\s+(?:invite|invitation|announcement)|nimantran|sponsorship|sponsor\s+by|donate\s+now|booking\s+open|call\s+for\s+booking|whatsapp\s+status|status\s+video|ringtones?|caller[\s-]?tune(?:\s+code|\s+download|\s+sms|\s+dial)|idents?\s*&\s*logo|logo\s*&\s*intro|पुजा\s*के\s*लिए\s*सामग्री|छठ\s*पूजा\s*के\s*लिए\s*सामग्री|a\s+step\s+towards\s+young\s+india|prince\s+education)\b/i;

const MILESTONE_OR_SOCIAL_REEL_RX =
  /\b(\d+\s*(?:million|billion|m|b|lakh|crore)\s*views?|grateful\s+for\s+(?:the|all\s+the)\s+love|जन्मदिन\s+है|खूब\s+सारा\s+प्रेम|still\s+not\s+over\s+the\s+energy|it\s+wasn.?t\s+just\s+a\s+chant|goosebumps\s+to\s+an\s+entire\s+generation|sitting\s+down\s+and\s+jamming|नॉन\s*वे\s*खाने|एक\s+ऐतिहासिक\s+उपलब्धि|आभार)\b/i;

const KATHA_OR_SESSION_RX =
  /\b(bhagwat\s*katha|shrimad\s*bhagavat(?:am)?\s*katha|ram\s*katha|shriram\s*katha|shiv\s*mahapuran\s*katha|shiv\s*puran\s*katha|vishnu\s*puran\s*katha|devi\s*bhagwat\s*katha|hanuman\s*katha|shanidev\s*katha|kalbhairav\s*ki\s*katha|vitthalnath\s*ki\s*katha|mahalaxmi\s*katha|ma\s*jwala\s*katha|vrat\s*(?:ki\s*)?katha|amrit\s*gaathayein|katha\s*satsang|katha\s*day[\s-]*\d+|mahotsav\s*katha|paavan\s*katha|pravachan|updesh|discourse|satsang\s+(?:talk|pravachan|discourse)|श्री\s*राम\s*कथा|श्रीमद्\s*भागवत\s*कथा|रामकथा|व्रत\s*की\s*कथा|कथा\s*सत्संग|पावन\s*कथा|महोत्सव\s*कथा|रामचरितमानस\s*जी\s*महत्व|मायरा\s*भरने\s*आए|ननि\s*बाई\s*को\s*मायरो\s*कथा|divas[\s-]*\d+|दिवस[\s-]*\d+)\b/i;

const MULTI_DAY_SESSION_RX =
  /^\s*(?:dlive\s*[-–:]\s*)?(?:live\s*[-–:]\s*)?(?:shri\s*)?(?:ram|bhagwat|krishna|shiv|hanuman|gita|katha)?\s*(?:day|divas|session)[\s\-–#]*\d{1,2}(?:\s*[-–|].*)?$/i;

const PODCAST_OR_CHAT_RX =
  /\b(podcasts?|genz\s+charcha|charcha\s+live|interviews?|q\s*&\s*a|talk[\s-]+shows?|roundtable|unfiltered[\s,]+unscripted|monologues?|conversations?\s+with|fireside\s+chat)\b/i;

const SPEECH_OR_NEWS_RX =
  /\b((?:motivational|keynote|award|acceptance|political|full|inspirational|religious)\s+speech(?:es)?|speech(?:es)?\s+(?:by|on|about|in)\b|lectures?|sermons?|debates?|commentary|news\s+bulletin|headlines?\s+today|audiobooks?|chapter\s+\d+\s+narration|roasts?|stand[\s-]?up\s+comedy|reactions?\s+video|movie\s+review)\b|\(\s*news\s*\)|\[\s*news\s*\]/i;

const DIALOGUE_OR_NON_SONG_RX =
  /\b(dialogues?|dialouges?|action[\s-]+scenes?|movie[\s-]+scenes?|deleted[\s-]+scenes?|comedy[\s-]+scenes?|climax[\s-]+scenes?|iconic[\s-]+scenes?|most\s+shocking\s+twists|official[\s-]+trailers?|trailer[\s-]+blast|official[\s-]+teasers?|behind[\s-]+the[\s-]+scenes|making[\s-]+of|karaoke|originally[\s-]+performed[\s-]+by|backing[\s-]+track|sound[\s-]+effects?|white[\s-]+noise(?!\s+collectives?)|sleep[\s-]+sounds?|on[\s-]+the[\s-]+set\s+with|backwards\b|महा\s*अभिषेक|maha\s*abhishek)\b|[-–]\s*skit\b|\(\s*skit\s*\)|\[\s*skit\s*\]/i;

const NON_DEVOTIONAL_BHAKTI_POLLUTION_RX =
  /\b(linkin\s*park|coldplay|gorillaz|finger\s*eleven|puddle\s*of\s*mudd|breaking\s*benjamin|foo\s*fighters|sigur\s*r[oó]s|daft\s*punk|kingdom\s*hearts|final\s*fantasy|beyblade|hikakin|blanktv|funnyguysinpants|disney\s*medley|one\s*minute\s*cello|ayumi\s*hamasaki|ludo\s*-\s*(?:on\s*the\s*set|whipped\s*cream|good\s*will)|muse\s*-\s*(?:unintended|hysteria)|anathallo|kokia|haru-breaker|synthesia|the\s*beatles\s*on\s*the\s*ukulele|bass\s*cover|piano\s*cover|vlogtastic|mr\.\s*joshi|the\s*pk\s*adventure)\b/i;

const DEVOTIONAL_MUSIC_RX =
  /\b(bhajan|bhakti|aarti|arti\b|chalisa|mantra|stotram|stotra|ashtakam|ashtak|vandana|kirtan|sankirtan|dhun\b|sahasranamam|sahasranama|amritwani|amritvani|chaupai|bhent|jaap|shabad|gurbani|devotional|spiritual|stuti|geet\s*govind|madhurashtakam|radha\s*ramanam|hare\s*krishna|om\s*namah\s*shivaya|hanuman|mahadev|bholenath|shyam\s*baba|khatu\s*shyam|sai\s*baba|govind|banke\s*bihari|vrindavan|radhe|narayan|vishnu|durga|ganesh|ganpati|saraswati|ambe|maiya|jagdish|ram\s*siya|siya\s*ram|raghupati|raghuvar)\b/i;

const INSTRUMENTAL_GENRE_RX =
  /\b(instrumental|classical|raga|sitar|tabla|flute|bansuri|sarod|santoor|veena|carnatic|hindustani\s+classical|piano\s+solo|meditation\s+music|ambient\s+instrumental)\b/i;

/**
 * Unified OVARA Content Verification Engine.
 * Determines whether a track is genuine music/bhajan/instrumental or non-musical
 * (katha, advertisement, podcast, speech, dialogue, skit, event recording, or pending_review).
 */
export function classifyMusicContent(
  input: ContentVerificationInput,
  options?: { isBhaktiCollection?: boolean }
): ContentVerificationResult {
  const id = (input.id || "").trim();
  const title = (input.title || "").trim();
  const artist = (input.artist || input.singer || "").trim();
  const album = (input.album || "").trim();
  const genre = (input.genre || "").trim();
  const channelTitle = (input.channelTitle || "").trim();
  const officialLabel = (input.officialLabel || "").trim();
  const description = (input.description || "").trim();
  const durSec =
    typeof input.durationMs === "number" && input.durationMs > 0
      ? Math.round(input.durationMs / 1000)
      : typeof input.duration === "number" && input.duration > 0
      ? Math.round(input.duration)
      : 0;

  if (!id || title.length < 2) {
    return {
      allowed: false,
      classification: "pending_review",
      confidence: "low",
      reason: "Missing track ID or title",
    };
  }

  // 1. Apply exact manual audit overrides first
  const manual = MANUAL_NON_MUSIC_OVERRIDES[id];
  if (manual) {
    return {
      allowed: false,
      classification: manual.classification,
      confidence: "high",
      reason: manual.reason,
    };
  }

  const combinedTitleAlbum = `${title} ${album}`;
  const combinedAll = `${title} ${artist} ${album} ${channelTitle} ${officialLabel} ${description}`;

  // 2. Hard reject advertisements, app download promos, logo idents, and milestone/social reels
  if (AD_OR_PROMO_RX.test(combinedAll)) {
    return {
      allowed: false,
      classification: "advertisement",
      confidence: "high",
      reason: "Promotional recording, app ad, event announcement, or corporate ident audio",
    };
  }

  if (MILESTONE_OR_SOCIAL_REEL_RX.test(title)) {
    return {
      allowed: false,
      classification: "speech",
      confidence: "high",
      reason: "Social media reel, milestone announcement, or non-musical greeting clip",
    };
  }

  // 3. Multi-day Katha / Discourse / Pravachan sessions (e.g. "Day - 4", "Day - 6", "Day - 7")
  if (MULTI_DAY_SESSION_RX.test(title)) {
    return {
      allowed: false,
      classification: "katha",
      confidence: "high",
      reason: "Multi-day Katha/discourse session recording",
    };
  }

  // 4. Genuine music allowlist for tricky song titles ("Winning Speech", "Needhe Katha", "Big Scene", "Hum Katha Sunate")
  if (GENUINE_MUSIC_ALLOWLIST_RX.test(title)) {
    const isBhajan =
      Boolean(options?.isBhaktiCollection) ||
      /\b(devotional|bhajan|bhakti)\b/i.test(genre) ||
      /hum\s+katha\s+sun(?:a|aa)te|hanuman\s+amritwani/i.test(title);
    return {
      allowed: true,
      classification: isBhajan ? "bhajan" : "music",
      confidence: "high",
    };
  }

  // 5. Reject Katha, Bhagwat Katha, Ram Katha, Pravachan, Updesh, Satsang discourse
  if (KATHA_OR_SESSION_RX.test(combinedTitleAlbum)) {
    return {
      allowed: false,
      classification: "katha",
      confidence: "high",
      reason: "Katha, pravachan, or religious discourse recording",
    };
  }

  // 6. Reject podcasts, interviews, live chats, talk shows (allow Coke Studio / I-Popstar music albums with "Episode")
  const isMusicShowAlbum = /\b(coke\s+studio|i-?popstar|mtv\s+unplugged|soundtrack)\b/i.test(album);
  if (
    PODCAST_OR_CHAT_RX.test(combinedTitleAlbum) ||
    /\b(podcast|podcasts|talk[\s-]?show|interview)\b/i.test(genre) ||
    (!isMusicShowAlbum && /\b(ep\.?\s*\d+|episode\s*\d+)\b/i.test(title))
  ) {
    return {
      allowed: false,
      classification: "podcast",
      confidence: "high",
      reason: "Podcast, interview, or conversational recording",
    };
  }

  // 7. Reject speeches, news, lectures, sermons, commentary, audiobooks
  if (
    SPEECH_OR_NEWS_RX.test(combinedTitleAlbum) ||
    /\b(spoken[\s-]?word|audiobook|news|comedy|stand[\s-]?up|lecture|sermon|education|documentary)\b/i.test(genre)
  ) {
    return {
      allowed: false,
      classification: "speech",
      confidence: "high",
      reason: "Speech, news, lecture, sermon, or spoken-word content",
    };
  }

  // 8. Reject movie dialogues, action scenes, trailers, teasers, skits, karaoke, ritual event recordings
  if (
    DIALOGUE_OR_NON_SONG_RX.test(combinedTitleAlbum) ||
    /\bbacking[\s-]+business\b/i.test(artist)
  ) {
    return {
      allowed: false,
      classification: "other_non_music",
      confidence: "high",
      reason: "Dialogue, movie scene, trailer, teaser, skit, karaoke, or event recording",
    };
  }

  // 9. Inside Bhakti collection, reject non-devotional foreign rock/pop/anime/vlog/gaming pollution
  if (
    options?.isBhaktiCollection &&
    NON_DEVOTIONAL_BHAKTI_POLLUTION_RX.test(combinedAll)
  ) {
    return {
      allowed: false,
      classification: "other_non_music",
      confidence: "high",
      reason: "Non-devotional or non-musical clip erroneously indexed in Bhakti catalog",
    };
  }

  // 10. Reject ultra-short non-preview non-musical clips (< 45s) unless clearly verified preview
  const isPreview = input.playbackType === "preview";
  if (!isPreview && durSec > 0 && durSec < 45) {
    return {
      allowed: false,
      classification: "pending_review",
      confidence: "low",
      reason: `Clip too short (${durSec}s) to confirm full musical composition`,
    };
  }

  // 11. Flag very long Katha/discourse-style recordings (> 45 min) inside devotional context unless clearly musical chanting/bhajan/kirtan/stotra/sahasranamam/chalisa
  if (
    options?.isBhaktiCollection &&
    durSec > 2700 &&
    !/\b(bhajan|kirtan|sankirtan|sahasranamam|sahasranama|chalisa|stotra|stotram|mantra|aarti|arti|dhun|om\s*namah|amritwani|vandana|nonstop|jukebox)\b/i.test(
      title
    )
  ) {
    return {
      allowed: false,
      classification: "pending_review",
      confidence: "medium",
      reason: `Long devotional recording (${Math.round(durSec / 60)}m) requires manual verification as music vs discourse`,
    };
  }

  // 12. Classify allowed genuine musical content
  if (
    Boolean(options?.isBhaktiCollection) ||
    /\b(devotional|bhajan|bhakti)\b/i.test(genre) ||
    DEVOTIONAL_MUSIC_RX.test(title)
  ) {
    return {
      allowed: true,
      classification: "bhajan",
      confidence: "high",
    };
  }

  if (INSTRUMENTAL_GENRE_RX.test(genre)) {
    return {
      allowed: true,
      classification: "instrumental",
      confidence: "high",
    };
  }

  return {
    allowed: true,
    classification: "music",
    confidence: "high",
  };
}

export function isAllowedMusicTrack(
  input: ContentVerificationInput,
  options?: { isBhaktiCollection?: boolean }
): boolean {
  return classifyMusicContent(input, options).allowed;
}
