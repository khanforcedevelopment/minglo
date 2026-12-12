/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCALES = ['en', 'ar', 'ur', 'es', 'fr', 'pt'];

type Listing = {
  locale: string;
  title: string;
  subtitle: string;
  shortDescription: string;
  fullDescription: string;
  keywords: string;
};

const load = (l: string): Listing =>
  JSON.parse(readFileSync(join(__dirname, '../store/listing', `${l}.json`), 'utf8')) as Listing;

/** Google Play and App Store field limits. */
describe('store listing text', () => {
  it.each(LOCALES)('%s fits the store limits', (l) => {
    const x = load(l);
    expect(x.locale).toBe(l);
    expect(x.title.length).toBeLessThanOrEqual(30);
    expect(x.subtitle.length).toBeLessThanOrEqual(30);
    expect(x.shortDescription.length).toBeLessThanOrEqual(80);
    expect(x.fullDescription.length).toBeLessThanOrEqual(4000);
    expect(x.keywords.length).toBeLessThanOrEqual(100);
    expect(x.fullDescription).toMatch(/18/);
  });

  it('has localized iOS permission text for every non-English language', () => {
    const app = JSON.parse(readFileSync(join(__dirname, '../app.json'), 'utf8')) as {
      expo: { locales: Record<string, string> };
    };
    for (const l of LOCALES.filter((x) => x !== 'en')) {
      const file = app.expo.locales[l];
      expect(file).toBeDefined();
      const strings = JSON.parse(readFileSync(join(__dirname, '..', file!), 'utf8')) as Record<
        string,
        string
      >;
      for (const key of [
        'NSCameraUsageDescription',
        'NSPhotoLibraryUsageDescription',
        'NSMicrophoneUsageDescription',
        'NSLocationWhenInUseUsageDescription',
        'NSUserTrackingUsageDescription',
      ]) {
        expect(strings[key]?.length).toBeGreaterThan(10);
      }
    }
  });
});
