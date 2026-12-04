import type { MatchCandidate } from '@minglo/types';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { TFunction } from 'i18next';
import { ProfileCard } from '@/components/match/ProfileCard';
import { cardFromCandidate } from '@/lib/match';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'en' } }),
}));

const t = ((k: string, o?: Record<string, unknown>) =>
  o?.label ? `${k}:${String(o.label)}` : k) as unknown as TFunction;

const candidate: MatchCandidate = {
  superLikedYou: true,
  sharedInterests: ['coffee'],
  profile: {
    userId: '0190a1b2-0000-7000-8000-00000000000a',
    displayName: 'Hina',
    age: 26,
    gender: 'woman',
    pronouns: null,
    bio: null,
    countryCode: 'PK',
    city: 'Karachi',
    relationshipGoal: 'long_term',
    occupation: null,
    education: null,
    heightCm: null,
    languages: ['ur'],
    interests: ['hiking', 'coffee'],
    hobbies: [],
    prompts: [],
    photos: [],
    introVideo: null,
    verified: false,
    activity: 'online',
    distance: { bucketKm: 4, label: '~4 km' },
  },
};

describe('match deck', () => {
  it('maps a real candidate to a deck card without synthetic labels', () => {
    const card = cardFromCandidate(candidate, t);
    expect(card).toMatchObject({
      name: 'Hina',
      subtitle: 'Karachi · profileView.distance:~4 km',
      online: true,
      bio: '',
      tags: ['interests.coffee'],
      photoUrl: null,
      synthetic: false,
      superLikedYou: true,
    });
  });

  it('shows the super-like tag and opens the full profile', async () => {
    const onOpen = jest.fn();
    await render(
      <ThemeProvider>
        <ProfileCard profile={cardFromCandidate(candidate, t)} onOpen={onOpen} />
      </ThemeProvider>,
    );
    expect(screen.getByText('match.superLikedYou')).toBeTruthy();
    expect(screen.queryByText('dev.synthetic')).toBeNull();
    fireEvent.press(screen.getByLabelText('match.viewProfile'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
