/**
 * SYNTHETIC DEVELOPMENT DATA — these are not real people.
 * Shown only in development builds, always alongside a "Synthetic dev data"
 * badge. Real profiles come from the API from Phase 3 onward.
 */
export interface SyntheticProfile {
  id: string;
  name: string;
  age: number;
  city: string;
  country: string;
  distanceKm: number;
  verified: boolean;
  online: boolean;
  bio: string;
  interests: string[];
  gradient: readonly [string, string, string];
}

export const syntheticProfiles: readonly SyntheticProfile[] = [
  {
    id: 'dev-1',
    name: 'Ayesha',
    age: 27,
    city: 'Lahore',
    country: 'PK',
    distanceKm: 3,
    verified: true,
    online: true,
    bio: 'Chai over coffee. Weekend sketcher, weekday product designer.',
    interests: ['Art', 'Travel', 'Books'],
    gradient: ['#41188A', '#B0125C', '#0E0C14'],
  },
  {
    id: 'dev-2',
    name: 'Omar',
    age: 31,
    city: 'Dubai',
    country: 'AE',
    distanceKm: 8,
    verified: false,
    online: false,
    bio: 'Sunrise hikes and bad puns. Looking for good conversation.',
    interests: ['Hiking', 'Coffee', 'Tech'],
    gradient: ['#2C1060', '#5720B0', '#0E0C14'],
  },
  {
    id: 'dev-3',
    name: 'Lucía',
    age: 25,
    city: 'Madrid',
    country: 'ES',
    distanceKm: 12,
    verified: true,
    online: true,
    bio: 'Photographer. Tell me your favourite street food spot.',
    interests: ['Photography', 'Foodie', 'Music'],
    gradient: ['#870E47', '#D81B74', '#15121D'],
  },
  {
    id: 'dev-4',
    name: 'Yusuf',
    age: 29,
    city: 'London',
    country: 'GB',
    distanceKm: 5,
    verified: true,
    online: false,
    bio: 'Cricket on Sundays, code on Mondays.',
    interests: ['Cricket', 'Gaming', 'Cooking'],
    gradient: ['#41188A', '#6C2BD9', '#0E0C14'],
  },
  {
    id: 'dev-5',
    name: 'Camille',
    age: 28,
    city: 'Paris',
    country: 'FR',
    distanceKm: 20,
    verified: false,
    online: true,
    bio: 'Jazz bars, long walks and learning Urdu.',
    interests: ['Music', 'Languages', 'Dancing'],
    gradient: ['#5E0A32', '#B0125C', '#15121D'],
  },
  {
    id: 'dev-6',
    name: 'Rafael',
    age: 30,
    city: 'Lisbon',
    country: 'PT',
    distanceKm: 40,
    verified: true,
    online: false,
    bio: 'Surf at dawn, pastéis by noon.',
    interests: ['Fitness', 'Travel', 'Pets'],
    gradient: ['#2C1060', '#870E47', '#0E0C14'],
  },
];

export interface SyntheticConversation {
  id: string;
  name: string;
  preview: string;
  time: string;
  unread: number;
  online: boolean;
}

export const syntheticConversations: readonly SyntheticConversation[] = [
  {
    id: 'dev-c1',
    name: 'Lucía',
    preview: '[Synthetic] That street food spot sounds amazing!',
    time: '2m',
    unread: 2,
    online: true,
  },
  {
    id: 'dev-c2',
    name: 'Yusuf',
    preview: '[Synthetic] Haha, which team do you support?',
    time: '1h',
    unread: 0,
    online: false,
  },
  {
    id: 'dev-c3',
    name: 'Camille',
    preview: '[Synthetic] Bonjour! How was your weekend?',
    time: 'Mon',
    unread: 0,
    online: true,
  },
];
