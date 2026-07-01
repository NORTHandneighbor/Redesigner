import React, { useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';
import { DesignCard } from '@/components/DesignCard';
import { ProductCard } from '@/components/ProductCard';

type Tab = 'designs' | 'products';

export default function FavoritesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { favoriteDesigns, favoriteProducts, toggleFavoriteDesign, toggleFavoriteProduct } =
    useAppContext();
  const [activeTab, setActiveTab] = useState<Tab>('designs');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[ss.scroll, { paddingTop: topPad + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <Text style={[ss.title, { color: colors.foreground }]}>Saved</Text>

        {/* Toggle tabs */}
        <View style={[ss.toggleRow, { backgroundColor: colors.secondary, borderRadius: colors.radius }]}>
          {(['designs', 'products'] as Tab[]).map(tab => (
            <TouchableOpacity
              key={tab}
              onPress={() => setActiveTab(tab)}
              style={[
                ss.toggleBtn,
                activeTab === tab && {
                  backgroundColor: colors.card,
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: 0.1,
                  shadowRadius: 4,
                  elevation: 2,
                  borderRadius: colors.radius - 2,
                },
              ]}
            >
              <Text
                style={[
                  ss.toggleText,
                  {
                    color: activeTab === tab ? colors.foreground : colors.mutedForeground,
                    fontFamily: activeTab === tab ? 'Inter_600SemiBold' : 'Inter_400Regular',
                  },
                ]}
              >
                {tab === 'designs' ? 'Designs' : 'Products'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Content */}
        {activeTab === 'designs' ? (
          favoriteDesigns.length === 0 ? (
            <EmptyState icon="heart-outline" text="No saved designs yet" sub="Heart a design concept to save it here" />
          ) : (
            favoriteDesigns.map(({ project, design }) => (
              <DesignCard
                key={design.id}
                design={design}
                onToggleFavorite={() => toggleFavoriteDesign(project.id, design.id)}
                onShopLook={() => {}}
              />
            ))
          )
        ) : favoriteProducts.length === 0 ? (
          <EmptyState icon="bag-handle-outline" text="No saved products yet" sub="Heart a product to save it here" />
        ) : (
          favoriteProducts.map(({ project, product }) => (
            <ProductCard
              key={product.id}
              product={product}
              onToggleFavorite={() => toggleFavoriteProduct(project.id, product.id)}
            />
          ))
        )}

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
      </ScrollView>
    </View>
  );
}

function EmptyState({ icon, text, sub }: { icon: keyof typeof Ionicons.glyphMap; text: string; sub: string }) {
  const colors = useColors();
  return (
    <View style={ss.empty}>
      <Ionicons name={icon} size={48} color={colors.border} />
      <Text style={[ss.emptyTitle, { color: colors.foreground }]}>{text}</Text>
      <Text style={[ss.emptySub, { color: colors.mutedForeground }]}>{sub}</Text>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: 20 },
  title: {
    fontSize: 26,
    fontFamily: 'Inter_700Bold',
    letterSpacing: -0.3,
    marginBottom: 20,
  },
  toggleRow: {
    flexDirection: 'row',
    padding: 4,
    marginBottom: 24,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
  },
  toggleText: {
    fontSize: 14,
    letterSpacing: 0.2,
  },
  empty: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
    marginTop: 8,
  },
  emptySub: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    maxWidth: 240,
  },
});
