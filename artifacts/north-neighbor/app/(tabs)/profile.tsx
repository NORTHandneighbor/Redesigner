import React, { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Image,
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
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { useAppContext } from '@/context/AppContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { getGetMeQueryKey, requestUploadUrl, resendEmailVerification, useSetProfilePhoto, useUpdateMe } from '@workspace/api-client-react';

const PHOTO_SOURCE_KEY = '@north_neighbor/last_photo_source';
type PhotoSource = 'library' | 'camera';

const PHOTO_SOURCE_LABELS: Record<PhotoSource | 'ask', string> = {
  camera: 'Camera',
  library: 'Photo Library',
  ask: 'Always ask',
};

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
  const { user, logout, updateUser } = useAuth();
  const { projects } = useAppContext();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);
  const [isEditingEmail, setIsEditingEmail] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [isSavingEmail, setIsSavingEmail] = useState(false);
  const [isResendingEmail, setIsResendingEmail] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0); // seconds remaining
  const cooldownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [photoSourcePref, setPhotoSourcePref] = useState<PhotoSource | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(PHOTO_SOURCE_KEY).then(val => {
      if (val === 'library' || val === 'camera') setPhotoSourcePref(val);
    });
    return () => {
      if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    };
  }, []);

  const queryClient = useQueryClient();
  const { mutateAsync: setProfilePhotoApi } = useSetProfilePhoto();
  const { mutateAsync: updateMeApi } = useUpdateMe();

  const displayName = user?.displayName ?? '';
  const email = user?.email ?? '';
  const pendingEmail = user?.pendingEmail ?? null;
  const profilePhotoUrl = user?.profilePhotoKey
    ? buildStorageUrl(user.profilePhotoKey)
    : null;

  const handleSignOut = () => {
    if (Platform.OS === 'web') {
      logout().then(() => (router as any).replace('/'));
      return;
    }
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          await logout();
          (router as any).replace('/');
        },
      },
    ]);
  };

  const startEditingName = () => {
    setNameInput(displayName);
    setIsEditingName(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const cancelEditingName = () => {
    setIsEditingName(false);
    setNameInput('');
  };

  const startEditingEmail = () => {
    setEmailInput(email);
    setIsEditingEmail(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const cancelEditingEmail = () => {
    setIsEditingEmail(false);
    setEmailInput('');
  };

  const changePhotoSource = () => {
    const options = ['Cancel', 'Camera', 'Photo Library', 'Always ask'];
    const applyChoice = (idx: number) => {
      if (idx === 0) return; // cancel
      const next: PhotoSource | null =
        idx === 1 ? 'camera' : idx === 2 ? 'library' : null;
      setPhotoSourcePref(next);
      if (next) {
        AsyncStorage.setItem(PHOTO_SOURCE_KEY, next);
      } else {
        AsyncStorage.removeItem(PHOTO_SOURCE_KEY);
      }
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      // Sync to server in the background so the preference follows the user
      // across devices. Fire-and-forget — a transient failure is acceptable
      // since the local AsyncStorage value is the source of truth at runtime.
      if (user) {
        updateMeApi({ data: { photoSourceDefault: next } }).catch(err => {
          console.warn('[profile] Failed to sync photo source pref to server:', err);
        });
      }
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options, cancelButtonIndex: 0, title: 'Default photo source' },
        applyChoice,
      );
    } else {
      Alert.alert('Default photo source', undefined, [
        { text: 'Camera', onPress: () => applyChoice(1) },
        { text: 'Photo Library', onPress: () => applyChoice(2) },
        { text: 'Always ask', onPress: () => applyChoice(3) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  const RESEND_COOLDOWN_SECS = 60;

  const startCooldown = (seconds: number) => {
    if (cooldownTimerRef.current) clearInterval(cooldownTimerRef.current);
    setResendCooldown(seconds);
    cooldownTimerRef.current = setInterval(() => {
      setResendCooldown(prev => {
        if (prev <= 1) {
          clearInterval(cooldownTimerRef.current!);
          cooldownTimerRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handleResendVerification = async () => {
    if (isResendingEmail || resendCooldown > 0) return;
    setIsResendingEmail(true);
    setResendSuccess(false);
    try {
      await resendEmailVerification();
      setResendSuccess(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      startCooldown(RESEND_COOLDOWN_SECS);
      // Clear the success indicator after 4 seconds
      setTimeout(() => setResendSuccess(false), 4000);
    } catch (err: any) {
      console.error('Failed to resend verification email:', err);
      // If the server tells us how long to wait, start a client-side cooldown too
      const retryAfter = err?.response?.data?.retryAfter ?? err?.response?.headers?.['retry-after'];
      if (err?.response?.status === 429 && retryAfter) {
        startCooldown(Number(retryAfter));
        Alert.alert('Please wait', `You can resend again in ${retryAfter} seconds.`);
      } else {
        Alert.alert('Could not resend', 'Failed to resend the verification email. Please try again.');
      }
    } finally {
      setIsResendingEmail(false);
    }
  };

  const saveEmail = async () => {
    const trimmed = emailInput.trim().toLowerCase();
    if (!trimmed) {
      Alert.alert('Invalid email', 'Email address cannot be empty.');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(trimmed)) {
      Alert.alert('Invalid email', 'Please enter a valid email address.');
      return;
    }
    if (trimmed === email.toLowerCase()) {
      setIsEditingEmail(false);
      return;
    }
    setIsSavingEmail(true);
    try {
      const updated = await updateMeApi({ data: { email: trimmed } });
      // Email change is now pending verification — update local state with pendingEmail
      updateUser({ pendingEmail: updated.pendingEmail ?? trimmed });
      queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      setIsEditingEmail(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(
        'Check your inbox',
        `A verification link has been sent to ${trimmed}. Tap it to confirm your new email address.`,
      );
    } catch (err: any) {
      console.error('Failed to update email:', err);
      const msg =
        err?.response?.status === 409
          ? 'That email address is already in use by another account.'
          : 'Could not update your email address. Please try again.';
      Alert.alert('Save failed', msg);
    } finally {
      setIsSavingEmail(false);
    }
  };

  const saveDisplayName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      Alert.alert('Invalid name', 'Display name cannot be empty.');
      return;
    }
    if (trimmed === displayName) {
      setIsEditingName(false);
      return;
    }
    setIsSavingName(true);
    try {
      const updated = await updateMeApi({ data: { displayName: trimmed } });
      updateUser({ displayName: updated.displayName });
      queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      setIsEditingName(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.error('Failed to update display name:', err);
      Alert.alert('Save failed', 'Could not update your display name. Please try again.');
    } finally {
      setIsSavingName(false);
    }
  };

  const pickAndUploadPhoto = async () => {
    if (!user) return;

    // Request permissions
    if (Platform.OS !== 'web') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission needed', 'Please allow access to your photo library to set a profile photo.');
        return;
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      allowsEditing: true,
      aspect: [1, 1],
    });

    if (result.canceled || !result.assets[0]) return;

    const imageUri = result.assets[0].uri;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsUploadingPhoto(true);

    try {
      // Step 1: get presigned upload URL
      const { uploadURL, objectPath } = await requestUploadUrl({
        name: 'profile-photo.jpg',
        size: 0,
        contentType: 'image/jpeg',
      });

      // Step 2: upload directly to GCS
      const fileResponse = await fetch(imageUri);
      const blob = await fileResponse.blob();
      const putResponse = await fetch(uploadURL, {
        method: 'PUT',
        body: blob,
        headers: { 'Content-Type': 'image/jpeg' },
      });
      if (!putResponse.ok) {
        throw new Error(`Upload failed: ${putResponse.status}`);
      }

      // Step 3: record as profile photo
      const updatedUser = await setProfilePhotoApi({ data: { storageKey: objectPath } });

      // Step 4: update local user state and invalidate cache so all screens reflect the new photo
      updateUser({ profilePhotoKey: updatedUser.profilePhotoKey ?? null });
      queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.error('Profile photo upload error:', err);
      Alert.alert(
        'Upload failed',
        'Could not update your profile photo. Please try again.',
      );
    } finally {
      setIsUploadingPhoto(false);
    }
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
          <Pressable
            onPress={user ? pickAndUploadPhoto : undefined}
            disabled={isUploadingPhoto}
            style={({ pressed }) => [ss.avatarWrapper, { opacity: pressed ? 0.8 : 1 }]}
          >
            {profilePhotoUrl ? (
              <Image
                source={{ uri: profilePhotoUrl }}
                style={[ss.avatarImage, { backgroundColor: colors.secondary }]}
              />
            ) : (
              <View style={[ss.avatar, { backgroundColor: colors.primary }]}>
                <Text style={ss.avatarText}>
                  {displayName ? displayName.charAt(0).toUpperCase() : 'N'}
                </Text>
              </View>
            )}

            {/* Camera badge overlay */}
            {user && (
              <View style={[ss.cameraBadge, { backgroundColor: colors.card, borderColor: colors.border }]}>
                {isUploadingPhoto ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="camera" size={14} color={colors.foreground} />
                )}
              </View>
            )}
          </Pressable>

          {/* Editable display name */}
          {isEditingName ? (
            <View style={ss.nameEditRow}>
              <TextInput
                style={[
                  ss.nameInput,
                  {
                    color: colors.foreground,
                    borderColor: colors.primary,
                    backgroundColor: colors.secondary,
                    borderRadius: colors.radius - 4,
                  },
                ]}
                value={nameInput}
                onChangeText={setNameInput}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={saveDisplayName}
                maxLength={80}
                selectTextOnFocus
              />
              <View style={ss.nameEditActions}>
                <Pressable
                  onPress={cancelEditingName}
                  style={[ss.nameActionBtn, { backgroundColor: colors.secondary, borderRadius: colors.radius - 4 }]}
                  disabled={isSavingName}
                >
                  <Text style={[ss.nameActionText, { color: colors.mutedForeground }]}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={saveDisplayName}
                  style={[ss.nameActionBtn, { backgroundColor: colors.primary, borderRadius: colors.radius - 4 }]}
                  disabled={isSavingName}
                >
                  {isSavingName ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[ss.nameActionText, { color: '#fff' }]}>Save</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : (
            <Pressable
              onPress={user ? startEditingName : undefined}
              style={({ pressed }) => [ss.nameRow, { opacity: pressed ? 0.7 : 1 }]}
            >
              <Text style={[ss.nameText, { color: colors.foreground }]}>
                {displayName || 'Your Name'}
              </Text>
              {user && (
                <Ionicons name="pencil-outline" size={14} color={colors.mutedForeground} style={ss.editIcon} />
              )}
            </Pressable>
          )}

          {/* Editable email */}
          {isEditingEmail ? (
            <View style={ss.nameEditRow}>
              <TextInput
                style={[
                  ss.nameInput,
                  {
                    color: colors.foreground,
                    borderColor: colors.primary,
                    backgroundColor: colors.secondary,
                    borderRadius: colors.radius - 4,
                  },
                ]}
                value={emailInput}
                onChangeText={setEmailInput}
                autoFocus
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={saveEmail}
                maxLength={254}
                selectTextOnFocus
              />
              <View style={ss.nameEditActions}>
                <Pressable
                  onPress={cancelEditingEmail}
                  style={[ss.nameActionBtn, { backgroundColor: colors.secondary, borderRadius: colors.radius - 4 }]}
                  disabled={isSavingEmail}
                >
                  <Text style={[ss.nameActionText, { color: colors.mutedForeground }]}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={saveEmail}
                  style={[ss.nameActionBtn, { backgroundColor: colors.primary, borderRadius: colors.radius - 4 }]}
                  disabled={isSavingEmail}
                >
                  {isSavingEmail ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[ss.nameActionText, { color: '#fff' }]}>Save</Text>
                  )}
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              <Pressable
                onPress={user && !pendingEmail ? startEditingEmail : undefined}
                style={({ pressed }) => [ss.emailRow, { opacity: pressed ? 0.7 : 1 }]}
              >
                <Text style={[ss.emailText, { color: colors.mutedForeground }]}>
                  {email}
                </Text>
                {user && !pendingEmail && (
                  <Ionicons name="pencil-outline" size={12} color={colors.mutedForeground} style={ss.editIcon} />
                )}
              </Pressable>
              {pendingEmail && (
                <View style={[ss.pendingEmailBanner, { backgroundColor: colors.secondary, borderRadius: colors.radius - 4 }]}>
                  <View style={ss.pendingEmailRow}>
                    <Ionicons name="mail-outline" size={13} color={colors.accent} />
                    <Text style={[ss.pendingEmailText, { color: colors.mutedForeground }]}>
                      Verify new email:{' '}
                      <Text style={{ color: colors.foreground }}>{pendingEmail}</Text>
                    </Text>
                  </View>
                  <Pressable
                    onPress={handleResendVerification}
                    disabled={isResendingEmail || resendCooldown > 0}
                    style={({ pressed }) => [
                      ss.resendBtn,
                      {
                        backgroundColor: resendSuccess ? colors.accent + '22' : colors.card,
                        borderColor: resendSuccess ? colors.accent : colors.border,
                        borderRadius: colors.radius - 6,
                        opacity: (isResendingEmail || resendCooldown > 0) ? 0.5 : pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    {isResendingEmail ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : resendSuccess ? (
                      <>
                        <Ionicons name="checkmark-circle-outline" size={13} color={colors.accent} />
                        <Text style={[ss.resendBtnText, { color: colors.accent }]}>Sent!</Text>
                      </>
                    ) : resendCooldown > 0 ? (
                      <>
                        <Ionicons name="time-outline" size={13} color={colors.mutedForeground} />
                        <Text style={[ss.resendBtnText, { color: colors.mutedForeground }]}>Resend in {resendCooldown}s</Text>
                      </>
                    ) : (
                      <>
                        <Ionicons name="refresh-outline" size={13} color={colors.mutedForeground} />
                        <Text style={[ss.resendBtnText, { color: colors.mutedForeground }]}>Resend email</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              )}
            </>
          )}
          <Text style={[ss.statText, { color: colors.mutedForeground }]}>
            {projects.length} project{projects.length !== 1 ? 's' : ''}
          </Text>
        </View>

        {/* Style preferences */}
        <Text style={[ss.sectionLabel, { color: colors.foreground }]}>MY STYLE</Text>
        <View style={ss.styleGrid}>
          {STYLE_PREFS.map(s => (
            <Pressable
              key={s}
              onPress={() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)}
              style={[
                ss.styleChip,
                {
                  backgroundColor: colors.secondary,
                  borderRadius: colors.radius - 2,
                },
              ]}
            >
              <Text style={[ss.styleChipText, { color: colors.foreground }]}>{s}</Text>
            </Pressable>
          ))}
        </View>

        {/* Settings */}
        <Text style={[ss.sectionLabel, { color: colors.foreground }]}>SETTINGS</Text>
        <View style={[ss.settingsCard, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Pressable
            onPress={changePhotoSource}
            style={({ pressed }) => [
              ss.settingRow,
              { borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <View style={[ss.settingIcon, { backgroundColor: colors.secondary }]}>
              <Ionicons name="camera-outline" size={18} color={colors.accent} />
            </View>
            <Text style={[ss.settingLabel, { color: colors.foreground }]}>Default photo source</Text>
            <Text style={[ss.settingValue, { color: colors.mutedForeground }]}>
              {PHOTO_SOURCE_LABELS[photoSourcePref ?? 'ask']}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
          </Pressable>
          <SettingRow icon="notifications-outline" label="Notifications" />
          <SettingRow icon="lock-closed-outline" label="Privacy" />
          <SettingRow icon="help-circle-outline" label="Help & Support" />
          <SettingRow icon="star-outline" label="Rate the App" />
        </View>

        <Pressable style={ss.signOut} onPress={handleSignOut}>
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
    gap: 6,
    marginBottom: 28,
    borderWidth: 1,
  },
  avatarWrapper: {
    position: 'relative',
    marginBottom: 4,
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: {
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  avatarText: {
    color: '#fff',
    fontSize: 32,
    fontFamily: 'Inter_600SemiBold',
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nameText: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
  },
  editIcon: {
    marginTop: 2,
  },
  pendingEmailBanner: {
    flexDirection: 'column',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 2,
  },
  pendingEmailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pendingEmailText: {
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
    flexShrink: 1,
  },
  resendBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    alignSelf: 'flex-start',
    minWidth: 110,
    minHeight: 30,
  },
  resendBtnText: {
    fontSize: 12,
    fontFamily: 'Inter_500Medium',
  },
  nameEditRow: {
    width: '100%',
    alignItems: 'center',
    gap: 10,
  },
  nameInput: {
    width: '100%',
    fontSize: 17,
    fontFamily: 'Inter_500Medium',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1.5,
    textAlign: 'center',
  },
  nameEditActions: {
    flexDirection: 'row',
    gap: 8,
  },
  nameActionBtn: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    minWidth: 80,
    alignItems: 'center',
  },
  nameActionText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
  emailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  emailText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  statText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    marginTop: 4,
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
  settingValue: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    marginRight: 4,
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
