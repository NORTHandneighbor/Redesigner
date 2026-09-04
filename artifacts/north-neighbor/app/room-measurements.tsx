import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { RoomDimensions, useAppContext } from '@/context/AppContext';
import { useColors } from '@/hooks/useColors';

type MeasurementKey = keyof RoomDimensions;
type FieldValues = Record<MeasurementKey, { feet: string; inches: string }>;

const fields: { key: MeasurementKey; label: string; detail: string }[] = [
  { key: 'widthFt', label: 'Room width', detail: 'Wall to wall' },
  { key: 'lengthFt', label: 'Room length / depth', detail: 'Wall to wall' },
  { key: 'ceilingHeightFt', label: 'Ceiling height', detail: 'Floor to ceiling' },
  { key: 'doorWidthIn', label: 'Door width', detail: 'Optional opening' },
  { key: 'windowWidthIn', label: 'Window width', detail: 'Optional opening' },
  { key: 'closetOpeningWidthIn', label: 'Closet opening width', detail: 'Optional opening' },
];

function splitMeasurement(value: number | undefined, storedInInches: boolean) {
  if (value === undefined || !Number.isFinite(value)) return { feet: '', inches: '' };
  const totalInches = storedInInches ? value : value * 12;
  const feet = Math.floor(totalInches / 12);
  const inches = Math.round((totalInches - feet * 12) * 10) / 10;
  return { feet: feet ? String(feet) : '', inches: inches ? String(inches) : '' };
}

function makeValues(dimensions: RoomDimensions | null | undefined): FieldValues {
  return fields.reduce((result, field) => {
    result[field.key] = splitMeasurement(dimensions?.[field.key], !field.key.endsWith('Ft'));
    return result;
  }, {} as FieldValues);
}

/** Converts paired ft/in fields into the API's feet or total-inches dimensions shape. */
export function toRoomDimensions(values: FieldValues): { dimensions: RoomDimensions | null; error: string | null } {
  const dimensions: RoomDimensions = {};
  for (const field of fields) {
    const { feet, inches } = values[field.key];
    if (!feet.trim() && !inches.trim()) continue;
    const ft = feet.trim() ? Number(feet) : 0;
    const inch = inches.trim() ? Number(inches) : 0;
    if (!Number.isFinite(ft) || !Number.isFinite(inch) || ft < 0 || inch < 0 || inch >= 12) {
      return { dimensions: null, error: 'Enter non-negative feet and inches from 0 to 11.9.' };
    }
    const totalInches = ft * 12 + inch;
    if (totalInches === 0) continue;
    const isRoomDimension = field.key.endsWith('Ft');
    const valueInFeet = totalInches / 12;
    if ((field.key === 'widthFt' || field.key === 'lengthFt') && (valueInFeet < 1 || valueInFeet > 200)) {
      return { dimensions: null, error: `${field.label} must be between 1 and 200 feet.` };
    }
    if (field.key === 'ceilingHeightFt' && (valueInFeet < 4 || valueInFeet > 50)) {
      return { dimensions: null, error: 'Ceiling height must be between 4 and 50 feet.' };
    }
    if (!isRoomDimension && (totalInches < 12 || totalInches > 144)) {
      return { dimensions: null, error: `${field.label} must be between 12 inches and 12 feet.` };
    }
    dimensions[field.key] = isRoomDimension ? valueInFeet : totalInches;
  }
  return { dimensions: Object.keys(dimensions).length ? dimensions : null, error: null };
}

export default function RoomMeasurementsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { projectId, returnToDesigns, refine } = useLocalSearchParams<{ projectId?: string; returnToDesigns?: string; refine?: string }>();
  const { currentProject, projects, setRoomDimensions, updateProjectRoomDimensions } = useAppContext();
  const existing = useMemo(() => projects.find(p => p.id === projectId), [projectId, projects]);
  const [values, setValues] = useState<FieldValues>(() => makeValues(existing?.roomDimensions ?? currentProject.roomDimensions));
  const [error, setError] = useState<string | null>(null);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const change = (key: MeasurementKey, part: 'feet' | 'inches', value: string) => {
    setValues(prev => ({ ...prev, [key]: { ...prev[key], [part]: value } }));
    setError(null);
  };
  const finish = (skip = false) => {
    if (skip) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      if (returnToDesigns === '1') router.back();
      else router.replace('/designs');
      return;
    }
    const result = toRoomDimensions(values);
    if (result.error) return setError(result.error);
    if (
      refine === '1' &&
      (!result.dimensions?.widthFt ||
        !result.dimensions.lengthFt ||
        !result.dimensions.ceilingHeightFt)
    ) {
      return setError('Add room width, room length, and ceiling height to refine this layout.');
    }
    setRoomDimensions(result.dimensions);
    if (projectId) updateProjectRoomDimensions(projectId, result.dimensions);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (returnToDesigns === '1' && refine === '1' && projectId) {
      router.replace({ pathname: '/designs', params: { projectId, refineMeasurements: '1' } });
    } else if (returnToDesigns === '1') router.back();
    else router.replace('/designs');
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} testID="measurements-back">
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>Room Measurements</Text>
        <View style={{ width: 24 }} />
      </View>
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={[ss.scroll, { paddingBottom: bottomPad + 152 }]}
        bottomOffset={76}
        keyboardDismissMode="interactive"
      >
        <View style={[ss.note, { backgroundColor: colors.secondary, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Ionicons name="resize-outline" size={22} color={colors.primary} />
          <View style={ss.noteCopy}>
            <Text style={[ss.noteTitle, { color: colors.foreground }]}>Optional — add measurements anytime for a more precise furniture fit.</Text>
            <Text style={[ss.noteText, { color: colors.mutedForeground }]}>
              Add only what you know. You can continue without measurements.
            </Text>
          </View>
        </View>
        <Text style={[ss.sectionTitle, { color: colors.foreground }]}>Room</Text>
        {fields.slice(0, 3).map(field => <MeasurementField key={field.key} field={field} value={values[field.key]} onChange={change} colors={colors} />)}
        <Text style={[ss.sectionTitle, { color: colors.foreground }]}>Openings</Text>
        <Text style={[ss.sectionDetail, { color: colors.mutedForeground }]}>Optional — add any doors, windows, or closet openings in view.</Text>
        {fields.slice(3).map(field => <MeasurementField key={field.key} field={field} value={values[field.key]} onChange={change} colors={colors} />)}
        {error && <Text style={[ss.error, { color: colors.destructive }]}>{error}</Text>}
      </KeyboardAwareScrollViewCompat>
      <View style={[ss.footer, { backgroundColor: colors.background, paddingBottom: bottomPad + 16 }]}>
        <Pressable testID="measurements-continue" onPress={() => finish()} style={({ pressed }) => [ss.primaryBtn, { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? .85 : 1 }]}>
          <Text style={ss.primaryText}>CONTINUE TO REDESIGN</Text>
        </Pressable>
        <Pressable testID="measurements-skip" onPress={() => finish(true)} style={ss.skipBtn}>
          <Text style={[ss.skipText, { color: colors.mutedForeground }]}>SKIP FOR NOW</Text>
        </Pressable>
      </View>
    </View>
  );
}

function MeasurementField({ field, value, onChange, colors }: { field: typeof fields[number]; value: FieldValues[MeasurementKey]; onChange: (key: MeasurementKey, part: 'feet' | 'inches', value: string) => void; colors: ReturnType<typeof useColors> }) {
  return <View style={[ss.field, { borderColor: colors.border, borderRadius: colors.radius }]}>
    <View style={ss.fieldHeading}><Text style={[ss.fieldLabel, { color: colors.foreground }]}>{field.label}</Text><Text style={[ss.fieldDetail, { color: colors.mutedForeground }]}>{field.detail}</Text></View>
    <View style={ss.controls}>
      <TextInput value={value.feet} onChangeText={text => onChange(field.key, 'feet', text)} placeholder="0" placeholderTextColor={colors.mutedForeground} keyboardType="decimal-pad" accessibilityLabel={`${field.label} feet`} style={[ss.input, { color: colors.foreground, borderColor: colors.border, borderRadius: colors.radius }]} />
      <Text style={[ss.unit, { color: colors.mutedForeground }]}>ft</Text>
      <TextInput value={value.inches} onChangeText={text => onChange(field.key, 'inches', text)} placeholder="0" placeholderTextColor={colors.mutedForeground} keyboardType="decimal-pad" accessibilityLabel={`${field.label} inches`} style={[ss.input, { color: colors.foreground, borderColor: colors.border, borderRadius: colors.radius }]} />
      <Text style={[ss.unit, { color: colors.mutedForeground }]}>in</Text>
    </View>
  </View>;
}

const ss = StyleSheet.create({
  container: { flex: 1 }, header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 10 },
  headerTitle: { fontSize: 18, fontFamily: 'CormorantGaramond_700Bold', letterSpacing: .2 }, scroll: { paddingHorizontal: 20, paddingTop: 10, gap: 10 },
  note: { flexDirection: 'row', gap: 12, borderWidth: 1, padding: 14, marginBottom: 10 }, noteCopy: { flex: 1, gap: 3 },
  noteTitle: { fontSize: 15, fontFamily: 'Inter_600SemiBold' }, noteText: { fontSize: 13, lineHeight: 19, fontFamily: 'Inter_400Regular' },
  sectionTitle: { fontSize: 20, fontFamily: 'CormorantGaramond_700Bold', marginTop: 8 }, sectionDetail: { fontSize: 13, fontFamily: 'Inter_400Regular', marginBottom: 2 },
  field: { borderWidth: 1, padding: 13, gap: 11 }, fieldHeading: { gap: 2 }, fieldLabel: { fontSize: 14, fontFamily: 'Inter_600SemiBold' }, fieldDetail: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 7 }, input: { width: 66, height: 43, borderWidth: 1, paddingHorizontal: 10, fontSize: 16, fontFamily: 'Inter_400Regular' }, unit: { fontSize: 13, fontFamily: 'Inter_500Medium', marginRight: 3 },
  error: { fontSize: 13, fontFamily: 'Inter_500Medium', marginTop: 4 }, footer: { paddingHorizontal: 20, paddingTop: 12 }, primaryBtn: { alignItems: 'center', paddingVertical: 16 },
  primaryText: { color: '#fff', fontSize: 12, fontFamily: 'Inter_600SemiBold', letterSpacing: 1.5 }, skipBtn: { alignItems: 'center', paddingVertical: 13 }, skipText: { fontSize: 13, fontFamily: 'Inter_500Medium' },
});