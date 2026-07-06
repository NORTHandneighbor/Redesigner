import React, { useState } from 'react';
import { Image, Platform, StyleSheet, Text, useColorScheme, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { ShimmerBox } from '@/components/ShimmerBox';
import { Feather, Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs } from 'expo-router';
import { Icon, Label, NativeTabs } from 'expo-router/unstable-native-tabs';
import { SymbolView } from 'expo-symbols';

/** Small circular avatar for the Profile tab icon. */
function ProfileTabIcon({ color, size, focused }: { color: string; size: number; focused: boolean }) {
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

function NativeTabLayout() {
  const { user } = useAuth();
  const photoUrl = user?.profilePhotoKey ? buildStorageUrl(user.profilePhotoKey) : null;

  return (
    <NativeTabs>
      <NativeTabs.Trigger name="index">
        <Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <Label>Home</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects">
        <Icon sf={{ default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' }} />
        <Label>Projects</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="favorites">
        <Icon sf={{ default: 'heart', selected: 'heart.fill' }} />
        <Label>Saved</Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        {photoUrl ? (
          // Pass the profile photo as a native image source so it renders
          // in the Liquid Glass tab bar. The native layer renders it as a
          // circular mask automatically on iOS 26+.
          <Icon src={{ default: { uri: photoUrl }, selected: { uri: photoUrl } }} />
        ) : (
          <Icon sf={{ default: 'person', selected: 'person.fill' }} />
        )}
        <Label>Profile</Label>
      </NativeTabs.Trigger>
    </NativeTabs>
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
