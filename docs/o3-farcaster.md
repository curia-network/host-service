Great. I’ll compile detailed, end-to-end instructions for your Cursor AI agent to integrate Farcaster login via Sign in with Farcaster (SIWF) into the embed auth route. This will include session creation, identity storage, syncing Farcaster profile and friends, and ensuring the new identity type is as integrated as ENS and UP in the system.

I’ll let you know once everything is ready.


# Adding Farcaster Authentication and Friend Sync

## Overview of Farcaster SIWF (Sign-In with Farcaster)

Farcaster supports a **Sign-In with Farcaster (SIWF)** flow that lets users authenticate with their Farcaster account, similar to "Sign in with Google" but using their Farcaster identity. Under the hood, SIWF is based on the EIP-4361 “Sign in With Ethereum” standard, customized for Farcaster. In particular, the signed message must include a specific **statement** and reference the user’s Farcaster ID (FID). For example, the EIP-4361 message will have:

* **Statement:** `"Farcaster Auth"`
* **Chain ID:** `10` (Optimism mainnet, where Farcaster IDs live)
* **Resource:** a URI of the form `farcaster://fids/<fid>` referencing the user’s Farcaster ID.

This ensures the signature is tied to the user’s Farcaster identity. The user’s **custody address** (the Ethereum address controlling their Farcaster ID) is used to sign the message.

## SIWF Authentication Flow

The Farcaster auth flow uses an **Auth Relay** (hosted at `connect.farcaster.xyz`) to mediate between our app and the Farcaster client (Warpcast mobile app). The high-level steps are:

1. **Initiate SIWF:** When the user chooses “Sign in with Farcaster”, our backend will call the Farcaster Auth Relay to create a new auth **channel**. This returns a unique `channelToken` and a **SIWF deep link URL** that encodes the signing request. We will include our application’s domain (e.g. `ourapp.com`) and a callback URI in this request. The response gives us a URL like:

   ```
   https://warpcast.com/~/sign-in-with-farcaster?...&channelToken=<UUID>&domain=ourapp.com&uri=https://ourapp.com/login
   ```

   We’ll send this URL to the client (front-end).

2. **User Approval via Warpcast:** On the client side, we present the SIWF URL to the user. For desktop, we show a **QR code** containing the URL; for mobile, we can redirect or use a deep link. The Warpcast app scans or opens this link, which prompts the user with a **Farcaster sign-in approval** screen. The user will see something like “`ourapp.com` wants you to sign in with your Farcaster account” and can approve the request.

3. **Signature Generation:** Upon approval, the Warpcast app generates the EIP-4361 **SIWE signature** using the user’s Farcaster custody wallet. Warpcast automatically includes the required fields (our domain, nonce, issued time, etc., and the `farcaster://fids/<fid>` resource for the user’s FID) in the message, and then signs it. Warpcast then **uploads the signature and user info** to the Auth Relay channel. At this point, the Auth Relay has the signed message, the signature, and metadata like the user’s Farcaster FID, username, profile display name, avatar URL, etc., associated with that `channelToken`.

4. **Polling for Completion:** Our backend (the “requesting app”) polls the Auth Relay’s status endpoint to check if the signature is ready. We use the `channelToken` (with a bearer auth header) to query `GET https://connect.farcaster.xyz/v1/channel/status`. Initially the status will be `pending`. Once the user has signed, this endpoint returns `state: "completed"` along with the SIWE `message`, `signature`, and the Farcaster user’s info (their `fid`, `username`, `displayName`, `pfpUrl`, etc.). Our backend can perform this polling either via a short interval loop or by holding an open connection until completion (since the channel lives up to 1 hour).

5. **Verifying the Signature:** When we retrieve the completed SIWF payload, we **verify the signature server-side** for security. This involves:

   * Using Ethereum signature recovery to get the signer’s address from the provided `message` and `signature` (similar to how we verify ENS/UP signatures using `ethers.utils.verifyMessage`).
   * Confirming that this recovered address indeed controls the Farcaster ID (FID) that the user claims. We can do this by querying the Farcaster **Id Registry** contract on Optimism. The Id Registry’s `custodyOf(fid)` function returns the Ethereum address currently owning that FID. We check that `custodyOf(reported_fid)` matches the recovered address. This step is analogous to how we verify ENS domain ownership on-chain – it ensures the Farcaster account truly belongs to the signer.
   * Additionally, validate that the SIWE message fields are correct: it should contain our domain and the correct FID resource. (Warpcast handles this, but we double-check integrity in case of tampering).

   **Security note:** The Auth Relay and Warpcast are trusted to supply correct data (only the official Warpcast app can post to the channel). But performing our own verification provides defense in depth. The Farcaster docs even provide a `verifyFidSignature` helper in the contract, though simply checking `custodyOf` is sufficient here.

6. **Creating the User Session:** Once the signature is verified, we proceed to create or update the user in our database and establish a session, similar to ENS/UP flows:

   * **User Identity Record:** We add support for a new `identity_type` value: `"farcaster"`. In the `users` table, a Farcaster user will have `identity_type = 'farcaster'`. We will update the `users` table constraint to allow this value (currently it accepts 'legacy', 'ens', 'universal\_profile', 'anonymous').

     For a Farcaster user, we will store:

     * **User ID:** Following the pattern used for ENS and UP (`ens:<name>` and `up:<address>`), we generate a stable user\_id like `fc:<fid>`. Using the Farcaster ID ensures uniqueness and consistency. For example, if the user’s FID is 1234, `user_id = "fc:1234"`.
     * **Wallet Address:** The Ethereum address (custody address) is stored in `users.wallet_address` (just as we do for ENS). This is the address that signed the SIWF message, confirming control of the Farcaster account.
     * **Farcaster Username:** We will also record the user’s Farcaster username/handle. We can reuse the `ens_domain` column to store this username for Farcaster accounts (since for `identity_type='farcaster'` it won’t be an ENS domain but rather the Farcaster handle). This approach avoids a schema change. We will adjust the `check_identity_data` constraint accordingly, e.g.: allow `ens_domain` to be non-null for Farcaster as well. (Alternatively, we could add a new `farcaster_username` column – but reusing `ens_domain` is simpler and the context is clear from identity\_type.)
     * **Name and Avatar:** We’ll populate the `users.name` with the Farcaster display name or username. Warpcast provides `displayName` (the user’s profile name) and `username` (their handle). We can set `name = displayName || username`, giving preference to the user’s chosen display name (falling back to the handle if no separate display name). The `profile_picture_url` will be set to the Farcaster profile picture URL (`pfpUrl` from Warpcast). For example, if the user’s Farcaster handle is alice, and display name is “Alice 🇫🇷”, then `users.name = "Alice 🇫🇷"` and `ens_domain` (as repurposed) = `"alice"`. The avatar URL from Farcaster (if any) goes into `users.profile_picture_url`.
     * **Timestamps:** Set `last_auth_at = NOW()` and `auth_expires_at = NOW() + 30 days` (mirroring how ENS/UP logins create 30-day sessions).

   * **Upsert Logic:** In our auth flow (similar to the ENS/UP logic in `verify-signature`), we will check if a user with user\_id `fc:<fid>` already exists. If yes, we update their profile (name or avatar might have changed on Farcaster) and update their auth timestamps. If not, we insert a new user row with all the Farcaster details. This ensures idempotent logins.

   * **Session Creation:** Finally, we create a new session in the `authentication_sessions` table for this user. We mark `identity_type = 'farcaster'` (so we must also extend the session table’s allowed types) and store the session token, the associated wallet address, and the signed message and signature (for audit). The session functions the same way as ENS/UP sessions – typically a 30-day cookie or token that the front-end uses for authenticated requests. We’ll invalidate any previous sessions for this user (`is_active = false` on old sessions) to keep only one active login.

   * The API then returns the session token and basic user info to the client. For example, the JSON response might include the `user_id`, `identity_type: "farcaster"`, `name` and `profile_picture_url`, along with the session `token` and `expiresAt` timestamp. The front-end can store the token (or we set it as an HttpOnly cookie) to authenticate subsequent requests.

**Note:** This integration is designed to be **“painless”** for the user – they simply scan and approve. Behind the scenes, we leverage Farcaster’s own recommended SIWF approach (including their hosted relay) to handle the heavy lifting. Since the Farcaster login is independent of Common Ground’s wallet challenges (the user proves ownership via Warpcast instead of signing our custom message), we just need to trust and verify the provided signature.

## Database Schema Updates

To support Farcaster identities, we will make a few schema modifications:

* **Users Table:** Allow `identity_type = 'farcaster'`. We’ll update the `check_identity_type` constraint (or similar) on `users.identity_type` to include 'farcaster'. We will also include Farcaster in the `check_identity_data` constraint. For Farcaster users, we require a `wallet_address` (custody address) and a username. If reusing `ens_domain` for the Farcaster handle, then for `identity_type='farcaster'` we will ensure `wallet_address IS NOT NULL AND ens_domain IS NOT NULL` (meaning the Farcaster handle is stored in `ens_domain`).

  *(If we choose to add a new column `farcaster_username`, we would set that instead and adjust constraints accordingly. But for now, using `ens_domain` is acceptable since it’s just a field to hold an external identifier.)*

* **Authentication Sessions:** Update the `authentication_sessions.identity_type` constraint to include 'farcaster' as a valid value (currently it enumerates ens, universal\_profile, anonymous). We’ll store Farcaster sessions similarly to ENS: including the wallet address, signed\_message, and signature in the session record.

* **User Friends Table:** If we have a constraint or enumerated field for friend sources, we’ll add 'farcaster' there as well. (In our friend syncing, we tag entries by source; earlier we had 'efp' for Ethereum Follow Protocol and 'universal\_profile' for UP friends. We should include 'farcaster' as a new source type so we can distinguish Farcaster-derived friendships in cached data.)

No other schema changes are strictly required. The existing `users.settings` JSON column can be leveraged to store any additional Farcaster metadata if needed (for example, we might store the numeric FID in `users.settings.farcaster.fid` for internal reference, since our `user_id` already encodes it). However, since we embed FID in the user\_id and also store the username, this is optional.

## Farcaster Friend Synchronization

We want Farcaster users on our platform to see their Farcaster social connections in the forum (just like ENS users see their Ethereum friends and UP users see their UP connections). We will integrate Farcaster into the **friend sync service** that our host-service provides.

**Data Source:** Farcaster’s social graph (follow relationships) can be accessed via the Farcaster Hub APIs or third-party services. An easy route is to use the **Neynar API**, which indexes Farcaster data. Neynar provides endpoints for follower/following info; for example, `GET https://api.neynar.com/v2/farcaster/user/channels?fid=<FID>` returns the list of all channels (users) that a given FID follows. This corresponds to the Farcaster accounts our user is following (their "friends" in a one-way follow sense). We can use this to fetch the user’s Farcaster follow list. Alternatively, we could run our own Farcaster Hub client to query follows, but using a hosted API is faster to implement. (We will need an API key for Neynar or any chosen service – e.g., Neynar requires an `x-api-key` header for requests.)

**Friends Service Implementation:** We will create a new service module, e.g. `FarcasterFriendsService`, analogous to our `EfpFriendsService` and `UniversalProfileFriendsService`:

* `async fetchUserFollowing(fid: number): Promise<FriendInfo[]>` – This method calls the external API to get the list of FIDs the user is following on Farcaster. It will then fetch profile details for those FIDs. Many APIs (like Neynar) include user details in the response (username, display name, avatar). If not, we can perform additional profile lookups via Farcaster’s profile API or a bulk info fetch. The output will be normalized to our `FriendInfo` format:

  ```ts
  interface FriendInfo {
    friend_user_id: string;
    friend_name: string;
    friend_image_url: string;
    // ...other fields if needed like profile bio
  }
  ```

  For each followed Farcaster user, we’ll set:

  * `friend_user_id = "fc:<friend_fid>"` (to match how we identify Farcaster users in our system).
  * `friend_name` = that user’s display name or username.
  * `friend_image_url` = profile picture URL (if available).

* `async fetchWithCache(fid: number, userId: string): Promise<FriendInfo[]>` – This method wraps the raw fetch with caching logic. On first request (or if cache is stale), it will call `fetchUserFollowing(fid)`, then store the results in our database’s `user_friends` table for quick subsequent access. We will:

  * **Caching Strategy:** Similar to ENS/UP, we can cache the friend list and refresh it periodically (e.g. daily) or on demand. We have added columns like `friend_source`, `external_address`, and `cached_at` to `user_friends` for caching external friends. We’ll utilize them:

    * Use `friend_source = 'farcaster'` for these entries.
    * We may store the friend’s Farcaster custody address or FID in `external_address` if needed (for reference), but since `friend_user_id` encodes `fc:fid`, we already have the FID in the ID. We might use `external_address` to store the friend’s wallet address (custody address) if we retrieve it, though this might be optional.
    * Set `cached_at` timestamp when we update.

  * **Upsert Friends:** For each friend from Farcaster, we need to ensure they exist in our `users` table (because `user_friends.friend_user_id` is a foreign key to `users.user_id`). This is a key difference from ENS: if a Farcaster friend hasn’t logged into our forum yet, we will **provisionally create a user entry for them**. This entry will represent the Farcaster user in our system so that they can appear in the friend list. We’ll insert:

    * `user_id = "fc:<friend_fid>"`,
    * `identity_type = 'farcaster'`,
    * `name = friend’s display name` (or username),
    * `profile_picture_url = avatar URL`,
    * `wallet_address = friend’s custody address` (if obtainable via Farcaster Id Registry or provided by API),
    * `ens_domain` (or `farcaster_username`) = friend’s Farcaster username,
    * and perhaps mark them in `users.settings` or a flag as “external friend, not yet active”. We can leave `auth_expires_at` null since they’ve never signed in, and obviously no session.

    This way, if that friend later joins the platform via Farcaster sign-in, we’ll detect the existing `user_id` and simply update their record (ensuring a seamless identity match). This is similar to how we might pre-create ENS friend users by their wallet address.

  * Once we have user records for all friends, we then upsert the `user_friends` entries: for each friend, either update if an entry exists or insert a new one:

    * `user_id` = the current user’s ID (`fc:<my_fid>`),
    * `friend_user_id` = `fc:<friend_fid>`,
    * `friend_name` = friend’s name (for quick access),
    * `friend_image_url` = avatar,
    * `friendship_status = 'active'`,
    * `friend_source = 'farcaster'`,
    * `external_address` = friend’s wallet (if we stored it),
    * `synced_at = NOW()`.

  * We may want to remove any outdated friends that are no longer followed. A simple approach is to delete all `user_friends` with `user_id = currentUserId AND friend_source='farcaster'` before inserting the new list, then insert fresh. This way we only store the current following set.

  With caching, subsequent calls to `getUserFriends` won’t hit the external API frequently. If `cached_at` is recent (within our staleness threshold), we can return the cached list directly. If data is older, we refresh by calling `fetchUserFollowing` again.

* **Integration in DataProvider:** We will update our `DatabaseDataProvider.getUserFriends()` to handle Farcaster. In the logic where we detect identity type:

  ```ts
  if (userInfo.data?.identity_type === 'farcaster' && userInfo.data.wallet_address) {
      const friends = await farcasterService.fetchWithCache(userInfo.data.fid, userId);
      return { data: { friends: this.paginateFriends(friends, limit, offset) }, success: true };
  }
  ```

  Here, `userInfo.data.fid` could be stored in `users.settings` or we derive it by parsing the user\_id (everything after `fc:`). Since our user\_id is `fc:1234`, we can parse out the FID integer easily for the API call if we didn’t store it separately. We use the FarcasterFriendsService to get the friend list (cached or fresh), then paginate it as needed for the response. If the user is legacy or anonymous (or if something fails), we fall back to returning an empty list or cached data as we do for others.

With this in place, when the forum front-end (embed) requests `getUserFriends` for a Farcaster-authenticated user, they will receive a list of their Farcaster follows. This list will include any other users who have joined via Farcaster (in which case those friends might show as active users) as well as Farcaster friends who have never been on the platform (those will exist as stub users as described). The friends are identified by name and profile picture, providing a seamless social experience.

## Summary

In summary, we are adding Farcaster as a first-class authentication method alongside ENS and Universal Profile:

* **Auth Flow:** Implement **Sign In with Farcaster** using Farcaster’s recommended SIWF standard and Auth Relay. The user will authenticate by scanning a QR code and signing a Farcaster-specific message in Warpcast, which we verify and use to log them in. This approach leverages Farcaster’s existing infrastructure and ensures the user truly owns the Farcaster account (via on-chain verification of FID ownership).

* **User Data:** We extend our `users` schema to include Farcaster identities (`identity_type='farcaster'`). We store the user’s Farcaster handle, their custody wallet address on Ethereum, and profile info (name, avatar) on record. The user’s global ID in our system will be prefixed with `fc:` for easy recognition. Session management (30-day token) is handled just like other identity types.

* **Friend Sync:** We integrate Farcaster follow relationships into the forum’s social features. By using Farcaster’s APIs (e.g. via Neynar), we fetch the list of accounts each Farcaster user is following and expose them as friends in the forum. We cache this data and keep it updated. This includes creating placeholder user records for Farcaster friends who haven’t joined yet, so that they can appear in the friend list (and be seamlessly claimed if they join later).

Overall, Farcaster login should be as **painless** as ENS/UP for users – one click (or scan) and done. On the backend, the changes are straightforward: we follow the existing multi-step pattern (challenge -> signature -> verify -> create session) tailored to Farcaster’s flow, and we plug Farcaster into our social graph syncing system. This will allow Farcaster users to authenticate easily and immediately see their Farcaster social circle reflected on our platform, enhancing engagement.

**Sources:**

* Farcaster FIP-11 (Sign in With Farcaster) – defines the SIWF message format (Optimism chain ID 10, “Farcaster Auth” statement, FID resource) and the overall request flow using the Auth Relay (channel creation, QR code, Warpcast signing, status polling).
* Farcaster Auth Relay API – provides endpoints to create channels and retrieve the signed SIWF payload (includes `fid`, `username`, `displayName`, etc.).
* Farcaster ID Registry – smart contract on Optimism that maps FIDs to Ethereum addresses (used for ownership verification via `custodyOf(fid)` returning the custody address).
* Neynar API for Farcaster – allows fetching a user’s following list (`/v2/farcaster/user/channels?fid=...`) which we use for friend syncing.
