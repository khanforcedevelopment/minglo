import { supportedLocales } from '@minglo/config';
import { resources } from '@/i18n';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('translations', () => {
  const english = keys(resources.en.translation).sort();

  it('has a resource bundle for every supported locale', () => {
    for (const locale of supportedLocales) {
      expect(resources).toHaveProperty(locale.code);
    }
  });

  it.each(Object.keys(resources))(
    '%s has exactly the English keys and no empty strings',
    (code) => {
      const bundle = resources[code as keyof typeof resources].translation;
      expect(keys(bundle).sort()).toEqual(english);
      for (const key of keys(bundle)) {
        const value = key
          .split('.')
          .reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], bundle);
        expect(typeof value === 'string' && value.trim().length > 0).toBe(true);
      }
    },
  );

  it('keeps interpolation placeholders consistent', () => {
    const placeholders = (s: string) => (s.match(/{{\s*\w+\s*}}/g) ?? []).sort();
    for (const code of Object.keys(resources)) {
      const bundle = resources[code as keyof typeof resources].translation;
      for (const key of english) {
        const get = (b: object) =>
          key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], b) as string;
        expect([code, key, placeholders(get(bundle))]).toEqual([
          code,
          key,
          placeholders(get(resources.en.translation)),
        ]);
      }
    }
  });
});
