import React, { useRef, useState } from 'react';
import {
  Animated,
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
import { useColors } from '@/hooks/useColors';
import { useAppContext, Project, ImageVariant } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { VariantStrip } from '@/components/VariantStrip';
import { VariantCompareModal } from '@/components/VariantCompareModal';
import { ShimmerBox } from '@/components/ShimmerBox';

const CONCEPT_IMAGES = {
  concept1: require('../../assets/images/design-concept.jpg'),
  concept2: require('../../assets/images/hero-room.jpg'),
};

function variantAfterSource(storageKey: string) {
  if (storageKey.startsWith('/objects/')) return null; // handled via URL
  if (storageKey.includes('concept2')) return CONCEPT_IMAGES.concept2;
  return CONCEPT_IMAGES.concept1;
}

function ProjectCard({
  project,
  onVariantPress,
}: {
  project: Project;
  onVariantPress: (variant: ImageVariant, project: Project) => void;
}) {
  const colors = useColors();
  const { token } = useAuth();
  const [imgState, setImgState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const variants = Object.values(project.variants);

  const ago = (iso: string) => {
    const diff = Date.now() - new Date(iso).getTime();
    const days = Math.floor(diff / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return `${days} days ago`;
  };

  const handleLoad = () => {
    setImgState('loaded');
    Animated.timing(fadeAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
  };

  const handleError = () => {
    setImgState('error');
  };

  const hasImage = !!project.roomStorageKey && !!token;
  const br = colors.radius - 2;

  const thumbContent = hasImage ? (
    <View style={[ss.thumb, { borderRadius: br, overflow: 'hidden' }]}>
      {imgState === 'loading' && (
        <ShimmerBox width={72} height={72} borderRadius={br} />
      )}
      {imgState === 'error' && (
        <View style={[ss.thumb, { backgroundColor: colors.secondary, borderRadius: br }]}>
          <Ionicons name="home-outline" size={36} color={colors.primary} />
        </View>
      )}
      <Animated.Image
        source={{
          uri: buildStorageUrl(project.roomStorageKey!),
          headers: { Authorization: `Bearer ${token}` },
        }}
        style={[
          ss.thumbImage,
          { borderRadius: br, opacity: fadeAnim, position: imgState === 'loading' ? 'absolute' : 'relative' },
        ]}
        resizeMode="cover"
        onLoad={handleLoad}
        onError={handleError}
      />
    </View>
  ) : (
    <View style={[ss.thumb, { backgroundColor: colors.secondary, borderRadius: br }]}>
      <Ionicons name="home-outline" size={36} color={colors.primary} />
    </View>
  );

  return (
    <View style={ss.cardGroup}>
      <Pressable
        onPress={() => router.push(`/designs?projectId=${project.id}`)}
        style={({ pressed }) => [
          ss.card,
          {
            backgroundColor: colors.card,
            borderRadius: colors.radius,
            borderColor: colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        {thumbContent}
        <View style={ss.info}>
          <Text style={[ss.name, { color: colors.foreground }]} numberOfLines={1}>
            {project.name}
          </Text>
          {project.selectedStyle && (
            <View style={[ss.stylePill, { backgroundColor: colors.secondary }]}>
              <Text style={[ss.stylePillText, { color: colors.accent }]}>
                {project.selectedStyle.label}
              </Text>
            </View>
          )}
          <Text style={[ss.meta, { color: colors.mutedForeground }]}>
            {project.designs.length} concept{project.designs.length !== 1 ? 's' : ''} · {ago(project.createdAt)}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
      </Pressable>
      {variants.length > 0 && (
        <View style={[ss.variantArea, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <VariantStrip
            variants={variants}
            onVariantPress={(v) => onVariantPress(v, project)}
          />
        </View>
      )}
      {project.roomImageId && (
        <Pressable
          onPress={() => router.push(`/fit-check?projectId=${project.id}&homeImageId=${project.roomImageId}`)}
          style={({ pressed }) => [
            ss.fitCheckLink,
            {
              backgroundColor: colors.secondary,
              borderColor: colors.border,
              borderRadius: colors.radius - 4,
              opacity: pressed ? 0.76 : 1,
            },
          ]}
          testID={`fit-check-${project.id}`}
        >
          <Ionicons name="expand-outline" size={16} color={colors.primary} />
          <Text style={[ss.fitCheckLinkText, { color: colors.foreground }]}>N+N Fit Check</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
        </Pressable>
      )}
    </View>
  );
}

export default function ProjectsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { projects } = useAppContext();
  const { user, token } = useAuth();
  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const [compareVariant, setCompareVariant] = useState<ImageVariant | null>(null);
  const [compareProject, setCompareProject] = useState<Project | null>(null);

  const handleVariantPress = (variant: ImageVariant, project: Project) => {
    setCompareVariant(variant);
    setCompareProject(project);
  };

  const beforeSource = compareProject?.roomImageUri
    ? { uri: compareProject.roomImageUri }
    : compareProject?.roomStorageKey && !compareProject.roomStorageKey.startsWith('mock/')
    ? { uri: buildStorageUrl(compareProject.roomStorageKey), headers: token ? { Authorization: `Bearer ${token}` } : undefined }
    : CONCEPT_IMAGES.concept1;

  const afterSource = compareVariant
    ? compareVariant.storageKey.startsWith('/objects/')
      ? { uri: buildStorageUrl(compareVariant.storageKey), headers: token ? { Authorization: `Bearer ${token}` } : undefined }
      : variantAfterSource(compareVariant.storageKey) ?? CONCEPT_IMAGES.concept1
    : CONCEPT_IMAGES.concept1;

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <FlatList
        data={projects}
        keyExtractor={p => p.id}
        renderItem={({ item }) => <ProjectCard project={item} onVariantPress={handleVariantPress} />}
        contentContainerStyle={[ss.list, { paddingTop: topPad + 20 }]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <View style={ss.header}>
            <Text style={[ss.title, { color: colors.foreground }]}>My Projects</Text>
            <View style={ss.headerActions}>
              {user && (
                <Pressable
                  onPress={() => router.push('/library')}
                  style={({ pressed }) => [
                    ss.iconBtn,
                    { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius - 4, opacity: pressed ? 0.75 : 1 },
                  ]}
                  hitSlop={6}
                >
                  <Ionicons name="images-outline" size={18} color={colors.foreground} />
                </Pressable>
              )}
              <Pressable
                onPress={() => router.push('/upload')}
                style={({ pressed }) => [
                  ss.newBtn,
                  { backgroundColor: colors.primary, borderRadius: colors.radius - 4, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Ionicons name="add" size={18} color="#fff" />
                <Text style={ss.newBtnText}>New</Text>
              </Pressable>
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={ss.empty}>
            <Ionicons name="home-outline" size={48} color={colors.border} />
            <Text style={[ss.emptyTitle, { color: colors.foreground }]}>No projects yet</Text>
            <Text style={[ss.emptyText, { color: colors.mutedForeground }]}>
              Upload your first space to get started
            </Text>
            <Pressable
              onPress={() => router.push('/upload')}
              style={({ pressed }) => [
                ss.emptyBtn,
                { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={ss.emptyBtnText}>UPLOAD YOUR SPACE</Text>
            </Pressable>
          </View>
        }
        ListFooterComponent={<View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />}
      />
      <VariantCompareModal
        visible={!!compareVariant}
        onClose={() => { setCompareVariant(null); setCompareProject(null); }}
        variant={compareVariant}
        beforeSource={beforeSource}
        afterSource={afterSource}
      />
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  list: { paddingHorizontal: 20 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: 26,
    fontFamily: 'Inter_700Bold',
    letterSpacing: -0.3,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 4,
  },
  newBtnText: {
    color: '#fff',
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  cardGroup: {
    marginBottom: 10,
  },
  fitCheckLink: {
    minHeight: 42,
    marginTop: 8,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    gap: 8,
  },
  fitCheckLinkText: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'Inter_600SemiBold',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderWidth: 1,
    gap: 14,
  },
  variantArea: {
    borderWidth: 1,
    borderTopWidth: 0,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4,
  },
  thumb: {
    width: 72,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: 72,
    height: 72,
  },
  info: { flex: 1, gap: 5 },
  name: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  stylePill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
  },
  stylePillText: { fontSize: 11, fontFamily: 'Inter_600SemiBold', letterSpacing: 0.5 },
  meta: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  empty: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 12,
  },
  emptyTitle: { fontSize: 20, fontFamily: 'Inter_600SemiBold', marginTop: 8 },
  emptyText: { fontSize: 14, fontFamily: 'Inter_400Regular', textAlign: 'center', maxWidth: 260 },
  emptyBtn: {
    paddingHorizontal: 24,
    paddingVertical: 14,
    marginTop: 8,
  },
  emptyBtnText: {
    color: '#fff',
    fontSize: 12,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
});
