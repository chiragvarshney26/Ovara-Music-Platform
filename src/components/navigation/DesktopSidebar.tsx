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
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Radio,
  Search,
  Settings,
  TrendingUp,
  User,
} from "lucide-react";
import { OvaraLogo } from "../common/OvaraLogo";
import { useAuth } from "../../context/AuthContext";

interface NavItemConfig {
  to: string;
  label: string;
  icon: typeof Home;
  end?: boolean;
  accent?: boolean;
}

const PRIMARY_NAV: NavItemConfig[] = [
  { to: "/", label: "Home", icon: Home, end: true },
  { to: "/trending", label: "Trending", icon: TrendingUp },
  { to: "/explore", label: "Explore", icon: Compass },
  { to: "/search", label: "Search", icon: Search },
  { to: "/ai-dj", label: "AI DJ", icon: Radio, accent: true },
];

const LIBRARY_NAV = [
  { to: "/library", label: "Library", icon: Library, end: true },
  { to: "/liked", label: "Liked Songs", icon: Heart },
  { to: "/playlists", label: "Playlists", icon: ListMusic },
  { to: "/artists", label: "Artists", icon: Mic2 },
  { to: "/albums", label: "Albums", icon: Disc3 },
];

const ACCOUNT_NAV = [
  { to: "/profile", label: "Profile", icon: User },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function DesktopSidebar({
  collapsed,
  onToggleCollapse,
  onOpenContact,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenContact: () => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const linkClass = (isActive: boolean, accent?: boolean) =>
    `group flex items-center ${
      collapsed ? "justify-center px-0" : "gap-3 px-3.5"
    } min-h-[44px] rounded-xl text-sm font-medium whitespace-nowrap transition-colors ${
      isActive
        ? accent
          ? "bg-[#FF1738]/12 text-[#FF1738] dark:bg-[#FF1738]/15 dark:shadow-[0_0_20px_rgba(255,23,56,0.16)]"
          : "bg-[#EFEFEF] text-[#111111] dark:bg-[#191919] dark:text-white"
        : accent
        ? "text-[#FF1738] hover:bg-[#FF1738]/10"
        : "text-[#666666] hover:text-[#111111] hover:bg-black/[0.045] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.04]"
    }`;

  return (
    <aside
      className={`hidden lg:flex flex-col shrink-0 h-screen sticky top-0 bg-white dark:bg-[#111111] border-r border-black/[0.09] dark:border-white/[0.08] transition-[width] duration-200 ${
        collapsed ? "w-[76px]" : "w-[244px]"
      }`}
    >
      <div
        className={`flex items-center h-16 border-b border-black/[0.07] dark:border-white/[0.06] ${
          collapsed ? "justify-center px-2" : "justify-between px-5"
        }`}
      >
        <NavLink to="/" className="flex items-center" aria-label="OVARA Home">
          <OvaraLogo size="md" showWordmark={!collapsed} />
        </NavLink>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {collapsed && (
        <div className="flex justify-center pt-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            className="w-10 h-10 flex items-center justify-center rounded-xl text-[#666666] hover:text-[#111111] hover:bg-black/[0.05] dark:text-[#A0A0A0] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Main navigation">
        <div className="space-y-1">
          {!collapsed && (
            <p className="px-3.5 pb-1 text-xs font-medium text-[#7A7A7A] dark:text-[#A0A0A0]/70">Discover</p>
          )}
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) => linkClass(isActive, item.accent)}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </NavLink>
            );
          })}
        </div>

        <div className="space-y-1 pt-4 border-t border-black/[0.07] dark:border-white/[0.06]">
          {!collapsed && (
            <p className="px-3.5 pb-1 text-xs font-medium text-[#7A7A7A] dark:text-[#A0A0A0]/70">Your Music</p>
          )}
          {LIBRARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) => linkClass(isActive)}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </NavLink>
            );
          })}
        </div>

        <div className="space-y-1 pt-4 border-t border-black/[0.07] dark:border-white/[0.06]">
          <button
            type="button"
            onClick={onOpenContact}
            title={collapsed ? "Contact" : undefined}
            className={`w-full ${linkClass(false)}`}
          >
            <Phone className="w-[18px] h-[18px] shrink-0" />
            {!collapsed && <span>Contact</span>}
          </button>
        </div>

        <div className="space-y-1 pt-4 border-t border-black/[0.07] dark:border-white/[0.06]">
          {!collapsed && (
            <p className="px-3.5 pb-1 text-xs font-medium text-[#7A7A7A] dark:text-[#A0A0A0]/70">Account</p>
          )}
          {ACCOUNT_NAV.map((item) => {
            const Icon = item.icon;
            const isProfileItem = item.to === "/profile";
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={collapsed ? (isProfileItem && user?.name ? user.name : item.label) : undefined}
                className={({ isActive }) => linkClass(isActive)}
              >
                {isProfileItem && user?.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name || "Profile"}
                    className="w-[18px] h-[18px] rounded-full object-cover shrink-0 border border-black/[0.12] dark:border-white/[0.18]"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                )}
                {!collapsed && (
                  <span className="truncate">
                    {isProfileItem && user?.name ? user.name : item.label}
                  </span>
                )}
              </NavLink>
            );
          })}
          {!isAuthenticated && (
            <NavLink
              to="/login"
              title={collapsed ? "Sign In" : undefined}
              className={({ isActive }) => linkClass(isActive, true)}
            >
              <LogIn className="w-[18px] h-[18px] shrink-0" />
              {!collapsed && <span>Sign In</span>}
            </NavLink>
          )}
        </div>
      </nav>

      {/* Bottom player safe padding */}
      <div className="h-[88px] shrink-0" />
    </aside>
  );
}
