import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Disc3,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Pencil,
  Play,
  Shuffle,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import { FEATURED_PLAYLISTS } from "../../utils/catalog";
import { playlistService, type PlaylistDetailResponse } from "../../services/playlistService";
import { musicService } from "../../services/musicService";
import { extractApiError } from "../../services/api";
import { useLibrary } from "../../context/LibraryContext";
import { useAudioPlayer } from "../../context/AudioPlayerContext";
import { useToast } from "../../context/ToastContext";
import { Artwork } from "../../components/common/Artwork";
import { TrackRow } from "../../components/music/TrackRow";
import { TrackRowSkeleton } from "../../components/common/Skeletons";
import { EmptyState } from "../../components/common/EmptyState";
import type { Song } from "../../types/music";

const PAGE_SIZE = 50;
const SAVED_SOUNDTRACKS_KEY = "ovara_saved_soundtracks_v1";

function readSavedSoundtracks(): string[] {
  try {
    const raw = localStorage.getItem(SAVED_SOUNDTRACKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function writeSavedSoundtracks(slugs: string[]) {
  try {
    localStorage.setItem(SAVED_SOUNDTRACKS_KEY, JSON.stringify(slugs));
  } catch {
    // ignore storage errors
  }
}

function shuffleSongs(list: Song[]): Song[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function PlaylistDetailPage() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const { userPlaylists, removeSongFromPlaylist, renamePlaylist, deletePlaylist } = useLibrary();
  const { setQueueAndPlay, addToQueue, playNextInQueue } = useAudioPlayer();
  const { showToast } = useToast();

  const userPlaylist = userPlaylists.find((p) => p.slug === slug || p.id === slug);
  const featuredMeta = FEATURED_PLAYLISTS.find((p) => p.slug === slug);

  const [songs, setSongs] = useState<Song[]>(userPlaylist?.songs || []);
  const [title, setTitle] = useState(userPlaylist?.title || featuredMeta?.title || "Playlist");
  const [subtitle, setSubtitle] = useState(userPlaylist?.subtitle || featuredMeta?.subtitle || "");
  const [meta, setMeta] = useState<PlaylistDetailResponse | null>(null);
  const [totalTracks, setTotalTracks] = useState<number>(userPlaylist?.songs?.length || 0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(!userPlaylist);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSubtitle, setDraftSubtitle] = useState("");
  const [visibleCount, setVisibleCount] = useState(40);
  const [savedSlugs, setSavedSlugs] = useState<string[]>(() => readSavedSoundtracks());
  const loadMoreTriggerRef = useRef<HTMLDivElement | null>(null);

  const isSavedCollection = useMemo(() => savedSlugs.includes(slug), [savedSlugs, slug]);

  useEffect(() => {
    if (userPlaylist) {
      const list = userPlaylist.songs || [];
      setTitle(userPlaylist.title);
      setSubtitle(userPlaylist.subtitle);
      setMeta(null);
      setSongs(list);
      setTotalTracks(list.length);
      setHasMore(false);
      setPage(1);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setPage(1);
    setHasMore(false);
    setMeta(null);

    playlistService
      .getCuratedPlaylist(slug, 1, PAGE_SIZE)
      .then((res) => {
        if (cancelled) return;
        setTitle(res.title);
        setSubtitle(res.subtitle);
        setMeta(res);
        setSongs(res.songs);
        setTotalTracks(res.total ?? res.songs.length);
        setHasMore(Boolean(res.hasMore));
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err, "Playlist could not be loaded."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, userPlaylist]);

  const loadNextPage = useCallback(async () => {
    if (userPlaylist || loading || loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await playlistService.getCuratedPlaylist(slug, nextPage, PAGE_SIZE);
      setSongs((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        const appended = res.songs.filter((s) => !seen.has(s.id));
        return [...prev, ...appended];
      });
      setPage(nextPage);
      setTotalTracks(res.total ?? totalTracks);
      setHasMore(Boolean(res.hasMore));
    } catch {
      // Allow manual retry cleanly
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loading, loadingMore, page, slug, totalTracks, userPlaylist]);

  const handleViewAllSongs = useCallback(async () => {
    if (userPlaylist || (!hasMore && visibleCount >= songs.length)) return;
    if (!hasMore) {
      setVisibleCount(songs.length);
      return;
    }
    setLoadingAll(true);
    try {
      const res = await playlistService.getCuratedPlaylist(slug, 1, 0);
      setSongs(res.songs);
      setTotalTracks(res.total ?? res.songs.length);
      setVisibleCount(res.songs.length);
      setHasMore(false);
    } catch {
      showToast("Could not load all songs", "error");
    } finally {
      setLoadingAll(false);
    }
  }, [hasMore, showToast, slug, songs.length, userPlaylist, visibleCount]);

  useEffect(() => {
    setVisibleCount(40);
  }, [slug]);

  useEffect(() => {
    const el = loadMoreTriggerRef.current;
    const hasHiddenRendered = visibleCount < songs.length;
    if (!el || (!hasMore && !hasHiddenRendered) || loadingMore || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          if (hasHiddenRendered) {
            setVisibleCount((prev) => Math.min(songs.length, prev + 40));
          } else if (hasMore && !userPlaylist) {
            void loadNextPage();
          }
        }
      },
      { rootMargin: "320px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadNextPage, loading, loadingMore, songs.length, userPlaylist, visibleCount]);

  const handlePlayAll = useCallback(() => {
    if (songs.length === 0) return;
    setQueueAndPlay(songs, 0);
    if (meta?.isMovieSoundtrack) {
      void musicService.recordSoundtrackListen({
        slug: meta.slug,
        songId: songs[0].id,
        album: meta.movieTitle || title,
        title: songs[0].title,
        durationSec: 30,
      });
    }
  }, [meta, setQueueAndPlay, songs, title]);

  const handleShuffle = useCallback(() => {
    if (songs.length === 0) return;
    const shuffled = shuffleSongs(songs);
    setQueueAndPlay(shuffled, 0);
    if (meta?.isMovieSoundtrack) {
      void musicService.recordSoundtrackListen({
        slug: meta.slug,
        songId: shuffled[0].id,
        album: meta.movieTitle || title,
        title: shuffled[0].title,
        durationSec: 30,
      });
    }
    showToast(`Shuffling ${title}`, "success");
  }, [meta, setQueueAndPlay, showToast, songs, title]);

  const handlePlayNextCollection = useCallback(() => {
    if (songs.length === 0) return;
    for (let i = songs.length - 1; i >= 0; i--) {
      playNextInQueue(songs[i]);
    }
    showToast(`Queued "${title}" to play next`, "success");
  }, [playNextInQueue, showToast, songs, title]);

  const handleAddCollectionToQueue = useCallback(() => {
    if (songs.length === 0) return;
    for (const song of songs) {
      addToQueue(song);
    }
    showToast(`Added ${songs.length} songs from "${title}" to queue`, "success");
  }, [addToQueue, showToast, songs, title]);

  const handleToggleSave = useCallback(() => {
    setSavedSlugs((prev) => {
      const exists = prev.includes(slug);
      const next = exists ? prev.filter((s) => s !== slug) : [slug, ...prev];
      writeSavedSoundtracks(next);
      showToast(exists ? `Removed "${title}" from saved` : `Saved "${title}"`, exists ? "default" : "success");
      return next;
    });
  }, [showToast, slug, title]);

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!userPlaylist || !draftTitle.trim()) return;
    renamePlaylist(userPlaylist.id, draftTitle, draftSubtitle);
    showToast("Playlist renamed", "success");
    setEditing(false);
  };

  const coverUrl =
    userPlaylist?.coverUrl || meta?.coverUrl || featuredMeta?.coverUrl || songs[0]?.coverUrl;
  const isMovie = Boolean(meta?.isMovieSoundtrack);

  return (
    <div className="space-y-7">
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-2 text-sm text-[#666666] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white transition-colors min-h-[36px]"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </button>

      <div className="flex flex-col sm:flex-row sm:items-end gap-6 p-6 sm:p-8 rounded-3xl bg-white dark:bg-[#121212] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none">
        <div className="w-32 h-32 sm:w-44 sm:h-44 rounded-2xl overflow-hidden shrink-0 bg-[#EAEAEA] dark:bg-[#191919] shadow-lg dark:shadow-2xl border border-black/[0.08] dark:border-white/[0.08]">
          <Artwork
            src={coverUrl}
            alt={title}
            label={title}
            fallbackVariant={
              featuredMeta?.accentStyle && featuredMeta.accentStyle !== "image"
                ? featuredMeta.accentStyle
                : "default"
            }
            className="w-full h-full"
            priority
          />
        </div>

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#FF253A]">
            {isMovie ? (
              <>
                <Disc3 className="w-3.5 h-3.5" />
                <span>Official Movie Soundtrack</span>
                {meta?.language && (
                  <span className="text-[#666666] dark:text-[#A1A1A1] font-normal">· {meta.language}</span>
                )}
                {meta?.releaseYear && (
                  <span className="text-[#666666] dark:text-[#A1A1A1] font-normal tabular-nums">
                    · {meta.releaseYear}
                  </span>
                )}
              </>
            ) : (
              <span>{userPlaylist ? "Your Playlist" : "Curated Collection"}</span>
            )}
          </div>

          {editing ? (
            <form onSubmit={handleRenameSubmit} className="space-y-2.5 max-w-md pt-1">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                required
                aria-label="Playlist title"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#F4F4F4] dark:bg-[#191919] border border-black/[0.12] dark:border-white/[0.12] text-[#111111] dark:text-white text-base font-semibold focus:outline-none focus:border-[#FF253A]"
              />
              <input
                type="text"
                value={draftSubtitle}
                onChange={(e) => setDraftSubtitle(e.target.value)}
                placeholder="Description (optional)"
                aria-label="Playlist description"
                className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#F4F4F4] dark:bg-[#191919] border border-black/[0.09] dark:border-white/[0.08] text-sm text-[#555555] dark:text-[#A1A1A1] focus:outline-none focus:border-[#FF253A]"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 min-h-[38px] rounded-xl bg-[#FF253A] text-white text-xs font-semibold"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-xl bg-black/[0.06] dark:bg-white/[0.07] text-[#555555] dark:text-[#A1A1A1] hover:text-[#111111] dark:hover:text-white text-xs font-medium"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            </form>
          ) : (
            <>
              <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#111111] dark:text-white tracking-tight">
                {title}
              </h1>
              <p className="text-sm text-[#666666] dark:text-[#A1A1A1] max-w-2xl leading-relaxed">{subtitle}</p>
            </>
          )}

          {isMovie && (meta?.musicDirectors?.length || meta?.topSingers?.length) ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#333333] dark:text-[#C8C8C8] pt-0.5">
              {meta.musicDirectors && meta.musicDirectors.length > 0 && (
                <span>
                  <span className="text-[#777777] dark:text-[#888888]">Music Director: </span>
                  {meta.musicDirectors.join(", ")}
                </span>
              )}
              {meta.topSingers && meta.topSingers.length > 0 && (
                <span>
                  <span className="text-[#777777] dark:text-[#888888]">Singers: </span>
                  {meta.topSingers.join(", ")}
                </span>
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#666666] dark:text-[#A1A1A1] tabular-nums pt-1">
            <span>{(totalTracks || songs.length).toLocaleString()} unique songs</span>
            {isMovie && meta?.playbackSummary && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {[
                    meta.playbackSummary.fullAvailable > 0
                      ? `${meta.playbackSummary.fullAvailable} full-length`
                      : null,
                    meta.playbackSummary.previewOnly > 0
                      ? `${meta.playbackSummary.previewOnly} 30s preview${meta.playbackSummary.previewOnly === 1 ? "" : "s"}`
                      : null,
                    meta.playbackSummary.unavailable > 0
                      ? `${meta.playbackSummary.unavailable} unavailable`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </>
            )}
            {isMovie && meta?.listeningStats && meta.listeningStats.plays30d > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{meta.listeningStats.plays30d.toLocaleString()} plays (30d)</span>
              </>
            )}
          </div>

          {isMovie &&
            meta?.playbackSummary &&
            (meta.playbackSummary.previewOnly > 0 || meta.playbackSummary.unavailable > 0) && (
              <p className="text-[11px] text-[#777777] dark:text-[#9A9A9A] max-w-2xl leading-relaxed pt-0.5">
                {meta.playbackSummary.fullAvailable === 0 && meta.playbackSummary.previewOnly === 0
                  ? "Full playback currently unavailable."
                  : "Full playback currently unavailable for some tracks. Available clips are labeled 30s preview and automatically upgrade when a verified official full-length source is resolved."}
              </p>
            )}

          <div className="flex flex-wrap items-center gap-2 pt-3">
            {songs.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handlePlayAll}
                  className="inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-[#FF253A] hover:bg-[#D91028] text-white text-sm font-semibold transition-colors shadow-[0_0_24px_rgba(255,37,58,0.3)]"
                >
                  <Play className="w-4 h-4 fill-white" />
                  <span>Play All</span>
                </button>
                <button
                  type="button"
                  onClick={handleShuffle}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.14] text-[#111111] dark:text-white text-sm font-medium transition-colors"
                >
                  <Shuffle className="w-4 h-4" />
                  <span>Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={handlePlayNextCollection}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] text-[#222222] dark:text-white/90 text-sm font-medium transition-colors"
                  title="Play this collection next"
                >
                  <SkipForward className="w-4 h-4" />
                  <span className="hidden sm:inline">Play Next</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddCollectionToQueue}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] text-[#222222] dark:text-white/90 text-sm font-medium transition-colors"
                  title="Add collection to queue"
                >
                  <ListPlus className="w-4 h-4" />
                  <span className="hidden sm:inline">Add to Queue</span>
                </button>
              </>
            )}

            {!userPlaylist && (
              <button
                type="button"
                onClick={handleToggleSave}
                className={`inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl text-sm font-medium transition-colors ${
                  isSavedCollection
                    ? "bg-[#111111] text-white hover:bg-[#2A2A2A] dark:bg-white dark:text-[#111111] dark:hover:bg-white/90"
                    : "bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] text-[#111111] dark:text-white"
                }`}
              >
                <Heart className={`w-4 h-4 ${isSavedCollection ? "fill-white dark:fill-[#111111]" : ""}`} />
                <span>{isSavedCollection ? "Saved" : "Like"}</span>
              </button>
            )}

            {userPlaylist && !editing && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDraftTitle(userPlaylist.title);
                    setDraftSubtitle(userPlaylist.subtitle);
                    setEditing(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.12] text-[#111111] dark:text-white text-sm font-medium transition-colors"
                >
                  <Pencil className="w-4 h-4" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    deletePlaylist(userPlaylist.id);
                    showToast(`Deleted "${userPlaylist.title}"`);
                    navigate("/playlists");
                  }}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-[#FF253A]/15 text-[#666666] dark:text-[#A1A1A1] hover:text-[#FF253A] text-sm font-medium transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <TrackRowSkeleton count={8} />
      ) : error ? (
        <EmptyState icon={<ListMusic className="w-5 h-5" />} title="Unable to load playlist" description={error} />
      ) : songs.length === 0 ? (
        <EmptyState
          icon={<ListMusic className="w-5 h-5" />}
          title="This playlist is empty"
          description="Use the menu on any song to add it to this playlist."
          actionLabel="Find songs"
          onAction={() => navigate("/search")}
        />
      ) : (
        <div className="space-y-4">
          <div className="space-y-1">
            {songs.slice(0, visibleCount).map((song, idx) => (
              <TrackRow
                key={`${song.id}-${idx}`}
                song={song}
                queue={songs}
                index={idx}
                showIndex
                subtitleExtra={song.album}
                onRemoveFromPlaylist={
                  userPlaylist
                    ? () => {
                        removeSongFromPlaylist(userPlaylist.id, song.id);
                        showToast(`Removed from "${userPlaylist.title}"`);
                      }
                    : undefined
                }
              />
            ))}
          </div>

          {(visibleCount < songs.length || (hasMore && !userPlaylist)) && (
            <div ref={loadMoreTriggerRef} className="flex flex-wrap items-center justify-center gap-3 pt-2 pb-4">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => {
                  if (visibleCount < songs.length) {
                    setVisibleCount((prev) => Math.min(songs.length, prev + 40));
                  } else {
                    void loadNextPage();
                  }
                }}
                className="inline-flex items-center gap-2 px-6 min-h-[44px] rounded-xl bg-white dark:bg-white/[0.06] hover:bg-[#F0F0F0] dark:hover:bg-white/[0.12] border border-black/[0.1] dark:border-white/[0.1] text-[#111111] dark:text-white text-sm font-medium transition-colors disabled:opacity-50 shadow-xs dark:shadow-none"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading more tracks...</span>
                  </>
                ) : (
                  <span>
                    Show More ({Math.min(visibleCount, songs.length)} of {totalTracks || songs.length})
                  </span>
                )}
              </button>

              {!userPlaylist && (
                <button
                  type="button"
                  disabled={loadingAll}
                  onClick={() => void handleViewAllSongs()}
                  className="inline-flex items-center gap-2 px-5 min-h-[44px] rounded-xl border border-black/[0.12] dark:border-white/[0.12] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] text-[#222222] dark:text-white/90 text-sm font-medium transition-colors disabled:opacity-50"
                >
                  {loadingAll ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Loading all...</span>
                    </>
                  ) : (
                    <span>View All Songs ({totalTracks || songs.length})</span>
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
