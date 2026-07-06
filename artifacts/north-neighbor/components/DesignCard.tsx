import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { Design } from '@/context/AppContext';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

/** Pulsing shimmer placeholder — matches the pattern in ProjectCard. */
function ShimmerBox({ width, height, borderRadius }: { width: number | string; height: number; borderRadius: number }) {
  const shimmer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(shimmer, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);

  const opacity = shimmer.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.7] });

  return (
    <Animated.View style={{ width, height, borderRadius, backgroundColor: '#b0b0b0', opacity }} />
  );
}

interface DesignCardProps {
  design: Design;
  onToggleFavorite: () => void;
  onShopLook: () => void;
  /** Called when the user taps "Save Look". Undefined = already saved. */
  onSaveVariant?: () => void;
  isSavingVariant?: boolean;
  isSaved?: boolean;
  /** True when the last save attempt failed — shows a retry error state on the card. */
  hasVariantError?: boolean;
  /** Called when the user taps the card image to open the compare view. Only provided when a saved variant exists. */
  onCompare?: () => void;
}

export function DesignCard({
  design,
  onToggleFavorite,
  onShopLook,
  onSaveVariant,
  isSavingVariant = false,
  isSaved = false,
  hasVariantError = false,
  onCompare,
}: DesignCardProps) {
  const colors = useColors();
  const [imgState, setImgState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const handleFavorite = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleFavorite();
  };

  const handleLoad = () => {
    setImgState('loaded');
    Animated.timing(fadeAnim, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  };

  const handleError = () => {
    setImgState('error');
  };

  const topRadius = colors.radius;

  return (
    <View style={[ss.card, { borderRadius: colors.radius, backgroundColor: colors.card }]}>
      {/* Thumbnail with shimmer — tappable when a saved variant exists */}
      <Pressable
        onPress={onCompare ?? undefined}
        disabled={!onCompare}
        style={({ pressed }) => [
          ss.imageContainer,
          { borderTopLeftRadius: topRadius, borderTopRightRadius: topRadius },
          onCompare && pressed && { opacity: 0.85 },
        ]}
      >
        {imgState === 'loading' && (
          <ShimmerBox width="100%" height={220} borderRadius={0} />
        )}
        {imgState === 'error' && (
          <View style={[ss.errorPlaceholder, { backgroundColor: colors.secondary }]}>
            <Ionicons name="image-outline" size={40} color={colors.mutedForeground} />
          </View>
        )}
        <Animated.Image
          source={CONCEPT_IMAGES[design.imageKey as keyof typeof CONCEPT_IMAGES] ?? CONCEPT_IMAGES.concept1}
          style={[
            ss.image,
            {
              borderTopLeftRadius: topRadius,
              borderTopRightRadius: topRadius,
              opacity: fadeAnim,
              position: imgState === 'loading' ? 'absolute' : 'relative',
            },
          ]}
          resizeMode="cover"
          onLoad={handleLoad}
          onError={handleError}
        />

        {/* Generating overlay — shown while AI is saving/styling */}
        {isSavingVariant && (
          <View style={ss.generatingOverlay}>
            <ShimmerBox width="100%" height={220} borderRadius={0} />
            <View style={ss.generatingLabel}>
              <ActivityIndicator size="small" color="#fff" style={{ marginRight: 8 }} />
              <Text style={ss.generatingText}>Generating…</Text>
            </View>
          </View>
        )}

        {/* Error overlay — shown when the last save attempt failed */}
        {hasVariantError && !isSavingVariant && (
          <View style={ss.errorOverlay}>
            <Ionicons name="alert-circle-outline" size={28} color="#fff" />
            <Text style={ss.errorOverlayText}>Generation failed</Text>
            {onSaveVariant && (
              <Text style={ss.retryText}>Tap "Retry" below to try again</Text>
            )}
          </View>
        )}

        {/* Compare hint badge — visible when a variant is saved */}
        {onCompare && !isSavingVariant && !hasVariantError && (
          <View style={ss.compareBadge}>
            <Ionicons name="git-compare-outline" size={13} color="#fff" />
            <Text style={ss.compareBadgeText}>TAP TO COMPARE</Text>
          </View>
        )}
      </Pressable>

      <View style={ss.body}>
        <View style={ss.row}>
          <View style={ss.meta}>
            <Text style={[ss.name, { color: colors.foreground }]}>{design.name}</Text>
          </View>
          <Pressable
            onPress={handleFavorite}
            hitSlop={10}
            style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
          >
            <Ionicons
              name={design.isFavorite ? 'heart' : 'heart-outline'}
              size={22}
              color={design.isFavorite ? colors.primary : colors.mutedForeground}
            />
          </Pressable>
        </View>

        {/* Save as variant */}
        {(onSaveVariant || isSaved) && (
          <Pressable
            onPress={onSaveVariant}
            disabled={isSaved || isSavingVariant}
            style={({ pressed }) => [
              ss.saveBtn,
              {
                borderColor: hasVariantError
                  ? '#c0392b'
                  : isSaved
                  ? colors.primary
                  : colors.border,
                borderRadius: colors.radius - 4,
                opacity: pressed && !isSaved ? 0.75 : 1,
              },
            ]}
          >
            {isSavingVariant ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <>
                <Ionicons
                  name={
                    hasVariantError
                      ? 'refresh-outline'
                      : isSaved
                      ? 'checkmark-circle'
                      : 'save-outline'
                  }
                  size={14}
                  color={
                    hasVariantError
                      ? '#c0392b'
                      : isSaved
                      ? colors.primary
                      : colors.mutedForeground
                  }
                />
                <Text
                  style={[
                    ss.saveBtnText,
                    {
                      color: hasVariantError
                        ? '#c0392b'
                        : isSaved
                        ? colors.primary
                        : colors.mutedForeground,
                    },
                  ]}
                >
                  {hasVariantError ? 'RETRY' : isSaved ? 'VARIANT SAVED' : 'SAVE AS VARIANT'}
                </Text>
              </>
            )}
          </Pressable>
        )}

        <Pressable
          onPress={onShopLook}
          style={({ pressed }) => [
            ss.shopBtn,
            {
              backgroundColor: colors.primary,
              borderRadius: colors.radius - 4,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Text style={ss.shopBtnText}>SHOP THE LOOK</Text>
        </Pressable>
      </View>
    </View>
  );
}

const ss = StyleSheet.create({
  card: {
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 8,
    elevation: 3,
    overflow: 'hidden',
  },
  imageContainer: {
    width: '100%',
    height: 220,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: 220,
  },
  errorPlaceholder: {
    width: '100%',
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  generatingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  generatingLabel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  generatingText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(150,30,20,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  errorOverlayText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.4,
  },
  retryText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
  body: {
    padding: 16,
    gap: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  meta: {
    flex: 1,
  },
  name: {
    fontSize: 15,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 0.2,
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderWidth: 1,
  },
  saveBtnText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.4,
  },
  shopBtn: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  shopBtnText: {
    color: '#fff',
    fontSize: 12,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 1.8,
  },
  compareBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.52)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
  },
  compareBadgeText: {
    color: '#fff',
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.1,
  },
});
