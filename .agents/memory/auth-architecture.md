---
name: Auth architecture
description: How auth is implemented — token storage, client wiring, server validation.
---

# Auth Architecture

## The rule
Use JWT bearer tokens for authentication, not cookie sessions. The mobile app stores the token in AsyncStorage and attaches it via `setAuthTokenGetter` from `@workspace/api-client-react`.

**Why:** The mobile app (Expo) cannot rely on browser cookie jars. The `customFetch` in `lib/api-client-react/src/custom-fetch.ts` already has `setAuthTokenGetter` built in — register it once in `AuthProvider` and all generated hooks automatically send `Authorization: Bearer <token>`.

**How to apply:**
- Server: `artifacts/api-server/src/lib/auth.ts` signs/verifies JWT with `SESSION_SECRET`. `requireAuth` middleware in `artifacts/api-server/src/middlewares/requireAuth.ts` attaches `req.user` (JwtPayload with `sub` = user UUID).
- Client: `artifacts/north-neighbor/context/AuthContext.tsx` calls `setAuthTokenGetter` on mount, persists token to `AsyncStorage` key `@nn_auth_token_v1`, validates on launch via `GET /api/auth/me`.
- Generated Orval type for `UserProfile.createdAt` is `string` (not `Date`) even though the OpenAPI spec says `date-time`. Cast with `as unknown as string` when storing in `AuthUser`.
- DB: `usersTable` in `lib/db/src/schema/users.ts` — uuid PK, email (unique), display_name, password_hash.
