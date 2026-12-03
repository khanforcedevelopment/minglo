import { type Theme, getTheme } from '@minglo/ui';
import { type ReactNode, createContext, useContext, useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { usePreferences } from '@/stores/preferences';

const ThemeContext = createContext<Theme>(getTheme('dark'));

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const preference = usePreferences((s) => s.theme);
  const scheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;
  const theme = useMemo(() => getTheme(scheme), [scheme]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
