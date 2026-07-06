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
import { useAppContext, ImageVariant, Project } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { DesignCard } from '@/components/DesignCard';
import { ProductCard } from '@/components/ProductCard';
import { VariantStrip } from '@/components/VariantStrip';
import { VariantCompareModal } from '@/components/VariantCompareModal';

const CONCEPT_IMAGES = {
  concept1: require('../../assets/images/design-concept.jpg'),
  concept2: require('../../assets/images/hero-room.jpg'),
};

type Tab = 'designs' | 'products';

export default function FavoritesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { favoriteDesigns, favoriteProducts, toggleFavoriteDesign, toggleFavoriteProduct } =
    useAppContext();
  const { token } = useAuth();
  const [activeTab, setActiveTab] = useState<Tab>('designs');
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const [compareVariant, setCompareVariant] = useState<ImageVariant | null>(null);
  const [compareProject, setCompareProject] = useState<Project | null>(null);

  const handleVariantPress = (variant: ImageVariant, project: Project) => {
    setCompareVariant(variant);
    setCompareProject(project);
  };

  const beforeSource = compareProject?.roomImageUri
    ? { uri: compareProject.roomImageUri }
    : compareProject?.roomStorageKey && !compareProject.roomStorageKey.startsWith('mock/')
    ? { uri: buildStorageUrl(compareProject.roomStorageKey), headers: token ? { Authorization: `Bearer ${token}` } : undefined }
    : CONCEPT_IMAGES.concept1;

  const afterSource = compareVariant
    ? compareVariant.storageKey.startsWith('/objects/')
      ? { uri: buildStorageUrl(compareVariant.storageKey), headers: token ? { Authorization: `Bearer ${token}` } : undefined }
      : (compareVariant.storageKey.includes('concept2') ? CONCEPT_IMAGES.concept2 : CONCEPT_IMAGES.concept1)
    : CONCEPT_IMAGES.concept1;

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
            favoriteDesigns.map(({ project, design }) => {
              const designVariants = project.variants[design.id]
                ? [project.variants[design.id]]
                : Object.values(project.variants).filter(v => v.parentId === design.id);
              const firstVariant = designVariants[0] ?? null;
              return (
                <View key={design.id} style={ss.designGroup}>
                  <DesignCard
                    design={design}
                    onToggleFavorite={() => toggleFavoriteDesign(project.id, design.id)}
                    onShopLook={() => {}}
                    onCompare={firstVariant ? () => handleVariantPress(firstVariant, project) : undefined}
                  />
                  {designVariants.length > 0 && (
                    <View style={[ss.variantArea, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
                      <VariantStrip
                        variants={designVariants}
                        onVariantPress={(v) => handleVariantPress(v, project)}
                      />
                    </View>
                  )}
                </View>
              );
            })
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
      <VariantCompareModal
        visible={!!compareVariant}
        onClose={() => { setCompareVariant(null); setCompareProject(null); }}
        variant={compareVariant}
        beforeSource={beforeSource}
        afterSource={afterSource}
      />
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
  designGroup: {
    marginBottom: 12,
  },
  variantArea: {
    borderWidth: 1,
    borderTopWidth: 0,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4,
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
