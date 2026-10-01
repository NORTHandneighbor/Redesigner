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
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext, Design, ImageVariant, type RoomDimensions } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { requestUploadUrl, createHomeImage, getRestyleJobStatus, restyleHomeImage, restyleRoom, RestyleHomeImageError } from '@workspace/api-client-react';
import type { CatalogReferenceWarning, ImageRestyleInputRoomType } from '@workspace/api-client-react';
import { DesignCard } from '@/components/DesignCard';
import { VariantStrip } from '@/components/VariantStrip';
import { VariantCompareModal } from '@/components/VariantCompareModal';
import { ShimmerBox } from '@/components/ShimmerBox';
import { MeasurementPauseModal } from '@/components/MeasurementPauseModal';
import { TransformationPausedModal, type ClearanceFailure } from '@/components/TransformationPausedModal';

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

const GENERATED_DESIGN: Design = {
  id: 'g1',
  name: 'North + Neighbor Design',
  imageKey: 'concept1',
  isFavorite: false,
};

const GUEST_RESTYLE_JOB_STORAGE_PREFIX = '@north_neighbor/guest-restyle-job:';
const GUEST_RESTYLE_WARNINGS_STORAGE_PREFIX = '@north_neighbor/guest-restyle-warnings:';

type PersistedGuestRestyleJob = {
  requestId: string;
  jobId?: string;
  jobToken?: string;
  outputUrl?: string;
  catalogWarnings?: CatalogReferenceWarning[];
};

function safeCatalogWarnings(value: unknown): CatalogReferenceWarning[] {
  if (!Array.isArray(value)) return [];
  return value.filter((warning): warning is CatalogReferenceWarning =>
    !!warning &&
    typeof warning === 'object' &&
    typeof (warning as CatalogReferenceWarning).productId === 'string' &&
    typeof (warning as CatalogReferenceWarning).productName === 'string' &&
    typeof (warning as CatalogReferenceWarning).reason === 'string' &&
    ((warning as CatalogReferenceWarning).stage === 'planning' || (warning as CatalogReferenceWarning).stage === 'rendering')
  );
}

function catalogWarningsFromError(error: unknown): CatalogReferenceWarning[] {
  if (!error || typeof error !== 'object') return [];
  if (error instanceof RestyleHomeImageError) {
    return safeCatalogWarnings(error.catalogWarnings);
  }
  const directWarnings = (error as { catalogWarnings?: unknown }).catalogWarnings;
  if (Array.isArray(directWarnings)) return safeCatalogWarnings(directWarnings);
  const data = (error as { data?: unknown }).data;
  if (!data || typeof data !== 'object') return [];
  return safeCatalogWarnings((data as { catalogWarnings?: unknown }).catalogWarnings);
}

function CatalogWarningPanel({ warnings }: { warnings?: CatalogReferenceWarning[] }) {
  const colors = useColors();
  const list = safeCatalogWarnings(warnings);
  if (!list.length) return null;
  return (
    <View
      accessibilityRole="summary"
      testID="catalog-reference-warnings"
      style={{
        backgroundColor: colors.secondary,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: colors.radius,
        padding: 13,
        marginTop: 9,
        gap: 8,
      }}
    >
      <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>
        Catalog items excluded from this design
      </Text>
      {list.map((warning, index) => (
        <Text
          key={`${warning.productId}-${warning.stage}-${index}`}
          style={{ color: colors.foreground, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18 }}
        >
          {warning.productName}: {warning.reason} ({warning.stage})
        </Text>
      ))}
    </View>
  );
}

function createRequestId(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const pause = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

/** A missing-dimensions response is informational, not a clearance failure. */
function isMissingMeasurements(message: string | null): boolean {
  return !!message && /(unknown room dimensions|room dimensions|measurements?)/i.test(message);
}

function hasCompleteRoomMeasurements(dimensions: RoomDimensions | null | undefined): boolean {
  return Boolean(
    dimensions?.widthFt &&
    dimensions.lengthFt &&
    dimensions.ceilingHeightFt,
  );
}

export default function DesignsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ projectId?: string; refineMeasurements?: string }>();
  const { token, user } = useAuth();
  const { projects, currentProject, saveProject, toggleFavoriteDesign, saveVariant, addGeneratedVariant, addDesign, loadVariants, deleteVariant, renameVariant, reorderVariants, updateProjectRoomImage, setRoomDimensions, updateProjectRoomDimensions } = useAppContext();

  const [loading, setLoading] = useState(!params.projectId);
  const [designs, setDesigns] = useState<Design[]>([]);
  const [projectId, setProjectId] = useState<string | null>(params.projectId ?? null);
  const [savingVariant, setSavingVariant] = useState<string | null>(null);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [compareVariant, setCompareVariant] = useState<ImageVariant | null>(null);
  // Guest mode: AI results keyed by design id (signed URLs, no server persistence)
  const [guestResults, setGuestResults] = useState<Record<string, { outputUrl: string; layoutProvenance: 'estimated' | 'measured'; catalogWarnings: CatalogReferenceWarning[] }>>({});
  const [catalogWarningsByDesign, setCatalogWarningsByDesign] = useState<Record<string, CatalogReferenceWarning[]>>({});
  // Guest mode: surfaced generation error (e.g. rate limit) + retry support
  const [guestGenError, setGuestGenError] = useState<string | null>(null);
  const [isRetryingGuest, setIsRetryingGuest] = useState(false);
  // Authenticated mode: restyle error + retry support
  const [authRestyleError, setAuthRestyleError] = useState<string | null>(null);
  const [clearanceFailure, setClearanceFailure] = useState<ClearanceFailure | null>(null);
  const [showMeasurementEditor, setShowMeasurementEditor] = useState(false);
  const [isRetryingAuth, setIsRetryingAuth] = useState(false);
  const failedAuthDesignId = useRef<string | null>(null);
  const handledRefinement = useRef(false);
  const guestGenMeta = useRef<{
    roomStorageKey: string;
    sourceToken: string;
    roomType: ImageRestyleInputRoomType;
  } | null>(null);
  const [showSignupPrompt, setShowSignupPrompt] = useState(false);
  const [isSwapping, setIsSwapping] = useState(false);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const heroFadeAnim = useRef(new Animated.Value(0)).current;
  const [heroLoaded, setHeroLoaded] = useState(false);
  const [heroError, setHeroError] = useState(false);
  const [heroAspectRatio, setHeroAspectRatio] = useState(4 / 3);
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
    const roomType = currentProject.roomType ?? undefined;
    const moodId = currentProject.moodId ?? undefined;
    const roomDimensions = currentProject.roomDimensions ?? undefined;
    const hasRealImage =
      !!(roomImageId && roomStorageKey && !roomStorageKey.startsWith('mock/'));

    let cancelled = false;

    (async () => {
      const design: Design = {
        ...GENERATED_DESIGN,
        layoutProvenance: hasCompleteRoomMeasurements(roomDimensions) ? 'measured' : 'estimated',
      };
      const newDesigns = [design];
      if (!cancelled) setDesigns(newDesigns);
      const newId = await saveProject(newDesigns);
      if (cancelled) return;
      setProjectId(newId);

      if (!user && roomStorageKey && sourceToken && !roomStorageKey.startsWith('mock/')) {
        // Guest flow: generate one rules-led design through the public studio
        // endpoint. The result is a signed URL only — nothing is stored
        // against an account, so we invite the guest to create one afterwards.
        guestGenMeta.current = {
          roomStorageKey,
          sourceToken,
          roomType: (roomType ?? 'living-room') as ImageRestyleInputRoomType,
        };
        const succeeded = await runGuestRestyle(design, () => cancelled);
        if (!cancelled && succeeded) {
          setShowSignupPrompt(true);
        }
      } else if (hasRealImage) {
        // Generate one rules-led AI design via GPT Image 2. The result is
        // stored as an auto-saved variant so it appears immediately.
        try {
          const restyleInput = {
            imageKey: design.imageKey,
            roomType,
            moodId,
            dimensions: roomDimensions,
            label: design.name,
            pipelineVersion: 'v2-fresh' as const,
          };
          const variant = await restyleHomeImage(roomImageId!, restyleInput);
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
              catalogWarnings: safeCatalogWarnings(variant.catalogWarnings),
              layoutProvenance: hasCompleteRoomMeasurements(roomDimensions) ? 'measured' : 'estimated',
            });
          }
        } catch (err) {
          console.error(`[NN] GPT Image 2 restyle failed for ${design.imageKey}:`, err);
          if (!cancelled) {
            failedAuthDesignId.current = design.id;
            const serverMsg = (err as { data?: { error?: string }; message?: string })?.data?.error
              ?? (err as { message?: string })?.message;
            const failure = (err as { data?: { planningError?: ClearanceFailure } }).data?.planningError;
            if (failure && !isMissingMeasurements(serverMsg ?? null)) setClearanceFailure(failure);
            const warnings = catalogWarningsFromError(err);
            if (warnings.length) setCatalogWarningsByDesign(current => ({ ...current, [design.id]: warnings }));
            setAuthRestyleError(serverMsg ?? 'AI styling failed. Tap Retry to try again.');
          }
        }
      }

      if (cancelled) return;
      spin.stop();
      setLoading(false);
      Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }).start();
    })();

    return () => { cancelled = true; spin.stop(); };
  }, []);

  useEffect(() => {
    if (params.refineMeasurements !== '1' || handledRefinement.current || !params.projectId) return;
    const project = projects.find(item => item.id === params.projectId);
    if (!project?.roomDimensions) return;
    handledRefinement.current = true;
    void handleRefineWithMeasurements(project);
  }, [params.projectId, params.refineMeasurements, projects]);

  /**
   * Run guest restyles for the requested design. Surfaces rate-limit (429)
   * and other failures via guestGenError so the user can retry.
   * Returns true when the design succeeds.
   */
  const runGuestRestyle = async (
    design: Design,
    isCancelled: () => boolean = () => false,
    dimensionsOverride?: RoomDimensions,
  ): Promise<boolean> => {
    const meta = guestGenMeta.current;
    if (!meta) return false;
    setGuestGenError(null);
    if (isCancelled()) return false;
    const storageKey = `${GUEST_RESTYLE_JOB_STORAGE_PREFIX}${encodeURIComponent(`${meta.roomStorageKey}:${design.id}`)}`;
    try {
      const existing = await AsyncStorage.getItem(storageKey);
      const storedWarnings = await AsyncStorage.getItem(`${GUEST_RESTYLE_WARNINGS_STORAGE_PREFIX}${encodeURIComponent(`${meta.roomStorageKey}:${design.id}`)}`);
      const previouslyStoredWarnings = storedWarnings ? safeCatalogWarnings(JSON.parse(storedWarnings)) : [];
      if (previouslyStoredWarnings.length) {
        setCatalogWarningsByDesign(current => ({ ...current, [design.id]: previouslyStoredWarnings }));
      }
      let job: PersistedGuestRestyleJob = existing
        ? JSON.parse(existing) as PersistedGuestRestyleJob
        : { requestId: createRequestId() };
      job.catalogWarnings = safeCatalogWarnings(job.catalogWarnings).length
        ? safeCatalogWarnings(job.catalogWarnings)
        : previouslyStoredWarnings;

      // Persist before the first POST. If mobile networking loses the 202, a
      // retry uses this same key and the API returns the already queued job.
      if (!existing) await AsyncStorage.setItem(storageKey, JSON.stringify(job));

      if (!job.jobId || !job.jobToken) {
        const queued = await restyleRoom({
          storageKey: meta.roomStorageKey,
          roomType: meta.roomType,
          sourceToken: meta.sourceToken,
          requestId: job.requestId,
          dimensions: dimensionsOverride ?? activeProject?.roomDimensions ?? currentProject.roomDimensions ?? undefined,
          pipelineVersion: 'v2-fresh',
        });
        job = { ...job, jobId: queued.jobId, jobToken: queued.jobToken };
        // Store the capability before polling so a remounted screen resumes
        // status checks rather than submitting another paid transformation.
        await AsyncStorage.setItem(storageKey, JSON.stringify(job));
      }
      const { jobId, jobToken } = job;
      if (!jobId || !jobToken) {
        throw new Error('Redesign job did not return a polling capability.');
      }

      // Do not trust outputUrl persisted across app sessions: it is a
      // short-lived signed URL. Even a previously completed job is polled to
      // obtain a fresh URL from the durable server-side result.
      while (!isCancelled()) {
        const status = await getRestyleJobStatus({ jobId, jobToken });
        // Navigation must not consume a terminal response that arrives after
        // unmount. Leave the capability in storage so the next screen can
        // poll this exact job rather than submit another one.
        if (isCancelled()) return false;
        const statusWarnings = safeCatalogWarnings(status.catalogWarnings);
        if (statusWarnings.length) {
          job = { ...job, catalogWarnings: statusWarnings };
          const warningStorageKey = `${GUEST_RESTYLE_WARNINGS_STORAGE_PREFIX}${encodeURIComponent(`${meta.roomStorageKey}:${design.id}`)}`;
          await AsyncStorage.setItem(warningStorageKey, JSON.stringify(statusWarnings));
          await AsyncStorage.setItem(storageKey, JSON.stringify(job));
          setCatalogWarningsByDesign(current => ({ ...current, [design.id]: statusWarnings }));
        }
        if (status.status === 'completed' && status.result) {
          const outputUrl = status.result.outputUrl;
          const resultWarnings = statusWarnings.length
            ? statusWarnings
            : safeCatalogWarnings(status.result.catalogWarnings).length
              ? safeCatalogWarnings(status.result.catalogWarnings)
              : safeCatalogWarnings(job.catalogWarnings);
          // Keep only the small polling capability in durable storage. The
          // output URL may be large and is intentionally refreshed by polling
          // again after a remount, so persisting it can exhaust browser storage.
          if (isCancelled()) return false;
           if (resultWarnings.length) {
             const warningStorageKey = `${GUEST_RESTYLE_WARNINGS_STORAGE_PREFIX}${encodeURIComponent(`${meta.roomStorageKey}:${design.id}`)}`;
             await AsyncStorage.setItem(warningStorageKey, JSON.stringify(resultWarnings));
             setCatalogWarningsByDesign(current => ({ ...current, [design.id]: resultWarnings }));
           }
           setGuestResults(prev => ({
             ...prev,
              [design.id]: {
                outputUrl,
                 catalogWarnings: resultWarnings,
                layoutProvenance: hasCompleteRoomMeasurements(
                  dimensionsOverride ?? activeProject?.roomDimensions ?? currentProject.roomDimensions,
                ) ? 'measured' : 'estimated',
              },
           }));
          return true;
        }
        if (status.status === 'failed') {
          setCatalogWarningsByDesign(current => ({
            ...current,
            [design.id]: statusWarnings.length ? statusWarnings : safeCatalogWarnings(job.catalogWarnings),
          }));
          await AsyncStorage.removeItem(storageKey);
          throw Object.assign(new Error(status.error ?? 'AI styling failed. Tap Retry to try again.'), {
            jobFailed: true,
            planningError: status.planningError,
            catalogWarnings: statusWarnings.length ? statusWarnings : safeCatalogWarnings(job.catalogWarnings),
          });
        }
        await pause(2500);
      }

      // Component navigation cancels polling, not the durable server job.
      return false;
    } catch (err) {
      console.error('[NN] Guest restyle failed:', err);
      if (isCancelled()) return false;
      const status = (err as { status?: number })?.status;
      const serverMessage = (err as { data?: { error?: string }; message?: string })?.data?.error
        ?? (err as { message?: string })?.message;
      if ((err as { jobFailed?: boolean })?.jobFailed) {
        await AsyncStorage.removeItem(storageKey);
      }
      const failure = (err as { planningError?: ClearanceFailure; data?: { planningError?: ClearanceFailure } }).planningError
        ?? (err as { data?: { planningError?: ClearanceFailure } }).data?.planningError;
      const errorWarnings = catalogWarningsFromError(err);
      if (errorWarnings.length) {
        const warningStorageKey = `${GUEST_RESTYLE_WARNINGS_STORAGE_PREFIX}${encodeURIComponent(`${meta.roomStorageKey}:${design.id}`)}`;
        await AsyncStorage.setItem(warningStorageKey, JSON.stringify(errorWarnings));
        setCatalogWarningsByDesign(current => ({ ...current, [design.id]: errorWarnings }));
      }
       if (failure && !isMissingMeasurements(serverMessage ?? null)) setClearanceFailure(failure);
      setGuestGenError(
        status === 429
          ? serverMessage ??
              'Generation limit reached — please wait a few minutes, then tap Retry.'
          : serverMessage ?? 'AI styling failed. Tap Retry to try again.',
      );
      return false;
    }
  };

  const handleRetryGuestGeneration = async (dimensionsOverride?: RoomDimensions) => {
    if (isRetryingGuest) return;
    const missing = designs.find(d => !guestResults[d.id]);
    if (!missing) {
      setGuestGenError(null);
      return;
    }
    setIsRetryingGuest(true);
    try {
      const succeeded = await runGuestRestyle(missing, () => false, dimensionsOverride);
      if (succeeded) setShowSignupPrompt(true);
    } finally {
      setIsRetryingGuest(false);
    }
  };

  const handleRetryAuthGeneration = async (dimensionsOverride?: RoomDimensions) => {
    if (isRetryingAuth || !projectId) return;
    const failedId = failedAuthDesignId.current;
    const target = designs.find(d => d.id === failedId);
    if (!target) {
      setAuthRestyleError(null);
      return;
    }
    const activeProj = projects.find(p => p.id === projectId);
    const roomImageId = activeProj?.roomImageId;
    if (!roomImageId) return;

    setIsRetryingAuth(true);
    setAuthRestyleError(null);
    let firstErrMsg: string | null = null;
    try {
      const restyleInput = {
        imageKey: target.imageKey,
        roomType: activeProj?.roomType ?? undefined,
        moodId: activeProj?.moodId ?? undefined,
        dimensions: dimensionsOverride ?? activeProj?.roomDimensions ?? undefined,
        label: target.name,
        pipelineVersion: 'v2-fresh' as const,
      };
      const variant = await restyleHomeImage(roomImageId, restyleInput);
      addGeneratedVariant(projectId, target.id, {
        id: variant.id,
        parentId: variant.parentId,
        storageKey: variant.storageKey,
        kind: variant.kind,
        label: variant.label ?? null,
        createdAt: variant.createdAt,
        shopToken: variant.shopToken ?? null,
        reviewStatus: variant.reviewStatus ?? null,
        catalogWarnings: safeCatalogWarnings(variant.catalogWarnings),
         layoutProvenance: hasCompleteRoomMeasurements(dimensionsOverride ?? activeProj?.roomDimensions)
           ? 'measured'
           : 'estimated',
      });
      failedAuthDesignId.current = null;
    } catch (err) {
      console.error(`[NN] Auth restyle retry failed for ${target.imageKey}:`, err);
      const serverMsg = (err as { data?: { error?: string }; message?: string })?.data?.error
        ?? (err as { message?: string })?.message;
      firstErrMsg = serverMsg ?? 'AI styling failed. Tap Retry to try again.';
      const failure = (err as { data?: { planningError?: ClearanceFailure } }).data?.planningError;
       if (failure && !isMissingMeasurements(serverMsg ?? null)) setClearanceFailure(failure);
      const warnings = catalogWarningsFromError(err);
      if (warnings.length) setCatalogWarningsByDesign(current => ({ ...current, [target.id]: warnings }));
    } finally {
      setIsRetryingAuth(false);
      if (firstErrMsg) {
        setAuthRestyleError(firstErrMsg);
      }
    }
  };

  const handleSavePausedMeasurements = async (dimensions: RoomDimensions) => {
    setRoomDimensions(dimensions);
    if (projectId) updateProjectRoomDimensions(projectId, dimensions);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setShowMeasurementEditor(false);
    setClearanceFailure(null);
    if (user) await handleRetryAuthGeneration(dimensions);
    else await handleRetryGuestGeneration(dimensions);
  };

  const handleRefineWithMeasurements = async (project: typeof projects[number]) => {
    const refinementDimensions = project.roomDimensions ?? undefined;
    if (!hasCompleteRoomMeasurements(refinementDimensions) || !projectId) return;
    const original = project.designs[0];
    if (!original) return;
    const refined: Design = {
      ...original,
      id: `${original.id}-refined-${Date.now()}`,
      name: `${original.name} — Refined`,
      isFavorite: false,
      layoutProvenance: 'measured',
    };
    addDesign(project.id, refined);
    setDesigns(previous => [...previous, refined]);
    if (!user) {
      if (!project.roomStorageKey || !project.roomSourceToken) {
        setGuestGenError('We could not resume this guest design because its secure source access has expired.');
        return;
      }
      guestGenMeta.current = {
        roomStorageKey: project.roomStorageKey,
        sourceToken: project.roomSourceToken,
        roomType: (project.roomType ?? 'living-room') as ImageRestyleInputRoomType,
      };
      await runGuestRestyle(refined, () => false, refinementDimensions);
      return;
    }
    if (!project.roomImageId) return;
    setIsRetryingAuth(true);
    try {
      const restyleInput = {
        imageKey: refined.imageKey,
        roomType: project.roomType ?? undefined,
        moodId: project.moodId ?? undefined,
        dimensions: refinementDimensions,
        label: refined.name,
        pipelineVersion: 'v2-fresh' as const,
      };
      const variant = await restyleHomeImage(project.roomImageId, restyleInput);
      addGeneratedVariant(project.id, refined.id, {
        id: variant.id, parentId: variant.parentId, storageKey: variant.storageKey, kind: variant.kind,
        label: variant.label ?? null, createdAt: variant.createdAt, shopToken: variant.shopToken ?? null,
        reviewStatus: variant.reviewStatus ?? null, catalogWarnings: safeCatalogWarnings(variant.catalogWarnings), layoutProvenance: 'measured',
      });
    } catch (err) {
      const message = (err as { data?: { error?: string }; message?: string })?.data?.error
        ?? (err as { message?: string })?.message;
      setAuthRestyleError(message ?? 'Could not refine this layout. Tap Retry to try again.');
      const warnings = catalogWarningsFromError(err);
      if (warnings.length) setCatalogWarningsByDesign(current => ({ ...current, [refined.id]: warnings }));
      failedAuthDesignId.current = refined.id;
    } finally {
      setIsRetryingAuth(false);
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

  /** Upload the original URI without changing its composition or aspect ratio. */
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

  /** Let the user swap the room photo without forcing it through a crop step. */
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
            quality: 1,
            allowsEditing: false,
          });

      if (result.canceled || !result.assets[0]) return;

      const rawUri = result.assets[0].uri;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

      doUploadSwap(rawUri);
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
      <View style={[ss.houseStyleSummary, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Text style={[ss.houseStyleEyebrow, { color: colors.mutedForeground }]}>NORTH + NEIGHBOR HOUSE STYLE</Text>
        <Text style={[ss.houseStyleTitle, { color: colors.foreground }]}>Earthy Modern</Text>
        <Text style={[ss.houseStyleCopy, { color: colors.mutedForeground }]}>Grounded materials, tailored comfort, and restrained earthy contrast.</Text>
      </View>

      {loading ? (
        <View style={ss.loadingContainer}>
          <Animated.View style={{ transform: [{ rotate }] }}>
            <Ionicons name="sparkles-outline" size={40} color={colors.primary} />
          </Animated.View>
          <Text style={[ss.loadingTitle, { color: colors.foreground }]}>Generating your design</Text>
          <Text style={[ss.loadingText, { color: colors.mutedForeground }]}>
            Our AI is following the North + Neighbor design rules for your room.{'\n'}This usually takes about a minute…
          </Text>
        </View>
      ) : (
        <Animated.View style={[ss.content, { opacity: fadeAnim }]}>
          <ScrollView
            contentContainerStyle={[ss.scroll, { paddingTop: 0 }]}
            showsVerticalScrollIndicator={false}
          >
            {/* Room photo hero with shimmer placeholder and fade-in */}
            <View style={[ss.heroImage, { aspectRatio: heroAspectRatio }]}>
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
                resizeMode="contain"
                onLoad={({ nativeEvent }) => {
                  const loadedWidth = nativeEvent.source?.width;
                  const loadedHeight = nativeEvent.source?.height;
                  if (loadedWidth && loadedHeight) {
                    setHeroAspectRatio(loadedWidth / loadedHeight);
                  }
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
              Here is your AI design
            </Text>
            {/* Guest generation error (e.g. rate limit) with retry */}
            {!user && guestGenError && (
              <View style={[ss.genErrorBanner, { backgroundColor: colors.secondary }]}>
                <Ionicons name="alert-circle-outline" size={20} color={colors.destructive} />
                <Text style={[ss.genErrorText, { color: colors.foreground }]}>{guestGenError}</Text>
                <Pressable
                  onPress={() => handleRetryGuestGeneration()}
                  disabled={isRetryingGuest}
                  style={[ss.genErrorRetryBtn, { backgroundColor: colors.primary, opacity: isRetryingGuest ? 0.6 : 1 }]}
                >
                  {isRetryingGuest ? <ActivityIndicator size="small" color="#fff" /> : <Text style={ss.genErrorRetryText}>Retry</Text>}
                </Pressable>
              </View>
            )}

            {/* Authenticated restyle error with retry */}
            {user && authRestyleError && (
              <View style={[ss.genErrorBanner, { backgroundColor: colors.secondary }]}>
                <Ionicons name="alert-circle-outline" size={20} color={colors.destructive} />
                <Text style={[ss.genErrorText, { color: colors.foreground }]}>{authRestyleError}</Text>
                <Pressable
                  onPress={() => handleRetryAuthGeneration()}
                  disabled={isRetryingAuth}
                  style={[ss.genErrorRetryBtn, { backgroundColor: colors.primary, opacity: isRetryingAuth ? 0.6 : 1 }]}
                >
                  {isRetryingAuth ? <ActivityIndicator size="small" color="#fff" /> : <Text style={ss.genErrorRetryText}>Retry</Text>}
                </Pressable>
              </View>
            )}

            {designs.map(design => {
              const isSaved = !!activeProject?.variants[design.id];
              const variant = activeProject?.variants[design.id];
               const provenance =
                 variant?.layoutProvenance ??
                 guestResults[design.id]?.layoutProvenance ??
                 design.layoutProvenance;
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
                    <CatalogWarningPanel
                      warnings={
                        safeCatalogWarnings(variant?.catalogWarnings).length
                          ? safeCatalogWarnings(variant?.catalogWarnings)
                          : guestResults[design.id]?.catalogWarnings?.length
                            ? guestResults[design.id].catalogWarnings
                            : catalogWarningsByDesign[design.id]
                      }
                    />
                   {provenance && (
                     <View style={[ss.layoutStatus, { backgroundColor: colors.secondary, borderColor: colors.border, borderRadius: colors.radius }]}>
                       <Ionicons name={provenance === 'measured' ? 'resize-outline' : 'sparkles-outline'} size={16} color={colors.primary} />
                       <View style={ss.layoutStatusCopy}>
                         <Text style={[ss.layoutStatusTitle, { color: colors.foreground }]}>
                           {provenance === 'measured' ? 'MEASURED LAYOUT' : 'ESTIMATED LAYOUT'}
                         </Text>
                         {provenance === 'estimated' && (
                           <Text style={[ss.layoutStatusText, { color: colors.mutedForeground }]}>
                             Furniture scale and placement are approximate because room measurements were not provided.
                           </Text>
                         )}
                       </View>
                     </View>
                   )}
                   {provenance === 'estimated' && projectId && (
                     <Pressable
                       testID={`refine-measurements-${design.id}`}
                       onPress={() => router.push({ pathname: '/room-measurements', params: { projectId, returnToDesigns: '1', refine: '1' } })}
                       style={({ pressed }) => [ss.refineBtn, { borderColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.7 : 1 }]}
                     >
                       <Ionicons name="resize-outline" size={15} color={colors.primary} />
                       <Text style={[ss.refineBtnText, { color: colors.primary }]}>ADD MEASUREMENTS TO REFINE</Text>
                     </Pressable>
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

      {/* Guest signup prompt — shown after an AI design is generated without an account */}
      {showSignupPrompt && (
        <View style={ss.promptOverlay}>
          <View style={[ss.promptCard, { backgroundColor: colors.card, borderRadius: colors.radius }]}>
            <View style={[ss.promptIcon, { backgroundColor: colors.secondary }]}>
              <Ionicons name="bookmark-outline" size={26} color={colors.primary} />
            </View>
            <Text style={[ss.promptTitle, { color: colors.foreground }]}>
              Want to store your design?
            </Text>
            <Text style={[ss.promptText, { color: colors.mutedForeground }]}>
              Create an account here to save your redesign and come back to it anytime.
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

      <TransformationPausedModal
        visible={!!clearanceFailure}
        failure={clearanceFailure}
        saving={isRetryingGuest || isRetryingAuth}
        onMeasurements={() => setShowMeasurementEditor(true)}
        onCancel={() => setClearanceFailure(null)}
      />
      <MeasurementPauseModal
        visible={showMeasurementEditor}
        initialDimensions={activeProject?.roomDimensions ?? currentProject.roomDimensions}
        saving={isRetryingGuest || isRetryingAuth}
        onCancel={() => setShowMeasurementEditor(false)}
        onSave={handleSavePausedMeasurements}
      />
    </View>
  );
}

const ss = StyleSheet.create({
  houseStyleSummary: { marginHorizontal: 20, marginTop: 8, padding: 14, borderWidth: 1, borderRadius: 12 },
  houseStyleEyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  houseStyleTitle: { fontSize: 20, fontFamily: 'CormorantGaramond_700Bold', marginTop: 2 },
  houseStyleCopy: { fontSize: 12, lineHeight: 17, marginTop: 2 },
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
  layoutStatus: { flexDirection: 'row', gap: 10, borderWidth: 1, padding: 12, marginTop: -4, marginBottom: 10 },
  layoutStatusCopy: { flex: 1, gap: 3 },
  layoutStatusTitle: { fontSize: 11, fontFamily: 'Inter_600SemiBold', letterSpacing: 1.2 },
  layoutStatusText: { fontSize: 12, lineHeight: 17, fontFamily: 'Inter_400Regular' },
  refineBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderWidth: 1, paddingVertical: 11, marginTop: -4, marginBottom: 12 },
  refineBtnText: { fontSize: 10, fontFamily: 'Inter_600SemiBold', letterSpacing: 1 },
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
    overflow: 'hidden',
  },
  heroImageInner: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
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
