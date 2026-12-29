import { NavLink } from "react-router-dom";
import { Compass, Home, Library, User } from "lucide-react";
import { OvaraLogo } from "../common/OvaraLogo";

export function MobileBottomNav() {
  const tabClass = (isActive: boolean) =>
    `flex flex-col items-center justify-center min-h-[48px] gap-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
      isActive
        ? "text-[#FF1738]"
        : "text-[#666666] hover:text-[#111111] dark:text-[#A0A0A0] dark:hover:text-white"
    }`;

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0C0C0C]/95 backdrop-blur-md border-t border-black/[0.09] dark:border-white/[0.08] pb-safe"
    >
      <div className="grid grid-cols-5 items-center h-[60px] px-1">
        <NavLink to="/" end className={({ isActive }) => tabClass(isActive)}>
          <Home className="w-5 h-5" />
          <span>Home</span>
        </NavLink>

        <NavLink to="/explore" className={({ isActive }) => tabClass(isActive)}>
          <Compass className="w-5 h-5" />
          <span>Explore</span>
        </NavLink>

        <div className="flex items-center justify-center">
          <NavLink
            to="/ai-dj"
            aria-label="AI DJ Studio"
            className={({ isActive }) =>
              `flex items-center justify-center w-11 h-11 rounded-full border transition-all ${
                isActive
                  ? "bg-[#FF1738] border-[#FF1738] shadow-[0_0_22px_rgba(255,23,56,0.45)] scale-105"
                  : "bg-[#111111] border-black/[0.15] dark:bg-[#191919] dark:border-white/[0.15] hover:border-[#FF1738]/70 shadow-[0_4px_14px_rgba(255,23,56,0.20)]"
              }`
            }
          >
            <OvaraLogo size="sm" showWordmark={false} forceLight />
          </NavLink>
        </div>

        <NavLink to="/library" className={({ isActive }) => tabClass(isActive)}>
          <Library className="w-5 h-5" />
          <span>Library</span>
        </NavLink>

        <NavLink to="/profile" className={({ isActive }) => tabClass(isActive)}>
          <User className="w-5 h-5" />
          <span>Profile</span>
        </NavLink>
      </div>
    </nav>
  );
}
