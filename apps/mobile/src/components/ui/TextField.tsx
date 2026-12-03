import { Ionicons } from '@expo/vector-icons';
import { type ComponentRef, forwardRef, useState } from 'react';
import { StyleSheet, TextInput, type TextInputProps, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/theme/ThemeProvider';
import { Text } from './Text';

export interface TextFieldProps extends TextInputProps {
  label: string;
  error?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  secure?: boolean;
}

export const TextField = forwardRef<ComponentRef<typeof TextInput>, TextFieldProps>(
  function TextField({ label, error, icon, secure, style, onFocus, onBlur, ...rest }, ref) {
    const { colors, radii, spacing, typography } = useTheme();
    const { t } = useTranslation();
    const [focused, setFocused] = useState(false);
    const [hidden, setHidden] = useState(true);

    const borderColor = error ? colors.danger : focused ? colors.focusRing : colors.border;

    return (
      <View style={{ marginBottom: spacing.lg }}>
        <Text variant="caption" tone="secondary" style={{ marginBottom: spacing.xs }}>
          {label}
        </Text>
        <View
          style={[
            styles.field,
            {
              borderColor,
              borderRadius: radii.md,
              backgroundColor: colors.inputBackground,
              paddingHorizontal: spacing.lg,
            },
            rest.multiline ? styles.multiline : null,
          ]}
        >
          {icon ? (
            <Ionicons
              name={icon}
              size={18}
              color={colors.textMuted}
              style={{ marginEnd: spacing.sm }}
            />
          ) : null}
          <TextInput
            ref={ref}
            accessibilityLabel={label}
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.primary}
            secureTextEntry={secure ? hidden : false}
            onFocus={(e) => {
              setFocused(true);
              onFocus?.(e);
            }}
            onBlur={(e) => {
              setFocused(false);
              onBlur?.(e);
            }}
            style={[
              styles.input,
              {
                color: colors.textPrimary,
                fontFamily: typography.fontFamily.body,
                fontSize: typography.size.callout,
              },
              style,
            ]}
            {...rest}
          />
          {secure ? (
            <Ionicons
              name={hidden ? 'eye-outline' : 'eye-off-outline'}
              size={20}
              color={colors.textMuted}
              onPress={() => setHidden((h) => !h)}
              accessibilityRole="button"
              accessibilityLabel={hidden ? t('auth.showPassword') : t('auth.hidePassword')}
            />
          ) : null}
        </View>
        {error ? (
          <Text
            variant="caption"
            tone="danger"
            style={{ marginTop: spacing.xs }}
            accessibilityLiveRegion="polite"
          >
            {error}
          </Text>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, height: 54 },
  input: { flex: 1, height: '100%', textAlign: 'auto' },
  multiline: { height: undefined, minHeight: 110, alignItems: 'flex-start', paddingVertical: 12 },
});
