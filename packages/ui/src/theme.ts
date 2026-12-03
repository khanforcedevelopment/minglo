import { palette } from './palette';

export type ColorScheme = 'light' | 'dark';

export interface ThemeColors {
  background: string;
  backgroundAlt: string;
  surface: string;
  surfaceElevated: string;
  /** Translucent fill for glass panels (use with blur). */
  surfaceGlass: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textOnBrand: string;
  textLink: string;
  primary: string;
  primaryPressed: string;
  primarySoft: string;
  accent: string;
  accentSoft: string;
  like: string;
  pass: string;
  superLike: string;
  gold: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  overlay: string;
  skeletonBase: string;
  skeletonHighlight: string;
  tabBar: string;
  tabIconActive: string;
  tabIconInactive: string;
  inputBackground: string;
  focusRing: string;
}

export const darkColors: ThemeColors = {
  background: palette.ink[950],
  backgroundAlt: palette.ink[900],
  surface: palette.ink[850],
  surfaceElevated: palette.ink[800],
  surfaceGlass: 'rgba(28, 24, 38, 0.72)',
  border: palette.ink[700],
  borderStrong: palette.ink[600],
  textPrimary: palette.ink[50],
  textSecondary: palette.ink[300],
  textMuted: palette.ink[400],
  textOnBrand: palette.white,
  textLink: palette.pink[300],
  primary: palette.purple[500],
  primaryPressed: palette.purple[600],
  primarySoft: 'rgba(130, 71, 245, 0.18)',
  accent: palette.pink[400],
  accentSoft: 'rgba(255, 92, 166, 0.16)',
  like: palette.green[400],
  pass: palette.red[400],
  superLike: palette.blue[400],
  gold: palette.gold[400],
  success: palette.green[400],
  warning: palette.amber[400],
  danger: palette.red[400],
  info: palette.blue[400],
  overlay: 'rgba(7, 6, 11, 0.72)',
  skeletonBase: palette.ink[800],
  skeletonHighlight: palette.ink[700],
  tabBar: 'rgba(14, 12, 20, 0.92)',
  tabIconActive: palette.pink[300],
  tabIconInactive: palette.ink[400],
  inputBackground: palette.ink[850],
  focusRing: palette.purple[300],
};

export const lightColors: ThemeColors = {
  background: palette.ink[50],
  backgroundAlt: palette.white,
  surface: palette.white,
  surfaceElevated: palette.white,
  surfaceGlass: 'rgba(255, 255, 255, 0.78)',
  border: palette.ink[200],
  borderStrong: palette.ink[300],
  textPrimary: palette.ink[900],
  textSecondary: palette.ink[600],
  textMuted: palette.ink[500],
  textOnBrand: palette.white,
  textLink: palette.purple[700],
  primary: palette.purple[600],
  primaryPressed: palette.purple[700],
  primarySoft: palette.purple[50],
  accent: palette.pink[600],
  accentSoft: palette.pink[50],
  like: palette.green[700],
  pass: palette.red[700],
  superLike: palette.blue[700],
  gold: palette.gold[600],
  success: palette.green[700],
  warning: palette.amber[700],
  danger: palette.red[700],
  info: palette.blue[700],
  overlay: 'rgba(14, 12, 20, 0.5)',
  skeletonBase: palette.ink[100],
  skeletonHighlight: palette.ink[50],
  tabBar: 'rgba(255, 255, 255, 0.94)',
  tabIconActive: palette.purple[600],
  tabIconInactive: palette.ink[500],
  inputBackground: palette.white,
  focusRing: palette.purple[500],
};

/** Brand gradients. Stops are dark enough for white text to meet WCAG AA. */
export const gradients = {
  brand: [palette.purple[600], palette.pink[600]] as const,
  brandVivid: [palette.purple[500], palette.pink[500]] as const,
  night: [palette.ink[950], palette.purple[900], palette.ink[950]] as const,
  aurora: [palette.purple[800], palette.pink[700], palette.purple[900]] as const,
  cardScrim: ['rgba(7,6,11,0)', 'rgba(7,6,11,0.55)', 'rgba(7,6,11,0.92)'] as const,
  gold: [palette.gold[400], palette.gold[600]] as const,
  live: [palette.pink[600], palette.red[500]] as const,
};

export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 48,
  giant: 64,
} as const;

export const radii = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
  xxl: 36,
  pill: 999,
} as const;

/** Type scale. `fontFamily` keys map to fonts loaded by each app. */
export const typography = {
  fontFamily: {
    display: 'PlusJakartaSans_800ExtraBold',
    heading: 'PlusJakartaSans_700Bold',
    semibold: 'PlusJakartaSans_600SemiBold',
    body: 'PlusJakartaSans_400Regular',
    medium: 'PlusJakartaSans_500Medium',
  },
  size: {
    caption: 12,
    footnote: 13,
    body: 15,
    callout: 16,
    subtitle: 18,
    title3: 20,
    title2: 24,
    title1: 30,
    display: 38,
    hero: 46,
  },
  lineHeight: {
    caption: 16,
    footnote: 18,
    body: 22,
    callout: 23,
    subtitle: 25,
    title3: 27,
    title2: 31,
    title1: 37,
    display: 45,
    hero: 52,
  },
  letterSpacing: {
    tight: -0.6,
    normal: 0,
    wide: 0.4,
    caps: 1.2,
  },
} as const;

/** Motion tokens (ms). Keep animations short and on the UI thread. */
export const motion = {
  duration: { instant: 80, fast: 160, normal: 240, slow: 380, splash: 1400 },
  spring: {
    gentle: { damping: 18, stiffness: 160, mass: 1 },
    snappy: { damping: 16, stiffness: 260, mass: 0.8 },
    bouncy: { damping: 10, stiffness: 180, mass: 0.9 },
  },
  pressScale: 0.96,
} as const;

export const elevation = {
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffsetY: 12,
    elevation: 10,
  },
  raised: {
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffsetY: 6,
    elevation: 5,
  },
  glow: {
    shadowColor: palette.purple[500],
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffsetY: 8,
    elevation: 8,
  },
} as const;

export const zIndex = {
  base: 0,
  card: 10,
  header: 20,
  overlay: 50,
  modal: 100,
  toast: 200,
} as const;

export interface Theme {
  scheme: ColorScheme;
  colors: ThemeColors;
  gradients: typeof gradients;
  spacing: typeof spacing;
  radii: typeof radii;
  typography: typeof typography;
  motion: typeof motion;
  elevation: typeof elevation;
  zIndex: typeof zIndex;
}

export function getTheme(scheme: ColorScheme): Theme {
  return {
    scheme,
    colors: scheme === 'dark' ? darkColors : lightColors,
    gradients,
    spacing,
    radii,
    typography,
    motion,
    elevation,
    zIndex,
  };
}
