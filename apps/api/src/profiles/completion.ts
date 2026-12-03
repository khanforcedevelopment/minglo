import type { Queryable } from '../auth/db';

/** Each item and its weight; weights sum to 100. Keys are translated by the app. */
const ITEMS = [
  ['photos', 20],
  ['more_photos', 10],
  ['bio', 10],
  ['prompts', 10],
  ['interests', 10],
  ['verification', 10],
  ['relationship_goal', 5],
  ['languages', 5],
  ['work_education', 5],
  ['height', 5],
  ['city', 5],
  ['location', 5],
] as const;

export type CompletionItem = (typeof ITEMS)[number][0];

export interface CompletionFacts {
  photos: number;
  bio: boolean;
  prompts: number;
  interests: number;
  verified: boolean;
  relationshipGoal: boolean;
  languages: number;
  workOrEducation: boolean;
  height: boolean;
  city: boolean;
  location: boolean;
}

export function computeCompletion(f: CompletionFacts): {
  percent: number;
  missing: CompletionItem[];
} {
  const done: Record<CompletionItem, boolean> = {
    photos: f.photos >= 1,
    more_photos: f.photos >= 3,
    bio: f.bio,
    prompts: f.prompts >= 1,
    interests: f.interests >= 3,
    verification: f.verified,
    relationship_goal: f.relationshipGoal,
    languages: f.languages >= 1,
    work_education: f.workOrEducation,
    height: f.height,
    city: f.city,
    location: f.location,
  };
  let percent = 0;
  const missing: CompletionItem[] = [];
  for (const [key, weight] of ITEMS) {
    if (done[key]) percent += weight;
    else missing.push(key);
  }
  return { percent, missing };
}

/** Recomputes and stores the completion percentage for one user. */
export async function refreshCompletion(db: Queryable, userId: string) {
  const { rows } = await db.query<{
    photos: number;
    bio: boolean;
    prompts: number;
    interests: number;
    verified: boolean;
    goal: boolean;
    languages: number;
    work: boolean;
    height: boolean;
    city: boolean;
    location: boolean;
  }>(
    `SELECT
       (SELECT count(*)::int FROM profile_photos ph WHERE ph.user_id = p.user_id AND ph.moderation_status <> 'rejected') AS photos,
       (p.bio IS NOT NULL AND char_length(p.bio) >= 20) AS bio,
       (SELECT count(*)::int FROM profile_prompt_answers a WHERE a.user_id = p.user_id) AS prompts,
       (SELECT count(*)::int FROM user_interests i WHERE i.user_id = p.user_id) AS interests,
       p.is_verified AS verified,
       (p.relationship_goal IS NOT NULL) AS goal,
       cardinality(p.languages) AS languages,
       (p.occupation IS NOT NULL OR p.education IS NOT NULL) AS work,
       (p.height_cm IS NOT NULL) AS height,
       (p.city IS NOT NULL) AS city,
       EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = p.user_id) AS location
     FROM profiles p WHERE p.user_id = $1`,
    [userId],
  );
  const r = rows[0];
  if (!r) return { percent: 0, missing: [] as CompletionItem[] };
  const result = computeCompletion({
    photos: r.photos,
    bio: r.bio,
    prompts: r.prompts,
    interests: r.interests,
    verified: r.verified,
    relationshipGoal: r.goal,
    languages: r.languages,
    workOrEducation: r.work,
    height: r.height,
    city: r.city,
    location: r.location,
  });
  await db.query(
    'UPDATE profiles SET completion_percent = $2 WHERE user_id = $1 AND completion_percent <> $2',
    [userId, result.percent],
  );
  return result;
}
