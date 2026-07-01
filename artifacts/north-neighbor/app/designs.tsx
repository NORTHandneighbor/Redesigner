import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppContext, Design } from '@/context/AppContext';
import { DesignCard } from '@/components/DesignCard';

const GENERATED_DESIGNS: Design[] = [
  { id: 'g1', name: 'Concept 1 — Warm Neutrals', imageKey: 'concept1', isFavorite: false },
  { id: 'g2', name: 'Concept 2 — Organic Warmth', imageKey: 'concept2', isFavorite: false },
];

export default function DesignsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ projectId?: string }>();
  const { projects, currentProject, saveProject, toggleFavoriteDesign } = useAppContext();

  // Loading state — simulate AI generation
  const [loading, setLoading] = useState(!params.projectId);
  const [designs, setDesigns] = useState<Design[]>([]);
  const [projectId, setProjectId] = useState<string | null>(params.projectId ?? null);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  useEffect(() => {
    if (params.projectId) {
      // Viewing existing project
      const proj = projects.find(p => p.id === params.projectId);
      if (proj) {
        setDesigns(proj.designs);
        setProjectId(proj.id);
      }
      Animated.timing(fadeAnim, { toValue: 1, duration: 400, useNativeDriver: true }).start();
      return;
    }

    // New project — simulate AI
    const spin = Animated.loop(
      Animated.timing(spinAnim, { toValue: 1, duration: 1200, useNativeDriver: true })
    );
    spin.start();

    const timer = setTimeout(async () => {
      spin.stop();
      setLoading(false);
      const newDesigns = GENERATED_DESIGNS.map(d => ({ ...d }));
      setDesigns(newDesigns);
      const newId = await saveProject(newDesigns);
      setProjectId(newId);
      Animated.timing(fadeAnim, { toValue: 1, duration: 600, useNativeDriver: true }).start();
    }, 2500);

    return () => clearTimeout(timer);
  }, []);

  const rotate = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const handleToggleFavorite = (designId: string) => {
    setDesigns(prev =>
      prev.map(d => (d.id === designId ? { ...d, isFavorite: !d.isFavorite } : d))
    );
    if (projectId) toggleFavoriteDesign(projectId, designId);
  };

  const activeProject = projects.find(p => p.id === projectId);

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
          <Text style={[ss.loadingTitle, { color: colors.foreground }]}>Creating your concepts</Text>
          <Text style={[ss.loadingText, { color: colors.mutedForeground }]}>
            Our AI is designing your{' '}
            {currentProject.selectedStyle?.label ?? 'personalized'} space…
          </Text>
        </View>
      ) : (
        <Animated.View style={[ss.content, { opacity: fadeAnim }]}>
          <ScrollView
            contentContainerStyle={[ss.scroll, { paddingTop: 8 }]}
            showsVerticalScrollIndicator={false}
          >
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

            {designs.map(design => (
              <DesignCard
                key={design.id}
                design={design}
                onToggleFavorite={() => handleToggleFavorite(design.id)}
                onShopLook={() => {
                  const pid = projectId ?? activeProject?.id ?? '';
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  (router as any).push(`/shop?projectId=${pid}`);
                }}
              />
            ))}

            <View style={{ height: Platform.OS === 'web' ? 34 + 84 : 100 }} />
          </ScrollView>
        </Animated.View>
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
    paddingHorizontal: 20,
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
});
