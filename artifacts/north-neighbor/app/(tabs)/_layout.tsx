import React, { useEffect, useRef, useState } from 'react';
import { ColorValue, Image, Platform, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { ShimmerBox } from '@/components/ShimmerBox';
import { Feather, Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { SymbolView } from 'expo-symbols';

/** Small circular avatar for the Profile tab icon. */
function ProfileTabIcon({ color, size, focused }: { color: ColorValue; size: number; focused: boolean }) {
  const { user } = useAuth();
  const colors = useColors();
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError, setImgError] = useState(false);

  const avatarSize = size + 2; // slightly larger than icon baseline so it looks balanced
  const borderRadius = avatarSize / 2;

  const photoUrl = user?.profilePhotoKey ? buildStorageUrl(user.profilePhotoKey) : null;
  const initial = user?.displayName?.trim().charAt(0).toUpperCase() ?? '?';

  const borderColor = focused ? colors.primary : colors.border;
  const showPhoto = photoUrl && !imgError;

  return (
    <View
      style={{
        width: avatarSize,
        height: avatarSize,
        borderRadius,
        borderWidth: focused ? 2 : 1.5,
        borderColor,
        overflow: 'hidden',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: showPhoto ? 'transparent' : colors.muted,
      }}
    >
      {showPhoto ? (
        <>
          {!imgLoaded && (
            <ShimmerBox width={avatarSize} height={avatarSize} borderRadius={borderRadius} />
          )}
          <Image
            source={{ uri: photoUrl }}
            style={{
              width: avatarSize,
              height: avatarSize,
              borderRadius,
              position: 'absolute',
              opacity: imgLoaded ? 1 : 0,
            }}
            resizeMode="cover"
            onLoad={() => setImgLoaded(true)}
            onError={() => setImgError(true)}
          />
        </>
      ) : (
        <Text
          style={{
            fontSize: avatarSize * 0.42,
            fontFamily: 'Inter_600SemiBold',
            color: focused ? colors.primary : colors.mutedForeground,
            lineHeight: avatarSize,
            textAlign: 'center',
          }}
        >
          {initial}
        </Text>
      )}
    </View>
  );
}

// Size of the off-screen initial-letter bitmap (points → rendered at device pixel ratio).
const INITIAL_ICON_SIZE = 28;

function NativeTabLayout() {
  const { user } = useAuth();
  const colors = useColors();
  const photoUrl = user?.profilePhotoKey ? buildStorageUrl(user.profilePhotoKey) : null;
  const initial = user?.displayName?.trim().charAt(0).toUpperCase() ?? '?';

  // Ref to the off-screen view we'll capture as a PNG.
  const initialViewRef = useRef<View>(null);
  // Captured image URI for the initial-letter avatar.
  const [initialUri, setInitialUri] = useState<string | null>(null);

  // Whenever the user has no photo, capture the initial-letter view to a PNG URI
  // so it can be supplied as a native Icon src for the Liquid Glass tab bar.
  useEffect(() => {
    if (photoUrl) {
      setInitialUri(null);
      return;
    }
    // Allow one frame for layout to complete before capturing.
    const timer = setTimeout(async () => {
      if (!initialViewRef.current) return;
      try {
        const uri = await captureRef(initialViewRef, {
          format: 'png',
          quality: 1,
          result: 'tmpfile',
        });
        setInitialUri(uri);
      } catch (e) {
        // Capture failed — fall back to the SF symbol; no action needed.
        console.warn('[NativeTabLayout] initial capture failed', e);
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [photoUrl, initial, colors.muted, colors.mutedForeground]);

  const profileIcon = photoUrl ? (
    // Profile photo: pass the URI directly so the native layer renders it
    // as a circular mask in the Liquid Glass tab bar (iOS 26+).
    <NativeTabs.Trigger.Icon src={{ default: { uri: photoUrl }, selected: { uri: photoUrl } }} />
  ) : initialUri ? (
    // Initial letter captured as a bitmap — shown in native tab bar.
    <NativeTabs.Trigger.Icon src={{ default: { uri: initialUri }, selected: { uri: initialUri } }} />
  ) : (
    // Fallback while the capture is pending (first frame only).
    <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} />
  );

  return (
    <>
      {/* Off-screen view used only to capture the initial-letter avatar bitmap.
          Positioned far off-screen so it never appears in the UI. */}
      {!photoUrl && (
        <View
          ref={initialViewRef}
          collapsable={false}
          style={{
            position: 'absolute',
            top: -2000,
            left: -2000,
            width: INITIAL_ICON_SIZE,
            height: INITIAL_ICON_SIZE,
            borderRadius: INITIAL_ICON_SIZE / 2,
            backgroundColor: colors.muted,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontSize: INITIAL_ICON_SIZE * 0.42,
              fontFamily: 'Inter_600SemiBold',
              color: colors.mutedForeground,
              lineHeight: INITIAL_ICON_SIZE,
              textAlign: 'center',
            }}
          >
            {initial}
          </Text>
        </View>
      )}

      <NativeTabs>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
          <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="projects">
          <NativeTabs.Trigger.Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} />
          <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="favorites">
          <NativeTabs.Trigger.Icon sf={{ default: 'heart', selected: 'heart.fill' }} />
          <NativeTabs.Trigger.Label>Saved</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="profile">
          {profileIcon}
          <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </>
  );
}

function ClassicTabLayout() {
  const colors = useColors();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.mutedForeground,
        headerShown: false,
        tabBarStyle: {
          position: 'absolute',
          backgroundColor: isIOS ? 'transparent' : colors.background,
          borderTopWidth: isWeb ? 1 : StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          elevation: 0,
          ...(isWeb ? { height: 84 } : {}),
        },
        tabBarBackground: () =>
          isIOS ? (
            <BlurView
              intensity={100}
              tint={isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : isWeb ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: colors.background },
              ]}
            />
          ) : null,
        tabBarLabelStyle: {
          fontSize: 10,
          fontFamily: 'Inter_500Medium',
          letterSpacing: 0.3,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="house" tintColor={color} size={size} />
            ) : (
              <Feather name="home" size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="projects"
        options={{
          title: 'Projects',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="square.grid.2x2" tintColor={color} size={size} />
            ) : (
              <Feather name="grid" size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="favorites"
        options={{
          title: 'Saved',
          tabBarIcon: ({ color, size }) =>
            isIOS ? (
              <SymbolView name="heart" tintColor={color} size={size} />
            ) : (
              <Ionicons name="heart-outline" size={22} color={color} />
            ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size, focused }) => (
            <ProfileTabIcon color={color} size={size} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}

export default function TabLayout() {
  if (isLiquidGlassAvailable()) {
    return <NativeTabLayout />;
  }
  return <ClassicTabLayout />;
}
