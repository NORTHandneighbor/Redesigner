import React from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { Product } from '@/context/AppContext';

interface ProductCardProps {
  product: Product;
  onToggleFavorite: () => void;
  /** If true, renders a highlighted "selected" border. */
  selected?: boolean;
  /** Called when the card body is tapped (catalog selection mode). */
  onSelect?: () => void;
}

export function ProductCard({ product, onToggleFavorite, selected, onSelect }: ProductCardProps) {
  const colors = useColors();

  const handleFavorite = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onToggleFavorite();
  };

  const handleShop = () => {
    if (product.shopUrl) {
      Linking.openURL(product.shopUrl);
    }
  };

  return (
    <Pressable
      onPress={onSelect}
      style={({ pressed }) => [
        ss.card,
        {
          backgroundColor: colors.card,
          borderRadius: colors.radius,
          borderColor: selected ? colors.primary : colors.border,
          borderWidth: selected ? 2 : 1,
          opacity: pressed && onSelect ? 0.85 : 1,
        },
      ]}
    >
      {/* Product image */}
      <View style={[ss.imageBox, { borderRadius: colors.radius - 2, backgroundColor: colors.secondary }]}>
        <Image
          source={{ uri: product.imageUrl ?? undefined }}
          style={[ss.image, { borderRadius: colors.radius - 2 }]}
          resizeMode="cover"
        />
      </View>

      {/* Name + price + shop button */}
      <View style={ss.info}>
        <Text style={[ss.name, { color: colors.foreground }]} numberOfLines={2}>
          {product.name}
        </Text>
        {product.price != null && (
          <Text style={[ss.price, { color: colors.primary }]}>${product.price.toLocaleString()}</Text>
        )}
        <Pressable
          onPress={handleShop}
          hitSlop={6}
          style={({ pressed }) => [
            ss.shopBtn,
            { backgroundColor: colors.secondary, borderRadius: colors.radius - 4, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="bag-handle-outline" size={12} color={colors.foreground} />
          <Text style={[ss.shopBtnText, { color: colors.foreground }]}>Shop</Text>
        </Pressable>
      </View>

      {/* Favorite + selection indicator */}
      <View style={ss.actions}>
        {selected && (
          <View style={[ss.checkCircle, { backgroundColor: colors.primary }]}>
            <Ionicons name="checkmark" size={14} color="#fff" />
          </View>
        )}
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
    </Pressable>
  );
}

const ss = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    marginBottom: 10,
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
    overflow: 'hidden',
  },
  image: {
    width: 72,
    height: 72,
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
  shopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  shopBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  actions: {
    alignItems: 'center',
    gap: 8,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
