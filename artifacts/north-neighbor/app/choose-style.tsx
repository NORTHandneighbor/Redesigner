import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext, StyleOption } from '@/context/AppContext';
import { StyleCard } from '@/components/StyleCard';

const STYLES: StyleOption[] = [
  { id: 'classic', name: 'classic', label: 'Classic' },
  { id: 'coastal', name: 'coastal', label: 'Coastal' },
  { id: 'modern', name: 'modern', label: 'Modern' },
  { id: 'transitional', name: 'transitional', label: 'Transitional' },
  { id: 'warm-minimal', name: 'warm-minimal', label: 'Warm Minimal' },
  { id: 'organic', name: 'organic', label: 'Organic' },
];

// Map style id to image
const STYLE_IMAGES: Record<string, any> = {
  classic: require('../assets/images/style-classic.jpg'),
  coastal: require('../assets/images/style-coastal.jpg'),
  modern: require('../assets/images/style-modern.jpg'),
  transitional: require('../assets/images/hero-room.jpg'),
  'warm-minimal': require('../assets/images/design-concept.jpg'),
  organic: require('../assets/images/style-classic.jpg'),
};

/** Lighting moods — brightness/contrast only, never override the style. */
const MOODS: { id: string; label: string; hint: string }[] = [
  { id: 'light-timeless', label: 'Light + Timeless', hint: 'Bright and airy' },
  { id: 'warm-collected', label: 'Warm + Collected', hint: 'Balanced warmth' },
  { id: 'moody-cozy', label: 'Moody + Cozy', hint: 'Deep and intimate' },
];

/**
 * Bounds for optional room measurements (feet). Mirror the server's
 * validation in parseRoomDimensions so a valid form never gets a 400.
 */
const DIMENSION_BOUNDS = {
  widthFt: { min: 1, max: 200, label: 'Width' },
  lengthFt: { min: 1, max: 200, label: 'Length' },
  ceilingHeightFt: { min: 4, max: 50, label: 'Ceiling height' },
} as const;

type DimensionKey = keyof typeof DIMENSION_BOUNDS;

/**
 * Parse one measurement field. Empty string is valid (field is optional).
 * Returns { valid, value } where value is undefined for empty input.
 */
function parseDimensionField(key: DimensionKey, raw: string): { valid: boolean; value?: number } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: true };
  const num = Number(trimmed.replace(',', '.'));
  const { min, max } = DIMENSION_BOUNDS[key];
  if (!Number.isFinite(num) || num < min || num > max) return { valid: false };
  return { valid: true, value: num };
}

export default function ChooseStyleScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setCurrentStyle, setRoomDimensions, setMoodId } = useAppContext();
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedMood, setSelectedMood] = useState<string>('warm-collected');
  const [dims, setDims] = useState<Record<DimensionKey, string>>({
    widthFt: '',
    lengthFt: '',
    ceilingHeightFt: '',
  });
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const fieldStates = (Object.keys(DIMENSION_BOUNDS) as DimensionKey[]).map(key => ({
    key,
    ...parseDimensionField(key, dims[key]),
  }));
  const invalidFields = fieldStates.filter(f => !f.valid);
  const dimsValid = invalidFields.length === 0;

  const handleSelect = (id: string) => {
    setSelected(id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleDimChange = (key: DimensionKey, text: string) => {
    // Allow only digits, one decimal separator
    const cleaned = text.replace(/[^0-9.,]/g, '');
    setDims(prev => ({ ...prev, [key]: cleaned }));
  };

  const handleContinue = () => {
    const style = STYLES.find(s => s.id === selected);
    if (!style || !dimsValid) return;
    setCurrentStyle(style);

    // Store optional measurements (feet) so the AI scales furniture realistically
    const entered: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number } = {};
    for (const f of fieldStates) {
      if (f.value !== undefined) entered[f.key] = f.value;
    }
    setRoomDimensions(Object.keys(entered).length > 0 ? entered : null);
    setMoodId(selectedMood);

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push('/designs');
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>Choose Your Style</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView
        contentContainerStyle={ss.scroll}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>What speaks to you?</Text>

        {/* Progress dots */}
        <View style={ss.progressRow}>
          {[0, 1, 2, 3].map(i => (
            <View
              key={i}
              style={[
                ss.dot,
                { backgroundColor: i <= 2 ? colors.primary : colors.border },
              ]}
            />
          ))}
        </View>

        {/* Style grid */}
        <View style={ss.grid}>
          {STYLES.map(style => (
            <StyleCard
              key={style.id}
              style={style}
              image={STYLE_IMAGES[style.id]}
              selected={selected === style.id}
              onPress={() => handleSelect(style.id)}
            />
          ))}
        </View>

        {/* Lighting mood */}
        <View style={ss.dimsSection}>
          <Text style={[ss.dimsTitle, { color: colors.foreground }]}>Lighting mood</Text>
          <Text style={[ss.dimsSubtitle, { color: colors.mutedForeground }]}>
            Sets the light and atmosphere — your style stays the same
          </Text>
          <View style={ss.moodRow}>
            {MOODS.map(mood => {
              const active = selectedMood === mood.id;
              return (
                <Pressable
                  key={mood.id}
                  onPress={() => {
                    setSelectedMood(mood.id);
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  }}
                  style={[
                    ss.moodChip,
                    {
                      backgroundColor: active ? colors.primary : colors.card,
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text style={[ss.moodChipLabel, { color: active ? '#fff' : colors.foreground }]}>
                    {mood.label}
                  </Text>
                  <Text style={[ss.moodChipHint, { color: active ? 'rgba(255,255,255,0.8)' : colors.mutedForeground }]}>
                    {mood.hint}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Optional room measurements */}
        <View style={ss.dimsSection}>
          <Text style={[ss.dimsTitle, { color: colors.foreground }]}>Room measurements</Text>
          <Text style={[ss.dimsSubtitle, { color: colors.mutedForeground }]}>
            Optional — helps us size furniture realistically (in feet)
          </Text>
          <View style={ss.dimsRow}>
            {(Object.keys(DIMENSION_BOUNDS) as DimensionKey[]).map(key => {
              const state = fieldStates.find(f => f.key === key)!;
              return (
                <View key={key} style={ss.dimField}>
                  <Text style={[ss.dimLabel, { color: colors.mutedForeground }]}>
                    {DIMENSION_BOUNDS[key].label}
                  </Text>
                  <TextInput
                    value={dims[key]}
                    onChangeText={text => handleDimChange(key, text)}
                    keyboardType="decimal-pad"
                    inputMode="decimal"
                    placeholder="ft"
                    placeholderTextColor={colors.mutedForeground}
                    maxLength={6}
                    style={[
                      ss.dimInput,
                      {
                        color: colors.foreground,
                        backgroundColor: colors.card,
                        borderColor: state.valid ? colors.border : '#C0392B',
                      },
                    ]}
                  />
                </View>
              );
            })}
          </View>
          {!dimsValid && (
            <Text style={ss.dimError}>
              {invalidFields
                .map(f => {
                  const { label, min, max } = DIMENSION_BOUNDS[f.key];
                  return `${label} must be between ${min} and ${max} ft`;
                })
                .join('. ')}
            </Text>
          )}
        </View>

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 120 }} />
      </ScrollView>

      {/* Continue */}
      <View style={[ss.footer, { paddingBottom: bottomPad + 20 }]}>
        <Pressable
          onPress={handleContinue}
          disabled={!selected || !dimsValid}
          style={({ pressed }) => [
            ss.continueBtn,
            {
              backgroundColor: selected && dimsValid ? colors.primary : colors.muted,
              borderRadius: colors.radius,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Text style={[ss.continueBtnText, { color: selected && dimsValid ? '#fff' : colors.mutedForeground }]}>
            GENERATE MY DESIGNS
          </Text>
        </Pressable>
      </View>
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
  scroll: {
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    marginBottom: 12,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 20,
  },
  dot: {
    width: 24,
    height: 3,
    borderRadius: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 0,
  },
  dimsSection: {
    marginTop: 24,
  },
  dimsTitle: {
    fontSize: 16,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 0.2,
    marginBottom: 2,
  },
  dimsSubtitle: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginBottom: 12,
  },
  dimsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  moodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  moodChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  moodChipLabel: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  moodChipHint: {
    fontSize: 10,
    fontFamily: 'Inter_400Regular',
    marginTop: 2,
    textAlign: 'center',
  },
  dimField: {
    flex: 1,
  },
  dimLabel: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  dimInput: {
    height: 46,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  dimError: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    color: '#C0392B',
    marginTop: 8,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  continueBtn: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  continueBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
});
