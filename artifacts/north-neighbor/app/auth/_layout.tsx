import { Slot } from 'expo-router';

/**
 * Layout for the /auth route group.
 * A bare Slot is required so Expo Router correctly resolves
 * /auth/signup and /auth/login on web (direct URL navigation).
 */
export default function AuthLayout() {
  return <Slot />;
}
