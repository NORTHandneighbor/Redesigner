import React, { useState } from 'react';
import {
  ActivityIndicator,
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
import { useListCatalogItems } from '@workspace/api-client-react';
import { CatalogItem } from '@workspace/api-client-react';

export default function ShopScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ projectId?: string; mode?: string }>();
  const { projects, toggleFavoriteProduct, setSelectedCatalogItems, currentProject } = useAppContext();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  // Determine mode: "catalog" (browse & select) or "look" (project's shopping list)
  const isCatalogMode = !params.projectId || params.mode === 'catalog';
  const project = params.projectId
    ? projects.find(p => p.id === params.projectId)
    : undefined;

  // Catalog data from API
  const { data: catalogItems, isLoading, isError } = useListCatalogItems({
    query: { enabled: isCatalogMode, queryKey: ['catalog'] },
  });

  // Local selection state (catalog mode)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(currentProject.selectedCatalogItems?.map(p => p.id) ?? [])
  );

  const toggleSelect = (item: CatalogItem) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.add(item.id);
      }
      return next;
    });
  };

  const handleConfirmSelection = () => {
    if (!catalogItems) return;
    const selected = catalogItems.filter(c => selectedIds.has(c.id));
    setSelectedCatalogItems(selected);
    router.back();
  };

  // ---- CATALOG BROWSE MODE ----
  if (isCatalogMode) {
    return (
      <View style={[ss.container, { backgroundColor: colors.background }]}>
        <View style={[ss.header, { paddingTop: topPad + 12 }]}>
          <Pressable onPress={() => router.back()} hitSlop={10}>
            <Ionicons name="arrow-back" size={24} color={colors.foreground} />
          </Pressable>
          <Text style={[ss.headerTitle, { color: colors.foreground }]}>Furniture Catalog</Text>
          <View style={{ width: 24 }} />
        </View>

        {isLoading && (
          <View style={ss.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        )}

        {isError && (
          <View style={ss.centered}>
            <Text style={[ss.errorText, { color: colors.mutedForeground }]}>
              Couldn't load catalog. Please try again.
            </Text>
          </View>
        )}

        {!isLoading && !isError && catalogItems && (
          <ScrollView
            contentContainerStyle={[ss.scroll, { paddingTop: 8 }]}
            showsVerticalScrollIndicator={false}
          >
            <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
              {selectedIds.size > 0
                ? `${selectedIds.size} item${selectedIds.size > 1 ? 's' : ''} selected`
                : 'Tap items to add to your restyle'}
            </Text>

            {catalogItems.map(item => {
              const product = {
                id: item.id,
                name: item.name,
                price: item.price,
                category: item.category as 'chair' | 'table' | 'lamp' | 'rug' | 'sofa',
                imageUrl: item.imageUrl,
                shopUrl: item.shopUrl,
                isFavorite: false,
              };
              return (
                <ProductCard
                  key={item.id}
                  product={product}
                  selected={selectedIds.has(item.id)}
                  onSelect={() => toggleSelect(item)}
                  onToggleFavorite={() => {}}
                />
              );
            })}

            <View style={{ height: Platform.OS === 'web' ? 34 + 100 : 120 }} />
          </ScrollView>
        )}

        {/* Confirm selection FAB */}
        {selectedIds.size > 0 && (
          <View style={[ss.fabContainer, { bottom: Platform.OS === 'web' ? 34 + 20 : insets.bottom + 20 }]}>
            <Pressable
              onPress={handleConfirmSelection}
              style={({ pressed }) => [
                ss.fab,
                { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Ionicons name="checkmark-circle-outline" size={20} color="#fff" />
              <Text style={ss.fabText}>
                Add {selectedIds.size} Item{selectedIds.size > 1 ? 's' : ''} to Restyle
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  // ---- SHOP THE LOOK MODE (project products) ----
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
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    paddingHorizontal: 40,
  },
  fabContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
  },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 6,
  },
  fabText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
});
