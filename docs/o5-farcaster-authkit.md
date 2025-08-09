Thanks for the details! I’ll put together a full integration guide to help your cursor AI agent implement Farcaster sign-in using Auth Kit in a Next.js App Router project. It’ll include client-side sign-in with Tailwind and shadcn/ui-style components, server-side session handling with a PostgreSQL `authentication_sessions` table, and verification using the Farcaster Auth Kit.

I’ll let you know once everything’s ready.


# Implementing "Sign in with Farcaster" in a Next.js App Router

Integrating Farcaster authentication into your Next.js 13 App Router application involves setting up the Farcaster AuthKit on the client side and verifying the login on the server side, then maintaining a session in PostgreSQL. Below, we break down the steps to achieve this with a **Next.js App Router**, using both client and server components, a custom Postgres-backed session (instead of NextAuth or JWT), and a Tailwind + Shadcn UI for styling the button.

## 1. Install Farcaster AuthKit and Dependencies

First, install the Farcaster AuthKit library and its peer dependencies. AuthKit is the React library for Farcaster authentication (built on the **Sign In With Farcaster** standard), and it depends on [**Viem**](https://viem.sh) (an Ethereum client library):

```bash
npm install @farcaster/auth-kit viem
```

Additionally, since we plan to verify the signature on the server, install the **Auth Client** library (a lower-level, framework-agnostic client) and Viem as well:

```bash
npm install @farcaster/auth-client viem
```

This gives us the tools to handle Farcaster auth in both the React frontend (`auth-kit`) and on the Node.js backend (`auth-client`). Also, ensure you have the PostgreSQL Node client (`pg`) set up for database access, and have run a migration (using `node-pg-migrate`) to create an `authentication_sessions` table for storing sessions.

## 2. Configure the AuthKit Provider in the App Router

Next, configure the Farcaster AuthKit provider at the root of your application. In Next.js App Router, you typically do this in the root layout or a top-level client provider component. The AuthKit provider will supply context to the app and manage the Farcaster auth relay connection.

**Steps:**

* Import the AuthKit CSS and components in your application’s root (this is needed for built-in UI elements like the QR code modal).
* Wrap your app with `AuthKitProvider` and pass in the required config: the Optimism RPC URL (Farcaster uses the Optimism blockchain for identity), your app’s domain, and a "Sign-In with Ethereum URI" (siweUri) which typically is a URL on your app (often the login page or endpoint).

For example, in your `src/app/layout.tsx` (or a `Providers.tsx` included in the layout):

```tsx
// File: src/app/layout.tsx
import '@farcaster/auth-kit/styles.css';  // Farcaster AuthKit styles
import { AuthKitProvider } from '@farcaster/auth-kit';

const config = {
  rpcUrl: process.env.NEXT_PUBLIC_OPTIMISM_RPC_URL || 'https://mainnet.optimism.io',
  domain: 'yourdomain.com',           // your app's domain
  siweUri: 'https://yourdomain.com/login', // URL where SIWE requests are targeted (e.g. your login route)
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        {/* Wrap the app in AuthKitProvider (must be rendered on client) */}
        <AuthKitProvider config={config}>
          {children}
        </AuthKitProvider>
      </body>
    </html>
  );
}
```

**Note:** In App Router, `layout.tsx` is a Server Component by default, but `AuthKitProvider` is a React context that needs to run on the client. To handle this, you can either mark the layout as a client component (`"use client"` at the top, though that will make your entire app hydrate on client) or better, create a separate `<FarcasterProvider>` component with `"use client"` that returns `<AuthKitProvider>{children}</AuthKitProvider>` and include that in the layout. The key is to ensure the provider is rendered in the browser. The `config` object should include your correct domain and an RPC URL for Optimism (mainnet). The `siweUri` should point to a route in your app that handles the SIWE message (in many cases this is the same route as your login page or API endpoint used for login).

## 3. Add a "Sign in with Farcaster" Button (Client-Side)

Farcaster AuthKit provides a pre-built `<SignInButton />` component that, when clicked, will initiate the sign-in flow (connect to Farcaster’s relay, show a QR code for scanning, etc.). If you’re okay with the default styling and behavior of this button, you can simply use it. However, since you want to use your own Tailwind/Shadcn UI components, you can build a custom sign-in button using the AuthKit hook `useSignIn`.

Using `useSignIn` gives you fine-grained control and allows you to use your existing `<Button>` component from `components/ui/button.tsx`. This hook handles connecting to the Farcaster relay server, generating a **Sign-In with Farcaster** link/QR, and polling for the user's signature. We will use it to trigger the flow and then style our button as needed:

**Create a client component for the login button** (e.g. `src/components/FarcasterLoginButton.tsx`):

```tsx
"use client";

import { useSignIn, useSignInMessage } from "@farcaster/auth-kit";
import { Button } from "@/components/ui/button";  // your Shadcn UI button component

export function FarcasterLoginButton() {
  const { signIn, connect, isConnected, data, error, isError } = useSignIn({
    onSuccess: ({ fid, username }) => {
      console.log("Farcaster sign-in successful for FID:", fid, username);
      // After successful sign-in, you might trigger server verification here.
      // We'll handle that in the next steps.
    },
  });
  const { message, signature } = useSignInMessage();  // get the SIWE message & signature once available:contentReference[oaicite:6]{index=6}:contentReference[oaicite:7]{index=7}

  // Handler for button click
  const handleSignInClick = async () => {
    try {
      if (!isConnected) {
        // Establish connection to Farcaster relay (opens a channel for auth)
        connect();
      }
      // Begin the sign-in process (this will show a QR code for the user to scan via Farcaster app)
      signIn();
    } catch (err) {
      console.error("Sign-in error:", err, error);
    }
  };

  return (
    <Button onClick={handleSignInClick}>
      Sign in with Farcaster
    </Button>
  );
}
```

In the above component:

* We use the `useSignIn` hook to initiate the login. On clicking our custom button, we call `connect()` (to set up a channel with Farcaster’s auth relay) and then `signIn()` to start the process. The AuthKit will generate a unique **Sign-In with Farcaster** link (and underlying QR code) for the user to scan.
* The Farcaster mobile app (Warpcast) is used by the user to scan the QR or be redirected via the link. The user will be prompted to approve the login in their Farcaster app. Once they approve, their Farcaster wallet will sign an authentication message.
* The AuthKit listens for the signature via the relay. When the signature is received and verified client-side, the `onSuccess` callback fires. The hook’s `data` will contain details about the user (Farcaster ID or **fid**, username, profile, etc.). Also, `useSignInMessage()` provides the raw SIWE message and signature that were just signed by the user’s wallet.
* We can then use `message` and `signature` to complete server-side verification.

**UI Note:** The `Button` component here is your Tailwind/Shadcn UI button – it will render like a normal styled button. The actual QR code modal is handled internally by AuthKit. (AuthKit will automatically display a modal with a QR code once `signIn()` is called and the `url` is generated for the user to scan, as shown in the official example.) If needed, you can import the `QRCode` component from `@farcaster/auth-kit` to display the QR code in a custom way, but the default behavior should suffice.

Finally, use this `<FarcasterLoginButton />` in your login page. For example, create a Next.js page at `src/app/login/page.tsx`:

```tsx
// File: src/app/login/page.tsx
"use client";
import { FarcasterLoginButton } from "@/components/FarcasterLoginButton";

export default function LoginPage() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen p-4">
      <h1 className="text-xl mb-4">Sign in to MyApp</h1>
      <FarcasterLoginButton />
      {/* You could also show any error state or loading state here based on hook */}
    </div>
  );
}
```

This page uses our client-side button component to allow the user to initiate the Farcaster login.

## 4. How the Farcaster Sign-In Flow Works (Client Perspective)

When the user clicks **"Sign in with Farcaster"**, the following happens under the hood:

1. **Connect to Relay:** AuthKit opens a connection to the Farcaster Auth **relay server** and creates a channel for this authentication attempt. This yields a unique URI (deep link) and QR code that encodes a **Sign-In with Farcaster** request.
2. **User Approval:** The user scans the QR code (or clicks the link if on a mobile device). This opens their Farcaster app (Warpcast), which shows a prompt like "**Example.com wants you to sign in with your Farcaster account**". The prompt includes your domain and a one-time nonce in a structured SIWE (Sign-In with Ethereum) message.
3. **Signature:** If the user approves, their Farcaster app **signs the message** with their Farcaster custody or authorized wallet key. The signature (and associated info) is sent back through the Farcaster relay to your application.
4. **Client Verification:** AuthKit automatically verifies the signature and checks it against the expected domain/nonce under the hood. If valid, AuthKit considers the user authenticated in the **client context** – you can retrieve the user's Farcaster ID and profile via hooks like `useProfile`. For example, `useProfile()` will tell you if the user is authenticated and give their `username` and `fid` (Farcaster ID). At this point, the Farcaster AuthKit has done its job on the client side (you might see the username appear if you render it).
5. **Next Step – Server**: However, **to persist the login server-side** (so the user stays logged in across page refreshes or server-rendered pages), we need to take that `message` and `signature` and verify it on our backend, then create a server session. This is the crucial part for session persistence, since AuthKit by itself (in the React app) doesn’t automatically create any cookies or long-lived session.

Thus, after a successful sign-in on the client, we will send the `message` and `signature` (and possibly the `fid` or nonce) to our server to finalize authentication.

## 5. Verify the Farcaster Signature on the Server

Create a Next.js **API route** (using App Router file convention) to handle the verification. For example, `src/app/api/auth/farcaster/route.ts` with a POST handler:

```tsx
// File: src/app/api/auth/farcaster/route.ts
import { NextResponse } from "next/server";
import { createAppClient, viemConnector } from "@farcaster/auth-client";
import { hexToBytes } from "viem";  // if needed to format signature

// Initialize a Farcaster AppClient for verification (outside the handler for reuse)
const appClient = createAppClient({
  relay: "https://relay.farcaster.xyz",  // Farcaster relay (default endpoint)
  ethereum: viemConnector({            // Ethereum connector for verifying signatures
    // Use the same RPC URL as earlier (Optimism mainnet):
    // If not specified, viemConnector by default might use mainnet, so it's safer to specify:
    rpcUrl: process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io"
  })
});

export async function POST(request: Request) {
  try {
    const { message, signature } = await request.json();
    if (!message || !signature) {
      return NextResponse.json({ error: "Missing message or signature" }, { status: 400 });
    }

    // Use the Farcaster auth client to verify the SIWE message and signature
    const { data, success, fid, error } = await appClient.verifySignInMessage({
      message,                      // the SIWE message string from client
      signature,                    // the signature (hex string) from client
      domain: "yourdomain.com",     // must match the domain used in the message
      nonce: data?.nonce || undefined, // the nonce from the message (we can parse from `data` if needed)
      acceptAuthAddress: true       // accept Farcaster "auth" addresses as well as primary (custody) addresses:contentReference[oaicite:19]{index=19}:contentReference[oaicite:20]{index=20}
    });

    if (!success) {
      console.error("Farcaster signature verification failed:", error);
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    // At this point, verification passed. We have the Farcaster ID:
    console.log("Verified Farcaster FID:", fid);
    // Create a session in the database for this fid...
    // (Generate a session token and store it with the fid in Postgres)
    const sessionToken = crypto.randomUUID();  // or use random bytes
    const userFid = fid;  // number

    // TODO: Save sessionToken and userFid in authentication_sessions table with an expiry.
    // e.g., await db.query('INSERT INTO authentication_sessions (token, fid, created_at) VALUES ($1, $2, NOW())', [sessionToken, userFid]);

    // Set a cookie so the client holds the session token
    const response = NextResponse.json({ ok: true });
    // Use HttpOnly cookie to store session token (so it's not accessible via JS on client)
    response.cookies.set("session_token", sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: true,       // use true in production (HTTPS):contentReference[oaicite:21]{index=21}
      path: "/",
      maxAge: 60 * 60 * 24 * 7  // e.g., 1 week expiration or whatever is appropriate
    });
    return response;
  } catch (err) {
    console.error("Error in Farcaster auth callback:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
```

In this route:

* We parse the JSON body to get `message` (the SIWE message string) and `signature` (the hex string of the signature) that the client sent.
* We use the Farcaster `auth-client`’s `verifySignInMessage` method to validate the signature against the message. This function will:

  * Parse the SIWE message (which includes the domain and nonce) and recover the Ethereum address from the signature.
  * Check that the recovered address actually corresponds to the Farcaster ID (FID) claimed in the message by consulting the Farcaster registry (the `auth-client` uses the Optimism RPC under the hood to validate that the address is linked to that FID).
  * It returns an object with `success` (boolean) and the `fid` of the user if verification succeeds. We pass `acceptAuthAddress: true` to allow use of Farcaster "auth addresses" (i.e., secondary keys) in addition to the primary custody address.
* If `success` is false, we return a 401 Unauthorized.
* If verification is successful, we proceed to create a session:

  * Generate a secure random session token (e.g., using `crypto.randomUUID()` or `crypto.randomBytes`).
  * Store a new record in the `authentication_sessions` table with this token and the `fid` (and possibly a timestamp for expiry). For example, the table might have columns: `session_token (text)`, `fid (integer)`, `created_at`, `expires_at`, etc. Use your `pg` Pool to insert this record. (Using node-pg-migrate, you would have defined this table structure already.)
* We then set a **HTTP-only cookie** named (for example) `"session_token"` with the random token as value. This cookie should be marked `HttpOnly` (so it’s not accessible via JS on the client), `secure` (true in production so it only goes over HTTPS), and `sameSite` (Lax or Strict to protect against CSRF). We also set an appropriate `path` ("/" for site-wide) and `maxAge` for the session duration. By setting the cookie in the response, the user's browser will store it and send it on subsequent requests.

On the client side, when the fetch to `/api/auth/farcaster` returns successfully, you can consider the user logged in. You might want to redirect the user to a protected page or the homepage. For example, in the `onSuccess` of your `useSignIn`, after sending the fetch, do something like:

```tsx
onSuccess: async ({ fid, username }) => {
  const res = await fetch("/api/auth/farcaster", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, signature })
  });
  if (res.ok) {
    // Session cookie set, redirect or reload to update UI
    router.replace("/dashboard");  // navigate to a protected page
  } else {
    // handle error (show message, etc.)
  }
}
```

*(Ensure to import Next.js's router from `next/navigation` if using inside a client component.)*

At this point, we have a persistent session established: the browser holds a cookie with a token that our backend can trust via the database lookup.

## 6. Session Persistence and Retrieval

With the session token stored in a cookie and the mapping saved in Postgres, you need to use it to identify the user on future requests:

* **Server Components / SSR**: In Next.js App Router, you can read the cookie in server components or route handlers via the `cookies()` function from `next/headers`. For example, to check the current user in a server component, you might do:

  ```tsx
  import { cookies } from "next/headers";
  import { pool } from "@/lib/db";  // your pg pool

  const cookieStore = cookies();
  const token = cookieStore.get("session_token")?.value;
  let currentUser = null;
  if (token) {
    const result = await pool.query("SELECT fid FROM authentication_sessions WHERE session_token=$1 AND expires_at > NOW()", [token]);
    if (result.rowCount > 0) {
      const userFid = result.rows[0].fid;
      currentUser = { fid: userFid };
      // (You could query additional user info from another table or Farcaster API if needed)
    }
  }
  ```

  With this, you can conditionally render content based on `currentUser`.

* **Route Middleware**: For protecting pages globally, consider using Next.js Middleware (`middleware.ts`) to redirect unauthenticated users. In the middleware, you can similarly check for `session_token` cookie and validate it (perhaps by looking it up in DB). If invalid or not present, redirect to `/login`. If valid, call `NextResponse.next()` to continue. (This is similar to how one might integrate any session-based auth.)

* **Logging out**: Implement a logout route that clears the cookie (set it with a past expiry) and deletes the session from the database.

By not using NextAuth or JWT and instead using a server-stored session, you ensure that session data (like the Farcaster FID) lives on your server only. This approach is often more controlable and can be just as secure. Just make sure to follow best practices for cookies (HttpOnly, Secure, SameSite) and perhaps encrypt the cookie value or use a sufficiently random token (the random UUID/bytes serves this purpose).

## 7. Using Farcaster Profile Data (Optional)

If you want to display the user's Farcaster profile (username, avatar, etc.) in your app after login, you have a couple of options:

* **Using AuthKit's Context**: Right after client-side login, AuthKit's `useProfile()` hook can give you the basic profile (username, fid, etc.). This is handy for immediate UI updates (e.g., "Hello, alice!"). However, note that this state lives in the React app memory and will reset on full page refresh since we aren’t persisting it. Once a user refreshes, you'd rely on your server session to know they're logged in.
* **Fetching from Farcaster or Your Database**: You can use the `fid` to fetch more info. For example, Farcaster has an API (or you can use the Neynar SDK or others) to get user profile by FID. Or maintain a users table in your database linking FIDs to usernames that you populate on login. For simplicity, you might call Farcaster’s public API: `GET https://api.farcaster.xyz/v2/user?fid=<FID>` to retrieve profile details, and then cache/store that as needed.

For immediate use, after verifying on the server you could respond with the username or profile data, or have the client query a `/api/me` endpoint that returns info based on the session cookie.

## 8. Summary

By following the above steps, you set up a **"Sign in with Farcaster"** integration as follows:

* **Client-side**: Next.js App Router page with a Farcaster AuthKit sign-in button. Upon clicking, the user scans a QR and approves the login in their Farcaster app. AuthKit on the client verifies the signature automatically and provides the signed message and user info.
* **Server-side**: A Next.js API route receives the message & signature, uses the Farcaster auth client (and Optimism chain data) to cryptographically verify the user’s identity (ensuring the signature is valid and belongs to the owner of that Farcaster ID). If valid, you create a session entry in Postgres and respond with a session cookie.
* **Session management**: The session cookie (HttpOnly) keeps the user logged in. On subsequent requests, you check this cookie against the DB to authenticate the user. This avoids using NextAuth or JWT, and instead uses a classic server-side session approach (with the benefits of full control and server-side security).

Using this approach, the user can **sign in with their Farcaster account** (just like a "Sign in with Google" but decentralized) and you maintain a robust session in your Next.js app. By leveraging your Tailwind/Shadcn UI components for the button, the login flows seamlessly with your app's look and feel, and the core heavy-lifting (QR code generation, signature verification) is handled by Farcaster’s AuthKit and your backend logic.

**References:**

* Farcaster AuthKit Documentation – installation and usage
* Farcaster AuthKit `useSignIn` hook – for custom sign-in flow and data retrieval
* Farcaster AuthKit `useSignInMessage` – obtaining the SIWE message and signature for backend verification
* Farcaster Auth Client – verifying the SIWE message on the server (returns `success` and the user's Farcaster ID)
* Farcaster AuthKit Overview – how the sign-in flow works (QR code, wallet signature, etc.)
* Next.js App Router Authentication with cookies – setting HttpOnly cookies for sessions.
