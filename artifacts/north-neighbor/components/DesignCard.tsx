import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { Design } from '@/context/AppContext';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

interface DesignCardProps {
  design: Design;
  onToggleFavorite: () => void;
  onShopLook: () => void;
  /** Called when the user taps "Save Look". Undefined = already saved. */
  onSaveVariant?: () => void;
  isSavingVariant?: boolean;
  isSaved?: boolean;
}

export function DesignCard({
  design,
  onToggleFavorite,
  onShopLook,
  onSaveVariant,
  isSavingVariant = false,
  isSaved = false,
}: DesignCardProps) {
  const colors = useColors();

  const handleFavorite = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleFavorite();
  };

  return (
    <View style={[ss.card, { borderRadius: colors.radius, backgroundColor: colors.card }]}>
      <Image
        source={CONCEPT_IMAGES[design.imageKey]}
        style={[ss.image, { borderTopLeftRadius: colors.radius, borderTopRightRadius: colors.radius }]}
        resizeMode="cover"
      />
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
                borderColor: isSaved ? colors.primary : colors.border,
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
                  name={isSaved ? 'checkmark-circle' : 'save-outline'}
                  size={14}
                  color={isSaved ? colors.primary : colors.mutedForeground}
                />
                <Text
                  style={[
                    ss.saveBtnText,
                    { color: isSaved ? colors.primary : colors.mutedForeground },
                  ]}
                >
                  {isSaved ? 'VARIANT SAVED' : 'SAVE AS VARIANT'}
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
  image: {
    width: '100%',
    height: 220,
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
});
