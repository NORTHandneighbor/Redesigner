/**
 * CropModal — a full-screen modal that lets users zoom, pan, and rotate an
 * image before confirming.  The crop frame is fixed at 4:3 in the centre of
 * the screen; the user moves the image underneath it.  On "Done" the visible
 * region is extracted with expo-image-manipulator and returned as a new URI.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import * as ImageManipulator from 'expo-image-manipulator';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';

// ─── constants ────────────────────────────────────────────────────────────────
const SCREEN_W = Dimensions.get('window').width;
const SCREEN_H = Dimensions.get('window').height;

// Crop frame is full-width minus 24px padding on each side, 4:3 aspect ratio
const CROP_W = SCREEN_W - 48;
const CROP_H = Math.round(CROP_W * (3 / 4));

// How far from the screen centre the crop frame sits (vertically slightly above centre)
const FRAME_CENTER_Y_OFFSET = -30;

// Fine-rotation slider track width
const SLIDER_W = SCREEN_W - 96;

// ─── types ────────────────────────────────────────────────────────────────────
interface CropModalProps {
  visible: boolean;
  imageUri: string | null;
  onConfirm: (croppedUri: string) => void;
  onCancel: () => void;
}

// ─── component ────────────────────────────────────────────────────────────────
export function CropModal({ visible, imageUri, onConfirm, onCancel }: CropModalProps) {
  const colors = useColors();

  // Natural image dimensions
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  // Rotation in 90° increments (applied via manipulator, not CSS)
  const [rotation, setRotation] = useState(0); // 0 | 90 | 180 | 270

  // Fine rotation from slider: -45° to +45°
  const [fineRotation, setFineRotation] = useState(0);

  // Processing state while manipulator runs
  const [processing, setProcessing] = useState(false);

  // Shared animated values for pan + pinch + rotation
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const scale = useSharedValue(1);
  const rotDeg = useSharedValue(0); // drives the 90° live rotation preview
  const fineRotDeg = useSharedValue(0); // drives the fine rotation preview
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);

  // Slider thumb position (0..SLIDER_W), starts in the centre
  const [thumbX, setThumbX] = useState(SLIDER_W / 2);

  // Tracks whether the slider is currently held in the snap zone (to fire haptic only once on entry)
  const isSnapped = useRef(false);

  // ── reset state whenever the modal opens ──────────────────────────────────
  useEffect(() => {
    if (visible && imageUri) {
      setRotation(0);
      setFineRotation(0);
      setProcessing(false);
      setNaturalSize(null);
      setThumbX(SLIDER_W / 2);
      isSnapped.current = false;
      translateX.value = 0;
      translateY.value = 0;
      scale.value = 1;
      rotDeg.value = 0;
      fineRotDeg.value = 0;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
      savedScale.value = 1;

      Image.getSize(
        imageUri,
        (w, h) => setNaturalSize({ w, h }),
        () => setNaturalSize({ w: 4, h: 3 }), // fallback avoids divide-by-zero
      );
    }
  }, [visible, imageUri]);

  // ── once natural size loads, set scale so image covers the crop frame ─────
  // scale.value is the ONE source of truth for screen-pixels-per-image-pixel.
  // Rendering the image at its natural pixel dimensions means scale IS the
  // total zoom factor — no separate initialScale multiplier needed in handleDone.
  useEffect(() => {
    if (naturalSize) {
      const base = initialScale(naturalSize.w, naturalSize.h, 0);
      scale.value = base;
      savedScale.value = base;
    }
  }, [naturalSize]);

  // ── derive initial scale so the image *covers* the crop frame ─────────────
  const initialScale = useCallback(
    (natW: number, natH: number, rot: number): number => {
      // After 90°/270° rotation the width/height are swapped
      const w = rot % 180 === 0 ? natW : natH;
      const h = rot % 180 === 0 ? natH : natW;
      return Math.max(CROP_W / w, CROP_H / h);
    },
    [],
  );

  // ── gestures ──────────────────────────────────────────────────────────────
  const panGesture = Gesture.Pan()
    .onStart(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    })
    .onUpdate(e => {
      translateX.value = savedTranslateX.value + e.translationX;
      translateY.value = savedTranslateY.value + e.translationY;
    })
    .onEnd(() => {
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    });

  const pinchGesture = Gesture.Pinch()
    .onStart(e => {
      savedScale.value = scale.value;
      pinchFocalX.value = e.focalX - SCREEN_W / 2;
      pinchFocalY.value = e.focalY - SCREEN_H / 2 - FRAME_CENTER_Y_OFFSET;
    })
    .onUpdate(e => {
      const newScale = Math.max(0.3, Math.min(8, savedScale.value * e.scale));
      // Adjust translation so zoom pivots around the pinch focal point
      const scaleDiff = newScale / scale.value;
      translateX.value = pinchFocalX.value + (translateX.value - pinchFocalX.value) * scaleDiff;
      translateY.value = pinchFocalY.value + (translateY.value - pinchFocalY.value) * scaleDiff;
      scale.value = newScale;
    })
    .onEnd(() => {
      savedScale.value = scale.value;
    });

  const composed = Gesture.Simultaneous(panGesture, pinchGesture);

  // Single transform array: translate (outermost) → scale → rotate (innermost).
  // Fine rotation is added to the 90° step so both are previewed together.
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
      { rotate: `${rotDeg.value + fineRotDeg.value}deg` },
    ],
  }));

  // ── rotation handlers ─────────────────────────────────────────────────────
  // Re-fit the image to the new orientation each time the user rotates, keeping
  // scale.value consistent with the "screen pixels per image pixel" model.
  // Fine rotation is reset on each 90° step to avoid compound confusion.
  const refit = (newRot: number) => {
    if (!naturalSize) return;
    const base = initialScale(naturalSize.w, naturalSize.h, newRot);
    scale.value = withSpring(base, { damping: 20, stiffness: 200 });
    savedScale.value = base;
    translateX.value = withSpring(0, { damping: 20 });
    translateY.value = withSpring(0, { damping: 20 });
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;
  };

  const rotateLeft = () => {
    const next = (rotDeg.value + 270) % 360;
    rotDeg.value = next;
    fineRotDeg.value = 0;
    setRotation(next);
    setFineRotation(0);
    setThumbX(SLIDER_W / 2);
    isSnapped.current = false;
    refit(next);
  };

  const rotateRight = () => {
    const next = (rotDeg.value + 90) % 360;
    rotDeg.value = next;
    fineRotDeg.value = 0;
    setRotation(next);
    setFineRotation(0);
    setThumbX(SLIDER_W / 2);
    isSnapped.current = false;
    refit(next);
  };

  // ── reset zoom/pan ────────────────────────────────────────────────────────
  const resetTransform = () => {
    const nat = naturalSize;
    if (!nat) return;
    const s = initialScale(nat.w, nat.h, rotation);
    scale.value = withSpring(s, { damping: 20, stiffness: 200 });
    translateX.value = withSpring(0, { damping: 20 });
    translateY.value = withSpring(0, { damping: 20 });
    savedScale.value = s;
    savedTranslateX.value = 0;
    savedTranslateY.value = 0;
  };

  // ── fine-rotation slider ───────────────────────────────────────────────────
  // Maps thumbX (0..SLIDER_W) → degrees (-45..+45).
  const xToDeg = (x: number): number => {
    const clamped = Math.max(0, Math.min(SLIDER_W, x));
    return Math.round((clamped / SLIDER_W) * 90 - 45);
  };

  // Snap zone: if the slider lands within ±2° of centre, lock it to exactly 0°
  const SNAP_DEG = 2;

  const applySliderX = (x: number) => {
    const clamped = Math.max(0, Math.min(SLIDER_W, x));
    const deg = xToDeg(clamped);

    if (Math.abs(deg) <= SNAP_DEG) {
      // Entering the snap zone — fire haptic only on the first frame of entry
      if (!isSnapped.current) {
        isSnapped.current = true;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      setThumbX(SLIDER_W / 2);
      setFineRotation(0);
      fineRotDeg.value = 0;
    } else {
      isSnapped.current = false;
      setThumbX(clamped);
      setFineRotation(deg);
      fineRotDeg.value = deg;
    }
  };

  const sliderResponder = {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderGrant: (e: any) => {
      applySliderX(e.nativeEvent.locationX);
    },
    onResponderMove: (e: any) => {
      applySliderX(e.nativeEvent.locationX);
    },
  };

  const fineLabel =
    fineRotation === 0 ? '0°' : fineRotation > 0 ? `+${fineRotation}°` : `${fineRotation}°`;

  // ── apply the crop via expo-image-manipulator ─────────────────────────────
  const handleDone = async () => {
    if (!imageUri || !naturalSize) return;
    setProcessing(true);
    try {
      const nat = naturalSize;
      const rot = rotation;
      const fine = fineRotation;

      // Step 1: apply total rotation (90° step + fine adjustment).
      // The manipulator rotates CW in degrees.
      let actions: ImageManipulator.Action[] = [];
      const totalRot = rot + fine;
      if (totalRot !== 0) {
        actions.push({ rotate: totalRot });
      }

      // Step 2: compute the bounding-box dimensions of the rotated image.
      //
      // When the manipulator rotates by `totalRot` degrees the output image
      // is a bounding-box–sized canvas:
      //   outputW = |natW·cos θ| + |natH·sin θ|
      //   outputH = |natW·sin θ| + |natH·cos θ|
      //
      // The CSS preview transform applies the same rotation, so both the
      // on-screen image and the manipulator output share the same centre.
      // The rotation therefore cancels in the inverse mapping — only the
      // scale and translate remain, making the crop math angle-independent:
      //
      //   cropOrigin = (frameTL_screen − imgCentre_screen) / scale + (outputW/2, outputH/2)
      //   cropSize   = frameSize / scale
      //
      // This holds exactly for any angle, including 90°/180°/270° multiples.
      const θ = (totalRot * Math.PI) / 180;
      const cosθ = Math.abs(Math.cos(θ));
      const sinθ = Math.abs(Math.sin(θ));
      const outputW = nat.w * cosθ + nat.h * sinθ;
      const outputH = nat.w * sinθ + nat.h * cosθ;

      // Step 3: map the crop frame from screen space to rotated-image space.
      const totalScale = scale.value;

      const imgCentreScreenX = SCREEN_W / 2 + translateX.value;
      const imgCentreScreenY = SCREEN_H / 2 + FRAME_CENTER_Y_OFFSET + translateY.value;

      const frameLeft = SCREEN_W / 2 - CROP_W / 2;
      const frameTop  = SCREEN_H / 2 + FRAME_CENTER_Y_OFFSET - CROP_H / 2;

      const originX = (frameLeft - imgCentreScreenX) / totalScale + outputW / 2;
      const originY = (frameTop  - imgCentreScreenY) / totalScale + outputH / 2;

      // Clamp to image bounds
      const clampedOriginX = Math.max(0, Math.min(outputW - 1, originX));
      const clampedOriginY = Math.max(0, Math.min(outputH - 1, originY));
      const cropWidth  = Math.max(1, Math.min(outputW - clampedOriginX, CROP_W / totalScale));
      const cropHeight = Math.max(1, Math.min(outputH - clampedOriginY, CROP_H / totalScale));

      actions.push({
        crop: {
          originX: Math.round(clampedOriginX),
          originY: Math.round(clampedOriginY),
          width: Math.round(cropWidth),
          height: Math.round(cropHeight),
        },
      });

      const result = await ImageManipulator.manipulateAsync(imageUri, actions, {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.JPEG,
      });

      onConfirm(result.uri);
    } catch (err) {
      console.error('Crop error:', err);
      // Fall back to original URI so the user isn't blocked
      onConfirm(imageUri);
    } finally {
      setProcessing(false);
    }
  };

  // ── image source ──────────────────────────────────────────────────────────
  // We apply CSS rotation so the user sees the result immediately; the actual
  // pixel rotation is done in the manipulator step.
  const imageSource = imageUri ? { uri: imageUri } : null;

  if (!imageSource) return null;

  // Image renders at natural pixel dimensions (layout points = image pixels).
  // The animated scale transform is the sole zoom factor, starting at initialScale
  // so the image covers the crop frame without any separate scaling pass.
  const displayW = naturalSize?.w ?? SCREEN_W;
  const displayH = naturalSize?.h ?? SCREEN_H;

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={onCancel}>
      <GestureHandlerRootView style={[ss.root, { backgroundColor: '#000' }]}>
        {/* ── gesture area ── */}
        <GestureDetector gesture={composed}>
          <Animated.View style={[ss.imageContainer, { top: FRAME_CENTER_Y_OFFSET }]}>
            <Animated.Image
              source={imageSource}
              style={[
                ss.image,
                { width: displayW, height: displayH },
                animatedStyle,
              ]}
              resizeMode="contain"
            />
          </Animated.View>
        </GestureDetector>

        {/* ── crop frame overlay ── */}
        <View style={ss.overlayWrapper} pointerEvents="none">
          {/* Top dim */}
          <View
            style={[
              ss.dimRegion,
              {
                height: SCREEN_H / 2 + FRAME_CENTER_Y_OFFSET - CROP_H / 2,
                width: SCREEN_W,
                top: 0,
              },
            ]}
          />
          {/* Middle row */}
          <View
            style={[
              ss.dimRow,
              {
                top: SCREEN_H / 2 + FRAME_CENTER_Y_OFFSET - CROP_H / 2,
                height: CROP_H,
              },
            ]}
          >
            {/* Left dim */}
            <View style={[ss.dimRegion, { width: (SCREEN_W - CROP_W) / 2, height: CROP_H }]} />
            {/* Crop frame border */}
            <View style={[ss.cropFrame, { width: CROP_W, height: CROP_H }]}>
              {/* Corner marks */}
              <View style={[ss.corner, ss.cornerTL]} />
              <View style={[ss.corner, ss.cornerTR]} />
              <View style={[ss.corner, ss.cornerBL]} />
              <View style={[ss.corner, ss.cornerBR]} />
            </View>
            {/* Right dim */}
            <View style={[ss.dimRegion, { width: (SCREEN_W - CROP_W) / 2, height: CROP_H }]} />
          </View>
          {/* Bottom dim */}
          <View
            style={[
              ss.dimRegion,
              {
                height: SCREEN_H / 2 - FRAME_CENTER_Y_OFFSET - CROP_H / 2,
                width: SCREEN_W,
                bottom: 0,
              },
            ]}
          />
        </View>

        {/* ── header ── */}
        <View style={ss.header}>
          <Pressable onPress={onCancel} hitSlop={12} style={ss.headerBtn}>
            <Text style={ss.cancelText}>Cancel</Text>
          </Pressable>
          <Text style={ss.headerTitle}>Adjust Photo</Text>
          <Pressable onPress={handleDone} hitSlop={12} style={ss.headerBtn} disabled={processing}>
            {processing ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={[ss.doneText, { color: '#fff' }]}>Done</Text>
            )}
          </Pressable>
        </View>

        {/* ── fine-rotation slider ── */}
        <View style={ss.sliderSection}>
          <Text style={ss.sliderLabel}>{fineLabel}</Text>
          <View style={[ss.sliderTrack, { width: SLIDER_W }]} {...sliderResponder}>
            {/* Left fill */}
            <View style={[ss.sliderFill, { width: thumbX }]} />
            {/* Centre tick */}
            <View style={ss.sliderCentreTick} />
            {/* Thumb */}
            <View style={[ss.sliderThumb, { left: thumbX - 12 }]} />
          </View>
          <View style={[ss.sliderEndLabels, { width: SLIDER_W }]}>
            <Text style={ss.sliderEndText}>-45°</Text>
            <Text style={ss.sliderEndText}>+45°</Text>
          </View>
        </View>

        {/* ── toolbar ── */}
        <View style={ss.toolbar}>
          <Pressable onPress={rotateLeft} style={ss.toolBtn} hitSlop={8}>
            <Ionicons name="refresh-outline" size={22} color="#fff" style={{ transform: [{ scaleX: -1 }] }} />
            <Text style={ss.toolLabel}>Rotate L</Text>
          </Pressable>

          <Pressable onPress={resetTransform} style={ss.toolBtn} hitSlop={8}>
            <Ionicons name="expand-outline" size={22} color="#fff" />
            <Text style={ss.toolLabel}>Reset</Text>
          </Pressable>

          <Pressable onPress={rotateRight} style={ss.toolBtn} hitSlop={8}>
            <Ionicons name="refresh-outline" size={22} color="#fff" />
            <Text style={ss.toolLabel}>Rotate R</Text>
          </Pressable>
        </View>

        {/* ── hint ── */}
        <Text style={ss.hint}>Pinch to zoom · Drag to reposition</Text>
      </GestureHandlerRootView>
    </Modal>
  );
}

// ─── styles ───────────────────────────────────────────────────────────────────
const CORNER = 20;
const BORDER = 2.5;

const ss = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageContainer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    // sizing applied inline from naturalSize
  },
  overlayWrapper: {
    ...StyleSheet.absoluteFillObject,
  },
  dimRegion: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    position: 'absolute',
  },
  dimRow: {
    position: 'absolute',
    flexDirection: 'row',
    left: 0,
    right: 0,
  },
  cropFrame: {
    borderWidth: BORDER,
    borderColor: 'rgba(255,255,255,0.85)',
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderColor: '#fff',
  },
  cornerTL: {
    top: -BORDER,
    left: -BORDER,
    borderTopWidth: 3,
    borderLeftWidth: 3,
  },
  cornerTR: {
    top: -BORDER,
    right: -BORDER,
    borderTopWidth: 3,
    borderRightWidth: 3,
  },
  cornerBL: {
    bottom: -BORDER,
    left: -BORDER,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
  },
  cornerBR: {
    bottom: -BORDER,
    right: -BORDER,
    borderBottomWidth: 3,
    borderRightWidth: 3,
  },
  header: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 56 : 36,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  headerBtn: {
    minWidth: 56,
    alignItems: 'center',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.2,
  },
  cancelText: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  doneText: {
    fontSize: 15,
    fontFamily: 'Inter_600SemiBold',
  },
  // ── fine-rotation slider ──────────────────────────────────────────────────
  sliderSection: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 140 : 120,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 6,
  },
  sliderLabel: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.3,
    minWidth: 42,
    textAlign: 'center',
  },
  sliderTrack: {
    height: 28,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 14,
    overflow: 'visible',
    position: 'relative',
    justifyContent: 'center',
  },
  sliderFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderRadius: 14,
  },
  sliderCentreTick: {
    position: 'absolute',
    left: '50%',
    top: 6,
    bottom: 6,
    width: 1.5,
    backgroundColor: 'rgba(255,255,255,0.5)',
    marginLeft: -0.75,
  },
  sliderThumb: {
    position: 'absolute',
    top: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
    elevation: 4,
  },
  sliderEndLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sliderEndText: {
    color: 'rgba(255,255,255,0.4)',
    fontSize: 10,
    fontFamily: 'Inter_400Regular',
  },
  // ── toolbar ───────────────────────────────────────────────────────────────
  toolbar: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 60 : 40,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-evenly',
    paddingHorizontal: 24,
  },
  toolBtn: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  toolLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
  },
  hint: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 116 : 96,
    color: 'rgba(255,255,255,0.45)',
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
  },
});
