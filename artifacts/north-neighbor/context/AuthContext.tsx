import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import { getMe, logOut as apiLogOut } from '@workspace/api-client-react';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  profilePhotoKey?: string | null;
  pendingEmail?: string | null;
  createdAt: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isLoading: boolean;
  setAuth: (token: string, user: AuthUser) => Promise<void>;
  updateUser: (updates: Partial<AuthUser>) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const TOKEN_KEY = '@nn_auth_token_v1';

// Configure the API base URL for the mobile client.
// EXPO_PUBLIC_API_URL is injected explicitly by the dev script so it gets
// bundled into the Expo client (bare env vars like REPLIT_DEV_DOMAIN are
// server-side only and never reach the device).
// Guard against an empty REPLIT_DEV_DOMAIN producing 'https:///api'.
// Base URL is the bare origin — generated client paths already include /api.
// Guard against empty REPLIT_DEV_DOMAIN producing 'https:///' in the bundle.
const _rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
const API_BASE =
  (_rawApiUrl && !_rawApiUrl.includes(':///') ? _rawApiUrl : null) ||
  (process.env.EXPO_PUBLIC_DOMAIN
    ? 'https://' + process.env.EXPO_PUBLIC_DOMAIN
    : 'http://localhost:8080');
setBaseUrl(API_BASE);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Register token getter so all API calls send Authorization header
  useEffect(() => {
    setAuthTokenGetter(async () => {
      return await AsyncStorage.getItem(TOKEN_KEY);
    });
    return () => {
      setAuthTokenGetter(null);
    };
  }, []);

  // Restore session on app launch
  useEffect(() => {
    (async () => {
      try {
        const stored = await AsyncStorage.getItem(TOKEN_KEY);
        if (stored) {
          // Validate stored token by fetching the current user
          const profile = await getMe({ headers: { Authorization: `Bearer ${stored}` } });
          setToken(stored);
          setUser({
            id: profile.id,
            email: profile.email,
            displayName: profile.displayName,
            profilePhotoKey: profile.profilePhotoKey ?? null,
            pendingEmail: profile.pendingEmail ?? null,
            createdAt: profile.createdAt as unknown as string,
          });
        }
      } catch {
        // Token invalid or expired — clear it
        await AsyncStorage.removeItem(TOKEN_KEY);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const setAuth = useCallback(async (newToken: string, newUser: AuthUser) => {
    await AsyncStorage.setItem(TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  }, []);

  const updateUser = useCallback((updates: Partial<AuthUser>) => {
    setUser(prev => prev ? { ...prev, ...updates } : prev);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogOut();
    } catch {
      // Best-effort: server invalidation not needed for JWT; just clear locally
    }
    await AsyncStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, isLoading, setAuth, updateUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
