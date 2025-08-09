import { NextRequest, NextResponse } from 'next/server';
import { Pool } from 'pg';
import { SiweMessage } from 'siwe';
import { verifyMessage } from 'viem';
import { applyCorsHeaders, validateOriginOrError, createCorsPreflightResponse } from '@/lib/corsUtils';
import { custodyOf } from '@/lib/farcaster/OptimismIdRegistry';

/**
 * POST /api/auth/farcaster/complete
 * Body: { channelToken: string }
 * Polls relay for completion, verifies custody, upserts user, creates session.
 */

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

interface CompleteRequest { channelToken: string }

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  const corsErr = validateOriginOrError(origin);
  if (corsErr) return corsErr;

  try {
    const body: CompleteRequest = await request.json();
    if (!body?.channelToken) {
      return applyCorsHeaders(NextResponse.json({ error: 'channelToken required' }, { status: 400 }), origin);
    }

    const relayBase = process.env.FARCASTER_RELAY_BASE_URL || 'https://relay.farcaster.xyz';
    const pollInterval = Number(process.env.FARCASTER_RELAY_POLL_INTERVAL_MS || 2000);
    const pollTimeout = Number(process.env.FARCASTER_RELAY_POLL_TIMEOUT_MS || 60000);

    // Poll relay status for completion
    const started = Date.now();
    let state: string | undefined;
    let message: string | undefined;
    let signature: string | undefined;
    let farcaster: { fid: number, username?: string, displayName?: string, pfpUrl?: string, custody?: string } | undefined;

    while (Date.now() - started < pollTimeout) {
      const res = await fetch(`${relayBase}/v1/channel/status?channelToken=${encodeURIComponent(body.channelToken)}`, {
        method: 'GET',
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Relay status failed: ${res.status} ${text}`);
      }
      const json = await res.json();
      state = json?.state;
      if (state === 'completed') {
        message = json?.message;
        signature = json?.signature;
        farcaster = {
          fid: Number(json?.fid ?? json?.user?.fid),
          username: json?.username ?? json?.user?.username,
          displayName: json?.displayName ?? json?.user?.displayName,
          pfpUrl: json?.pfpUrl ?? json?.user?.pfpUrl,
          custody: json?.custodyAddress ?? json?.user?.custodyAddress,
        };
        break;
      }
      await new Promise(r => setTimeout(r, pollInterval));
    }

    if (state !== 'completed' || !message || !signature || !farcaster?.fid) {
      return applyCorsHeaders(NextResponse.json({ error: 'Polling timed out or incomplete' }, { status: 408 }), origin);
    }

    // Verify SIWE message and signature
    let recovered: string | null = null;
    try {
      const siwe = new SiweMessage(message);
      // Basic integrity checks
      const expectedDomain = process.env.FARCASTER_SIWF_DOMAIN || 'curia.network';
      if (siwe.domain && siwe.domain !== expectedDomain) {
        return applyCorsHeaders(NextResponse.json({ error: 'SIWE domain mismatch' }, { status: 401 }), origin);
      }
      if (siwe.chainId && siwe.chainId !== 10) {
        return applyCorsHeaders(NextResponse.json({ error: 'SIWE chainId must be 10 (Optimism)' }, { status: 401 }), origin);
      }
      // Verify signature against SIWE prepared message
      const prepared = siwe.prepareMessage();
      const address = siwe.address as `0x${string}`;
      const valid = await verifyMessage({ message: prepared, signature: signature as `0x${string}`, address });
      recovered = valid ? address : null;
    } catch (e) {
      recovered = null;
    }
    if (!recovered) return applyCorsHeaders(NextResponse.json({ error: 'Invalid SIWE signature' }, { status: 401 }), origin);

    // Verify custody on Optimism
    const onchainCustody = await custodyOf(farcaster.fid);
    if (onchainCustody.toLowerCase() !== recovered.toLowerCase()) {
      return applyCorsHeaders(NextResponse.json({ error: 'Custody mismatch' }, { status: 401 }), origin);
    }

    // Upsert user and create session
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const userId = `fc:${farcaster.fid}`;
      const displayName = farcaster.displayName || farcaster.username || userId;
      const avatar = farcaster.pfpUrl || null;
      const username = farcaster.username || null; // stored in ens_domain per design

      // Upsert user
      const existing = await client.query('SELECT user_id FROM users WHERE user_id = $1', [userId]);
      if (existing.rows.length > 0) {
        await client.query(
          `UPDATE users SET name=$2, profile_picture_url=$3, identity_type='farcaster', wallet_address=$4, ens_domain=$5, last_auth_at=NOW(), auth_expires_at=NOW()+ interval '30 days', updated_at=NOW() WHERE user_id=$1`,
          [userId, displayName, avatar, recovered, username]
        );
      } else {
        await client.query(
          `INSERT INTO users (user_id, name, profile_picture_url, identity_type, wallet_address, ens_domain, is_anonymous, auth_expires_at, last_auth_at) VALUES ($1,$2,$3,'farcaster',$4,$5,false, NOW()+ interval '30 days', NOW())`,
          [userId, displayName, avatar, recovered, username]
        );
      }

      // Deactivate old sessions
      await client.query('UPDATE authentication_sessions SET is_active=false WHERE user_id=$1', [userId]);

      // Create session
      const token = generateSessionToken();
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const session = await client.query(
        `INSERT INTO authentication_sessions (user_id, session_token, identity_type, wallet_address, signed_message, signature, expires_at) VALUES ($1,$2,'farcaster',$3,$4,$5,$6) RETURNING *`,
        [userId, token, recovered, message, signature, expiresAt]
      );

      await client.query('COMMIT');

      const response = {
        user: {
          user_id: userId,
          name: displayName,
          profile_picture_url: avatar,
          identity_type: 'farcaster',
          wallet_address: recovered,
          ens_domain: username,
          up_address: null,
          is_anonymous: false,
        },
        token,
        expiresAt: session.rows[0]?.expires_at,
        authMethod: 'farcaster',
      };
      return applyCorsHeaders(NextResponse.json(response), origin);
    } catch (e) {
      await pool.query('ROLLBACK');
      throw e;
    } finally {
      try { client.release(); } catch {}
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Internal error';
    return applyCorsHeaders(NextResponse.json({ error: msg }, { status: 500 }), origin);
  }
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  return createCorsPreflightResponse(origin);
}

function generateSessionToken(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && (crypto as any).getRandomValues) {
    (crypto as any).getRandomValues(bytes);
  } else {
    const nodeCrypto = require('crypto');
    const buf = nodeCrypto.randomBytes(32);
    for (let i = 0; i < 32; i++) bytes[i] = buf[i];
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}


