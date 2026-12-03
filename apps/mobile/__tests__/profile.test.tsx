import type { ProfilePhoto, PublicProfile } from '@minglo/types';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { type ReactNode } from 'react';
import { PhotoGrid } from '@/components/profile/PhotoGrid';
import { ProfileView } from '@/components/profile/ProfileView';
import { languageName } from '@/lib/labels';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o?.label ? `${k}:${String(o.label)}` : k),
    i18n: { language: 'en' },
  }),
}));

const wrap = (node: ReactNode) => render(<ThemeProvider>{node}</ThemeProvider>);

const photo = (id: string, position: number, status?: ProfilePhoto['moderationStatus']) => ({
  id,
  position,
  url: `https://example.invalid/${id}.jpg`,
  thumbUrl: `https://example.invalid/${id}_t.jpg`,
  width: 1080,
  height: 1350,
  moderationStatus: status,
});

const profile: PublicProfile = {
  userId: 'u1',
  displayName: 'Sara',
  age: 27,
  gender: 'woman',
  pronouns: null,
  bio: 'Coffee and long walks.',
  countryCode: 'PK',
  city: 'Lahore',
  relationshipGoal: 'long_term',
  occupation: 'Designer',
  education: null,
  heightCm: 165,
  languages: ['ur', 'en'],
  interests: ['coffee'],
  hobbies: ['Chess'],
  prompts: [{ prompt: 'green_flag', answer: 'Kindness' }],
  photos: [],
  introVideo: null,
  verified: true,
  activity: 'hidden',
  distance: { bucketKm: 10, label: '~10 km' },
};

describe('profile UI', () => {
  it('shows profile details without exact location or activity when hidden', async () => {
    await wrap(<ProfileView profile={profile} />);
    expect(screen.getByText('Coffee and long walks.')).toBeTruthy();
    expect(screen.getByText('Kindness')).toBeTruthy();
    expect(screen.getByText('Designer')).toBeTruthy();
    expect(screen.getByText('profileView.noPhotos')).toBeTruthy();
    expect(screen.queryByText(/profileView\.activity/)).toBeNull();
  });

  it('lets the owner add, reorder and remove photos', async () => {
    const onAdd = jest.fn();
    const onMove = jest.fn();
    const onRemove = jest.fn();
    const photos = [photo('a', 0, 'approved'), photo('b', 1, 'pending')];
    await wrap(
      <PhotoGrid photos={photos} busy={false} onAdd={onAdd} onMove={onMove} onRemove={onRemove} />,
    );
    expect(screen.getByText('profileEdit.photoStatus.pending')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('profileEdit.addPhoto'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getAllByLabelText('profileEdit.moveLater')[0]!);
    expect(onMove).toHaveBeenCalledWith(photos[0], 1);
    fireEvent.press(screen.getAllByLabelText('profileEdit.removePhoto')[1]!);
    expect(onRemove).toHaveBeenCalledWith(photos[1]);
  });

  it('names languages, falling back to the code', () => {
    expect(languageName('xx', 'en')).toBeTruthy();
    expect(languageName('en', 'en').length).toBeGreaterThan(1);
  });
});
