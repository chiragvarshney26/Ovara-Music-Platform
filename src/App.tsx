import { lazy, Suspense, useCallback, useState, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ToastProvider, useToast } from "./context/ToastContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LibraryProvider } from "./context/LibraryContext";
import { AudioPlayerProvider, useAudioPlayer } from "./context/AudioPlayerContext";
import { useKeyboardControls } from "./hooks/useKeyboardControls";
import { useShakeToClose } from "./hooks/useShakeToClose";
import { triggerHaptic } from "./utils/haptics";
import { OvaraLoader } from "./components/common/OvaraLogo";

import { DesktopSidebar } from "./components/navigation/DesktopSidebar";
import { MobileHeader } from "./components/navigation/MobileHeader";
import { MobileBottomNav } from "./components/navigation/MobileBottomNav";
import { MobileDrawer } from "./components/navigation/MobileDrawer";
import { MobileMiniPlayer } from "./components/player/MobileMiniPlayer";
import { ToastContainer } from "./components/common/ToastContainer";
import { ContactModal } from "./components/common/ContactModal";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { IntroSplash } from "./components/common/IntroSplash";

// Lazy-load non-critical overlays so the initial shell bundle stays lean
const FullScreenPlayer = lazy(() =>
  import("./components/player/FullScreenPlayer").then((m) => ({ default: m.FullScreenPlayer }))
);
const QueueDrawer = lazy(() =>
  import("./components/player/QueueDrawer").then((m) => ({ default: m.QueueDrawer }))
);
const AddToPlaylistModal = lazy(() =>
  import("./components/common/AddToPlaylistModal").then((m) => ({ default: m.AddToPlaylistModal }))
);
const TrackInfoModal = lazy(() =>
  import("./components/music/TrackInfoModal").then((m) => ({ default: m.TrackInfoModal }))
);

// Route-level code splitting for fast initial FCP/LCP
const HomePage = lazy(() => import("./pages/Home/HomePage").then((m) => ({ default: m.HomePage })));
const TrendingPage = lazy(() =>
  import("./pages/Trending/TrendingPage").then((m) => ({ default: m.TrendingPage }))
);
const ExplorePage = lazy(() =>
  import("./pages/Explore/ExplorePage").then((m) => ({ default: m.ExplorePage }))
);
const SearchPage = lazy(() =>
  import("./pages/Search/SearchPage").then((m) => ({ default: m.SearchPage }))
);
const AiDjPage = lazy(() => import("./pages/AI-DJ/AiDjPage").then((m) => ({ default: m.AiDjPage })));
const LibraryPage = lazy(() =>
  import("./pages/Library/LibraryPage").then((m) => ({ default: m.LibraryPage }))
);
const LikedSongsPage = lazy(() =>
  import("./pages/Library/LikedSongsPage").then((m) => ({ default: m.LikedSongsPage }))
);
const PlaylistsPage = lazy(() =>
  import("./pages/Library/PlaylistsPage").then((m) => ({ default: m.PlaylistsPage }))
);
const PlaylistDetailPage = lazy(() =>
  import("./pages/Library/PlaylistDetailPage").then((m) => ({ default: m.PlaylistDetailPage }))
);
const ArtistsPage = lazy(() =>
  import("./pages/Library/ArtistsPage").then((m) => ({ default: m.ArtistsPage }))
);
const AlbumsPage = lazy(() =>
  import("./pages/Library/AlbumsPage").then((m) => ({ default: m.AlbumsPage }))
);
const ProfilePage = lazy(() =>
  import("./pages/Profile/ProfilePage").then((m) => ({ default: m.ProfilePage }))
);
const SettingsPage = lazy(() =>
  import("./pages/Profile/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const AuthPage = lazy(() => import("./pages/Auth/AuthPage").then((m) => ({ default: m.AuthPage })));
const BhaktiHomePage = lazy(() =>
  import("./pages/Bhakti/BhaktiHomePage").then((m) => ({ default: m.BhaktiHomePage }))
);
const BhaktiCategoryPage = lazy(() =>
  import("./pages/Bhakti/BhaktiCategoryPage").then((m) => ({ default: m.BhaktiCategoryPage }))
);
const BhaktiArtistsPage = lazy(() =>
  import("./pages/Bhakti/BhaktiArtistsPage").then((m) => ({ default: m.BhaktiArtistsPage }))
);
const BhaktiArtistDetailPage = lazy(() =>
  import("./pages/Bhakti/BhaktiArtistDetailPage").then((m) => ({
    default: m.BhaktiArtistDetailPage,
  }))
);
const BhaktiExperiencePage = lazy(() =>
  import("./pages/Bhakti/BhaktiExperiencePage").then((m) => ({ default: m.BhaktiExperiencePage }))
);
const BhaktiSearchPage = lazy(() =>
  import("./pages/Bhakti/BhaktiSearchPage").then((m) => ({ default: m.BhaktiSearchPage }))
);
const UnfoldedExperiencePage = lazy(() =>
  import("./pages/Unfolded/UnfoldedExperiencePage").then((m) => ({
    default: m.UnfoldedExperiencePage,
  }))
);

function RouteFallback() {
  return (
    <div className="min-h-[45vh] flex items-center justify-center">
      <OvaraLoader size="md" />
    </div>
  );
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { authReady, isAuthenticated, needsEmailVerification } = useAuth();
  const location = useLocation();

  if (!authReady) {
    return (
      <div className="min-h-[55vh] flex items-center justify-center">
        <OvaraLoader size="lg" />
      </div>
    );
  }

  if (!isAuthenticated || needsEmailVerification) {
    const redirectTo = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?redirect=${encodeURIComponent(redirectTo)}`} replace />;
  }

  return <>{children}</>;
}

function AppShell() {
  useKeyboardControls();
  const { currentTrack, isPlaying, isBuffering, endPlaybackSession } = useAudioPlayer();
  const { settings } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [contactModalOpen, setContactModalOpen] = useState(false);

  const handleShakeToQuit = useCallback(() => {
    triggerHaptic("light");
    endPlaybackSession();
    showToast("Playback ended", "default");
  }, [endPlaybackSession, showToast]);

  // Listen strictly while a song is actively playing or buffering (expanded player, mini-player, or DJ console).
  // Does nothing when idle, paused, or no song is loaded, and terminates playback completely on shake.
  useShakeToClose({
    enabled: Boolean(settings.shakeToClose),
    isPlayerOpen: Boolean(currentTrack && (isPlaying || isBuffering)),
    sensitivity: settings.shakeSensitivity || "balanced",
    onShakeClose: handleShakeToQuit,
  });

  const isAuthRoute =
    location.pathname === "/login" ||
    location.pathname === "/signup" ||
    location.pathname === "/register" ||
    location.pathname === "/forgot-password" ||
    location.pathname === "/auth/action";

  const isUnfoldedRoute =
    location.pathname === "/unfolded" || location.pathname.startsWith("/unfolded/");

  if (isAuthRoute) {
    return (
      <div className="min-h-screen bg-[#F5F5F5] dark:bg-[#080808] text-[#111111] dark:text-white">
        <ErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Routes location={location}>
              <Route path="/login" element={<AuthPage initialMode="login" />} />
              <Route path="/signup" element={<AuthPage initialMode="signup" />} />
              <Route path="/register" element={<Navigate to="/signup" replace />} />
              <Route path="/forgot-password" element={<AuthPage initialMode="forgot" />} />
              <Route path="/auth/action" element={<AuthPage initialMode="action" />} />
              <Route path="*" element={<Navigate to="/login" replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        <ToastContainer />
      </div>
    );
  }

  if (isUnfoldedRoute) {
    return (
      <div className="min-h-screen bg-[#F5F5F5] dark:bg-[#070707] text-[#111111] dark:text-white">
        <ErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Routes location={location}>
              <Route path="/unfolded" element={<UnfoldedExperiencePage />} />
              <Route path="/unfolded/:year" element={<UnfoldedExperiencePage />} />
              <Route path="*" element={<Navigate to="/unfolded" replace />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
        <ToastContainer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F5F5] dark:bg-[#080808] text-[#111111] dark:text-white flex">
      <DesktopSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        onOpenContact={() => setContactModalOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <MobileHeader onOpenDrawer={() => setMobileDrawerOpen(true)} />

        <main
          className={`flex-1 min-w-0 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 overflow-x-clip ${
            currentTrack ? "pb-[150px] lg:pb-[104px]" : "pb-[88px] lg:pb-10"
          }`}
        >
          <ErrorBoundary>
            <AnimatePresence mode="wait">
              <motion.div
                key={location.pathname}
                className="min-w-0 w-full"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0 }
                    : { duration: 0.16, ease: [0.16, 1, 0.3, 1] }
                }
              >
                <Suspense fallback={<RouteFallback />}>
                  <Routes location={location}>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/trending" element={<TrendingPage />} />
                    <Route path="/new-releases" element={<Navigate to="/explore#new-releases" replace />} />
                    <Route path="/explore" element={<ExplorePage />} />
                    <Route path="/search" element={<SearchPage />} />
                    <Route path="/ai-dj" element={<AiDjPage />} />
                    <Route
                      path="/library"
                      element={
                        <ProtectedRoute>
                          <LibraryPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/liked"
                      element={
                        <ProtectedRoute>
                          <LikedSongsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="/playlists" element={<PlaylistsPage />} />
                    <Route path="/playlists/bhajan-collection" element={<BhaktiHomePage />} />
                    <Route path="/playlists/bhajan-collection/singers" element={<BhaktiArtistsPage />} />
                    <Route
                      path="/playlists/bhajan-collection/singer/:slug"
                      element={<BhaktiArtistDetailPage />}
                    />
                    <Route
                      path="/playlists/bhajan-collection/category/:slug"
                      element={<BhaktiCategoryPage />}
                    />
                    <Route
                      path="/playlists/bhajan-collection/experience/:slug"
                      element={<BhaktiExperiencePage />}
                    />
                    <Route path="/playlists/bhajan-collection/search" element={<BhaktiSearchPage />} />
                    <Route path="/playlists/:slug" element={<PlaylistDetailPage />} />
                    <Route
                      path="/bhakti"
                      element={<Navigate to="/playlists/bhajan-collection" replace />}
                    />
                    <Route
                      path="/bhakti/*"
                      element={<Navigate to="/playlists/bhajan-collection" replace />}
                    />
                    <Route path="/artists" element={<ArtistsPage />} />
                    <Route path="/albums" element={<AlbumsPage />} />
                    <Route
                      path="/profile"
                      element={
                        <ProtectedRoute>
                          <ProfilePage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="/settings"
                      element={
                        <ProtectedRoute>
                          <SettingsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="*" element={<HomePage />} />
                  </Routes>
                </Suspense>
              </motion.div>
            </AnimatePresence>
          </ErrorBoundary>
        </main>
      </div>

      {/* Navigation & Player Overlays */}
      <MobileDrawer
        open={mobileDrawerOpen}
        onClose={() => setMobileDrawerOpen(false)}
        onOpenContact={() => setContactModalOpen(true)}
      />
      <MobileMiniPlayer />
      <MobileBottomNav />
      <Suspense fallback={null}>
        <FullScreenPlayer />
        <QueueDrawer />
        <AddToPlaylistModal />
        <TrackInfoModal />
      </Suspense>
      <ContactModal open={contactModalOpen} onClose={() => setContactModalOpen(false)} />
      <ToastContainer />
      <IntroSplash />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <LibraryProvider>
          <AudioPlayerProvider>
            <BrowserRouter>
              <AppShell />
            </BrowserRouter>
          </AudioPlayerProvider>
        </LibraryProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
