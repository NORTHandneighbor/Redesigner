import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getBaseUrl } from '@workspace/api-client-react';
import {
  changeCategoriesAfterKeep, selectCustomerCatalogProducts, type CatalogProduct,
} from '@/lib/customerCatalog';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';
import {
  continueCustomerDraft, readCustomerDraft, startCustomerDraft, type CustomerDraftRef, type CustomerDraftStatus,
} from '@/lib/customerDraftFlow';

export default function RedesignScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { currentProject } = useAppContext();
  const params = useLocalSearchParams<{ roomType?: string; keep?: string }>();
  const roomType = typeof params.roomType === 'string' ? params.roomType : 'living-room';
  const keep = typeof params.keep === 'string' && params.keep ? params.keep.split(',') : [];
  const [status, setStatus] = useState<CustomerDraftStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingCopy, setLoadingCopy] = useState('Looking at your room photo...');
  const draftRef = useRef<CustomerDraftRef | null>(null);
  const started = useRef(false);

  const run = async (retry: boolean) => {
    setError(null);
    const base = getBaseUrl() ?? '';
    try {
      if (retry && draftRef.current) {
        const current = await readCustomerDraft(fetch, base, draftRef.current);
        if (current.status === 'stopped' || current.status === 'interrupted') draftRef.current = null;
      }
      if (!retry || !draftRef.current) {
        const catalogResponse = await fetch(`${base}/api/catalog`);
        if (!catalogResponse.ok) throw new Error('We could not load the furnishings.');
        const catalog = await catalogResponse.json() as CatalogProduct[];
        const changeCategories = changeCategoriesAfterKeep(roomType, keep);
        const products = selectCustomerCatalogProducts(catalog, roomType, changeCategories);
        if (!currentProject.roomStorageKey || !currentProject.roomSourceToken) {
          throw new Error('Please upload the room photo again.');
        }
        if (!products.length) throw new Error('No catalog pieces are available for this room right now.');
        draftRef.current = await startCustomerDraft(fetch, base, {
          storageKey: currentProject.roomStorageKey,
          sourceToken: currentProject.roomSourceToken,
          roomType,
          changeCategories,
          productIds: products.map(product => product.id),
        });
      }
      const done = await continueCustomerDraft(fetch, base, draftRef.current, {
        onStatus: next => {
          setStatus(next);
          setLoadingCopy(next.status === 'rendering' || next.status === 'prepared'
            ? 'Creating your image. This can take a minute.'
            : next.status === 'layout-review'
              ? 'Choosing furnishings and preparing your redesign...'
              : 'Looking at your room photo...');
        },
      });
      setStatus(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not finish this redesign.');
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(false);
  }, []);

  const ready = status?.status === 'draft-review-required' && draftRef.current;
  const base = getBaseUrl() ?? '';
  const asset = (name: string) => `${base}/api/image-gen/drafts/${draftRef.current?.id}/assets/${name}?token=${encodeURIComponent(draftRef.current?.token ?? '')}`;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ padding: 20, paddingTop: insets.top + 16, paddingBottom: 40 }}>
      <Pressable onPress={() => router.back()}><Text style={{ color: colors.primary, marginBottom: 12 }}>Back</Text></Pressable>
      <Text style={[styles.title, { color: colors.foreground }]}>Your redesign</Text>
      {!ready && !error && (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
          <Text style={{ color: colors.foreground, marginTop: 12 }}>{loadingCopy}</Text>
          <Text style={{ color: colors.mutedForeground, marginTop: 6 }}>You can leave this screen open. We will keep going.</Text>
        </View>
      )}
      {error && (
        <View>
          <Text style={{ color: colors.foreground, marginBottom: 12 }}>We couldn't finish this redesign. Your room is saved.</Text>
          <Pressable onPress={() => void run(true)} style={[styles.button, { backgroundColor: colors.primary }]}>
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      )}
      {ready && draftRef.current && (
        <View>
          <Text style={{ color: colors.foreground, marginBottom: 8 }}>Before</Text>
          <Image source={{ uri: currentProject.roomImageUri ?? asset('original-room.png'), headers: { 'X-Draft-Token': draftRef.current.token } }} style={styles.photo} />
          <Text style={{ color: colors.foreground, marginVertical: 8 }}>After</Text>
          <Image source={{ uri: asset('draft.png'), headers: { 'X-Draft-Token': draftRef.current.token } }} style={styles.photo} />
          <Text style={[styles.title, { color: colors.foreground, marginTop: 18 }]}>Shop the furnishings</Text>
          {status?.products.map((product, index) => (
            <View key={product.productId ?? index} style={styles.product}>
              <Image source={{ uri: asset(`product-${index + 2}.png`), headers: { 'X-Draft-Token': draftRef.current!.token } }} style={styles.thumb} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.foreground }}>{product.name}</Text>
                {typeof product.price === 'number' && <Text style={{ color: colors.mutedForeground }}>${product.price}</Text>}
                {product.shopUrl ? (
                  <Pressable onPress={() => void Linking.openURL(product.shopUrl!)}>
                    <Text style={{ color: colors.primary, marginTop: 4 }}>Shop</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 28, fontFamily: 'CormorantGaramond_700Bold', marginBottom: 12 },
  loading: { alignItems: 'center', paddingVertical: 40 },
  button: { alignItems: 'center', paddingVertical: 14, borderRadius: 8 },
  buttonText: { color: '#fff', fontFamily: 'Inter_600SemiBold' },
  photo: { width: '100%', height: 240, borderRadius: 8, backgroundColor: '#eee' },
  product: { flexDirection: 'row', gap: 12, marginTop: 12, alignItems: 'center' },
  thumb: { width: 72, height: 72, borderRadius: 6, backgroundColor: '#eee' },
});
