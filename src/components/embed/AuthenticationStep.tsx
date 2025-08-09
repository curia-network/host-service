/**
 * AuthenticationStep - Wallet and authentication selection
 * 
 * Beautiful custom UI cards that trigger the CORRECT wallet ecosystem:
 * - ENS: EthereumProfileProvider + RainbowKit + window.ethereum
 * - UP: UniversalProfileProvider + window.lukso + ethers.js
 * - Anonymous: Direct backend integration
 * 
 * Updated to use SessionManager instead of localStorage for session storage.
 */

import React, { useCallback, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Wallet, Globe, Zap, User, ArrowRight, Lock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AuthenticationStepProps, AuthOption } from '@/types/embed';
import { UniversalProfileProvider, useUniversalProfile } from '@/contexts/UniversalProfileContext';
import { EthereumProfileProvider, useEthereumProfile } from '@/contexts/EthereumProfileContext';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import Image from 'next/image';
import { sessionManager } from '@/lib/SessionManager';
import { FarcasterLoginButton } from '@/components/FarcasterLoginButton';

// Separate component for Universal Profile connection
const UniversalProfileConnection: React.FC<{ onSuccess: (data: any) => void }> = ({ onSuccess }) => {
  const { upAddress, isConnecting, connect } = useUniversalProfile();
  
  React.useEffect(() => {
    if (upAddress) {
      // UP connection successful - map to embed format with basic info
      // Profile details will be fetched in the ProfilePreviewStep
      onSuccess({
        type: 'universal_profile',
        address: upAddress,
        name: 'Universal Profile User', // Will be enhanced in preview step
        avatar: null, // Will be enhanced in preview step
        balance: undefined, // Will be fetched by context
        followerCount: undefined, // Will be fetched by context
        verificationLevel: 'verified' as const
      });
    }
  }, [upAddress, onSuccess]);

  React.useEffect(() => {
    // Auto-trigger UP connection when component mounts
    if (!upAddress && !isConnecting) {
      connect().catch(console.error);
    }
  }, [upAddress, isConnecting, connect]);

  return (
    <div className="text-center py-8">
      <div className="w-16 h-16 mx-auto border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin mb-4"></div>
      <p className="text-muted-foreground">
        {isConnecting ? 'Connecting to Universal Profile...' : 'Opening Universal Profile extension...'}
      </p>
    </div>
  );
};

// Separate component for Ethereum/ENS connection
const EthereumConnection: React.FC<{ onSuccess: (data: any) => void }> = ({ onSuccess }) => {
  const { isConnected, ethAddress, getENSProfile } = useEthereumProfile();
  const [ensData, setEnsData] = React.useState<{ name?: string; avatar?: string }>({});
  
  // Fetch ENS data when connected
  React.useEffect(() => {
    if (isConnected && ethAddress) {
      getENSProfile().then(setEnsData).catch(console.error);
    }
  }, [isConnected, ethAddress, getENSProfile]);
  
  React.useEffect(() => {
    if (isConnected && ethAddress) {
      // Ethereum connection successful - map to embed format
      onSuccess({
        type: 'ens',
        address: ethAddress,
        name: ensData.name || 'Ethereum User',
        avatar: ensData.avatar || null,
        domain: ensData.name,
        balance: undefined, // Will be fetched by context
        verificationLevel: ensData.name ? 'verified' as const : 'partial' as const
      });
    }
  }, [isConnected, ethAddress, ensData, onSuccess]);

  if (!isConnected) {
    return (
      <div className="text-center py-8">
        <div className="mb-6">
          <p className="text-muted-foreground mb-4">
            Connect your Ethereum wallet to continue
          </p>
          <ConnectButton />
        </div>
      </div>
    );
  }

  return (
    <div className="text-center py-8">
      <div className="w-16 h-16 mx-auto border-4 border-blue-200 border-t-blue-600 rounded-full animate-spin mb-4"></div>
      <p className="text-muted-foreground">Processing Ethereum connection...</p>
    </div>
  );
};

export const AuthenticationStep: React.FC<AuthenticationStepProps> = ({ 
  onAuthenticated, 
  config 
}) => {
  const [isAuthenticating, setIsAuthenticating] = useState<string | null>(null);
  const [connectionType, setConnectionType] = useState<'ens' | 'universal_profile' | 'farcaster' | null>(null);

  const handleConnectionSuccess = useCallback((profileData: any) => {
    console.log('[AuthenticationStep] Connection successful:', profileData);
    setIsAuthenticating(null);
    setConnectionType(null);
    onAuthenticated(profileData);
  }, [onAuthenticated]);

  const handleAuth = useCallback(async (type: string) => {
    console.log('[AuthenticationStep] handleAuth called with type:', type);
    setIsAuthenticating(type);
    
    if (type === 'anonymous') {
      // Handle anonymous auth directly with our backend
      try {
        const response = await fetch('/api/auth/create-anonymous', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin: window.location.origin })
        });

        if (!response.ok) {
          throw new Error(`Anonymous authentication failed: ${response.status}`);
        }

        const data = await response.json();
        
        console.log('[AuthenticationStep] Anonymous auth successful, creating session');
        
        // Create proper session with SessionManager instead of localStorage
        await sessionManager.addSession({
          sessionToken: data.token,
          userId: data.user.user_id,
          identityType: 'anonymous',
          name: data.user.name,
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
          isActive: true,
        });

        console.log('[AuthenticationStep] ✅ Anonymous session created in SessionManager');
        
        setTimeout(() => {
          handleConnectionSuccess({
            type: 'anonymous',
            name: data.user.name,
            userId: data.user.user_id,
            sessionToken: data.token,
            verificationLevel: 'unverified' as const
          });
        }, 1000);
        
      } catch (error) {
        console.error('[AuthenticationStep] Anonymous authentication error:', error);
        setIsAuthenticating(null);
      }
    } else {
      // For wallet connections, set the connection type to show the right provider
      console.log('[AuthenticationStep] Setting connectionType to:', type);
      setConnectionType(type as 'ens' | 'universal_profile' | 'farcaster');
    }
  }, [handleConnectionSuccess]);

  const handleBack = useCallback(() => {
    setIsAuthenticating(null);
    setConnectionType(null);
  }, []);

  const getAuthOptions = (): AuthOption[] => {
    const allOptions = [
      {
        id: 'ens',
        title: 'ENS Domain',
        description: 'Connect with your Ethereum Name Service domain',
        icon: <Image src="/ens.svg" alt="ENS" width={24} height={24} />,
        gradientClass: 'gradient-blue-cyan',
        buttonClass: 'btn-gradient-blue-cyan',
        action: () => handleAuth('ens')
      },
      {
        id: 'universal_profile',
        title: 'Universal Profile',
        description: 'Connect with your LUKSO Universal Profile',
        icon: <Image src="/customers/lukso.png" alt="LUKSO" width={24} height={24} />,
        gradientClass: 'gradient-pink-rose',
        buttonClass: 'btn-gradient-pink-rose',
        action: () => handleAuth('universal_profile')
      },
      {
        id: 'farcaster',
        title: 'Farcaster',
        description: 'Sign in with Farcaster (Warpcast)',
        icon: <Image src="/farcaster.png" alt="Farcaster" width={24} height={24} />,
        gradientClass: 'gradient-violet-purple',
        buttonClass: 'btn-gradient-violet-purple',
        action: () => handleAuth('farcaster')
      },
      {
        id: 'anonymous',
        title: 'Continue as Guest',
        description: 'Browse without connecting a wallet',
        icon: <User className="w-6 h-6" />,
        gradientClass: 'gradient-gray-slate',
        buttonClass: 'btn-gradient-gray-slate',
        action: () => handleAuth('anonymous')
      }
    ];

    // Filter out anonymous option in secure-auth mode
    if (config.mode === 'secure-auth') {
      return allOptions.filter(option => option.id !== 'anonymous');
    }

    return allOptions;
  };

  const authOptions = getAuthOptions();

  // Show connection flow for specific wallet type
  if (connectionType === 'universal_profile') {
    return (
      <div className="embed-step">
        <Card className="embed-card embed-card--md">
          <CardHeader className="text-center pb-6">
            <CardTitle className="text-xl">Universal Profile Connection</CardTitle>
            <Button variant="outline" size="sm" onClick={handleBack} className="mt-2">
              ← Back to Options
            </Button>
          </CardHeader>
          <CardContent>
            <UniversalProfileProvider>
              <UniversalProfileConnection onSuccess={handleConnectionSuccess} />
            </UniversalProfileProvider>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (connectionType === 'ens') {
    return (
      <div className="embed-step">
        <Card className="embed-card embed-card--md">
          <CardHeader className="text-center pb-6">
            <CardTitle className="text-xl">Ethereum Wallet Connection</CardTitle>
            <Button variant="outline" size="sm" onClick={handleBack} className="mt-2">
              ← Back to Options
            </Button>
          </CardHeader>
          <CardContent>
            <EthereumProfileProvider storageKey="embed_ethereum">
              <EthereumConnection onSuccess={handleConnectionSuccess} />
            </EthereumProfileProvider>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (connectionType === 'farcaster') {
    console.log('[AuthenticationStep] Rendering Farcaster connection screen');
    return (
      <div className="embed-step">
        <Card className="embed-card embed-card--md">
          <CardHeader className="text-center pb-6">
            <CardTitle className="text-xl">Farcaster</CardTitle>
            <Button variant="outline" size="sm" onClick={handleBack} className="mt-2">
              ← Back to Options
            </Button>
          </CardHeader>
          <CardContent className="text-center">
            <FarcasterLoginButton
              auto
              onComplete={async ({ user, token, authKitProfile }) => {
                console.log('[AuthenticationStep] Farcaster login completed:', { user, token, authKitProfile });
                
                // Use rich AuthKit profile data for display, but store basic backend data
                const richDisplayName = authKitProfile?.displayName || authKitProfile?.username || user.name;
                const richAvatar = authKitProfile?.pfpUrl || user.profile_picture_url;
                
                // Add session to SessionManager (with rich profile data for display)
                await sessionManager.addSession({
                  sessionToken: token,
                  userId: user.user_id,
                  identityType: 'farcaster' as any,
                  name: richDisplayName,
                  profileImageUrl: richAvatar || undefined,
                  expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                  isActive: true,
                });
                
                // Explicitly set as active session to ensure it's the current one
                await sessionManager.setActiveSession(token);
                console.log('[AuthenticationStep] Farcaster session set as active:', token);
                
                // Pass rich profile data to ProfilePreviewStep
                handleConnectionSuccess({
                  type: 'farcaster',
                  userId: user.user_id,
                  name: richDisplayName,
                  avatar: richAvatar,
                  username: authKitProfile?.username,
                  bio: authKitProfile?.bio,
                  fid: authKitProfile?.fid,
                  verificationLevel: 'verified' as const,
                  sessionToken: token,
                });
              }}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  // Show beautiful wallet selection cards
  return (
    <div className="embed-step">
      <Card className="embed-card embed-card--lg">
        <CardHeader className="text-center pb-6">
          <div className="flex justify-center mb-4">
            <div className="embed-header-icon gradient-blue-purple">
              <Wallet className="w-8 h-8" />
            </div>
          </div>
          <CardTitle className="text-2xl embed-gradient-text">
            Welcome to Curia
          </CardTitle>
          <CardDescription className="text-base">
            Choose your preferred way to join the conversation
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4 px-6 pb-8">
          {/* Beautiful Custom Cards */}
          {authOptions.map((option) => (
            <Card key={option.id} className="auth-option-card">
              <CardContent className="p-5">
                <div className="flex items-center space-x-4">
                  <div className={cn("auth-option-icon", option.gradientClass)}>
                    {option.icon}
                  </div>
                  
                  <div className="flex-1 min-w-0">
                    <h3 className="font-semibold text-foreground text-lg">
                      {option.title}
                    </h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">
                      {option.description}
                    </p>
                  </div>

                  <Button
                    onClick={option.action}
                    disabled={!!isAuthenticating}
                    className={cn(
                      "auth-option-button",
                      option.buttonClass,
                      isAuthenticating === option.id && "opacity-50 cursor-not-allowed"
                    )}
                  >
                    {isAuthenticating === option.id ? (
                      <div className="loading-spinner border-white" />
                    ) : (
                      <ArrowRight className="w-4 h-4" />
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}

          <div className="text-center mt-6 pt-4 border-t border-border">
            <p className="text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Lock className="w-3 h-3" />
              Powered by Curia • Secure & Private
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}; 