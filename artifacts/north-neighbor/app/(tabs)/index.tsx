import React, { useState } from 'react';
import {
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';
import { useAuth } from '@/context/AuthContext';
import { buildStorageUrl } from '@/hooks/useStorageUrl';
import { ShimmerBox } from '@/components/ShimmerBox';

function ProjectMiniCard({ project }: { project: { id: string; name: string; selectedStyle: { label: string } | null; designs: { length: number } } }) {
  const colors = useColors();
  return (
    <Pressable
      onPress={() => router.push(`/designs?projectId=${project.id}`)}
      style={({ pressed }) => [
        ss.miniCard,
        {
          backgroundColor: colors.card,
          borderRadius: colors.radius,
          borderColor: colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={[ss.miniCardImage, { backgroundColor: colors.secondary, borderRadius: colors.radius - 2 }]}>
        <Ionicons name="home-outline" size={28} color={colors.primary} />
      </View>
      <Text style={[ss.miniCardTitle, { color: colors.foreground }]} numberOfLines={1}>
        {project.name}
      </Text>
      <Text style={[ss.miniCardSub, { color: colors.mutedForeground }]}>
        {project.selectedStyle?.label ?? 'North + Neighbor'} · {project.designs.length} concept{project.designs.length !== 1 ? 's' : ''}
      </Text>
    </Pressable>
  );
}

export default function HomeScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { projects } = useAppContext();
  const { user } = useAuth();
  const userName = user?.displayName ?? '';
  const photoUrl = user?.profilePhotoKey ? buildStorageUrl(user.profilePhotoKey) : null;
  const initial = userName.trim().charAt(0).toUpperCase() || 'N';
  const recent = projects.slice(0, 3);
  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;

  const greeting = () => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  };

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[ss.scroll, { paddingTop: topPad + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={ss.headerRow}>
          <View>
            <Text style={[ss.greeting, { color: colors.mutedForeground }]}>{greeting()}</Text>
            <Text style={[ss.heroTitle, { color: colors.foreground }]}>
              {userName ? userName : 'Welcome back'}
            </Text>
          </View>
          <Pressable
            onPress={() => router.push('/(tabs)/profile')}
            style={({ pressed }) => [
              ss.avatarCircle,
              {
                backgroundColor: photoUrl && !avatarError ? 'transparent' : colors.primary,
                borderWidth: 2,
                borderColor: colors.primary,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            {photoUrl && !avatarError ? (
              <>
                {!avatarLoaded && (
                  <ShimmerBox width={44} height={44} borderRadius={22} />
                )}
                <Image
                  source={{ uri: photoUrl }}
                  style={[ss.avatarImage, avatarLoaded ? undefined : ss.hidden]}
                  resizeMode="cover"
                  onLoad={() => setAvatarLoaded(true)}
                  onError={() => setAvatarError(true)}
                />
              </>
            ) : (
              <Text style={ss.avatarText}>{initial}</Text>
            )}
          </Pressable>
        </View>

        {/* Start New Project banner */}
        <Pressable
          onPress={() => router.push('/upload')}
          style={({ pressed }) => [
            ss.banner,
            { backgroundColor: colors.foreground, borderRadius: colors.radius, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <View style={ss.bannerText}>
            <Text style={ss.bannerEyebrow}>DESIGN STUDIO</Text>
            <Text style={ss.bannerTitle}>Start a New{'\n'}Project</Text>
            <Text style={ss.bannerSub}>Upload your space and let AI do the rest</Text>
          </View>
          <View style={[ss.bannerIcon, { backgroundColor: colors.primary }]}>
            <Ionicons name="arrow-forward" size={20} color="#fff" />
          </View>
        </Pressable>

        {/* Steps */}
        <Text style={[ss.sectionTitle, { color: colors.foreground }]}>HOW IT WORKS</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={ss.stepsRow}>
          {[
            { icon: 'camera-outline', label: 'Upload\nYour Space' },
            { icon: 'color-palette-outline', label: 'Choose\nYour Style' },
            { icon: 'sparkles-outline', label: 'AI Design\nMagic' },
            { icon: 'heart-outline', label: 'Save\nFavorites' },
            { icon: 'bag-handle-outline', label: 'Shop\nYour Look' },
          ].map((step, i) => (
            <View key={i} style={[ss.step, { backgroundColor: colors.card, borderRadius: colors.radius, borderColor: colors.border }]}>
              <Ionicons name={step.icon as any} size={24} color={colors.primary} />
              <Text style={[ss.stepLabel, { color: colors.foreground }]}>{step.label}</Text>
            </View>
          ))}
        </ScrollView>

        {/* Recent Projects */}
        {recent.length > 0 && (
          <>
            <View style={ss.sectionHeader}>
              <Text style={[ss.sectionTitle, { color: colors.foreground }]}>RECENT PROJECTS</Text>
              <Pressable onPress={() => router.push('/(tabs)/projects')}>
                <Text style={[ss.seeAll, { color: colors.primary }]}>See all</Text>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={ss.cardsRow}>
              {recent.map(p => (
                <ProjectMiniCard key={p.id} project={p} />
              ))}
            </ScrollView>
          </>
        )}

        <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: 20 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  greeting: {
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  heroTitle: {
    fontSize: 28,
    fontFamily: 'CormorantGaramond_700Bold',
    letterSpacing: -0.3,
  },
  avatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 44,
    height: 44,
    borderRadius: 22,
    position: 'absolute',
  },
  hidden: {
    opacity: 0,
  },
  avatarText: {
    color: '#fff',
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 20,
    marginBottom: 28,
    gap: 16,
  },
  bannerText: { flex: 1, gap: 4 },
  bannerEyebrow: {
    color: '#C4A46B',
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
  },
  bannerTitle: {
    color: '#fff',
    fontSize: 22,
    fontFamily: 'CormorantGaramond_700Bold_Italic',
    lineHeight: 30,
  },
  bannerSub: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 13,
    fontFamily: 'Inter_400Regular',
  },
  bannerIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 2,
    marginBottom: 12,
  },
  seeAll: {
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  stepsRow: { marginBottom: 28, marginHorizontal: -20 },
  step: {
    alignItems: 'center',
    padding: 16,
    gap: 8,
    marginLeft: 20,
    borderWidth: 1,
    minWidth: 90,
  },
  stepLabel: {
    fontSize: 11,
    fontFamily: 'Inter_500Medium',
    textAlign: 'center',
    lineHeight: 15,
    letterSpacing: 0.3,
  },
  cardsRow: { marginBottom: 20, marginHorizontal: -20 },
  miniCard: {
    width: 160,
    marginLeft: 20,
    padding: 12,
    gap: 8,
    borderWidth: 1,
  },
  miniCardImage: {
    height: 90,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  miniCardTitle: {
    fontSize: 14,
    fontFamily: 'CormorantGaramond_700Bold',
  },
  miniCardSub: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    lineHeight: 16,
  },
});
