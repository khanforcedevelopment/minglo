# Phase Completion Report — Phase 5: Minglo Discover

Date: 2026-12-04 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-5-discover`, delivered as a pull request) · Status: **complete** (standing owner approval)

## 1. Completed features

| Requirement                                                     | Status | Where / notes                                                                                              |
| --------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------- |
| Nearby, online, recently joined, worldwide, verified            | Done   | Section chips on the Discover tab; plus a "For you" section                                                |
| Profile grid                                                    | Done   | Two-column grid, infinite scroll, pull to refresh                                                          |
| Profile visitors                                                | Done   | Last 30 days; free shows the latest 3, paid plans all; reciprocal privacy                                  |
| Favourites                                                      | Done   | Private list, star on the member profile                                                                   |
| Follow and unfollow                                             | Done   | Counts on the member profile; followers/following lists                                                    |
| Friend requests                                                 | Done   | Send, accept, decline, cancel, unfriend; 30-day cool-down after a decline                                  |
| Friendship mode / dating mode                                   | Done   | Viewer picks a mode; members choose where they appear (dating, friends, both)                              |
| Search                                                          | Done   | Name (prefix and fuzzy) and interest                                                                       |
| Advanced filters                                                | Done   | Country, city, distance, online, verified, age, languages, interests, goals (API); main ones in the app    |
| Interest-based recommendations                                  | Done   | "For you" ranks shared interests first, plus goal, distance, activity, quality                             |
| Discover without swiping                                        | Done   | Separate tab, no swipe needed                                                                              |
| Message requests with consent                                   | Done   | One short first message, recipient accepts or declines; who can send is configurable; daily limit per plan |
| Country / city / distance / online filters, sorting, pagination | Done   | Four sorts, keyset cursors                                                                                 |
| Cached discovery results                                        | Done   | Id pages cached 60 s in Redis; profiles re-checked every time                                              |
| Respect blocking and privacy                                    | Done   | Same eligibility as Match; blocks clear every connection                                                   |

## 2. Incomplete / not done

- **`discover.enabled` flag is off.**
- **Accepted message requests do not open a chat yet** (messaging is Phase 7).
- **No notifications** for follows and requests yet.
- **Seeing all visitors** needs a paid plan, and billing is Phase 10.
- Languages, interests and goals filters exist in the API but the app's filter sheet shows the main ones only.
- **Not tested on a device**, and no screenshots were taken this phase (type-check, lint and component tests only).

## 3. Files

New: migration 8, `apps/api/src/discover/*` (discover and social services, controller, module, helpers), `apps/api/test/discover.integration.test.ts`, mobile `app/connections.tsx`, `app/discover-filters.tsx`, `app/discover-settings.tsx`, `components/discover/{PersonTile,ConnectActions}.tsx`, `lib/discover.ts`, `stores/discover.ts`, `__tests__/discover.test.tsx`. Changed: Discover tab, member profile, privacy screen, profile service (visits, incognito rule), block cleanup, settings service, tier limits, validation/types/api-client, worker cleanup, translations, docs.

## 4. Migrations

`20261204000008_discover`: `discover_settings`, `user_follows`, `user_favourites`, `friend_requests`, `friendships`, `profile_visits`, `message_requests`, `discover_quotas`, `incognito_allows()` function, recent sign-up index, 3 settings. RLS enabled on every new table.

## 5. New dependencies

None.

## 6. Commands

```bash
pnpm docker:up && pnpm build:packages && pnpm db:migrate
UPDATE feature_flags SET enabled = true WHERE key = 'discover.enabled';   -- then: redis-cli DEL config:public:v1
pnpm check && pnpm test:integration
```

## 7. Android testing

Turn on `discover.enabled`. With two or three accounts that have an approved photo and a location: browse sections, switch Dating/Friends, use filters and search, open a profile (the other account then sees a visitor), follow, favourite, send a friend request and a message request, then accept them from Connections on the other phone. Try Discover settings (who can message, hide visits).

## 8. Test results (real runs, sandbox)

- Unit: ui 8, security 16, database 4, config 6, observability 2, validation 16, api-client 7, api 7, realtime 8, worker 12, mobile 21, all pass.
- Integration (real Postgres 16 + PostGIS, Redis 7): database 10, **API 37 (13 auth, 7 profiles, 10 match, 7 discover)**, worker 5, all pass.
- Lint + typecheck + test 53/53; Prettier clean; builds 13/13; Android Hermes bundle export OK; audit: no high/critical (7 moderate, transitive).
- Not run: device tests, screenshots, load tests on Discover queries.

## 9. Credentials / decisions needed later

None required. Owner may tune: daily message requests per plan (`limits.tiers` / `limits.messageRequestsPerDay`), friend requests per day, cache time, what counts as a "new" member.

## 10. Security notes

Recipient consent before any non-match contact; contact details refused in first messages; request settings per member; 30-day cool-down after a decline; daily limits; favourites private; reciprocal visit privacy; incognito respected; blocks clear all connections; distance order uses whole-kilometre buckets; cache holds ids only.

## 11. Performance notes

One SQL statement per page with keyset pagination; nearby uses the PostGIS GIST index; "For you" ranks a bounded pool of 1000; partial indexes for pending requests and recent sign-ups. Not load-tested at scale yet (Phases 16 and 18).

## 12. Cost notes

No new paid services.

## 13. Git

Branch `phase-5-discover` → pull request into `main`, merged after green CI. Commits authored as "Minglo Dev". No secrets committed.

## 14. Next phase

Phase 6 (social networking) starts right after this merge.
