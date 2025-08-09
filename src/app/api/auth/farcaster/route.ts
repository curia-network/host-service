import { NextRequest, NextResponse } from 'next/server';
import { createAppClient, viemConnector } from '@farcaster/auth-client';
import { Pool } from 'pg';
import { 
  applyCorsHeaders, 
  validateOriginOrError, 
  createCorsPreflightResponse 
} from '@/lib/corsUtils';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

const appClient = createAppClient({
  relay: process.env.NEXT_PUBLIC_FARCASTER_RELAY_BASE_URL || 'https://relay.farcaster.xyz',
  ethereum: viemConnector({ rpcUrl: process.env.NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL || 'https://mainnet.optimism.io' })
});

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  return createCorsPreflightResponse(origin);
}

export async function POST(request: NextRequest) {
  try {
    // Get request origin for CORS
    const origin = request.headers.get('origin') || '';
    
    // Early origin validation for authentication endpoint
    const corsError = validateOriginOrError(origin);
    if (corsError) {
      return corsError;
    }
    
    const { message, signature } = await request.json();
    if (!message || !signature) {
      const errorResponse = NextResponse.json({ error: 'Missing message or signature' }, { status: 400 });
      return applyCorsHeaders(errorResponse, origin);
    }
    
    console.log('[api/auth/farcaster] Request data:', {
      hasMessage: !!message,
      hasSignature: !!signature
    });

               const domain = process.env.NEXT_PUBLIC_FARCASTER_SIWF_DOMAIN || 'curia.network';

    // Parse the message to extract the nonce
    let nonce = '';
    try {
      // Extract nonce from SIWE message format
      const nonceMatch = message.match(/Nonce: (.+)/);
      nonce = nonceMatch ? nonceMatch[1] : '';
    } catch (e) {
      console.warn('[api/auth/farcaster] Could not extract nonce from message, using empty string');
    }

    const result = await appClient.verifySignInMessage({ 
      message, 
      signature, 
      domain, 
      nonce,
      acceptAuthAddress: true 
    });
    
    console.log('[api/auth/farcaster] Verification result:', {
      success: result.success,
      fid: result.fid,
      allKeys: Object.keys(result),
      fullResult: result
    });
    
    if (!result.success) {
      const errorResponse = NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
      return applyCorsHeaders(errorResponse, origin);
    }

    const fid = result.fid as number;
    // Address is nested in result.data.address
    const address = (result as any)?.data?.address as string | undefined;
    
    // Extract username from SIWE message if available (for database storage)
    let username: string | undefined;
    try {
      // Parse username from SIWE message - it's in the "farcaster://fid/username" resource
      const resourceMatch = message.match(/Resources:\s*\n-\s*farcaster:\/\/fid\/\d+(?:\s*\n-\s*https:\/\/warpcast\.com\/([a-zA-Z0-9_-]+))?/);
      if (resourceMatch && resourceMatch[1]) {
        username = resourceMatch[1];
      }
    } catch (e) {
      console.warn('[api/auth/farcaster] Could not extract username from message');
    }
    
    console.log('[api/auth/farcaster] Extracted data:', {
      fid,
      username,
      address,
      usernameType: typeof username,
      addressType: typeof address,
      hasAddress: !!address,
      hasUsername: !!username
    });

    // Upsert user and create session
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const userId = `fc:${fid}`;
      const displayName = username || `farcaster:${fid}`;
      const avatar = null; // Profile data should come from frontend
      const ensDomain = username; // Can be null

      const exists = await client.query('SELECT user_id FROM users WHERE user_id=$1', [userId]);
      if (exists.rowCount) {
        await client.query(`UPDATE users SET name=$2, profile_picture_url=$3, identity_type='farcaster', wallet_address=$4, ens_domain=$5, last_auth_at=NOW(), auth_expires_at=NOW()+ interval '30 days', updated_at=NOW() WHERE user_id=$1`, [userId, displayName, avatar, address, ensDomain]);
      } else {
        await client.query(`INSERT INTO users (user_id, name, profile_picture_url, identity_type, wallet_address, ens_domain, is_anonymous, auth_expires_at, last_auth_at) VALUES ($1,$2,$3,'farcaster',$4,$5,false, NOW()+ interval '30 days', NOW())`, [userId, displayName, avatar, address, ensDomain]);
      }

      await client.query('UPDATE authentication_sessions SET is_active=false WHERE user_id=$1', [userId]);
      const token = generateToken();
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const session = await client.query(`INSERT INTO authentication_sessions (user_id, session_token, identity_type, wallet_address, signed_message, signature, expires_at) VALUES ($1,$2,'farcaster',$3,$4,$5,$6) RETURNING *`, [userId, token, address, message, signature, expiresAt]);

      await client.query('COMMIT');
                   const response = NextResponse.json({
               user: {
                 user_id: userId,
                 name: displayName,
                 profile_picture_url: avatar,
                 identity_type: 'farcaster',
                 wallet_address: address,
                 ens_domain: ensDomain,
                 up_address: null,
                 is_anonymous: false,
                 farcaster_fid: fid, // Only include verified FID
               },
               token,
               expiresAt: session.rows[0]?.expires_at,
               authMethod: 'farcaster',
             });
      
      return applyCorsHeaders(response, origin);
    } finally {
      client.release();
    }
  } catch (e) {
    console.error('[api/auth/farcaster] error', e);
    const errorResponse = NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    
    // Apply CORS headers to error response
    const origin = request.headers.get('origin') || '';
    return applyCorsHeaders(errorResponse, origin);
  }
}

function generateToken(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && (crypto as any).getRandomValues) (crypto as any).getRandomValues(bytes);
  else {
    const nodeCrypto = require('crypto');
    const buf = nodeCrypto.randomBytes(32);
    for (let i = 0; i < 32; i++) bytes[i] = buf[i];
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}


