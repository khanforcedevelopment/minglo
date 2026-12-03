import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { site } from '@/lib';
import './globals.css';

export const metadata: Metadata = {
  title: `${site.name} — ${site.tagline}`,
  description:
    'Minglo is a dating, friendship and social discovery app for adults 18+. Download the app for Android and iOS.',
  applicationName: site.name,
  openGraph: { title: site.name, description: site.tagline, type: 'website' },
};

export const viewport: Viewport = { themeColor: '#07060B', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
