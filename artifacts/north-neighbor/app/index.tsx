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

const heroImage = require('../assets/images/hero-room.jpg');

export default function OnboardingScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(30)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 900,
        useNativeDriver: true,
        delay: 200,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 800,
        useNativeDriver: true,
        delay: 200,
      }),
    ]).start();
  }, [fadeAnim, slideAnim]);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  return (
    <View style={ss.container}>
      <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />
      <ImageBackground source={heroImage} style={ss.hero} resizeMode="cover">
        {/* overlay gradient */}
        <View style={ss.overlay} />

        {/* top brand mark */}
        <Animated.View
          style={[ss.topBrand, { paddingTop: topPad + 24, opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}
        >
          <Text style={ss.monogram}>N+N</Text>
        </Animated.View>

        {/* bottom card */}
        <Animated.View
          style={[
            ss.card,
            { paddingBottom: bottomPad + 24, opacity: fadeAnim, transform: [{ translateY: slideAnim }] },
          ]}
        >
          <View style={ss.brandRow}>
            <View style={ss.divider} />
            <Text style={ss.brandName}>NORTH + neighbor</Text>
            <View style={ss.divider} />
          </View>
          <Text style={ss.tagline}>INTERIOR DESIGN{'\n'}MADE SIMPLE</Text>

          {/* Get Started */}
          <Pressable
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onPress={() => (router as any).replace('/(tabs)/')}
            style={({ pressed }) => [
              ss.primaryBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1, borderRadius: colors.radius },
            ]}
          >
            <Text style={ss.primaryBtnText}>GET STARTED</Text>
          </Pressable>

          {/* Log In */}
          <Pressable
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onPress={() => (router as any).replace('/(tabs)/')}
            style={({ pressed }) => [
              ss.secondaryBtn,
              { borderColor: 'rgba(255,255,255,0.6)', opacity: pressed ? 0.7 : 1, borderRadius: colors.radius },
            ]}
          >
            <Text style={ss.secondaryBtnText}>LOG IN</Text>
          </Pressable>
        </Animated.View>
      </ImageBackground>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  hero: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(20,14,8,0.45)',
  },
  topBrand: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingHorizontal: 32,
  },
  monogram: {
    fontSize: 56,
    color: '#fff',
    fontFamily: 'PlayfairDisplay_700Bold_Italic',
    letterSpacing: 2,
    textShadowColor: 'rgba(0,0,0,0.3)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  card: {
    paddingHorizontal: 32,
    paddingTop: 20,
    gap: 16,
    alignItems: 'center',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    justifyContent: 'center',
  },
  divider: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.35)',
    maxWidth: 50,
  },
  brandName: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 3,
  },
  tagline: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    letterSpacing: 2.5,
    textAlign: 'center',
    lineHeight: 22,
    opacity: 0.9,
  },
  primaryBtn: {
    width: '100%',
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2.5,
  },
  secondaryBtn: {
    width: '100%',
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
  },
  secondaryBtnText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
    letterSpacing: 2.5,
  },
});
