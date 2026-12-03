import { type ReactNode } from 'react';
import { Text as RNText, type TextProps as RNTextProps, StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

export type TextVariant =
  | 'hero'
  | 'display'
  | 'title1'
  | 'title2'
  | 'title3'
  | 'subtitle'
  | 'body'
  | 'bodyStrong'
  | 'callout'
  | 'footnote'
  | 'caption'
  | 'overline';

export type TextTone =
  'primary' | 'secondary' | 'muted' | 'onBrand' | 'link' | 'danger' | 'success' | 'accent';

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
  align?: 'auto' | 'left' | 'center' | 'right';
  children?: ReactNode;
}

export function Text({ variant = 'body', tone = 'primary', align, style, ...rest }: TextProps) {
  const { colors, typography: t } = useTheme();
  const color = {
    primary: colors.textPrimary,
    secondary: colors.textSecondary,
    muted: colors.textMuted,
    onBrand: colors.textOnBrand,
    link: colors.textLink,
    danger: colors.danger,
    success: colors.success,
    accent: colors.accent,
  }[tone];

  const variants = {
    hero: {
      fontFamily: t.fontFamily.display,
      fontSize: t.size.hero,
      lineHeight: t.lineHeight.hero,
      letterSpacing: t.letterSpacing.tight,
    },
    display: {
      fontFamily: t.fontFamily.display,
      fontSize: t.size.display,
      lineHeight: t.lineHeight.display,
      letterSpacing: t.letterSpacing.tight,
    },
    title1: {
      fontFamily: t.fontFamily.heading,
      fontSize: t.size.title1,
      lineHeight: t.lineHeight.title1,
      letterSpacing: t.letterSpacing.tight,
    },
    title2: {
      fontFamily: t.fontFamily.heading,
      fontSize: t.size.title2,
      lineHeight: t.lineHeight.title2,
    },
    title3: {
      fontFamily: t.fontFamily.heading,
      fontSize: t.size.title3,
      lineHeight: t.lineHeight.title3,
    },
    subtitle: {
      fontFamily: t.fontFamily.semibold,
      fontSize: t.size.subtitle,
      lineHeight: t.lineHeight.subtitle,
    },
    body: { fontFamily: t.fontFamily.body, fontSize: t.size.body, lineHeight: t.lineHeight.body },
    bodyStrong: {
      fontFamily: t.fontFamily.semibold,
      fontSize: t.size.body,
      lineHeight: t.lineHeight.body,
    },
    callout: {
      fontFamily: t.fontFamily.medium,
      fontSize: t.size.callout,
      lineHeight: t.lineHeight.callout,
    },
    footnote: {
      fontFamily: t.fontFamily.body,
      fontSize: t.size.footnote,
      lineHeight: t.lineHeight.footnote,
    },
    caption: {
      fontFamily: t.fontFamily.medium,
      fontSize: t.size.caption,
      lineHeight: t.lineHeight.caption,
    },
    overline: {
      fontFamily: t.fontFamily.semibold,
      fontSize: t.size.caption,
      lineHeight: t.lineHeight.caption,
      letterSpacing: t.letterSpacing.caps,
      textTransform: 'uppercase' as const,
    },
  } as const;

  return (
    <RNText
      maxFontSizeMultiplier={1.6}
      style={[variants[variant], { color, textAlign: align }, styles.base, style]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  base: { writingDirection: 'auto' },
});
