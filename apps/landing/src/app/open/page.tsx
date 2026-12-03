import { DownloadButtons } from '@/components/DownloadButtons';
import { Shell } from '@/components/Shell';
import { OpenInApp } from './OpenInApp';

export const metadata = {
  title: 'Open in Minglo',
  robots: { index: false, follow: false },
};

/** Landing target for shared profile links. Profiles are only visible inside the app. */
export default function Open() {
  return (
    <Shell>
      <section className="mx-auto max-w-3xl px-5 py-12 text-center">
        <h1 className="text-3xl font-extrabold tracking-tight">Someone shared a Minglo profile</h1>
        <p className="mt-4 text-ink-300">
          Profiles can only be viewed by signed-in members inside the Minglo app. If you already
          have the app, open the link there. Otherwise, download Minglo first.
        </p>
        <OpenInApp />
        <div className="mt-10 flex justify-center">
          <DownloadButtons />
        </div>
      </section>
    </Shell>
  );
}
