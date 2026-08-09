import React, { useEffect, useRef } from 'react';
import { Animated, Easing, type DimensionValue } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface ShimmerBoxProps {
  width: DimensionValue;
  height: number;
  borderRadius?: number;
  /** Override the shimmer background color. Defaults to the theme's shimmer token. */
  color?: string;
}

/**
 * Pulsing shimmer placeholder used while images and cards are loading.
 * Animates opacity between dim and brighter to convey "something is coming".
 * Color adapts to the active color scheme via useColors.
 */
export function ShimmerBox({ width, height, borderRadius = 0, color }: ShimmerBoxProps) {
  const colors = useColors();
  const backgroundColor = color ?? colors.shimmer;
  const shimmer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(shimmer, {
          toValue: 0,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);

  const opacity = shimmer.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.7] });

  return (
    <Animated.View
      style={{ width, height, borderRadius, backgroundColor, opacity }}
    />
  );
}
