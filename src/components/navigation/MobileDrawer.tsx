import { AnimatePresence, motion } from "framer-motion";
import { NavLink } from "react-router-dom";
import {
  Compass,
  Disc3,
  Heart,
  Home,
  Library,
  ListMusic,
  LogIn,
  Mic2,
  Phone,
  Radio,
  Search,
  Settings,
  TrendingUp,
  User,
  X,
} from "lucide-react";
import { OvaraLogo } from "../common/OvaraLogo";
import { useAuth } from "../../context/AuthContext";

interface DrawerItemConfig {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
  accent?: boolean;
}

const DRAWER_LINKS: DrawerItemConfig[] = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/trending", label: "Trending", icon: TrendingUp },
  { to: "/explore", label: "Explore", icon: Compass },
  { to: "/search", label: "Search", icon: Search },
  { to: "/ai-dj", label: "AI DJ Studio", icon: Radio, accent: true },
  { to: "/library", label: "Library", icon: Library, end: true },
  { to: "/liked", label: "Liked Songs", icon: Heart },
  { to: "/playlists", label: "Playlists", icon: ListMusic },
  { to: "/artists", label: "Artists", icon: Mic2 },
  { to: "/albums", label: "Albums", icon: Disc3 },
  { to: "/profile", label: "Profile", icon: User },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function MobileDrawer({
  open,
  onClose,
  onOpenContact,
}: {
  open: boolean;
  onClose: () => void;
  onOpenContact: () => void;
}) {
  const { isAuthenticated } = useAuth();
  return (
    <AnimatePresence>
      {open && (
        <div className="lg:hidden fixed inset-0 z-[60] flex" role="dialog" aria-modal="true" aria-label="Menu">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/45 dark:bg-black/75 backdrop-blur-sm"
          />
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-[280px] max-w-[82vw] h-full bg-white dark:bg-[#111111] border-r border-black/[0.09] dark:border-white/[0.08] flex flex-col shadow-2xl"
          >
            <div className="flex items-center justify-between h-14 px-5 border-b border-black/[0.07] dark:border-white/[0.06]">
              <OvaraLogo size="sm" />
              <button
                type="button"
                onClick={onClose}
                aria-label="Close menu"
                className="w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.06]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {DRAWER_LINKS.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.to}>
                    {item.to === "/profile" && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenContact();
                        }}
                        className="w-full flex items-center gap-3.5 px-4 min-h-[46px] rounded-xl text-sm font-medium text-[#666666] hover:text-[#111111] hover:bg-black/[0.045] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.04] transition-colors mb-1"
                      >
                        <Phone className="w-[18px] h-[18px] shrink-0" />
                        <span>Contact</span>
                      </button>
                    )}
                    <NavLink
                      to={item.to}
                      end={item.end}
                      onClick={onClose}
                      className={({ isActive }) =>
                        `flex items-center gap-3.5 px-4 min-h-[46px] rounded-xl text-sm font-medium transition-colors ${
                          isActive
                            ? item.accent
                              ? "bg-[#FF1738]/12 text-[#FF1738] dark:bg-[#FF1738]/15"
                              : "bg-[#EFEFEF] text-[#111111] dark:bg-[#191919] dark:text-white"
                            : item.accent
                            ? "text-[#FF1738] hover:bg-[#FF1738]/10"
                            : "text-[#666666] hover:text-[#111111] hover:bg-black/[0.045] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.04]"
                        }`
                      }
                    >
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  </div>
                );
              })}
              {!isAuthenticated && (
                <NavLink
                  to="/login"
                  onClick={onClose}
                  className="flex items-center gap-3.5 px-4 min-h-[46px] rounded-xl text-sm font-semibold text-[#FF253A] hover:bg-[#FF253A]/10 transition-colors"
                >
                  <LogIn className="w-[18px] h-[18px] shrink-0" />
                  <span>Sign In / Create Account</span>
                </NavLink>
              )}
            </nav>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
