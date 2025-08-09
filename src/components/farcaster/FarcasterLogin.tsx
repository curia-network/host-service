import React from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

interface Props {
  onSuccess: (profile: {
    type: 'farcaster';
    userId: string;
    name?: string;
    avatar?: string | null;
    sessionToken: string;
    verificationLevel: 'verified';
  }) => void;
  onBack: () => void;
}

export const FarcasterLogin: React.FC<Props> = ({ onSuccess, onBack }) => {
  const [channelUrl, setChannelUrl] = React.useState<string | null>(null);
  const [channelToken, setChannelToken] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    (async () => {
      try {
        setError(null);
        setIsLoading(true);
        const res = await fetch('/api/auth/farcaster/create-channel', { method: 'POST' });
        if (!res.ok) throw new Error(`Create channel failed: ${res.status}`);
        const data = await res.json();
        setChannelUrl(data.url);
        setChannelToken(data.channelToken);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to start Farcaster login');
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const handleComplete = async () => {
    if (!channelToken) return;
    try {
      setError(null);
      setIsLoading(true);
      const res = await fetch('/api/auth/farcaster/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelToken })
      });
      if (!res.ok) throw new Error(`Complete failed: ${res.status}`);
      const { user, token } = await res.json();
      onSuccess({
        type: 'farcaster',
        userId: user.user_id,
        name: user.name,
        avatar: user.profile_picture_url,
        sessionToken: token,
        verificationLevel: 'verified',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Farcaster completion failed');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="embed-step">
      <Card className="embed-card embed-card--md">
        <CardHeader className="text-center pb-6">
          <CardTitle className="text-xl">Sign in with Farcaster</CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 text-sm text-red-600">{error}</div>
          )}

          {isLoading && (
            <div className="text-center py-6">
              <div className="w-16 h-16 mx-auto border-4 border-violet-200 border-t-violet-600 rounded-full animate-spin mb-4"></div>
              <p className="text-muted-foreground">Preparing Farcaster login…</p>
            </div>
          )}

          {!isLoading && channelUrl && (
            <div className="space-y-4">
              <CardDescription className="text-center">
                Open the link below in Warpcast (mobile) or scan it.
              </CardDescription>
              <div className="text-center">
                <a href={channelUrl} target="_blank" rel="noreferrer" className="text-violet-600 underline break-all">
                  {channelUrl}
                </a>
              </div>
              <div className="flex justify-center gap-2">
                <button onClick={onBack} className="px-3 py-2 border rounded">Back</button>
                <button onClick={handleComplete} className="px-3 py-2 bg-primary text-primary-foreground rounded">
                  I approved in Warpcast
                </button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};


