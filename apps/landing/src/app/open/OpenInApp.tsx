'use client';

import { useEffect, useState } from 'react';
import { site } from '@/lib';

const CODE = /^[A-Za-z0-9_-]{10,32}$/;

/**
 * Reads the share code from ?p= and offers to open it in the app. Static page:
 * it never loads or shows any profile data.
 */
export function OpenInApp() {
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('p');
    setCode(value && CODE.test(value) ? value : null);
  }, []);

  if (!code) {
    return (
      <p className="mt-6 text-ink-300">This link is not valid. Download Minglo to get started.</p>
    );
  }
  return (
    <a
      href={`${site.deepLink}u/${encodeURIComponent(code)}`}
      className="brand-gradient mt-6 inline-block rounded-full px-6 py-3 font-semibold"
    >
      Open in the Minglo app
    </a>
  );
}
