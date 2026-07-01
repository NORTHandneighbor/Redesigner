import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { Product } from '@/context/AppContext';

const CATEGORY_ICONS: Record<Product['category'], keyof typeof MaterialCommunityIcons.glyphMap> = {
  chair: 'seat',
  table: 'table-furniture',
  lamp: 'floor-lamp',
  rug: 'texture-box',
  sofa: 'sofa',
};

const CATEGORY_COLORS: Record<Product['category'], string> = {
  chair: '#2C2820',
  table: '#28241A',
  lamp: '#2E2A1E',
  rug: '#2A261C',
  sofa: '#2E2A1F',
};

interface ProductCardProps {
  product: Product;
  onToggleFavorite: () => void;
}

export function ProductCard({ product, onToggleFavorite }: ProductCardProps) {
  const colors = useColors();

  const handleFavorite = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleFavorite();
  };

  return (
    <View style={[ss.card, { backgroundColor: colors.card, borderRadius: colors.radius, borderColor: colors.border }]}>
      <View style={[ss.imageBox, { backgroundColor: CATEGORY_COLORS[product.category], borderRadius: colors.radius - 2 }]}>
        <MaterialCommunityIcons
          name={CATEGORY_ICONS[product.category]}
          size={36}
          color={colors.accent}
        />
      </View>
      <View style={ss.info}>
        <Text style={[ss.name, { color: colors.foreground }]} numberOfLines={2}>
          {product.name}
        </Text>
        <Text style={[ss.price, { color: colors.primary }]}>${product.price.toLocaleString()}</Text>
      </View>
      <Pressable
        onPress={handleFavorite}
        hitSlop={10}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Ionicons
          name={product.isFavorite ? 'heart' : 'heart-outline'}
          size={22}
          color={product.isFavorite ? colors.primary : colors.mutedForeground}
        />
      </Pressable>
    </View>
  );
}

const ss = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    gap: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  imageBox: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    flex: 1,
    gap: 4,
  },
  name: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
    lineHeight: 19,
  },
  price: {
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
});
