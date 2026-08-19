import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRequestPasswordReset } from '@workspace/api-client-react';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@/hooks/useColors';

export default function ForgotPasswordScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState('');
  const [formError, setFormError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const { mutate: requestReset, isPending } = useRequestPasswordReset({
    mutation: {
      onSuccess: () => {
        setSubmitted(true);
        setFormError('');
      },
      onError: (error: any) => {
        if (error?.response?.status === 429 || error?.status === 429) {
          setFormError('Too many requests. Please wait before trying again.');
          return;
        }
        setFormError('We couldn’t send your request. Please try again.');
      },
    },
  });

  const handleSubmit = () => {
    const normalizedEmail = email.trim();
    setFormError('');
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setFormError('Please enter a valid email address.');
      return;
    }
    requestReset({ data: { email: normalizedEmail } });
  };

  return (
    <View style={[ss.root, { backgroundColor: colors.background }]}>
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={[
          ss.scroll,
          { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 32 },
        ]}
        bottomOffset={24}
      >
        <Pressable style={ss.back} onPress={() => router.back()}>
          <Text style={[ss.backText, { color: colors.mutedForeground }]}>← Back</Text>
        </Pressable>

        {submitted ? (
          <View>
            <View style={[ss.statusMark, { backgroundColor: colors.secondary }]}>
              <Text style={[ss.statusMarkText, { color: colors.primary }]}>✓</Text>
            </View>
            <Text style={[ss.title, { color: colors.foreground }]}>Check your email</Text>
            <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
              If an account exists for that email, we’ll send a password reset link. The link
              expires in 60 minutes and can only be used once.
            </Text>
            <Pressable
              style={[ss.button, { backgroundColor: colors.primary }]}
              onPress={() => (router as any).replace('/auth/login')}
            >
              <Text style={[ss.buttonText, { color: colors.primaryForeground }]}>
                RETURN TO SIGN IN
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            <Text style={[ss.title, { color: colors.foreground }]}>Reset your password</Text>
            <Text style={[ss.subtitle, { color: colors.mutedForeground }]}>
              Enter the email for your North + Neighbor account and we’ll send a secure reset
              link.
            </Text>

            <View style={ss.form}>
              <View style={ss.fieldWrap}>
                <Text style={[ss.label, { color: colors.mutedForeground }]}>EMAIL</Text>
                <TextInput
                  style={[
                    ss.input,
                    {
                      color: colors.foreground,
                      borderColor: colors.border,
                      backgroundColor: colors.card,
                    },
                  ]}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={colors.mutedForeground}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  returnKeyType="send"
                  onSubmitEditing={handleSubmit}
                />
              </View>

              {formError ? (
                <Text style={[ss.error, { color: colors.destructive }]}>{formError}</Text>
              ) : null}

              <Pressable
                style={[
                  ss.button,
                  { backgroundColor: colors.primary },
                  isPending && ss.buttonDisabled,
                ]}
                onPress={handleSubmit}
                disabled={isPending}
              >
                {isPending ? (
                  <ActivityIndicator color={colors.primaryForeground} />
                ) : (
                  <Text style={[ss.buttonText, { color: colors.primaryForeground }]}>
                    SEND RESET LINK
                  </Text>
                )}
              </Pressable>
            </View>
          </>
        )}
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const ss = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingHorizontal: 24, flexGrow: 1 },
  back: { marginBottom: 32 },
  backText: { fontSize: 14, fontFamily: 'Inter_400Regular' },
  title: {
    fontSize: 28,
    fontFamily: 'Inter_700Bold',
    letterSpacing: -0.5,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    marginBottom: 36,
    lineHeight: 21,
  },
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
  button: {
    height: 52,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { fontSize: 12, fontFamily: 'Inter_600SemiBold', letterSpacing: 2.5 },
  statusMark: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  statusMarkText: { fontSize: 24, fontFamily: 'Inter_600SemiBold' },
});