# Deployment

> **No production or staging infrastructure has been deployed.** This document covers local running, device testing and the planned release path.

## Local stack

```bash
pnpm install && cp .env.example .env
pnpm setup:dev-secrets   # generates local JWT keys, pepper and sealing key into .env
pnpm docker:up && pnpm build:packages && pnpm db:migrate && pnpm db:seed:dev
pnpm --filter @minglo/api dev        # :4000
pnpm --filter @minglo/realtime dev   # :4100
pnpm --filter @minglo/worker dev     # :4200
pnpm --filter @minglo/admin dev   # :3001 (create an admin first with `pnpm --filter @minglo/worker admin:create`)
pnpm --filter @minglo/landing dev    # :3002
```

Media storage: the default `.env` uses `STORAGE_DRIVER=local` (files under `STORAGE_LOCAL_DIR`, development only). For an S3-compatible bucket set `STORAGE_DRIVER=s3` and the `S3_*` variables. Set `MODERATION_PROVIDER=dev_auto_approve` locally to auto-approve photos; it is ignored outside development/test. Share links point at `SHARE_LINK_BASE_URL` (the landing `/open` page).

Containerised services (optional): `docker compose -f infrastructure/docker/docker-compose.yml --profile apps up --build`.

## Android device testing

The app uses native modules (Reanimated 4, Gesture Handler 3, SecureStore, etc.), so use a **development build**, not Expo Go.

**Option A — local build (needs Android Studio + SDK, JDK 17, USB debugging on):**

1. Enable Developer options → USB debugging on the phone; connect it; `adb devices` must list it.
2. In `.env` set `EXPO_PUBLIC_API_URL=http://<your-PC-LAN-IP>:4000` and `EXPO_PUBLIC_REALTIME_URL=ws://<your-PC-LAN-IP>:4100` (phone and PC on the same Wi-Fi), **or** keep `localhost` and run `adb reverse tcp:4000 tcp:4000 && adb reverse tcp:4100 tcp:4100 && adb reverse tcp:8081 tcp:8081`.
3. Start the backend (above), then: `cd apps/mobile && npx expo run:android`. First build takes several minutes; it installs "Minglo" on the phone and opens it.
4. Later sessions: `pnpm mobile` and open the installed dev build.

**Option B — cloud build (free EAS account, no Android Studio):**

1. `npm i -g eas-cli && eas login`
2. `cd apps/mobile && eas build --profile development --platform android` → download/install the APK from the link on the phone.
3. `pnpm mobile`, then open the app and connect to the dev server (scan the QR / enter URL). Use the LAN IP values from step 2 above.

Sign-up and sign-in now talk to the real API. With no SMS/email provider configured, the worker prints codes to its own log (`[DEV ONLY — not sent]`), and with `OTP_DEV_ECHO=true` (development only) the code is also returned to the app. Synthetic, labelled data is still shown on tabs that have no backend yet, in development builds only.

## Planned release path (later phases, needs owner approval)

- Staging: managed Postgres (Supabase or equivalent) + managed Redis + container host for api/realtime/worker; Terraform in `infrastructure/terraform` (scaffold only today).
- Mobile: EAS profiles `preview` (internal APK), `production` (Play AAB), `production-apk` (direct download from landing page, with SHA-256 published).
- Landing: static export (`apps/landing/out`) to any static host/CDN.
- Admin: private deployment behind SSO/VPN + MFA; never publicly indexed.
- Migrations run as a release step (`pnpm db:migrate`), protected by advisory lock.
