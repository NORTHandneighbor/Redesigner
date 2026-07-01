import React from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';
import { ProductCard } from '@/components/ProductCard';

export default function ShopScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ projectId?: string }>();
  const { projects, toggleFavoriteProduct } = useAppContext();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const project = projects.find(p => p.id === params.projectId) ?? projects[0];

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>Shop the Look</Text>
        <Pressable hitSlop={10}>
          <Ionicons name="share-outline" size={22} color={colors.foreground} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[ss.scroll, { paddingTop: 8 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
          Everything in one place
        </Text>

        {/* Total banner */}
        {project && (
          <View style={[ss.totalBanner, { backgroundColor: colors.secondary, borderRadius: colors.radius }]}>
            <View>
              <Text style={[ss.totalLabel, { color: colors.mutedForeground }]}>ESTIMATED TOTAL</Text>
              <Text style={[ss.totalAmount, { color: colors.foreground }]}>
                ${project.products.reduce((sum, p) => sum + p.price, 0).toLocaleString()}
              </Text>
            </View>
            <Pressable
              style={[ss.shareBtn, { backgroundColor: colors.primary, borderRadius: colors.radius - 4 }]}
            >
              <Ionicons name="bag-handle-outline" size={16} color="#fff" />
              <Text style={ss.shareBtnText}>Add All</Text>
            </Pressable>
          </View>
        )}

        {/* Products */}
        {project?.products.map(product => (
          <ProductCard
            key={product.id}
            product={product}
            onToggleFavorite={() => toggleFavoriteProduct(project.id, product.id)}
          />
        ))}

        {/* Share */}
        <Pressable
          style={({ pressed }) => [
            ss.shareFullBtn,
            {
              borderColor: colors.border,
              borderRadius: colors.radius,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons name="share-social-outline" size={18} color={colors.foreground} />
          <Text style={[ss.shareFullBtnText, { color: colors.foreground }]}>Share & Get Feedback</Text>
        </Pressable>

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 4,
  },
  headerTitle: {
    fontSize: 17,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 0.2,
  },
  scroll: { paddingHorizontal: 20 },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    marginBottom: 16,
  },
  totalBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    marginBottom: 16,
  },
  totalLabel: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.5,
    marginBottom: 2,
  },
  totalAmount: {
    fontSize: 24,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: -0.5,
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 6,
  },
  shareBtnText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  shareFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
    borderWidth: 1,
    gap: 10,
    marginTop: 8,
  },
  shareFullBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
});
