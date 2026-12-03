import QRCode from 'qrcode';
import { DownloadButtons } from '@/components/DownloadButtons';
import { Shell } from '@/components/Shell';
import { primaryDownloadUrl, site } from '@/lib';

const FEATURES = [
  { title: 'Minglo Match', body: 'Swipe through profiles and match when the feeling is mutual.' },
  {
    title: 'Minglo Discover',
    body: 'Find friends and people with your interests — no swiping required.',
  },
  { title: 'Minglo Live', body: 'Live rooms with real moderation and safety tools built in.' },
  {
    title: 'Safety first',
    body: 'Adults 18+ only, verification badges, blocking and reporting everywhere.',
  },
];

function PhoneMock() {
  return (
    <div
      className="relative mx-auto h-[520px] w-[260px] rounded-[44px] border border-ink-700 bg-ink-900 p-3 shadow-2xl shadow-brand-purple/30"
      aria-hidden
    >
      <div className="h-full w-full overflow-hidden rounded-[34px] bg-gradient-to-br from-[#41188A] via-[#B0125C] to-[#0E0C14]">
        <div className="flex h-full flex-col justify-end bg-gradient-to-t from-black/90 via-black/30 to-transparent p-5">
          <div className="mb-3 inline-flex w-fit items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-amber-300">
            Illustration
          </div>
          <p className="text-2xl font-bold">Meet. Match.</p>
          <p className="text-sm text-white/80">Mingle with people near you or around the world.</p>
          <div className="mt-5 flex justify-center gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-ink-800 text-xl text-red-400">
              ✕
            </span>
            <span className="brand-gradient flex h-12 w-12 items-center justify-center rounded-full text-xl">
              ♥
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default async function Home() {
  const downloadUrl = primaryDownloadUrl();
  const qrSvg = downloadUrl
    ? await QRCode.toString(downloadUrl, {
        type: 'svg',
        margin: 1,
        color: { dark: '#07060B', light: '#FFFFFF' },
      })
    : null;

  return (
    <Shell>
      <section className="relative">
        <div
          className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-brand-purple/25 blur-3xl"
          aria-hidden
        />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 py-16 md:grid-cols-2 md:py-24">
          <div>
            <p className="mb-4 inline-block rounded-full border border-ink-700 px-3 py-1 text-xs text-ink-300">
              Adults 18+ · Available on mobile
            </p>
            <h1 className="text-5xl font-extrabold leading-[1.05] tracking-tight md:text-6xl">
              <span className="text-gradient">{site.tagline}</span>
            </h1>
            <p className="mt-5 max-w-md text-lg text-ink-300">
              Minglo brings dating, friendship and live social discovery together in one beautifully
              simple app.
            </p>
            <div id="download" className="mt-8 scroll-mt-24">
              <DownloadButtons />
            </div>
            <p className="mt-4 text-xs text-ink-400">
              Version {site.version}. Minglo is only available in the mobile app.
            </p>
          </div>
          <PhoneMock />
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-ink-800 bg-ink-900 p-6">
              <div className="brand-gradient mb-4 h-9 w-9 rounded-xl" aria-hidden />
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-2 text-sm text-ink-300">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-24">
        <div className="flex flex-col items-start gap-8 rounded-3xl border border-ink-800 bg-ink-900 p-8 md:flex-row md:items-center">
          {qrSvg ? (
            <div
              className="h-36 w-36 shrink-0 overflow-hidden rounded-xl bg-white p-2"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
              aria-label="QR code to download Minglo"
            />
          ) : (
            <div className="flex h-36 w-36 shrink-0 items-center justify-center rounded-xl border border-dashed border-ink-700 text-center text-xs text-ink-400">
              QR code appears when a download is published
            </div>
          )}
          <div>
            <h2 className="text-xl font-bold">Scan to download</h2>
            <p className="mt-2 max-w-lg text-sm text-ink-300">
              Point your phone camera at the code to open the right store for your device. Direct
              Android downloads are always published with a SHA-256 checksum so you can verify the
              file.
            </p>
            {site.apkSha256 ? (
              <p className="mt-3 break-all font-mono text-xs text-ink-400">
                SHA-256: {site.apkSha256}
              </p>
            ) : null}
            <a
              href={site.deepLink}
              className="mt-4 inline-block text-sm font-semibold text-brand-pink-light"
            >
              Already installed? Open Minglo →
            </a>
          </div>
        </div>
      </section>
    </Shell>
  );
}
