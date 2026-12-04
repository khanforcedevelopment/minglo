# Phase Completion Report — Phase 8: Audio and video calling

Date: 2026-12-04 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-8-calls`, delivered as a pull request) · Status: **complete** (standing owner approval)

## 1. Completed features

| Requirement                             | Status             | Where / notes                                                                                       |
| --------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| Managed RTC provider                    | Done, **not live** | Agora (`react-native-agora` in the app, `agora-token` on the server); off until the owner adds keys |
| Private audio and video calls           | Done               | One-to-one, between people who can already message each other                                       |
| Incoming call screen                    | Done               | Opens on the `call.incoming` socket event or when the call push is tapped                           |
| Background incoming call notifications  | Done, **partial**  | Normal push from the worker; no CallKit / full-screen Android ringing yet (see section 2)           |
| Accept and reject                       | Done               | Only the callee can accept; decline, cancel and timeout are separate statuses                       |
| Missed call history                     | Done               | Calls screen with All / Missed, call back, report, remove; missed-call push                         |
| Call duration                           | Done               | Live timer in the call; stored server-side from accept to end                                       |
| Camera switching, mute, speaker         | Done               | Plus camera on/off                                                                                  |
| Network quality indicator               | Done               | Four signal bars from Agora quality; worst quality stored with the call                             |
| Reconnection handling                   | Done               | "Reconnecting…" while Agora retries; a dropped peer is not treated as a hang-up                     |
| Call reporting                          | Done               | Report with reason, details and optional block                                                      |
| Short-lived RTC tokens on the backend   | Done               | AccessToken2 for one random channel and uid, `RTC_TOKEN_TTL_SECONDS`, renewed before expiry         |
| Recipient consent                       | Done               | Callee must accept; ring limit; blocking ends calls                                                 |
| No recording by default                 | Done               | No recording anywhere; the call screen shows "Private · not recorded"                               |
| Country-specific availability           | Done               | `calls.allowedCountries`, empty by default (off everywhere); checks profile and device country      |
| Provider usage monitoring               | Done               | `call_usage_daily` participant-minutes, calls and failures per day                                  |
| Configurable call limits                | Done               | Calls per day, per hour to the same person, max minutes, ring seconds (`app_settings`)              |
| Spending alerts                         | Done               | Once per threshold per month against `calls.monthlyBudgetMinutes`; outbox event and warning log     |
| Provider failure handling               | Done               | No keys → unavailable; failed token → 503; network/error endings counted as failures                |
| Disabled where compliance is incomplete | Done               | Empty allow-list plus `calls.audio` / `calls.video` flags off                                       |

## 2. Incomplete / not done

- Calling is not live: needs an Agora project, `RTC_PROVIDER=agora`, a compliance review per country and the flags turned on.
- No CallKit (iOS) or ConnectionService / full-screen intent (Android): a closed app shows a normal notification, not a full-screen ringing screen. No iOS VoIP push.
- Not run on phones or against a real Agora project. Needs a development build (Expo Go cannot load the native module).
- Spending alerts are not emailed yet (admin dashboard is Phase 13); usage is estimated from call durations.

## 3. Files

- Database: `database/migrations/20261204000011_calls.sql`
- API: `apps/api/src/calls/*` (rtc, settings, sql, service, controller, module), `match/safety.service.ts` (block ends calls)
- Worker: `apps/worker/src/calls.ts`, `delivery/handlers.ts`, `main.ts`
- Packages: types, validation, api-client, config (RTC env)
- Mobile: `src/lib/rtc.ts`, `src/lib/calls.ts`, `src/app/call/[id].tsx`, `src/app/calls.tsx`, chat header buttons, Messages header, push routing, report panel, `app.json` permissions, 6 locales

## 4. Migrations

`20261204000011_calls` (tables in DATABASE.md). RLS on every new table.

## 5. New dependencies

`react-native-agora` (mobile, native module), `agora-token` (API).

## 6. Commands

- `pnpm db:migrate`
- API env: `RTC_PROVIDER=agora`, `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE`, `RTC_TOKEN_TTL_SECONDS`
- Turn on (after the compliance review): `UPDATE app_settings SET value = '["PK"]' WHERE key = 'calls.allowedCountries';` then `UPDATE feature_flags SET enabled = true WHERE key IN ('calls.audio','calls.video');`

## 7. Android testing

Android Hermes bundle export succeeds. No device, emulator or Agora project in the sandbox, so no real call was made (owner to-do).

## 8. Test results (real runs, sandbox)

- Format, lint, typecheck, unit tests: all green (mobile 41, validation 22, realtime 10, worker 12, …).
- Integration: API 61 (7 new calls), worker 9 (1 new calls sweep), database + Redis 10. All pass.
- Build 13/13, Android Hermes export OK, `pnpm audit --prod --audit-level high`: no high or critical (7 moderate, transitive).
