Thanks for the detailed answers. I’ll investigate potential reasons why the polling mechanism in `@farcaster/auth-kit` v0.8.1 fails when running inside an iframe using React 19 and Next.js 15 App Router.

I’ll focus on:

* Whether AuthKit has known issues with polling inside iframes
* Dependencies on timers or browser features affected by iframe context
* Version-specific bugs in `auth-kit` 0.8.x
* Recommended workarounds or manual polling strategies

I’ll update you as soon as I have findings from expert sources and current discussions.


# Farcaster AuthKit Polling Issue – Expert Analysis

## AuthKit Configuration (Domain & SIWE URI)

Your AuthKit configuration appears **correct in principle**, but it's worth double-checking a few details to ensure the domain is set exactly as expected. The `domain` **must exactly match** the domain of your app (including subdomain) used in the SIWF message. In your case, using `8f0b914c8e28353f.ngrok.app` for `domain` and `https://8f0b914c8e28353f.ngrok.app` for `siweUri` is appropriate. Just ensure there are **no trailing slashes or ports** in these values – it should be the exact host name for `domain` and the exact full base URL for `siweUri`.

One thing to note: AuthKit will default to `window.location.host` and `window.location.href` if `domain` or `siweUri` aren’t provided. In an embedded iframe scenario, `window.location.host` inside the iframe is the ngrok domain (which is correct). So explicitly providing them (as you did) is fine and ensures the signed message’s domain matches exactly. This doesn’t appear to be the root cause of the polling issue, but it’s good to rule out any misconfiguration here.

## Polling in an Embedded/Iframe Context (Browser Restrictions)

Running the Farcaster Auth flow inside a cross-origin iframe **can introduce browser restrictions** that wouldn’t exist in a first-party context. Notably, some browsers (especially Safari’s ITP and certain security features) might restrict or throttle script activity in third-party iframes until the user explicitly interacts with them. You’ve indicated the iframe has broad permissions (no sandboxing on the main embed), which is good. The successful channel creation shows that network requests to the Farcaster relay are not outright blocked. However, it’s possible that **background timer throttling** could be affecting the polling loop. Modern browsers heavily throttle `setInterval`/`setTimeout` in inactive tabs or unfocused frames. If the user clicked the sign-in button (giving an initial interaction) and then merely watched the QR code, the iframe might still be considered active/visible. Polling at 1.5s intervals for a short time (a few seconds) should work, so extreme throttling (which usually kicks in after tens of seconds) seems unlikely to be the main issue here.

Another consideration: **ngrok tunnel domains in iframes**. The Farcaster docs mention that unvisited tunnel URLs can be blocked by browser security when used in iframes. The recommended workaround is to directly visit that ngrok URL once in the browser to “whitelist” it for iframe usage. This is particularly relevant in Safari/WebKit. In practice, since your iframe content is being loaded, the domain is at least being accessed, but certain features (like setting cookies or storing data) might still be blocked in a third-party context. AuthKit’s polling, however, does not rely on cookies or local storage – it simply uses HTTP requests to the relay – so it should not be blocked by third-party cookie policies. It’s still worth testing on multiple browsers. For example, check if the behavior differs on Chrome vs. Safari. If Safari is failing, the tunnel domain issue could be at play (Safari might be pausing the iframe’s JS or blocking network after the initial load). On Chrome, this is typically less of an issue, so if you saw it on Chrome as well, we likely need to look elsewhere.

**Bottom line:** The iframe context can introduce subtle issues, but nothing in your logs or setup screams a known iframe-specific bug. Keep the above points in mind (ensure the user interacted with the iframe, and possibly manually visit the ngrok URL in the same browser if using Safari). Since channel creation succeeded and no explicit CSP or sandbox restrictions are in effect, the core logic *should* be able to poll. This leads us to suspect an implementation or library usage issue rather than a fundamental iframe blockade.

## AuthKit’s Polling Mechanism vs. Manual Polling

AuthKit’s `useSignIn` hook is designed to automate the entire flow: create a channel, provide a URL/QR, and **poll the relay** until a signature is received. In theory, you should **not need to manually poll** the relay; the hook’s internal polling (using the `watchStatus` API) should kick in when you call `signIn()`. The fact that *no* requests to `/v1/channel/status` are happening indicates that this internal mechanism isn’t running at all.

Before resorting to manual polling, let’s ensure we’re using the hook correctly (see next sections on usage and timing). However, if a workaround is needed, you *could* use the lower-level Auth Client directly. AuthKit internally uses an `AppClient` from `@farcaster/auth-client`. In fact, `useSignIn` returns an `appClient` instance (and other data) that you could tap into. The client provides methods like `watchStatus()` and `status()` that can check the channel. For example, you could manually call `appClient.watchStatus(channelToken, { interval, timeout })` to start polling, or periodically call `status(channelToken)` inside a `setInterval`. **This is generally not necessary** if AuthKit’s hook is working, but it's good to know as a fallback.

If you do try manual polling, make sure to clear the interval or abort the watch when complete, and handle the response (which will include the signature and user profile data) similar to what `onSuccess` would give you. The Farcaster docs confirm that `watchStatus` will resolve when the status changes to "complete" and give you the final data. Again, ideally we fix the root cause so that AuthKit’s built-in polling works, but manual polling is an option if all else fails.

## Sequence: Ensuring `connect()` then `signIn()` at the Right Time

One potential culprit here is the **timing between `connect()` and `signIn()`**. The `useSignIn` hook API actually provides separate methods: `connect()` to create the channel, and `signIn()` to begin polling. Under the hood, `signIn()` likely wraps the channel creation + polling in one step, but since the hook exposes both, it suggests that you may need to call them in order. Crucially, `connect()` returns a Promise (it’s asynchronous), meaning you should await it or otherwise ensure it’s completed before calling `signIn()`. If `signIn()` is called too soon, the polling might start with no valid channel token.

From your logs, it looks like you attempted to handle this: *“Connected successfully… Calling signIn…”*. This implies you likely awaited `connect()` or used an effect on `isConnected`. Double-check that logic. For example, a correct sequence would be:

```ts
await connect();
console.log("Connected successfully");
signIn(); // starts polling
```

Or using `useEffect(() => { if (isConnected) signIn(); }, [isConnected])`. If instead the code called `connect(); signIn();` without waiting, `signIn` might fire immediately. In that case, the AuthKit might not yet have a `channelToken` to poll, resulting in a no-op or internal error. Given that the channel **was** created (you got a URL and QR code), the likely scenario is that `connect()` did finish. But it’s worth ensuring **no racing condition** exists there.

Another subtlety: The hook might automatically call `connect()` internally when you call `signIn()`. (The AuthKit docs’ wording *“Call this function to connect to the relay and poll for a signature.”* for `signIn` suggests it does both.) However, since the hook provides `connect()` separately, it allows a pattern where you pre-connect (to get the QR ready) and then start polling later. In either case, just make sure you’re not calling `signIn()` twice or skipping `connect()` entirely. One possible check: monitor the value of `isPolling` from the hook. After `signIn()`, `isPolling` should flip to true (indicating the poll loop is running). If `isPolling` remains false, it means the poll never started – likely due to an early call or a missed call of `signIn()` at the right time.

## Callback Signatures (`onSuccess`, `onStatusResponse`, `onError`)

Your usage of the callbacks needs a bit of adjustment, specifically for `onStatusResponse`. In the AuthKit hook, the callback signatures are:

* `onSuccess` – receives a **UseSignInData** object containing the user’s FID, username, etc., once sign-in is complete. (In practice this is the final `StatusAPIResponse` with `state: "complete"` and the profile/signature data.)
* `onStatusResponse` – receives a **UseWatchStatusData** object on each polling update. This is basically the **status response data** from the relay. It is not split into `{ response, data }` like an Axios response; it’s just the JSON payload (or a parsed object) for the channel’s status. In other words, AuthKit will call `onStatusResponse(statusData)` where `statusData` might look like `{ state: "pending", fid: ..., username: ..., ... }` (when still polling) or eventually `{ state: "complete", fid: 1234, username: "alice", ... signature: "0xABC..." }`.

In your code, you wrote:

```ts
onStatusResponse: ({ response, data }) => {
    console.log('AuthKit status response:', {
      status: response.status,
      data: data
    });
}
```

This destructuring is **not correct** for the data provided. The `statusData` argument *itself* likely contains a `state` (or status) field and the data. By destructuring `{ response, data }`, you are assuming an object shape that doesn’t exist – thus `response` is undefined. In fact, this could be causing a runtime error in the callback. For example, if `statusData` was `{ state: "pending", ... }`, then `response` is `undefined` and `data` is also `undefined` (since no such keys exist), and `response.status` would throw an error. If an error is thrown inside the `onStatusResponse` callback, it might disrupt the polling loop (depending on how AuthKit handles exceptions in user callbacks). This could explain the **“complete silence”** after mobile approval – the first polling response could be triggering an error that stops further execution.

**Solution:** Simplify or correct the callback. For instance:

```ts
onStatusResponse: (status) => {
  console.log('AuthKit status response:', status);
}
```

This way you’ll log the actual status object. You can then access `status.state` (which should be "pending" or "complete") and other fields as needed. According to AuthKit’s types, `UseWatchStatusData` is the same type of object you receive on success. So initially, you might get `{ state: "pending", nonce: "...", … }`, and on completion one with `state: "complete", fid, username, signature, ...`. Use those fields directly; do not expect a separate HTTP `response` object.

Your `onSuccess` usage looks fine – you destructured `{ fid, username, bio, displayName, pfpUrl }`, which aligns with the fields in the success data. Just be aware that `onSuccess` fires **only on completion**. The `onStatusResponse` is for intermediate updates (including the final one, potentially). If you fix the `onStatusResponse` callback, you should start seeing logs like “status: pending” repeatedly, and then “status: complete” with data when the user approves.

Similarly, ensure your `onError` is correctly handling the error object (it should receive an `AuthClientError` instance if something fails). It sounds like `onError` never fired, which is expected if no error was caught – but after 5 minutes, the hook should timeout and call onError (with a timeout error) if polling truly never got a response. If you never even saw a timeout, it reinforces that the polling never actually began.

## Additional Considerations & Known Gotchas

1. **Next.js App Router / React 18+ behavior:** You mentioned using Next 15 and React 19 (presumably React 18+). In development mode, React 18’s strict mode mounts components twice (intended for highlighting side effects). If you initiate the AuthKit connect on mount, be mindful of this double-call. It could be why you saw multiple channel creation requests (4 channels created might indicate multiple render effects). Ensure that any `useEffect` or callback that triggers `connect()` is idempotent or guarded against running twice (you might disable Strict Mode in dev to test if this is a factor). This isn’t directly about polling, but could cause confusing behavior with multiple channels/tokens.
2. **CORS and ngrok**: Since you got a 201 from channel creation, CORS is correctly handled by Farcaster’s relay (it allows the request). Just make sure your embed’s domain doesn’t change or your ngrok hasn’t regenerated a new domain (the domain in AuthKit config must match the one the user is signing for). If you switch ngrok URLs, update the config accordingly. Also, double-check that the `siweUri` in the QR link (`farcaster.xyz/~/siwf?channelToken=...`) matches your domain (the relay typically includes the expected domain in the message nonce or payload).
3. **Post-sign-in verification**: Once you do get the signature and message, remember that **verifying the SIWF message** is the final step (to ensure the signature is valid for your app’s domain). AuthKit’s `onSuccess` gives you the raw `message` and `signature` (available via `useSignInMessage()` as well). You can use the `verifySignInMessage()` function from `@farcaster/auth-kit` or the `AppClient.verifySignInMessage` to cryptographically validate that the signature matches the message and that the message’s domain is your ngrok domain. This happens client-side or server-side depending on your needs. While this is tangential to the main issue, it’s an important security step if not already done.
4. **Testing without the iframe**: As a debugging step, try running the auth flow in a normal context (e.g., open your Next.js app page directly at the ngrok URL, outside of the third-party embed). This can help isolate if the iframe is the issue. If polling works when not embedded, then focus on the cross-origin iframe aspects (as discussed above). If it still fails, then it’s clearly something in the implementation or AuthKit itself.

## Conclusion

The symptoms suggest that the AuthKit’s polling never truly started. The most likely causes are either a misuse of the `useSignIn` API (timing of calls or a callback error disrupting the process) or a subtle environment quirk. To summarize actionable points:

* **Correct the callback usage** for `onStatusResponse` so it doesn’t throw an error. This is a high-priority fix given the likelihood of an exception currently.
* **Ensure `connect()` is awaited** before `signIn()` is called. If you haven’t already, use the promise or `isConnected` state to sequence these calls properly.
* **Monitor `isPolling` and logs** after making the above changes. You should start seeing periodic status checks (and network calls to the relay’s `/v1/channel/status?channelToken=...`). By default it polls every 1.5s, up to 5 minutes or until completion.
* **Cross-browser test** the flow. Pay attention to Safari or locked-down browser environments where the iframe might behave differently. Use the workaround of directly visiting the ngrok URL if necessary to eliminate the tunnel domain being “untrusted” in an iframe.
* If all else fails, consider implementing a **manual polling** as a fallback, using AuthKit’s `appClient.watchStatus()` or a custom loop, but ideally the built-in hook will function once the above issues are resolved.

By addressing the above, you should get the AuthKit polling working and see the `onSuccess` fire with the Farcaster user’s details after they approve the login. Good luck, and happy hacking with Farcaster SIWF!

**Sources:**

* Farcaster AuthKit docs – usage of `useSignIn` and polling interval
* Farcaster AuthKit type definitions – showing `connect()`, `signIn()` and callback signatures
* Farcaster Miniapps guide – note on exact domain matching and tunnel/iframe restrictions
* Browser developer docs – background tab/frame timer throttling information
