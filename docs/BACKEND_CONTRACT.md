# OVARA Backend & Provider Integration Contract

All backend services run inside this project via `server.ts` (Express + Vite middleware in dev, static `dist/` in prod), mounted at both `/api` and `/api/v1`.

## System & Diagnostics

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/health` | Service health, active providers, Gemini & live PostgreSQL connectivity |
| `GET` | `/api/v1/db/health` | Direct PostgreSQL connection ping, schema status, cached song count |
| `GET` | `/api/v1/providers` | Status and capabilities of Jamendo, YouTube, Spotify, and iTunes providers |
| `GET` | `/api/v1/providers/spotify/status` | Safe Spotify auth/search diagnostic report (no secrets/tokens) |
| `GET` | `/api/v1/providers/spotify/diagnose` | Full Spotify auth + minimal track/artist check |

## Hindi & Bollywood Production Catalog (1000+ Genuine Songs)

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/catalog/stats` | Exact separated counts (`totalSongs`, `hindiBollywoodCount`, `fullLengthStreamCount`, `fullLengthYouTubeCount`, `previewOnlyCount`, `unavailableCount`, `withArtworkCount`, `storageMode`) |
| `POST` | `/api/v1/catalog/import` | Rate-limited importer fetching genuine Hindi/Bollywood tracks from authorized APIs with deduplication & artwork verification |
| `GET` | `/api/v1/catalog/songs` | Paginated, filterable catalog (`q`, `genre`, `language`, `artist`, `album`, `year`, `provider`, `playbackType`, `fullOnly`, `sort`, `page`, `limit`) |
| `GET` | `/api/v1/catalog/artists` | Aggregated artist directory with track counts and artwork |
| `GET` | `/api/v1/catalog/albums` | Aggregated album directory with track counts, release year, and artwork |
| `GET` | `/api/v1/music/songs/:id/playback` | Intelligent full-length playback resolver (`jamendo_stream` > `youtube_iframe` > `unavailable`) |

## Live Music & AI DJ Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/v1/music/catalogue` | Server-side paginated multi-provider catalogue |
| `GET` | `/api/v1/music/search` | Global search across songs, albums, and artists with `providerErrors` transparency |
| `GET` | `/api/v1/music/songs/:id` | Song metadata, artwork, playback availability, and license info |
| `GET` | `/api/v1/music/trending` | Mixed trending feed across Bollywood, Punjabi, and global hits |
| `GET` | `/api/v1/music/categories/:category` | Paginated browse across all 14 genres |
| `GET` | `/api/v1/music/playlists/:slug` | Live tracks for curated collections |
| `GET` | `/api/v1/music/albums` / `/:id/tracks` | Album search and tracklist lookup |
| `GET` | `/api/v1/music/artists` | Artist directory & search |
| `POST` | `/api/v1/ai-dj/mix` / `/next` | Rate-limited Gemini AI DJ recommendations resolved against authorized providers |

## PostgreSQL Account, Library & Playlists

Protected routes require `Authorization: Bearer <token>` (verified server-side against `scrypt`-hashed credentials stored in `users`):
`POST /auth/register`, `POST /auth/login`, `GET / PUT /profile`, `GET / PUT / POST / DELETE /liked-songs`, `GET / POST / DELETE /recently-played`, `GET / POST / PATCH / DELETE /playlists`, `POST / DELETE /playlists/:id/songs`.

## Full-Length Playback Honesty Policy

1. **Jamendo (`JAMENDO_CLIENT_ID`)**: Verified full-length Creative Commons MP3 streams (`playbackSource: "jamendo_stream"`, `fullPlaybackAvailable: true`).
2. **Official YouTube Data API v3 (`YOUTUBE_API_KEY`)**: Embeddable full-length videos matched strictly by title, artist, and duration for the official **YouTube IFrame Player API** (`playbackSource: "youtube_iframe"`, `fullPlaybackAvailable: true`). No ripping or downloading.
3. **Spotify (`SPOTIFY_CLIENT_ID` + `SPOTIFY_CLIENT_SECRET`)**: Metadata, artwork, and deep links only (`playbackType: "unavailable"`).
4. **iTunes Search API**: Authentic Hindi/Bollywood metadata, 600x600 artwork, and 30-second previews ONLY. Never presented as full-length playback (`fullPlaybackAvailable: false`, `fullTrackStatus: "preview_only"`).
