import React, { useEffect, useRef, useState } from 'react';
import {
  Animated as RNAnimated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type DimensionValue,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { ImageVariant } from '@/context/AppContext';

const RENAME_HINT_KEY = '@nn_rename_hint_dismissed_v1';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

const ITEM_WIDTH = 88;
const ITEM_GAP = 10;
const ITEM_STRIDE = ITEM_WIDTH + ITEM_GAP; // 98px between item origins

/** Pulsing shimmer placeholder — matches the pattern in DesignCard. */
function ShimmerBox({ width, height, borderRadius }: { width: DimensionValue; height: number; borderRadius: number }) {
  const shimmer = useRef(new RNAnimated.Value(0)).current;

  useEffect(() => {
    const loop = RNAnimated.loop(
      RNAnimated.sequence([
        RNAnimated.timing(shimmer, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        RNAnimated.timing(shimmer, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);

  const opacity = shimmer.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0.7] });

  return (
    <RNAnimated.View style={{ width, height, borderRadius, backgroundColor: '#b0b0b0', opacity }} />
  );
}

/** Derive a displayable image source from a variant's storageKey. */
function variantImageSource(storageKey: string) {
  if (storageKey.includes('concept2')) return CONCEPT_IMAGES.concept2;
  return CONCEPT_IMAGES.concept1;
}

interface VariantStripProps {
  variants: ImageVariant[];
  /** Called with the variant id when the user taps the delete button. */
  onDeleteVariant?: (variantId: string) => void;
  /** Called with the variant when the user taps the thumbnail to compare. */
  onVariantPress?: (variant: ImageVariant) => void;
  /** Called when the user renames a variant. */
  onRenameVariant?: (variantId: string, newLabel: string) => void;
  /** Called with the new ordered array of variant IDs when the user reorders. */
  onReorderVariants?: (newOrderVariantIds: string[]) => void;
}

// ---------------------------------------------------------------------------
// DraggableItem
// Renders a single variant thumbnail with drag gesture support.
// ---------------------------------------------------------------------------

interface DraggableItemProps {
  variant: ImageVariant;
  itemIndex: number;
  totalCount: number;
  dragFromIdx: ReturnType<typeof useSharedValue<number>>;
  dragToIdx: ReturnType<typeof useSharedValue<number>>;
  dragOffsetX: ReturnType<typeof useSharedValue<number>>;
  onDragStart: (index: number) => void;
  onDragEnd: (from: number, to: number) => void;
  onPress?: () => void;
  onLongPressForRename?: () => void;
  onDelete?: () => void;
  onEditPress?: () => void;
  canDrag: boolean;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}

function DraggableItem({
  variant,
  itemIndex,
  totalCount,
  dragFromIdx,
  dragToIdx,
  dragOffsetX,
  onDragStart,
  onDragEnd,
  onPress,
  onLongPressForRename,
  onDelete,
  onEditPress,
  canDrag,
  colors,
}: DraggableItemProps) {
  const [imgState, setImgState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const fadeAnim = useRef(new RNAnimated.Value(0)).current;

  const handleLoad = () => {
    setImgState('loaded');
    RNAnimated.timing(fadeAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  };

  const handleError = () => {
    setImgState('error');
  };

  const itemIndexRef = useRef(itemIndex);
  useEffect(() => { itemIndexRef.current = itemIndex; }, [itemIndex]);

  const totalRef = useRef(totalCount);
  useEffect(() => { totalRef.current = totalCount; }, [totalCount]);

  const animStyle = useAnimatedStyle(() => {
    const from = dragFromIdx.value;
    if (from === -1) return {};

    const to = dragToIdx.value;
    const offset = dragOffsetX.value;

    if (itemIndex === from) {
      return {
        transform: [{ translateX: offset }, { scale: withSpring(1.06) }],
        zIndex: 20,
        shadowColor: '#000',
        shadowOpacity: 0.25,
        shadowRadius: 8,
        elevation: 10,
        opacity: 0.95,
      };
    }

    // Shift other items to visually make room for the dragged item
    let shift = 0;
    if (from < to && itemIndex > from && itemIndex <= to) {
      shift = -ITEM_STRIDE;
    } else if (from > to && itemIndex >= to && itemIndex < from) {
      shift = ITEM_STRIDE;
    }

    return {
      transform: [{ translateX: withSpring(shift, { damping: 20, stiffness: 180 }) }],
      zIndex: 0,
    };
  });

  const gesture = React.useMemo(() => {
    if (!canDrag) {
      return Gesture.Tap()
        .onEnd(() => {
          runOnJS(() => onPress?.())();
        });
    }

    const longPress = Gesture.LongPress()
      .minDuration(350)
      .onStart(() => {
        'worklet';
        dragFromIdx.value = itemIndex;
        dragToIdx.value = itemIndex;
        dragOffsetX.value = 0;
        runOnJS(onDragStart)(itemIndex);
      })
      .onFinalize(() => {
        'worklet';
        // If pan never cleaned up (user held then released without moving)
        if (dragFromIdx.value === itemIndex) {
          const from = dragFromIdx.value;
          const to = dragToIdx.value;
          dragFromIdx.value = -1;
          dragOffsetX.value = 0;
          runOnJS(onDragEnd)(from, to);
        }
      });

    const pan = Gesture.Pan()
      .onChange((e) => {
        'worklet';
        if (dragFromIdx.value !== itemIndex) return;
        dragOffsetX.value += e.changeX;
        const n = totalRef.current;
        const newTo = Math.max(
          0,
          Math.min(n - 1, dragFromIdx.value + Math.round(dragOffsetX.value / ITEM_STRIDE))
        );
        dragToIdx.value = newTo;
      })
      .onFinalize(() => {
        'worklet';
        if (dragFromIdx.value !== itemIndex) return;
        const from = dragFromIdx.value;
        const to = dragToIdx.value;
        dragFromIdx.value = -1;
        dragOffsetX.value = 0;
        runOnJS(onDragEnd)(from, to);
      });

    return Gesture.Simultaneous(longPress, pan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canDrag, itemIndex]);

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[
          ss.thumb,
          { borderRadius: colors.radius - 2, borderColor: colors.primary },
          animStyle,
        ]}
      >
        <Pressable
          onPress={onPress}
          onLongPress={onLongPressForRename}
          delayLongPress={400}
          style={{ flex: 1 }}
          accessibilityLabel={`Compare ${variant.label ?? 'variant'}`}
          accessibilityRole="button"
        >
          {/* Shimmer shown while image loads */}
          {imgState === 'loading' && (
            <ShimmerBox width={ITEM_WIDTH} height={72} borderRadius={colors.radius - 4} />
          )}
          {/* Error fallback */}
          {imgState === 'error' && (
            <View style={[ss.thumbImage, ss.thumbErrorPlaceholder, { borderRadius: colors.radius - 4 }]}>
              <Ionicons name="image-outline" size={20} color="rgba(0,0,0,0.3)" />
            </View>
          )}
          <RNAnimated.Image
            source={variantImageSource(variant.storageKey)}
            style={[
              ss.thumbImage,
              { borderRadius: colors.radius - 4, opacity: fadeAnim, position: imgState === 'loading' ? 'absolute' : 'relative' },
            ]}
            resizeMode="cover"
            onLoad={handleLoad}
            onError={handleError}
          />
          {onPress && (
            <View style={ss.compareHint}>
              <Ionicons name="swap-horizontal-outline" size={10} color="#fff" />
            </View>
          )}
          {canDrag && (
            <View style={ss.dragHandle}>
              <Ionicons name="reorder-two-outline" size={10} color="rgba(255,255,255,0.9)" />
            </View>
          )}
          {onEditPress && (
            <Pressable
              onPress={onEditPress}
              hitSlop={6}
              style={[ss.editBtn, { backgroundColor: colors.background }]}
              accessibilityLabel="Rename variant"
              accessibilityRole="button"
            >
              <Ionicons name="pencil-outline" size={10} color={colors.foreground} />
            </Pressable>
          )}
          {onDelete && (
            <Pressable
              onPress={onDelete}
              hitSlop={6}
              style={[ss.deleteBtn, { backgroundColor: colors.background }]}
              accessibilityLabel="Delete variant"
              accessibilityRole="button"
            >
              <Ionicons name="close" size={11} color={colors.foreground} />
            </Pressable>
          )}
          {variant.label ? (
            <Text
              style={[ss.thumbLabel, { color: colors.foreground }]}
              numberOfLines={1}
            >
              {variant.label}
            </Text>
          ) : null}
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

// ---------------------------------------------------------------------------
// VariantStrip
// ---------------------------------------------------------------------------

export function VariantStrip({
  variants,
  onDeleteVariant,
  onVariantPress,
  onRenameVariant,
  onReorderVariants,
}: VariantStripProps) {
  const colors = useColors();
  const [renamingVariant, setRenamingVariant] = useState<ImageVariant | null>(null);
  const [renameText, setRenameText] = useState('');
  const [showRenameHint, setShowRenameHint] = useState(false);
  const [scrollEnabled, setScrollEnabled] = useState(true);

  // Local display order — mirrors `variants` prop but allows optimistic reorder UI
  const [localVariants, setLocalVariants] = useState<ImageVariant[]>(variants);

  // Sync local order when parent variants change (add/remove/rename), but preserve
  // any custom ordering the user has applied.
  useEffect(() => {
    setLocalVariants(prev => {
      // Keep existing order for items that are still present; append new items at end
      const existingIds = prev.map(v => v.id);
      const incomingMap = new Map(variants.map(v => [v.id, v]));
      const reordered = existingIds
        .filter(id => incomingMap.has(id))
        .map(id => incomingMap.get(id)!);
      const newItems = variants.filter(v => !existingIds.includes(v.id));
      return [...reordered, ...newItems];
    });
  }, [variants]);

  // Shared values for drag state (-1 = inactive)
  const dragFromIdx = useSharedValue(-1);
  const dragToIdx = useSharedValue(-1);
  const dragOffsetX = useSharedValue(0);

  useEffect(() => {
    AsyncStorage.getItem(RENAME_HINT_KEY).then(val => {
      if (!val) setShowRenameHint(true);
    }).catch(() => {});
  }, []);

  if (!variants.length) return null;

  const canDrag = !!onReorderVariants && localVariants.length > 1;

  function handleDragStart(index: number) {
    setScrollEnabled(false);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }

  function handleDragEnd(from: number, to: number) {
    setScrollEnabled(true);
    if (from === to) return;
    setLocalVariants(prev => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      onReorderVariants?.(next.map(v => v.id));
      return next;
    });
  }

  function openRename(v: ImageVariant) {
    setRenamingVariant(v);
    setRenameText(v.label ?? '');
  }

  function confirmRename() {
    if (!renamingVariant) return;
    const trimmed = renameText.trim();
    if (trimmed && trimmed !== renamingVariant.label) {
      onRenameVariant?.(renamingVariant.id, trimmed);
      if (showRenameHint) {
        setShowRenameHint(false);
        AsyncStorage.setItem(RENAME_HINT_KEY, '1').catch(() => {});
      }
    }
    setRenamingVariant(null);
  }

  function cancelRename() {
    setRenamingVariant(null);
  }

  return (
    <View style={ss.container}>
      <View style={ss.headerRow}>
        <Ionicons name="checkmark-circle" size={14} color={colors.primary} />
        <Text style={[ss.heading, { color: colors.mutedForeground }]}>
          SAVED VARIANTS ({localVariants.length})
        </Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEnabled={scrollEnabled}
        contentContainerStyle={ss.scroll}
      >
        {localVariants.map((v, idx) => (
          <DraggableItem
            key={v.id}
            variant={v}
            itemIndex={idx}
            totalCount={localVariants.length}
            dragFromIdx={dragFromIdx}
            dragToIdx={dragToIdx}
            dragOffsetX={dragOffsetX}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onPress={onVariantPress ? () => onVariantPress(v) : undefined}
            onLongPressForRename={onRenameVariant ? () => openRename(v) : undefined}
            onDelete={onDeleteVariant ? () => onDeleteVariant(v.id) : undefined}
            onEditPress={onRenameVariant ? () => openRename(v) : undefined}
            canDrag={canDrag}
            colors={colors}
          />
        ))}
      </ScrollView>

      {/* Hints row */}
      <View style={ss.hintsRow}>
        {showRenameHint && onRenameVariant && (
          <View style={ss.renameHint}>
            <Ionicons name="hand-left-outline" size={11} color={colors.mutedForeground} />
            <Text style={[ss.renameHintText, { color: colors.mutedForeground }]}>
              Long-press to rename a variant
            </Text>
          </View>
        )}
        {canDrag && (
          <View style={ss.renameHint}>
            <Ionicons name="reorder-two-outline" size={11} color={colors.mutedForeground} />
            <Text style={[ss.renameHintText, { color: colors.mutedForeground }]}>
              Hold & drag to reorder
            </Text>
          </View>
        )}
      </View>

      {/* Rename modal */}
      <Modal
        visible={renamingVariant !== null}
        transparent
        animationType="fade"
        onRequestClose={cancelRename}
      >
        <Pressable style={ss.modalBackdrop} onPress={cancelRename}>
          <Pressable
            style={[ss.modalCard, { backgroundColor: colors.card, borderRadius: colors.radius }]}
            onPress={() => {}}
          >
            <Text style={[ss.modalTitle, { color: colors.foreground }]}>Rename Variant</Text>
            <TextInput
              style={[
                ss.modalInput,
                {
                  color: colors.foreground,
                  borderColor: colors.border,
                  borderRadius: colors.radius - 4,
                  backgroundColor: colors.background,
                },
              ]}
              value={renameText}
              onChangeText={setRenameText}
              placeholder="e.g. Morning light look"
              placeholderTextColor={colors.mutedForeground}
              autoFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={confirmRename}
            />
            <View style={ss.modalActions}>
              <Pressable
                onPress={cancelRename}
                style={[ss.modalBtn, { borderColor: colors.border }]}
              >
                <Text style={[ss.modalBtnText, { color: colors.mutedForeground }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={confirmRename}
                style={[ss.modalBtn, ss.modalBtnPrimary, { backgroundColor: colors.primary }]}
              >
                <Text style={[ss.modalBtnText, { color: '#fff' }]}>Save</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const ss = StyleSheet.create({
  container: {
    marginTop: 4,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 8,
  },
  heading: {
    fontSize: 10,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 1.4,
  },
  scroll: {
    gap: 10,
    paddingRight: 4,
  },
  thumb: {
    width: 88,
    borderWidth: 1.5,
    overflow: 'visible', // allow shadow to show during drag
  },
  thumbImage: {
    width: ITEM_WIDTH,
    height: 72,
    overflow: 'hidden',
  },
  thumbErrorPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#e0e0e0',
  },
  editBtn: {
    position: 'absolute',
    top: 4,
    left: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  deleteBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  dragHandle: {
    position: 'absolute',
    bottom: 22,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 4,
    padding: 2,
  },
  thumbLabel: {
    fontSize: 10,
    fontFamily: 'Inter_400Regular',
    paddingHorizontal: 6,
    paddingVertical: 4,
    textAlign: 'center',
  },
  compareHint: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderRadius: 4,
    padding: 3,
  },
  hintsRow: {
    flexDirection: 'column',
    gap: 4,
    marginTop: 6,
  },
  renameHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  renameHintText: {
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
  },
  // Modal styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  modalCard: {
    width: '100%',
    padding: 20,
    gap: 14,
  },
  modalTitle: {
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  modalInput: {
    height: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
  },
  modalBtn: {
    flex: 1,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  modalBtnPrimary: {
    borderWidth: 0,
  },
  modalBtnText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
});
