"use client";
import React from 'react';
import { SignInButton, useProfile, useSignInMessage } from '@farcaster/auth-kit';

interface FarcasterLoginButtonProps {
  onComplete: (payload: { 
    user: any, 
    token: string, 
    expiresAt: string,
    authKitProfile?: {
      fid: number,
      username?: string,
      displayName?: string,
      bio?: string,
      pfpUrl?: string
    }
  }) => void;
  auto?: boolean;
}

export const FarcasterLoginButton: React.FC<FarcasterLoginButtonProps> = ({ onComplete, auto }) => {
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [hasAutoTriggered, setHasAutoTriggered] = React.useState(false);
  
  const {
    isAuthenticated,
    profile: { fid, username, displayName, bio, pfpUrl }
  } = useProfile();
  
  const { message, signature } = useSignInMessage();

  console.log('[FarcasterLoginButton] AuthKit state:', {
    isAuthenticated,
    fid,
    username,
    displayName,
    bio,
    pfpUrl,
    hasMessage: !!message,
    hasSignature: !!signature
  });

  // Handle authentication completion - now with REAL backend verification
  React.useEffect(() => {
    if (isAuthenticated && fid && message && signature && !isProcessing) {
      console.log('[FarcasterLoginButton] User authenticated with message/signature, verifying with backend...');
      setIsProcessing(true);
      
      const verifyWithBackend = async () => {
        try {
          console.log('[FarcasterLoginButton] Sending verification request to backend:', {
            hasMessage: !!message,
            hasSignature: !!signature
          });
          
          const response = await fetch('/api/auth/farcaster', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message,
              signature,
              profileData: {
                username: username,
                displayName: displayName,
                bio: bio,
                pfpUrl: pfpUrl
              }
            })
          });

          if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || `Backend verification failed: ${response.status}`);
          }

          const authData = await response.json();
          console.log('[FarcasterLoginButton] ✅ Backend verification successful:', authData);
          
          // Include rich AuthKit profile data alongside backend response
          onComplete({
            ...authData,
            authKitProfile: {
              fid,
              username,
              displayName,
              bio,
              pfpUrl
            }
          });
        } catch (error) {
          console.error('[FarcasterLoginButton] ❌ Backend verification failed:', error);
          setIsProcessing(false);
          // You might want to show an error state here
        }
      };
      
      verifyWithBackend();
    }
  }, [isAuthenticated, fid, message, signature, onComplete, isProcessing]);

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