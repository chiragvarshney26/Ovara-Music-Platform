/**
 * Dedicated Official YouTube IFrame Player API Adapter for OVARA.
 *
 * Uses strictly https://www.youtube.com/iframe_api — never downloads,
 * proxies, or extracts copyrighted audio streams.
 * Maintains dual alternating IFrame decks so the upcoming DJ track can
 * pre-buffer in the standby deck and hand off immediately without pause.
 */

export interface YouTubePlayerCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onBuffering: (buffering: boolean) => void;
  onEnded: () => void;
  onTimeUpdate: (seconds: number) => void;
  onDuration: (seconds: number) => void;
  onError: (code: number, message: string) => void;
}

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume0to100: number) => void;
  getVolume?: () => number;
  mute: () => void;
  unMute: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlaybackRate?: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    config: {
      height?: string | number;
      width?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YTPlayerInstance }) => void;
        onStateChange?: (ev: { data: number; target: YTPlayerInstance }) => void;
        onError?: (ev: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_ERROR_MESSAGES: Record<number, string> = {
  2: "Invalid YouTube video ID.",
  5: "HTML5 player error while loading this video.",
  100: "This official video is no longer available or is private.",
  101: "The video owner disabled embedded playback for this track.",
  150: "The video owner disabled embedded playback for this track.",
};

let apiLoadPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("YouTube IFrame API requires a browser environment."));
  }
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeoutId = window.setTimeout(() => {
      reject(new Error("Timed out loading the official YouTube IFrame Player API."));
    }, 12_000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeoutId);
      if (typeof prevReady === "function") prevReady();
      if (window.YT && window.YT.Player) {
        resolve(window.YT);
      } else {
        reject(new Error("YouTube IFrame API loaded without YT.Player."));
      }
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeoutId);
        apiLoadPromise = null;
        reject(new Error("Failed to load the official YouTube IFrame Player API."));
      };
      document.head.appendChild(script);
    }
  });

  return apiLoadPromise;
}

interface DeckSlot {
  player: YTPlayerInstance | null;
  readyPromise: Promise<YTPlayerInstance> | null;
  videoId: string | null;
  startSec: number;
  prewarming: boolean;
  prewarmedReady: boolean;
}

function emptyDeck(): DeckSlot {
  return {
    player: null,
    readyPromise: null,
    videoId: null,
    startSec: 0,
    prewarming: false,
    prewarmedReady: false,
  };
}

export class YouTubePlayerAdapter {
  private container: HTMLElement | null = null;
  private decks: [DeckSlot, DeckSlot] = [emptyDeck(), emptyDeck()];
  private deckContainers: [HTMLElement | null, HTMLElement | null] = [null, null];
  private activeDeckIdx: 0 | 1 = 0;
  private callbacks: YouTubePlayerCallbacks | null = null;
  private pollTimer: number | null = null;
  private handoffFadeTimer: number | null = null;
  private desiredVolume = 0.8;
  private desiredMuted = false;
  private pendingSeekTarget: number | null = null;
  private pendingSeekAt = 0;
  private sessionGen = 0;

  attach(container: HTMLElement, callbacks: YouTubePlayerCallbacks): void {
    this.container = container;
    this.callbacks = callbacks;
  }

  private get activeDeck(): DeckSlot {
    return this.decks[this.activeDeckIdx];
  }

  private get standbyIdx(): 0 | 1 {
    return this.activeDeckIdx === 0 ? 1 : 0;
  }

  private readAuthoritativeTime(player: YTPlayerInstance): number {
    const raw = player.getCurrentTime();
    const validRaw = Number.isFinite(raw) && raw >= 0 ? raw : 0;
    // Prevent stale pre-seek readbacks from snapping lyrics backward while YouTube buffers
    if (this.pendingSeekTarget !== null) {
      const elapsed = performance.now() - this.pendingSeekAt;
      if (Math.abs(validRaw - this.pendingSeekTarget) <= 1.5 || elapsed >= 900) {
        this.pendingSeekTarget = null;
      } else {
        return this.pendingSeekTarget;
      }
    }
    return validRaw;
  }

  private startPolling(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      const player = this.activeDeck.player;
      if (!player || !this.callbacks) return;
      try {
        const time = this.readAuthoritativeTime(player);
        this.callbacks.onTimeUpdate(time);
        const dur = player.getDuration();
        if (Number.isFinite(dur) && dur > 0) {
          this.callbacks.onDuration(dur);
        }
      } catch {
        // Player may be transitioning videos
      }
    }, 60);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearHandoffFade(): void {
    if (this.handoffFadeTimer !== null) {
      window.clearInterval(this.handoffFadeTimer);
      this.handoffFadeTimer = null;
    }
  }

  private async ensureDeck(deckIdx: 0 | 1): Promise<YTPlayerInstance> {
    const slot = this.decks[deckIdx];
    if (slot.player) return slot.player;
    if (slot.readyPromise) return slot.readyPromise;
    if (!this.container) {
      throw new Error("YouTube player container is not mounted.");
    }

    if (!this.deckContainers[0] || !this.deckContainers[1]) {
      this.container.innerHTML = "";
      const c0 = document.createElement("div");
      const c1 = document.createElement("div");
      this.container.appendChild(c0);
      this.container.appendChild(c1);
      this.deckContainers = [c0, c1];
    }

    const mountHost = this.deckContainers[deckIdx]!;

    slot.readyPromise = loadYouTubeIframeApi().then(
      (YT) =>
        new Promise<YTPlayerInstance>((resolve) => {
          const targetEl = document.createElement("div");
          mountHost.innerHTML = "";
          mountHost.appendChild(targetEl);

          const instance = new YT.Player(targetEl, {
            width: 240,
            height: 135,
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              enablejsapi: 1,
              fs: 0,
              iv_load_policy: 3,
              modestbranding: 1,
              playsinline: 1,
              rel: 0,
              origin: window.location.origin,
            },
            events: {
              onReady: (ev) => {
                slot.player = ev.target;
                if (deckIdx === this.activeDeckIdx) {
                  this.applyAudioSettings(ev.target);
                } else {
                  try {
                    ev.target.mute();
                  } catch {
                    // ignore
                  }
                }
                resolve(ev.target);
              },
              onStateChange: (ev) => {
                const state = ev.data;

                // Silent standby pre-buffering lifecycle: buffer first frames then hold paused at startSec
                if (deckIdx !== this.activeDeckIdx) {
                  if (slot.prewarming && state === YT.PlayerState.PLAYING) {
                    slot.prewarming = false;
                    slot.prewarmedReady = true;
                    try {
                      ev.target.pauseVideo();
                      if (slot.startSec > 0) {
                        ev.target.seekTo(slot.startSec, true);
                      }
                    } catch {
                      // ignore
                    }
                  }
                  return;
                }

                const cb = this.callbacks;
                if (!cb) return;

                if (state === YT.PlayerState.PLAYING) {
                  slot.prewarming = false;
                  cb.onBuffering(false);
                  if (slot.startSec > 2) {
                    const actualPos = ev.target.getCurrentTime?.() ?? 0;
                    if (Number.isFinite(actualPos) && actualPos < slot.startSec - 2) {
                      this.pendingSeekTarget = slot.startSec;
                      this.pendingSeekAt = performance.now();
                      ev.target.seekTo(slot.startSec, true);
                      cb.onTimeUpdate(slot.startSec);
                      slot.startSec = 0;
                      cb.onPlay();
                      this.startPolling();
                      return;
                    }
                    slot.startSec = 0;
                  }
                  cb.onTimeUpdate(this.readAuthoritativeTime(ev.target));
                  cb.onPlay();
                  const dur = ev.target.getDuration();
                  if (Number.isFinite(dur) && dur > 0) {
                    cb.onDuration(dur);
                  }
                  this.startPolling();
                } else if (state === YT.PlayerState.PAUSED) {
                  cb.onBuffering(false);
                  cb.onTimeUpdate(this.readAuthoritativeTime(ev.target));
                  cb.onPause();
                  this.stopPolling();
                } else if (state === YT.PlayerState.BUFFERING) {
                  cb.onTimeUpdate(this.readAuthoritativeTime(ev.target));
                  cb.onBuffering(true);
                } else if (state === YT.PlayerState.ENDED) {
                  this.stopPolling();
                  this.pendingSeekTarget = null;
                  cb.onBuffering(false);
                  cb.onTimeUpdate(this.readAuthoritativeTime(ev.target));
                  cb.onEnded();
                } else if (state === YT.PlayerState.CUED) {
                  cb.onBuffering(false);
                  cb.onTimeUpdate(this.readAuthoritativeTime(ev.target));
                }
              },
              onError: (ev) => {
                if (deckIdx !== this.activeDeckIdx) {
                  // Reset failed standby prewarm silently so active deck keeps playing
                  slot.prewarming = false;
                  slot.prewarmedReady = false;
                  slot.videoId = null;
                  return;
                }
                this.stopPolling();
                const code = Number(ev.data || 0);
                const msg =
                  YT_ERROR_MESSAGES[code] ||
                  `YouTube IFrame playback error (code ${code}).`;
                this.callbacks?.onBuffering(false);
                this.callbacks?.onError(code, msg);
              },
            },
          });
          slot.player = instance;
        })
    );

    try {
      return await slot.readyPromise;
    } catch (err) {
      slot.readyPromise = null;
      throw err;
    }
  }

  private applyAudioSettings(targetPlayer?: YTPlayerInstance | null): void {
    const player = targetPlayer ?? this.activeDeck.player;
    if (!player) return;
    try {
      player.setVolume(Math.round(Math.max(0, Math.min(1, this.desiredVolume)) * 100));
      if (this.desiredMuted || this.desiredVolume === 0) {
        player.mute();
      } else {
        player.unMute();
      }
    } catch {
      // Ignore transient init states
    }
  }

  isPrewarmedFor(videoId?: string | null): boolean {
    if (!videoId) return false;
    const cleanId = videoId.trim();
    const nextDeck = this.decks[this.standbyIdx];
    return Boolean(
      nextDeck.player &&
        nextDeck.videoId === cleanId &&
        (nextDeck.prewarmedReady || nextDeck.prewarming)
    );
  }

  /**
   * Silently pre-buffers the next track in the standby YouTube deck so switching
   * when Deck A ends happens instantaneously without a buffering pause.
   */
  async prewarmNext(videoId: string, startSeconds = 0): Promise<void> {
    const cleanId = videoId.trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(cleanId)) return;

    const sIdx = this.standbyIdx;
    const standby = this.decks[sIdx];
    const safeStart = Math.max(0, Math.round(startSeconds));

    if (
      standby.videoId === cleanId &&
      Math.abs(standby.startSec - safeStart) <= 2 &&
      (standby.prewarmedReady || standby.prewarming)
    ) {
      return;
    }

    const gen = this.sessionGen;
    try {
      const player = await this.ensureDeck(sIdx);
      if (gen !== this.sessionGen) {
        standby.prewarming = false;
        standby.prewarmedReady = false;
        return;
      }
      standby.videoId = cleanId;
      standby.startSec = safeStart;
      standby.prewarming = true;
      standby.prewarmedReady = false;
      player.mute();
      player.setVolume(0);
      player.loadVideoById({ videoId: cleanId, startSeconds: safeStart });
    } catch {
      standby.prewarming = false;
      standby.prewarmedReady = false;
    }
  }

  async loadAndPlay(videoId: string, startSeconds = 0): Promise<void> {
    const cleanId = videoId.trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(cleanId)) {
      throw new Error("Invalid YouTube video ID.");
    }

    const oldIdx = this.activeDeckIdx;
    const oldDeck = this.decks[oldIdx];
    const nextIdx = this.standbyIdx;
    const nextDeck = this.decks[nextIdx];

    const isPrewarmMatch =
      nextDeck.player &&
      nextDeck.videoId === cleanId &&
      (nextDeck.prewarmedReady || nextDeck.prewarming);

    this.clearHandoffFade();

    if (isPrewarmMatch && nextDeck.player) {
      // Instant deck swap: activate already-buffered standby deck BEFORE pausing old deck
      this.activeDeckIdx = nextIdx;
      nextDeck.prewarming = false;
      nextDeck.prewarmedReady = false;

      const actualNextPos = nextDeck.player.getCurrentTime?.() ?? nextDeck.startSec;
      if (
        Math.abs(nextDeck.startSec - startSeconds) > 1.5 ||
        Math.abs(actualNextPos - startSeconds) > 1.8
      ) {
        nextDeck.startSec = startSeconds;
        this.pendingSeekTarget = startSeconds;
        this.pendingSeekAt = performance.now();
        nextDeck.player.seekTo(startSeconds, true);
      } else {
        nextDeck.startSec = 0;
      }
      this.applyAudioSettings(nextDeck.player);
      nextDeck.player.playVideo();
      this.startPolling();

      // Fade out previous deck strictly from its CURRENT volume (never spike up after crossfade)
      if (oldDeck.player) {
        const prevPlayer = oldDeck.player;
        oldDeck.videoId = null;
        oldDeck.prewarmedReady = false;
        oldDeck.prewarming = false;
        let currentPrevVol = 0;
        try {
          currentPrevVol = prevPlayer.getVolume?.() ?? 0;
        } catch {
          currentPrevVol = 0;
        }
        if (currentPrevVol <= 8 || (typeof document !== "undefined" && document.hidden)) {
          try {
            prevPlayer.setVolume(0);
            prevPlayer.pauseVideo();
          } catch {
            // ignore
          }
        } else {
          let step = 0;
          this.handoffFadeTimer = window.setInterval(() => {
            step += 1;
            try {
              if (step < 3) {
                prevPlayer.setVolume(Math.max(0, Math.round(currentPrevVol * (1 - step / 3))));
              } else {
                prevPlayer.setVolume(0);
                prevPlayer.pauseVideo();
                this.clearHandoffFade();
              }
            } catch {
              this.clearHandoffFade();
            }
          }, 45);
        }
      }
      return;
    }

    // Non-prewarmed switch: pause previous deck if active and load on standby deck
    if (oldDeck.player) {
      try {
        oldDeck.player.pauseVideo();
      } catch {
        // ignore
      }
    }

    const gen = this.sessionGen;
    this.activeDeckIdx = nextIdx;
    const player = await this.ensureDeck(nextIdx);
    if (gen !== this.sessionGen) {
      return;
    }
    const slot = this.decks[nextIdx];
    slot.videoId = cleanId;
    slot.startSec = startSeconds;
    slot.prewarming = false;
    slot.prewarmedReady = false;

    if (startSeconds > 0.5) {
      this.pendingSeekTarget = startSeconds;
      this.pendingSeekAt = performance.now();
    } else {
      this.pendingSeekTarget = null;
    }

    this.applyAudioSettings(player);
    player.loadVideoById({ videoId: cleanId, startSeconds });
    this.startPolling();
  }

  play(): void {
    try {
      const player = this.activeDeck.player;
      player?.playVideo();
      this.applyAudioSettings(player);
      this.startPolling();
    } catch {
      // ignore if not ready
    }
  }

  pause(): void {
    this.stopPolling();
    this.clearHandoffFade();
    try {
      this.activeDeck.player?.pauseVideo();
    } catch {
      // ignore if not ready
    }
  }

  stop(): void {
    this.sessionGen += 1;
    this.stopPolling();
    this.clearHandoffFade();
    this.pendingSeekTarget = null;
    this.pendingSeekAt = 0;
    for (const slot of this.decks) {
      slot.videoId = null;
      slot.startSec = 0;
      slot.prewarming = false;
      slot.prewarmedReady = false;
      try {
        slot.player?.setVolume?.(0);
      } catch {
        // ignore if not ready
      }
      try {
        slot.player?.pauseVideo?.();
      } catch {
        // ignore if not ready
      }
      try {
        slot.player?.stopVideo?.();
      } catch {
        // ignore if not ready
      }
    }
  }

  seekTo(seconds: number): void {
    try {
      const clamped = Math.max(0, seconds);
      this.pendingSeekTarget = clamped;
      this.pendingSeekAt = performance.now();
      this.activeDeck.player?.seekTo(clamped, true);
      this.callbacks?.onTimeUpdate(clamped);
    } catch {
      // ignore if not ready
    }
  }

  setVolume(volume0to1: number): void {
    this.desiredVolume = Math.max(0, Math.min(1, volume0to1));
    this.desiredMuted = this.desiredVolume === 0;
    this.applyAudioSettings();
  }

  /** Temporarily adjusts output volume (e.g. during 2s fade-out pause) without changing user's saved volume. */
  setRawOutputVolume(volume0to1: number): void {
    const player = this.activeDeck.player;
    if (!player) return;
    const clamped = Math.max(0, Math.min(1, volume0to1));
    try {
      if (clamped <= 0) {
        player.setVolume(0);
      } else {
        if (!this.desiredMuted) {
          player.unMute();
        }
        player.setVolume(Math.round(clamped * 100));
      }
    } catch {
      // ignore if player transitioning
    }
  }

  restoreAudioSettings(): void {
    this.applyAudioSettings();
  }

  setMuted(muted: boolean): void {
    this.desiredMuted = muted;
    this.applyAudioSettings();
  }

  getCurrentTime(): number {
    try {
      const player = this.activeDeck.player;
      if (!player) return 0;
      return this.readAuthoritativeTime(player);
    } catch {
      return 0;
    }
  }

  getPlaybackRate(): number {
    try {
      const rate = this.activeDeck.player?.getPlaybackRate?.() ?? 1;
      return Number.isFinite(rate) && rate > 0 ? rate : 1;
    } catch {
      return 1;
    }
  }

  getPlayerState(): number {
    try {
      return this.activeDeck.player?.getPlayerState?.() ?? -1;
    } catch {
      return -1;
    }
  }

  getDuration(): number {
    try {
      const d = this.activeDeck.player?.getDuration() ?? 0;
      return Number.isFinite(d) ? d : 0;
    } catch {
      return 0;
    }
  }

  destroy(): void {
    this.stopPolling();
    this.clearHandoffFade();
    for (const slot of this.decks) {
      try {
        slot.player?.destroy();
      } catch {
        // ignore
      }
    }
    this.decks = [emptyDeck(), emptyDeck()];
    this.deckContainers = [null, null];
    this.callbacks = null;
  }
}

export const youtubePlayerAdapter = new YouTubePlayerAdapter();
