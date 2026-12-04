# Phase Completion Report — Phase 9: Minglo Live

Date: 2026-12-04 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-9-live`, delivered as a pull request) · Status: **complete** (standing owner approval)

## 1. Completed features

| Requirement                       | Status             | Where / notes                                                                                                                       |
| --------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Start and end live broadcast      | Done, **not live** | Go Live screen with safety rules; host ends from the room. Off until Agora keys, flag and country review                            |
| Live discovery page               | Done               | Live tab with stream cards                                                                                                          |
| Trending live streams             | Done               | "Trending" tab ordered by current viewers                                                                                           |
| Country-based discovery           | Done               | "My country" tab and `country` filter                                                                                               |
| Viewer counts                     | Done               | Heartbeats every 30 s in Redis; shown live in the room and on cards                                                                 |
| Live comments                     | Done               | Realtime room events; rate limited; contact details refused                                                                         |
| Host profile and follow host      | Done               | Host card in the room with Follow; "View profile" opens the member page                                                             |
| Animated virtual gifts            | **Partial**        | Animated floating hearts work; paid gifts are shown as coming with Minglo Coins (Phase 11)                                          |
| Guest requests, multi-guest       | Done               | Ask to join, host accepts or declines, up to `live.maxGuests` guests on screen with their own video tiles                           |
| Host moderation                   | Done               | Hide comments, comments off, mute/unmute, remove viewers, take guests off screen; all logged                                        |
| Mute and remove viewers           | Done               | Removed viewers cannot rejoin; their room socket is dropped                                                                         |
| Report streams                    | Done               | One report per person per stream, optional block                                                                                    |
| Emergency moderator termination   | Done               | `pnpm --filter @minglo/worker live:terminate <id> --reason "…"`; admin button in Phase 13                                           |
| Optional features behind flags    | Flags only         | `live.battles`, `live.challenges`, `live.topSupporters`, `live.rankings`, `live.achievements`, `live.multiHost` stay off; not built |
| Managed RTC, scalable delivery    | Done               | Agora live broadcasting; viewers receive from Agora's edge network                                                                  |
| No video through the main API     | Done               | API only signs tokens and keeps state                                                                                               |
| Live content moderation           | **Partial**        | Text filtering, host tools, reports, escalation and termination; no automated video moderation provider yet                         |
| Stream safety controls            | Done               | Verified hosts, minimum account age, safety rules, blocks, short viewer tokens, comment limits                                      |
| Moderation escalation             | Done               | Distinct reports flag a stream and queue `live.escalated` (logged for on-call)                                                      |
| Provider usage monitoring         | Done               | Broadcaster and viewer minutes per day                                                                                              |
| Stream spending limits            | Done               | Monthly budget alerts at 50/80/100 %, new streams stop at the budget, cap on concurrent streams                                     |
| Off until compliance is satisfied | Done               | `live.enabled` off and `live.allowedCountries` empty                                                                                |

## 2. Incomplete / not done

- Live is not live: needs Agora keys, the per-country review, then the flag.
- No automated video moderation; moderator alerts go to logs; termination is a command until Phase 13.
- Paid gifts wait for Minglo Coins (Phase 11). Optional features are flags only.
- Removal is enforced by the app and token expiry (10 minutes), not by Agora's kicking API.
- Not run on phones or against a real Agora project.

## 3. Files

- Database: `database/migrations/20261204000012_live.sql`
- API: `apps/api/src/live/*`, `calls/rtc.ts` (subscriber tokens), `match/safety.service.ts` (blocks leave live rooms)
- Realtime: `apps/realtime/src/server.ts`, `protocol.ts`, `main.ts`
- Worker: `apps/worker/src/live.ts`, `terminate-live.ts`, `delivery/handlers.ts`, `main.ts`
- Packages: types, validation, api-client
- Mobile: `src/lib/live.ts`, `src/lib/rtc.ts`, `src/lib/messaging.ts`, `src/app/(tabs)/live.tsx`, `src/app/live/start.tsx`, `src/app/live/[id].tsx`, `src/components/live/*`, report panel, 6 locales

## 4. Migrations

`20261204000012_live` (tables in DATABASE.md). RLS on every new table.

## 5. New dependencies

None.

## 6. Commands

- `pnpm db:migrate`
- Emergency stop: `pnpm --filter @minglo/worker live:terminate <streamId> --reason "why" [--admin <adminUserId>]`
- Turn on (after the review): `UPDATE app_settings SET value = '["PK"]' WHERE key = 'live.allowedCountries';` then `UPDATE feature_flags SET enabled = true WHERE key = 'live.enabled';`

## 7. Android testing

Android Hermes bundle export succeeds. No device, emulator or Agora project in the sandbox, so no real stream was tried (owner to-do).

## 8. Test results (real runs, sandbox)

- Format, lint, typecheck, unit tests: all green (mobile 47, validation 25, realtime 11, worker 12, …).
- Integration: API 69 (8 new live), worker 10 (1 new live), database + Redis 10. All pass.
- Build 13/13, Android Hermes export OK, `pnpm audit --prod --audit-level high`: no high or critical (7 moderate, transitive).
