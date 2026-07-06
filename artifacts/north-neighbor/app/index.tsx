import React, { useEffect, useRef } from 'react';
import {
  Animated,
  ImageBackground,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';

const heroImage = require('../assets/images/hero-room.jpg');

export default function OnboardingScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, isLoading } = useAuth();

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(24)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 1000,
        useNativeDriver: true,
        delay: 150,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 900,
        useNativeDriver: true,
        delay: 150,
      }),
    ]).start();
  }, [fadeAnim, slideAnim]);

  // Redirect already-authenticated users straight to the main app
  useEffect(() => {
    if (!isLoading && user) {
      (router as any).replace('/(tabs)/');
    }
  }, [isLoading, user]);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  return (
    <View style={ss.root}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

      <ImageBackground source={heroImage} style={ss.hero} resizeMode="cover">
        {/* deep moody scrim */}
        <View style={ss.overlay} />

        <Animated.View
          style={[
            ss.inner,
            { paddingTop: topPad, paddingBottom: bottomPad + 8 },
            { opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
          ]}
        >
          {/* ── Brand mark ── */}
          <View style={ss.brandBlock}>
            {/* monogram */}
            <Text style={ss.monogram}>N|N</Text>

            {/* wordmark divider row */}
            <View style={ss.dividerRow}>
              <View style={ss.rule} />
              <View style={ss.wordmarkWrap}>
                <Text style={ss.wordmarkBold}>NORTH</Text>
                <Text style={ss.wordmarkPlus}> + </Text>
                <Text style={ss.wordmarkLight}>neighbor</Text>
              </View>
              <View style={ss.rule} />
            </View>
          </View>

          {/* ── Spacer pushes tagline + CTA down ── */}
          <View style={ss.spacer} />

          {/* ── Tagline ── */}
          <Text style={ss.tagline}>INTERIOR DESIGN{'\n'}MADE SIMPLE</Text>

          {/* ── Buttons ── */}
          <View style={ss.btnStack}>
            <Pressable
              onPress={() => (router as any).push('/auth/signup')}
              style={({ pressed }) => [
                ss.primaryBtn,
                { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1, borderRadius: 4 },
              ]}
            >
              <Text style={ss.primaryBtnText}>GET STARTED</Text>
            </Pressable>

            <Pressable
              onPress={() => (router as any).push('/auth/login')}
              style={({ pressed }) => [
                ss.secondaryBtn,
                { opacity: pressed ? 0.7 : 1, borderRadius: 4 },
              ]}
            >
              <Text style={ss.secondaryBtnText}>LOG IN</Text>
            </Pressable>
          </View>
        </Animated.View>
      </ImageBackground>
    </View>
  );
}

const ss = StyleSheet.create({
  root: { flex: 1 },
  hero: { flex: 1 },

  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(14,11,8,0.62)',
  },

  inner: {
    flex: 1,
    paddingHorizontal: 36,
    alignItems: 'center',
  },

  /* ── Brand block ── */
  brandBlock: {
    alignItems: 'center',
    gap: 18,
    paddingTop: 32,
  },

  monogram: {
    fontFamily: 'CormorantGaramond_400Regular',
    fontSize: 72,
    color: '#F0EAE0',
    letterSpacing: 1,
    lineHeight: 80,
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  rule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(240,234,224,0.35)',
  },
  wordmarkWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  wordmarkBold: {
    fontFamily: 'CormorantGaramond_700Bold',
    fontSize: 13,
    color: '#F0EAE0',
    letterSpacing: 4,
  },
  wordmarkPlus: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: 'rgba(240,234,224,0.7)',
    letterSpacing: 2,
  },
  wordmarkLight: {
    fontFamily: 'CormorantGaramond_400Regular_Italic',
    fontSize: 13,
    color: '#F0EAE0',
    letterSpacing: 2,
  },

  /* ── Middle spacer ── */
  spacer: { flex: 1 },

  /* ── Tagline ── */
  tagline: {
    fontFamily: 'Inter_300Light',
    fontSize: 11,
    color: 'rgba(240,234,224,0.75)',
    letterSpacing: 3.5,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 28,
  },

  /* ── Buttons ── */
  btnStack: {
    width: '100%',
    gap: 12,
  },

  primaryBtn: {
    width: '100%',
    paddingVertical: 17,
    alignItems: 'center',
  },
  primaryBtnText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#1C1916',
    letterSpacing: 3,
  },

  secondaryBtn: {
    width: '100%',
    paddingVertical: 15,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(240,234,224,0.45)',
  },
  secondaryBtnText: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: 'rgba(240,234,224,0.85)',
    letterSpacing: 3,
  },
});
