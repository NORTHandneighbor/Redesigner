import React, { useState, useEffect } from 'react';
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
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { requestUploadUrl, createHomeImage, getBaseUrl } from '@workspace/api-client-react';

const PHOTO_SOURCE_KEY = '@north_neighbor/last_photo_source';
type PhotoSource = 'library' | 'camera';

export default function UploadScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setCurrentRoomImage } = useAppContext();
  const { user } = useAuth();
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [imageAspectRatio, setImageAspectRatio] = useState(4 / 3);
  const [isUploading, setIsUploading] = useState(false);
  const [lastSource, setLastSource] = useState<PhotoSource | null>(null);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  useEffect(() => {
    AsyncStorage.getItem(PHOTO_SOURCE_KEY).then(val => {
      if (val === 'library' || val === 'camera') setLastSource(val);
    });
  }, []);

  const saveSource = (source: PhotoSource) => {
    setLastSource(source);
    AsyncStorage.setItem(PHOTO_SOURCE_KEY, source);
  };

  const selectImage = (asset: ImagePicker.ImagePickerAsset) => {
    setImageUri(asset.uri);
    if (asset.width > 0 && asset.height > 0) {
      setImageAspectRatio(asset.width / asset.height);
    }
  };

  const pickImage = async () => {
    if (Platform.OS === 'web') {
      // Keep the original composition; the room boundaries are needed for planning.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        allowsEditing: false,
      });
      if (!result.canceled && result.assets[0]) {
        selectImage(result.assets[0]);
      }
      return;
    }

    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        'Photo Library Access Needed',
        'Please allow access to your photo library in Settings to choose a photo.',
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
    });

    if (!result.canceled && result.assets[0]) {
      saveSource('library');
      selectImage(result.assets[0]);
    }
  };

  const openCamera = async () => {
    if (Platform.OS === 'web') {
      pickImage();
      return;
    }
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        'Camera Access Needed',
        'Please allow camera access in Settings to take a photo.',
      );
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 1 });
    if (!result.canceled && result.assets[0]) {
      saveSource('camera');
      selectImage(result.assets[0]);
    }
  };

  const showSourceSheet = () => {
    if (Platform.OS === 'web') {
      pickImage();
      return;
    }
    // If the user has a remembered preference, go straight to it
    if (lastSource === 'camera') {
      openCamera();
      return;
    }
    if (lastSource === 'library') {
      pickImage();
      return;
    }
    // No preference stored — show the picker sheet
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: ['Cancel', 'Take Photo', 'Choose from Library'],
          cancelButtonIndex: 0,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) openCamera();
          else if (buttonIndex === 2) pickImage();
        },
      );
    } else {
      Alert.alert('Add a Photo', undefined, [
        { text: 'Take Photo', onPress: openCamera },
        { text: 'Choose from Library', onPress: pickImage },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  const handleContinue = async () => {
    if (!imageUri) return;

    // Guest flow (no account): upload through the public studio endpoint so
    // the AI can still redesign the real photo. No DB record is created.
    if (!user) {
      setIsUploading(true);
      try {
        const form = new FormData();
        if (Platform.OS === 'web') {
          // Web: fetch the blob from the object/data URI
          const fileResponse = await fetch(imageUri);
          const blob = await fileResponse.blob();
          form.append('file', blob, 'room-photo.jpg');
        } else {
          // Native: append the RN file descriptor directly — some file://
          // and content:// URIs cannot be fetched as blobs.
          form.append('file', {
            uri: imageUri,
            name: 'room-photo.jpg',
            type: 'image/jpeg',
          } as unknown as Blob);
        }
        const base = getBaseUrl() ?? '';
        const res = await fetch(`${base}/api/image-gen/upload`, { method: 'POST', body: form });
        if (res.status === 429) {
          // Rate limited — surface the server's message and stay on this
          // screen; continuing would just fail again at the restyle step.
          const body = await res.json().catch(() => null) as { error?: string } | null;
          Alert.alert(
            'Slow down a moment',
            body?.error ?? 'Too many uploads — please wait a few minutes and try again.',
          );
          setIsUploading(false);
          return;
        }
        if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
        // generateToken is the expiry-enforced capability required for AI
        // generation; the plain token is only for viewing/shop-the-look.
        const data = (await res.json()) as { storageKey: string; token: string; generateToken: string };
        setCurrentRoomImage(imageUri, data.storageKey, null, data.generateToken);
      } catch (err) {
        console.error('Guest upload error:', err);
        // Fall back to local-only preview; designs will show placeholders
        setCurrentRoomImage(imageUri, null, null);
      } finally {
        setIsUploading(false);
      }
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      router.push('/choose-room');
      return;
    }

    setIsUploading(true);
    try {
      // Step 1: get presigned upload URL
      const { uploadURL, objectPath } = await requestUploadUrl({
        name: 'room-photo.jpg',
        size: 0,
        contentType: 'image/jpeg',
      });

      // Step 2: upload file directly to GCS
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

      // Step 3: record in DB
      const record = await createHomeImage({ storageKey: objectPath });

      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setCurrentRoomImage(imageUri, record.storageKey, record.id);
      router.push('/choose-room');
    } catch (err) {
      console.error('Upload error:', err);
      Alert.alert(
        'Upload failed',
        'Could not save your photo. You can still continue without saving.',
        [
          {
            text: 'Continue anyway',
            onPress: () => {
              setCurrentRoomImage(imageUri, null, null);
              router.push('/choose-room');
            },
          },
          { text: 'Try again', style: 'cancel' },
        ],
      );
    } finally {
      setIsUploading(false);
    }
  };

  const canContinue = !!imageUri && !isUploading;

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>Upload Your Space</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView
        style={ss.scrollView}
        contentContainerStyle={ss.body}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
          Take a photo of your room to get started
        </Text>
        <View style={[ss.redesignBrief, { backgroundColor: colors.secondary, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Ionicons name="sparkles-outline" size={18} color={colors.primary} />
          <Text style={[ss.redesignBriefText, { color: colors.foreground }]}>
            Your uploaded photo guides the redesign. We keep the room architecture and camera view, clear existing movable furniture and decor rather than preserving or matching them, and furnish only with catalog products that have usable references.
          </Text>
        </View>

        {/* Image area */}
        <Pressable
          onPress={showSourceSheet}
          disabled={isUploading}
          style={({ pressed }) => [
            ss.imageArea,
            imageUri
              ? Platform.OS === 'web'
                ? ss.webImageArea
                : { aspectRatio: imageAspectRatio }
              : ss.emptyImageArea,
            {
              backgroundColor: colors.secondary,
              borderColor: imageUri ? colors.primary : colors.border,
              borderRadius: colors.radius,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {imageUri ? (
            Platform.OS === 'web' ? (
              React.createElement('img', {
                src: imageUri,
                alt: 'Source room preview',
                style: {
                  display: 'block',
                  width: '100%',
                  height: 'auto',
                  objectFit: 'contain',
                },
              })
            ) : (
              <Image source={{ uri: imageUri }} style={ss.previewImage} resizeMode="contain" />
            )
          ) : (
            <View style={ss.placeholder}>
              <View style={[ss.cameraBtn, { backgroundColor: colors.card }]}>
                <Ionicons name="camera-outline" size={32} color={colors.primary} />
              </View>
              <Text style={[ss.placeholderText, { color: colors.mutedForeground }]}>
                Tap to choose a photo
              </Text>
            </View>
          )}
        </Pressable>

        {/* Source options */}
        <View style={ss.sourceRow}>
          <Pressable
            onPress={pickImage}
            disabled={isUploading}
            style={({ pressed }) => [
              ss.sourceBtn,
              {
                backgroundColor: lastSource === 'library' ? colors.primary + '18' : colors.card,
                borderColor: lastSource === 'library' ? colors.primary : colors.border,
                borderRadius: colors.radius,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons
              name="images-outline"
              size={20}
              color={lastSource === 'library' ? colors.primary : colors.foreground}
            />
            <Text
              style={[
                ss.sourceBtnText,
                { color: lastSource === 'library' ? colors.primary : colors.foreground },
              ]}
            >
              Photo Library
            </Text>
          </Pressable>
          <Pressable
            onPress={openCamera}
            disabled={isUploading}
            style={({ pressed }) => [
              ss.sourceBtn,
              {
                backgroundColor: lastSource === 'camera' ? colors.primary + '18' : colors.card,
                borderColor: lastSource === 'camera' ? colors.primary : colors.border,
                borderRadius: colors.radius,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons
              name="camera-outline"
              size={20}
              color={lastSource === 'camera' ? colors.primary : colors.foreground}
            />
            <Text
              style={[
                ss.sourceBtnText,
                { color: lastSource === 'camera' ? colors.primary : colors.foreground },
              ]}
            >
              Camera
            </Text>
          </Pressable>
        </View>

        <View style={ss.tips}>
          {['Include the whole room', 'Good natural lighting', 'Avoid clutter in frame'].map(tip => (
            <View key={tip} style={ss.tipRow}>
              <Ionicons name="checkmark-circle" size={14} color={colors.primary} />
              <Text style={[ss.tipText, { color: colors.mutedForeground }]}>{tip}</Text>
            </View>
          ))}
        </View>
      </ScrollView>

      {/* Continue button */}
      <View style={[ss.footer, { paddingBottom: bottomPad + 20 }]}>
        <Pressable
          onPress={handleContinue}
          disabled={!canContinue}
          style={({ pressed }) => [
            ss.continueBtn,
            {
              backgroundColor: canContinue ? colors.primary : colors.muted,
              borderRadius: colors.radius,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {isUploading ? (
            <>
              <ActivityIndicator size="small" color="#fff" />
              <Text style={[ss.continueBtnText, { color: '#fff' }]}>SAVING…</Text>
            </>
          ) : (
            <>
              <Text style={[ss.continueBtnText, { color: canContinue ? '#fff' : colors.mutedForeground }]}>
                CONTINUE
              </Text>
              <Ionicons name="arrow-forward" size={16} color={canContinue ? '#fff' : colors.mutedForeground} />
            </>
          )}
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
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: 17,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.2,
  },
  scrollView: {
    flex: 1,
  },
  body: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 16,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    lineHeight: 20,
  },
  redesignBrief: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    padding: 13,
  },
  redesignBriefText: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    lineHeight: 18,
  },
  imageArea: {
    width: '100%',
    maxWidth: 900,
    alignSelf: 'center',
    borderWidth: 1.5,
    overflow: 'hidden',
    borderStyle: 'dashed',
  },
  webImageArea: {
    overflow: 'visible',
  },
  emptyImageArea: {
    height: 240,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  cameraBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },
  placeholderText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  sourceRow: {
    flexDirection: 'row',
    gap: 10,
  },
  sourceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 8,
    borderWidth: 1,
  },
  sourceBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  tips: { gap: 8 },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tipText: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  continueBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    gap: 8,
  },
  continueBtnText: {
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
});
