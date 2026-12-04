/** What a swipe card shows. Built from a real candidate or (dev only) a synthetic profile. */
export interface DeckCard {
  id: string;
  name: string;
  age: number;
  subtitle: string;
  verified: boolean;
  online: boolean;
  bio: string;
  tags: string[];
  photoUrl: string | null;
  gradient: readonly [string, string, string];
  synthetic: boolean;
  superLikedYou: boolean;
}
