import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

interface ShimmerBoxProps {
  width: number | string;
  height: number;
  borderRadius?: number;
}

/**
 * Pulsing shimmer placeholder used while images and cards are loading.
 * Animates opacity between dim and brighter to convey "something is coming".
 */
export function ShimmerBox({ width, height, borderRadius = 0 }: ShimmerBoxProps) {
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
      style={{ width, height, borderRadius, backgroundColor: '#b0b0b0', opacity }}
    />
  );
}
