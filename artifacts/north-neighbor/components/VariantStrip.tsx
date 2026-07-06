import React, { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { ImageVariant } from '@/context/AppContext';

const RENAME_HINT_KEY = '@nn_rename_hint_dismissed_v1';

const CONCEPT_IMAGES = {
  concept1: require('../assets/images/design-concept.jpg'),
  concept2: require('../assets/images/hero-room.jpg'),
};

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
}

export function VariantStrip({
  variants,
  onDeleteVariant,
  onVariantPress,
  onRenameVariant,
}: VariantStripProps) {
  const colors = useColors();
  const [renamingVariant, setRenamingVariant] = useState<ImageVariant | null>(null);
  const [renameText, setRenameText] = useState('');
  const [showRenameHint, setShowRenameHint] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(RENAME_HINT_KEY).then(val => {
      if (!val) setShowRenameHint(true);
    }).catch(() => {});
  }, []);

  if (!variants.length) return null;

  function openRename(v: ImageVariant) {
    setRenamingVariant(v);
    setRenameText(v.label ?? '');
  }

  function confirmRename() {
    if (!renamingVariant) return;
    const trimmed = renameText.trim();
    if (trimmed && trimmed !== renamingVariant.label) {
      onRenameVariant?.(renamingVariant.id, trimmed);
      // Dismiss the hint permanently once the user renames for the first time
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
          SAVED VARIANTS ({variants.length})
        </Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={ss.scroll}
      >
        {variants.map(v => (
          <Pressable
            key={v.id}
            onPress={() => onVariantPress?.(v)}
            onLongPress={() => onRenameVariant && openRename(v)}
            delayLongPress={400}
            style={({ pressed }) => [
              ss.thumb,
              { borderRadius: colors.radius - 2, borderColor: colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
            accessibilityLabel={`Compare ${v.label ?? 'variant'}`}
            accessibilityRole="button"
          >
            <Image
              source={variantImageSource(v.storageKey)}
              style={[ss.thumbImage, { borderRadius: colors.radius - 4 }]}
              resizeMode="cover"
            />
            {onVariantPress && (
              <View style={ss.compareHint}>
                <Ionicons name="swap-horizontal-outline" size={10} color="#fff" />
              </View>
            )}
            {onRenameVariant && (
              <Pressable
                onPress={() => openRename(v)}
                hitSlop={6}
                style={[ss.editBtn, { backgroundColor: colors.background }]}
                accessibilityLabel="Rename variant"
                accessibilityRole="button"
              >
                <Ionicons name="pencil-outline" size={10} color={colors.foreground} />
              </Pressable>
            )}
            {onDeleteVariant && (
              <Pressable
                onPress={() => onDeleteVariant(v.id)}
                hitSlop={6}
                style={[ss.deleteBtn, { backgroundColor: colors.background }]}
                accessibilityLabel="Delete variant"
                accessibilityRole="button"
              >
                <Ionicons name="close" size={11} color={colors.foreground} />
              </Pressable>
            )}
            {v.label ? (
              <Text
                style={[ss.thumbLabel, { color: colors.foreground }]}
                numberOfLines={1}
              >
                {v.label}
              </Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>

      {/* Long-press rename hint — shown once until the user renames */}
      {showRenameHint && onRenameVariant && (
        <View style={ss.renameHint}>
          <Ionicons name="hand-left-outline" size={11} color={colors.mutedForeground} />
          <Text style={[ss.renameHintText, { color: colors.mutedForeground }]}>
            Long-press to rename a variant
          </Text>
        </View>
      )}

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
            onPress={() => {}} // swallow tap so card doesn't dismiss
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
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: 72,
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
  renameHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 6,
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
