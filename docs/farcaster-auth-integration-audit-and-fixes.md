# Farcaster Authentication Integration - Audit & Fixes

## 🎯 Goal
Add Farcaster (Sign In With Farcaster) as a first-class authentication method alongside ENS and Universal Profile in the host-service embed flow.

## 📋 Current State Analysis

### ✅ What's Already Working
1. **Database Migration**: Applied successfully - `1754715212028_add-farcaster-identity-support.ts`
   - Extended `users.identity_type` constraint to include `'farcaster'`
   - Extended `authentication_sessions.identity_type` constraint to include `'farcaster'`
   - Configured Farcaster to use `ens_domain` field for username and `wallet_address` for custody address

2. **Dependencies**: Farcaster AuthKit installed
   - `@farcaster/auth-kit` and `@farcaster/auth-client` added to package.json
   - AuthKit CSS imported

3. **Backend API**: Functional Farcaster verification endpoint
   - `/api/auth/farcaster` route using `@farcaster/auth-client`
   - Proper SIWE message verification with custody address validation
   - User and session creation in database

4. **Provider Setup**: FarcasterProvider configured and wrapped in layout
   - AuthKitProvider configured with relay, RPC URL, domain
   - Properly wrapped in embed layout

## 🐛 Critical Issues Identified

### 1. **SessionManager Type Definition Issue**
**Problem**: `SessionManager.ts` only accepts `'ens' | 'universal_profile' | 'anonymous'` but Farcaster uses `'farcaster'`

**Location**: `src/lib/SessionManager.ts:19`
```typescript
identityType: 'ens' | 'universal_profile' | 'anonymous'; // Missing 'farcaster'
```

**Impact**: Farcaster sessions cannot be stored in SessionManager, breaking session persistence

### 2. **Embed Page Session Mapping Issue**
**Problem**: `embed/page.tsx` has incomplete mapping for Farcaster identity type

**Location**: `src/app/embed/page.tsx:205`
```typescript
type: userData.identity_type === 'ens' ? 'ens' : 
      userData.identity_type === 'universal_profile' ? 'universal_profile' : 
      userData.identity_type === 'farcaster' ? 'farcaster' : 'anonymous',
```

**Issue**: While mapping exists, the SessionManager type issue prevents this from working

### 3. **Duplicate/Conflicting Components**
**Problem**: Two different Farcaster login implementations exist:

1. **AuthKit-based** (correct): `FarcasterLoginButton.tsx` 
   - Uses `@farcaster/auth-kit` hooks properly
   - Auto-triggers on mount
   - Posts to `/api/auth/farcaster`

2. **Custom relay** (obsolete): `farcaster/FarcasterLogin.tsx`
   - Uses custom relay polling to `/create-channel` and `/complete` endpoints
   - More complex, manual approach
   - These endpoints likely don't exist or work

**Impact**: Confusion about which component to use, potential conflicts

### 4. **AuthKit Configuration Issues**
**Problem**: Several configuration inconsistencies

**Issues**:
- Using `'https://relay.farcaster.xyz'` but Farcaster AuthKit might expect different relay endpoints
- Domain and siweUri configuration may not match what the backend expects
- Missing environment variable validation

### 5. **Database Connection Error in Backend**
**Problem**: Potential database connection release issue in `/api/auth/farcaster`

**Location**: `src/app/api/auth/farcaster/route.ts:67`
```typescript
} finally {
  try { (await pool.connect()).release(); } catch {}
}
```

**Issue**: This creates a new connection instead of releasing the existing one

### 6. **Missing CORS Headers**
**Problem**: Backend Farcaster endpoint doesn't include CORS handling like other auth endpoints

**Impact**: May fail in embed contexts due to CORS restrictions

## 🔧 Comprehensive Fix Plan

### Phase 1: Core Type & Session Fixes

#### 1.1 Fix SessionManager Types
```typescript
// src/lib/SessionManager.ts
export interface SessionData {
  sessionToken: string;
  userId: string;
  identityType: 'ens' | 'universal_profile' | 'anonymous' | 'farcaster'; // Add farcaster
  // ... rest unchanged
}

// Update validateSession method to include farcaster
private validateSession(session: SessionData): boolean {
  return (
    // ... existing checks
    ['ens', 'universal_profile', 'anonymous', 'farcaster'].includes(session.identityType) &&
    // ... rest unchanged
  );
}

// Update getSessionsByIdentityType method
public getSessionsByIdentityType(type: 'ens' | 'universal_profile' | 'anonymous' | 'farcaster'): SessionData[] {
  return this.getAllSessions().filter(s => s.identityType === type);
}
```

#### 1.2 Fix Backend Database Connection
```typescript
// src/app/api/auth/farcaster/route.ts
export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    // ... verification and database operations
  } finally {
    client.release(); // Fix: release the actual client, not a new connection
  }
}
```

#### 1.3 Add CORS Support
```typescript
// src/app/api/auth/farcaster/route.ts
import { applyCorsHeaders, validateOriginOrError, createCorsPreflightResponse } from '@/lib/corsUtils';

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  return createCorsPreflightResponse(origin);
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') || '';
  
  // Early origin validation
  const corsError = validateOriginOrError(origin);
  if (corsError) return corsError;

  try {
    // ... existing logic
    const response = NextResponse.json(responseData);
    return applyCorsHeaders(response, origin);
  } catch (error) {
    const errorResponse = NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    return applyCorsHeaders(errorResponse, origin);
  }
}
```

### Phase 2: Component Cleanup & Configuration

#### 2.1 Remove Obsolete Components
- **Delete**: `src/components/farcaster/FarcasterLogin.tsx`
- **Delete**: `src/app/api/auth/farcaster/create-channel/route.ts`
- **Delete**: `src/app/api/auth/farcaster/complete/route.ts`
- **Delete**: `src/lib/farcaster/OptimismIdRegistry.ts` (if not used elsewhere)

#### 2.2 Fix AuthKit Configuration
```typescript
// src/contexts/FarcasterProvider.tsx
export const FarcasterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const config = React.useMemo(() => ({
    relay: 'https://relay.farcaster.xyz', // Verify this is correct endpoint
    rpcUrl: process.env.NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL || 'https://mainnet.optimism.io',
    domain: process.env.FARCASTER_SIWF_DOMAIN || 'curia.network',
    siweUri: process.env.FARCASTER_SIWF_CALLBACK_URI || 'https://curia.network/login',
  }), []);

  // Add validation
  if (!config.rpcUrl) {
    console.error('[FarcasterProvider] Missing NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL');
  }

  return <AuthKitProvider config={config}>{children}</AuthKitProvider>;
};
```

#### 2.3 Improve FarcasterLoginButton Error Handling
```typescript
// src/components/FarcasterLoginButton.tsx
export const FarcasterLoginButton: React.FC<Props> = ({ onComplete, auto }) => {
  const [error, setError] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  const { signIn, connect, isConnected, error: authKitError, isError } = useSignIn({
    onSuccess: () => {
      console.log('[FarcasterLoginButton] AuthKit sign-in successful');
    }
  });

  const { message, signature } = useSignInMessage();

  React.useEffect(() => {
    const finalize = async () => {
      if (!message || !signature) return;
      
      setIsLoading(true);
      setError(null);
      
      try {
        const res = await fetch('/api/auth/farcaster', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, signature })
        });
        
        if (!res.ok) {
          const errorData = await res.json();
          throw new Error(errorData.error || `Verification failed: ${res.status}`);
        }
        
        const data = await res.json();
        onComplete(data);
      } catch (e) {
        const errorMsg = e instanceof Error ? e.message : 'Farcaster verification failed';
        setError(errorMsg);
        console.error('[FarcasterLoginButton] finalize error:', e);
      } finally {
        setIsLoading(false);
      }
    };
    
    finalize();
  }, [message, signature, onComplete]);

  const handleClick = async () => {
    setError(null);
    setIsLoading(true);
    
    try {
      if (!isConnected) await connect();
      await signIn();
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : 'Failed to start Farcaster sign-in';
      setError(errorMsg);
      console.error('[FarcasterLoginButton] sign-in error:', e);
    } finally {
      setIsLoading(false);
    }
  };

  // Auto-trigger with error handling
  React.useEffect(() => {
    if (auto && !isLoading && !error) {
      handleClick();
    }
  }, [auto, isLoading, error]);

  return (
    <div className="space-y-4">
      {error && (
        <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
          {error}
        </div>
      )}
      
      {authKitError && (
        <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
          AuthKit Error: {authKitError.message}
        </div>
      )}
      
      <Button 
        onClick={handleClick} 
        disabled={isLoading}
        className="w-full"
      >
        {isLoading ? (
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            {message && signature ? 'Verifying...' : 'Connecting...'}
          </div>
        ) : (
          'Sign in with Farcaster'
        )}
      </Button>
    </div>
  );
};
```

### Phase 3: Environment & Configuration

#### 3.1 Required Environment Variables
```bash
# .env.local in host-service
NEXT_PUBLIC_OPTIMISM_MAINNET_RPC_URL=https://mainnet.optimism.io
FARCASTER_SIWF_DOMAIN=curia.network
FARCASTER_SIWF_CALLBACK_URI=https://curia.network/login
DATABASE_URL=your_postgres_connection_string
```

#### 3.2 Verify AuthKit CSS Import
Ensure `@farcaster/auth-kit/styles.css` is imported in the right place:
```typescript
// src/contexts/FarcasterProvider.tsx (current) - ✅ Correct
import '@farcaster/auth-kit/styles.css';
```

### Phase 4: Testing & Validation

#### 4.1 Test Flow Components
1. **Session Management**: Verify Farcaster sessions are stored/retrieved correctly
2. **AuthKit Integration**: Ensure QR code displays and Warpcast approval works
3. **Backend Verification**: Confirm SIWE message verification and user creation
4. **Embed Integration**: Test full flow in embed context with CORS

#### 4.2 Edge Cases to Test
- **Existing User**: User with Farcaster account signs in again
- **Session Expiry**: Expired Farcaster session handling
- **Network Errors**: AuthKit/backend connection failures
- **CORS**: Embed in different domains
- **Multiple Sessions**: Switching between ENS and Farcaster sessions

## 🚀 Implementation Priority

### High Priority (Blocking)
1. Fix SessionManager types (5 min)
2. Fix backend database connection (2 min) 
3. Add CORS headers (10 min)
4. Remove obsolete components (5 min)

### Medium Priority (Polish)
1. Improve error handling in FarcasterLoginButton (15 min)
2. Validate environment configuration (10 min)
3. Add comprehensive testing (30 min)

### Low Priority (Future)
1. Farcaster friend sync integration
2. Profile picture fetching from Farcaster
3. Enhanced error messaging

## 🧪 Testing Plan

### Manual Testing Checklist
- [ ] Load embed with Farcaster option
- [ ] Click Farcaster auth - QR code appears
- [ ] Scan QR with Warpcast - approve 
- [ ] Verify user created in database with `identity_type='farcaster'`
- [ ] Verify session created in `authentication_sessions`
- [ ] Verify session persists on page reload
- [ ] Test in actual embed context (not just localhost)

### Debug Areas
1. **Browser Console**: Check for AuthKit errors, network failures
2. **Database**: Verify user/session records created correctly
3. **Network Tab**: Check `/api/auth/farcaster` request/response
4. **PostMessage**: Verify `curia-auth-complete` sent to parent

## 📝 Summary

The Farcaster integration is **90% complete** but has several critical type and configuration issues preventing it from working. The main blockers are:

1. **SessionManager type mismatch** - prevents session storage
2. **Database connection bug** - may cause backend errors  
3. **Missing CORS** - may fail in embed contexts
4. **Component confusion** - obsolete components conflict with AuthKit approach

These are all quick fixes that should take **30-45 minutes total** to implement and test.

The AuthKit integration approach is correct and the backend verification is solid. Once these issues are resolved, Farcaster authentication should work seamlessly alongside ENS and Universal Profile.
