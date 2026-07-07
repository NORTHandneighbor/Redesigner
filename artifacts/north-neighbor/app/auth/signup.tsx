import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSignUp } from '@workspace/api-client-react';
import { useAuth } from '@/context/AuthContext';
import { useColors } from '@/hooks/useColors';

export default function SignUpScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { setAuth } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');

  const { mutate: signUp, isPending } = useSignUp({
    mutation: {
      onSuccess: async (data) => {
        try {
          await setAuth(data.token, {
            id: data.user.id,
            email: data.user.email,
            displayName: data.user.displayName,
            createdAt: data.user.createdAt as unknown as string,
          });
          router.replace('/(tabs)/' as any);
        } catch (e) {
          console.error('Sign-up navigation error:', e);
          setFormError('Account created but could not navigate. Please reload.');
        }
      },
      onError: (err: any) => {
        console.error('Sign-up error:', err);
        // ApiError exposes the parsed response body on .data
        // Fall back to a string representation so we can debug unknown errors
        const msg =
          err?.data?.error ??
          (err?.message || null) ??
          (err != null ? String(err) : null) ??
          'Could not create account. Please try again.';
        setFormError(msg);
      },
    },
  });

  const handleSubmit = () => {
    setFormError('');
    if (!displayName.trim()) {
      setFormError('Please enter your name.');
      return;
    }
    if (!email.trim()) {
      setFormError('Please enter your email.');
      return;
    }
    if (password.length < 8) {
      setFormError('Password must be at least 8 characters.');
      return;
    }
    signUp({ data: { displayName: displayName.trim(), email: email.trim(), password } });
  };

  return (
    <View style={[ss.root, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={[
            ss.scroll,
            { paddingTop: (Platform.OS === 'web' ? 67 : insets.top) + 40, paddingBottom: insets.bottom + 32 },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {/* Back */}
          <Pressable style={ss.back} onPress={() => router.back()}>
            <Text style={[ss.backText, { color: colors.mutedForeground }]}>← Back</Text>
          </Pressable>

          <Text style={[ss.title, { color: colors.foreground }]}>Create account</Text>
          <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
            Join North + Neighbor and start designing your space
          </Text>

          <View style={ss.form}>
            <View style={ss.fieldWrap}>
              <Text style={[ss.label, { color: colors.mutedForeground }]}>YOUR NAME</Text>
              <TextInput
                style={[ss.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder="Jane Smith"
                placeholderTextColor={colors.mutedForeground}
                autoCapitalize="words"
                autoCorrect={false}
              />
            </View>

            <View style={ss.fieldWrap}>
              <Text style={[ss.label, { color: colors.mutedForeground }]}>EMAIL</Text>
              <TextInput
                style={[ss.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.mutedForeground}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <View style={ss.fieldWrap}>
              <Text style={[ss.label, { color: colors.mutedForeground }]}>PASSWORD</Text>
              <TextInput
                style={[ss.input, { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.card }]}
                value={password}
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                placeholderTextColor={colors.mutedForeground}
                secureTextEntry
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </View>

            {formError ? (
              <Text style={[ss.error, { color: colors.destructive }]}>{formError}</Text>
            ) : null}

            <Pressable
              style={[ss.btn, { backgroundColor: colors.primary }, isPending && ss.btnDisabled]}
              onPress={handleSubmit}
              disabled={isPending}
            >
              {isPending ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={ss.btnText}>CREATE ACCOUNT</Text>
              )}
            </Pressable>
          </View>

          <View style={ss.footer}>
            <Text style={[ss.footerText, { color: colors.mutedForeground }]}>
              Already have an account?{' '}
            </Text>
            <Pressable onPress={() => (router as any).replace('/auth/login')}>
              <Text style={[ss.footerLink, { color: colors.primary }]}>Sign in</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const ss = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingHorizontal: 24, flexGrow: 1 },
  back: { marginBottom: 32 },
  backText: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  title: { fontSize: 28, fontFamily: 'Inter_700Bold', letterSpacing: -0.5, marginBottom: 8 },
  subtitle: { fontSize: 14, fontFamily: 'Inter_400Regular', marginBottom: 36, lineHeight: 20 },
  form: { gap: 20 },
  fieldWrap: { gap: 6 },
  label: { fontSize: 11, fontFamily: 'Inter_600SemiBold', letterSpacing: 2 },
  input: {
    height: 50,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
  },
  error: { fontSize: 13, fontFamily: 'Inter_400Regular', marginTop: -8 },
  btn: {
    height: 52,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  btnDisabled: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 12, fontFamily: 'Inter_600SemiBold', letterSpacing: 3 },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: 32 },
  footerText: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  footerLink: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
});
