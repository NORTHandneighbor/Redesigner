import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext, Design, ImageVariant } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { requestUploadUrl, createHomeImage, restyleHomeImage, restyleRoom } from '@workspace/api-client-react';
import type { ImageRestyleInputStyleId, ImageRestyleInputRoomType, ImageRestyleInputMoodId } from '@workspace/api-client-react';
import { DesignCard } from '@/components/DesignCard';
import { VariantStrip } from '@/components/VariantStrip';
import { VariantCompareModal } from '@/components/VariantCompareModal';
import { ShimmerBox } from '@/components/ShimmerBox';
import { CropModal } from '@/components/CropModal';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

/** Derive the variant's concept image from its storageKey. */
function variantImageSource(storageKey: string) {
  if (storageKey.includes('concept2')) return CONCEPT_IMAGES.concept2;
  return CONCEPT_IMAGES.concept1;
}

/** Map a design's imageKey to an image source for the compare modal "after" side. */
function designAfterSource(storageKey: string) {
  return variantImageSource(storageKey);
}

const GENERATED_DESIGNS: Design[] = [
  { id: 'g1', name: 'Concept 1 — Warm Neutrals', imageKey: 'concept1', isFavorite: false },
  { id: 'g2', name: 'Concept 2 — Organic Warmth', imageKey: 'concept2', isFavorite: false },
];

export default function DesignsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ projectId?: string }>();
  const { token, user } = useAuth();
  const { projects, currentProject, saveProject, toggleFavoriteDesign, saveVariant, addGeneratedVariant, loadVariants, deleteVariant, renameVariant, reorderVariants, updateProjectRoomImage } = useAppContext();

  const [loading, setLoading] = useState(!params.projectId);
  const [designs, setDesigns] = useState<Design[]>([]);
  const [projectId, setProjectId] = useState<string | null>(params.projectId ?? null);
  const [savingVariant, setSavingVariant] = useState<string | null>(null);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [compareVariant, setCompareVariant] = useState<ImageVariant | null>(null);
  // Guest mode: AI results keyed by design id (signed URLs, no server persistence)
  const [guestResults, setGuestResults] = useState<Record<string, { outputUrl: string }>>({});
  // Guest mode: surfaced generation error (e.g. rate limit) + retry support
  const [guestGenError, setGuestGenError] = useState<string | null>(null);
  const [isRetryingGuest, setIsRetryingGuest] = useState(false);
  // Authenticated mode: restyle error + retry support
  const [authRestyleError, setAuthRestyleError] = useState<string | null>(null);
  const [isRetryingAuth, setIsRetryingAuth] = useState(false);
  const failedAuthDesignIds = useRef<string[]>([]);
  const guestGenMeta = useRef<{
    roomStorageKey: string;
    sourceToken: string;
    styleId: ImageRestyleInputStyleId;
    roomType: ImageRestyleInputRoomType;
    roomDimensions?: { widthFt?: number; lengthFt?: number; ceilingHeightFt?: number };
    moodId?: string;
  } | null>(null);
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const [isSwapping, setIsSwapping] = useState(false);
  const [pendingSwapUri, setPendingSwapUri] = useState<string | null>(null);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const heroFadeAnim = useRef(new Animated.Value(0)).current;
  const [heroLoaded, setHeroLoaded] = useState(false);
  const [heroError, setHeroError] = useState(false);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  useEffect(() => {
    if (params.projectId) {
      const proj = projects.find(p => p.id === params.projectId);
      if (proj) {
        setDesigns(proj.designs);
        setProjectId(proj.id);
        // Refresh variants from the API (no-op if no roomImageId)
        loadVariants(proj.id);
      }
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
      return;
    }

    const spin = Animated.loop(
      Animated.timing(spinAnim, { toValue: 1, duration: 1200, useNativeDriver: true })
    );
    spin.start();

    // Capture the current project details at mount time so we can use them
    // inside the async flow even if context state changes later.
    const roomImageId = currentProject.roomImageId;
    const roomStorageKey = currentProject.roomStorageKey;
    const sourceToken = currentProject.roomSourceToken;
    const styleLabel = currentProject.selectedStyle?.label;
    const styleId = currentProject.selectedStyle?.id;
    const roomDimensions = currentProject.roomDimensions ?? undefined;
    const roomType = currentProject.roomType ?? undefined;
    const moodId = currentProject.moodId ?? undefined;
    const hasRealImage =
      !!(roomImageId && roomStorageKey && !roomStorageKey.startsWith('mock/'));

    let cancelled = false;

    (async () => {
      const newDesigns = GENERATED_DESIGNS.map(d => ({ ...d }));
      if (!cancelled) setDesigns(newDesigns);
      const newId = await saveProject(newDesigns);
      if (cancelled) return;
      setProjectId(newId);

      if (!user && roomStorageKey && sourceToken && !roomStorageKey.startsWith('mock/')) {
        // Guest flow: generate through the public studio endpoint. Results are
        // signed URLs only — nothing is stored against an account, so we
        // invite the guest to create one afterwards. Requests run serially:
        // the Replicate account's burst limit is 1, so parallel calls would
        // just contend and retry.
        const guestStyleId = (styleId ?? 'modern') as ImageRestyleInputStyleId;
        guestGenMeta.current = {
          roomStorageKey,
          sourceToken,
          styleId: guestStyleId,
          roomType: (roomType ?? 'living-room') as ImageRestyleInputRoomType,
          roomDimensions,
          moodId,
        };
        const anySucceeded = await runGuestRestyles(newDesigns, () => cancelled);
        if (!cancelled && anySucceeded) {
          setShowSignupPrompt(true);
        }
      } else if (hasRealImage) {
        // Generate both AI concepts in parallel via Replicate (~1–3 min each:
        // structural segmentation + inpainting, plus rate-limit retries).
        // Results are stored as auto-saved variants so they appear immediately.
        const failed: string[] = [];
        let firstErrorMessage: string | null = null;
        await Promise.allSettled(
          newDesigns.map(async (design) => {
            try {
              const variant = await restyleHomeImage(roomImageId!, {
                imageKey: design.imageKey,
                styleLabel,
                styleId,
                roomType,
                label: design.name,
                dimensions: roomDimensions,
                moodId,
              });
              if (!cancelled) {
                addGeneratedVariant(newId, design.id, {
                  id: variant.id,
                  parentId: variant.parentId,
                  storageKey: variant.storageKey,
                  kind: variant.kind,
                  label: variant.label ?? null,
                  createdAt: variant.createdAt,
                  shopToken: variant.shopToken ?? null,
                  reviewStatus: variant.reviewStatus ?? null,
                });
              }
            } catch (err) {
              console.error(`[NN] Replicate restyle failed for ${design.imageKey}:`, err);
              failed.push(design.id);
              // Prefer the server's user-safe message (comes from the 502 body)
              if (!firstErrorMessage) {
                const serverMsg = (err as { data?: { error?: string } })?.data?.error;
                firstErrorMessage = serverMsg ?? 'AI styling failed. Tap Retry to try again.';
              }
            }
          })
        );
        if (!cancelled && failed.length > 0) {
          failedAuthDesignIds.current = failed;
          setAuthRestyleError(firstErrorMessage);
        }
      }

      if (cancelled) return;
      spin.stop();
      setLoading(false);
      Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }).start();
    })();

    return () => { cancelled = true; spin.stop(); };
  }, []);

  /**
   * Run guest restyles serially for the given designs. Surfaces rate-limit
   * (429) and other failures via guestGenError so the user can retry.
   * Returns true when at least one design succeeded.
   */
  const runGuestRestyles = async (
    targets: Design[],
    isCancelled: () => boolean = () => false,
  ): Promise<boolean> => {
    const meta = guestGenMeta.current;
    if (!meta) return false;
    setGuestGenError(null);
    let anySucceeded = false;
    for (const design of targets) {
      if (isCancelled()) break;
      try {
        const result = await restyleRoom({
          storageKey: meta.roomStorageKey,
          styleId: meta.styleId,
          roomType: meta.roomType,
          dimensions: meta.roomDimensions,
          sourceToken: meta.sourceToken,
          ...(meta.moodId ? { moodId: meta.moodId as ImageRestyleInputMoodId } : {}),
        });
        anySucceeded = true;
        if (!isCancelled()) {
          setGuestResults(prev => ({ ...prev, [design.id]: { outputUrl: result.outputUrl } }));
        }
      } catch (err) {
        console.error('[NN] Guest restyle failed:', err);
        if (isCancelled()) break;
        const status = (err as { status?: number })?.status;
        const serverMessage = (err as { data?: { error?: string } })?.data?.error;
        if (status === 429) {
          setGuestGenError(
            serverMessage ??
              'Generation limit reached — please wait a few minutes, then tap Retry.',
          );
          break; // further requests would also be rejected
        }
        setGuestGenError(serverMessage ?? 'AI styling failed for some designs. Tap Retry to try again.');
      }
    }
    return anySucceeded;
  };

  const handleRetryGuestGeneration = async () => {
    if (isRetryingGuest) return;
    const missing = designs.filter(d => !guestResults[d.id]);
    if (missing.length === 0) {
      setGuestGenError(null);
      return;
    }
    setIsRetryingGuest(true);
    try {
      const anySucceeded = await runGuestRestyles(missing);
      if (anySucceeded) setShowSignupPrompt(true);
    } finally {
      setIsRetryingGuest(false);
    }
  };

  const handleRetryAuthGeneration = async () => {
    if (isRetryingAuth || !projectId) return;
    const failedIds = failedAuthDesignIds.current;
    const targets = designs.filter(d => failedIds.includes(d.id));
    if (targets.length === 0) {
      setAuthRestyleError(null);
      return;
    }
    const activeProj = projects.find(p => p.id === projectId);
    const roomImageId = activeProj?.roomImageId;
    if (!roomImageId) return;

    setIsRetryingAuth(true);
    setAuthRestyleError(null);
    const stillFailed: string[] = [];
    let firstErrMsg: string | null = null;
    try {
      await Promise.allSettled(
        targets.map(async (design) => {
          try {
            const variant = await restyleHomeImage(roomImageId, {
              imageKey: design.imageKey,
              styleLabel: activeProj?.selectedStyle?.label,
              styleId: activeProj?.selectedStyle?.id,
              roomType: activeProj?.roomType ?? undefined,
              label: design.name,
              dimensions: activeProj?.roomDimensions ?? undefined,
              moodId: currentProject.moodId ?? undefined,
            });
            addGeneratedVariant(projectId, design.id, {
              id: variant.id,
              parentId: variant.parentId,
              storageKey: variant.storageKey,
              kind: variant.kind,
              label: variant.label ?? null,
              createdAt: variant.createdAt,
              shopToken: variant.shopToken ?? null,
              reviewStatus: variant.reviewStatus ?? null,
            });
          } catch (err) {
            console.error(`[NN] Auth restyle retry failed for ${design.imageKey}:`, err);
            stillFailed.push(design.id);
            if (!firstErrMsg) {
              const serverMsg = (err as { data?: { error?: string } })?.data?.error;
              firstErrMsg = serverMsg ?? 'AI styling failed. Tap Retry to try again.';
            }
          }
        })
      );
    } finally {
      setIsRetryingAuth(false);
      if (stillFailed.length > 0) {
        failedAuthDesignIds.current = stillFailed;
        setAuthRestyleError(firstErrMsg);
      } else {
        failedAuthDesignIds.current = [];
      }
    }
  };

  const rotate = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const handleToggleFavorite = (designId: string) => {
    setDesigns(prev =>
      prev.map(d => (d.id === designId ? { ...d, isFavorite: !d.isFavorite } : d))
    );
    if (projectId) toggleFavoriteDesign(projectId, designId);
  };

  const handleSaveVariant = async (design: Design) => {
    if (!user) {
      // Guests can't persist designs — invite them to create an account.
      setShowSignupPrompt(true);
      return;
    }
    if (!projectId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSavingVariant(design.id);
    setVariantError(null);
    try {
      await saveVariant(projectId, design);
    } catch (err) {
      console.error('Save variant error:', err);
      setVariantError(design.id);
    } finally {
      setSavingVariant(null);
    }
  };

  const handleVariantPress = (variant: ImageVariant) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCompareVariant(variant);
  };

  const handleRenameVariant = async (variantId: string, newLabel: string) => {
    if (!projectId) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await renameVariant(projectId, variantId, newLabel);
  };

  const handleReorderVariants = (newOrderVariantIds: string[]) => {
    if (!projectId || !activeProject) return;
    // Map variant IDs back to design IDs (the keys of the variants Record)
    const variantIdToDesignId = new Map(
      Object.entries(activeProject.variants).map(([designId, v]) => [v.id, designId])
    );
    const newOrderDesignIds = newOrderVariantIds
      .map(vid => variantIdToDesignId.get(vid))
      .filter((id): id is string => !!id);
    reorderVariants(projectId, newOrderDesignIds);
  };

  /**
   * Upload a (possibly cropped) URI and update the project's room image.
   * Called either directly (web / unauthenticated) or from the CropModal callback.
   */
  const doUploadSwap = async (newUri: string) => {
    if (!projectId) return;

    if (!user) {
      updateProjectRoomImage(projectId, newUri, null, null);
      setHeroLoaded(false);
      setHeroError(false);
      heroFadeAnim.setValue(0);
      return;
    }

    setIsSwapping(true);
    try {
      const { uploadURL, objectPath } = await requestUploadUrl({
        name: 'room-photo.jpg',
        size: 0,
        contentType: 'image/jpeg',
      });
      const fileResponse = await fetch(newUri);
      const blob = await fileResponse.blob();
      const putResponse = await fetch(uploadURL, {
        method: 'PUT',
        body: blob,
        headers: { 'Content-Type': 'image/jpeg' },
      });
      if (!putResponse.ok) throw new Error(`Upload failed: ${putResponse.status}`);
      const record = await createHomeImage({ storageKey: objectPath });
      updateProjectRoomImage(projectId, newUri, record.storageKey, record.id);
    } catch (err) {
      console.error('Swap upload error:', err);
      updateProjectRoomImage(projectId, newUri, null, null);
    } finally {
      setIsSwapping(false);
      setHeroLoaded(false);
      setHeroError(false);
      heroFadeAnim.setValue(0);
    }
  };

  /**
   * Let the user swap the room photo from the designs screen.
   * On native, routes through CropModal before uploading.
   */
  const handleSwapPhoto = () => {
    if (!projectId) return;

    const doPick = async (useCamera: boolean) => {
      if (Platform.OS === 'web' || !useCamera) {
        const libStatus = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (libStatus.status !== 'granted') return;
      } else {
        const camStatus = await ImagePicker.requestCameraPermissionsAsync();
        if (camStatus.status !== 'granted') return;
      }

      const result = useCamera && Platform.OS !== 'web'
        ? await ImagePicker.launchCameraAsync({ quality: 1 })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: Platform.OS === 'web' ? 0.85 : 1,
            ...(Platform.OS === 'web' ? { allowsEditing: true, aspect: [4, 3] as [number, number] } : {}),
          });

      if (result.canceled || !result.assets[0]) return;

      const rawUri = result.assets[0].uri;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      if (Platform.OS === 'web') {
        // Web: no gesture-based crop modal; upload directly
        doUploadSwap(rawUri);
      } else {
        // Native: open crop modal; upload happens after user confirms
        setPendingSwapUri(rawUri);
      }
    };

    Alert.alert(
      'Change Room Photo',
      'Replace the current photo with a new one.',
      [
        { text: 'Photo Library', onPress: () => doPick(false) },
        ...(Platform.OS !== 'web' ? [{ text: 'Camera', onPress: () => doPick(true) }] : []),
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  /**
   * Delete a variant by its variant id. Shows a confirmation alert before
   * permanently removing the variant from state and the server.
   */
  const handleDeleteVariant = (variantId: string) => {
    if (!projectId || !activeProject) return;

    const variantEntry = Object.entries(activeProject.variants).find(
      ([, v]) => v.id === variantId
    );
    if (!variantEntry) return;
    const [designId, variant] = variantEntry;
    const label = variant.label ?? 'this variant';

    Alert.alert(
      'Delete Variant',
      `Remove "${label}"? This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            await deleteVariant(projectId, designId);
          },
        },
      ]
    );
  };

  const activeProject = projects.find(p => p.id === projectId);
  const savedVariants: ImageVariant[] = activeProject
    ? (() => {
        const all = activeProject.variants;
        const order = activeProject.variantOrder;
        if (order?.length) {
          const ordered = order
            .filter(designId => all[designId])
            .map(designId => all[designId]);
          // Append any variants not yet in the order array (newly saved)
          const orderedDesignIds = new Set(order);
          const unordered = Object.entries(all)
            .filter(([designId]) => !orderedDesignIds.has(designId))
            .map(([, v]) => v);
          return [...ordered, ...unordered];
        }
        return Object.values(all);
      })()
    : [];

  /**
   * "Before" source: prefer the in-memory local URI (fastest); fall back to the
   * object-storage URL built from roomStorageKey (needs auth header); finally
   * use a static placeholder for demo projects that have neither.
   */
  const beforeSource = activeProject?.roomImageUri
    ? { uri: activeProject.roomImageUri }
    : activeProject?.roomStorageKey && !activeProject.roomStorageKey.startsWith('mock/')
    ? {
        uri: buildStorageUrl(activeProject.roomStorageKey),
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }
    : CONCEPT_IMAGES.concept1;

  /**
   * "After" source: when the variant's storageKey is a real object path (begins
   * with /objects/) serve it from object storage with auth; otherwise fall back
   * to the static concept placeholder for legacy/mock keys.
   */
  const afterSource = compareVariant
    ? compareVariant.storageKey.startsWith('/objects/')
      ? {
          uri: buildStorageUrl(compareVariant.storageKey),
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }
      : designAfterSource(compareVariant.storageKey)
    : CONCEPT_IMAGES.concept1;

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>Your Designs</Text>
        <View style={{ width: 24 }} />
      </View>

      {loading ? (
        <View style={ss.loadingContainer}>
          <Animated.View style={{ transform: [{ rotate }] }}>
            <Ionicons name="sparkles-outline" size={40} color={colors.primary} />
          </Animated.View>
          <Text style={[ss.loadingTitle, { color: colors.foreground }]}>Generating your designs</Text>
          <Text style={[ss.loadingText, { color: colors.mutedForeground }]}>
            Our AI is reimagining your space in the{' '}
            {currentProject.selectedStyle?.label ?? 'chosen'} style.{'\n'}This usually takes about a minute…
          </Text>
        </View>
      ) : (
        <Animated.View style={[ss.content, { opacity: fadeAnim }]}>
          <ScrollView
            contentContainerStyle={[ss.scroll, { paddingTop: 0 }]}
            showsVerticalScrollIndicator={false}
          >
            {/* Room photo hero with shimmer placeholder and fade-in */}
            <View style={ss.heroImage}>
              {/* Shimmer shown until the image finishes loading */}
              {!heroLoaded && !heroError && (
                <ShimmerBox width="100%" height={220} borderRadius={0} />
              )}

              {/* Actual image fades in once ready */}
              <Animated.Image
                source={
                  heroError || (!activeProject?.roomStorageKey && !activeProject?.roomImageUri)
                    ? CONCEPT_IMAGES.concept1
                    : activeProject?.roomImageUri
                    ? { uri: activeProject.roomImageUri }
                    : {
                        uri: buildStorageUrl(activeProject!.roomStorageKey!),
                        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                      }
                }
                style={[ss.heroImageInner, { opacity: heroError ? 1 : heroFadeAnim }]}
                resizeMode="cover"
                onLoad={() => {
                  setHeroLoaded(true);
                  Animated.timing(heroFadeAnim, {
                    toValue: 1,
                    duration: 350,
                    useNativeDriver: true,
                  }).start();
                }}
                onError={() => {
                  setHeroError(true);
                  setHeroLoaded(true);
                }}
              />

              {/* Swap photo button — bottom-right corner */}
              <Pressable
                onPress={handleSwapPhoto}
                disabled={isSwapping}
                style={ss.swapBtn}
                hitSlop={8}
              >
                {isSwapping ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons name="camera" size={16} color="#fff" />
                )}
              </Pressable>
            </View>

            <View style={ss.heroContent}>
            <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
              Here are your AI concepts
            </Text>
            {activeProject?.selectedStyle && (
              <View style={[ss.styleBadge, { backgroundColor: colors.secondary }]}>
                <Text style={[ss.styleBadgeText, { color: colors.accent }]}>
                  {activeProject.selectedStyle.label.toUpperCase()}
                </Text>
              </View>
            )}

            {/* Guest generation error (e.g. rate limit) with retry */}
            {!user && guestGenError && (
              <View style={[ss.genErrorBanner, { backgroundColor: colors.secondary }]}>
                <Ionicons name="alert-circle-outline" size={20} color={colors.destructive} />
                <Text style={[ss.genErrorText, { color: colors.foreground }]}>{guestGenError}</Text>
                <Pressable
                  onPress={handleRetryGuestGeneration}
                  disabled={isRetryingGuest}
                  style={[ss.genErrorRetryBtn, { backgroundColor: colors.primary, opacity: isRetryingGuest ? 0.6 : 1 }]}
                >
                  {isRetryingGuest ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={ss.genErrorRetryText}>Retry</Text>
                  )}
                </Pressable>
              </View>
            )}

            {/* Authenticated restyle error with retry */}
            {user && authRestyleError && (
              <View style={[ss.genErrorBanner, { backgroundColor: colors.secondary }]}>
                <Ionicons name="alert-circle-outline" size={20} color={colors.destructive} />
                <Text style={[ss.genErrorText, { color: colors.foreground }]}>{authRestyleError}</Text>
                <Pressable
                  onPress={handleRetryAuthGeneration}
                  disabled={isRetryingAuth}
                  style={[ss.genErrorRetryBtn, { backgroundColor: colors.primary, opacity: isRetryingAuth ? 0.6 : 1 }]}
                >
                  {isRetryingAuth ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={ss.genErrorRetryText}>Retry</Text>
                  )}
                </Pressable>
              </View>
            )}

            {designs.map(design => {
              const isSaved = !!activeProject?.variants[design.id];
              const variant = activeProject?.variants[design.id];
              // Use the real AI-generated image when available (stored in object storage).
              // On web, browsers can't send Authorization headers with <img> so this only
              // works reliably on native — the error fallback shows the static placeholder.
              const designImageSource =
                variant?.storageKey.startsWith('/objects/')
                  ? {
                      uri: buildStorageUrl(variant.storageKey),
                      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                    }
                  : guestResults[design.id]
                  ? { uri: guestResults[design.id].outputUrl }
                  : null;
              return (
                <View key={design.id}>
                  <DesignCard
                    design={design}
                    onToggleFavorite={() => handleToggleFavorite(design.id)}
                    onShopLook={() => {
                      const pid = projectId ?? activeProject?.id ?? '';
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      (router as any).push(`/shop?projectId=${pid}`);
                    }}
                    onSaveVariant={isSaved ? undefined : () => handleSaveVariant(design)}
                    isSavingVariant={savingVariant === design.id}
                    isSaved={isSaved}
                    hasVariantError={variantError === design.id}
                    imageSource={designImageSource}
                    onCompare={isSaved && variant
                      ? () => handleVariantPress(variant)
                      : undefined}
                  />
                  {variant?.reviewStatus === 'pending' && (
                    <View style={[ss.pendingBadge, { backgroundColor: colors.secondary }]}>
                      <Ionicons name="time-outline" size={14} color={colors.mutedForeground} />
                      <Text style={[ss.pendingBadgeText, { color: colors.mutedForeground }]}>
                        Awaiting review — you can preview it, but sharing and shopping unlock once it's approved
                      </Text>
                    </View>
                  )}
                  {isSaved && activeProject?.variants[design.id] && (
                    <View style={ss.variantStripWrapper}>
                      <VariantStrip
                        variants={[activeProject.variants[design.id]]}
                        onDeleteVariant={handleDeleteVariant}
                        onVariantPress={handleVariantPress}
                        onRenameVariant={handleRenameVariant}
                      />
                    </View>
                  )}
                </View>
              );
            })}

            {/* All saved variants summary at the bottom */}
            {savedVariants.length > 1 && (
              <View style={[ss.variantsSummary, { backgroundColor: colors.card, borderRadius: colors.radius }]}>
                <View style={ss.variantsSummaryHeader}>
                  <Ionicons name="layers-outline" size={16} color={colors.primary} />
                  <Text style={[ss.variantsSummaryTitle, { color: colors.foreground }]}>
                    All Saved Variants
                  </Text>
                </View>
                <Text style={[ss.variantsSummaryText, { color: colors.mutedForeground }]}>
                  {savedVariants.length} variant{savedVariants.length !== 1 ? 's' : ''} saved from this room photo
                </Text>
                <VariantStrip
                  variants={savedVariants}
                  onDeleteVariant={handleDeleteVariant}
                  onVariantPress={handleVariantPress}
                  onRenameVariant={handleRenameVariant}
                  onReorderVariants={handleReorderVariants}
                />
              </View>
            )}

            <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
            </View>{/* end heroContent */}
          </ScrollView>
        </Animated.View>
      )}

      <VariantCompareModal
        visible={!!compareVariant}
        onClose={() => setCompareVariant(null)}
        variant={compareVariant}
        beforeSource={beforeSource}
        afterSource={afterSource}
        onShop={
          compareVariant?.shopToken && compareVariant.storageKey.startsWith('/objects/')
            ? () => {
                const v = compareVariant;
                setCompareVariant(null);
                router.push({
                  pathname: '/shop-look',
                  params: {
                    storageKey: v.storageKey,
                    shopToken: v.shopToken!,
                    label: v.label ?? '',
                  },
                });
              }
            : undefined
        }
      />

      {/* Guest signup prompt — shown after AI designs are generated without an account */}
      {showSignupPrompt && (
        <View style={ss.promptOverlay}>
          <View style={[ss.promptCard, { backgroundColor: colors.card, borderRadius: colors.radius }]}>
            <View style={[ss.promptIcon, { backgroundColor: colors.secondary }]}>
              <Ionicons name="bookmark-outline" size={26} color={colors.primary} />
            </View>
            <Text style={[ss.promptTitle, { color: colors.foreground }]}>
              Want to store your designs?
            </Text>
            <Text style={[ss.promptText, { color: colors.mutedForeground }]}>
              Create an account here to save your redesigns and come back to them anytime.
            </Text>
            <Pressable
              onPress={() => {
                setShowSignupPrompt(false);
                (router as any).push('/auth/signup');
              }}
              style={({ pressed }) => [
                ss.promptBtn,
                { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={ss.promptBtnText}>CREATE AN ACCOUNT</Text>
            </Pressable>
            <Pressable onPress={() => setShowSignupPrompt(false)} hitSlop={10}>
              <Text style={[ss.promptDismiss, { color: colors.mutedForeground }]}>Not now</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Crop/adjust modal — shown after picking a swap photo on native */}
      <CropModal
        visible={!!pendingSwapUri}
        imageUri={pendingSwapUri}
        onConfirm={croppedUri => {
          setPendingSwapUri(null);
          doUploadSwap(croppedUri);
        }}
        onCancel={() => setPendingSwapUri(null)}
      />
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
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 16,
  },
  loadingTitle: {
    fontSize: 20,
    fontFamily: 'CormorantGaramond_700Bold',
    marginTop: 8,
  },
  loadingText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 21,
  },
  content: { flex: 1 },
  scroll: {
    paddingHorizontal: 0,
  },
  heroImage: {
    width: '100%',
    height: 220,
    overflow: 'hidden',
  },
  heroImageInner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: 220,
  },
  swapBtn: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    marginBottom: 12,
  },
  styleBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
    marginBottom: 16,
  },
  styleBadgeText: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.5,
  },
  genErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  genErrorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  genErrorRetryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 64,
    alignItems: 'center',
  },
  genErrorRetryText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  pendingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    marginHorizontal: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  pendingBadgeText: {
    flex: 1,
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
    lineHeight: 15,
  },
  variantStripWrapper: {
    marginTop: -8,
    marginBottom: 8,
  },
  variantsSummary: {
    padding: 16,
    marginBottom: 16,
    gap: 6,
  },
  variantsSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  variantsSummaryTitle: {
    fontSize: 14,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: 0.2,
  },
  variantsSummaryText: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginBottom: 4,
  },
  promptOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    zIndex: 50,
  },
  promptCard: {
    width: '100%',
    maxWidth: 400,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  promptIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  promptTitle: {
    fontSize: 22,
    fontFamily: 'CormorantGaramond_700Bold',
    textAlign: 'center',
  },
  promptText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 21,
  },
  promptBtn: {
    alignSelf: 'stretch',
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  promptBtnText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
  promptDismiss: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
    paddingVertical: 6,
  },
});
