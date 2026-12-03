'use client';

import { useEffect, useState } from 'react';
import { site } from '@/lib';

type Platform = 'android' | 'ios' | 'other';

function detect(): Platform {
  const ua = navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  return 'other';
}

function StoreButton({
  href,
  label,
  sub,
  highlight,
}: {
  href: string | null;
  label: string;
  sub: string;
  highlight: boolean;
}) {
  const base = 'flex min-w-[220px] flex-col rounded-2xl px-6 py-3.5 text-left transition';
  if (!href) {
    return (
      <span
        aria-disabled
        className={`${base} cursor-not-allowed border border-ink-700 bg-ink-900 text-ink-400`}
      >
        <span className="text-xs">{sub}</span>
        <span className="font-semibold">{label} · Coming soon</span>
      </span>
    );
  }
  return (
    <a
      href={href}
      rel="noopener"
      className={`${base} ${highlight ? 'brand-gradient text-white shadow-lg shadow-brand-purple/30' : 'border border-ink-700 bg-ink-850 hover:border-ink-400'}`}
    >
      <span className="text-xs opacity-80">{sub}</span>
      <span className="font-semibold">{label}</span>
    </a>
  );
}

/** Shows only download links that exist and highlights the one for the visitor's device. */
export function DownloadButtons() {
  const [platform, setPlatform] = useState<Platform>('other');
  useEffect(() => setPlatform(detect()), []);

  return (
    <div className="flex flex-wrap gap-3">
      <StoreButton
        href={site.playUrl}
        label="Google Play"
        sub="Get it on"
        highlight={platform === 'android'}
      />
      <StoreButton
        href={site.appStoreUrl}
        label="App Store"
        sub="Download on the"
        highlight={platform === 'ios'}
      />
      <StoreButton
        href={site.apkUrl}
        label={`Android APK v${site.version}`}
        sub="Direct download"
        highlight={platform === 'android' && !site.playUrl}
      />
    </div>
  );
}
