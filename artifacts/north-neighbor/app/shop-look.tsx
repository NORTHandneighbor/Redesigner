import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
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
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { useShopTheLook } from '@workspace/api-client-react';
import AsyncStorage from '@react-native-async-storage/async-storage';

type ShopItem = { name: string; category: string; description: string; price?: number | null; shopUrl: string; imageUrl?: string | null };

// v2: catalog products with real shop links (old cached entries used AI
// search queries and lack shopUrl, so they must not be reused).
const cacheKeyFor = (storageKey: string) => `shopLook2:${storageKey}`;

export default function ShopLookScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const params = useLocalSearchParams<{ storageKey?: string; shopToken?: string; label?: string }>();
  const storageKey = typeof params.storageKey === 'string' ? params.storageKey : '';
  const shopToken = typeof params.shopToken === 'string' ? params.shopToken : '';
  const label = typeof params.label === 'string' && params.label ? params.label : 'AI Design';
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const shopMutation = useShopTheLook();
  const startedRef = useRef(false);
  const [cachedItems, setCachedItems] = useState<ShopItem[] | null>(null);

  const analyze = (refresh = false) => {
    if (!storageKey || !shopToken) return;
    if (refresh) setCachedItems(null);
    shopMutation.mutate(
      { data: { storageKey, token: shopToken, refresh } },
      {
        onSuccess: data => {
          const fresh = (data as { items: ShopItem[] }).items;
          if (fresh) {
            AsyncStorage.setItem(cacheKeyFor(storageKey), JSON.stringify(fresh)).catch(() => {});
          }
        },
      },
    );
  };

  useEffect(() => {
    // Guard against double-mount so we don't run two paid analyses.
    if (startedRef.current) return;
    startedRef.current = true;
    if (!storageKey) return;
    // Check the local cache first — item lists for a generated image never
    // change, so a hit means we can skip the paid vision analysis entirely.
    AsyncStorage.getItem(cacheKeyFor(storageKey))
      .then(raw => {
        if (raw) {
          const parsed = JSON.parse(raw) as ShopItem[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            setCachedItems(parsed);
            return;
          }
        }
        analyze();
      })
      .catch(() => analyze());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const freshItems: ShopItem[] | null =
    shopMutation.isSuccess && shopMutation.data
      ? ((shopMutation.data as { items: ShopItem[] }).items ?? null)
      : null;
  const items = freshItems ?? cachedItems;

  const openLink = (url: string) => {
    Linking.openURL(url).catch(() => {});
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <View style={ss.headerCenter}>
          <Text style={[ss.headerTitle, { color: colors.foreground }]}>Shop This Look</Text>
          <Text style={[ss.headerSubtitle, { color: colors.mutedForeground }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
        {items && !shopMutation.isPending ? (
          <Pressable onPress={() => analyze(true)} hitSlop={10} accessibilityLabel="Re-analyze image">
            <Ionicons name="refresh" size={22} color={colors.foreground} />
          </Pressable>
        ) : (
          <View style={{ width: 24 }} />
        )}
      </View>

      <ScrollView contentContainerStyle={ss.scroll} showsVerticalScrollIndicator={false}>
        {/* Generated image */}
        {storageKey.startsWith('/objects/') && (
          <View style={[ss.imageWrap, { backgroundColor: colors.secondary }]}>
            <Image
              source={{
                uri: buildStorageUrl(storageKey),
                headers: token ? { Authorization: `Bearer ${token}` } : undefined,
              }}
              style={ss.image}
              resizeMode="cover"
            />
          </View>
        )}

        {shopMutation.isPending && !items && (
          <View style={ss.centered}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[ss.pendingTitle, { color: colors.foreground }]}>
              Loading the products in this design
            </Text>
            <Text style={[ss.pendingHint, { color: colors.mutedForeground }]}>
              Just a moment
            </Text>
          </View>
        )}

        {shopMutation.isError && !items && (
          <View style={ss.centered}>
            <Ionicons name="alert-circle-outline" size={28} color={colors.mutedForeground} />
            <Text style={[ss.errorText, { color: colors.mutedForeground }]}>
              We couldn't load the product list for this design.
            </Text>
            <Pressable
              onPress={() => analyze()}
              style={[ss.retryBtn, { borderColor: colors.border }]}
              hitSlop={6}
            >
              <Text style={[ss.retryText, { color: colors.foreground }]}>Try Again</Text>
            </Pressable>
          </View>
        )}

        {items && (
          <>
            <Text style={[ss.countText, { color: colors.mutedForeground }]}>
              {items.length} {items.length === 1 ? 'product' : 'products'} from this design — links go to the actual items
            </Text>
            {items.map((item, i) => (
              <View
                key={i}
                style={[ss.itemCard, { backgroundColor: colors.card, borderColor: colors.border }]}
              >
                <View style={ss.itemHeader}>
                  {item.imageUrl ? (
                    <Image
                      source={{ uri: item.imageUrl }}
                      style={[ss.itemImage, { backgroundColor: colors.secondary }]}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={[ss.itemImage, ss.itemImageFallback, { backgroundColor: colors.secondary }]}>
                      <Ionicons name="bag-handle-outline" size={18} color={colors.foreground} />
                    </View>
                  )}
                  <View style={ss.itemMeta}>
                    <Text style={[ss.itemName, { color: colors.foreground }]}>{item.name}</Text>
                    <Text style={[ss.itemCategory, { color: colors.mutedForeground }]}>
                      {item.category}
                      {typeof item.price === 'number' ? ` — $${item.price.toLocaleString()}` : ''}
                    </Text>
                    {!!item.description && (
                      <Text style={[ss.itemDesc, { color: colors.mutedForeground }]}>
                        {item.description}
                      </Text>
                    )}
                  </View>
                </View>
                <View style={ss.retailerRow}>
                  <Pressable
                    onPress={() => openLink(item.shopUrl)}
                    style={[ss.retailerBtn, { borderColor: colors.border, backgroundColor: colors.background }]}
                    hitSlop={4}
                  >
                    <Text style={[ss.retailerText, { color: colors.foreground }]}>Shop This Item</Text>
                    <Ionicons name="open-outline" size={12} color={colors.mutedForeground} />
                  </Pressable>
                </View>
              </View>
            ))}
          </>
        )}

        <View style={{ height: insets.bottom + 40 }} />
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 14,
    gap: 12,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: 'CormorantGaramond_700Bold',
  },
  headerSubtitle: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  scroll: {
    paddingHorizontal: 20,
  },
  imageWrap: {
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 20,
  },
  image: {
    width: '100%',
    height: 220,
  },
  centered: {
    alignItems: 'center',
    paddingVertical: 56,
    gap: 10,
  },
  pendingTitle: {
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
    marginTop: 6,
  },
  pendingHint: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  errorText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    marginTop: 4,
  },
  retryBtn: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginTop: 8,
  },
  retryText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  countText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 14,
  },
  itemCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    gap: 12,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  itemMeta: {
    flex: 1,
    gap: 4,
  },
  itemName: {
    fontSize: 17,
    fontFamily: 'CormorantGaramond_700Bold',
  },
  itemDesc: {
    fontSize: 12.5,
    fontFamily: 'Inter_400Regular',
    lineHeight: 18,
  },
  itemImage: {
    width: 56,
    height: 56,
    borderRadius: 10,
  },
  itemImageFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemCategory: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  retailerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  retailerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 32,
  },
  retailerText: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
});
