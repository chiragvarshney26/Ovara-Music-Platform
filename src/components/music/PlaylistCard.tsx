import { Link } from "react-router-dom";
import { Play } from "lucide-react";
import type { PlaylistMeta } from "../../types/music";
import { Artwork } from "../common/Artwork";

export function PlaylistCard({ playlist }: { playlist: PlaylistMeta }) {
  return (
    <Link
      to={`/playlists/${playlist.slug}`}
      className="group flex flex-col rounded-2xl p-2.5 bg-white hover:bg-[#F7F7F7] dark:bg-[#121212] dark:hover:bg-[#191919] border border-black/[0.08] hover:border-black/[0.14] dark:border-white/[0.05] dark:hover:border-white/[0.1] shadow-[0_2px_10px_rgba(0,0,0,0.03)] dark:shadow-none transition-[transform,background-color,border-color,box-shadow] duration-200 ease-out hover:-translate-y-0.5"
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#EAEAEA] dark:bg-[#191919] mb-3">
        <Artwork
          src={playlist.coverUrl}
          alt={playlist.title}
          label={playlist.title}
          fallbackVariant={playlist.accentStyle === "image" ? "default" : playlist.accentStyle}
          className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span
          aria-hidden="true"
          className="absolute right-2.5 bottom-2.5 w-10 h-10 rounded-full bg-[#FF1738] text-white flex items-center justify-center opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 shadow-[0_6px_18px_rgba(255,23,56,0.4)]"
        >
          <Play className="w-4 h-4 fill-white ml-0.5" />
        </span>
      </div>
      <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">{playlist.title}</p>
      <p className="text-xs text-[#666666] dark:text-[#A1A1A1] truncate mt-0.5">
        {playlist.isUserCreated
          ? `${playlist.songs?.length || 0} songs`
          : playlist.categoryTag}
      </p>
    </Link>
  );
}
