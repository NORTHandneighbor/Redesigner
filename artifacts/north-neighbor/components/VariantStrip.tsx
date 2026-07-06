import React from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { ImageVariant } from '@/context/AppContext';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

/** Derive a displayable image source from a variant's storageKey. */
function variantImageSource(storageKey: string) {
  if (storageKey.includes('concept2')) return CONCEPT_IMAGES.concept2;
  return CONCEPT_IMAGES.concept1;
}

interface VariantStripProps {
  variants: ImageVariant[];
  /** Called with the variant id when the user taps the delete button. */
  onDeleteVariant?: (variantId: string) => void;
  /** Called with the variant when the user taps the thumbnail to compare. */
  onVariantPress?: (variant: ImageVariant) => void;
}

export function VariantStrip({ variants, onDeleteVariant, onVariantPress }: VariantStripProps) {
  const colors = useColors();

  if (!variants.length) return null;

  return (
    <View style={ss.container}>
      <View style={ss.headerRow}>
        <Ionicons name="checkmark-circle" size={14} color={colors.primary} />
        <Text style={[ss.heading, { color: colors.mutedForeground }]}>
          SAVED VARIANTS ({variants.length})
        </Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={ss.scroll}
      >
        {variants.map(v => (
          <Pressable
            key={v.id}
            onPress={() => onVariantPress?.(v)}
            style={({ pressed }) => [
              ss.thumb,
              { borderRadius: colors.radius - 2, borderColor: colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
            accessibilityLabel={`Compare ${v.label ?? 'variant'}`}
            accessibilityRole="button"
          >
            <Image
              source={variantImageSource(v.storageKey)}
              style={[ss.thumbImage, { borderRadius: colors.radius - 4 }]}
              resizeMode="cover"
            />
            {onVariantPress && (
              <View style={ss.compareHint}>
                <Ionicons name="swap-horizontal-outline" size={10} color="#fff" />
              </View>
            )}
            {onDeleteVariant && (
              <Pressable
                onPress={() => onDeleteVariant(v.id)}
                hitSlop={6}
                style={[ss.deleteBtn, { backgroundColor: colors.background }]}
                accessibilityLabel="Delete variant"
                accessibilityRole="button"
              >
                <Ionicons name="close" size={11} color={colors.foreground} />
              </Pressable>
            )}
            {v.label ? (
              <Text
                style={[ss.thumbLabel, { color: colors.foreground }]}
                numberOfLines={1}
              >
                {v.label}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: {
    marginTop: 4,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 8,
  },
  heading: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.4,
  },
  scroll: {
    gap: 10,
    paddingRight: 4,
  },
  thumb: {
    width: 88,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: 72,
  },
  deleteBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  thumbLabel: {
    fontSize: 10,
    fontFamily: 'Inter_400Regular',
    paddingHorizontal: 6,
    paddingVertical: 4,
    textAlign: 'center',
  },
  compareHint: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 4,
    padding: 3,
  },
});
