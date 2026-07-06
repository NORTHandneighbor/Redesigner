import React from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useColors } from '@/hooks/useColors';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { useAppContext } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { getListHomeImagesQueryOptions } from '@workspace/api-client-react';

export default function LibraryScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setCurrentRoomImage } = useAppContext();
  const { user } = useAuth();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const { data: images, isLoading, error, refetch } = useQuery({
    ...getListHomeImagesQueryOptions(),
    enabled: !!user,
    retry: 1,
  });

  const handleSelect = (storageKey: string, imageId: string) => {
    const serveUrl = buildStorageUrl(storageKey);
    setCurrentRoomImage(serveUrl, storageKey, imageId);
    router.push('/choose-style');
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[ss.header, { paddingTop: topPad + 12 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="arrow-back" size={24} color={colors.foreground} />
        </Pressable>
        <Text style={[ss.headerTitle, { color: colors.foreground }]}>My Room Photos</Text>
        <Pressable onPress={() => router.push('/upload')} hitSlop={10}>
          <Ionicons name="add" size={26} color={colors.primary} />
        </Pressable>
      </View>

      {!user ? (
        <View style={ss.empty}>
          <Ionicons name="lock-closed-outline" size={48} color={colors.border} />
          <Text style={[ss.emptyTitle, { color: colors.foreground }]}>Sign in required</Text>
          <Text style={[ss.emptyText, { color: colors.mutedForeground }]}>
            Create an account to save your room photos across devices.
          </Text>
          <Pressable
            onPress={() => router.push('/auth/login')}
            style={({ pressed }) => [
              ss.cta,
              { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={ss.ctaText}>SIGN IN</Text>
          </Pressable>
        </View>
      ) : isLoading ? (
        <View style={ss.empty}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[ss.emptyText, { color: colors.mutedForeground, marginTop: 12 }]}>
            Loading your photos…
          </Text>
        </View>
      ) : error ? (
        <View style={ss.empty}>
          <Ionicons name="alert-circle-outline" size={48} color={colors.border} />
          <Text style={[ss.emptyTitle, { color: colors.foreground }]}>Couldn't load photos</Text>
          <Pressable
            onPress={() => refetch()}
            style={({ pressed }) => [
              ss.cta,
              { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={ss.ctaText}>RETRY</Text>
          </Pressable>
        </View>
      ) : !images || images.length === 0 ? (
        <View style={ss.empty}>
          <Ionicons name="images-outline" size={48} color={colors.border} />
          <Text style={[ss.emptyTitle, { color: colors.foreground }]}>No photos yet</Text>
          <Text style={[ss.emptyText, { color: colors.mutedForeground }]}>
            Upload your first room photo to get started.
          </Text>
          <Pressable
            onPress={() => router.push('/upload')}
            style={({ pressed }) => [
              ss.cta,
              { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={ss.ctaText}>UPLOAD A PHOTO</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={images}
          keyExtractor={item => item.id}
          numColumns={2}
          contentContainerStyle={[ss.grid, { paddingBottom: bottomPad + 20 }]}
          columnWrapperStyle={ss.row}
          renderItem={({ item }) => {
            const url = buildStorageUrl(item.storageKey);
            const ago = (() => {
              const diff = Date.now() - new Date(item.createdAt).getTime();
              const days = Math.floor(diff / 86400000);
              if (days === 0) return 'Today';
              if (days === 1) return 'Yesterday';
              return `${days}d ago`;
            })();
            return (
              <Pressable
                onPress={() => handleSelect(item.storageKey, item.id)}
                style={({ pressed }) => [
                  ss.thumb,
                  {
                    backgroundColor: colors.secondary,
                    borderRadius: colors.radius,
                    borderColor: colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Image
                  source={{ uri: url }}
                  style={ss.thumbImg}
                  resizeMode="cover"
                />
                <View style={[ss.thumbOverlay, { backgroundColor: colors.card + 'cc' }]}>
                  <Text style={[ss.thumbDate, { color: colors.mutedForeground }]}>{ago}</Text>
                </View>
              </Pressable>
            );
          }}
        />
      )}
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
  grid: {
    paddingHorizontal: 12,
    paddingTop: 12,
    gap: 10,
  },
  row: {
    gap: 10,
    justifyContent: 'space-between',
  },
  thumb: {
    flex: 1,
    height: 160,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  thumbOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  thumbDate: {
    fontSize: 11,
    fontFamily: 'Inter_400Regular',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    gap: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
    marginTop: 8,
    textAlign: 'center',
  },
  emptyText: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 20,
  },
  cta: {
    paddingHorizontal: 24,
    paddingVertical: 14,
    marginTop: 8,
  },
  ctaText: {
    color: '#fff',
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
});
