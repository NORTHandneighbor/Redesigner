import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import type { RoomDimensions } from '@/context/AppContext';
import { useColors } from '@/hooks/useColors';

type RequiredMeasurement = 'widthFt' | 'lengthFt' | 'ceilingHeightFt';
type Entry = { feet: string; inches: string };

const fields: Array<{ key: RequiredMeasurement; label: string }> = [
  { key: 'widthFt', label: 'Room width' },
  { key: 'lengthFt', label: 'Room length' },
  { key: 'ceilingHeightFt', label: 'Ceiling height' },
];

function split(value?: number): Entry {
  if (!value || !Number.isFinite(value)) return { feet: '', inches: '' };
  const totalInches = value * 12;
  const feet = Math.floor(totalInches / 12);
  const inches = Math.round((totalInches - feet * 12) * 10) / 10;
  return { feet: String(feet), inches: inches ? String(inches) : '' };
}

export function MeasurementPauseModal({
  visible,
  initialDimensions,
  saving,
  onCancel,
  onSave,
}: {
  visible: boolean;
  initialDimensions?: RoomDimensions | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (dimensions: RoomDimensions) => Promise<void>;
}) {
  const colors = useColors();
  const [entries, setEntries] = useState<Record<RequiredMeasurement, Entry>>(() => ({
    widthFt: split(initialDimensions?.widthFt),
    lengthFt: split(initialDimensions?.lengthFt),
    ceilingHeightFt: split(initialDimensions?.ceilingHeightFt),
  }));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setEntries({
      widthFt: split(initialDimensions?.widthFt),
      lengthFt: split(initialDimensions?.lengthFt),
      ceilingHeightFt: split(initialDimensions?.ceilingHeightFt),
    });
    setError(null);
  }, [visible, initialDimensions]);

  const update = (key: RequiredMeasurement, part: keyof Entry, value: string) => {
    setEntries(previous => ({ ...previous, [key]: { ...previous[key], [part]: value } }));
    setError(null);
  };

  const submit = async () => {
    const dimensions: RoomDimensions = {
      doorWidthIn: initialDimensions?.doorWidthIn,
      windowWidthIn: initialDimensions?.windowWidthIn,
      closetOpeningWidthIn: initialDimensions?.closetOpeningWidthIn,
    };
    for (const field of fields) {
      const entry = entries[field.key];
      if (!entry.feet.trim() && !entry.inches.trim()) {
        setError(`${field.label} is required to continue safely.`);
        return;
      }
      const feet = entry.feet.trim() ? Number(entry.feet) : 0;
      const inches = entry.inches.trim() ? Number(entry.inches) : 0;
      if (!Number.isFinite(feet) || !Number.isFinite(inches) || feet < 0 || inches < 0 || inches >= 12) {
        setError('Enter non-negative feet and inches from 0 to 11.9.');
        return;
      }
      const value = feet + inches / 12;
      const minimum = field.key === 'ceilingHeightFt' ? 4 : 1;
      const maximum = field.key === 'ceilingHeightFt' ? 50 : 200;
      if (value < minimum || value > maximum) {
        setError(`${field.label} must be between ${minimum} and ${maximum} feet.`);
        return;
      }
      dimensions[field.key] = value;
    }
    await onSave(dimensions);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <KeyboardAwareScrollViewCompat contentContainerStyle={styles.content} bottomOffset={24}>
            <Text style={[styles.title, { color: colors.foreground }]}>Measurements needed</Text>
            <Text style={[styles.description, { color: colors.mutedForeground }]}>
              The redesign is paused because the room scale could not be confirmed. Add these three measurements to resume the same design safely.
            </Text>
            {fields.map(field => (
              <View key={field.key} style={styles.field}>
                <Text style={[styles.label, { color: colors.foreground }]}>{field.label}</Text>
                <View style={styles.inputRow}>
                  <TextInput
                    value={entries[field.key].feet}
                    onChangeText={value => update(field.key, 'feet', value)}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={colors.mutedForeground}
                    accessibilityLabel={`${field.label} feet`}
                    style={[styles.input, { color: colors.foreground, borderColor: colors.border, borderRadius: colors.radius }]}
                  />
                  <Text style={[styles.unit, { color: colors.mutedForeground }]}>ft</Text>
                  <TextInput
                    value={entries[field.key].inches}
                    onChangeText={value => update(field.key, 'inches', value)}
                    keyboardType="decimal-pad"
                    placeholder="0"
                    placeholderTextColor={colors.mutedForeground}
                    accessibilityLabel={`${field.label} inches`}
                    style={[styles.input, { color: colors.foreground, borderColor: colors.border, borderRadius: colors.radius }]}
                  />
                  <Text style={[styles.unit, { color: colors.mutedForeground }]}>in</Text>
                </View>
              </View>
            ))}
            {error && <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>}
            <Pressable
              disabled={saving}
              onPress={submit}
              style={({ pressed }) => [
                styles.primary,
                { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: saving || pressed ? 0.65 : 1 },
              ]}
            >
              {saving
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={styles.primaryText}>SAVE MEASUREMENTS &amp; CONTINUE</Text>}
            </Pressable>
            <Pressable disabled={saving} onPress={onCancel} style={styles.cancel}>
              <Text style={[styles.cancelText, { color: colors.mutedForeground }]}>CANCEL</Text>
            </Pressable>
          </KeyboardAwareScrollViewCompat>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.62)', justifyContent: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 430, maxHeight: '90%', alignSelf: 'center', borderWidth: 1, overflow: 'hidden' },
  content: { padding: 22, gap: 14 },
  title: { fontSize: 24, fontFamily: 'CormorantGaramond_700Bold', textAlign: 'center' },
  description: { fontSize: 14, lineHeight: 20, fontFamily: 'Inter_400Regular', textAlign: 'center', marginBottom: 2 },
  field: { gap: 7 },
  label: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  input: { width: 72, height: 44, borderWidth: 1, paddingHorizontal: 10, fontSize: 16, fontFamily: 'Inter_400Regular' },
  unit: { fontSize: 13, fontFamily: 'Inter_500Medium', marginRight: 4 },
  error: { fontSize: 13, lineHeight: 18, fontFamily: 'Inter_500Medium' },
  primary: { minHeight: 50, alignItems: 'center', justifyContent: 'center', marginTop: 4, paddingHorizontal: 12 },
  primaryText: { color: '#fff', fontSize: 11, fontFamily: 'Inter_600SemiBold', letterSpacing: 1.2, textAlign: 'center' },
  cancel: { alignItems: 'center', paddingVertical: 8 },
  cancelText: { fontSize: 12, fontFamily: 'Inter_600SemiBold', letterSpacing: 1.4 },
});