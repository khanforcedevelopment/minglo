# Phase Completion Report — Phase 3: Complete User Profile System

Date: 2026-12-03 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-3-profiles`, delivered as a pull request) · Status: **awaiting owner approval**

## 1. Completed features

| Requirement                              | Status                               | Where / notes                                                                       |
| ---------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------- |
| Display name, date of birth, gender      | Done                                 | Edit screen; date of birth is fixed after sign-up                                   |
| Calculated age                           | Done                                 | Computed from date of birth, never stored separately                                |
| Optional pronouns                        | Done                                 | Free text, 30 chars, contact-info filter                                            |
| Dating preferences                       | Done                                 | Interested in, age range, max distance                                              |
| Country, city, approximate location      | Done                                 | Device location coarsened to ~1 km; exact point never returned                      |
| Languages, occupation, education, height | Done                                 | 37 language codes, max 10                                                           |
| Relationship goals, interests, hobbies   | Done                                 | 24 interests, free-text hobbies (max 10)                                            |
| Biography                                | Done                                 | 500 chars; phone numbers, emails and handles refused                                |
| Profile prompts                          | Done                                 | 12 prompts, up to 3 answers                                                         |
| Up to nine photos                        | Done                                 | Upload, crop, rearrange, remove                                                     |
| Optional introduction video              | Done, **flag off**                   | MP4/MOV ≤ 30 s, metadata stripped; not transcoded                                   |
| Verification badge                       | Done                                 | Only via an approved verification; enforced by a database trigger                   |
| Online status, last active               | Done                                 | Online / active today / this week; can be hidden                                    |
| Profile completion percentage            | Done                                 | 12 weighted items + "next step" hint                                                |
| Photo uploading                          | Done                                 | Private storage, short-lived signed URLs                                            |
| Photo cropping                           | Done                                 | 4:5 crop in the picker; server also accepts a crop rectangle                        |
| Photo rearrangement                      | Done                                 | Move earlier / later buttons (not drag and drop)                                    |
| Profile editing, preview                 | Done                                 | Preview shows exactly what others see (approved photos only)                        |
| Profile sharing                          | Done                                 | App-only link `minglo://u/<code>`, revocable; landing `/open` shows no profile data |
| Profile visibility, hide distance        | Done                                 | Privacy & visibility screen                                                         |
| Hide online status, incognito, pause     | Done                                 | Incognito hides you from everyone until likes exist (Phase 4)                       |
| Selfie verification                      | Done, **flag off**                   | Random pose + front camera; human review                                            |
| Optional identity verification           | **Visibly disabled**                 | Needs an external provider and legal review                                         |
| Secure uploads                           | Done                                 | Type/size limits, re-encoding, EXIF/GPS removal, duplicate detection, rate limits   |
| Moderate photos and videos               | Queue done; **no review screen yet** | Only approved media is shown; admin review UI is Phase 13                           |
| No exact GPS / contact info / ID docs    | Done                                 | See security notes                                                                  |

## 2. Incomplete / not done

- **No admin review screens.** In production, photos and videos stay "in review" until someone approves them, and that screen comes with the admin dashboard (Phase 13). Locally `MODERATION_PROVIDER=dev_auto_approve` approves them.
- **No automatic image/video moderation** (needs a paid provider choice).
- **Identity verification** is disabled until a provider is chosen.
- **Intro video and selfie verification are built but their flags are off** until a review process exists.
- **S3 storage not tested against a real bucket** (only the local storage driver ran; MinIO could not be pulled in the sandbox).
- Video is not transcoded; incognito "visible to people you liked" and blocking need Phase 4.
- **Not tested on a physical device** (camera, gallery picker, location); no native build.

## 3. Files

136 files changed against `main` (73 added, 63 modified). Main additions: `apps/api/src/profiles/*` (storage, image, mp4, media, photos, profile, verification, features, completion, controllers), `apps/api/test/{harness,profiles.integration.test}.ts`, `apps/worker/src/storage.ts`, mobile screens `edit-profile`, `profile-preview`, `privacy`, `verify`, `u/[code]`, components `ProfileView`, `PhotoGrid`, libs `profile`, `media`, `labels`, landing `/open`, migration 6.

## 4. Migrations

`20261203000006_profiles_media_verification`: `media_uploads`, `profile_photos`, `profile_videos`, `profile_prompts` (+12 seeded), `profile_prompt_answers`, `profile_share_links`, `verification_requests`, `storage_deletions`; profile columns `hobbies`, `profile_updated_at`, `verification_kind`; `moderation_status` enum; `assert_verified_badge` trigger; flags `profile.introVideo`, `verification.selfie`, `verification.identity` (all off). RLS enabled on every new table.

## 5. New dependencies

API: `sharp` 0.35.6, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`. Worker: `@aws-sdk/client-s3`. Mobile: `expo-image-picker`, `expo-location`. No paid services.

## 6. Commands

```bash
pnpm install && pnpm setup:dev-secrets
pnpm docker:up && pnpm build:packages && pnpm db:migrate && pnpm db:seed:dev
# .env: STORAGE_DRIVER=local, MODERATION_PROVIDER=dev_auto_approve (development only)
pnpm --filter @minglo/api dev & pnpm --filter @minglo/worker dev & pnpm --filter @minglo/realtime dev
pnpm mobile
pnpm check && pnpm test:integration
```

To try flagged features locally: `UPDATE feature_flags SET enabled = true WHERE key IN ('profile.introVideo','verification.selfie');` then `redis-cli DEL config:public:v1`.

## 7. Android testing

Same setup as Phase 2. With `STORAGE_DRIVER=local`, set `API_PUBLIC_URL` to the address the phone uses (e.g. `http://<PC LAN IP>:4000`) so signed upload/image URLs work. Try: Profile → Edit profile → add photos (crop), reorder, remove → fill details → Save → Preview; Privacy → pause / incognito / share link; Verification (after enabling the flag). Keep the worker running so photos get approved in development.

## 8. Test results (real runs, sandbox)

- Unit: ui 8, security 16, database 4, config 6, observability 2, validation 11, api-client 6, api 7, realtime 8, worker 12, mobile 17 — all pass.
- Integration (real Postgres 16 + PostGIS, Redis 7): database 10, **API 20 (13 auth + 7 profiles)**, worker 3 — all pass.
- Lint + typecheck + test: 53/53 Turbo tasks green; Prettier clean; builds 13/13; Android Hermes bundle export OK.
- `pnpm audit --prod --audit-level high`: it first flagged sharp 0.34 (libvips/libheif issues); upgraded to 0.35.6, re-ran the API tests, now no high/critical (7 moderate, transitive).
- Bugs found by tests and fixed: signed upload URLs were refused by Fastify's 100-character route parameter limit.
- Not run: device tests, S3 against a real bucket, real moderation/ID providers, UI automation, load tests.

## 9. Credentials / decisions needed later (none required to continue)

Storage: an S3-compatible bucket (AWS S3, Cloudflare R2 or Supabase Storage) with access keys. Moderation: whether to use an automated provider (cost per image). Identity verification: a provider (e.g. Persona, Veriff, Onfido) plus legal review.

## 10. Security notes

Private bucket with expiring signed URLs; every image re-encoded (EXIF/GPS removed); MP4 metadata boxes neutralised; others only see approved media; badge only via approved review (DB trigger); selfies never shown and deleted 30 days after a decision; exact coordinates never returned, distance bucketed and hideable; contact details refused in profile text; share links revocable and app-only; media files deleted with the account.

## 11. Performance notes

Image processing runs in the API with sharp (not benchmarked yet); it can move to the worker later if upload volume grows. Online status is one Redis key per user; last-active writes are throttled to once per 5 minutes per user. Signed URLs avoid proxying file bytes through the API when using S3.

## 12. Cost notes (rough estimates, not quotes)

No new paid services. Later: object storage (a few US dollars per 100 GB per month; R2 has no egress fees), optional automated moderation (roughly USD 1 per 1,000 images), identity verification (roughly USD 1–2 per check).

## 13. Git

Branch `phase-3-profiles` → pull request into `main`. Commits authored as "Minglo Dev". No secrets committed.

## 14. Next phase

Phase 4 is not started and waits for owner approval.
