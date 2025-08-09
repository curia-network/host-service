import { NextRequest, NextResponse } from 'next/server';
import { applyCorsHeaders, validateOriginOrError, createCorsPreflightResponse } from '@/lib/corsUtils';

/**
 * POST /api/auth/farcaster/create-channel
 * Creates an Auth Relay channel and returns { channelToken, url }
 */

interface CreateChannelResponse {
  channelToken: string;
  url: string;
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  const corsErr = validateOriginOrError(origin);
  if (corsErr) return corsErr;

  try {
    const relayBase = process.env.FARCASTER_RELAY_BASE_URL || 'https://connect.farcaster.xyz';
    const domain = process.env.FARCASTER_SIWF_DOMAIN || 'curia.network';
    const callback = process.env.FARCASTER_SIWF_CALLBACK_URI || undefined;

    // Create channel
    const res = await fetch(`${relayBase}/v1/channel`, { method: 'POST', headers: { 'content-type': 'application/json' } });
    if (!res.ok) {
      const text = await res.text();
      return applyCorsHeaders(NextResponse.json({ error: 'relay_create_failed', status: res.status, body: text }, { status: 500 }), origin);
    }
    const json = await res.json();
    const channelToken: string = json?.channelToken || json?.token || json?.channel_token;
    if (!channelToken) throw new Error('Missing channelToken from relay');

    // Build SIWF URL (Warpcast deeplink via relay)
    const params = new URLSearchParams({ domain });
    if (callback) params.set('uri', callback);
    params.set('channelToken', channelToken);
    const url = `https://warpcast.com/~/sign-in-with-farcaster?${params.toString()}`;

    const response: CreateChannelResponse = { channelToken, url };
    return applyCorsHeaders(NextResponse.json(response), origin);
  } catch (error) {
    const err = error instanceof Error ? error.message : 'Internal error';
    return applyCorsHeaders(NextResponse.json({ error: err }, { status: 500 }), origin);
  }
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  return createCorsPreflightResponse(origin);
}


