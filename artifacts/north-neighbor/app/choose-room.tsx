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
import { useAppContext } from '@/context/AppContext';
import { customerChangeCategoriesForRoom, type CustomerChangeCategoryId } from '@/lib/customerCatalog';

/** Room types accepted by the restyle API (keep in sync with the API enum). */
const ROOM_TYPES: { id: string; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { id: 'living-room', label: 'Living Room', icon: 'tv-outline' },
  { id: 'kitchen', label: 'Kitchen', icon: 'restaurant-outline' },
  { id: 'dining-room', label: 'Dining Room', icon: 'wine-outline' },
  { id: 'bedroom', label: 'Bedroom', icon: 'bed-outline' },
  { id: 'bathroom', label: 'Bathroom', icon: 'water-outline' },
  { id: 'home-office', label: 'Home Office', icon: 'laptop-outline' },
  { id: 'entryway', label: 'Entryway', icon: 'enter-outline' },
  { id: 'outdoor', label: 'Outdoor', icon: 'leaf-outline' },
];

export default function ChooseRoomScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setRoomType } = useAppContext();
  const [selected, setSelected] = useState<string | null>('living-room');
  const [keepCategories, setKeepCategories] = useState<CustomerChangeCategoryId[]>([]);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const handleSelect = (id: string) => {
    setSelected(id);
    setKeepCategories([]);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const handleContinue = () => {
    if (!selected) return;
    setRoomType(selected);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    router.push({ pathname: '/redesign', params: { roomType: selected, keep: keepCategories.join(',') } } as never);
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>What Room Is This?</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={ss.scroll} showsVerticalScrollIndicator={false}>
        <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
          Pick the room type, then optionally keep anything that should stay exactly as it is.
        </Text>

        {/* Progress dots */}
        <View style={ss.progressRow}>
          {[0, 1, 2].map(i => (
            <View
              key={i}
              style={[ss.dot, { backgroundColor: i <= 1 ? colors.primary : colors.border }]}
            />
          ))}
        </View>

        {/* Room type grid */}
        <View style={ss.grid}>
          {ROOM_TYPES.map(room => {
            const isSelected = selected === room.id;
            return (
              <Pressable
                key={room.id}
                onPress={() => handleSelect(room.id)}
                style={({ pressed }) => [
                  ss.roomCard,
                  {
                    backgroundColor: isSelected ? colors.secondary : colors.card,
                    borderColor: isSelected ? colors.primary : colors.border,
                    borderRadius: colors.radius,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View
                  style={[
                    ss.roomIcon,
                    { backgroundColor: isSelected ? colors.primary : colors.muted },
                  ]}
                >
                  <Ionicons
                    name={room.icon}
                    size={22}
                    color={isSelected ? '#fff' : colors.mutedForeground}
                  />
                </View>
                <Text
                  style={[
                    ss.roomLabel,
                    { color: isSelected ? colors.primary : colors.foreground },
                  ]}
                >
                  {room.label}
                </Text>
                {isSelected && (
                  <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                )}
              </Pressable>
            );
          })}
        </View>

        {selected && (
          <View style={{ marginTop: 22 }}>
            <Text style={[ss.headerTitle, { color: colors.foreground, marginBottom: 8 }]}>Keep anything?</Text>
            <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
              Nothing is selected by default, so the movable pieces get restyled.
            </Text>
            {customerChangeCategoriesForRoom(selected).categories.map(category => {
              const checked = keepCategories.includes(category.id);
              return (
                <Pressable
                  key={category.id}
                  onPress={() => setKeepCategories(current => checked ? current.filter(id => id !== category.id) : [...current, category.id])}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}
                >
                  <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={22} color={colors.primary} />
                  <Text style={{ color: colors.foreground, fontFamily: 'Inter_400Regular' }}>{category.label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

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
            Redesign my room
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
    gap: 10,
  },
  roomCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  roomIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomLabel: {
    flex: 1,
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.2,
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
