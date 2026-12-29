import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, BookOpen, Play, Shuffle } from "lucide-react";
import { useAudioPlayer, useAudioProgress } from "../../context/AudioPlayerContext";
import { bhaktiService } from "../../services/bhaktiService";
import type { BhaktiExperience } from "../../types/bhakti";
import type { Song } from "../../types/music";
import { getExperienceCover } from "./bhaktiAssets";
import { BhaktiSubNav, BhaktiTrackRow } from "./BhaktiSubNav";

export function BhaktiExperiencePage() {
  const { slug = "morning-bhakti" } = useParams<{ slug: string }>();
  const { currentTrack, seek, playTrack, setQueueAndPlay } = useAudioPlayer();
  const { currentTime } = useAudioProgress();

  const [experience, setExperience] = useState<BhaktiExperience | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedLyricsSong, setSelectedLyricsSong] = useState<Song | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    bhaktiService
      .getExperience(slug)
      .then((exp) => {
        if (!active) return;
        setExperience(exp);
        const defaultLyricsTrack = exp.tracks.find((t) => Boolean(t.syncedLyrics?.length || t.lyrics)) || null;
        setSelectedLyricsSong(defaultLyricsTrack);
      })
      .catch(() => {
        if (active) setExperience(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const activeLyricsTrack = useMemo(() => {
    if (
      currentTrack &&
      (currentTrack.syncedLyrics?.length || currentTrack.lyrics) &&
      experience?.tracks.some((t) => t.id === currentTrack.id)
    ) {
      return currentTrack;
    }
    return selectedLyricsSong;
  }, [currentTrack, experience?.tracks, selectedLyricsSong]);

  const activeLineIndex = useMemo(() => {
    const lines = activeLyricsTrack?.syncedLyrics;
    if (!lines || lines.length === 0 || currentTrack?.id !== activeLyricsTrack?.id) return -1;
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (currentTime >= lines[i].timeSec) idx = i;
    }
    return idx;
  }, [activeLyricsTrack, currentTime, currentTrack?.id]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 rounded-xl bg-black/[0.05] dark:bg-white/[0.04] w-1/2" />
        <div className="h-64 rounded-3xl bg-black/[0.06] dark:bg-[#18100B]" />
      </div>
    );
  }

  if (!experience) {
    return (
      <div className="space-y-6 pb-8">
        <BhaktiSubNav currentLabel="Sacred Flow" />
        <div className="rounded-3xl bg-white dark:bg-[#140E0A] border border-black/[0.08] dark:border-white/[0.08] shadow-xs dark:shadow-none p-10 text-center space-y-3">
          <h1 className="font-display text-2xl font-bold text-[#111111] dark:text-[#FFF4E0]">Experience Not Found</h1>
          <Link
            to="/playlists/bhajan-collection"
            className="inline-flex items-center gap-2 px-5 h-10 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705] text-sm font-bold"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Bhajan Collection</span>
          </Link>
        </div>
      </div>
    );
  }

  const heroCover = getExperienceCover(experience.slug, experience.coverImage);

  return (
    <div className="space-y-8 pb-8">
      <BhaktiSubNav currentLabel={experience.title} />

      <Link
        to="/playlists/bhajan-collection"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#111111] dark:text-[#B9A78E] dark:hover:text-[#FFF4E0] transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Bhajan Collection</span>
      </Link>

      {/* Experience Hero */}
      <section className="relative rounded-3xl overflow-hidden border border-black/[0.09] dark:border-[#F5B942]/25 bg-[#120B08] shadow-md dark:shadow-none">
        <img
          src={heroCover}
          alt={experience.title}
          className="absolute inset-0 w-full h-full object-cover opacity-50"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0A0705] via-[#26090E]/85 to-[#0A0705]/45"
        />

        <div className="relative z-10 p-6 sm:p-10 max-w-3xl space-y-4">
          <p className="text-xs font-semibold text-[#F5B942]">
            {experience.kind === "festival" ? "FESTIVAL SPECIAL" : "SACRED EXPERIENCE"} ·{" "}
            {experience.scheduleHint}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#FFF4E0]">
            {experience.title}
          </h1>
          <p className="text-sm sm:text-base text-[#E6D5BE] leading-relaxed">
            {experience.description}
          </p>
          <p className="text-xs text-[#C8B8A2] tabular-nums">
            {experience.tracks.length} bhajans
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={experience.tracks.length === 0}
              onClick={() => setQueueAndPlay(experience.tracks, 0)}
              className="inline-flex items-center gap-2 px-5 h-11 rounded-2xl bg-[#FF7A18] hover:bg-[#E86510] disabled:opacity-40 text-[#0B0705] text-sm font-bold shadow-[0_8px_28px_rgba(255,122,24,0.35)] transition-colors"
            >
              <Play className="w-4 h-4 fill-[#0B0705]" />
              <span>Start Continuous Queue</span>
            </button>

            <button
              type="button"
              disabled={experience.tracks.length === 0}
              onClick={() => {
                const shuffled = [...experience.tracks].sort(() => Math.random() - 0.5);
                setQueueAndPlay(shuffled, 0);
              }}
              className="inline-flex items-center gap-2 px-4 h-11 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-[#FFF4E0] text-sm font-medium transition-colors"
            >
              <Shuffle className="w-4 h-4 text-[#F5B942]" />
              <span>Shuffle Flow</span>
            </button>
          </div>
        </div>
      </section>

      {/* Split View: Track Queue + Synchronized Sacred Text Panel (when available) */}
      <div
        className={`grid grid-cols-1 ${
          activeLyricsTrack ? "lg:grid-cols-12" : ""
        } gap-6 items-start`}
      >
        <div className={`${activeLyricsTrack ? "lg:col-span-7" : ""} space-y-1`}>
          <h2 className="font-display text-lg font-bold text-[#111111] dark:text-[#FFF4E0] mb-3">
            Curated Sacred Sequence
          </h2>
          {experience.tracks.map((song, idx) => (
            <BhaktiTrackRow
              key={song.id}
              song={song}
              index={idx}
              queue={experience.tracks}
              onShowLyrics={(target) => {
                setSelectedLyricsSong(target);
                if (currentTrack?.id !== target.id) {
                  playTrack(target, experience.tracks);
                }
              }}
            />
          ))}
        </div>

        {activeLyricsTrack && (
          <aside className="lg:col-span-5 lg:sticky lg:top-6 rounded-3xl bg-white dark:bg-[#130D09] border border-black/[0.08] dark:border-[#F5B942]/25 shadow-xs dark:shadow-none p-6 space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-black/[0.08] dark:border-white/[0.08] pb-3">
              <div>
                <p className="text-xs font-semibold text-[#B45309] dark:text-[#F5B942] inline-flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Lyrics</span>
                </p>
                <h3 className="font-display text-base font-bold text-[#111111] dark:text-[#FFF4E0] mt-1">
                  {activeLyricsTrack.title}
                </h3>
              </div>
              {currentTrack?.id !== activeLyricsTrack.id && (
                <button
                  type="button"
                  onClick={() => playTrack(activeLyricsTrack, experience.tracks)}
                  className="px-3 h-8 rounded-xl bg-[#D97706] text-white dark:bg-[#FF7A18] dark:text-[#0B0705] text-xs font-bold shrink-0"
                >
                  Play
                </button>
              )}
            </div>

            {activeLyricsTrack.syncedLyrics && activeLyricsTrack.syncedLyrics.length > 0 ? (
              <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                {activeLyricsTrack.syncedLyrics.map((line, i) => {
                  const isActive = i === activeLineIndex;
                  return (
                    <button
                      key={`${line.timeSec}-${i}`}
                      type="button"
                      onClick={() => {
                        if (currentTrack?.id !== activeLyricsTrack.id) {
                          playTrack(activeLyricsTrack, experience.tracks);
                        } else {
                          seek(line.timeSec);
                        }
                      }}
                      className={`block w-full text-left text-base leading-relaxed transition-colors ${
                        isActive
                          ? "text-[#111111] dark:text-[#FFF4E0] font-semibold"
                          : "text-[#666666]/80 hover:text-[#111111] dark:text-[#B9A78E]/75 dark:hover:text-[#FFF4E0]"
                      }`}
                    >
                      {line.text}
                    </button>
                  );
                })}
              </div>
            ) : activeLyricsTrack.lyrics ? (
              <p className="text-sm text-[#333333] dark:text-[#F5E6CC] whitespace-pre-line leading-relaxed max-h-[420px] overflow-y-auto">
                {activeLyricsTrack.lyrics}
              </p>
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
}
