import React from 'react';
import { Image, ImageSourcePropType, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { StyleOption } from '@/context/AppContext';

interface StyleCardProps {
  style: StyleOption;
  image: ImageSourcePropType;
  selected: boolean;
  onPress: () => void;
}

export function StyleCard({ style, image, selected, onPress }: StyleCardProps) {
  const colors = useColors();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        ss.card,
        {
          borderColor: selected ? colors.primary : 'transparent',
          borderWidth: 2.5,
          borderRadius: colors.radius,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Image source={image} style={[ss.image, { borderRadius: colors.radius - 2 }]} resizeMode="cover" />
      {selected && (
        <View style={[ss.checkBadge, { backgroundColor: colors.primary }]}>
          <Ionicons name="checkmark" size={12} color="#fff" />
        </View>
      )}
      <View style={[ss.label, { backgroundColor: 'rgba(44,36,22,0.55)' }]}>
        <Text style={ss.labelText}>{style.label.toUpperCase()}</Text>
      </View>
    </Pressable>
  );
}

const ss = StyleSheet.create({
  card: {
    width: '48%',
    aspectRatio: 1,
    overflow: 'hidden',
    marginBottom: 8,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  checkBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingVertical: 6,
    alignItems: 'center',
  },
  labelText: {
    color: '#fff',
    fontSize: 10,
    fontFamily: 'PlayfairDisplay_700Bold',
    letterSpacing: 1.5,
  },
});
