## Farcaster Authentication Integration Research (Host Service)

Goal: Add Farcaster (SIWF) as a first-class authentication method to the host-service embed flow, alongside ENS and Universal Profile, and integrate Farcaster friend syncing.

### Sources reviewed
- docs/o3-farcaster.md (primary spec for SIWF, custody verification, user/session model, and friend sync)
- Frontend embed flow and auth UI
  - `src/app/embed/page.tsx`
  - `src/components/embed/AuthenticationStep.tsx`
  - `src/components/embed/ProfilePreviewStep.tsx`
  - `src/components/embed/SignatureVerificationStep.tsx`
  - `src/components/embed/SessionCheckStep.tsx`
  - `src/components/embed/AuthCompleteStep.tsx`
  - `src/components/auth/AuthenticationFlow.tsx`
- Backend auth/session endpoints
  - `src/app/api/auth/generate-challenge/route.ts`
  - `src/app/api/auth/verify-signature/route.ts`
  - `src/app/api/auth/create-anonymous/route.ts`
  - `src/app/api/auth/sessions/route.ts`
  - `src/app/api/auth/validate-session/route.ts`
- Session infrastructure and messaging
  - `src/lib/SessionManager.ts`
  - `src/lib/embed/services/auth/AuthenticationService.ts`
  - `src/lib/embed/services/messaging/MessageRouter.ts`
  - `src/lib/embed/services/iframe/IframeManager.ts`
- Data provider and friends services
  - `src/lib/DataProvider.ts`
  - `src/lib/friends/EfpFriendsService.ts`
  - `src/lib/friends/UpFriendsService.ts`
- Database schema snapshot
  - `docs/current-db-schema.md`

### High-level flow today (ENS/UP/Anon)
1. Embed loads and checks existing session (`SessionCheckStep` via `/api/auth/validate-session`).
2. If no session, `AuthenticationStep` offers ENS, UP, or Anonymous.
3. ENS/UP: generate challenge → sign (wallet/UP) → backend `/verify-signature` → create user/session → profile preview → continue.
4. Anonymous: direct `/create-anonymous` → session.
5. Completion posts `curia-auth-complete` with `identityType` to parent.

### What Farcaster adds (from o3-farcaster.md)
- New identity type: `farcaster`.
- Auth via Sign-In with Farcaster (SIWF) using the Farcaster Auth Relay (Warpcast):
  - Create channel → present deep link/QR → poll status → receive SIWE message + signature + user info (fid, username, displayName, pfpUrl, custody address).
  - Server verifies: recover address from SIWE, confirm `custodyOf(fid)` on Optimism matches recovered address, validate message fields.
  - Upsert user and create session (30-day), return token + user.
- User modeling:
  - `users.identity_type = 'farcaster'`
  - `user_id = fc:<fid>`
  - `users.wallet_address = custody address`
  - Farcaster handle stored (proposed: reuse `users.ens_domain` to hold the Farcaster username). Optionally store `fid` inside `users.settings`.
- Friend sync:
  - Fetch follow graph via Farcaster Hub API or Neynar and cache in `user_friends`. Create stub `users` rows for unseen Farcaster friends using `fc:<fid>`.

### Schema impact (current state vs needed)
Current (`docs/current-db-schema.md`):
- `users.identity_type` check allows: `legacy | ens | universal_profile | anonymous` (no `farcaster`).
- `authentication_sessions.identity_type` check allows: `ens | universal_profile | anonymous` (no `farcaster`).
- `users` has columns: `wallet_address`, `ens_domain`, `up_address`, `is_anonymous`, `settings jsonb` and a `check_identity_data` that enforces per-type constraints.
- `user_friends` does NOT have `friend_source` or `external_address` columns referenced in o3-farcaster.md. It has `friendship_status`, `synced_at`, and unique `(user_id, friend_user_id)`.

Required migrations:
- Extend `users.identity_type` check to include `'farcaster'`.
- Extend `authentication_sessions.identity_type` check to include `'farcaster'`.
- Update `users.check_identity_data` to permit Farcaster users. If reusing `ens_domain` to store Farcaster handle, enforce `wallet_address IS NOT NULL AND ens_domain IS NOT NULL` when `identity_type = 'farcaster'`.
- Optional: add `settings->farcaster.fid` for explicit numeric fid (no schema change needed since `settings` is jsonb). No new columns strictly required.
- Optional (future): if we want `friend_source`/`external_address` fields for analytics, add columns to `user_friends`. Not required for MVP; we can use existing columns.

### Backend API changes (host-service)
- New Farcaster endpoints (suggested):
  - `POST /api/auth/farcaster/create-channel`: calls Farcaster Auth Relay to create a channel; returns `channelToken` and SIWF URL for QR/deeplink.
  - `GET /api/auth/farcaster/status?channelToken=...`: polls Relay for completion; when complete returns SIWE `message`, `signature`, and user metadata (fid, username, displayName, pfpUrl, custody address). Could also be `POST` if we need headers.
    - Alternative: fold into a single `POST /api/auth/farcaster/complete` that takes `channelToken`, fetches status server-side, verifies, and returns session.
- Extend `POST /api/auth/verify-signature` OR add `POST /api/auth/farcaster/verify`:
  - For Farcaster: verify SIWE with `ethers.utils.verifyMessage`, parse claimed `fid`, call Optimism Id Registry `custodyOf(fid)` to confirm custody address equals recovered signer.
  - Validate SIWE fields (domain, resource `farcaster://fids/<fid>`, chainId 10) to the extent provided.
  - Upsert user and create a 30-day session:
    - `user_id = fc:<fid>`
    - `identity_type = 'farcaster'`
    - `wallet_address = custody address`
    - `ens_domain = username` (repurposed)
    - `name = displayName || username`
    - `profile_picture_url = pfpUrl`
  - Return `{ user, token, expiresAt }` (same as ENS/UP format).
- Update session endpoints to include Farcaster type in unions:
  - `src/app/api/auth/sessions/route.ts`: `identity_type` union → add `'farcaster'`.
  - `src/app/api/auth/validate-session/route.ts`: pass `user.identity_type = 'farcaster'` when applicable.

Optimism RPC:
- Add `NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL` or similar for Id Registry read calls. Implement `custodyOf(fid)` call in a small helper (similar to existing Ethereum/LUKSO raw calls).

### Frontend embed changes
- UI: Add a Farcaster option card to `AuthenticationStep.tsx`.
  - Clicking it triggers: request channel → show QR/deeplink UI → poll status → submit to backend verify → receive session → build `ProfileData`.
  - For profile preview, we can show Farcaster name/avatar using the returned metadata; skip the wallet-based signature step.
- Types: extend identity discriminators to include `'farcaster'`.
  - `src/types/embed.ts`, `src/lib/embed/types/EmbedTypes.ts`, any union types in `SessionManager`, `AuthenticationService`, and UI components that branch on identity type.
- State flow adjustments:
  - `SessionCheckStep`: if an existing session has `identity_type = 'farcaster'`, map to `ProfileData.type = 'farcaster'`.
  - `SignatureVerificationStep`: should no-op for Farcaster (skip), since SIWF signature is already verified server-side; ensure control flow bypasses this step for Farcaster.
  - `AuthCompleteStep`/postMessage: include `identityType: 'farcaster'` when notifying parent.

Suggested new frontend pieces:
- `components/farcaster/FarcasterLogin.tsx`: renders QR code/deeplink, handles polling, and calls backend to complete and establish session. Returns `ProfileData` with `{ type: 'farcaster', userId, name, avatar, sessionToken }`.

### Friend sync integration
- Extend `DatabaseDataProvider.getUserFriends` to support Farcaster users:
  - Branch on `identity_type === 'farcaster'` and derive fid: parse from `user_id` (`fc:<fid>`) or from `users.settings`.
  - Add a new service `src/lib/friends/FarcasterFriendsService.ts`:
    - `fetchUserFollowing(fid: number)` via Neynar or Hub; normalize to `{ id: 'fc:<friend_fid>', name, image }`.
    - `fetchWithCache(fid, userId)`: upsert stub `users` for unseen friends (identity_type = 'farcaster', name/avatar/username, is_anonymous=false), then upsert `user_friends` rows with `friend_user_id = 'fc:<friend_fid>'`, `friend_name`, `friend_image_url`, `friendship_status = 'active'`, `synced_at = NOW()`.
    - Use existing schema; no `friend_source` needed for MVP.
  - Paginate as done for ENS/UP.

### Messaging & parent integration
- `MessageRouter` and `AuthenticationService` already relay `identityType` to the parent and fetch user profile/communities via the proxy. Ensure type unions include `'farcaster'` and that UX flows handle Farcaster sessions similarly to ENS/UP.

### File touch list (likely)
- Backend API:
  - Add: `src/app/api/auth/farcaster/create-channel/route.ts`
  - Add: `src/app/api/auth/farcaster/status/route.ts` (or `complete/route.ts`)
  - Extend: `src/app/api/auth/verify-signature/route.ts` (add Farcaster branch) OR add `src/app/api/auth/farcaster/verify/route.ts`
  - Update unions: `src/app/api/auth/sessions/route.ts`, `src/app/api/auth/validate-session/route.ts`
  - Helpers: small Optimism Id Registry call helper
- Frontend embed:
  - Add: `src/components/farcaster/FarcasterLogin.tsx`
  - Update: `src/components/embed/AuthenticationStep.tsx` (new card/flow)
  - Update: `src/app/embed/page.tsx` (map farcaster session to `ProfileData`), `ProfilePreviewStep.tsx` (handle farcaster variant), `SignatureVerificationStep.tsx` (skip for farcaster)
  - Update identity unions in: `src/types/embed.ts`, `src/lib/SessionManager.ts`, `src/lib/embed/services/auth/AuthenticationService.ts`
- Friends:
  - Add: `src/lib/friends/FarcasterFriendsService.ts`
  - Update: `src/lib/DataProvider.ts` (add farcaster branch in `getUserFriends`)
- Migrations (SQL):
  - Update checks for `users.identity_type` and `authentication_sessions.identity_type`
  - Update `users.check_identity_data` to include farcaster rule

### Security & CORS
- Apply the existing CORS utilities (`applyCorsHeaders`, `validateOriginOrError`) to all new endpoints.
- Handle SIWF data only server-side; never trust client-provided fields without verification.

### Configuration
- New env vars:
  - `OPTIMISM_MAINNET_RPC_URL` (or `NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL` if shared) for Id Registry calls
  - Farcaster Auth Relay credentials if required (bearer key)
  - Optional Neynar API key for friends sync (`NEYNAR_API_KEY`)

### Open decisions
- Column for Farcaster username:
  - MVP: reuse `users.ens_domain` as spec suggests; schema check updated accordingly.
  - Alternative: add `users.farcaster_username` (new column) and adjust checks. More explicit but not required.
- Endpoint shape:
  - Separate channel/status endpoints vs single `complete` endpoint. Simpler client code with single endpoint that handles status+verify server-side.
- Friend sync frequency/caching policy:
  - MVP: on-demand via `fetchWithCache` with a simple TTL; future: scheduled refresh.

### Rollout plan (phased)
1) Migrations: allow `farcaster` identity in `users` and `authentication_sessions`; adjust `check_identity_data`.
2) Backend SIWF:
   - Implement Farcaster create/status/verify; custody check against Id Registry; session creation.
3) Frontend:
   - Add Farcaster option UI and polling; update union types; skip signature step for farcaster.
4) Friends:
   - Implement `FarcasterFriendsService` and `getUserFriends` branch.
5) QA & hardening:
   - CORS, error cases, retries, UI polish, analytics/logging.

### Risks / mitigations
- Id Registry RPC instability: use multiple OP RPC fallbacks (like Ethereum/LUKSO helpers).
- Relay polling edge cases: robust retry/backoff; channel expiry handling.
- Username storage in `ens_domain`: document clearly in code; consider future dedicated column.

### Minimal acceptance criteria (MVP)
- Farcaster card appears in embed auth.
- SIWF completes and creates a 30-day session; parent receives `identityType: 'farcaster'` and can switch iframe.
- User row created as `fc:<fid>` with username/avatar and custody address.
- `getUserFriends` returns Farcaster follows when identity is `farcaster` (Neynar-based), with stubs created as needed.


