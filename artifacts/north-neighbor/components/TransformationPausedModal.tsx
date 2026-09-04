import React from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';

export type ClearanceFailure = {
  cause: 'room-size' | 'too-many-items' | 'minimum-clearance' | 'wall-segment' | 'unknown';
  problemProducts: Array<{ id: string; name: string; reason: string; minimumFootprint?: { widthIn: number; depthIn: number } }>;
};

const explanation: Record<ClearanceFailure['cause'], string> = {
  'room-size': 'The room cannot safely accommodate the required product footprints.',
  'too-many-items': 'The selected product set cannot all fit while preserving safe paths.',
  'minimum-clearance': 'Required operating clearance or the main walking path could not be preserved.',
  'wall-segment': 'A required product could not be placed on a safe usable wall segment.',
  unknown: 'The layout could not be verified safely.',
};

export function TransformationPausedModal({ visible, failure, saving, onMeasurements, onRemove, onReduce, onCancel }: {
  visible: boolean; failure: ClearanceFailure | null; saving: boolean;
  onMeasurements: () => void; onRemove: () => void; onReduce: () => void; onCancel: () => void;
}) {
  const colors = useColors();
  if (!failure) return null;
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
    <View style={styles.overlay}><View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
      <Text style={[styles.title, { color: colors.foreground }]}>Transformation Paused</Text>
      <Text style={[styles.description, { color: colors.mutedForeground }]}>{explanation[failure.cause]}</Text>
      {failure.problemProducts.map(product => <View key={product.id} style={styles.product}>
        <Text style={[styles.productName, { color: colors.foreground }]}>{product.name}</Text>
        <Text style={[styles.reason, { color: colors.mutedForeground }]}>{product.reason}</Text>
        {product.minimumFootprint && <Text style={[styles.footprint, { color: colors.mutedForeground }]}>Minimum footprint: {product.minimumFootprint.widthIn}″ W × {product.minimumFootprint.depthIn}″ D</Text>}
      </View>)}
      <Action text="Edit Room Measurements" primary colors={colors} saving={saving} onPress={onMeasurements} />
      <Action text="Remove Problem Items" colors={colors} saving={saving} onPress={onRemove} />
      <Action text="Try With Fewer Products" colors={colors} saving={saving} onPress={onReduce} />
      <Pressable disabled={saving} onPress={onCancel} style={styles.cancel}><Text style={[styles.cancelText, { color: colors.mutedForeground }]}>Cancel</Text></Pressable>
    </View></View>
  </Modal>;
}
function Action({ text, primary, colors, saving, onPress }: { text: string; primary?: boolean; colors: ReturnType<typeof useColors>; saving: boolean; onPress: () => void }) {
  return <Pressable disabled={saving} onPress={onPress} style={[styles.action, { borderColor: colors.border, backgroundColor: primary ? colors.primary : colors.secondary, borderRadius: colors.radius, opacity: saving ? .6 : 1 }]}>
    {saving ? <ActivityIndicator size="small" color={primary ? '#fff' : colors.foreground} /> : <Text style={[styles.actionText, { color: primary ? '#fff' : colors.foreground }]}>{text}</Text>}
  </Pressable>;
}
const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,.62)', justifyContent: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 430, alignSelf: 'center', borderWidth: 1, padding: 22, gap: 10 },
  title: { fontSize: 25, fontFamily: 'CormorantGaramond_700Bold', textAlign: 'center' },
  description: { fontSize: 14, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'center', marginBottom: 4 },
  product: { gap: 3, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#999' },
  productName: { fontFamily: 'Inter_600SemiBold', fontSize: 14 }, reason: { fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 17 },
  footprint: { fontFamily: 'Inter_500Medium', fontSize: 12 }, action: { minHeight: 45, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  actionText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 }, cancel: { padding: 8, alignItems: 'center' }, cancelText: { fontFamily: 'Inter_600SemiBold', fontSize: 12 },
});