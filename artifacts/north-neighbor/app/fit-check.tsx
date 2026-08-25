import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  requestUploadUrl,
  type RoomMeasurementInput,
  useGetRoomMeasurement,
  useSaveRoomMeasurement,
  useSubmitRoomMeasurement,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { useAppContext } from '@/context/AppContext';

type MeasurementDraft = RoomMeasurementInput;

const EMPTY_DRAFT: MeasurementDraft = {
  roomName: null,
  roomType: null,
  lengthIn: null,
  widthIn: null,
  ceilingHeightIn: null,
  walls: [
    { id: 'wall-1', label: 'North wall', lengthIn: null },
    { id: 'wall-2', label: 'East wall', lengthIn: null },
    { id: 'wall-3', label: 'South wall', lengthIn: null },
    { id: 'wall-4', label: 'West wall', lengthIn: null },
  ],
  doors: [],
  windows: [],
  obstacles: [],
  deliveryPath: { doorwayWidthIn: null, hallwayWidthIn: null, stairWidthIn: null },
  photoStorageKeys: [],
  walkthroughVideoStorageKey: null,
  confirmed: false,
};

function asDraft(value: MeasurementDraft | null | undefined, roomType?: string | null): MeasurementDraft {
  if (!value) return { ...EMPTY_DRAFT, roomType: roomType ?? null };
  return {
    roomName: value.roomName,
    roomType: value.roomType ?? roomType ?? null,
    lengthIn: value.lengthIn,
    widthIn: value.widthIn,
    ceilingHeightIn: value.ceilingHeightIn,
    walls: value.walls?.length ? value.walls : EMPTY_DRAFT.walls,
    doors: value.doors ?? [],
    windows: value.windows ?? [],
    obstacles: value.obstacles ?? [],
    deliveryPath: value.deliveryPath ?? EMPTY_DRAFT.deliveryPath,
    photoStorageKeys: value.photoStorageKeys ?? [],
    walkthroughVideoStorageKey: value.walkthroughVideoStorageKey ?? null,
    confirmed: value.confirmed ?? false,
  };
}

function updateNumeric(text: string): number | null {
  if (text.trim() === '') return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function ImperialInput({
  label,
  value,
  onChange,
  colors,
  testID,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  colors: ReturnType<typeof useColors>;
  testID: string;
}) {
  const feet = value === null ? '' : String(Math.floor(value / 12));
  const inches = value === null ? '' : String(Math.round(value % 12));
  const updateFeet = (text: string) => {
    if (text.trim() === '') {
      onChange(null);
      return;
    }
    const next = updateNumeric(text);
    if (next !== null) onChange(next * 12 + (value ?? 0) % 12);
  };
  const updateInches = (text: string) => {
    if (text.trim() === '') {
      onChange(null);
      return;
    }
    const next = updateNumeric(text);
    if (next !== null && next < 12) onChange(Math.floor((value ?? 0) / 12) * 12 + next);
  };
  return (
    <View style={ss.field}>
      <Text style={[ss.fieldLabel, { color: colors.mutedForeground }]}>{label}</Text>
      <View style={ss.imperialRow}>
        <TextInput
          testID={`${testID}-feet`}
          value={feet}
          onChangeText={updateFeet}
          keyboardType="number-pad"
          placeholder="0"
          placeholderTextColor={colors.mutedForeground}
          style={[ss.imperialInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]}
        />
        <Text style={[ss.unit, { color: colors.mutedForeground }]}>ft</Text>
        <TextInput
          testID={`${testID}-inches`}
          value={inches}
          onChangeText={updateInches}
          keyboardType="number-pad"
          placeholder="0"
          placeholderTextColor={colors.mutedForeground}
          style={[ss.imperialInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]}
        />
        <Text style={[ss.unit, { color: colors.mutedForeground }]}>in</Text>
      </View>
    </View>
  );
}

export default function FitCheckScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { projects } = useAppContext();
  const { projectId, homeImageId } = useLocalSearchParams<{ projectId?: string; homeImageId?: string }>();
  const project = projectId ? projects.find(item => item.id === projectId) : undefined;
  const roomId = homeImageId ?? project?.roomImageId ?? '';
  const [draft, setDraft] = useState<MeasurementDraft>(() => asDraft(null, project?.roomType));
  const [issues, setIssues] = useState<string[]>([]);
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const hydrated = useRef(false);
  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;
  const measurementQuery = useGetRoomMeasurement(roomId || '00000000-0000-0000-0000-000000000000', {
    query: { enabled: !!roomId, queryKey: ['room-measurement', roomId] },
  });
  const saveMutation = useSaveRoomMeasurement();
  const submitMutation = useSubmitRoomMeasurement();

  useEffect(() => {
    if (!roomId || !measurementQuery.data || hydrated.current) return;
    setDraft(asDraft(measurementQuery.data.measurement ?? null, project?.roomType));
    hydrated.current = true;
  }, [measurementQuery.data, project?.roomType, roomId]);

  useEffect(() => {
    if (!roomId || !hydrated.current) return;
    const timer = setTimeout(() => {
      saveMutation.mutate({ id: roomId, data: draft });
    }, 700);
    return () => clearTimeout(timer);
  }, [draft, roomId, saveMutation]);

  const setField = <K extends keyof MeasurementDraft>(key: K, value: MeasurementDraft[K]) => {
    setDraft(previous => ({ ...previous, [key]: value }));
  };

  const addOpening = (kind: 'doors' | 'windows') => {
    const opening = {
      id: `${kind}-${Date.now()}`,
      wallId: 'wall-1',
      offsetIn: null,
      widthIn: null,
      heightIn: null,
      sillHeightIn: kind === 'windows' ? null : undefined,
      swing: kind === 'doors' ? 'in' as const : 'none' as const,
    };
    setDraft(previous => ({ ...previous, [kind]: [...previous[kind], opening] }));
  };

  const addObstacle = () => {
    setDraft(previous => ({
      ...previous,
      obstacles: [...previous.obstacles, {
        id: `obstacle-${Date.now()}`,
        type: 'other',
        label: '',
        wallId: null,
        offsetIn: null,
        xIn: null,
        yIn: null,
        widthIn: null,
        depthIn: null,
        heightIn: null,
      }],
    }));
  };

  const uploadFile = async (uri: string, filename: string, contentType: string) => {
    const { uploadURL, objectPath } = await requestUploadUrl({ name: filename, size: 0, contentType });
    const response = await fetch(uri);
    const blob = await response.blob();
    const putResponse = await fetch(uploadURL, { method: 'PUT', body: blob, headers: { 'Content-Type': contentType } });
    if (!putResponse.ok) throw new Error('Could not upload media.');
    return objectPath;
  };

  const addPhotos = async () => {
    const remaining = 4 - draft.photoStorageKeys.length;
    if (remaining <= 0) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (permission.status !== 'granted') {
      Alert.alert('Photo access needed', 'Allow photo access in Settings to add your four room photos.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.8,
    });
    if (result.canceled || !result.assets.length) return;
    setIsUploadingMedia(true);
    try {
      const keys: string[] = [];
      for (const asset of result.assets.slice(0, remaining)) {
        keys.push(await uploadFile(asset.uri, `fit-check-room-${Date.now()}.jpg`, asset.mimeType ?? 'image/jpeg'));
      }
      setPhotoUris(previous => [...previous, ...result.assets.slice(0, remaining).map(asset => asset.uri)].slice(0, 4));
      setField('photoStorageKeys', [...draft.photoStorageKeys, ...keys].slice(0, 4));
    } catch {
      Alert.alert('Photo upload failed', 'Please try adding those photos again.');
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const addVideo = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (permission.status !== 'granted') {
      Alert.alert('Media access needed', 'Allow media access in Settings to add a walkthrough video.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], quality: 0.6 });
    if (result.canceled || !result.assets[0]) return;
    setIsUploadingMedia(true);
    try {
      const asset = result.assets[0];
      const key = await uploadFile(asset.uri, `fit-check-walkthrough-${Date.now()}.mp4`, asset.mimeType ?? 'video/mp4');
      setField('walkthroughVideoStorageKey', key);
    } catch {
      Alert.alert('Video upload failed', 'Please try the walkthrough upload again.');
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const submit = async () => {
    if (!roomId) return;
    setIssues([]);
    try {
      await saveMutation.mutateAsync({ id: roomId, data: draft });
      const result = await submitMutation.mutateAsync({ id: roomId });
      if (!result.submitted) {
        setIssues(result.issues.map(issue => issue.message));
        return;
      }
      Alert.alert('Fit Check submitted', 'A North + Neighbor designer can now review your room details.');
      router.replace(`/fit-results?homeImageId=${roomId}`);
    } catch {
      Alert.alert('Could not submit', 'Your draft is still saved. Check your connection and try again.');
    }
  };

  if (!roomId) {
    return (
      <View style={[ss.centered, { backgroundColor: colors.background, paddingTop: topPad }]}>
        <Ionicons name="expand-outline" size={42} color={colors.primary} />
        <Text style={[ss.emptyTitle, { color: colors.foreground }]}>Start with a saved room</Text>
        <Text style={[ss.emptyText, { color: colors.mutedForeground }]}>Upload a room photo first so Fit Check can save your measurements to the right project.</Text>
        <Pressable onPress={() => router.push('/upload')} style={[ss.primaryButton, { backgroundColor: colors.primary, borderRadius: colors.radius }]}>
          <Text style={[ss.primaryButtonText, { color: colors.primaryForeground }]}>UPLOAD A ROOM</Text>
        </Pressable>
      </View>
    );
  }

  if (measurementQuery.isLoading && !hydrated.current) {
    return <View style={[ss.centered, { backgroundColor: colors.background }]}><ActivityIndicator color={colors.primary} /></View>;
  }

  return (
    <View style={[ss.container, { backgroundColor: colors.background }]}>
      <View style={[ss.header, { paddingTop: topPad + 10, borderBottomColor: colors.border }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} testID="fit-check-back">
          <Ionicons name="arrow-back" size={23} color={colors.foreground} />
        </Pressable>
        <View style={ss.headerText}>
          <Text style={[ss.eyebrow, { color: colors.primary }]}>NORTH + NEIGHBOR</Text>
          <Text style={[ss.headerTitle, { color: colors.foreground }]}>Fit Check</Text>
        </View>
        {saveMutation.isPending ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="cloud-done-outline" size={21} color={colors.mutedForeground} />}
      </View>

      <ScrollView contentContainerStyle={[ss.scroll, { paddingBottom: bottomPad + 106 }]} keyboardShouldPersistTaps="handled">
        <Text style={[ss.intro, { color: colors.mutedForeground }]}>Measure once, then shop with confidence. We’ll flag missing details instead of guessing.</Text>

        {issues.length > 0 && (
          <View style={[ss.issueBox, { backgroundColor: colors.secondary, borderColor: colors.destructive }]}>
            <Text style={[ss.issueTitle, { color: colors.destructive }]}>A few details need attention</Text>
            {issues.map((issue, index) => <Text key={`${issue}-${index}`} style={[ss.issueText, { color: colors.foreground }]}>• {issue}</Text>)}
          </View>
        )}

        <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Text style={[ss.sectionTitle, { color: colors.foreground }]}>1. Your room</Text>
          <TextInput value={draft.roomName ?? ''} onChangeText={value => setField('roomName', value || null)} placeholder="Room name (e.g. Main living room)" placeholderTextColor={colors.mutedForeground} style={[ss.textInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]} />
          <TextInput value={draft.roomType ?? ''} onChangeText={value => setField('roomType', value || null)} placeholder="Room type (e.g. living-room)" placeholderTextColor={colors.mutedForeground} style={[ss.textInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]} />
          <ImperialInput label="Room length" value={draft.lengthIn} onChange={value => setField('lengthIn', value)} colors={colors} testID="room-length" />
          <ImperialInput label="Room width" value={draft.widthIn} onChange={value => setField('widthIn', value)} colors={colors} testID="room-width" />
          <ImperialInput label="Ceiling height" value={draft.ceilingHeightIn} onChange={value => setField('ceilingHeightIn', value)} colors={colors} testID="ceiling-height" />
          <Text style={[ss.helper, { color: colors.mutedForeground }]}>Measurements are saved as inches so they stay consistent across devices.</Text>
        </View>

        <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Text style={[ss.sectionTitle, { color: colors.foreground }]}>2. Walls, doors & windows</Text>
          {draft.walls.map((wall, index) => (
            <ImperialInput key={wall.id} label={wall.label} value={wall.lengthIn} colors={colors} testID={`wall-${index}`}
              onChange={lengthIn => setField('walls', draft.walls.map(item => item.id === wall.id ? { ...item, lengthIn } : item))} />
          ))}
          {(['doors', 'windows'] as const).map(kind => (
            <View key={kind}>
              {draft[kind].map((opening, index) => (
                <View key={opening.id} style={[ss.opening, { borderTopColor: colors.border }]}>
                  <Text style={[ss.openingTitle, { color: colors.foreground }]}>{kind === 'doors' ? 'Door' : 'Window'} {index + 1}</Text>
                  <TextInput value={opening.wallId} onChangeText={wallId => setField(kind, draft[kind].map(item => item.id === opening.id ? { ...item, wallId } : item))} placeholder="Wall ID (wall-1)" placeholderTextColor={colors.mutedForeground} style={[ss.textInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]} />
                  <ImperialInput label="Position from wall corner" value={opening.offsetIn} colors={colors} testID={`${kind}-${index}-offset`} onChange={offsetIn => setField(kind, draft[kind].map(item => item.id === opening.id ? { ...item, offsetIn } : item))} />
                  <ImperialInput label="Opening width" value={opening.widthIn} colors={colors} testID={`${kind}-${index}-width`} onChange={widthIn => setField(kind, draft[kind].map(item => item.id === opening.id ? { ...item, widthIn } : item))} />
                  <ImperialInput label="Opening height" value={opening.heightIn} colors={colors} testID={`${kind}-${index}-height`} onChange={heightIn => setField(kind, draft[kind].map(item => item.id === opening.id ? { ...item, heightIn } : item))} />
                  <Pressable onPress={() => setField(kind, draft[kind].filter(item => item.id !== opening.id))}><Text style={[ss.removeText, { color: colors.destructive }]}>Remove</Text></Pressable>
                </View>
              ))}
              <Pressable onPress={() => addOpening(kind)} style={[ss.addButton, { borderColor: colors.border, borderRadius: colors.radius - 4 }]}>
                <Ionicons name="add" size={17} color={colors.primary} /><Text style={[ss.addButtonText, { color: colors.primary }]}>Add a {kind === 'doors' ? 'door' : 'window'}</Text>
              </Pressable>
            </View>
          ))}
        </View>

        <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Text style={[ss.sectionTitle, { color: colors.foreground }]}>3. Fixed obstacles</Text>
          <Text style={[ss.helper, { color: colors.mutedForeground }]}>Radiators, fireplaces, columns, vents, or anything furniture cannot cover.</Text>
          {draft.obstacles.map((obstacle, index) => (
            <View key={obstacle.id} style={[ss.opening, { borderTopColor: colors.border }]}>
              <TextInput value={obstacle.label} onChangeText={label => setField('obstacles', draft.obstacles.map(item => item.id === obstacle.id ? { ...item, label } : item))} placeholder="Obstacle name" placeholderTextColor={colors.mutedForeground} style={[ss.textInput, { color: colors.foreground, borderColor: colors.input, backgroundColor: colors.secondary }]} />
              <ImperialInput label="Width" value={obstacle.widthIn} colors={colors} testID={`obstacle-${index}-width`} onChange={widthIn => setField('obstacles', draft.obstacles.map(item => item.id === obstacle.id ? { ...item, widthIn } : item))} />
              <ImperialInput label="Depth" value={obstacle.depthIn} colors={colors} testID={`obstacle-${index}-depth`} onChange={depthIn => setField('obstacles', draft.obstacles.map(item => item.id === obstacle.id ? { ...item, depthIn } : item))} />
              <Pressable onPress={() => setField('obstacles', draft.obstacles.filter(item => item.id !== obstacle.id))}><Text style={[ss.removeText, { color: colors.destructive }]}>Remove</Text></Pressable>
            </View>
          ))}
          <Pressable onPress={addObstacle} style={[ss.addButton, { borderColor: colors.border, borderRadius: colors.radius - 4 }]}>
            <Ionicons name="add" size={17} color={colors.primary} /><Text style={[ss.addButtonText, { color: colors.primary }]}>Add an obstacle</Text>
          </Pressable>
        </View>

        <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Text style={[ss.sectionTitle, { color: colors.foreground }]}>4. Delivery path</Text>
          <Text style={[ss.helper, { color: colors.mutedForeground }]}>Measure the narrowest spot on the route to this room.</Text>
          <ImperialInput label="Doorway width" value={draft.deliveryPath.doorwayWidthIn} colors={colors} testID="delivery-door" onChange={doorwayWidthIn => setField('deliveryPath', { ...draft.deliveryPath, doorwayWidthIn })} />
          <ImperialInput label="Hallway width" value={draft.deliveryPath.hallwayWidthIn} colors={colors} testID="delivery-hall" onChange={hallwayWidthIn => setField('deliveryPath', { ...draft.deliveryPath, hallwayWidthIn })} />
          <ImperialInput label="Stair width" value={draft.deliveryPath.stairWidthIn} colors={colors} testID="delivery-stair" onChange={stairWidthIn => setField('deliveryPath', { ...draft.deliveryPath, stairWidthIn })} />
        </View>

        <View style={[ss.section, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: colors.radius }]}>
          <Text style={[ss.sectionTitle, { color: colors.foreground }]}>5. Room photos</Text>
          <Text style={[ss.helper, { color: colors.mutedForeground }]}>Add four angles: facing each wall. An optional walkthrough helps your designer spot details.</Text>
          <View style={ss.photoGrid}>
            {[0, 1, 2, 3].map(index => (
              <Pressable key={index} onPress={addPhotos} disabled={isUploadingMedia || index < draft.photoStorageKeys.length} style={[ss.photoSlot, { borderColor: colors.border, backgroundColor: colors.secondary, borderRadius: colors.radius - 4 }]}>
                {photoUris[index] ? <Image source={{ uri: photoUris[index] }} style={ss.photoImage} /> : index < draft.photoStorageKeys.length ? <Ionicons name="checkmark-circle" size={24} color={colors.primary} /> : <Ionicons name="camera-outline" size={22} color={colors.mutedForeground} />}
                <Text style={[ss.photoLabel, { color: colors.mutedForeground }]}>Angle {index + 1}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={addPhotos} disabled={isUploadingMedia || draft.photoStorageKeys.length >= 4} style={[ss.addButton, { borderColor: colors.border, borderRadius: colors.radius - 4, opacity: draft.photoStorageKeys.length >= 4 ? 0.45 : 1 }]}>
            {isUploadingMedia ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="images-outline" size={17} color={colors.primary} />}
            <Text style={[ss.addButtonText, { color: colors.primary }]}>Add photos ({draft.photoStorageKeys.length}/4)</Text>
          </Pressable>
          <Pressable onPress={addVideo} disabled={isUploadingMedia} style={[ss.addButton, { borderColor: colors.border, borderRadius: colors.radius - 4 }]}>
            <Ionicons name={draft.walkthroughVideoStorageKey ? 'checkmark-circle-outline' : 'videocam-outline'} size={17} color={colors.primary} />
            <Text style={[ss.addButtonText, { color: colors.primary }]}>{draft.walkthroughVideoStorageKey ? 'Walkthrough attached' : 'Add optional walkthrough'}</Text>
          </Pressable>
        </View>

        <View style={[ss.confirmRow, { backgroundColor: colors.secondary, borderRadius: colors.radius }]}>
          <View style={ss.confirmCopy}><Text style={[ss.confirmTitle, { color: colors.foreground }]}>I confirm these are accurate</Text><Text style={[ss.helper, { color: colors.mutedForeground }]}>We’ll request review rather than make a fit promise from incomplete measurements.</Text></View>
          <Switch value={draft.confirmed} onValueChange={confirmed => setField('confirmed', confirmed)} trackColor={{ false: colors.border, true: colors.primary }} />
        </View>

        <Pressable testID="submit-fit-check" onPress={submit} disabled={submitMutation.isPending || isUploadingMedia} style={({ pressed }) => [ss.primaryButton, { backgroundColor: colors.primary, borderRadius: colors.radius, opacity: pressed || submitMutation.isPending || isUploadingMedia ? 0.7 : 1 }]}>
          {submitMutation.isPending ? <ActivityIndicator color={colors.primaryForeground} /> : <><Ionicons name="shield-checkmark-outline" size={19} color={colors.primaryForeground} /><Text style={[ss.primaryButtonText, { color: colors.primaryForeground }]}>SUBMIT FIT CHECK</Text></>}
        </Pressable>
      </ScrollView>
    </View>
  );
}

const ss = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  headerText: { flex: 1 },
  eyebrow: { fontSize: 9, fontFamily: 'Inter_700Bold', letterSpacing: 1.6 },
  headerTitle: { fontSize: 22, fontFamily: 'CormorantGaramond_700Bold' },
  scroll: { padding: 20, gap: 14 },
  intro: { fontSize: 14, lineHeight: 21, fontFamily: 'Inter_400Regular', marginBottom: 2 },
  section: { borderWidth: 1, padding: 16, gap: 12 },
  sectionTitle: { fontSize: 19, fontFamily: 'CormorantGaramond_700Bold' },
  helper: { fontSize: 12, lineHeight: 17, fontFamily: 'Inter_400Regular' },
  field: { gap: 6 },
  fieldLabel: { fontSize: 11, fontFamily: 'Inter_600SemiBold', letterSpacing: 0.6, textTransform: 'uppercase' },
  imperialRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  imperialInput: { flex: 1, height: 43, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontFamily: 'Inter_500Medium', fontSize: 15 },
  unit: { width: 17, fontSize: 13, fontFamily: 'Inter_500Medium' },
  textInput: { minHeight: 43, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, fontFamily: 'Inter_400Regular', fontSize: 14 },
  opening: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 13, gap: 10 },
  openingTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  addButton: { minHeight: 42, borderWidth: 1, borderStyle: 'dashed', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 12 },
  addButtonText: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  removeText: { fontSize: 12, fontFamily: 'Inter_600SemiBold', textAlign: 'right' },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photoSlot: { width: '48%', aspectRatio: 1.25, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', gap: 5 },
  photoImage: { width: '100%', height: '100%' },
  photoLabel: { fontSize: 11, fontFamily: 'Inter_500Medium' },
  confirmRow: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 12 },
  confirmCopy: { flex: 1, gap: 3 },
  confirmTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  primaryButton: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingHorizontal: 20 },
  primaryButtonText: { fontSize: 13, letterSpacing: 1, fontFamily: 'Inter_700Bold' },
  issueBox: { borderWidth: 1, borderRadius: 10, padding: 14, gap: 5 },
  issueTitle: { fontSize: 14, fontFamily: 'Inter_700Bold' },
  issueText: { fontSize: 13, lineHeight: 19, fontFamily: 'Inter_400Regular' },
  emptyTitle: { fontSize: 23, fontFamily: 'CormorantGaramond_700Bold', textAlign: 'center' },
  emptyText: { fontSize: 14, fontFamily: 'Inter_400Regular', lineHeight: 20, textAlign: 'center', marginBottom: 6 },
});