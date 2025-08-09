"use client";
import React from 'react';
import { SignInButton, useProfile } from '@farcaster/auth-kit';

interface FarcasterLoginButtonProps {
  onComplete: (payload: { user: any, token: string, expiresAt: string }) => void;
  auto?: boolean;
}

export const FarcasterLoginButton: React.FC<FarcasterLoginButtonProps> = ({ onComplete, auto }) => {
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [hasAutoTriggered, setHasAutoTriggered] = React.useState(false);
  
  const {
    isAuthenticated,
    profile: { fid, username, displayName, bio, pfpUrl }
  } = useProfile();

  console.log('[FarcasterLoginButton] AuthKit Profile state:', {
    isAuthenticated,
    fid,
    username,
    displayName,
    bio,
    pfpUrl
  });

  // Handle authentication completion
  React.useEffect(() => {
    if (isAuthenticated && fid && !isProcessing) {
      console.log('[FarcasterLoginButton] User authenticated, processing backend verification...');
      setIsProcessing(true);
      
      // We need to get the message and signature from AuthKit
      // This might require using useSignInMessage() alongside the official components
      console.log('[FarcasterLoginButton] TODO: Get message/signature for backend verification');
      
      // For now, create a session with the profile data
      // Note: In production, we still need backend verification
      const mockAuthData = {
        user: {
          user_id: `fc:${fid}`,
          name: displayName || username || `farcaster:${fid}`,
          profile_picture_url: pfpUrl || null,
          identity_type: 'farcaster',
          wallet_address: null,
          ens_domain: username,
          up_address: null,
          is_anonymous: false,
          farcaster_fid: fid,
        },
        token: `temp_token_${Date.now()}`, // Would be from backend
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        authMethod: 'farcaster',
      };
      
      console.log('[FarcasterLoginButton] 🎉 Completing with profile data:', mockAuthData);
      onComplete(mockAuthData);
    }
  }, [isAuthenticated, fid, username, displayName, bio, pfpUrl, onComplete, isProcessing]);

  // Auto-trigger sign-in if requested
  React.useEffect(() => {
    if (auto && !isAuthenticated && !hasAutoTriggered) {
      console.log('[FarcasterLoginButton] Auto-triggering sign-in...');
      setHasAutoTriggered(true);
      
      // Wait a bit for DOM to be ready, then trigger the button
      setTimeout(() => {
        console.log('[FarcasterLoginButton] Looking for SignInButton...');
        
        // Try multiple selectors to find the button
        const selectors = [
          '[data-farcaster-signin] button',
          '[data-farcaster-signin] [role="button"]',
          '[data-farcaster-signin] .fc-authkit-signin-button',
          '[data-farcaster-signin] *[role="button"]'
        ];
        
        let button: HTMLElement | null = null;
        for (const selector of selectors) {
          button = document.querySelector(selector) as HTMLElement;
          if (button) {
            console.log(`[FarcasterLoginButton] Found button with selector: ${selector}`);
            break;
          }
        }
        
        if (button) {
          console.log('[FarcasterLoginButton] Clicking SignInButton automatically');
          button.click();
        } else {
          console.warn('[FarcasterLoginButton] SignInButton not found. DOM structure:');
          const container = document.querySelector('[data-farcaster-signin]');
          if (container) {
            console.log('[FarcasterLoginButton] Container found:', container.innerHTML);
          } else {
            console.log('[FarcasterLoginButton] Container not found');
          }
        }
      }, 500); // Increased timeout
    }
  }, [auto, isAuthenticated, hasAutoTriggered]);

  if (isAuthenticated) {
    return (
      <div className="text-center space-y-4">
        <div className="text-sm text-green-600 mb-4">
          ✓ Successfully signed in with Farcaster
        </div>
        
        {pfpUrl && (
          <div className="flex justify-center">
            <img 
              src={pfpUrl}
              alt={displayName || username || 'Profile'}
              className="w-16 h-16 rounded-full border-2 border-gray-200"
            />
          </div>
        )}
        
        <div className="space-y-2">
          {displayName && (
            <h3 className="text-lg font-semibold text-gray-800">
              {displayName}
            </h3>
          )}
          
          {username && (
            <p className="text-sm text-gray-600">
              @{username}
            </p>
          )}
          
          {fid && (
            <p className="text-xs text-gray-500">
              FID: {fid}
            </p>
          )}
          
          {bio && (
            <p className="text-sm text-gray-700 max-w-xs mx-auto">
              {bio}
            </p>
          )}
        </div>
        
        {isProcessing && (
          <div className="text-sm text-gray-600">
            Setting up your session...
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div data-farcaster-signin className={auto ? "hidden" : ""}>
        <SignInButton 
          timeout={300000} // 5 minutes
        />
      </div>
      {auto && (
        <div className="text-center space-y-4">
          <div className="text-sm text-gray-600">
            {hasAutoTriggered ? 'Connecting to Farcaster...' : 'Starting Farcaster sign-in...'}
          </div>
          {hasAutoTriggered && (
            <div className="w-8 h-8 mx-auto border-4 border-purple-200 border-t-purple-600 rounded-full animate-spin"></div>
          )}
        </div>
      )}
    </div>
  );
};