/** Language name in the app's language, using the platform's Intl data when available. */
export function languageName(code: string, locale: string): string {
  try {
    const Display = (Intl as unknown as { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
    if (Display) {
      const name = new Display([locale], { type: 'language' }).of(code);
      if (name && name !== code) return name[0]!.toLocaleUpperCase(locale) + name.slice(1);
    }
  } catch {
    // Fall through to the code.
  }
  return code.toUpperCase();
}
