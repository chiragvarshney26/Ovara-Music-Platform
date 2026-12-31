import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Disc3,
  Edit3,
  Heart,
  History,
  ListMusic,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  Sliders,
  Trash2,
  Upload,
  User,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useToast } from "../../context/ToastContext";
import { TrackRow } from "../../components/music/TrackRow";
import { PlaylistCard } from "../../components/music/PlaylistCard";
import { EmptyState } from "../../components/common/EmptyState";
import { Artwork } from "../../components/common/Artwork";
import { ArtistAvatar } from "../../components/common/ArtistAvatar";
import { ProfileUnfoldedArchive } from "../../components/unfolded/ProfileUnfoldedArchive";
import { musicService } from "../../services/musicService";
import {
  loadUserProfileFromFirestore,
  saveUserProfileToFirestore,
  type CloudProfilePreferences,
} from "../../services/firestoreSync";
import {
  isValidAvatarValue,
  processAvatarFile,
  uploadAvatarToBackendIfAvailable,
} from "../../utils/avatarUpload";
import { normalizeErrorMessage } from "../../utils/errorUtils";
import type { Artist, Song } from "../../types/music";

type ProfileTab = "overview" | "liked" | "playlists" | "history" | "artists" | "account";

interface ExtendedProfileData {
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string;
  favoriteArtists: string[];
  preferredGenres: string[];
  preferredLanguages: string[];
  followedArtists: string[];
  notifications: {
    trendingAlerts: boolean;
    playlistUpdates: boolean;
    aiDjSuggestions: boolean;
  };
  privacy: {
    privateListening: boolean;
    showListeningActivity: boolean;
    personalizedMixes: boolean;
  };
}

const GENRE_OPTIONS = [
  "Bollywood",
  "Punjabi",
  "Haryanvi",
  "Romantic",
  "Indie Pop",
  "Retro Classics",
  "Sufi & Soul",
  "Devotional",
  "Hip-Hop",
  "Lo-Fi",
];

const LANGUAGE_OPTIONS = [
  "Hindi",
  "Punjabi",
  "Haryanvi",
  "English",
  "Sanskrit",
  "Marathi",
  "Tamil",
];

const SUGGESTED_ARTISTS = [
  "Arijit Singh",
  "Shreya Ghoshal",
  "Diljit Dosanjh",
  "Pritam",
  "AP Dhillon",
  "Karan Aujla",
  "Sonu Nigam",
  "Sunidhi Chauhan",
  "Jubin Nautiyal",
  "Masoom Sharma",
];

function getStorageKey(scopeId?: string): string {
  return `ovara_profile_ext_v1:${scopeId || "guest"}`;
}

function deriveHandle(name?: string, email?: string): string {
  const base = (name || email?.split("@")[0] || "listener")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 18);
  return base || "listener";
}

function loadExtendedProfile(scopeId?: string, defaultName?: string, defaultEmail?: string, defaultAvatar?: string): ExtendedProfileData {
  const fallback: ExtendedProfileData = {
    displayName: defaultName || "OVARA Listener",
    username: deriveHandle(defaultName, defaultEmail),
    bio: "Curating late-night drives, Bollywood classics, and trending mixes.",
    avatarUrl: defaultAvatar || "",
    favoriteArtists: [],
    preferredGenres: ["Bollywood", "Punjabi"],
    preferredLanguages: ["Hindi", "Punjabi"],
    followedArtists: [],
    notifications: {
      trendingAlerts: true,
      playlistUpdates: true,
      aiDjSuggestions: true,
    },
    privacy: {
      privateListening: false,
      showListeningActivity: true,
      personalizedMixes: true,
    },
  };

  try {
    const raw = localStorage.getItem(getStorageKey(scopeId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ExtendedProfileData>;
    return {
      ...fallback,
      ...parsed,
      displayName: parsed.displayName || fallback.displayName,
      username: parsed.username || fallback.username,
      bio: typeof parsed.bio === "string" ? parsed.bio : fallback.bio,
      avatarUrl: typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : fallback.avatarUrl,
      favoriteArtists: Array.isArray(parsed.favoriteArtists) ? parsed.favoriteArtists : fallback.favoriteArtists,
      preferredGenres: Array.isArray(parsed.preferredGenres) ? parsed.preferredGenres : fallback.preferredGenres,
      preferredLanguages: Array.isArray(parsed.preferredLanguages) ? parsed.preferredLanguages : fallback.preferredLanguages,
      followedArtists: Array.isArray(parsed.followedArtists) ? parsed.followedArtists : fallback.followedArtists,
      notifications: { ...fallback.notifications, ...(parsed.notifications || {}) },
      privacy: { ...fallback.privacy, ...(parsed.privacy || {}) },
    };
  } catch {
    return fallback;
  }
}

function formatListeningDuration(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  if (safeSeconds === 0) return "0 min";
  if (safeSeconds < 60) return `${safeSeconds} sec`;

  const totalMinutes = Math.floor(safeSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;

  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const mins = totalMinutes % 60;
    return mins > 0 ? `${totalHours} hr ${mins} min` : `${totalHours} hr`;
  }

  const days = Math.floor(totalHours / 24);
  const hrs = totalHours % 24;
  const dayLabel = days === 1 ? "day" : "days";
  return hrs > 0 ? `${days} ${dayLabel} ${hrs} hr` : `${days} ${dayLabel}`;
}

function formatRelativePlayedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Recently";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function splitArtistNames(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 1 && part.length < 40);
}

export function ProfilePage() {
  const navigate = useNavigate();
  const {
    user,
    firebaseUser,
    isAuthenticated,
    needsEmailVerification,
    loading,
    authError,
    clearAuthError,
    signInWithGoogle,
    resetPassword,
    linkEmailPassword,
    resendVerificationEmail,
    refreshVerificationStatus,
    logout,
    updateUserProfile,
  } = useAuth();
  const {
    likedSongs,
    userPlaylists,
    recentlyPlayed,
    listeningHistory,
    totalListenedSeconds,
    clearRecentlyPlayed,
  } = useLibrary();
  const { setQueueAndPlay } = useAudioPlayer();
  const { showToast } = useToast();

  const scopeId = firebaseUser?.uid || user?.id || "guest";

  const [profileExt, setProfileExt] = useState<ExtendedProfileData>(() =>
    loadExtendedProfile(scopeId, user?.name, user?.email, user?.avatarUrl || firebaseUser?.photoURL || undefined)
  );
  const [activeTab, setActiveTab] = useState<ProfileTab>("overview");
  const [editModalOpen, setEditModalOpen] = useState(false);

  // Edit modal form state
  const [draftName, setDraftName] = useState("");
  const [draftUsername, setDraftUsername] = useState("");
  const [draftBio, setDraftBio] = useState("");
  const [draftEmail, setDraftEmail] = useState("");
  const [draftAvatarUrl, setDraftAvatarUrl] = useState("");
  const [draftArtists, setDraftArtists] = useState<string[]>([]);
  const [artistInput, setArtistInput] = useState("");
  const [draftGenres, setDraftGenres] = useState<string[]>([]);
  const [draftLanguages, setDraftLanguages] = useState<string[]>([]);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [linkNewPassword, setLinkNewPassword] = useState("");
  const [linkConfirmPassword, setLinkConfirmPassword] = useState("");
  const [linkPasswordError, setLinkPasswordError] = useState<string | null>(null);
  const [passwordJustLinked, setPasswordJustLinked] = useState(false);
  const [profileResetSent, setProfileResetSent] = useState(false);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

  const linkedProviders = useMemo(
    () => (firebaseUser?.providerData || []).map((p) => p.providerId),
    [firebaseUser, passwordJustLinked]
  );
  const hasGoogleProvider = linkedProviders.includes("google.com");
  const hasPasswordProvider = passwordJustLinked || linkedProviders.includes("password");

  const [verifiedArtistPortraits, setVerifiedArtistPortraits] = useState<Map<string, Artist>>(
    () => new Map()
  );

  useEffect(() => {
    let active = true;
    musicService
      .getArtists(undefined, 200)
      .then((list) => {
        if (!active) return;
        const map = new Map<string, Artist>();
        for (const a of list) {
          map.set(a.name.trim().toLowerCase(), a);
        }
        setVerifiedArtistPortraits(map);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const localInitial = loadExtendedProfile(
      scopeId,
      user?.name,
      user?.email,
      user?.avatarUrl || firebaseUser?.photoURL || undefined
    );
    setProfileExt(localInitial);

    if (!firebaseUser?.uid || !firebaseUser.emailVerified) {
      return;
    }

    let active = true;
    loadUserProfileFromFirestore(firebaseUser.uid)
      .then((cloud) => {
        if (!active || !cloud) return;
        const prefs = cloud.preferences;
        if (prefs) {
          const merged: ExtendedProfileData = {
            displayName: prefs.displayName || localInitial.displayName,
            username: prefs.username || localInitial.username,
            bio: prefs.bio,
            avatarUrl: prefs.avatarUrl,
            favoriteArtists: prefs.favoriteArtists,
            preferredGenres: prefs.preferredGenres,
            preferredLanguages: prefs.preferredLanguages,
            followedArtists: prefs.followedArtists,
            notifications: prefs.notifications,
            privacy: prefs.privacy,
          };
          setProfileExt(merged);
          try {
            localStorage.setItem(getStorageKey(scopeId), JSON.stringify(merged));
          } catch {
            // Ignore storage quota errors cleanly
          }
        } else if (localStorage.getItem(getStorageKey(scopeId))) {
          void saveUserProfileToFirestore(firebaseUser.uid, localInitial).catch(() => {});
        } else if (cloud.displayName || cloud.photoURL) {
          setProfileExt((prev) => {
            const next: ExtendedProfileData = {
              ...prev,
              displayName: cloud.displayName || prev.displayName,
              avatarUrl: cloud.photoURL ?? prev.avatarUrl,
            };
            try {
              localStorage.setItem(getStorageKey(scopeId), JSON.stringify(next));
            } catch {
              // Ignore storage quota errors cleanly
            }
            return next;
          });
        }
      })
      .catch(() => {
        // Offline or unreachable — cached localStorage state remains intact
      });

    return () => {
      active = false;
    };
    // Hydrate on account scope / verification transitions only to avoid clobbering active edits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeId, firebaseUser?.uid, firebaseUser?.emailVerified]);

  const persistProfileExt = (updater: (prev: ExtendedProfileData) => ExtendedProfileData): ExtendedProfileData => {
    let computed!: ExtendedProfileData;
    setProfileExt((prev) => {
      const next = updater(prev);
      computed = next;
      try {
        localStorage.setItem(getStorageKey(scopeId), JSON.stringify(next));
      } catch {
        // Ignore storage quota errors cleanly
      }
      return next;
    });
    return computed;
  };

  const syncPreferencesToCloud = async (nextProfile: CloudProfilePreferences) => {
    if (!firebaseUser?.uid || !firebaseUser.emailVerified) return;
    await saveUserProfileToFirestore(firebaseUser.uid, nextProfile);
  };

  const openEditModal = () => {
    setDraftName(profileExt.displayName || user?.name || "");
    setDraftUsername(profileExt.username || deriveHandle(user?.name, user?.email));
    setDraftBio(profileExt.bio);
    setDraftEmail(user?.email || "");
    setDraftAvatarUrl(profileExt.avatarUrl);
    setDraftArtists(profileExt.favoriteArtists);
    setDraftGenres(profileExt.preferredGenres);
    setDraftLanguages(profileExt.preferredLanguages);
    setArtistInput("");
    setEditModalOpen(true);
  };

  const handleAvatarFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const dataUri = await processAvatarFile(file);
      const finalAvatarUrl = await uploadAvatarToBackendIfAvailable(dataUri, file.name);
      setDraftAvatarUrl(finalAvatarUrl);
      showToast("Photo ready — click Save Changes to apply", "success");
    } catch (err) {
      showToast(normalizeErrorMessage(err, "Could not process selected photo."), "error");
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile || uploadingAvatar) return;

    const cleanName = draftName.trim() || "OVARA Listener";
    const cleanHandle = draftUsername
      .trim()
      .replace(/^@+/, "")
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, "")
      .slice(0, 40);
    const rawAvatar = draftAvatarUrl.trim();

    if (rawAvatar && !isValidAvatarValue(rawAvatar)) {
      showToast("Profile photo must be an uploaded image or a valid http:// / https:// URL.", "error");
      return;
    }

    const nextProfile: ExtendedProfileData = {
      ...profileExt,
      displayName: cleanName,
      username: cleanHandle || deriveHandle(cleanName, draftEmail),
      bio: draftBio.trim().slice(0, 240),
      avatarUrl: rawAvatar,
      favoriteArtists: draftArtists.slice(0, 25),
      preferredGenres: draftGenres.slice(0, 20),
      preferredLanguages: draftLanguages.slice(0, 20),
    };

    setSavingProfile(true);
    try {
      persistProfileExt(() => nextProfile);
      await updateUserProfile({
        displayName: cleanName,
        email: draftEmail.trim(),
        avatarUrl: rawAvatar,
      });
      await syncPreferencesToCloud(nextProfile);
      setEditModalOpen(false);
      showToast(
        needsEmailVerification
          ? "Saved locally — verify your email to sync across devices"
          : "Profile saved permanently",
        "success"
      );
    } catch (err) {
      showToast(
        normalizeErrorMessage(err, "Failed to sync profile changes to the cloud."),
        "error"
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const toggleFollowArtist = (artistName: string) => {
    const clean = artistName.trim();
    if (!clean) return;
    const exists = profileExt.followedArtists.some(
      (a) => a.toLowerCase() === clean.toLowerCase()
    );
    const nextProfile: ExtendedProfileData = {
      ...profileExt,
      followedArtists: exists
        ? profileExt.followedArtists.filter((a) => a.toLowerCase() !== clean.toLowerCase())
        : [clean, ...profileExt.followedArtists].slice(0, 60),
    };
    persistProfileExt(() => nextProfile);
    syncPreferencesToCloud(nextProfile).catch((err) => {
      showToast(normalizeErrorMessage(err, "Could not sync followed artist."), "error");
    });
    showToast(exists ? `Unfollowed ${clean}` : `Following ${clean}`);
  };

  const isFollowingArtist = (artistName: string) =>
    profileExt.followedArtists.some((a) => a.toLowerCase() === artistName.toLowerCase());

  const handleAddDraftArtist = () => {
    const clean = artistInput.trim();
    if (!clean) return;
    if (!draftArtists.some((a) => a.toLowerCase() === clean.toLowerCase())) {
      setDraftArtists((prev) => [...prev, clean]);
    }
    setArtistInput("");
  };

  const handleToggleItem = (list: string[], setList: (next: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const handleGoogleSignIn = async () => {
    const ok = await signInWithGoogle();
    if (ok) {
      showToast("Signed in with Google", "success");
    }
  };

  // Compute real music activity stats from LibraryContext
  const { mostPlayedSongs, topArtists } = useMemo(() => {
    const songMap = new Map<string, { song: Song; plays: number }>();
    const artistCounts = new Map<string, { name: string; plays: number; coverUrl?: string }>();

    for (const entry of listeningHistory) {
      const existing = songMap.get(entry.song.id);
      if (existing) {
        existing.plays += 1;
      } else {
        songMap.set(entry.song.id, { song: entry.song, plays: 1 });
      }

      for (const artistName of splitArtistNames(entry.song.artist)) {
        const key = artistName.toLowerCase();
        const prev = artistCounts.get(key);
        const verified = verifiedArtistPortraits.get(key);
        if (prev) {
          prev.plays += 1;
        } else {
          artistCounts.set(key, {
            name: artistName,
            plays: 1,
            coverUrl: verified?.profileImage || verified?.coverUrl || "",
          });
        }
      }
    }

    const sortedSongs = Array.from(songMap.values()).sort((a, b) => b.plays - a.plays);
    const sortedArtists = Array.from(artistCounts.values()).sort((a, b) => b.plays - a.plays);

    return {
      mostPlayedSongs: sortedSongs,
      topArtists: sortedArtists,
    };
  }, [listeningHistory, verifiedArtistPortraits]);

  // Discover artists directly from user's real songs (liked + recent) + curated suggestions,
  // using verified artist portraits ONLY (never song/album artwork).
  const artistDirectory = useMemo(() => {
    const map = new Map<
      string,
      {
        name: string;
        coverUrl?: string;
        cropPosition?: Artist["cropPosition"];
        imageVerificationStatus?: Artist["imageVerificationStatus"];
        count: number;
      }
    >();
    const resolveMeta = (artistName: string) => verifiedArtistPortraits.get(artistName.toLowerCase());
    const pool = [...likedSongs, ...recentlyPlayed];
    for (const song of pool) {
      for (const name of splitArtistNames(song.artist)) {
        const key = name.toLowerCase();
        const prev = map.get(key);
        const meta = resolveMeta(name);
        if (prev) {
          prev.count += 1;
        } else {
          map.set(key, {
            name,
            coverUrl: meta?.profileImage || meta?.coverUrl || "",
            cropPosition: meta?.cropPosition,
            imageVerificationStatus: meta?.imageVerificationStatus,
            count: 1,
          });
        }
      }
    }
    for (const fav of profileExt.favoriteArtists) {
      const key = fav.toLowerCase();
      const meta = resolveMeta(fav);
      if (!map.has(key)) {
        map.set(key, {
          name: fav,
          coverUrl: meta?.profileImage || meta?.coverUrl || "",
          cropPosition: meta?.cropPosition,
          imageVerificationStatus: meta?.imageVerificationStatus,
          count: 0,
        });
      }
    }
    for (const followed of profileExt.followedArtists) {
      const key = followed.toLowerCase();
      const meta = resolveMeta(followed);
      if (!map.has(key)) {
        map.set(key, {
          name: followed,
          coverUrl: meta?.profileImage || meta?.coverUrl || "",
          cropPosition: meta?.cropPosition,
          imageVerificationStatus: meta?.imageVerificationStatus,
          count: 0,
        });
      }
    }
    if (map.size < 6) {
      for (const s of SUGGESTED_ARTISTS) {
        const key = s.toLowerCase();
        const meta = resolveMeta(s);
        if (!map.has(key)) {
          map.set(key, {
            name: s,
            coverUrl: meta?.profileImage || meta?.coverUrl || "",
            cropPosition: meta?.cropPosition,
            imageVerificationStatus: meta?.imageVerificationStatus,
            count: 0,
          });
        }
        if (map.size >= 8) break;
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [likedSongs, recentlyPlayed, profileExt.favoriteArtists, profileExt.followedArtists, verifiedArtistPortraits]);

  const effectiveDisplayName = profileExt.displayName || user?.name || "OVARA Listener";
  const effectiveAvatar = profileExt.avatarUrl || "";
  const effectiveEmail = user?.email || "";
  const effectiveHandle = profileExt.username || deriveHandle(effectiveDisplayName, effectiveEmail);
  const mostPlayedQueue = useMemo(() => mostPlayedSongs.map((m) => m.song), [mostPlayedSongs]);

  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: "overview", label: "Overview" },
    { id: "liked", label: "Liked Songs" },
    { id: "playlists", label: "Playlists" },
    { id: "history", label: "History & Stats" },
    { id: "artists", label: "Artists" },
    { id: "account", label: "Account Settings" },
  ];

  return (
    <div className="space-y-8 max-w-6xl pb-6">
      {/* Spotify-Inspired OVARA Profile Hero */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#FFF1F3] via-white to-[#FAFAFA] dark:from-[#1F090E] dark:via-[#121212] dark:to-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.08] p-6 sm:p-8 shadow-xs dark:shadow-none">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#FF1738]/10 dark:bg-[#FF1738]/14 blur-3xl"
        />

        <div className="relative flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-6 min-w-0">
            {/* Avatar */}
            <button
              type="button"
              onClick={openEditModal}
              aria-label="Edit profile picture"
              className="group relative w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-[#F0F0F0] dark:bg-[#191919] border-2 border-[#FF1738]/50 flex items-center justify-center shrink-0 overflow-hidden shadow-[0_12px_28px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
            >
              {effectiveAvatar ? (
                <img
                  src={effectiveAvatar}
                  alt={effectiveDisplayName}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white select-none">
                  {effectiveDisplayName.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <Camera className="w-5 h-5 text-white" />
              </span>
            </button>

            {/* Identity & Taste Summary */}
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#FF253A]">
                  Profile
                </span>
                <span className="text-xs text-[#666666] dark:text-[#A1A1A1]">@{effectiveHandle}</span>
                {effectiveEmail && (
                  <span className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate">{effectiveEmail}</span>
                )}
              </div>

              <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white tracking-tight truncate">
                {effectiveDisplayName}
              </h1>

              {profileExt.bio && (
                <p className="text-sm text-[#4A4A4A] dark:text-[#CFCFCF] max-w-2xl leading-relaxed">
                  {profileExt.bio}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1 text-xs text-[#666666] dark:text-[#A1A1A1]">
                {profileExt.preferredGenres.length > 0 && (
                  <span>
                    <strong className="text-[#111111] dark:text-white font-medium">Genres:</strong>{" "}
                    {profileExt.preferredGenres.slice(0, 3).join(", ")}
                  </span>
                )}
                {profileExt.preferredLanguages.length > 0 && (
                  <span>
                    <strong className="text-[#111111] dark:text-white font-medium">Languages:</strong>{" "}
                    {profileExt.preferredLanguages.slice(0, 3).join(", ")}
                  </span>
                )}
                {profileExt.favoriteArtists.length > 0 && (
                  <span>
                    <strong className="text-[#111111] dark:text-white font-medium">Favorites:</strong>{" "}
                    {profileExt.favoriteArtists.slice(0, 3).join(", ")}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Primary Profile Actions */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!isAuthenticated && (
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors shadow-[0_0_20px_rgba(255,23,56,0.28)]"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In</span>
              </Link>
            )}

            <button
              type="button"
              onClick={openEditModal}
              className={`inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                isAuthenticated
                  ? "bg-[#FF1738] hover:bg-[#E5092B] text-white shadow-[0_0_20px_rgba(255,23,56,0.28)]"
                  : "bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white"
              }`}
            >
              <Edit3 className="w-4 h-4" />
              <span>Edit Profile</span>
            </button>

            <Link
              to="/settings"
              className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] dark:text-white text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              <Settings className="w-4 h-4" />
              <span>Playback Settings</span>
            </Link>

            {user && (
              <button
                type="button"
                onClick={() => {
                  logout();
                  showToast("Signed out");
                }}
                className="inline-flex items-center gap-2 px-3.5 min-h-[42px] rounded-xl bg-black/[0.05] dark:bg-white/[0.05] hover:bg-[#FF253A]/15 text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>Log out</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Listening Statistics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => setActiveTab("liked")}
          className="text-left p-5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F5F5F5] dark:hover:bg-[#161616] border border-black/[0.08] dark:border-white/[0.07] transition-colors shadow-xs dark:shadow-none"
        >
          <div className="flex items-center justify-between text-[#666666] dark:text-[#A1A1A1]">
            <span className="text-xs">Liked Songs</span>
            <Heart className="w-4 h-4 text-[#FF253A]" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white mt-2 tabular-nums">
            {likedSongs.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("playlists")}
          className="text-left p-5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F5F5F5] dark:hover:bg-[#161616] border border-black/[0.08] dark:border-white/[0.07] transition-colors shadow-xs dark:shadow-none"
        >
          <div className="flex items-center justify-between text-[#666666] dark:text-[#A1A1A1]">
            <span className="text-xs">Playlists</span>
            <ListMusic className="w-4 h-4 text-[#FF253A]" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white mt-2 tabular-nums">
            {userPlaylists.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className="text-left p-5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F5F5F5] dark:hover:bg-[#161616] border border-black/[0.08] dark:border-white/[0.07] transition-colors shadow-xs dark:shadow-none"
        >
          <div className="flex items-center justify-between text-[#666666] dark:text-[#A1A1A1]">
            <span className="text-xs">Songs Played</span>
            <Disc3 className="w-4 h-4 text-[#FF253A]" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white mt-2 tabular-nums">
            {listeningHistory.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className="text-left p-5 rounded-2xl bg-white dark:bg-[#121212] hover:bg-[#F5F5F5] dark:hover:bg-[#161616] border border-black/[0.08] dark:border-white/[0.07] transition-colors shadow-xs dark:shadow-none"
        >
          <div className="flex items-center justify-between text-[#666666] dark:text-[#A1A1A1]">
            <span className="text-xs">Time Listened</span>
            <Clock className="w-4 h-4 text-[#FF253A]" />
          </div>
          <p className="font-display text-2xl sm:text-3xl font-bold text-[#111111] dark:text-white mt-2 tabular-nums">
            {formatListeningDuration(totalListenedSeconds)}
          </p>
        </button>
      </section>

      {/* Navigation Tabs */}
      <nav
        aria-label="Profile sections"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-black/[0.08] dark:border-white/[0.08] no-scrollbar"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2.5 rounded-t-xl text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                active
                  ? "text-[#111111] dark:text-white border-[#FF1738] bg-black/[0.035] dark:bg-white/[0.04]"
                  : "text-[#666666] dark:text-[#A1A1A1] border-transparent hover:text-[#111111] dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* TAB: OVERVIEW */}
      {activeTab === "overview" && (
        <div className="space-y-9">
          {/* OVARA UNFOLDED Multi-Year Archive */}
          <ProfileUnfoldedArchive />

          {/* Most Played Songs */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Most Played Songs</h2>
              {mostPlayedSongs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Full stats</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {mostPlayedSongs.length === 0 ? (
              <EmptyState
                icon={<Music2 className="w-5 h-5" />}
                title="No listening stats yet"
                description="Play songs across OVARA to build your most played tracks and listening insights."
                actionLabel="Discover music"
                onAction={() => navigate("/trending")}
              />
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-2 space-y-1">
                {mostPlayedSongs.slice(0, 5).map(({ song, plays }, idx) => (
                  <TrackRow
                    key={song.id}
                    song={song}
                    queue={mostPlayedQueue}
                    index={idx}
                    showIndex
                    subtitleExtra={`${plays} ${plays === 1 ? "play" : "plays"}`}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Recently Played */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Recently Played</h2>
              {recentlyPlayed.length > 0 && (
                <Link
                  to="/recent"
                  className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>See all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>

            {recentlyPlayed.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-6 text-sm text-[#666666] dark:text-[#A1A1A1]">
                Songs you listen to will appear here for instant replay.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {recentlyPlayed.slice(0, 6).map((song, idx) => (
                  <div
                    key={song.id}
                    className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.07] dark:border-white/[0.06] shadow-xs dark:shadow-none px-2 py-1"
                  >
                    <TrackRow song={song} queue={recentlyPlayed} index={idx} />
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Followed Artists */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Followed Artists</h2>
              <button
                type="button"
                onClick={() => setActiveTab("artists")}
                className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>Manage artists</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
              {artistDirectory.slice(0, 4).map((artist) => {
                const following = isFollowingArtist(artist.name);
                return (
                  <div
                    key={artist.name}
                    className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-4 flex flex-col items-center text-center gap-3"
                  >
                    <ArtistAvatar
                      src={artist.coverUrl}
                      alt={artist.name}
                      cropPosition={artist.cropPosition}
                      imageVerificationStatus={artist.imageVerificationStatus}
                      className="w-16 h-16 rounded-full border border-black/[0.09] dark:border-white/[0.1]"
                    />
                    <div className="min-w-0 w-full">
                      <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
                        {artist.count > 0 ? `${artist.count} saved` : "Artist"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleFollowArtist(artist.name)}
                      className={`w-full min-h-[36px] rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                        following
                          ? "bg-black/[0.06] text-[#111111] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.14]"
                          : "bg-[#FF1738] text-white hover:bg-[#D91028]"
                      }`}
                    >
                      {following ? <UserCheck className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                      <span>{following ? "Following" : "Follow"}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* User Playlists */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Your Playlists</h2>
              <Link
                to="/playlists"
                className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>Open Playlists</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {userPlaylists.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#111111] dark:text-white">Create your first playlist</p>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-1">
                    Organize your favourite Bollywood, Punjabi, and mood soundtracks.
                  </p>
                </div>
                <Link
                  to="/playlists"
                  className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Go to Playlists</span>
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {userPlaylists.slice(0, 5).map((pl) => (
                  <PlaylistCard key={pl.id} playlist={pl} />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: LIKED SONGS */}
      {activeTab === "liked" && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Liked Songs</h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
                {likedSongs.length} {likedSongs.length === 1 ? "song" : "songs"}
              </p>
            </div>
            {likedSongs.length > 0 && (
              <button
                type="button"
                onClick={() => setQueueAndPlay(likedSongs, 0)}
                className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>Play All</span>
              </button>
            )}
          </div>

          {likedSongs.length === 0 ? (
            <EmptyState
              icon={<Heart className="w-5 h-5" />}
              title="No liked songs yet"
              description="Tap the heart icon on any song to save it to your collection."
              actionLabel="Explore songs"
              onAction={() => navigate("/explore")}
            />
          ) : (
            <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-2 space-y-1">
              {likedSongs.map((song, idx) => (
                <TrackRow
                  key={song.id}
                  song={song}
                  queue={likedSongs}
                  index={idx}
                  showIndex
                  subtitleExtra={song.album}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB: PLAYLISTS */}
      {activeTab === "playlists" && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Your Playlists</h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
                {userPlaylists.length} {userPlaylists.length === 1 ? "playlist" : "playlists"}
              </p>
            </div>
            <Link
              to="/playlists"
              className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Manage Playlists</span>
            </Link>
          </div>

          {userPlaylists.length === 0 ? (
            <EmptyState
              icon={<ListMusic className="w-5 h-5" />}
              title="No playlists created yet"
              description="Create custom playlists on the Playlists page to organize your music."
              actionLabel="Create playlist"
              onAction={() => navigate("/playlists")}
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {userPlaylists.map((pl) => (
                <PlaylistCard key={pl.id} playlist={pl} />
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB: HISTORY & STATS */}
      {activeTab === "history" && (
        <div className="space-y-8">
          {/* Top Artists Breakdown */}
          {topArtists.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Top Artists in Your Listening</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {topArtists.slice(0, 6).map((artist, index) => {
                  const maxPlays = topArtists[0]?.plays || 1;
                  const pct = Math.max(12, Math.round((artist.plays / maxPlays) * 100));
                  return (
                    <div
                      key={artist.name}
                      className="p-4 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-xs font-bold text-[#FF253A] tabular-nums w-4">
                            {index + 1}
                          </span>
                          <span className="text-sm font-semibold text-[#111111] dark:text-white truncate">
                            {artist.name}
                          </span>
                        </div>
                        <span className="text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums shrink-0">
                          {artist.plays} {artist.plays === 1 ? "play" : "plays"}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.06] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#FF1738]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Full Most Played List */}
          {mostPlayedSongs.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Most Played</h2>
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-2 space-y-1">
                {mostPlayedSongs.slice(0, 10).map(({ song, plays }, idx) => (
                  <TrackRow
                    key={song.id}
                    song={song}
                    queue={mostPlayedQueue}
                    index={idx}
                    showIndex
                    subtitleExtra={`${plays} ${plays === 1 ? "play" : "plays"}`}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Chronological Listening History */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Listening History</h2>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
                  {listeningHistory.length} recent plays
                </p>
              </div>
              {listeningHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearRecentlyPlayed();
                    showToast("Listening history cleared");
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-black/[0.06] dark:bg-white/[0.06] hover:bg-[#FF253A]/15 text-xs font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] whitespace-nowrap shrink-0 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear History</span>
                </button>
              )}
            </div>

            {listeningHistory.length === 0 ? (
              <EmptyState
                icon={<History className="w-5 h-5" />}
                title="Listening history is empty"
                description="Songs you play will show up here with timestamps."
                actionLabel="Browse Trending"
                onAction={() => navigate("/trending")}
              />
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none p-2 space-y-1">
                {listeningHistory.slice(0, 30).map((entry, idx) => (
                  <TrackRow
                    key={entry.id}
                    song={entry.song}
                    queue={recentlyPlayed}
                    index={idx}
                    subtitleExtra={formatRelativePlayedAt(entry.playedAt)}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: ARTISTS */}
      {activeTab === "artists" && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-[#111111] dark:text-white">Artists</h2>
              <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5 tabular-nums">
                {profileExt.followedArtists.length} followed
              </p>
            </div>
            <Link
              to="/artists"
              className="inline-flex items-center gap-1.5 px-4 min-h-[38px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] text-xs font-medium dark:text-white whitespace-nowrap shrink-0 transition-colors"
            >
              <span>Browse All Artists</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {artistDirectory.map((artist) => {
              const following = isFollowingArtist(artist.name);
              return (
                <div
                  key={artist.name}
                  className="p-4 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.07] shadow-xs dark:shadow-none flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <ArtistAvatar
                      src={artist.coverUrl}
                      alt={artist.name}
                      cropPosition={artist.cropPosition}
                      imageVerificationStatus={artist.imageVerificationStatus}
                      className="w-12 h-12 rounded-full border border-black/[0.09] dark:border-white/[0.1]"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{artist.name}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                        {artist.count > 0 ? `${artist.count} songs in library` : "Recommended"}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleFollowArtist(artist.name)}
                    className={`px-3.5 min-h-[36px] rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      following
                        ? "bg-black/[0.06] text-[#111111] hover:bg-black/[0.11] dark:bg-white/[0.08] dark:text-white dark:hover:bg-white/[0.15]"
                        : "bg-[#FF1738] text-white hover:bg-[#D91028]"
                    }`}
                  >
                    {following ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{following ? "Following" : "Follow"}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB: ACCOUNT SETTINGS */}
      {activeTab === "account" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Personal Information */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <User className="w-5 h-5 text-[#FF253A]" />
                <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Personal Information</h2>
              </div>
              <button
                type="button"
                onClick={openEditModal}
                className="text-xs font-semibold text-[#FF253A] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Edit
              </button>
            </div>

            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between py-2 border-b border-black/[0.06] dark:border-white/[0.06] gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Display Name</dt>
                <dd className="text-[#111111] dark:text-white font-medium text-right truncate">{effectiveDisplayName}</dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-black/[0.06] dark:border-white/[0.06] gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Username</dt>
                <dd className="text-[#111111] dark:text-white font-medium text-right truncate">@{effectiveHandle}</dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-black/[0.06] dark:border-white/[0.06] gap-4">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Email</dt>
                <dd className="text-[#111111] dark:text-white font-medium text-right truncate">
                  {effectiveEmail || "Not added"}
                </dd>
              </div>
              <div className="py-2 space-y-1">
                <dt className="text-[#666666] dark:text-[#A1A1A1]">Bio</dt>
                <dd className="text-[#333333] dark:text-white/90 text-xs leading-relaxed">
                  {profileExt.bio || "Add a short bio to personalize your profile."}
                </dd>
              </div>
            </dl>
          </div>

          {/* Profile Preferences */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Sliders className="w-5 h-5 text-[#FF253A]" />
                <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Music Preferences</h2>
              </div>
              <button
                type="button"
                onClick={openEditModal}
                className="text-xs font-semibold text-[#FF253A] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Customize
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mb-1.5">Favourite Artists</p>
                <p className="text-[#111111] dark:text-white font-medium">
                  {profileExt.favoriteArtists.length > 0
                    ? profileExt.favoriteArtists.join(", ")
                    : "None selected yet"}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mb-1.5">Preferred Genres</p>
                <p className="text-[#111111] dark:text-white font-medium">
                  {profileExt.preferredGenres.length > 0
                    ? profileExt.preferredGenres.join(", ")
                    : "All genres"}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mb-1.5">Preferred Languages</p>
                <p className="text-[#111111] dark:text-white font-medium">
                  {profileExt.preferredLanguages.length > 0
                    ? profileExt.preferredLanguages.join(", ")
                    : "All languages"}
                </p>
              </div>
            </div>
          </div>

          {/* Notification Settings */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none space-y-4">
            <div className="flex items-center gap-2.5">
              <Bell className="w-5 h-5 text-[#FF253A]" />
              <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Notification Settings</h2>
            </div>

            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {[
                {
                  key: "trendingAlerts" as const,
                  title: "Trending releases",
                  desc: "Updates when songs surge across charts.",
                },
                {
                  key: "playlistUpdates" as const,
                  title: "Playlist updates",
                  desc: "Fresh additions to your followed collections.",
                },
                {
                  key: "aiDjSuggestions" as const,
                  title: "AI DJ sessions",
                  desc: "New mix recommendations tuned to your taste.",
                },
              ].map((item) => {
                const enabled = profileExt.notifications[item.key];
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-4 py-3.5 cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#111111] dark:text-white">{item.title}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">{item.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const nextProfile: ExtendedProfileData = {
                          ...profileExt,
                          notifications: { ...profileExt.notifications, [item.key]: checked },
                        };
                        persistProfileExt(() => nextProfile);
                        syncPreferencesToCloud(nextProfile).catch((err) => {
                          showToast(normalizeErrorMessage(err, "Could not sync notification setting."), "error");
                        });
                        showToast("Notification preference saved");
                      }}
                      className="w-4 h-4 accent-[#FF1738] shrink-0"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Privacy Settings */}
          <div className="p-6 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none space-y-4">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-[#FF253A]" />
              <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Privacy Settings</h2>
            </div>

            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {[
                {
                  key: "privateListening" as const,
                  title: "Private listening session",
                  desc: "Keep your current session discreet.",
                },
                {
                  key: "showListeningActivity" as const,
                  title: "Display listening stats",
                  desc: "Show top songs and artists on your profile.",
                },
                {
                  key: "personalizedMixes" as const,
                  title: "Personalized recommendations",
                  desc: "Use your liked songs and plays to tailor discovery.",
                },
              ].map((item) => {
                const enabled = profileExt.privacy[item.key];
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-4 py-3.5 cursor-pointer"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#111111] dark:text-white">{item.title}</p>
                      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">{item.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        const nextProfile: ExtendedProfileData = {
                          ...profileExt,
                          privacy: { ...profileExt.privacy, [item.key]: checked },
                        };
                        persistProfileExt(() => nextProfile);
                        syncPreferencesToCloud(nextProfile).catch((err) => {
                          showToast(normalizeErrorMessage(err, "Could not sync privacy setting."), "error");
                        });
                        showToast("Privacy setting saved");
                      }}
                      className="w-4 h-4 accent-[#FF1738] shrink-0"
                    />
                  </label>
                );
              })}
            </div>
          </div>

          {/* Account Management */}
          <div className="lg:col-span-2 p-6 rounded-2xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Lock className="w-5 h-5 text-[#FF253A]" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#111111] dark:text-white">Account Management</h2>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    {firebaseUser
                      ? `Signed in as ${firebaseUser.email || effectiveDisplayName}`
                      : isAuthenticated
                      ? `Signed in as ${effectiveEmail || effectiveDisplayName}`
                      : "Sign in to keep your liked songs, playlists, and history synced across devices."}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {!firebaseUser && (
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#111111] text-white hover:bg-[#2A2A2A] dark:bg-white dark:text-black dark:hover:bg-white/90 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Continue with Google</span>
                  </button>
                )}

                <Link
                  to="/settings"
                  className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] dark:text-white text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
                >
                  <Settings className="w-4 h-4" />
                  <span>Audio & Playback Settings</span>
                </Link>

                {user && (
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      showToast("Signed out");
                    }}
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF253A]/15 hover:bg-[#FF253A]/25 text-[#FF253A] text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Log out</span>
                  </button>
                )}
              </div>
            </div>

            {!isAuthenticated && (
              <div className="pt-4 border-t border-black/[0.08] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-[#666666] dark:text-[#A1A1A1]">
                  Sign in or create an account to save playlists, likes, and listening history across devices.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Sign In</span>
                  </Link>
                  <Link
                    to="/signup"
                    className="inline-flex items-center gap-2 px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] dark:text-white text-sm font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </Link>
                </div>
              </div>
            )}

            {needsEmailVerification && (
              <div className="pt-4 border-t border-black/[0.08] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[#111111] dark:text-white">Verify your email address</p>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                    Confirm {firebaseUser?.email} to enable cross-device library sync.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      const ok = await refreshVerificationStatus();
                      if (ok) showToast("Email verified", "success");
                    }}
                    className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>I&apos;ve Verified</span>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      const ok = await resendVerificationEmail();
                      if (ok) showToast("Verification email sent", "success");
                    }}
                    className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] dark:text-white text-xs font-medium whitespace-nowrap transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Resend Link</span>
                  </button>
                </div>
              </div>
            )}

            {firebaseUser && firebaseUser.email && (
              <div className="pt-5 border-t border-black/[0.08] dark:border-white/[0.08] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#111111] dark:text-white">
                      Password &amp; Sign-In Methods
                    </p>
                    <p className="text-xs text-[#666666] dark:text-[#A1A1A1] mt-0.5">
                      {hasPasswordProvider
                        ? "Email & password login is enabled for this account."
                        : "Currently signed in via Google only. Add a password to also sign in with your email or reset it later."}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {hasGoogleProvider && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.07] text-xs font-medium text-[#111111] dark:text-white">
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Google
                      </span>
                    )}
                    {hasPasswordProvider && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.07] text-xs font-medium text-[#111111] dark:text-white">
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Email &amp; Password
                      </span>
                    )}
                  </div>
                </div>

                {!hasPasswordProvider ? (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      setLinkPasswordError(null);
                      clearAuthError();
                      if (linkNewPassword.length < 8) {
                        setLinkPasswordError("Password must be at least 8 characters.");
                        return;
                      }
                      if (linkNewPassword !== linkConfirmPassword) {
                        setLinkPasswordError("Passwords do not match.");
                        return;
                      }
                      const ok = await linkEmailPassword(linkNewPassword);
                      if (ok) {
                        setPasswordJustLinked(true);
                        setLinkNewPassword("");
                        setLinkConfirmPassword("");
                        showToast("Password login added to your account", "success");
                      }
                    }}
                    className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
                  >
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                        New Password
                      </span>
                      <input
                        type="password"
                        value={linkNewPassword}
                        onChange={(e) => {
                          setLinkNewPassword(e.target.value);
                          setLinkPasswordError(null);
                          if (authError) clearAuthError();
                        }}
                        minLength={8}
                        required
                        placeholder="Min 8 characters"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.1] text-sm text-[#111111] dark:text-white placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#FF1738]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                        Confirm Password
                      </span>
                      <input
                        type="password"
                        value={linkConfirmPassword}
                        onChange={(e) => {
                          setLinkConfirmPassword(e.target.value);
                          setLinkPasswordError(null);
                          if (authError) clearAuthError();
                        }}
                        minLength={8}
                        required
                        placeholder="Repeat password"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.1] text-sm text-[#111111] dark:text-white placeholder:text-[#8A8A8A] focus:outline-none focus:border-[#FF1738]"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={loading}
                      className="inline-flex items-center justify-center gap-2 px-4 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap transition-colors"
                    >
                      <Lock className="w-4 h-4" />
                      <span>{loading ? "Saving..." : "Add Password Login"}</span>
                    </button>
                    {(linkPasswordError || authError) && (
                      <p className="sm:col-span-3 text-xs text-[#FF253A]">
                        {normalizeErrorMessage(linkPasswordError || authError)}
                      </p>
                    )}
                  </form>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.06] dark:border-white/[0.08]">
                    <div className="text-xs text-[#666666] dark:text-[#A1A1A1] space-y-1">
                      <p className="text-sm font-medium text-[#111111] dark:text-white">
                        Need to change your password?
                      </p>
                      <p>
                        {profileResetSent
                          ? `Reset email sent to ${firebaseUser.email}. Check Inbox, Spam, or Junk for noreply@gen-lang-client-0588448884.firebaseapp.com.`
                          : `Send a password reset link to ${firebaseUser.email}.`}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={async () => {
                        if (!firebaseUser.email) return;
                        clearAuthError();
                        const ok = await resetPassword(firebaseUser.email);
                        if (ok) {
                          setProfileResetSent(true);
                          showToast("Password reset link requested", "success");
                        } else if (authError) {
                          showToast(normalizeErrorMessage(authError, "Could not send reset email."), "error");
                        }
                      }}
                      className="inline-flex items-center gap-2 px-4 min-h-[40px] rounded-xl bg-black/[0.07] hover:bg-black/[0.12] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>{profileResetSent ? "Resend Reset Link" : "Send Password Reset Email"}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* EDIT PROFILE MODAL */}
      {editModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 dark:bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-profile-heading"
        >
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.09] dark:border-white/[0.1] p-6 sm:p-7 space-y-6 shadow-2xl">
            <div className="flex items-center justify-between gap-4">
              <h2 id="edit-profile-heading" className="font-display text-xl font-bold text-[#111111] dark:text-white">
                Edit Profile
              </h2>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                aria-label="Close edit profile"
                className="w-9 h-9 rounded-full bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] flex items-center justify-center text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-5">
              {/* Photo Upload + Preview */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-2xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.08] dark:border-white/[0.08]">
                <div className="relative w-20 h-20 rounded-full bg-[#E6E6E6] dark:bg-[#242424] border-2 border-[#FF1738]/45 flex items-center justify-center overflow-hidden shrink-0">
                  {draftAvatarUrl ? (
                    <img
                      src={draftAvatarUrl}
                      alt={draftName || "Profile photo"}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="font-display text-2xl font-bold text-[#111111] dark:text-white select-none">
                      {(draftName || effectiveDisplayName || "O").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={avatarFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleAvatarFileSelected}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingAvatar || savingProfile}
                      onClick={() => avatarFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#FF1738] hover:bg-[#E5092B] text-white text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingAvatar ? "Processing..." : "Upload Photo"}</span>
                    </button>

                    {draftAvatarUrl && (
                      <button
                        type="button"
                        disabled={uploadingAvatar || savingProfile}
                        onClick={() => setDraftAvatarUrl("")}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.07] dark:hover:bg-white/[0.13] text-[#444444] dark:text-[#CCCCCC] text-xs font-medium transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#666666] dark:text-[#A1A1A1]">
                    JPG, PNG, WebP or GIF. Automatically cropped &amp; synced permanently across your devices.
                  </p>
                </div>
              </div>

              {/* Core Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1] mb-1.5">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Your display name"
                    maxLength={80}
                    required
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1] mb-1.5">
                    Username
                  </label>
                  <input
                    type="text"
                    value={draftUsername}
                    onChange={(e) => setDraftUsername(e.target.value)}
                    placeholder="username"
                    maxLength={40}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1] mb-1.5">
                    Email
                  </label>
                  <input
                    type="email"
                    value={draftEmail}
                    onChange={(e) => setDraftEmail(e.target.value)}
                    disabled={Boolean(firebaseUser)}
                    placeholder="you@example.com"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738] disabled:opacity-60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1] mb-1.5">
                    Or Paste Image URL
                  </label>
                  <input
                    type="url"
                    value={draftAvatarUrl.startsWith("data:image/") ? "" : draftAvatarUrl}
                    onChange={(e) => setDraftAvatarUrl(e.target.value)}
                    placeholder={
                      draftAvatarUrl.startsWith("data:image/")
                        ? "Uploaded photo active (paste URL to replace)"
                        : "https://..."
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1] mb-1.5">
                  Bio
                </label>
                <textarea
                  rows={2}
                  value={draftBio}
                  onChange={(e) => setDraftBio(e.target.value)}
                  placeholder="Share your vibe or favourite kind of music..."
                  className="w-full p-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738] resize-none"
                />
              </div>

              {/* Favourite Artists */}
              <div className="space-y-2.5">
                <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                  Favourite Artists
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={artistInput}
                    onChange={(e) => setArtistInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddDraftArtist();
                      }
                    }}
                    placeholder="Add an artist (e.g., Arijit Singh)"
                    className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#F5F5F5] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#111111] dark:text-white placeholder:text-[#666666]/65 dark:placeholder:text-[#A1A1A1]/60 focus:outline-none focus:border-[#FF1738]"
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftArtist}
                    className="px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] text-[#111111] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] dark:text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    Add
                  </button>
                </div>

                {draftArtists.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {draftArtists.map((artist) => (
                      <button
                        key={artist}
                        type="button"
                        onClick={() =>
                          setDraftArtists((prev) => prev.filter((item) => item !== artist))
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FF1738]/12 dark:bg-[#FF1738]/15 border border-[#FF1738]/35 text-xs font-medium text-[#111111] dark:text-white hover:bg-[#FF1738]/22 dark:hover:bg-[#FF1738]/25"
                      >
                        <span>{artist}</span>
                        <X className="w-3 h-3" />
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {SUGGESTED_ARTISTS.filter((a) => !draftArtists.includes(a))
                    .slice(0, 6)
                    .map((artist) => (
                      <button
                        key={artist}
                        type="button"
                        onClick={() => setDraftArtists((prev) => [...prev, artist])}
                        className="px-2.5 py-1 rounded-lg bg-black/[0.04] hover:bg-black/[0.09] dark:bg-white/[0.04] dark:hover:bg-white/[0.09] border border-black/[0.07] dark:border-white/[0.06] text-xs text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors"
                      >
                        + {artist}
                      </button>
                    ))}
                </div>
              </div>

              {/* Preferred Genres */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                  Preferred Music Genres
                </label>
                <div className="flex flex-wrap gap-2">
                  {GENRE_OPTIONS.map((genre) => {
                    const selected = draftGenres.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => handleToggleItem(draftGenres, setDraftGenres, genre)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? "bg-[#FF1738] border-[#FF1738] text-white"
                            : "bg-[#F5F5F5] dark:bg-[#191919] border-black/[0.09] dark:border-white/[0.08] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preferred Languages */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#666666] dark:text-[#A1A1A1]">
                  Preferred Languages
                </label>
                <div className="flex flex-wrap gap-2">
                  {LANGUAGE_OPTIONS.map((lang) => {
                    const selected = draftLanguages.includes(lang);
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => handleToggleItem(draftLanguages, setDraftLanguages, lang)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? "bg-[#FF1738] border-[#FF1738] text-white"
                            : "bg-[#F5F5F5] dark:bg-[#191919] border-black/[0.09] dark:border-white/[0.08] text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white"
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-black/[0.08] dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-4 min-h-[42px] rounded-xl bg-black/[0.06] hover:bg-black/[0.11] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-sm font-medium text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile || uploadingAvatar}
                  className="px-5 min-h-[42px] rounded-xl bg-[#FF1738] hover:bg-[#D91028] text-sm font-semibold text-white transition-colors disabled:opacity-60"
                >
                  {savingProfile ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
