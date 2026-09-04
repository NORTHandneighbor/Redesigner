import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  ImageSourcePropType,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ViewShot from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { ImageVariant } from '@/context/AppContext';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const IMAGE_H = SCREEN_H * 0.6;

interface VariantCompareModalProps {
  visible: boolean;
  onClose: () => void;
  variant: ImageVariant | null;
  /** Image source for the "before" (original room photo) side. */
  beforeSource: ImageSourcePropType;
  /** Image source for the "after" (restyled variant) side. */
  afterSource: ImageSourcePropType;
  /** Called when the user taps "Shop This Look". Only rendered when provided. */
  onShop?: () => void;
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return iso;
  }
}

export function VariantCompareModal({
  visible,
  onClose,
  variant,
  beforeSource,
  afterSource,
  onShop,
}: VariantCompareModalProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [sliderX, setSliderX] = useState(SCREEN_W / 2);
  const sliderXRef = useRef(SCREEN_W / 2);
  const lastXRef = useRef(SCREEN_W / 2);
  const [afterLoading, setAfterLoading] = useState(true);
  const [beforeLoading, setBeforeLoading] = useState(true);
  const [isSharing, setIsSharing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const viewShotRef = useRef<ViewShot>(null);
  const afterShotRef = useRef<ViewShot>(null);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        lastXRef.current = sliderXRef.current;
      },
      onPanResponderMove: (_, gs) => {
        const next = Math.max(4, Math.min(SCREEN_W - 4, lastXRef.current + gs.dx));
        sliderXRef.current = next;
        setSliderX(next);
      },
      onPanResponderRelease: () => {
        lastXRef.current = sliderXRef.current;
      },
    })
  ).current;

  const reset = useCallback(() => {
    const mid = SCREEN_W / 2;
    sliderXRef.current = mid;
    lastXRef.current = mid;
    setSliderX(mid);
    setAfterLoading(true);
    setBeforeLoading(true);
  }, []);

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleShare = async () => {
    if (!viewShotRef.current || isSharing) return;
    try {
      setIsSharing(true);
      const uri = await viewShotRef.current.capture?.();
      if (!uri) throw new Error('Capture returned no image');
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('Sharing not available', 'Your device does not support sharing.');
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: 'image/png',
        dialogTitle: `${variant?.label ?? 'Room variant'} — before & after`,
      });
    } catch (err) {
      console.warn('Share failed:', err);
      Alert.alert('Could not share', 'Something went wrong capturing the comparison.');
    } finally {
      setIsSharing(false);
    }
  };

  const handleSave = async () => {
    if (!afterShotRef.current || isSaving || Platform.OS === 'web') return;
    try {
      setIsSaving(true);
      // Dynamic import keeps the native module off the web bundle entirely
      const MediaLibrary = await import('expo-media-library');
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission required',
          'Allow access to your photo library to save images.',
        );
        return;
      }
      const uri = await afterShotRef.current.capture?.();
      if (!uri) throw new Error('Capture returned no image');
      await MediaLibrary.saveToLibraryAsync(uri);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      console.warn('Save failed:', err);
      Alert.alert('Could not save', 'Something went wrong saving the redesign JPEG.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!variant) return null;

  const beforePct = Math.round((sliderX / SCREEN_W) * 100);
  // Renders awaiting human review (or rejected) must not be saved or shared.
  // Variants without a reviewStatus predate the review gate and stay allowed.
  const isApproved = variant.reviewStatus === undefined || variant.reviewStatus === 'approved';
  const canShare = Platform.OS !== 'web' && isApproved;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={[ss.root, { backgroundColor: '#0a0a0a' }]}>
        {/* Header */}
        <View style={[ss.header, { paddingTop: insets.top + 12 }]}>
          <View style={ss.headerMeta}>
            <Text style={ss.variantLabel} numberOfLines={1}>
              {variant.label ?? 'Saved Variant'}
            </Text>
            <Text style={ss.variantDate}>{formatDate(variant.createdAt)}</Text>
          </View>
          <View style={ss.headerActions}>
            {canShare && (
              <Pressable
                onPress={handleSave}
                hitSlop={14}
                style={ss.actionBtn}
                disabled={isSaving || isSharing}
                accessibilityLabel="Save redesign as JPEG"
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="rgba(255,255,255,0.7)" />
                ) : (
                  <Ionicons name="download-outline" size={22} color="#fff" />
                )}
              </Pressable>
            )}
            {canShare && (
              <Pressable
                onPress={handleShare}
                hitSlop={14}
                style={ss.actionBtn}
                disabled={isSharing || isSaving}
              >
                {isSharing ? (
                  <ActivityIndicator size="small" color="rgba(255,255,255,0.7)" />
                ) : (
                  <Ionicons name="share-outline" size={22} color="#fff" />
                )}
              </Pressable>
            )}
            <Pressable onPress={handleClose} hitSlop={14} style={ss.closeBtn}>
              <Ionicons name="close" size={22} color="#fff" />
            </Pressable>
          </View>
        </View>

        {/* Comparison area — wrapped in ViewShot for capture */}
        <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 1 }}>
          <View style={[ss.compareWrapper, { height: IMAGE_H }]}>
            {/* AFTER — full width base */}
            <ViewShot ref={afterShotRef} style={ss.baseImage} options={{ format: 'jpg', quality: 1 }}>
              <Image
                source={afterSource}
                style={ss.baseImage}
                resizeMode="contain"
                onLoadStart={() => setAfterLoading(true)}
                onLoadEnd={() => setAfterLoading(false)}
              />
            </ViewShot>
            {afterLoading && (
              <View style={ss.loadingOverlay}>
                <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
              </View>
            )}

            {/* BEFORE — clipped to the left of the slider */}
            <View style={[ss.beforeClip, { width: sliderX }]}>
              <Image
                source={beforeSource}
                style={[ss.baseImage, { width: SCREEN_W }]}
                resizeMode="contain"
                onLoadStart={() => setBeforeLoading(true)}
                onLoadEnd={() => setBeforeLoading(false)}
              />
              {beforeLoading && (
                <View style={[ss.loadingOverlay, { width: SCREEN_W }]}>
                  <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
                </View>
              )}
            </View>

            {/* Divider line */}
            <View style={[ss.divider, { left: sliderX - 1 }]} />

            {/* Handle */}
            <View
              style={[ss.handle, { left: sliderX - 20, backgroundColor: colors.primary }]}
              {...panResponder.panHandlers}
            >
              <Ionicons name="chevron-back" size={12} color="#fff" />
              <Ionicons name="chevron-forward" size={12} color="#fff" />
            </View>

            {/* BEFORE label */}
            {sliderX > 60 && (
              <View style={[ss.sideLabelLeft, { left: 14 }]}>
                <Text style={ss.sideLabelText}>BEFORE</Text>
              </View>
            )}

            {/* AFTER label */}
            {sliderX < SCREEN_W - 60 && (
              <View style={[ss.sideLabelRight, { right: 14 }]}>
                <Text style={ss.sideLabelText}>AFTER</Text>
              </View>
            )}
          </View>
        </ViewShot>

        {/* Footer */}
        <View style={[ss.footer, { paddingBottom: insets.bottom + 24 }]}>
          {onShop && (
            <Pressable
              onPress={onShop}
              style={[ss.shopBtn, { backgroundColor: colors.primary }]}
              hitSlop={6}
            >
              <Ionicons name="bag-handle-outline" size={18} color="#fff" />
              <Text style={ss.shopBtnText}>Shop This Look</Text>
            </Pressable>
          )}
          <View style={ss.footerRow}>
            <View style={ss.footerItem}>
              <Ionicons name="image-outline" size={16} color="rgba(255,255,255,0.5)" />
              <Text style={ss.footerLabel}>Original Room</Text>
            </View>
            <View style={[ss.progressBar, { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
              <View
                style={[
                  ss.progressFill,
                  { width: `${beforePct}%`, backgroundColor: colors.primary },
                ]}
              />
            </View>
            <View style={ss.footerItem}>
              <Ionicons name="sparkles-outline" size={16} color="rgba(255,255,255,0.5)" />
              <Text style={ss.footerLabel}>AI Variant</Text>
            </View>
          </View>
          {!isApproved && (
            <Text style={ss.footerHint}>
              {variant.reviewStatus === 'rejected'
                ? 'This design was not approved and can’t be saved or shared.'
                : 'Awaiting review — saving and sharing unlock once approved.'}
            </Text>
          )}
          <View style={ss.provenance}>
            <Ionicons
              name={variant.layoutProvenance === 'measured' ? 'resize-outline' : 'sparkles-outline'}
              size={14}
              color="rgba(255,255,255,0.5)"
            />
            <Text style={ss.footerLabel}>
              {variant.layoutProvenance === 'measured' ? 'MEASURED LAYOUT' : 'ESTIMATED LAYOUT'}
            </Text>
          </View>
          {variant.layoutProvenance !== 'measured' && (
            <Text style={ss.footerHint}>
              Furniture scale and placement are approximate because room measurements were not provided.
            </Text>
          )}
          <Text style={ss.footerHint}>Drag the handle to compare</Text>
        </View>
      </View>
    </Modal>
  );
}

const ss = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  headerMeta: {
    flex: 1,
    gap: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 12,
  },
  variantLabel: {
    color: '#fff',
    fontSize: 17,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 0.2,
  },
  variantDate: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
  actionBtn: {
    padding: 4,
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    padding: 4,
  },
  compareWrapper: {
    width: SCREEN_W,
    position: 'relative',
    overflow: 'hidden',
  },
  baseImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SCREEN_W,
    height: IMAGE_H,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: SCREEN_W,
    height: IMAGE_H,
    backgroundColor: '#1a1a1a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  beforeClip: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: IMAGE_H,
    overflow: 'hidden',
  },
  divider: {
    position: 'absolute',
    top: 0,
    width: 2,
    height: IMAGE_H,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 6,
  },
  handle: {
    position: 'absolute',
    top: IMAGE_H / 2 - 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
    elevation: 8,
  },
  sideLabelLeft: {
    position: 'absolute',
    top: 14,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 4,
  },
  sideLabelRight: {
    position: 'absolute',
    top: 14,
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 4,
  },
  sideLabelText: {
    color: '#fff',
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.6,
  },
  shopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: 24,
    marginBottom: 16,
  },
  shopBtnText: {
    color: '#fff',
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
  },
  footer: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 28,
    gap: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  footerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  provenance: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  footerLabel: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
  },
  progressBar: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  footerHint: {
    color: 'rgba(255,255,255,0.25)',
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
    letterSpacing: 0.3,
  },
});
