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
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';

const STYLE_PREFS = [
  'Classic',
  'Coastal',
  'Modern',
  'Transitional',
  'Warm Minimal',
  'Organic',
];

function SettingRow({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress?: () => void }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        ss.settingRow,
        { borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={[ss.settingIcon, { backgroundColor: colors.secondary }]}>
        <Ionicons name={icon} size={18} color={colors.accent} />
      </View>
      <Text style={[ss.settingLabel, { color: colors.foreground }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
    </Pressable>
  );
}

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { userName, setUserName, projects } = useAppContext();
  const [editing, setEditing] = useState(false);
  const [nameInput, setNameInput] = useState(userName);
  const [selectedStyles, setSelectedStyles] = useState<string[]>(['Warm Minimal']);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const handleSaveName = () => {
    if (nameInput.trim()) {
      setUserName(nameInput.trim());
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    setEditing(false);
  };

  const toggleStyle = (s: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setSelectedStyles(prev =>
      prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]
    );
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[ss.scroll, { paddingTop: topPad + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[ss.title, { color: colors.foreground }]}>Profile</Text>

        {/* Avatar + name */}
        <View style={[ss.profileCard, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <View style={[ss.avatar, { backgroundColor: colors.primary }]}>
            <Text style={ss.avatarText}>
              {userName ? userName.charAt(0).toUpperCase() : 'N'}
            </Text>
          </View>
          {editing ? (
            <View style={ss.nameEdit}>
              <TextInput
                style={[ss.nameInput, { color: colors.foreground, borderBottomColor: colors.primary }]}
                value={nameInput}
                onChangeText={setNameInput}
                placeholder="Your name"
                placeholderTextColor={colors.mutedForeground}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleSaveName}
              />
              <Pressable onPress={handleSaveName}>
                <Text style={[ss.saveText, { color: colors.primary }]}>Save</Text>
              </Pressable>
            </View>
          ) : (
            <View style={ss.nameRow}>
              <Text style={[ss.nameText, { color: colors.foreground }]}>
                {userName || 'Tap to add your name'}
              </Text>
              <Pressable onPress={() => { setNameInput(userName); setEditing(true); }}>
                <Ionicons name="pencil-outline" size={16} color={colors.mutedForeground} />
              </Pressable>
            </View>
          )}
          <Text style={[ss.statText, { color: colors.mutedForeground }]}>
            {projects.length} project{projects.length !== 1 ? 's' : ''}
          </Text>
        </View>

        {/* Style preferences */}
        <Text style={[ss.sectionLabel, { color: colors.foreground }]}>MY STYLE</Text>
        <View style={ss.styleGrid}>
          {STYLE_PREFS.map(s => {
            const active = selectedStyles.includes(s);
            return (
              <Pressable
                key={s}
                onPress={() => toggleStyle(s)}
                style={[
                  ss.styleChip,
                  {
                    backgroundColor: active ? colors.primary : colors.secondary,
                    borderRadius: colors.radius - 2,
                  },
                ]}
              >
                <Text
                  style={[
                    ss.styleChipText,
                    { color: active ? '#fff' : colors.foreground },
                  ]}
                >
                  {s}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Settings */}
        <Text style={[ss.sectionLabel, { color: colors.foreground }]}>SETTINGS</Text>
        <View style={[ss.settingsCard, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <SettingRow icon="notifications-outline" label="Notifications" />
          <SettingRow icon="lock-closed-outline" label="Privacy" />
          <SettingRow icon="help-circle-outline" label="Help & Support" />
          <SettingRow icon="star-outline" label="Rate the App" />
        </View>

        <Pressable style={ss.signOut}>
          <Text style={[ss.signOutText, { color: colors.destructive }]}>Sign Out</Text>
        </Pressable>

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
      </ScrollView>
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
  profileCard: {
    padding: 20,
    alignItems: 'center',
    gap: 10,
    marginBottom: 28,
    borderWidth: 1,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  avatarText: {
    color: '#fff',
    fontSize: 28,
    fontFamily: 'Inter_600SemiBold',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nameText: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
  },
  nameEdit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  nameInput: {
    fontSize: 18,
    fontFamily: 'Inter_500Medium',
    borderBottomWidth: 1.5,
    paddingBottom: 2,
    minWidth: 120,
  },
  saveText: {
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  statText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
    marginBottom: 12,
  },
  styleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 28,
  },
  styleChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  styleChipText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  settingsCard: {
    borderWidth: 1,
    marginBottom: 24,
    overflow: 'hidden',
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 14,
  },
  settingIcon: {
    width: 34,
    height: 34,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingLabel: {
    flex: 1,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  signOut: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  signOutText: {
    fontSize: 15,
    fontFamily: 'Inter_500Medium',
  },
});
