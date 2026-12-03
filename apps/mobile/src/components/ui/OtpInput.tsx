import { type ComponentRef, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

export interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  error?: boolean;
  accessibilityLabel: string;
}

/** One hidden input drives the boxes, so paste and SMS autofill work natively. */
export function OtpInput({
  value,
  onChange,
  length = 6,
  error,
  accessibilityLabel,
}: OtpInputProps) {
  const { colors, radii, spacing } = useTheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      onPress={() => input.current?.focus()}
      accessibilityLabel={accessibilityLabel}
      style={[styles.row, { gap: spacing.sm }]}
    >
      {Array.from({ length }).map((_, i) => {
        const active = focused && i === Math.min(value.length, length - 1);
        return (
          <View
            key={i}
            style={[
              styles.box,
              {
                borderRadius: radii.md,
                backgroundColor: colors.inputBackground,
                borderColor: error ? colors.danger : active ? colors.focusRing : colors.border,
              },
            ]}
          >
            <Text variant="title2">{value[i] ?? ''}</Text>
          </View>
        );
      })}
      <TextInput
        ref={input}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, length))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={length}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.hidden}
        autoFocus
        testID="otp-input"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center' },
  box: {
    flex: 1,
    maxWidth: 52,
    height: 60,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});
