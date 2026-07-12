import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAuthTokenGetter, setBaseUrl } from '@workspace/api-client-react';
import { getMe, logOut as apiLogOut } from '@workspace/api-client-react';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  profilePhotoKey?: string | null;
  pendingEmail?: string | null;
  photoSourceDefault?: string | null;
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

// Configure the API base URL.
//
// The Replit proxy routes /api/* to the API server on BOTH the main dev domain
// (*.kirk.replit.dev) and the Expo web domain (*.expo.kirk.replit.dev).
//
// On web we deliberately set NO base URL so the generated client uses
// relative paths (/api/auth/signup → same origin). This avoids any
// cross-origin complexity in the browser.
//
// On native (iOS/Android) we must use an absolute URL because relative
// paths don't work in React Native's fetch. We prefer the Expo dev domain
// (EXPO_PUBLIC_DOMAIN) since it also routes to the API server; the main
// dev domain (EXPO_PUBLIC_API_URL) works equally well.
let API_BASE: string | null = null;
if (Platform.OS !== 'web') {
  const _rawApiUrl = process.env.EXPO_PUBLIC_API_URL;
  API_BASE =
    (_rawApiUrl && !_rawApiUrl.includes(':///') ? _rawApiUrl : null) ||
    (process.env.EXPO_PUBLIC_DOMAIN
      ? 'https://' + process.env.EXPO_PUBLIC_DOMAIN
      : 'http://localhost:8080');
}
setBaseUrl(API_BASE);
// eslint-disable-next-line no-console
console.log('[NN] API_BASE resolved to:', API_BASE, '| platform:', Platform.OS);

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
            photoSourceDefault: profile.photoSourceDefault ?? null,
            createdAt: profile.createdAt as unknown as string,
          });
          // Seed the local photo source preference from the server value so it
          // follows the user across devices.  We only overwrite when the server
          // has an explicit value; if null/absent we leave the local value alone
          // so an existing device-specific choice is not erased.
          const serverSource = profile.photoSourceDefault;
          if (serverSource === 'library' || serverSource === 'camera') {
            await AsyncStorage.setItem('@north_neighbor/last_photo_source', serverSource);
          } else if (serverSource === null) {
            await AsyncStorage.removeItem('@north_neighbor/last_photo_source');
          }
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
