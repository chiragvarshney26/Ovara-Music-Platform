import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type {
  ArtistCropPosition,
  ArtistImageVerificationStatus,
} from "../providers/types.ts";
import {
  canonicalizeArtistName,
  normalizeArtistMatchKey,
  resolveAndVerifyArtistPortrait,
} from "./artistPortraitService.ts";
import { getCatalogSongById } from "./catalogImporter.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CREDITS_CACHE_PATH = path.resolve(__dirname, "../data/verifiedCreditsCache.json");

export interface VerifiedCreditMatch {
  musicDirectors: string[];
  directorCreditVerified: boolean;
  verifiedSource: string;
}

export interface PortraitLookupResult {
  name: string;
  profileImage?: string;
  cropPosition?: ArtistCropPosition;
  imageVerificationStatus?: ArtistImageVerificationStatus;
}

interface AlbumDirectorRule {
  directors: string[];
  source: string;
}

/**
 * Strictly verified film soundtrack / album -> Music Director mappings.
 * Only verified composers / music directors are listed here. Playback singers
 * are NEVER automatically promoted to music directors unless verified as the actual composer.
 */
const VERIFIED_ALBUM_DIRECTORS: Record<string, AlbumDirectorRule> = {
  // Pritam
  "yeh jawaani hai deewani": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "ae dil hai mushkil": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "barfi": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "jab we met": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "love aaj kal": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "love aaj kal 2020": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "brahmastra": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "brahmastra part one shiva": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "tu jhoothi main makkaar": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "dunki": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "rocky aur rani kii prem kahaani": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "chhichhore": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "kalank": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "dilwale": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "bajrangi bhaijaan": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "laal singh chaddha": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "cocktail": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "race": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "race 2": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "jannat": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "gangster": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "life in a metro": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "ajab prem ki ghazab kahani": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "once upon a time in mumbaai": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "tiger 3": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "bhool bhulaiyaa": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "dangal": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "jab harry met sejal": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "raabta": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "jagga jasoos": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "dhoom 2": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "dhoom 3": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "ludo": { directors: ["Pritam"], source: "Film Soundtrack Credits" },
  "chandigarh kare aashiqui": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },

  // A. R. Rahman
  "tamasha": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "rockstar": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "dil se": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "roja": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "bombay": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "lagaan": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "rang de basanti": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "jodhaa akbar": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "raanjhanaa": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "delhi 6": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "slumdog millionaire": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "highway": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "taal": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "guru": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "chamkila": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "amar singh chamkila": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "swades": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "saathiya": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "dil bechara": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "atrangi re": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "mimi": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "ponniyin selvan": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "jaane tu ya jaane na": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "ghajini": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "yuva": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "rangeela": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "meena": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "ok jaanu": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },
  "chhaava": { directors: ["A. R. Rahman"], source: "Film Soundtrack Credits" },

  // Vishal-Shekhar
  "om shanti om": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "pathaan": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "war": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "fighter": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "chennai express": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "bang bang": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "sultan": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "bharat": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "tiger zinda hai": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "student of the year": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "anjaana anjaani": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "dostana": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "befikre": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "jhankaar beats": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "hasee toh phasee": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "bachna ae haseeno": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "i hate luv storys": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "ra one": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "happy new year": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "the dirty picture": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },
  "tees maar khan": { directors: ["Vishal-Shekhar"], source: "Film Soundtrack Credits" },

  // Shankar-Ehsaan-Loy
  "kal ho naa ho": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "dil chahta hai": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "zindagi na milegi dobara": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "rock on": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "wake up sid": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "my name is khan": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "dil dhadakne do": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "bhaag milkha bhaag": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "kabhi alvida naa kehna": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "bunty aur babli": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "taare zameen par": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "raazi": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "bandish bandits": { directors: ["Shankar-Ehsaan-Loy"], source: "Series Soundtrack Credits" },
  "don": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "don 2": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "2 states": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "salaam e ishq": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "lakshya": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },
  "the archies": { directors: ["Shankar-Ehsaan-Loy"], source: "Film Soundtrack Credits" },

  // Amit Trivedi
  "dev d": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "lootera": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "queen": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "kedarnath": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "udta punjab": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "kai po che": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "english vinglish": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "dear zindagi": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "manmarziyaan": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "andhadhun": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "fitoor": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "qala": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "ishaqzaade": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "secret superstar": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },
  "pad man": { directors: ["Amit Trivedi"], source: "Film Soundtrack Credits" },

  // Mithoon / Sachet-Parampara / Sachin-Jigar / Salim-Sulaiman / Vishal Mishra / Rochak Kohli
  "aashiqui 2": { directors: ["Mithoon", "Jeet Gannguli", "Ankit Tiwari"], source: "Film Soundtrack Credits" },
  "kabir singh": { directors: ["Sachet-Parampara", "Mithoon", "Vishal Mishra"], source: "Film Soundtrack Credits" },
  "sanam re": { directors: ["Mithoon"], source: "Film Soundtrack Credits" },
  "half girlfriend": { directors: ["Mithoon", "Tanishk Bagchi"], source: "Film Soundtrack Credits" },
  "ek villain": { directors: ["Mithoon", "Ankit Tiwari"], source: "Film Soundtrack Credits" },
  "malang": { directors: ["Mithoon", "Ankit Tiwari"], source: "Film Soundtrack Credits" },
  "murder 2": { directors: ["Mithoon", "Harshit Saxena"], source: "Film Soundtrack Credits" },
  "shershaah": { directors: ["Tanishk Bagchi", "B Praak", "Jasleen Royal"], source: "Film Soundtrack Credits" },
  "animal": { directors: ["Vishal Mishra", "Harshavardhan Rameshwar", "Manan Bhardwaj"], source: "Film Soundtrack Credits" },
  "stree": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "stree 2": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "bhediya": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "badlapur": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "zara hatke zara bachke": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "munjya": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "shuddh desi romance": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "bala": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "go goa gone": { directors: ["Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "teri baaton mein aisa uljha jiya": { directors: ["Tanishk Bagchi", "Sachin-Jigar"], source: "Film Soundtrack Credits" },
  "chak de india": { directors: ["Salim-Sulaiman"], source: "Film Soundtrack Credits" },
  "rab ne bana di jodi": { directors: ["Salim-Sulaiman"], source: "Film Soundtrack Credits" },
  "fashion": { directors: ["Salim-Sulaiman"], source: "Film Soundtrack Credits" },
  "band baaja baaraat": { directors: ["Salim-Sulaiman"], source: "Film Soundtrack Credits" },
  "kurbaan": { directors: ["Salim-Sulaiman"], source: "Film Soundtrack Credits" },
  "vicky donor": { directors: ["Rochak Kohli", "Abhishek-Akshay"], source: "Film Soundtrack Credits" },
  "dream girl": { directors: ["Meet Bros"], source: "Film Soundtrack Credits" },
  "sonu ke titu ki sweety": { directors: ["Rochak Kohli", "Yo Yo Honey Singh"], source: "Film Soundtrack Credits" },
  "airlift": { directors: ["Amaal Mallik", "Ankit Tiwari"], source: "Film Soundtrack Credits" },
  "ms dhoni the untold story": { directors: ["Amaal Mallik"], source: "Film Soundtrack Credits" },
  "roy": { directors: ["Amaal Mallik", "Ankit Tiwari", "Meet Bros"], source: "Film Soundtrack Credits" },
  "baaghi": { directors: ["Amaal Mallik", "Meet Bros"], source: "Film Soundtrack Credits" },
  "badrinath ki dulhania": { directors: ["Amaal Mallik", "Tanishk Bagchi"], source: "Film Soundtrack Credits" },
  "do patti": { directors: ["Sachet-Parampara"], source: "Film Soundtrack Credits" },
  "adipurush": { directors: ["Ajay-Atul", "Sachet-Parampara"], source: "Film Soundtrack Credits" },
  "laapataa ladies": { directors: ["Ram Sampath"], source: "Film Soundtrack Credits" },
  "saiyaara": { directors: ["Tanishk Bagchi", "Mithoon", "Sachet-Parampara"], source: "Film Soundtrack Credits" },

  // Sanjay Leela Bhansali / Ajay-Atul / Anirudh / MM Keeravani / Devi Sri Prasad / Vishal Chandrashekhar
  "bajirao mastani": { directors: ["Sanjay Leela Bhansali"], source: "Film Soundtrack Credits" },
  "padmaavat": { directors: ["Sanjay Leela Bhansali"], source: "Film Soundtrack Credits" },
  "gangubai kathiawadi": { directors: ["Sanjay Leela Bhansali"], source: "Film Soundtrack Credits" },
  "ram leela": { directors: ["Sanjay Leela Bhansali"], source: "Film Soundtrack Credits" },
  "goliyon ki raasleela ram leela": { directors: ["Sanjay Leela Bhansali"], source: "Film Soundtrack Credits" },
  "heeramandi": { directors: ["Sanjay Leela Bhansali"], source: "Series Soundtrack Credits" },
  "devdas": { directors: ["Ismail Darbar"], source: "Film Soundtrack Credits" },
  "hum dil de chuke sanam": { directors: ["Ismail Darbar"], source: "Film Soundtrack Credits" },
  "agneepath": { directors: ["Ajay-Atul"], source: "Film Soundtrack Credits" },
  "sairat": { directors: ["Ajay-Atul"], source: "Film Soundtrack Credits" },
  "dhadak": { directors: ["Ajay-Atul"], source: "Film Soundtrack Credits" },
  "singham": { directors: ["Ajay-Atul"], source: "Film Soundtrack Credits" },
  "tanhaji": { directors: ["Ajay-Atul", "Sachet-Parampara"], source: "Film Soundtrack Credits" },
  "jawan": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "vikram": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "jailer": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "leo": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "3": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "devara": { directors: ["Anirudh Ravichander"], source: "Film Soundtrack Credits" },
  "rrr": { directors: ["M. M. Keeravani"], source: "Film Soundtrack Credits" },
  "baahubali": { directors: ["M. M. Keeravani"], source: "Film Soundtrack Credits" },
  "baahubali 2": { directors: ["M. M. Keeravani"], source: "Film Soundtrack Credits" },
  "pushpa": { directors: ["Devi Sri Prasad"], source: "Film Soundtrack Credits" },
  "pushpa 2": { directors: ["Devi Sri Prasad"], source: "Film Soundtrack Credits" },
  "pushpa the rise": { directors: ["Devi Sri Prasad"], source: "Film Soundtrack Credits" },
  "sita ramam": { directors: ["Vishal Chandrashekhar"], source: "Film Soundtrack Credits" },
  "laila majnu": { directors: ["Niladri Kumar", "Joi Barua"], source: "Film Soundtrack Credits" },
  "kantara": { directors: ["B. Ajaneesh Loknath"], source: "Film Soundtrack Credits" },
  "3 idiots": { directors: ["Shantanu Moitra"], source: "Film Soundtrack Credits" },
  "pk": { directors: ["Shantanu Moitra", "Ajay-Atul"], source: "Film Soundtrack Credits" },
  "parineeta": { directors: ["Shantanu Moitra"], source: "Film Soundtrack Credits" },

  // 90s / Retro / Classic Indian Film Composers
  "dilwale dulhania le jayenge": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "kuch kuch hota hai": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "mohabbatein": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "kabhi khushi kabhie gham": { directors: ["Jatin-Lalit", "Sandesh Shandilya"], source: "Film Soundtrack Credits" },
  "fanaa": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "jo jeeta wohi sikandar": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "yes boss": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "hum tum": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "sarfarosh": { directors: ["Jatin-Lalit"], source: "Film Soundtrack Credits" },
  "veer zaara": { directors: ["Madan Mohan"], source: "Film Soundtrack Credits" },
  "dil to pagal hai": { directors: ["Uttam Singh"], source: "Film Soundtrack Credits" },
  "gadar": { directors: ["Uttam Singh"], source: "Film Soundtrack Credits" },
  "aashiqui": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "saajan": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "raja hindustani": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "pardes": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "dhadkan": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "hum hain rahi pyar ke": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "kasoor": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "raaz": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "deewana": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "dil hai ki manta nahin": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "phool aur kaante": { directors: ["Nadeem-Shravan"], source: "Film Soundtrack Credits" },
  "hum aapke hain koun": { directors: ["Raamlaxman"], source: "Film Soundtrack Credits" },
  "maine pyar kiya": { directors: ["Raamlaxman"], source: "Film Soundtrack Credits" },
  "qayamat se qayamat tak": { directors: ["Anand-Milind"], source: "Film Soundtrack Credits" },
  "beta": { directors: ["Anand-Milind"], source: "Film Soundtrack Credits" },
  "tezaab": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "mr india": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "karz": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "amar akbar anthony": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "ek duuje ke liye": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "hero": { directors: ["Laxmikant-Pyarelal"], source: "Film Soundtrack Credits" },
  "sholay": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "yaadon ki baaraat": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "aandhi": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "1942 a love story": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "kati patang": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "amar prem": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "masoom": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "ijaazat": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "hare rama hare krishna": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "hum kisise kum naheen": { directors: ["R. D. Burman"], source: "Film Soundtrack Credits" },
  "aradhana": { directors: ["S. D. Burman"], source: "Film Soundtrack Credits" },
  "guide": { directors: ["S. D. Burman"], source: "Film Soundtrack Credits" },
  "pyaasa": { directors: ["S. D. Burman"], source: "Film Soundtrack Credits" },
  "abhimanyu": { directors: ["Anu Malik"], source: "Film Soundtrack Credits" },
  "baazigar": { directors: ["Anu Malik"], source: "Film Soundtrack Credits" },
  "main hoon na": { directors: ["Anu Malik"], source: "Film Soundtrack Credits" },
  "refugee": { directors: ["Anu Malik"], source: "Film Soundtrack Credits" },
  "border": { directors: ["Anu Malik"], source: "Film Soundtrack Credits" },
  "mughal e azam": { directors: ["Naushad"], source: "Film Soundtrack Credits" },
  "mother india": { directors: ["Naushad"], source: "Film Soundtrack Credits" },
  "pakeezah": { directors: ["Ghulam Mohammed", "Naushad"], source: "Film Soundtrack Credits" },
  "dabangg": { directors: ["Sajid-Wajid"], source: "Film Soundtrack Credits" },
  "dabangg 2": { directors: ["Sajid-Wajid"], source: "Film Soundtrack Credits" },
  "wanted": { directors: ["Sajid-Wajid"], source: "Film Soundtrack Credits" },
  "ek tha tiger": { directors: ["Sohail Sen", "Sajid-Wajid"], source: "Film Soundtrack Credits" },
  "tere naam": { directors: ["Himesh Reshammiya"], source: "Film Soundtrack Credits" },
  "aashiq banaya aapne": { directors: ["Himesh Reshammiya"], source: "Film Soundtrack Credits" },
  "aksar": { directors: ["Himesh Reshammiya"], source: "Film Soundtrack Credits" },
  "namastey london": { directors: ["Himesh Reshammiya"], source: "Film Soundtrack Credits" },
  "aap kaa surroor": { directors: ["Himesh Reshammiya"], source: "Film Soundtrack Credits" },
  "ramayan": { directors: ["Ravindra Jain"], source: "Devotional Soundtrack Credits" },
  "vivah": { directors: ["Ravindra Jain"], source: "Film Soundtrack Credits" },
  "ram teri ganga maili": { directors: ["Ravindra Jain"], source: "Film Soundtrack Credits" },
  "kaho naa pyaar hai": { directors: ["Rajesh Roshan"], source: "Film Soundtrack Credits" },
  "koi mil gaya": { directors: ["Rajesh Roshan"], source: "Film Soundtrack Credits" },
  "krrish": { directors: ["Rajesh Roshan"], source: "Film Soundtrack Credits" },
  "kabhie kabhie": { directors: ["Khayyam"], source: "Film Soundtrack Credits" },
  "umrao jaan": { directors: ["Khayyam"], source: "Film Soundtrack Credits" },
  "disco dancer": { directors: ["Bappi Lahiri"], source: "Film Soundtrack Credits" },
  "namak halaal": { directors: ["Bappi Lahiri"], source: "Film Soundtrack Credits" },
};

/**
 * Song-title level verified director credits (normalized title).
 * Used cleanly when album tag is absent/generic ("Single" etc.) or for multi-composer albums.
 */
const VERIFIED_TITLE_DIRECTORS: Record<string, AlbumDirectorRule> = {
  "kal ho naa ho": { directors: ["Shankar-Ehsaan-Loy"], source: "Verified Track Credits" },
  "mitwa": { directors: ["Shankar-Ehsaan-Loy"], source: "Verified Track Credits" },
  "noor e khuda": { directors: ["Shankar-Ehsaan-Loy"], source: "Verified Track Credits" },
  "sajdaa": { directors: ["Shankar-Ehsaan-Loy"], source: "Verified Track Credits" },
  "tum hi ho": { directors: ["Mithoon"], source: "Verified Track Credits" },
  "chahun main ya naa": { directors: ["Jeet Gannguli"], source: "Verified Track Credits" },
  "sunn raha hai": { directors: ["Ankit Tiwari"], source: "Verified Track Credits" },
  "galliyan": { directors: ["Ankit Tiwari"], source: "Verified Track Credits" },
  "banjaara": { directors: ["Mithoon"], source: "Verified Track Credits" },
  "humdard": { directors: ["Mithoon"], source: "Verified Track Credits" },
  "aankhon mein teri": { directors: ["Vishal-Shekhar"], source: "Verified Track Credits" },
  "main agar kahoon": { directors: ["Vishal-Shekhar"], source: "Verified Track Credits" },
  "dastaan e om shanti om": { directors: ["Vishal-Shekhar"], source: "Verified Track Credits" },
  "jhoome jo pathaan": { directors: ["Vishal-Shekhar"], source: "Verified Track Credits" },
  "besharam rang": { directors: ["Vishal-Shekhar"], source: "Verified Track Credits" },
  "kesariya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "deva deva": { directors: ["Pritam"], source: "Verified Track Credits" },
  "channa mereya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "ae dil hai mushkil": { directors: ["Pritam"], source: "Verified Track Credits" },
  "bulleya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "kabira": { directors: ["Pritam"], source: "Verified Track Credits" },
  "subhanallah": { directors: ["Pritam"], source: "Verified Track Credits" },
  "ilahi": { directors: ["Pritam"], source: "Verified Track Credits" },
  "badtameez dil": { directors: ["Pritam"], source: "Verified Track Credits" },
  "tum se hi": { directors: ["Pritam"], source: "Verified Track Credits" },
  "pee loon": { directors: ["Pritam"], source: "Verified Track Credits" },
  "khairiyat": { directors: ["Pritam"], source: "Verified Track Credits" },
  "ve kamleya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "tum kya mile": { directors: ["Pritam"], source: "Verified Track Credits" },
  "o maahi": { directors: ["Pritam"], source: "Verified Track Credits" },
  "lutt putt gaya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "tere pyaar mein": { directors: ["Pritam"], source: "Verified Track Credits" },
  "o bedardeya": { directors: ["Pritam"], source: "Verified Track Credits" },
  "shayad": { directors: ["Pritam"], source: "Verified Track Credits" },
  "gerua": { directors: ["Pritam"], source: "Verified Track Credits" },
  "janam janam": { directors: ["Pritam"], source: "Verified Track Credits" },
  "hawayein": { directors: ["Pritam"], source: "Verified Track Credits" },
  "hawaaein": { directors: ["Pritam"], source: "Verified Track Credits" },
  "zaalima": { directors: ["JAM8"], source: "Verified Track Credits" },
  "phir le aya dil": { directors: ["Pritam"], source: "Verified Track Credits" },
  "agar tum saath ho": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "kun faya kun": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "nadaan parinde": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "tum ho": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "jai ho": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "tere bina": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "dil bechara": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "saathiya": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "masakali": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "lukka chuppi": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "tu hi re": { directors: ["A. R. Rahman"], source: "Verified Track Credits" },
  "tujhe dekha to": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "mere khwabon mein": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "kuch kuch hota hai": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "ladki badi anjani hai": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "pehla nasha": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "chand sifarish": { directors: ["Jatin-Lalit"], source: "Verified Track Credits" },
  "pehle bhi main": { directors: ["Vishal Mishra"], source: "Verified Track Credits" },
  "kaise hua": { directors: ["Vishal Mishra"], source: "Verified Track Credits" },
  "satranga": { directors: ["Shreyas Puranik"], source: "Verified Track Credits" },
  "arjan vailly": { directors: ["Manan Bhardwaj"], source: "Verified Track Credits" },
  "chaleya": { directors: ["Anirudh Ravichander"], source: "Verified Track Credits" },
  "apna bana le": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "tere vaaste": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "phir aur kya chahiye": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "jeena jeena": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "jeene laga hoon": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "aaj ki raat": { directors: ["Sachin-Jigar"], source: "Verified Track Credits" },
  "raataan lambiyan": { directors: ["Tanishk Bagchi"], source: "Verified Track Credits" },
  "ranjha": { directors: ["Jasleen Royal"], source: "Verified Track Credits" },
  "heeriye": { directors: ["Jasleen Royal"], source: "Verified Track Credits" },
  "mann bharryaa 2 0": { directors: ["B Praak"], source: "Verified Track Credits" },
  "teri mitti": { directors: ["Arko"], source: "Verified Track Credits" },
  "bekhayali": { directors: ["Sachet-Parampara"], source: "Verified Track Credits" },
  "tujhe kitna chahne lage": { directors: ["Mithoon"], source: "Verified Track Credits" },
  "pal pal dil ke paas": { directors: ["Kalyanji-Anandji"], source: "Verified Track Credits" },
  "bol do na zara": { directors: ["Amaal Mallik"], source: "Verified Track Credits" },
  "main rahoon ya na rahoon": { directors: ["Amaal Mallik"], source: "Verified Track Credits" },
  "soch na sake": { directors: ["Amaal Mallik"], source: "Verified Track Credits" },
  "hua hain aaj pehli baar": { directors: ["Amaal Mallik"], source: "Verified Track Credits" },
  "kaun tujhe": { directors: ["Amaal Mallik"], source: "Verified Track Credits" },
  "pani da rang": { directors: ["Rochak Kohli"], source: "Verified Track Credits" },
  "mitti di khushboo": { directors: ["Rochak Kohli"], source: "Verified Track Credits" },
  "mere rashke qamar": { directors: ["Nusrat Fateh Ali Khan", "Tanishk Bagchi"], source: "Verified Track Credits" },
  "iktara": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "ikh tara": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "monta re": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "sawaar loon": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "naina da kya kasoor": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "qaafirana": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "namo namo": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "london thumakda": { directors: ["Amit Trivedi"], source: "Verified Track Credits" },
  "lag ja gale": { directors: ["Madan Mohan"], source: "Verified Track Credits" },
  "tere liye": { directors: ["Madan Mohan"], source: "Verified Track Credits" },
  "do pal": { directors: ["Madan Mohan"], source: "Verified Track Credits" },
  "chura liya hai tumne jo dil ko": { directors: ["R. D. Burman"], source: "Verified Track Credits" },
  "yeh sham mastani": { directors: ["R. D. Burman"], source: "Verified Track Credits" },
  "ek ladki ko dekha toh": { directors: ["R. D. Burman"], source: "Verified Track Credits" },
  "mere sapno ki rani": { directors: ["S. D. Burman"], source: "Verified Track Credits" },
  "aaj phir jeene ki tamanna hai": { directors: ["S. D. Burman"], source: "Verified Track Credits" },
  "baharon phool barsao": { directors: ["Shankar-Jaikishan"], source: "Verified Track Credits" },
  "husn": { directors: ["Anuv Jain"], source: "Verified Artist-Composer Credit" },
  "baarishein": { directors: ["Anuv Jain"], source: "Verified Artist-Composer Credit" },
  "jo tum mere ho": { directors: ["Anuv Jain"], source: "Verified Artist-Composer Credit" },
  "alag aasmaan": { directors: ["Anuv Jain"], source: "Verified Artist-Composer Credit" },
  "gul": { directors: ["Anuv Jain"], source: "Verified Artist-Composer Credit" },
  "cold mess": { directors: ["Prateek Kuhad"], source: "Verified Artist-Composer Credit" },
  "tauba tauba": { directors: ["Karan Aujla"], source: "Verified Artist-Composer Credit" },
  "pachtaoge": { directors: ["B Praak"], source: "Verified Track Credits" },
  "filhall": { directors: ["B Praak"], source: "Verified Track Credits" },
  "filhaal 2 mohabbat": { directors: ["B Praak"], source: "Verified Track Credits" },
  "mera bhola hai bhandari": { directors: ["Hansraj Raghuwanshi"], source: "Verified Track Credits" },
};

/**
 * Verified canonical Music Directors / Composer Entities.
 * Used ONLY to verify explicit composer/sourceCollection credits or explicit composer primary artists,
 * never to promote non-composer vocalists.
 */
const VERIFIED_COMPOSER_CANONICAL_SET = new Set<string>([
  "pritam",
  "a r rahman",
  "vishal shekhar",
  "shankar ehsaan loy",
  "amit trivedi",
  "mithoon",
  "sachin jigar",
  "salim sulaiman",
  "ajay atul",
  "sachet parampara",
  "nadeem shravan",
  "laxmikant pyarelal",
  "r d burman",
  "s d burman",
  "jatin lalit",
  "kalyanji anandji",
  "madan mohan",
  "o p nayyar",
  "naushad",
  "ilaiyaraaja",
  "anirudh ravichander",
  "m m keeravani",
  "devi sri prasad",
  "sanjay leela bhansali",
  "himesh reshammiya",
  "anu malik",
  "sajid wajid",
  "ravindra jain",
  "shankar jaikishan",
  "anand milind",
  "jeet gannguli",
  "tanishk bagchi",
  "s thaman",
  "santhosh narayanan",
  "b ajaneesh loknath",
  "ghulam mohammed",
  "raamlaxman",
  "uttam singh",
  "rochak kohli",
  "amaal mallik",
  "vishal mishra",
  "b praak",
  "jaani",
  "jasleen royal",
  "ankit tiwari",
  "shantanu moitra",
  "ismail darbar",
  "rajesh roshan",
  "bappi lahiri",
  "khayyam",
  "ram sampath",
  "shashwat sachdev",
  "shreyas puranik",
  "manan bhardwaj",
  "yuvan shankar raja",
  "g v prakash kumar",
  "harris jayaraj",
  "vishal chandrashekhar",
  "arko",
  "meet bros",
  "jam8",
  "sohail sen",
  "sandesh shandilya",
  "anuv jain",
  "prateek kuhad",
]);

interface CachedCreditRecord extends VerifiedCreditMatch {
  cachedAt: string;
}

let diskCreditsCache: Record<string, CachedCreditRecord> = {};
let cacheLoaded = false;
let cacheWriteTimer: ReturnType<typeof setTimeout> | null = null;
let lastMbCallMs = 0;

function ensureCreditsCacheLoaded() {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(CREDITS_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CREDITS_CACHE_PATH, "utf8"));
      if (parsed && typeof parsed === "object") {
        diskCreditsCache = parsed as Record<string, CachedCreditRecord>;
      }
    }
  } catch {
    diskCreditsCache = {};
  }
}

function scheduleCreditsCacheFlush() {
  if (cacheWriteTimer) return;
  cacheWriteTimer = setTimeout(() => {
    cacheWriteTimer = null;
    try {
      const tmp = `${CREDITS_CACHE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(diskCreditsCache, null, 2), "utf8");
      fs.renameSync(tmp, CREDITS_CACHE_PATH);
    } catch {
      // Ignore non-fatal cache flush failure
    }
  }, 600);
  if (typeof cacheWriteTimer.unref === "function") cacheWriteTimer.unref();
}

function cleanAlbumMatchKey(raw?: string): string {
  return normalizeArtistMatchKey(
    String(raw || "")
      .replace(/\(original motion picture soundtrack\)/gi, "")
      .replace(/\(soundtrack\)/gi, "")
      .replace(/\(from\s+["']?([^"')]+)["']?\)/gi, "$1")
      .replace(/\[.*?\]/g, "")
  );
}

function cleanTitleMatchKey(raw?: string): string {
  return normalizeArtistMatchKey(
    String(raw || "")
      .replace(/\(from\s+["'][^"']+["']\)/gi, "")
      .replace(/\(feat\.?.*?\)/gi, "")
      .replace(/\((?:official|full|lyrical|audio|video).*?\)/gi, "")
      .replace(/\[.*?\]/g, "")
  );
}

function extractEmbeddedFilmKey(title?: string): string {
  const raw = String(title || "");
  const m = raw.match(/\(\s*from\s+["']?([^"')]+)["']?\s*\)/i);
  if (m && m[1]) {
    return cleanAlbumMatchKey(m[1]);
  }
  const pipeParts = raw.split(/\s*[\|]\s*/);
  for (const part of pipeParts.slice(1)) {
    const key = cleanAlbumMatchKey(part);
    if (key && VERIFIED_ALBUM_DIRECTORS[key]) return key;
  }
  return "";
}

/**
 * Resolves strictly verified Music Directors synchronously from:
 * 1) Verified film/soundtrack album database & embedded `(From "Movie")` title
 * 2) Verified track-level director database
 * 3) Persistent verified external credit cache (MusicBrainz / Wikidata)
 * 4) Explicit composer entity in sourceCollection or primary composer credit
 * Never attributes pure playback vocalists as Music Directors.
 */
export function resolveVerifiedMusicDirectors(input: {
  songId?: string;
  title: string;
  artist?: string;
  album?: string;
  releaseYear?: string;
}): VerifiedCreditMatch {
  ensureCreditsCacheLoaded();
  const catalogMatch = input.songId ? getCatalogSongById(input.songId) : undefined;
  const effectiveAlbum = input.album || catalogMatch?.album || "";
  const effectiveTitle = input.title || catalogMatch?.title || "";
  const effectiveArtist = input.artist || catalogMatch?.artist || "";

  // 1. Check verified track title credits first (handles multi-composer albums accurately!)
  const titleKey = cleanTitleMatchKey(effectiveTitle);
  if (titleKey && VERIFIED_TITLE_DIRECTORS[titleKey]) {
    const rule = VERIFIED_TITLE_DIRECTORS[titleKey];
    return {
      musicDirectors: Array.from(new Set(rule.directors.map(canonicalizeArtistName))),
      directorCreditVerified: true,
      verifiedSource: rule.source,
    };
  }

  // 2. Check verified album soundtrack credits (or embedded film title in song title)
  const albumKey = cleanAlbumMatchKey(effectiveAlbum);
  if (albumKey && VERIFIED_ALBUM_DIRECTORS[albumKey]) {
    const rule = VERIFIED_ALBUM_DIRECTORS[albumKey];
    return {
      musicDirectors: Array.from(new Set(rule.directors.map(canonicalizeArtistName))),
      directorCreditVerified: true,
      verifiedSource: rule.source,
    };
  }

  const embeddedAlbumKey = extractEmbeddedFilmKey(effectiveTitle);
  if (embeddedAlbumKey && VERIFIED_ALBUM_DIRECTORS[embeddedAlbumKey]) {
    const rule = VERIFIED_ALBUM_DIRECTORS[embeddedAlbumKey];
    return {
      musicDirectors: Array.from(new Set(rule.directors.map(canonicalizeArtistName))),
      directorCreditVerified: true,
      verifiedSource: rule.source,
    };
  }

  // 3. Check persistent external verified cache
  const cacheKey = `${titleKey}::${normalizeArtistMatchKey(effectiveArtist.split(/[,&]/)[0] || effectiveArtist)}`;
  const cached = cacheKey && diskCreditsCache[cacheKey];
  if (cached && cached.directorCreditVerified && cached.musicDirectors.length > 0) {
    return {
      musicDirectors: cached.musicDirectors,
      directorCreditVerified: true,
      verifiedSource: cached.verifiedSource,
    };
  }

  // 4. Check catalog sourceCollection for explicit verified composer entity attribution
  const sourceText = String((catalogMatch as { sourceCollection?: string } | undefined)?.sourceCollection || "");
  if (sourceText) {
    const normSource = normalizeArtistMatchKey(sourceText.replace(/vishal[-\s]*sheykhar/gi, "Vishal-Shekhar"));
    for (const composerKey of VERIFIED_COMPOSER_CANONICAL_SET) {
      if (normSource.includes(composerKey)) {
        return {
          musicDirectors: [canonicalizeArtistName(composerKey)],
          directorCreditVerified: true,
          verifiedSource: "Official Soundtrack Playlist Metadata",
        };
      }
    }
  }

  // 5. Explicit verified composer credited directly on track artist tokens
  const artistTokens = effectiveArtist
    .split(/,|&|\||\b(?:featuring|feat|ft)\.?(?=\s|$)/i)
    .map((t) => canonicalizeArtistName(t.replace(/^[.\s]+|[.\s]+$/g, "").trim()))
    .filter(Boolean);
  const matchedComposers: string[] = [];
  for (const token of artistTokens) {
    const key = normalizeArtistMatchKey(token);
    if (VERIFIED_COMPOSER_CANONICAL_SET.has(key)) {
      if (!matchedComposers.includes(token)) {
        matchedComposers.push(token);
      }
    }
  }
  if (matchedComposers.length > 0) {
    return {
      musicDirectors: matchedComposers,
      directorCreditVerified: true,
      verifiedSource: "Verified Composer Track Credit",
    };
  }

  return {
    musicDirectors: [],
    directorCreditVerified: false,
    verifiedSource: "",
  };
}

const MB_HEADERS = {
  "User-Agent": "OVARA-Music-Platform/1.0 (verified-credits-lookup)",
  Accept: "application/json",
};

async function fetchJsonTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { signal: controller.signal, headers: MB_HEADERS });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForMusicBrainzRateLimit() {
  const waitMs = Math.max(0, 1100 - (Date.now() - lastMbCallMs));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastMbCallMs = Date.now();
}

/**
 * Live MusicBrainz WS2 composer verification fallback.
 * Queries recording + linked work `artist-rels` strictly looking for `composer` / `music director`
 * relationships — NEVER attributes vocalists or lyricists.
 */
async function lookupComposerViaMusicBrainz(input: {
  title: string;
  artist: string;
}): Promise<VerifiedCreditMatch | null> {
  const cleanTitle = cleanTitleMatchKey(input.title);
  const primaryArtist = normalizeArtistMatchKey((input.artist || "").split(/[,&]/)[0] || "");
  if (!cleanTitle || cleanTitle.length < 3) return null;

  const cacheKey = `${cleanTitle}::${primaryArtist}`;
  ensureCreditsCacheLoaded();
  if (diskCreditsCache[cacheKey]) {
    return diskCreditsCache[cacheKey];
  }

  try {
    await waitForMusicBrainzRateLimit();
    const query = primaryArtist
      ? `recording:"${cleanTitle}" AND artist:"${primaryArtist}"`
      : `recording:"${cleanTitle}"`;
    const searchUrl = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&limit=3&fmt=json`;
    const searchData = await fetchJsonTimeout<{
      recordings?: Array<{
        id: string;
        score?: number;
        title?: string;
        "artist-credit"?: Array<{ name?: string; artist?: { name?: string } }>;
      }>;
    }>(searchUrl);

    const best = (searchData?.recordings || []).find((r) => (r.score || 0) >= 85);
    if (!best?.id) {
      diskCreditsCache[cacheKey] = {
        musicDirectors: [],
        directorCreditVerified: false,
        verifiedSource: "",
        cachedAt: new Date().toISOString(),
      };
      scheduleCreditsCacheFlush();
      return null;
    }

    await waitForMusicBrainzRateLimit();
    const recUrl = `https://musicbrainz.org/ws/2/recording/${encodeURIComponent(best.id)}?inc=artist-rels+work-rels&fmt=json`;
    const recData = await fetchJsonTimeout<{
      relations?: Array<{
        type?: string;
        artist?: { name?: string };
        work?: { id?: string };
      }>;
    }>(recUrl);

    const composers: string[] = [];
    const workIds: string[] = [];

    for (const rel of recData?.relations || []) {
      const t = (rel.type || "").toLowerCase();
      if ((t === "composer" || t === "music" || t === "music director") && rel.artist?.name) {
        const clean = canonicalizeArtistName(rel.artist.name);
        if (clean && !composers.includes(clean)) composers.push(clean);
      }
      if (rel.work?.id && workIds.length < 2) {
        workIds.push(rel.work.id);
      }
    }

    if (composers.length === 0 && workIds.length > 0) {
      await waitForMusicBrainzRateLimit();
      const workUrl = `https://musicbrainz.org/ws/2/work/${encodeURIComponent(workIds[0])}?inc=artist-rels&fmt=json`;
      const workData = await fetchJsonTimeout<{
        relations?: Array<{ type?: string; artist?: { name?: string } }>;
      }>(workUrl);

      for (const rel of workData?.relations || []) {
        const t = (rel.type || "").toLowerCase();
        if ((t === "composer" || t === "music" || t === "music director") && rel.artist?.name) {
          const clean = canonicalizeArtistName(rel.artist.name);
          if (clean && !composers.includes(clean)) composers.push(clean);
        }
      }
    }

    if (composers.length > 0) {
      const verified: CachedCreditRecord = {
        musicDirectors: composers.slice(0, 4),
        directorCreditVerified: true,
        verifiedSource: "MusicBrainz Verified Composer Credit",
        cachedAt: new Date().toISOString(),
      };
      diskCreditsCache[cacheKey] = verified;
      scheduleCreditsCacheFlush();
      return verified;
    }

    diskCreditsCache[cacheKey] = {
      musicDirectors: [],
      directorCreditVerified: false,
      verifiedSource: "",
      cachedAt: new Date().toISOString(),
    };
    scheduleCreditsCacheFlush();
    return null;
  } catch {
    return null;
  }
}

/**
 * Enrich batch of track credits and resolve verified portraits for all referenced
 * verified Music Directors and Artists.
 */
export async function enrichUnfoldedCreditsAndPortraits(params: {
  tracks: Array<{ songId: string; title: string; artist: string; album?: string; releaseYear?: string }>;
  artistNames?: string[];
}): Promise<{
  credits: Record<string, VerifiedCreditMatch>;
  portraits: Record<string, PortraitLookupResult>;
}> {
  const credits: Record<string, VerifiedCreditMatch> = {};
  const peopleToResolve = new Set<string>(params.artistNames || []);
  const unresolvedTracks: Array<{ songId: string; title: string; artist: string }> = [];

  for (const item of params.tracks.slice(0, 300)) {
    const credit = resolveVerifiedMusicDirectors(item);
    credits[item.songId] = credit;
    if (credit.directorCreditVerified) {
      for (const dir of credit.musicDirectors) {
        peopleToResolve.add(dir);
      }
    } else if (item.title && unresolvedTracks.length < 4) {
      unresolvedTracks.push({ songId: item.songId, title: item.title, artist: item.artist });
    }
  }

  // Query MusicBrainz only for up to 4 uncached tracks per request so response stays responsive
  for (const missing of unresolvedTracks) {
    const liveMatch = await lookupComposerViaMusicBrainz(missing);
    if (liveMatch && liveMatch.directorCreditVerified && liveMatch.musicDirectors.length > 0) {
      credits[missing.songId] = liveMatch;
      for (const dir of liveMatch.musicDirectors) {
        peopleToResolve.add(dir);
      }
    }
  }

  const uniqueNames = Array.from(peopleToResolve)
    .map((n) => canonicalizeArtistName(n))
    .filter(Boolean)
    .slice(0, 120);

  const portraits: Record<string, PortraitLookupResult> = {};
  const concurrency = 6;
  let cursor = 0;

  async function worker() {
    while (cursor < uniqueNames.length) {
      const name = uniqueNames[cursor++];
      try {
        const rec = await resolveAndVerifyArtistPortrait(name, {
          allowYouTubeSearch: false,
          syncDb: false,
        });
        portraits[name.toLowerCase()] = {
          name: rec.canonicalName || name,
          profileImage: rec.profileImage || undefined,
          cropPosition: rec.cropPosition,
          imageVerificationStatus: rec.imageVerificationStatus,
        };
      } catch {
        portraits[name.toLowerCase()] = {
          name,
          imageVerificationStatus: "image_pending",
        };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, uniqueNames.length)) }, () => worker())
  );

  return { credits, portraits };
}

/**
 * Strict SSRF-safe allowlist for CORS-safe Canvas poster export image proxying.
 * Only trusted public music / Wikimedia / verified artist image hosts are permitted.
 */
const ALLOWED_POSTER_IMAGE_HOSTS = new Set([
  "is1-ssl.mzstatic.com",
  "is2-ssl.mzstatic.com",
  "is3-ssl.mzstatic.com",
  "is4-ssl.mzstatic.com",
  "is5-ssl.mzstatic.com",
  "i.ytimg.com",
  "img.youtube.com",
  "upload.wikimedia.org",
  "commons.wikimedia.org",
  "thumb.wikimedia.org",
  "i.scdn.co",
  "lh3.googleusercontent.com",
  "usercontent.jamendo.com",
  "imgjam.com",
  "storage.googleapis.com",
  "ik.imagekit.io",
]);

export function isAllowedPosterImageUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_POSTER_IMAGE_HOSTS.has(host)) return parsed;
    if (/^is\d+-ssl\.mzstatic\.com$/.test(host)) return parsed;
    return null;
  } catch {
    return null;
  }
}
