"use client";
import React from 'react';
import '@farcaster/auth-kit/styles.css';
import { AuthKitProvider } from '@farcaster/auth-kit';

export const FarcasterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const config = React.useMemo(() => {
    const rpcUrl = process.env.NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL || 'https://mainnet.optimism.io';
    const domain = process.env.NEXT_PUBLIC_FARCASTER_SIWF_DOMAIN || 'curia.network';
    const siweUri = process.env.NEXT_PUBLIC_FARCASTER_SIWF_CALLBACK_URI || 'https://curia.network';
    const relay = process.env.NEXT_PUBLIC_FARCASTER_RELAY_BASE_URL || 'https://relay.farcaster.xyz';
    
    // Validate configuration
    if (!rpcUrl) {
      console.error('[FarcasterProvider] Missing NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL');
    }
    
    console.log('[FarcasterProvider] Raw env vars:', {
      'process.env.NEXT_PUBLIC_FARCASTER_SIWF_DOMAIN': process.env.NEXT_PUBLIC_FARCASTER_SIWF_DOMAIN,
      'process.env.NEXT_PUBLIC_FARCASTER_SIWF_CALLBACK_URI': process.env.NEXT_PUBLIC_FARCASTER_SIWF_CALLBACK_URI,
      'process.env.NEXT_PUBLIC_FARCASTER_RELAY_BASE_URL': process.env.NEXT_PUBLIC_FARCASTER_RELAY_BASE_URL,
    });
    
    console.log('[FarcasterProvider] Config:', { 
      relay,
      rpcUrl,
      domain,
      siweUri 
    });
    
    return {
      relay,
      rpcUrl,
      domain,
      siweUri,
    };
  }, []);

  return (
    <AuthKitProvider config={config}>{children}</AuthKitProvider>
  );
};


