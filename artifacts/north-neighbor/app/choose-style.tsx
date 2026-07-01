import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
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

export default function ChooseStyleScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setCurrentStyle } = useAppContext();
  const [selected, setSelected] = useState<string | null>(null);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const handleSelect = (id: string) => {
    setSelected(id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleContinue = () => {
    const style = STYLES.find(s => s.id === selected);
    if (!style) return;
    setCurrentStyle(style);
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
          {[0, 1, 2].map(i => (
            <View
              key={i}
              style={[
                ss.dot,
                { backgroundColor: i <= 1 ? colors.primary : colors.border },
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

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 120 }} />
      </ScrollView>

      {/* Continue */}
      <View style={[ss.footer, { paddingBottom: bottomPad + 20 }]}>
        <Pressable
          onPress={handleContinue}
          disabled={!selected}
          style={({ pressed }) => [
            ss.continueBtn,
            {
              backgroundColor: selected ? colors.primary : colors.muted,
              borderRadius: colors.radius,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Text style={[ss.continueBtnText, { color: selected ? '#fff' : colors.mutedForeground }]}>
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
