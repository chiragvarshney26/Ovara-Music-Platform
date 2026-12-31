# OVARA — Production Deployment Guide

This repository uses a split production architecture:
- **Frontend (Vercel):** React 19 + Vite 8 static SPA (`dist/`)
- **Backend (Railway):** Node.js 22+ TypeScript + Express API (`server.ts`)
- **Database (Railway PostgreSQL):** Catalog persistence, listening history, playlists, and analytics (`server/db/schema.sql`)
- **Auth & User Profiles (Firebase):** Firebase Authentication + Firestore (`firebase-applet-config.json` / `VITE_FIREBASE_*`)
- **Media / Avatars (ImageKit):** Profile photo uploads (`/api/media/upload-avatar`), signed upload auth (`/api/media/imagekit-auth`), and `?tr=` CDN image optimization (`ik.imagekit.io`)

---

## 1. Prerequisites

- Node.js **22.18.0+** (`node server.ts` uses Node 22 native TypeScript execution without an extra server compile step)
- GitHub repository pushed cleanly (`Chiragvarshney11/Ovara-Music-Platform`)
- Accounts ready on **Vercel**, **Railway**, **Firebase**, and **ImageKit**

---

## 2. Deploy Backend + PostgreSQL on Railway

1. Create a **New Project** in Railway from your GitHub repository.
2. Add a **PostgreSQL** database plugin inside the same Railway project.
3. Verify the Railway service settings (automatically configured via `railway.json`):
   - **Builder:** Nixpacks (`engines.node >= 22.18.0` in `package.json`)
   - **Build Command:** `npm run lint` (runs `tsc --noEmit`)
   - **Start Command:** `npm run start` (runs `node server.ts`)
   - **Healthcheck Path:** `/api/health`
   - **Healthcheck Timeout:** `120`
4. Configure **Railway Service Variables**:
   - `NODE_ENV=production`
   - `DATABASE_URL=${{Postgres.DATABASE_URL}}` *(linked from your Railway Postgres service)*
   - `FIREBASE_PROJECT_ID=<your-firebase-project-id>` *(defaults to `firebase-applet-config.json` if omitted)*
   - `ALLOWED_ORIGINS=https://<your-vercel-domain>.vercel.app` *(comma-separated if you also have a custom domain; **no trailing slashes**)*
   - `FRONTEND_URL=https://<your-vercel-domain>.vercel.app`
   - `CORS_ALLOW_VERCEL_PREVIEWS=true` *(optional; enables `*.vercel.app` preview branch URLs)*
   - `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`
   - `GEMINI_API_KEY`, `YOUTUBE_API_KEY`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `JAMENDO_CLIENT_ID`
   - `CRON_SECRET=<32+ random characters>`
   - `ADMIN_EMAILS=<comma-separated admin emails>` *(optional)*
5. Generate a **Public Domain** in Railway Networking (for example: `https://ovara-backend-production.up.railway.app`).
6. Confirm Railway deployment health:
   - `GET https://<your-railway-domain>/api/health` returns `200` with `"status": "ok"`, `"postgresReady": true`, and `"imagekitConfigured": true`.
   - Note: `server.ts` automatically initializes tables from `server/db/schema.sql`, seeds initial catalog tracks, and runs the 12-hour `startAutomatedDiscoveryScheduler()` inside the long-running Railway process.

---

## 3. Deploy Frontend on Vercel

1. Import the GitHub repository in **Vercel -> Add New Project**.
2. Confirm build settings (automatically picked up from `vercel.json`):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Configure **Vercel Environment Variables** (Production & Preview):
   - `VITE_API_BASE_URL=https://<your-railway-domain>/api` *(never set this to `localhost` in production)*
   - `VITE_IMAGEKIT_URL_ENDPOINT=https://ik.imagekit.io/<your_imagekit_id>`
   - Public Firebase Web SDK vars (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_DATABASE_ID`) if overriding `firebase-applet-config.json`
4. Deploy on Vercel and copy your final production domain (e.g. `https://ovara-music.vercel.app`).
5. Update `ALLOWED_ORIGINS` and `FRONTEND_URL` on **Railway** with the exact Vercel domain if it changed after deploy, then trigger a Railway variable redeploy.

---

## 4. Firebase Production Setup

1. Open **Firebase Console -> Authentication -> Settings -> Authorized domains** and add:
   - Your Vercel production domain (`your-app.vercel.app`)
   - Any custom domain (`music.yourdomain.com`)
2. Ensure **Email/Password** and **Google** sign-in providers are enabled, and verify your password reset email template / sender settings in **Authentication -> Templates**.
3. Deploy Firestore rules (`firestore.rules`) against your project & named database (`ai-studio-ovaraaimusicplay-62be3117-ae65-44c5-a17b-20052bd1133e` in `firebase-applet-config.json`).
4. Note on Backend Firebase Token Verification:
   - `server/services/firebaseAuthMiddleware.ts` uses `firebase-admin/app` + `verifyIdToken(token)` with `{ projectId }` only — **no Firebase Admin private key / service account JSON file is required or should be committed**.

---

## 5. ImageKit Setup

1. Create an ImageKit account and copy from **Developer Options**:
   - **Public Key** -> `IMAGEKIT_PUBLIC_KEY` (Railway only)
   - **Private Key** -> `IMAGEKIT_PRIVATE_KEY` (Railway only — never expose to Vercel/client)
   - **URL Endpoint** (`https://ik.imagekit.io/<id>`) -> `IMAGEKIT_URL_ENDPOINT` (Railway) and `VITE_IMAGEKIT_URL_ENDPOINT` (Vercel)
2. Uploaded user avatars go to `/ovara/avatars/` via authenticated backend route `POST /api/media/upload-avatar`, with automatic fallback to compressed WebP Firestore avatars if ImageKit is not configured yet.
3. Both `/api/media/img` and `/api/unfolded/poster-image` allowlist `ik.imagekit.io` so Unfolded poster generation works cleanly with CORS.

---

## 6. Post-Deployment Smoke Checks

1. `GET https://<railway-domain>/api/health` -> `200 OK`, `"postgresReady": true`.
2. `GET https://<railway-domain>/api/providers` -> check `postgresConfigured`, `imagekitConfigured`, `youtubeConfigured`, `spotifyConfigured`, `jamendoConfigured`.
3. `GET https://<railway-domain>/api/media/imagekit-auth` (without Bearer token) -> `401` (confirms auth protection).
4. Open `https://<vercel-domain>` in a fresh incognito window:
   - Home, Discover, New Releases, Bhakti, and Search populate with artwork & audio.
   - Sign up / Login / Password Reset / Display Name & Avatar upload persist across reloads.
   - Check browser DevTools Network tab: API calls target `https://<railway-domain>/api/...` with clean `200` responses and zero CORS errors.
