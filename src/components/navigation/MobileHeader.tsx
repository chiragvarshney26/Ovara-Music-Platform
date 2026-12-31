import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Menu, User } from "lucide-react";
import { OvaraLogo } from "../common/OvaraLogo";
import { useAuth } from "../../context/AuthContext";
import { useLibrary } from "../../context/LibraryContext";

export function MobileHeader({ onOpenDrawer }: { onOpenDrawer: () => void }) {
  const { user } = useAuth();
  const { recentlyPlayed, likedSongs } = useLibrary();
  const [notifOpen, setNotifOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handleClick = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [notifOpen]);

  return (
    <header className="lg:hidden sticky top-0 z-30 h-14 px-3 flex items-center justify-between bg-white/92 dark:bg-[#080808]/90 backdrop-blur-md border-b border-black/[0.08] dark:border-white/[0.06]">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onOpenDrawer}
          aria-label="Open menu"
          className="w-11 h-11 flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>
        <Link to="/" aria-label="OVARA Home" className="pl-1">
          <OvaraLogo size="sm" />
        </Link>
      </div>

      <div className="flex items-center gap-0.5">
        <div ref={popRef} className="relative">
          <button
            type="button"
            onClick={() => setNotifOpen((prev) => !prev)}
            aria-label="Activity"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <Bell className="w-[19px] h-[19px]" />
          </button>

          {notifOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-72 rounded-2xl bg-white dark:bg-[#171717] border border-black/[0.09] dark:border-white/[0.10] shadow-xl dark:shadow-2xl p-4 z-50">
              <p className="text-sm font-semibold text-[#111111] dark:text-white mb-2">Recent Activity</p>
              <div className="space-y-2.5 text-xs text-[#666666] dark:text-[#A0A0A0]">
                {recentlyPlayed.length > 0 ? (
                  <p>
                    Last played{" "}
                    <span className="text-[#111111] dark:text-white font-medium">
                      {recentlyPlayed[0].title}
                    </span>{" "}
                    by {recentlyPlayed[0].artist}.
                  </p>
                ) : (
                  <p>Play any song to start building your listening history.</p>
                )}
                <p className="pt-2 border-t border-black/[0.07] dark:border-white/[0.07] tabular-nums">
                  {likedSongs.length} liked songs saved in this session.
                </p>
              </div>
            </div>
          )}
        </div>

        <Link
          to="/profile"
          aria-label="Profile"
          className="w-11 h-11 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
        >
          {user?.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.name || "Profile"}
              className="w-7 h-7 rounded-full object-cover border border-black/[0.12] dark:border-white/[0.18]"
              referrerPolicy="no-referrer"
            />
          ) : user?.name ? (
            <span className="w-7 h-7 rounded-full bg-[#EFEFEF] dark:bg-[#191919] border border-black/[0.10] dark:border-white/[0.15] flex items-center justify-center text-xs font-semibold text-[#111111] dark:text-white">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
          ) : (
            <User className="w-[19px] h-[19px]" />
          )}
        </Link>
      </div>
    </header>
  );
}
