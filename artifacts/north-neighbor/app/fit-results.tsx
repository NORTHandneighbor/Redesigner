import React, { useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type CatalogItem,
  type FitCheckResult,
  useCheckRoomProductFit,
  useListCatalogItems,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';

type Placement = {
  xIn: string;
  yIn: string;
  mainWalkwayIn: string;
  secondaryWalkwayIn: string;
  frontClearanceIn: string;
  sideClearanceIn: string;
  backClearanceIn: string;
};

const EMPTY_PLACEMENT: Placement = {
  xIn: '', yIn: '', mainWalkwayIn: '', secondaryWalkwayIn: '',
  frontClearanceIn: '', sideClearanceIn: '', backClearanceIn: '',
};

function numberOrUndefined(value: string) {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function badgeColor(status: FitCheckResult['status'], colors: ReturnType<typeof useColors>) {
  if (status === 'VERIFIED_FIT') return colors.primary;
  if (status === 'COZY_FIT') return '#D28A42';
  if (status === 'DOES_NOT_FIT') return colors.destructive;
  return colors.mutedForeground;
}

export default function FitResultsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { homeImageId } = useLocalSearchParams<{ homeImageId: string }>();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const [placement, setPlacement] = useState<Placement>(EMPTY_PLACEMENT);
  const [result, setResult] = useState<FitCheckResult | null>(null);
  const catalogQuery = useListCatalogItems({ query: { queryKey: ['fit-check-catalog'] } });
  const fitMutation = useCheckRoomProductFit();

  const runFitCheck = async () => {
    if (!homeImageId || !selected) return;
    const xIn = numberOrUndefined(placement.xIn);
    const yIn = numberOrUndefined(placement.yIn);
    if (xIn === undefined || yIn === undefined) {
      Alert.alert('Add the placement', 'Enter the distance from your room’s reference corner to the product’s left and front edges.');
      return;
    }
    try {
      const next = await fitMutation.mutateAsync({
        id: homeImageId,
        data: {
          productId: selected.id,
          placement: {
            xIn,
            yIn,
            mainWalkwayIn: numberOrUndefined(placement.mainWalkwayIn),
            secondaryWalkwayIn: numberOrUndefined(placement.secondaryWalkwayIn),
            frontClearanceIn: numberOrUndefined(placement.frontClearanceIn),
            sideClearanceIn: numberOrUndefined(placement.sideClearanceIn),
            backClearanceIn: numberOrUndefined(placement.backClearanceIn),
          },
        },
      });
      setResult(next);
    } catch {
      Alert.alert('Could not check this fit', 'Your submitted room details are saved. Please try again in a moment.');
    }
  };

  const field = (label: string, key: keyof Placement, hint?: string) => (
    <View style={ss.field} key={key}>
      <Text style={[ss.fieldLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <TextInput
        value={placement[key]}
        onChangeText={value => { setPlacement(previous => ({ ...previous, [key]: value })); setResult(null); }}
        keyboardType="decimal-pad"
        placeholder={hint ?? 'Inches'}
        placeholderTextColor={colors.mutedForeground}
        style={[ss.input, { color: colors.foreground, backgroundColor: colors.secondary, borderColor: colors.input }]}
      />
    </View>
  );

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <View style={[ss.header, { paddingTop: topPad + 10, borderBottomColor: colors.border }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}><Ionicons name="arrow-back" size={23} color={colors.foreground} /></Pressable>
        <View style={{ flex: 1 }}><Text style={[ss.eyebrow, { color: colors.primary }]}>NORTH + NEIGHBOR</Text><Text style={[ss.headerTitle, { color: colors.foreground }]}>Product Fit</Text></View>
      </View>
      <ScrollView contentContainerStyle={[ss.scroll, { paddingBottom: bottomPad + 36 }]} keyboardShouldPersistTaps="handled">
        <Text style={[ss.intro, { color: colors.mutedForeground }]}>Choose a catalog piece, then add your proposed placement and clearances. We’ll say “needs review” whenever the data is incomplete.</Text>
        <Text style={[ss.sectionTitle, { color: colors.foreground }]}>Choose a piece</Text>
        {catalogQuery.isLoading && <ActivityIndicator color={colors.primary} />}
        {catalogQuery.isError && <Text style={[ss.error, { color: colors.destructive }]}>The catalog could not load. Try again later.</Text>}
        <View style={ss.catalogList}>
          {catalogQuery.data?.map(item => (
            <Pressable key={item.id} onPress={() => { setSelected(item); setResult(null); }} style={[ss.product, { backgroundColor: selected?.id === item.id ? colors.secondary : colors.card, borderColor: selected?.id === item.id ? colors.primary : colors.border, borderRadius: colors.radius }]}>
              <View style={ss.productCopy}><Text style={[ss.productName, { color: colors.foreground }]}>{item.name}</Text><Text style={[ss.productMeta, { color: colors.mutedForeground }]}>{item.category} · {item.widthIn ?? '?'}″ W × {item.depthIn ?? '?'}″ D</Text></View>
              {selected?.id === item.id && <Ionicons name="checkmark-circle" size={20} color={colors.primary} />}
            </Pressable>
          ))}
        </View>
        {selected && (
          <View style={[ss.panel, { borderColor: colors.border, backgroundColor: colors.card, borderRadius: colors.radius }]}>
            <Text style={[ss.sectionTitle, { color: colors.foreground }]}>Proposed placement</Text>
            <Text style={[ss.helper, { color: colors.mutedForeground }]}>Use the same room corner as your floor sketch. All values are in inches.</Text>
            <View style={ss.twoCol}>{field('Left edge from corner', 'xIn', 'Required')}{field('Front edge from corner', 'yIn', 'Required')}</View>
            <Text style={[ss.sectionTitle, { color: colors.foreground, marginTop: 8 }]}>Clearances around it</Text>
            <View style={ss.twoCol}>{field('Main walkway', 'mainWalkwayIn')}{field('Secondary walkway', 'secondaryWalkwayIn')}</View>
            <View style={ss.twoCol}>{field('Front clearance', 'frontClearanceIn')}{field('Side clearance', 'sideClearanceIn')}</View>
            {field('Back clearance', 'backClearanceIn')}
            <Pressable onPress={runFitCheck} disabled={fitMutation.isPending} style={[ss.checkButton, { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: fitMutation.isPending ? 0.7 : 1 }]}>
              {fitMutation.isPending ? <ActivityIndicator color={colors.primaryForeground} /> : <><Ionicons name="shield-checkmark-outline" size={18} color={colors.primaryForeground} /><Text style={[ss.checkText, { color: colors.primaryForeground }]}>CHECK THIS FIT</Text></>}
            </Pressable>
          </View>
        )}
        {result && (
          <View style={[ss.result, { borderColor: badgeColor(result.status, colors), backgroundColor: colors.card, borderRadius: colors.radius }]}>
            <View style={ss.resultHeader}><Ionicons name={result.status === 'VERIFIED_FIT' ? 'checkmark-circle' : 'information-circle'} size={23} color={badgeColor(result.status, colors)} /><Text style={[ss.resultTitle, { color: badgeColor(result.status, colors) }]}>{result.label}</Text></View>
            {result.reasons.map(reason => <Text key={reason} style={[ss.reason, { color: colors.foreground }]}>• {reason}</Text>)}
            <Text style={[ss.disclaimer, { color: colors.mutedForeground }]}>{result.disclaimer}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 }, header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  eyebrow: { fontSize: 9, fontFamily: 'Inter_700Bold', letterSpacing: 1.6 }, headerTitle: { fontSize: 22, fontFamily: 'CormorantGaramond_700Bold' },
  scroll: { padding: 20, gap: 14 }, intro: { fontSize: 14, lineHeight: 21, fontFamily: 'Inter_400Regular' }, sectionTitle: { fontSize: 19, fontFamily: 'CormorantGaramond_700Bold' },
  catalogList: { gap: 8 }, product: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, padding: 13 }, productCopy: { flex: 1, gap: 3 }, productName: { fontSize: 14, fontFamily: 'Inter_600SemiBold' }, productMeta: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  panel: { borderWidth: 1, padding: 16, gap: 12 }, helper: { fontSize: 12, lineHeight: 17, fontFamily: 'Inter_400Regular' }, twoCol: { flexDirection: 'row', gap: 10 }, field: { flex: 1, gap: 5 }, fieldLabel: { fontSize: 10, fontFamily: 'Inter_600SemiBold', letterSpacing: 0.3, textTransform: 'uppercase' }, input: { height: 42, borderWidth: 1, borderRadius: 8, paddingHorizontal: 11, fontSize: 14, fontFamily: 'Inter_500Medium' },
  checkButton: { minHeight: 50, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, marginTop: 4 }, checkText: { fontFamily: 'Inter_700Bold', fontSize: 12, letterSpacing: 1 },
  result: { borderWidth: 1, padding: 16, gap: 9 }, resultHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 }, resultTitle: { fontSize: 19, fontFamily: 'CormorantGaramond_700Bold' }, reason: { fontSize: 13, fontFamily: 'Inter_400Regular', lineHeight: 19 }, disclaimer: { fontSize: 11, fontFamily: 'Inter_400Regular', lineHeight: 16, marginTop: 4 }, error: { fontSize: 14, fontFamily: 'Inter_500Medium' },
});