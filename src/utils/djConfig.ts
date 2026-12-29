import type { DjModeId } from "../types/music";

export interface DjSongCountOption {
  id: "4-5" | "10-12" | "20+" | "custom";
  label: string;
  count: number;
  hint: string;
}

export interface DjPhaseOption {
  id: string;
  label: string;
  description: string;
}

export interface DjModeEventConfig {
  mode: DjModeId;
  countQuestion: string;
  phaseQuestion: string;
  defaultPhaseId: string;
  phases: DjPhaseOption[];
  eventTypeQuestion?: string;
  eventTypes?: Array<{ id: string; label: string; description: string }>;
}

export const DJ_SONG_COUNT_OPTIONS: DjSongCountOption[] = [
  { id: "4-5", label: "4–5 Songs", count: 5, hint: "Short warm set" },
  { id: "10-12", label: "10–12 Songs", count: 12, hint: "Standard live session" },
  { id: "20+", label: "20+ Songs", count: 20, hint: "Extended party journey" },
  { id: "custom", label: "Custom count", count: 8, hint: "Pick 3 to 30 songs" },
];

export const DJ_EVENT_CONFIG: Record<DjModeId, DjModeEventConfig> = {
  Wedding: {
    mode: "Wedding",
    countQuestion: "How many songs should your Wedding DJ session include?",
    phaseQuestion: "Select the wedding event phase",
    defaultPhaseId: "Complete Wedding Journey",
    phases: [
      {
        id: "Initial Phase",
        label: "Initial Phase",
        description: "Soft entry, welcoming and light music",
      },
      {
        id: "Warm-up Phase",
        label: "Warm-up Phase",
        description: "Gradually rising energy and familiar favorites",
      },
      {
        id: "Dance Floor Bangers",
        label: "Dance Floor Bangers",
        description: "High-energy Bollywood & Punjabi celebration hits",
      },
      {
        id: "Peak Party",
        label: "Peak Party",
        description: "Biggest floor tracks & full-crowd anthems",
      },
      {
        id: "Closing Phase",
        label: "Closing Phase",
        description: "Memorable celebratory & timeless closing tracks",
      },
      {
        id: "Complete Wedding Journey",
        label: "Complete Wedding Journey",
        description: "Auto-progresses smoothly across all wedding phases",
      },
    ],
    eventTypeQuestion: "Which ceremony or celebration is this for?",
    eventTypes: [
      { id: "Sangeet", label: "Sangeet", description: "Choreographed hits & high-spirit Bollywood" },
      { id: "Baraat", label: "Baraat", description: "Dhol, Punjabi & non-stop street bangers" },
      { id: "Mehendi", label: "Mehendi", description: "Daytime folk-pop, acoustic & playful grooves" },
      { id: "Reception", label: "Reception", description: "Classy entry ballads building to dancefloor" },
    ],
  },
  Party: {
    mode: "Party",
    countQuestion: "How many songs should your Party DJ session include?",
    phaseQuestion: "Choose the party energy arc",
    defaultPhaseId: "Complete Party Journey",
    phases: [
      {
        id: "Warm-up",
        label: "Warm-up",
        description: "Groovy Bollywood & Punjabi icebreakers",
      },
      {
        id: "Build-up",
        label: "Build-up",
        description: "Rising tempo and crowd-pleasing hooks",
      },
      {
        id: "Peak Energy",
        label: "Peak Energy",
        description: "Maximum dancefloor anthems & club bangers",
      },
      {
        id: "After Party",
        label: "After Party",
        description: "Late-night chill grooves and smooth comedown",
      },
      {
        id: "Complete Party Journey",
        label: "Complete Party Journey",
        description: "Auto-arcs from Warm-up to Peak & After Party",
      },
    ],
  },
  Romantic: {
    mode: "Romantic",
    countQuestion: "How many songs should your Romantic session include?",
    phaseQuestion: "Select romantic atmosphere",
    defaultPhaseId: "Bollywood Love Songs",
    phases: [
      {
        id: "Soft Romantic",
        label: "Soft Romantic",
        description: "Velvety acoustic melodies and quiet intimacy",
      },
      {
        id: "Bollywood Love Songs",
        label: "Bollywood Love Songs",
        description: "Timeless Hindi love anthems with rich flow",
      },
      {
        id: "Romantic Duets",
        label: "Romantic Duets",
        description: "Iconic male–female Bollywood duet classics",
      },
    ],
  },
  Retro: {
    mode: "Retro",
    countQuestion: "How many tracks should your Retro session include?",
    phaseQuestion: "Choose your classic Bollywood era",
    defaultPhaseId: "Evergreen Classics",
    phases: [
      {
        id: "70s Classics",
        label: "70s",
        description: "Kishore Kumar, Mohammed Rafi & R.D. Burman gold",
      },
      {
        id: "80s Golden Hits",
        label: "80s",
        description: "Synth-era cinema classics and soulful melodies",
      },
      {
        id: "90s Bollywood",
        label: "90s",
        description: "Kumar Sanu, Udit Narayan & Alka Yagnik nostalgia",
      },
      {
        id: "Evergreen Classics",
        label: "Evergreen Classics",
        description: "Curated bridge from 70s legends through 90s gold",
      },
    ],
  },
  Devotional: {
    mode: "Devotional",
    countQuestion: "How many bhajans should your Devotional session include?",
    phaseQuestion: "Select devotional flow",
    defaultPhaseId: "Peaceful Bhakti",
    phases: [
      {
        id: "Morning Bhajans",
        label: "Morning Bhajans",
        description: "Prabhati chants and tranquil sunrise devotion",
      },
      {
        id: "Kirtan",
        label: "Kirtan",
        description: "Uplifting sankirtan and Vrindavan dhun flows",
      },
      {
        id: "Aarti",
        label: "Aarti",
        description: "Traditional temple aartis and sacred mantras",
      },
      {
        id: "Peaceful Bhakti",
        label: "Peaceful Bhakti",
        description: "Uninterrupted meditative bhajans & stotras",
      },
    ],
  },
  Workout: {
    mode: "Workout",
    countQuestion: "How many songs should your Workout DJ session include?",
    phaseQuestion: "Select training intensity",
    defaultPhaseId: "High Intensity",
    phases: [
      {
        id: "Warm-up",
        label: "Warm-up",
        description: "Steady mid-tempo grooves to lock in rhythm",
      },
      {
        id: "High Intensity",
        label: "High Intensity",
        description: "Peak-stamina Bollywood & Punjabi adrenaline hits",
      },
      {
        id: "Cool Down",
        label: "Cool Down",
        description: "Lower-intensity melodic tracks for recovery",
      },
    ],
  },
  Chill: {
    mode: "Chill",
    countQuestion: "How many tracks should your Chill DJ session include?",
    phaseQuestion: "Select chill atmosphere",
    defaultPhaseId: "Late-Night Acoustic",
    phases: [
      {
        id: "Late-Night Acoustic",
        label: "Late-Night Acoustic",
        description: "Minimal acoustic vocals and LoFi calm",
      },
      {
        id: "Sufi & Indie Calm",
        label: "Sufi & Indie Calm",
        description: "Soulful Hindi indie & Sufi-infused reflections",
      },
      {
        id: "Rainy Drive",
        label: "Rainy Drive",
        description: "Nostalgic monsoon melodies & evening warmth",
      },
    ],
  },
};
