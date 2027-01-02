import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { SongDTO } from "../providers/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type MoodId =
  | "party"
  | "chill"
  | "romantic"
  | "sad"
  | "devotional"
  | "workout"
  | "focus"
  | "happy"
  | "travel"
  | "motivation"
  | "relax"
  | "trending"
  | "retro"
  | "dance"
  | "punjabi"
  | "bollywood"
  | "heartbreak"
  | "classical"
  | "indie"
  | "haryanvi"
  | "bhojpuri"
  | "english"
  | "sufi"
  | "lofi"
  | "energetic"
  | "peaceful"
  | "bhajan";

export interface MoodClassification {
  primaryMood: MoodId;
  moodTags: MoodId[];
  moodScores: Partial<Record<MoodId, number>>;
  energyScore: number;
  energyTier: "calm" | "medium" | "high";
  bpm: number | null;
  moodConfidence: number;
  classificationSignals: string[];
  isDevotional: boolean;
  /** Suggested corrected genre ONLY when the stored genre is demonstrably mis-stamped */
  correctedGenre?: string;
}

interface CachedAudioMeta {
  bpm?: number | null;
  estimatedTempoBpm?: number | null;
  energyScore?: number | null;
  danceabilityScore?: number | null;
  styleCluster?: string | null;
  confidence?: string | null;
}

interface CachedLyricMeta {
  plainText?: string;
  syncedLines?: Array<{ text?: string }>;
}

let audioCacheLoaded = false;
let audioCacheById = new Map<string, CachedAudioMeta>();
let lyricCacheLoaded = false;
let lyricTextById = new Map<string, string>();

function loadAudioCacheOnce(): Map<string, CachedAudioMeta> {
  if (audioCacheLoaded) return audioCacheById;
  audioCacheLoaded = true;
  try {
    const p = path.resolve(__dirname, "../data/songAnalysisCache.json");
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, CachedAudioMeta>;
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) {
          if (v && typeof v === "object") audioCacheById.set(k, v);
        }
      }
    }
  } catch {
    // non-fatal
  }
  return audioCacheById;
}

function loadLyricsCacheOnce(): Map<string, string> {
  if (lyricCacheLoaded) return lyricTextById;
  lyricCacheLoaded = true;
  try {
    const p = path.resolve(__dirname, "../data/lyricsCache.json");
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, CachedLyricMeta>;
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) {
          if (!v || typeof v !== "object") continue;
          const plain = typeof v.plainText === "string" ? v.plainText : "";
          const synced = Array.isArray(v.syncedLines)
            ? v.syncedLines.map((l) => l?.text || "").join(" ")
            : "";
          const combined = `${plain} ${synced}`.trim().slice(0, 1200).toLowerCase();
          if (combined) lyricTextById.set(k, combined);
        }
      }
    }
  } catch {
    // non-fatal
  }
  return lyricTextById;
}

function parseYear(song: Partial<SongDTO>): number {
  const y = Number(String(song.releaseYear || song.releaseDate || "").slice(0, 4));
  return Number.isFinite(y) && y >= 1940 && y <= 2030 ? y : 0;
}

function cleanTitleText(raw?: string): string {
  return (raw || "")
    .toLowerCase()
    .replace(/\b(official|music|video|full|song|audio|hd|4k|8k|lyric|lyrics|lyrical|t-series|saregama|zee music|yrf|sony music|tips|ultra|shemaroo|bhakti sagar|ft\.?|feat\.?|prod\.?|8k video|mv|visualizer)\b/g, " ")
    .replace(/[|•·–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ============================================================
// CURATED MULTI-SIGNAL PATTERN SETS (strict, low false-positive)
// ============================================================

// Explicit devotional indicators in title / album / deity / channel (never just "Ram" inside "Drama" or "Program")
const DEVOTIONAL_TITLE_OR_ALBUM_RE =
  /\b(bhajan|bhakti|aarti|arti|chalisa|mantra|stotra|stotram|ashtak|ashtakam|kirtan|sankirtan|shloka|sloka|vandana|amritvani|suprabhatam|chaurasi|mahima|satsang|namah|namo|gurbani|shabad|japji|chaupai|sundarkand|hanuman|mahadev|bholenath|bhole|shiva?|shivay|mahakal|rudra|tandav|kanwaria|kawariya|krishna|kanha|govind|gopal|radhe|radha|shyam|khatu|sanware|saanware|murli|bansuri|vrindavan|barsana|banke bihari|narayan|vishnu|hari|lakshmi|saraswati|durga|navdurga|navratri|vaishno|bhavani|kali|sherawali|ambe|mata rani|devi|maa |ganesh|ganpati|bappa|vignaharta|sai baba|sai ram|shirdi|ramayan|ramcharitmanas|ayodhya|raghupati|siya ram|sita ram|jai shree|jai shri|hare krishna|om jai|om namah|ekadashi|dattatreya|balaji|tirupati|salasar|mehndipur|geeta|gita|sanatan|prabhu(?!\s*deva)|bhagwan|ishwar|baba ji|guru nanak|waheguru|maula wa sallim|braj ras|barsana mila|radhika dulari)\b/i;

const DEVOTIONAL_DEVANAGARI_RE =
  /(भजन|आरती|चालीसा|मंत्र|स्तोत्र|कीर्तन|संकीर्तन|कृष्ण|राधे|राधा|श्याम|खाटू|शिव|महादेव|भोले|भोलेनाथ|हनुमान|बजरंग|बालाजी|राम|सीता|दुर्गा|नवदुर्गा|माता|माँ|गणेश|गणपति|विष्णु|नारायण|लक्ष्मी|सरस्वती|साईं|सांई|साई|सत्संग|गुरु|प्रभु|भगवान|ओम|ॐ|अष्टक|वंदना|अमृतवाणी|एकादशी|वृंदावन|बरसाना|अयोध्या|काशी|महाकाल|जय\s*श्री|हर\s*हर|गंगा|जमुना|यमुना)/;

const DEVOTIONAL_ARTIST_HINT_RE =
  /\b(indresh upadhyay|jaya kishori|anup jalota|hansraj raghuwanshi|kanhaiya mittal|aniruddhacharya|premanand|chitra vichitra|pujya rajan|devkinandan thakur|hari om sharan|lakhbir singh|narendra chanchal|sanjay mittal|devi chitralekha|prem bhushan|vinod agarwal|kumar vishu|rasraj ji|agam aggarwal|t-series bhakti|saregama bhakti|bhai joginder|bhai harjinder|maithili thakur|anuradha paudwal)\b/i;

// Known non-devotional mainstream Bollywood film / pop tracks that were accidentally stamped Devotional
const NON_DEVOTIONAL_KNOWN_FALSE_POSITIVES_RE =
  /\b(laapataa ladies|pati patni aur woh|dheeme dheeme|sajni|we need love|raja ka chora)\b/i;

const DEVOTIONAL_SECULAR_TITLE_BLOCK_RE =
  /\b(party|disco|club|item|bikini|liquor|daaru|daru|sharab|peg|shot|thumka|baby doll|chammak|sexy|hot|hookah|club mix|twerk|bhangra night|date night|lip lock|breakup)\b/i;

const DEVOTIONAL_ENERGETIC_RE =
  /\b(dj\s*mix|dj\s*par|desi\s*dj|rap\s*song|rap\s*version|fast and energetic|nache kanwaria|bhola bhi nachega|tandav|tandava|garba|dandiya|dhol)\b/i;

// Strong Sad / Heartbreak signals (no bare "dard" without guarding against "dard-e-disco", no artist-only matching!)
const SAD_STRONG_TITLE_RE =
  /\b(sad\s*(song|version|ballad|reprise|mix|bollywood)?|heartbreak|heart\s*broken|broken\s*(heart|dreams?)|dard\s*[-–]?\s*(dil|e\s*dil|bhara|ka|hai|mein|de)|haaye\s*dard|judai|judaa|tanhai|tanha|bewafa|bewafai|nafrat|bedardeya|aansu|ansoo|ashq|rona|roya|ro\s*raha|alvida|tadap|ghum|gham|ghamgeen|khoya|kho\s*gaya|bichhad|bicchad|chhod\s*ke|chhod\s*gaya|chhod\s*gayi|dhoka|dhokha|toota|toote|toot\s*gaya|bikhar|bikhra|adhura|adhuri|hamari\s*adhuri|channa\s*mereya|agar\s*tum\s*saath|tujhe\s*bhula|khairiyat|humdard|bhula\s*dena|phir\s*bhi\s*tumko|main\s*dhoondne|pachtaoge|thukra\s*ke|bekhayali|tujhe\s*kitna\s*chahne|dil\s*de\s*diya|dil\s*tod|dil\s*ko\s*karaar\s*nahi|tera\s*yaar\s*hoon\s*main|phir\s*le\s*aya|ae\s*dil\s*hai\s*mushkil|aaoge\s*jab\s*tum|abhi\s*mujh\s*mein|faasla|faasle|jaane\s*de|intezar|intezaar|pyar\s*majboor|kuchh\s*na\s*kaho\s*\(sad\)|kaho\s*na\s*pyar\s*hai\s*\(sad\)|yaad\s*aati|yaad\s*teri|yaad\s*aa\s*raha|bhool\s*ja|bichde|judaai|majboor|majboori|saza|dard\s*se|someone\s*like\s*you|drivers\s*license|let\s*her\s*go|all\s*too\s*well|grief|lonely|alone|miss\s*you|tears|crying|goodbye|hurt\s*me|empty|hollow|regret|faded\s*away|sad\s*robot)\b/i;

const SAD_DEVANAGARI_RE =
  /(दर्द|जुदाई|तन्हाई|बेवफा|बेवफाई|आंसू|अश्क़|अलविदा|नफ़रत|नफरत|धोखा|टूटा|टूट|अधूरा|अधूरी|रोया|रोना|बिछड़|उदास|याद\s*तेरी|तड़प|गम|ग़म|मजबूर)/;

const SAD_KNOWN_TITLES_RE =
  /\b(kabira|naina|kalank\s*title|shayad\s*sad|zara\s*zara\s*sad|lo\s*aayi\s*barsaat|kaun\s*tujhe|sanam\s*re|tu\s*jaane\s*na|tum\s*saath\s*ho|pal\s*pal\s*dil\s*ke\s*paas\s*sad|juda\s*hoke\s*bhi|toh\s*phir\s*aao|beete\s*lamhein|tere\s*bin\s*nahi\s*laage|maula\s*mere\s*maula|rasiya\s*reprise|laal\s*ishq|aye\s*khuda|kyon|humnava|humnava\s*mere|samjhawan|duniyaa\s*sad|lut\s*gaye|barish\s*ban\s*jaana|tum\s*hi\s*aana|marjaavaan|thodi\s*jagah|ve\s*kamleya|soch\s*na\s*sake\s*sad|baatein\s*ye\s*kabhi\s*na|tu\s*har\s*lamha|khamoshiyan|muskurane|sunn\s*raha\s*hai|milne\s*hai\s*mujhse|bhula\s*dunga|baari|kaisi\s*tanhai)\b/i;

// Exclude tracks whose title clearly signals party/disco/dance/celebration from ever entering Sad
const SAD_EXCLUSION_RE =
  /\b(dard\s*-?\s*e\s*-?\s*disco|party\s*(mix|all\s*night|anthem|song|time|mode|hit)|disco|club\s*(mix|anthem|banger)|dance\s*(floor|number|hit|party|mix|pe\s*chance)|bhangra|item\s*(song|number)|dj\s*(mix|remix|wale|night)|wedding|shaadi|sangeet|baraat|thumka|hook\s*step|nachde|naach|chammak\s*challo|sheela\s*ki|munni\s*badnaam|chikni\s*chameli|kamariya|garmi|o\s*saki|dilbar|muqabla|lungi\s*dance|baby\s*doll|kala\s*chashma|kar\s*gayi\s*chull|london\s*thumakda|gallan\s*goodiyaan|badtameez\s*dil|nashe\s*si|aankh\s*marey|ghungroo|saturday\s*saturday|abhi\s*toh\s*party|bom\s*diggy|dilliwaali|tauba\s*tauba|aaj\s*ki\s*raat|bijlee|illegal\s*weapon|jugnu|dil\s*chori|boom\s*boom|gym|workout|beast\s*mode|cardio|happy\s*birthday|celebration|festival|masti|daaru|sharab|vodka|tequila|peg|swig|swag|twerk)\b/i;

const SAD_LYRICS_RE =
  /\b(tears|crying|broken heart|heartbreak|goodbye|miss you|without you|left me|alone|lonely|pain|dard|judai|tanhai|bewafa|aansu|alvida|tadap|toota|adhura|khoya|bichhad|ro raha|roya|chhod diya|dhoka|gham|tanha)\b/gi;

// Strong Party / Dance signals (explicitly separated!)
const PARTY_STRONG_TITLE_RE =
  /\b(party|disco|club|nightclub|afterparty|rave|dj\s*wale|dj\s*mix|party\s*mix|party\s*all\s*night|abhi\s*toh\s*party|saturday\s*saturday|daaru|daru|sharab|vodka|tequila|champagne|peg|whisky|whiskey|patiala\s*peg|chull|kar\s*gayi\s*chull|kala\s*chashma|london\s*thumakda|gallan\s*goodiyaan|badtameez\s*dil|dilliwaali|aankh\s*marey|ghungroo|nashe\s*si|bom\s*diggy|dil\s*chori|lungi\s*dance|baby\s*doll|chammak\s*challo|munni\s*badnaam|sheela\s*ki|chikni\s*chameli|kamariya|garmi|o\s*saki|dilbar|muqabla|illegal\s*weapon|jugnu|tauba\s*tauba|aaj\s*ki\s*raat|bijlee|proper\s*patola|high\s*heels|kaala\s*jaadu|makhna|sauda\s*khara|tareefan|coca\s*cola|genda\s*phool|pani\s*pani|paani\s*paani|haaye\s*garmi|first\s*class|hookah\s*bar|batameez|desi\s*girl|desi\s*boyz|subha\s*hone\s*na\s*de|let\s*s\s*nacho|lets\s*nacho|nachde\s*ne\s*saare|senorita|baraat|sangeet|bhangra|shava\s*shava|bole\s*chudiyan|boom\s*boom|dard\s*-?\s*e\s*-?\s*disco|the\s*humma\s*song|humma\s*humma|party\s*rock|uptown\s*funk|levitating|blinding\s*lights|titanium|turn\s*down\s*for\s*what|starboy|party\s*in\s*the\s*usa|sweat|hype|banger|turnt|masti|dhamaka|dhamaal|swag|balle\s*balle|o\s*ho\s*ho|gur\s*naal|laung\s*da\s*lashkara|tu\s*cheez\s*badi|jumma\s*chumma|ole\s*ole|tan\s*tana\s*tan|chaiyya\s*chaiyya|kaho\s*na\s*pyaar\s*hai\s*dance|koi\s*mil\s*gaya|crazy\s*kiya\s*re|dhoom\s*machale|desrangeela|mauja\s*hi\s*mauja|twist|nagada\s*sang|malhari|khalibali|tattad|gandi\s*baat|jumme\s*ki\s*raat|chittiyaan\s*kalaiyaan|bang\s*bang|tu\s*meri|balma|fevicol\s*se|chokra\s*jawan|laila\s*main\s*laila|raat\s*ka\s*nasha|it\s*s\s*the\s*time\s*to\s*disco|time\s*to\s*disco|where\s*s\s*the\s*party|rock\s*the\s*party|breakup\s*song|the\s*breakup\s*song|brown\s*munde|excuses|softly|kaun\s*nachdi|banno|cutiepie|sweety\s*tera|ban\s*ja\s*rani|suit\s*suit|lahore|high\s*rated\s*gabru|morni\s*banke|saddi\s*gali|rum\s*whisky|tamanche\s*pe|sooraj\s*dooba|blue\s*eyes|brown\s*rang|dope\s*shope|angreji\s*beat|lungi|shaky|dheeme\s*dheeme\s*2\.0|tumhi\s*ho\s*bandhu|ishq\s*di\s*gali\s*vich|no\s*entry|guli\s*mata|what\s*jhumka|jhoome\s*jo\s*pathaan|besharam\s*rang|naatu\s*naatu|nattu\s*nattu|pushpa|oo\s*antava|srivalli\s*remix|saami\s*saami|taki\s*taki|lean\s*on|despacito|macarena|gangnam|one\s*kiss|dont\s*stop\s*the\s*music|we\s*found\s*love|dj\s*got\s*us|club\s*can\s*t\s*handle)\b/i;

const DANCE_STRONG_TITLE_RE =
  /\b(dance|nach|naach|nacho|nachle|nachde|nachdi|nachna|thumka|thumakda|jhumka|hook\s*step|floor|groove|groovy|disco|club|bhangra|garba|dandiya|dhol|ghungroo|chammak\s*challo|muqabla|garmi|dilbar|o\s*saki|kamariya|kala\s*chashma|kar\s*gayi\s*chull|badtameez|aankh\s*marey|tauba\s*tauba|aaj\s*ki\s*raat|naatu\s*naatu|nattu\s*nattu|oo\s*antava|dhoom\s*machale|crazy\s*kiya\s*re|sheela\s*ki|munni\s*badnaam|chikni\s*chameli|baby\s*doll|lungi\s*dance|bom\s*diggy|nashe\s*si|gallan\s*goodiyaan|saturday|remix|edm|house|techno|electro|dubstep|shuffle|step\s*up|boogie|funk|salsa|disco\s*deewane|it\s*s\s*the\s*time\s*to\s*disco|the\s*humma\s*song|humma\s*humma|what\s*jhumka|jhoome\s*jo\s*pathaan|besharam\s*rang|chaiyya\s*chaiyya|mauja\s*hi\s*mauja|twist|bang\s*bang|first\s*class|chittiyaan\s*kalaiyaan|fevicol|genda\s*phool|coca\s*cola|morni\s*banke|proper\s*patola|high\s*heels|dheeme\s*dheeme\s*2\.0|makhna|sauda\s*khara|tareefan|levitating|blinding\s*lights|uptown\s*funk|one\s*kiss|titanium|gangnam|taki\s*taki|despacito)\b/i;

const PARTY_DANCE_EXCLUSION_RE =
  /\b(sad\s*(song|version|reprise)|heartbreak|bewafa|judai|tanhai|alvida|tadap|aansu|ashq|lofi|lo-fi|slowed|reverb|unplugged|acoustic\s*version|sleep|meditation|lullaby|study\s*music|calm|ambient|piano\s*cover|instrumental\s*flute|khairiyat|humdard|channa\s*mereya|agar\s*tum\s*saath|hamari\s*adhuri|pachtaoge|bekhayali|bhula\s*dena|dard\s*bhara|dard\s*ka)\b/i;

// Strong Romantic signals (multi-word & genuine love ballad phrases — NO bare "dil", "tere", "mera", "jaan")
const ROMANTIC_STRONG_TITLE_RE =
  /\b(romantic|love\s*song|love\s*story|love\s*anthem|love\s*ballad|ishq|pyar|pyaar|mohabbat|aashiqui|sanam|maahi|mehboob|dilruba|humdum|hamsafar|humsafar|saathi|sajna|sajni|dhadkan|khwab|khwaab|chaahat|chahat|deewana|deewangi|junoon|tum\s*hi\s*ho|kesariya|raataan\s*lambiyan|apna\s*bana\s*le|shayad|zaalima|tere\s*sang\s*yaara|tera\s*ban\s*jaunga|pehle\s*bhi\s*main|tera\s*fitoor|pehli\s*nazar|mere\s*bina|ve\s*maahi|jeena\s*jeena|hawayein|gerua|tum\s*se\s*hi|tum\s*mile|raabta|tujh\s*mein\s*rab|pashmina|ennavale|tere\s*liye|suraj\s*hua\s*maddham|tujhe\s*dekha\s*to|pehla\s*nasha|janam\s*janam|pal\s*pal\s*dil\s*ke\s*paas|o\s*maahi|satranga|heeriye|chaleya|arre\s*palkon|tu\s*hi\s*mera|tera\s*hone\s*laga|be\s*intehaan|jeene\s*laga\s*hoon|tu\s*hi\s*haqeeqat|labon\s*ko|zara\s*sa|dil\s*ibadat|ajab\s*si|main\s*agar\s*kahoon|khuda\s*jaane|tere\s*naina|bol\s*na\s*halke|saathiya|hum\s*tum|chura\s*liya|lag\s*ja\s*gale|ek\s*ladki\s*ko\s*dekha|chand\s*sifarish|bahara|te\s*amo|hosanna|kabhi\s*jo\s*baadal|mast\s*magan|itni\s*si\s*baat|en\s*sona|enna\s*sona|dil\s*diyan\s*gallan|tujhe\s*kitna\s*chahein|kaun\s*tujhe|sanam\s*re|duniyaa|ve\s*kamleya|soch\s*na\s*sake|ishq\s*mubarak|ishq\s*mera|ishq\s*wala\s*love|tere\s*ishq\s*mein|mere\s*haath\s*mein|subhanallah|ilahi\s*love|baatein\s*ye|tera\s*yaar|jab\s*tak|naino\s*ne\s*baandhi|ik\s*vaari\s*aa|jab\s*se\s*tere\s*naina|kuch\s*kuch\s*hota\s*hai|kal\s*ho\s*naa\s*ho|dil\s*to\s*pagal\s*hai|perfect|thinking\s*out\s*loud|all\s*of\s*me|until\s*i\s*found\s*you|lover|love\s*me\s*like\s*you\s*do|senorita\s*love|can\s*t\s*help\s*falling|thousand\s*years|i\s*love\s*you|my\s*heart\s*will\s*go\s*on|just\s*the\s*way\s*you\s*are|birds\s*of\s*a\s*feather|yellow)\b/i;

const ROMANTIC_EXCLUSION_RE =
  /\b(sad\s*(version|song|reprise)|heartbreak|broken\s*heart|bewafa|bewafai|nafrat|bedardeya|judai|tanhai|alvida|dhoka|dhokha|dard\s*(bhara|ka|e\s*dil|de|hai|nahin|nahi)|haaye\s*dard|pachtaoge|thukra\s*ke|bhula\s*dena|breakup|party\s*(mix|all\s*night|anthem)|club\s*mix|item\s*song|boom\s*boom|dil\s*chori|badtameez\s*dil|dard\s*-?\s*e\s*-?\s*disco|sheela|munni|chikni|kamariya|garmi|lungi\s*dance|gym|workout|beast\s*mode|rap\s*battle|diss\s*track|tumhi\s*ho\s*bandhu|ishq\s*di\s*gali\s*vich|no\s*entry|lofi\s*chill\s*mix)\b/i;

// Strong Workout signals (physical training / gym / high BPM / aggressive electronic/hip-hop beats)
const WORKOUT_STRONG_TITLE_RE =
  /\b(workout|gym|fitness|training|cardio|running|sprint|jog|crossfit|hiit|lift|lifting|weights|pump\s*it|pump\s*up|beast\s*mode|beast|adrenaline|high\s*energy|power\s*(mix|workout|beat|anthem|lifting)|hardstyle|phonk|trap|dubstep|drum\s*and\s*bass|dnb|bass\s*boosted|edm|electro\s*house|big\s*room|techno|hard\s*rock|metal|bhaag\s*milkha|zinda|brothers\s*anthem|get\s*ready\s*to\s*fight|sultan|dangal|malhari|khalibali|sher\s*aaya|apna\s*time\s*aayega|gully\s*boy|kar\s*har\s*maidaan|chak\s*de|aarambh|jabra|dhoom\s*machale|bang\s*bang|stronger|eye\s*of\s*the\s*tiger|lose\s*yourself|till\s*i\s*collapse|believer|thunder|radioactive|unstoppable|can\s*t\s*hold\s*us|remember\s*the\s*name|sicko\s*mode|humble|god\s*s\s*plan|fein|no\s*limit|295|levels|moose\s*drilla|the\s*last\s*ride|never\s*fold|elevated|still\s*rollin|we\s*rollin|cheques|ballin|hustle|grind|no\s*pain|never\s*give\s*up|champion|warrior|invincible|born\s*to\s*run|turbo|nitric|energy\s*beat|sport|athletic|stamina|motivation\s*beat|workout\s*beat)\b/i;

const WORKOUT_EXCLUSION_RE =
  /\b(lofi|lo-fi|chill|chillout|sleep|sleeping|ambient|calm|soft|soothing|relax|relaxing|meditation|yoga|spa|piano\s*solo|acoustic\s*ballad|sad\s*(song|version|robot|ballad)|heartbreak|broken|bewafa|judai|tanhai|alvida|tadap|aansu|lullaby|unplugged|love\s*of\s*my\s*life|love\s*you\s*anymore|love\s*will\s*come\s*back|for\s*your\s*love|ain\s*t\s*love|romantic\s*ballad|slowed|reverb|study\s*music)\b/i;

// Strong Motivation signals (inspirational / perseverance / overcoming odds)
const MOTIVATION_STRONG_TITLE_RE =
  /\b(motivation|motivational|inspire|inspirational|zinda|lakshya|aashayein|chak\s*de|kar\s*har\s*maidaan|apna\s*time\s*aayega|bhaag\s*milkha|dangal|sultan|brothers\s*anthem|get\s*ready\s*to\s*fight|sher\s*aaya|manja|udaan|kholo\s*kholo|roobaroo|phir\s*se\s*ud\s*chala|jeet|jeetna|hausla|himmat|manzil|sapne|udaan|junoon|josh|aarambh|kadam|koshish|parinda|zindagi\s*aa\s*raha\s*hoon|allah\s*ke\s*bande|yun\s*hi\s*chala\s*chal|aashayen|give\s*me\s*some\s*sunshine|hall\s*of\s*fame|unstoppable|stronger|eye\s*of\s*the\s*tiger|believer|fight\s*song|rise\s*up|roar|firework|thunder|whatever\s*it\s*takes|centuries|remember\s*the\s*name|lose\s*yourself|till\s*i\s*collapse|never\s*give\s*up|champion|victor|victory|triumph|warrior|conquer|dreamer|believe|stand\s*up|glory|power\s*of|dream\s*big|keep\s*going|winning|success|hustle)\b/i;

// Strong Happy / Feel-good signals (genuinely joyful, celebratory, sunny — NO bare "love"!)
const HAPPY_STRONG_TITLE_RE =
  /\b(happy|happiness|joy|joyful|cheerful|sunny|sunshine|smile|smiling|laugh|laughter|good\s*vibes|feel\s*good|celebrate|celebration|bright|brighter|beautiful\s*day|best\s*day|summer\s*vibe|fun\s*time|masti|khushiya|khushiyan|khushiyon|muskurana|muskura|haste|hasna|jashn|balle\s*balle|mauja\s*hi\s*mauja|gallan\s*goodiyaan|london\s*thumakda|kar\s*gayi\s*chull|nashe\s*si|badtameez\s*dil|dilliwaali|nachde\s*ne\s*saare|senorita|ilahi|matargashti|balam\s*pichkari|dil\s*chahta\s*hai|sooraj\s*dooba|buddhu\s*sa\s*mann|cutiepie|sweety\s*tera|love\s*you\s*zindagi|galti\s*se\s*mistake|morni\s*banke|makhna|sauda\s*khara|tareefan|what\s*jhumka|param\s*sundari|raat\s*bhar|uptown\s*funk|can\s*t\s*stop\s*the\s*feeling|shake\s*it\s*off|good\s*as\s*hell|walking\s*on\s*sunshine|don\s*t\s*worry|be\s*happy|here\s*comes\s*the\s*sun|espresso|levitating|dynamite|sugar|roar|firework|best\s*life|good\s*life|holi|diwali\s*celebration|yaari|dosti|dost)\b/i;

const HAPPY_EXCLUSION_RE =
  /\b(sad|heartbreak|broken|dard|judai|tanhai|bewafa|nafrat|bedardeya|aansu|ashq|alvida|tadap|pachtaoge|thukra\s*ke|bekhayali|dhoka|dhokha|toota|adhura|khairiyat|humdard|channa\s*mereya|agar\s*tum\s*saath|hamari\s*adhuri|roya|rona|depressed|lonely|cry|crying|funeral|grief|pain|hurt|dark|nightmare|angry|rage)\b/i;

// Strong Chill / LoFi / Focus / Relax signals (strictly distinct!)
const LOFI_STRONG_TITLE_RE =
  /\b(lofi|lo-fi|chillhop|slowed\s*(\+|and|&)?\s*reverb|reverb|dusty\s*beats|vinyl\s*chill|lofi\s*remix|lofi\s*flip|lofi\s*version|lofi\s*beats|study\s*beats|late\s*night\s*lofi|rain\s*lofi)\b/i;

const FOCUS_STRONG_TITLE_RE =
  /\b(focus|study|studying|concentration|deep\s*work|coding|reading|productivity|instrumental|piano\s*solo|solo\s*piano|flute\s*instrumental|sitar\s*instrumental|bansuri|santoor|sarod|violin\s*solo|cello|classical\s*guitar|acoustic\s*guitar|ambient|drone|binaural|alpha\s*waves|theta\s*waves|brown\s*noise|minimalist|soundscape|wordless|no\s*vocals|raga|rag\s|alap)\b/i;

const CHILL_STRONG_TITLE_RE =
  /\b(chill|chillout|chilling|laid[\s-]*back|mellow|easy\s*listening|downtempo|acoustic|unplugged|stripped|soft\s*pop|soft\s*rock|indie\s*pop|dream\s*pop|bedroom\s*pop|late\s*night|midnight\s*vibe|sunset\s*vibe|sunday\s*morning|coffee\s*shop|cafe|breeze|vibe|grooves?|smooth|velvet|sukoon|shaam|raat\s*ka|baarish|barsaat|monsoon|cozy|floating|float|daydream|lofi|lo-fi|slowed|reverb|sufi\s*acoustic|kasoor|kho\s*gaye\s*hum|baarishein|cold\s*mess|gul|husn|jo\s*tum\s*mere\s*ho|choo\s*lo|aaoge\s*tum\s*kabhi|alag\s*aasman|waqt\s*ki\s*baatein|udaarian|co2|cinnamon\s*girl|apocalypse|space\s*song|sweaters|golden\s*hour)\b/i;

const RELAX_STRONG_TITLE_RE =
  /\b(relax|relaxing|relaxation|calm|calming|peaceful|peace|serene|serenity|tranquil|soothe|soothing|sleep|sleeping|deep\s*sleep|insomnia|lullaby|meditation|meditate|mindfulness|spa|massage|healing|stress\s*relief|unwind|gentle|soft\s*piano|soft\s*flute|nature\s*sounds|ocean\s*waves|forest|rain\s*sounds|sukoon|shaanti|shanti|aaram|neend|ambient|downtempo|healing\s*music|zen|yoga|pranayama|breathe)\b/i;

const CHILL_RELAX_FOCUS_EXCLUSION_RE =
  /\b(party\s*(mix|all\s*night|anthem)|disco|club\s*(mix|banger)|bhangra|item\s*(song|number)|dj\s*mix|workout|gym|beast\s*mode|cardio|hiit|crossfit|hardstyle|phonk|dubstep|heavy\s*metal|death\s*metal|screamo|diss\s*track|rap\s*battle|daaru|sharab|vodka|tequila|twerk|garmi|munni|sheela|chikni|kamariya|lungi\s*dance|naatu\s*naatu|dhoom\s*machale|malhari|khalibali)\b/i;

// Strong Travel / Road Trip signals
const TRAVEL_STRONG_TITLE_RE =
  /\b(travel|travelling|road\s*trip|roadtrip|highway|drive|long\s*drive|night\s*drive|cruising|cruise|safari|safar|safarnama|journey|voyage|wanderlust|explore|adventure|mountain|hills|valley|pahad|beach|coast|sea|ocean|sunset|sunrise|fly|flying|wings|open\s*road|horizon|nomad|freedom|bike\s*ride|car\s*music|window\s*seat|ilahi|patakha\s*guddi|hairat|khwabon\s*ke\s*parindey|sooraj\s*dooba|dil\s*chahta\s*hai|matargashti|phir\s*se\s*ud\s*chala|yun\s*hi\s*chala\s*chal|aao\s*milo\s*chalen|suhana\s*safar|musafir|banjara|banjaara|awara|awaara|zindagi\s*ek\s*safar|hai\s*apna\s*dil\s*to\s*awara|ye\s*dosti|raaste|rasta|manzil|dooriyan|hawaon|safar\s*ka\s*saathi|chalein|chal\s*ghar|chale\s*aana|kahaan\s*hoon\s*main|life\s*is\s*a\s*highway|take\s*me\s*home|country\s*roads|on\s*the\s*road|sunflower|midnight\s*city|safe\s*and\s*sound|riptide|ho\s*hey|adventure\s*of\s*a\s*lifetime|pompeii|wake\s*me\s*up|runaway|roam|wandering|breeze|coastal|weekend\s*drive|kashmir\s*main\s*tu\s*kanyakumari)\b/i;

const TRAVEL_EXCLUSION_RE =
  /\b(sad\s*(song|version|reprise)|heartbreak|bewafa|nafrat|bedardeya|aansu|alvida\s*sad|tadap|pachtaoge|thukra\s*ke|sleep\s*music|deep\s*sleep|lullaby|insomnia|white\s*noise|brown\s*noise|workout\s*beat|hiit|crossfit|heavy\s*metal|funeral|grief)\b/i;

// Regional / Style / Heritage signals
const PUNJABI_RE =
  /\b(punjabi|diljit dosanjh|ap dhillon|karan aujla|sidhu moose|shubh|gurdas maan|ammy virk|satinder sartaaj|guru randhawa|hardy sandhu|harrdy sandhu|jass manak|bohemia|gippy grewal|parmish verma|nimrat khaira|sunanda sharma|babbu maan|garry sandhu|talwiinder|harnoor|prem dhillon|jatt|bhangra|gabru|patiala|chitta|kudi|munde|mutiyaar|pind|sardari)\b/i;
const HARYANVI_RE =
  /\b(haryanvi|sapna choudhary|masoom sharma|renuka panwar|khasa aala chahar|gulzaar chhaniwala|pranjal dahiya|diler kharkiya|kp kundu|ndee kundu|raju punjabi|sumit goswami|kd desi rock|ajay hooda|amit saini rohtakiya|mohit sharma|bintu pabra|rammehar mehla|manisha sharma|vicky kajla|52 gaj)\b/i;
const BHOJPURI_RE =
  /\b(bhojpuri|pawan singh|khesari lal|nirahua|manoj tiwari|shilpi raj|akanksha dubey|neelkamal singh|pramod premi|arvind akela|kalpana patowary|ritesh pandey|gunjan singh|ankush raja|samar singh|antrasingh priyanka|gori tori|lollipop lagelu|lolipop)\b/i;
const SUFI_RE =
  /\b(sufi|qawwali|nusrat fateh|rahat fateh|kailash kher|maula|kun faya|khwaja|bulleh shah|teri deewani|allah ke bande|saiyyan|dama dam|chaap tilak|sanson ki mala|ishq sufi|fakira|darvesh|abida parveen|wadali|hans raj hans)\b/i;
const INDIE_RE =
  /\b(indie|indian independent|prateek kuhad|anuv jain|when chai met toast|local train|ritviz|oaaff|zaeden|lucky ali|mitraz|aditya rikhari|bayaan|dikshant|telenor|lifafa|peter cat|nucleya|parekh|tapan raj|raghav meattle|jasleen royal|twin strings|sanam band|aghori muzic|taba chake)\b/i;
const CLASSICAL_RE =
  /\b(classical|hindustani|carnatic|raga|rag\s|sitar|flute|tabla|bansuri|santoor|sarod|shehnai|veena|mrudangam|zakir hussain|hariprasad|hari prasad|shivkumar sharma|ravi shankar|bismillah khan|bhimsen joshi|kishori amonkar|ghazal|thumri|dadra|khayal|jugalbandi|alap)\b/i;
const RETRO_ARTIST_RE =
  /\b(kishore kumar|lata mangeshkar|mohammed rafi|mohd\.? rafi|asha bhosle|mukesh|manna dey|hemant kumar|talat mahmood|geeta dutt|r\.?\s*d\.?\s*burman|s\.?\s*d\.?\s*burman|jagjit singh|mehdi hassan|ghulam ali|pankaj udhas|ilayaraja|kishore)\b/i;
const ENGLISH_ARTIST_RE =
  /\b(the weeknd|dua lipa|taylor swift|billie eilish|ed sheeran|bruno mars|coldplay|imagine dragons|justin bieber|ariana grande|drake|kendrick lamar|post malone|charlie puth|lana del rey|maroon 5|shawn mendes|linkin park|chainsmokers|alan walker|martin garrix|calvin harris|selena gomez|olivia rodrigo|harry styles|sabrina carpenter|adele|eminem|rihanna|beyonce|katy perry|lady gaga|sia|avicii|marshmello|david guetta|john legend|sam smith|doja cat|sza|travis scott|kanye west|onerepublic|arctic monkeys|tame impala|cigarettes after sex|frank ocean|michael jackson|queen|beatles|elton john|whitney houston|abba)\b/i;
const ENERGETIC_GENRE_RE =
  /\b(party|dance|edm|workout|fitness|electronic|house|techno|dubstep|rock|metal|hip-hop|hip hop|rap|trap|phonk|bhangra|pop dance)\b/i;

function isTrustedRetroOrClassic(song: Partial<SongDTO>, year: number, artistLower: string, genreLower: string): boolean {
  if (/retro|classic|oldies|golden era|70s|80s/i.test(genreLower)) return true;
  if (year > 0 && year < 1995) return true;
  if (RETRO_ARTIST_RE.test(artistLower)) return true;
  return false;
}

const classificationCache = new WeakMap<object, { key: string; result: MoodClassification }>();

function makeCacheKey(song: Partial<SongDTO>): string {
  return `${song.id || ""}|${song.title || ""}|${song.genre || ""}|${song.bpm || ""}|${song.energyScore || ""}|${song.bhaktiCategory || ""}|${song.releaseYear || ""}`;
}

export function classifyTrackMood(song: Partial<SongDTO> & { title?: string; artist?: string }): MoodClassification {
  if (song && typeof song === "object") {
    const k = makeCacheKey(song);
    const cached = classificationCache.get(song as object);
    if (cached && cached.key === k) return cached.result;
  }

  const signals: string[] = [];
  const rawTitle = (song.title || "").trim();
  const titleClean = cleanTitleText(rawTitle);
  const titleRawLower = rawTitle.toLowerCase();
  const albumLower = (song.album || "").toLowerCase();
  const artistLower = [song.artist, song.singer, ...(song.singers || []), ...(song.artists || [])]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const genreLower = (song.genre || "").toLowerCase();
  const langLower = (song.language || "").toLowerCase();
  const year = parseYear(song);
  const titleAndAlbum = `${titleClean} ${albumLower}`;
  const fullMetaText = `${titleClean} ${albumLower} ${artistLower}`;

  // Optional audio analysis signal (from track or cached DJ analysis)
  const cachedAudio = song.id ? loadAudioCacheOnce().get(song.id) : undefined;
  const bpmRaw =
    typeof song.bpm === "number" && song.bpm > 40 && song.bpm < 230
      ? song.bpm
      : typeof cachedAudio?.bpm === "number" && cachedAudio.bpm > 40 && cachedAudio.bpm < 230
      ? cachedAudio.bpm
      : typeof cachedAudio?.estimatedTempoBpm === "number" &&
        cachedAudio.estimatedTempoBpm > 40 &&
        cachedAudio.estimatedTempoBpm < 230
      ? cachedAudio.estimatedTempoBpm
      : null;
  const bpm = bpmRaw !== null ? Math.round(bpmRaw) : null;

  const explicitEnergy =
    typeof song.energyScore === "number" && Number.isFinite(song.energyScore)
      ? Math.max(0, Math.min(100, Math.round(song.energyScore)))
      : typeof cachedAudio?.energyScore === "number" && Number.isFinite(cachedAudio.energyScore)
      ? Math.max(0, Math.min(100, Math.round(cachedAudio.energyScore)))
      : null;
  const explicitDanceability =
    typeof song.danceabilityScore === "number" && Number.isFinite(song.danceabilityScore)
      ? Math.max(0, Math.min(100, Math.round(song.danceabilityScore)))
      : typeof cachedAudio?.danceabilityScore === "number" && Number.isFinite(cachedAudio.danceabilityScore)
      ? Math.max(0, Math.min(100, Math.round(cachedAudio.danceabilityScore)))
      : null;

  if (bpm !== null) signals.push(`bpm:${bpm}`);
  if (explicitEnergy !== null) signals.push(`energy:${explicitEnergy}`);

  // Optional lyrics signal (from track or cached lyrics)
  const cachedLyric = song.id ? loadLyricsCacheOnce().get(song.id) || "" : "";
  const lyricText = `${song.lyrics || ""} ${cachedLyric}`.trim().toLowerCase().slice(0, 1200);
  if (lyricText) signals.push("lyrics:present");

  // ------------------------------------------------------------
  // 1. DEVOTIONAL DETERMINATION (multi-signal — catches mislabeled mainstream songs like Sajni!)
  // ------------------------------------------------------------
  const hasExplicitBhaktiCat = Boolean(song.bhaktiCategory || song.deity || song.contentClassification === "bhajan");
  const hasDevTitleCue =
    DEVOTIONAL_TITLE_OR_ALBUM_RE.test(titleAndAlbum) || DEVOTIONAL_DEVANAGARI_RE.test(rawTitle);
  const hasDevArtistCue = DEVOTIONAL_ARTIST_HINT_RE.test(artistLower);
  const hasDevGenre = /\b(devotional|bhakti|bhajan|kirtan|gurbani|spiritual)\b/i.test(genreLower);
  const hasSecularTitleBlock = DEVOTIONAL_SECULAR_TITLE_BLOCK_RE.test(titleClean);
  const isKnownNonDevotional = NON_DEVOTIONAL_KNOWN_FALSE_POSITIVES_RE.test(`${titleRawLower} ${albumLower}`);

  let isDevotional = false;
  if (!isKnownNonDevotional && !hasSecularTitleBlock) {
    if (hasDevTitleCue) {
      isDevotional = true;
      signals.push("devotional:title_album");
    } else if (hasExplicitBhaktiCat && !/we need love|love song|romantic|party/i.test(titleClean)) {
      isDevotional = true;
      signals.push("devotional:bhakti_category");
    } else if (hasDevGenre && hasDevArtistCue) {
      isDevotional = true;
      signals.push("devotional:genre+artist");
    } else if (hasDevGenre && /\b(bhai |granth|sahib|stuti|chhand|doha|sabha|mandir|temple|shree|shri|jai |om |guru|nanak|bhole|kanha|ras |baba|radhika|barsana|vrindavan|mahakaal|sufi devotional|mantra|chant)\b/i.test(`${titleRawLower} ${albumLower} ${artistLower}`)) {
      isDevotional = true;
      signals.push("devotional:genre+strong_cue");
    } else if (hasDevArtistCue && !/\b(party|dance|club|item|romantic|sad|breakup|love)\b/i.test(titleClean)) {
      // Only allow artist hint if NOT a secular Bollywood hit
      if (!/\b(arijit|shreya|sonu nigam|alka yagnik|udit narayan|sukhwinder|jubin|darshan|b\.?\s*praak|diljit|satinder|masoom sharma|amit trivedi|neha kakkar|badshah|honey singh|kk|atif)\b/i.test(artistLower)) {
        isDevotional = true;
        signals.push("devotional:dedicated_bhakti_artist");
      }
    }
  }

  // Flag mis-stamped devotional genre (e.g., Sajni, Dheeme Dheeme, We Need Love)
  let correctedGenre: string | undefined;
  if (hasDevGenre && !isDevotional) {
    if (/\b(laapataa ladies|pati patni aur woh)\b/i.test(albumLower)) {
      correctedGenre = /\bdheeme dheeme 2\.0\b/i.test(titleRawLower) ? "Dance Bollywood" : "Bollywood";
    } else if (/\bwe need love\b/i.test(titleRawLower)) {
      correctedGenre = "Pop";
    } else {
      correctedGenre = /hindi|bollywood/i.test(langLower) ? "Bollywood" : /haryanvi/i.test(langLower) ? "Haryanvi" : "Pop";
    }
    signals.push(`genre_corrected:${song.genre}->${correctedGenre}`);
  }

  const scores: Partial<Record<MoodId, number>> = {};
  const addScore = (mood: MoodId, pts: number, reason: string) => {
    scores[mood] = (scores[mood] || 0) + pts;
    signals.push(`${mood}:+${pts}(${reason})`);
  };

  // Detect genre trustworthiness (dampen bulk-stamped YouTube genres when title contradicts)
  const genreIsSad = /\bsad\b|heartbreak/i.test(genreLower);
  const genreIsParty = /\bparty\b/i.test(genreLower);
  const genreIsDance = /\bdance\b|edm|disco|club/i.test(genreLower);
  const genreIsRomantic = /\bromantic\b/i.test(genreLower);
  const genreIsWorkout = /\bworkout\b|fitness/i.test(genreLower);
  const genreIsLofi = /\blofi\b|lo-fi/i.test(genreLower);
  const genreIsChill = /\bchill\b|ambient|downtempo/i.test(genreLower);
  const genreIsIndie = /\bindie\b|indian independent/i.test(genreLower);
  const genreIsClassical = /\bclassical\b|instrumental|raga/i.test(genreLower);
  const genreIsSufi = /\bsufi\b|qawwali/i.test(genreLower);
  const genreIsBollywood = /\bbollywood\b|soundtrack|90s|2000s|retro/i.test(genreLower);
  const genreIsPunjabi = /\bpunjabi\b/i.test(genreLower);
  const genreIsHaryanvi = /\bharyanvi\b/i.test(genreLower);
  const genreIsBhojpuri = /\bbhojpuri\b/i.test(genreLower);
  const genreIsEnglish = /\b(hollywood|english pop|english rock|western pop)\b/i.test(genreLower);

  // Title-level semantic flags (highest precision!)
  const hasSadTitle = SAD_STRONG_TITLE_RE.test(titleRawLower) || SAD_DEVANAGARI_RE.test(rawTitle) || SAD_KNOWN_TITLES_RE.test(titleClean);
  const hasSadExclusion = SAD_EXCLUSION_RE.test(titleRawLower);
  const hasPartyTitle = PARTY_STRONG_TITLE_RE.test(titleRawLower);
  const hasDanceTitle = DANCE_STRONG_TITLE_RE.test(titleRawLower);
  const hasPartyDanceExclusion = PARTY_DANCE_EXCLUSION_RE.test(titleRawLower);
  const hasRomanticTitle = ROMANTIC_STRONG_TITLE_RE.test(titleRawLower);
  const hasRomanticExclusion = ROMANTIC_EXCLUSION_RE.test(titleRawLower);
  const hasWorkoutTitle = WORKOUT_STRONG_TITLE_RE.test(titleRawLower);
  const hasWorkoutExclusion = WORKOUT_EXCLUSION_RE.test(titleRawLower);
  const hasMotivationTitle = MOTIVATION_STRONG_TITLE_RE.test(titleRawLower);
  const hasHappyTitle = HAPPY_STRONG_TITLE_RE.test(titleRawLower);
  const hasHappyExclusion = HAPPY_EXCLUSION_RE.test(titleRawLower);
  const hasLofiTitle = LOFI_STRONG_TITLE_RE.test(titleRawLower);
  const hasFocusTitle = FOCUS_STRONG_TITLE_RE.test(titleRawLower);
  const hasChillTitle = CHILL_STRONG_TITLE_RE.test(titleRawLower);
  const hasRelaxTitle = RELAX_STRONG_TITLE_RE.test(titleRawLower);
  const hasCalmExclusion = CHILL_RELAX_FOCUS_EXCLUSION_RE.test(titleRawLower);
  const hasTravelTitle = TRAVEL_STRONG_TITLE_RE.test(titleRawLower);
  const hasTravelExclusion = TRAVEL_EXCLUSION_RE.test(titleRawLower);

  const isPunjabi =
    !isDevotional && (langLower === "punjabi" || genreIsPunjabi || PUNJABI_RE.test(fullMetaText));
  const isHaryanvi =
    !isDevotional && (langLower === "haryanvi" || genreIsHaryanvi || HARYANVI_RE.test(fullMetaText));
  const isBhojpuri =
    !isDevotional && (langLower === "bhojpuri" || genreIsBhojpuri || BHOJPURI_RE.test(fullMetaText));
  const isEnglish =
    !isDevotional &&
    !/hindi|punjabi|haryanvi|bhojpuri|sanskrit|braj|awadhi|tamil|telugu/i.test(langLower) &&
    (langLower === "english" || genreIsEnglish || ENGLISH_ARTIST_RE.test(artistLower));
  const isBollywood =
    !isDevotional &&
    (genreIsBollywood ||
      langLower === "hindi" ||
      genreIsSad ||
      genreIsParty ||
      genreIsDance ||
      genreIsRomantic) &&
    !isBhojpuri &&
    !isHaryanvi &&
    !isEnglish &&
    !/tamil|telugu|malayalam|kannada|bengali|marathi/i.test(langLower);
  const isRetro = !isDevotional && isTrustedRetroOrClassic(song, year, artistLower, genreLower);
  const isClassical =
    !isDevotional && (genreIsClassical || CLASSICAL_RE.test(titleAndAlbum) || /\b(zakir hussain|hariprasad|shivkumar sharma|ravi shankar|bismillah khan|bhimsen joshi)\b/i.test(artistLower));
  const isSufi = !isDevotional && (genreIsSufi || SUFI_RE.test(fullMetaText));
  const isIndie = !isDevotional && (genreIsIndie || INDIE_RE.test(fullMetaText));

  // ------------------------------------------------------------
  // 2. DEVOTIONAL BRANCH (strictly isolated from secular moods!)
  // ------------------------------------------------------------
  if (isDevotional) {
    addScore("devotional", 100, "verified_devotional");
    addScore("bhajan", 95, "verified_devotional");
    const isEnergeticBhakti = DEVOTIONAL_ENERGETIC_RE.test(titleRawLower);
    const isPeacefulBhakti =
      !isEnergeticBhakti &&
      /\b(lofi|lo-fi|peaceful|calm|meditation|mantra|stotra|stotram|aarti|arti|chalisa|flute|bansuri|chant|healing|morning|evening|sandhya|suprabhatam|bhajan|kirtan|radhe|krishna|shiva|om namah|amritvani)\b/i.test(
        `${titleRawLower} ${genreLower}`
      );
    if (isPeacefulBhakti) {
      addScore("peaceful", 65, "calm_devotional");
    }
    const energyScore = isEnergeticBhakti ? 68 : 34;
    const moodTags: MoodId[] = isPeacefulBhakti
      ? ["devotional", "bhajan", "peaceful"]
      : ["devotional", "bhajan"];
    return {
      primaryMood: "devotional",
      moodTags,
      moodScores: scores,
      energyScore,
      energyTier: energyScore >= 65 ? "high" : "calm",
      bpm,
      moodConfidence: hasDevTitleCue ? 96 : 84,
      classificationSignals: signals.slice(0, 12),
      isDevotional: true,
    };
  }

  // ------------------------------------------------------------
  // 3. SECULAR MOOD SCORING (multi-signal + conflict exclusion!)
  // ------------------------------------------------------------

  // --- Regional / Format / Era ---
  if (isBollywood) addScore("bollywood", 48, "hindi_cinema");
  if (isPunjabi) addScore("punjabi", 55, "punjabi_signal");
  if (isHaryanvi) addScore("haryanvi", 60, "haryanvi_signal");
  if (isBhojpuri) addScore("bhojpuri", 60, "bhojpuri_signal");
  if (isEnglish) addScore("english", 55, "english_signal");
  if (isRetro) addScore("retro", 55, year > 0 && year < 1995 ? `year:${year}` : "classic_cue");
  if (isClassical) addScore("classical", 70, "classical_cue");
  if (isSufi) addScore("sufi", 65, "sufi_cue");
  if (isIndie) addScore("indie", 55, "indie_cue");

  // --- SAD & HEARTBREAK (strictly blocked from party/dance/disco/workout/happy!) ---
  const sadBlocked =
    hasSadExclusion ||
    (hasPartyTitle && !hasSadTitle) ||
    (hasDanceTitle && !hasSadTitle) ||
    (bpm !== null && bpm >= 126 && (explicitEnergy === null || explicitEnergy >= 68));

  if (!sadBlocked) {
    if (hasSadTitle) {
      addScore("sad", 68, "title_sad_cue");
      addScore("heartbreak", 66, "title_heartbreak_cue");
    }
    if (lyricText) {
      const lyricSadHits = (lyricText.match(SAD_LYRICS_RE) || []).length;
      if (lyricSadHits >= 2) {
        addScore("sad", Math.min(35, lyricSadHits * 10), `lyrics_sad:${lyricSadHits}`);
        addScore("heartbreak", Math.min(30, lyricSadHits * 9), `lyrics_heartbreak:${lyricSadHits}`);
      }
    }
    // Genre "Sad Bollywood" alone only adds moderate score (36) — NOT enough without supporting cue if title looks romantic/happy!
    if (genreIsSad && !hasRomanticTitle && !hasHappyTitle && !hasPartyTitle && !hasDanceTitle) {
      addScore("sad", 48, "genre_sad_uncontradicted");
      addScore("heartbreak", 44, "genre_sad_uncontradicted");
    } else if (genreIsSad && hasSadTitle) {
      addScore("sad", 25, "genre_sad_confirmed");
      addScore("heartbreak", 22, "genre_sad_confirmed");
    } else if (genreIsSad && !hasSadTitle && (hasRomanticTitle || hasHappyTitle)) {
      // Flag suspected bulk-stamp from YouTube "sad song" query
      correctedGenre = "Romantic";
      signals.push("genre_corrected:Sad->Romantic");
    }
    if ((scores.sad || 0) >= 35 && bpm !== null && bpm <= 98) {
      addScore("sad", 12, "slow_bpm");
    }
    if ((scores.sad || 0) >= 35 && explicitEnergy !== null && explicitEnergy <= 48) {
      addScore("sad", 12, "low_energy");
    }
  } else if (genreIsSad && hasSadExclusion) {
    correctedGenre = hasPartyTitle ? "Party Bollywood" : hasDanceTitle ? "Dance Bollywood" : "Bollywood";
    signals.push(`genre_corrected:Sad->${correctedGenre}`);
  }

  // --- PARTY & DANCE (strictly blocked from sad/heartbreak/lofi/sleep/calm!) ---
  const partyDanceBlocked =
    hasPartyDanceExclusion ||
    hasLofiTitle ||
    (hasSadTitle && !/\b(remix|dj\s*mix|club\s*mix|party\s*mix|dance\s*mix)\b/i.test(titleRawLower)) ||
    (explicitEnergy !== null && explicitEnergy <= 38 && !hasPartyTitle && !hasDanceTitle);

  if (!partyDanceBlocked) {
    if (hasPartyTitle) {
      addScore("party", 72, "title_party_cue");
      addScore("energetic", 42, "party_energy");
    }
    if (hasDanceTitle) {
      addScore("dance", 72, "title_dance_cue");
      addScore("energetic", 38, "dance_energy");
    }
    if (genreIsParty && !hasSadTitle && !hasLofiTitle && !hasRelaxTitle) {
      addScore("party", 50, "genre_party");
      if (hasDanceTitle || /\bdance\b|\bedm\b|\bbhangra\b/i.test(`${genreLower} ${titleRawLower}`)) {
        addScore("dance", 35, "genre_party_dance");
      }
      addScore("energetic", 30, "genre_party_energy");
    }
    if (genreIsDance && !hasSadTitle && !hasLofiTitle && !hasRelaxTitle) {
      addScore("dance", 52, "genre_dance");
      if (hasPartyTitle || /\bparty\b|\bclub\b|\bdisco\b/i.test(`${genreLower} ${titleRawLower}`)) {
        addScore("party", 32, "genre_dance_party");
      }
      addScore("energetic", 32, "genre_dance_energy");
    }
    // Cross-credit only when audio energy/danceability actually supports it
    if ((scores.party || 0) >= 60 && explicitDanceability !== null && explicitDanceability >= 68) {
      addScore("dance", 30, "high_danceability");
    }
    if ((scores.dance || 0) >= 60 && bpm !== null && bpm >= 115 && bpm <= 138) {
      addScore("energetic", 18, "dance_bpm");
    }
  }

  // --- ROMANTIC (strictly blocked from sad/breakup/party/item/workout!) ---
  const romanticBlocked =
    hasRomanticExclusion ||
    hasSadTitle ||
    (hasPartyTitle && !hasRomanticTitle) ||
    (hasWorkoutTitle && !hasRomanticTitle);

  if (!romanticBlocked) {
    if (hasRomanticTitle) {
      addScore("romantic", 70, "title_romantic_cue");
    }
    if (genreIsRomantic && !hasSadTitle && !hasPartyTitle && !hasDanceTitle && !hasWorkoutTitle) {
      addScore("romantic", 48, "genre_romantic");
    }
    // Reclassify wrongly-stamped "Party Bollywood" on classic love ballads (e.g. "Tera Ban Jaunga")
    if ((genreIsParty || genreIsDance) && hasRomanticTitle && !hasPartyTitle && !hasDanceTitle) {
      scores.party = 0;
      scores.dance = 0;
      scores.energetic = 0;
      addScore("romantic", 20, "romantic_override_misstamped_party");
      correctedGenre = "Romantic";
      signals.push("genre_corrected:Party->Romantic");
    }
  }

  // --- WORKOUT (strictly blocked from calm/lofi/sad/sleep/love-ballads!) ---
  const workoutBlocked =
    hasWorkoutExclusion ||
    hasLofiTitle ||
    hasRelaxTitle ||
    hasSadTitle ||
    (explicitEnergy !== null && explicitEnergy <= 46 && !hasWorkoutTitle);

  if (!workoutBlocked) {
    if (hasWorkoutTitle) {
      addScore("workout", 72, "title_workout_cue");
      addScore("energetic", 48, "workout_energy");
    }
    if (genreIsWorkout && !hasCalmExclusion && !hasSadTitle) {
      addScore("workout", 50, "genre_workout");
      addScore("energetic", 36, "genre_workout_energy");
    }
    if (bpm !== null && bpm >= 128 && (explicitEnergy === null || explicitEnergy >= 68)) {
      addScore("workout", 28, "high_bpm_energy");
      addScore("energetic", 28, "high_bpm_energy");
    }
    if (/\b(hip-hop|hip hop|rap|edm|electro|rock|metal)\b/i.test(genreLower) && !hasCalmExclusion && !hasSadTitle && !hasRomanticTitle) {
      if ((explicitEnergy !== null && explicitEnergy >= 65) || hasWorkoutTitle || hasMotivationTitle) {
        addScore("workout", 26, "high_energy_genre");
      }
    }
  } else if (genreIsWorkout && (hasLofiTitle || hasRelaxTitle || hasSadTitle)) {
    correctedGenre = hasLofiTitle
      ? "LoFi"
      : hasSadTitle
      ? isEnglish
        ? "Sad"
        : "Sad Bollywood"
      : "Chill";
    signals.push(`genre_corrected:Workout->${correctedGenre}`);
  }

  // --- MOTIVATION (blocked from sad/heartbreak/lofi/sleep!) ---
  if (!hasSadTitle && !hasLofiTitle && !hasRelaxTitle) {
    if (hasMotivationTitle) {
      addScore("motivation", 76, "title_motivation_cue");
      addScore("energetic", 30, "motivation_drive");
    } else if (genreIsWorkout && hasWorkoutTitle) {
      addScore("motivation", 44, "workout_motivation_crossover");
    }
  }

  // --- HAPPY (strictly blocked from sad/heartbreak/angry/dark!) ---
  const happyBlocked =
    hasHappyExclusion ||
    hasSadTitle ||
    (genreIsSad && !hasHappyTitle);

  if (!happyBlocked) {
    if (hasHappyTitle) {
      addScore("happy", 72, "title_happy_cue");
      addScore("energetic", 22, "happy_uplift");
    } else if ((hasPartyTitle || hasDanceTitle) && /\b(wedding|shaadi|celebrate|balle|gallan|nachde|chull|london thumakda|morni|cutiepie|makhna|sauda|jhumka)\b/i.test(titleRawLower)) {
      addScore("happy", 56, "celebratory_party_happy");
    } else if (genreIsBollywood && /\b(pop|dance)\b/i.test(genreLower) && explicitEnergy !== null && explicitEnergy >= 62 && !hasPartyDanceExclusion) {
      addScore("happy", 34, "upbeat_pop_energy");
    }
  }

  // --- LOFI / FOCUS / CHILL / RELAX / PEACEFUL (strictly blocked from party/dance/workout/heavy!) ---
  const calmBlocked =
    hasCalmExclusion ||
    hasPartyTitle ||
    hasDanceTitle ||
    hasWorkoutTitle ||
    (explicitEnergy !== null && explicitEnergy >= 72);

  if (!calmBlocked) {
    if (hasLofiTitle || genreIsLofi) {
      addScore("lofi", hasLofiTitle ? 80 : 60, hasLofiTitle ? "title_lofi_cue" : "genre_lofi");
      addScore("chill", 54, "lofi_chill");
      addScore("relax", 46, "lofi_relax");
      addScore("focus", 48, "lofi_focus");
      addScore("peaceful", 42, "lofi_peaceful");
    }
    if (hasFocusTitle || genreIsClassical) {
      addScore("focus", hasFocusTitle ? 74 : 62, hasFocusTitle ? "title_focus_cue" : "genre_classical_focus");
      addScore("peaceful", 50, "focus_peaceful");
      if (isClassical || /\b(flute|sitar|piano|ambient|instrumental|study|acoustic guitar|binaural|alpha)\b/i.test(titleRawLower)) {
        addScore("relax", 48, "instrumental_relax");
      }
    }
    if (hasChillTitle || genreIsChill) {
      addScore("chill", hasChillTitle ? 68 : 56, hasChillTitle ? "title_chill_cue" : "genre_chill");
      if (!hasSadTitle && (explicitEnergy === null || explicitEnergy <= 58)) {
        addScore("relax", 36, "chill_relax");
      }
    } else if (isIndie && !hasWorkoutTitle && !hasPartyTitle && !hasSadTitle && (explicitEnergy === null || explicitEnergy <= 58)) {
      addScore("chill", 46, "indie_mellow");
    }
    if (hasRelaxTitle) {
      addScore("relax", 76, "title_relax_cue");
      addScore("peaceful", 68, "title_relax_peaceful");
      addScore("chill", 44, "relax_chill");
      if (/\b(sleep|ambient|meditation|spa|calm|healing|nature|rain)\b/i.test(titleRawLower)) {
        addScore("focus", 42, "relax_focus");
      }
    }
    if (isSufi && !hasPartyTitle && !hasWorkoutTitle) {
      addScore("peaceful", 48, "sufi_soulful");
      addScore("chill", 42, "sufi_chill");
    }
    if (isClassical && !hasCalmExclusion) {
      addScore("peaceful", 60, "classical_peaceful");
      addScore("focus", 60, "classical_focus");
    }
  }

  // --- TRAVEL / ROAD TRIP (strictly blocked from sad/heartbreak/sleep/heavy!) ---
  const travelBlocked =
    hasTravelExclusion ||
    hasSadTitle ||
    (genreIsSad && !hasTravelTitle);

  if (!travelBlocked) {
    if (hasTravelTitle) {
      addScore("travel", 76, "title_travel_cue");
    } else if (
      (isIndie || isPunjabi || isBollywood) &&
      !hasPartyTitle &&
      !hasWorkoutTitle &&
      !hasRelaxTitle &&
      /\b(road|drive|sky|wind|sun|sunset|free|miles|wings|stars|horizon|city|night\s*drive|car|ride|safar|musafir|banjara|parinda|hawaa?|barsaat|monsoon)\b/i.test(titleRawLower)
    ) {
      addScore("travel", 48, "travel_imagery");
    }
  }

  // --- TRENDING (fresh verified releases / explicit trendingScore) ---
  const trendingVal = typeof song.trendingScore === "number" ? song.trendingScore : 0;
  if (trendingVal >= 20 || (year >= 2024 && song.fullPlaybackAvailable)) {
    addScore("trending", trendingVal >= 20 ? 70 : 48, trendingVal >= 20 ? "trending_score" : `recent:${year}`);
  }

  // --- ENERGETIC baseline from verified BPM/energy (if not sad/calm) ---
  if (
    !hasSadTitle &&
    !hasLofiTitle &&
    !hasRelaxTitle &&
    ((explicitEnergy !== null && explicitEnergy >= 72) ||
      (bpm !== null && bpm >= 122) ||
      ENERGETIC_GENRE_RE.test(genreLower))
  ) {
    if ((scores.energetic || 0) < 40) {
      addScore("energetic", 46, "high_tempo_or_genre");
    }
  }

  // ------------------------------------------------------------
  // 4. COMPUTE FINAL MOOD TAGS, PRIMARY MOOD, ENERGY & CONFIDENCE
  // ------------------------------------------------------------
  const MIN_TAG_SCORE = 44;
  const moodTags = (Object.entries(scores) as Array<[MoodId, number]>)
    .filter(([, score]) => score >= MIN_TAG_SCORE)
    .sort((a, b) => b[1] - a[1])
    .map(([mood]) => mood);

  // Pick a genuine emotional/activity primary mood first; fall back to regional/era
  const REGIONAL_OR_META: Set<MoodId> = new Set(["bollywood", "punjabi", "haryanvi", "bhojpuri", "english", "trending"]);
  const primaryMood: MoodId =
    moodTags.find((m) => !REGIONAL_OR_META.has(m)) ||
    moodTags[0] ||
    (isPunjabi ? "punjabi" : isHaryanvi ? "haryanvi" : isBhojpuri ? "bhojpuri" : isEnglish ? "english" : isBollywood ? "bollywood" : "chill");

  if (moodTags.length === 0) {
    moodTags.push(primaryMood);
  }

  // Compute honest energy score & tier
  let energyScore = explicitEnergy ?? 52;
  if (explicitEnergy === null) {
    if (moodTags.includes("workout") || moodTags.includes("party") || moodTags.includes("dance")) {
      energyScore = 82;
    } else if (moodTags.includes("energetic") || moodTags.includes("motivation") || moodTags.includes("happy")) {
      energyScore = 72;
    } else if (moodTags.includes("travel") || moodTags.includes("punjabi") || moodTags.includes("haryanvi")) {
      energyScore = 64;
    } else if (moodTags.includes("lofi") || moodTags.includes("relax") || moodTags.includes("peaceful") || moodTags.includes("focus")) {
      energyScore = 28;
    } else if (moodTags.includes("sad") || moodTags.includes("heartbreak")) {
      energyScore = 32;
    } else if (moodTags.includes("chill") || moodTags.includes("sufi") || moodTags.includes("classical")) {
      energyScore = 38;
    } else if (moodTags.includes("romantic")) {
      energyScore = 46;
    }
    if (bpm !== null) {
      if (bpm >= 126) energyScore = Math.max(energyScore, 74);
      else if (bpm <= 84) energyScore = Math.min(energyScore, 42);
    }
  }
  const energyTier: "calm" | "medium" | "high" =
    energyScore >= 68 ? "high" : energyScore <= 42 ? "calm" : "medium";

  const topScore = scores[primaryMood] || 40;
  const moodConfidence = Math.min(
    98,
    Math.max(
      35,
      Math.round(
        (topScore >= 70 ? 78 : topScore >= 52 ? 64 : 48) +
          (bpm !== null ? 8 : 0) +
          (lyricText ? 8 : 0) +
          (explicitEnergy !== null ? 4 : 0)
      )
    )
  );

  const result: MoodClassification = {
    primaryMood,
    moodTags,
    moodScores: scores,
    energyScore,
    energyTier,
    bpm,
    moodConfidence,
    classificationSignals: signals.slice(0, 14),
    isDevotional: false,
    ...(correctedGenre ? { correctedGenre } : {}),
  };

  if (song && typeof song === "object") {
    classificationCache.set(song as object, { key: makeCacheKey(song), result });
  }
  return result;
}

/**
 * Helper to check if a song genuinely belongs in a specific mood/category bucket.
 */
export function songMatchesMood(song: Partial<SongDTO>, mood: MoodId, minScore = 44): boolean {
  const c = classifyTrackMood(song);
  if (mood === "devotional" || mood === "bhajan") return c.isDevotional;
  if (mood === "peaceful") {
    return (c.moodScores.peaceful || 0) >= minScore;
  }
  if (c.isDevotional) return false;
  return (c.moodScores[mood] || 0) >= minScore;
}

/**
 * Enrich a SongDTO with derived mood metadata without overwriting valid existing metadata.
 */
export function enrichSongWithMoodMetadata(song: SongDTO): SongDTO {
  const c = classifyTrackMood(song);
  const fullAvail = Boolean(song.fullPlaybackAvailable && song.playbackType === "full");
  const previewAvail = Boolean(
    song.playbackType === "preview" ||
      song.isPreviewOnly ||
      song.playbackSource === "itunes_preview" ||
      song.fullTrackStatus === "preview_only" ||
      song.playbackAvailability === "preview_only"
  );
  return {
    ...song,
    mood: c.primaryMood,
    primaryMood: c.primaryMood,
    moodTags: c.moodTags,
    moodConfidence: c.moodConfidence,
    classificationSignals: c.classificationSignals,
    energyScore: song.energyScore ?? c.energyScore,
    bpm: song.bpm ?? c.bpm ?? undefined,
    previewAvailable: previewAvail,
    metadataVerificationStatus: song.verificationStatus || (fullAvail ? "verified_direct" : "unverified"),
    ...(c.correctedGenre ? { genre: c.correctedGenre } : {}),
  };
}
