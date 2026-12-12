# Phase Completion Report — Phase 15: Internationalisation polish

Status: complete on 2026-12-12 under the owner's standing approval.

## 1. Completed features

- **Translation audit**: en, ar, ur, es, fr, pt share every key and placeholder (parity test). Three hard-coded English labels moved to i18n (swipe hint, verified badge, LIVE badge).
- **RTL**: spacing uses start/end everywhere and a test refuses left/right margins and padding. Swipe stamps stay on the physical side because swiping is physical in every language (right = like).
- **Locale formatting**: one formatter (`apps/mobile/src/lib/format.ts`) for times, dates, numbers and compact counts in the app language. Western digits (0-9) in every language by decision.
- **Store listings**: title, subtitle, short and full description and keywords in 6 languages (`apps/mobile/store/listing`), tested against Play and App Store limits.
- **iOS app name and permission prompts** localized through `expo.locales` (`apps/mobile/languages`).
- **OTP email and SMS** in 6 languages, chosen from the member's locale, English fallback, every SMS fits one segment.
- **Dev fix**: empty values in `.env` (as copied from `.env.example`) now count as not set, so the API starts without editing S3 lines.

## 2. Incomplete / not done

- No native-speaker review (app, store text, OTP, permission prompts).
- No device check of RTL screens.
- Android permission dialogs are system text; nothing to localize there.

## 3. Files

- `apps/mobile/src/lib/format.ts`, `apps/mobile/store/listing/*.json`, `apps/mobile/languages/*.json`, `apps/mobile/app.json`
- `apps/mobile/src/components/match/SwipeDeck.tsx`, `apps/mobile/src/components/ui/Badge.tsx`, locale files
- `apps/worker/src/delivery/messages.ts`, `apps/worker/src/delivery/handlers.ts`
- `packages/config/src/env.ts`
- Tests: `apps/mobile/__tests__/format.test.ts`, `storeListing.test.ts`, `rtl.test.ts`, `apps/worker/test/messages.test.ts`, config env test

## 4. New dependencies

None.

## 5. Test results (real runs, sandbox)

format, lint, typecheck and unit tests green (mobile 72, worker 15, config 7). Integration: database 10, API 112, worker 13, all passed.

Not run: native builds, device RTL check, real SMS or email delivery.
