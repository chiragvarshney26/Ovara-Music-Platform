# OVARA Firestore Security Specification (Phase 0)

## Data Invariants
1. **Default Deny**: Any path not explicitly matched is denied (`read, write: if false`).
2. **PII Isolation**: User emails and plan metadata live exclusively in `/users/{userId}/private/{docId}`, readable only by `userId` owner or verified admin. No blanket reads exist on `/users`.
3. **Owner-Scoped Library & Profile**: Liked songs, listening history, playlists, playlist tracks, extended profile preferences (`/users/{userId}/profile/preferences`), and cumulative listening stats (`/users/{userId}/stats/listening`) require `request.auth.uid == userId`, verified email (`request.auth.token.email_verified == true`), parent `/users/{userId}` existence on writes (Master Gate), and monotonic non-decreasing updates on `totalListenedSeconds`.
4. **Catalog Integrity**: Only verified admins (`request.auth.token.email == 'chirag.varshney_cs24@gla.ac.in' && request.auth.token.email_verified == true` or existence of `/admins/{uid}`) may create, update, or delete `/songs/{songId}` and `/catalogMeta/{metaId}`.
5. **Query Enforcement**: Every `allow list` validates `resource.data` directly (e.g., `resource.data.visibility == 'public'` for catalog reads, `resource.data.ownerId == request.auth.uid` for user subcollections).
6. **Temporal & Immutability Integrity**: `createdAt`, `updatedAt`, `playedAt`, `addedAt`, and `lastSyncedAt` must equal `request.time`. Owner/UID/createdAt fields are immutable on update.
7. **Full-Track Honesty**: `playbackType`, `playbackSource`, and `provider` are strictly enum-checked; `fullPlaybackAvailable` must be boolean.

## Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow field on user profile create**: `{ uid: "u1", displayName: "A", photoURL: "", joinedYear: "2026", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), isAdmin: true }` → rejected by `hasOnly`.
2. **Email spoof on catalog write**: Signed-in user with `email: "chirag.varshney_cs24@gla.ac.in"` and `email_verified: false` attempting `setDoc('/songs/test_1', ...)` → rejected by `email_verified == true`.
3. **Non-owner reading private PII**: User `u2` calling `getDoc('/users/u1/private/info')` → rejected by `isOwner(userId)`.
4. **Blanket user list scraping**: Signed-in user calling `getDocs(collection(db, 'users'))` → rejected by `allow list` requiring `resource.data.uid == request.auth.uid`.
5. **Identity spoofing on playlist create**: User `u1` writing `/users/u1/playlists/pl1` with `ownerId: "u2"` → rejected by `data.ownerId == request.auth.uid`.
6. **Orphaned playlist track**: User `u1` writing `/users/u1/playlists/nonexistent/tracks/song_1` without parent playlist existing → rejected by `exists()` Master Gate.
7. **Poisoned oversized document ID**: Writing to `/users/u1/likedSongs/${"a".repeat(200)}` or ID containing `:` or `/` → rejected by `isValidId()`.
8. **Value poisoning on playlist rename**: Updating playlist `title` to a boolean `true` or 500-char string → rejected by `isValidUserPlaylist(incoming())`.
9. **Immutable field tampering**: Updating playlist `ownerId` or `createdAt` during rename → rejected by `incoming().ownerId == existing().ownerId && incoming().createdAt == existing().createdAt`.
10. **Forged client timestamp**: Creating a liked song with `createdAt: new Date('2020-01-01')` → rejected by `data.createdAt == request.time`.
11. **Unbounded catalog query without visibility filter**: Calling `getDocs(collection(db, 'songs'))` without `where('visibility', '==', 'public')` → rejected by `resource.data.visibility == 'public'`.
12. **Self-assigned admin document**: Signed-in user writing `/admins/{uid}` → rejected by `allow write: if false`.
