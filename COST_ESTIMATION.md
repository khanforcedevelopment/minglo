# Cost Estimation

> Rough monthly ranges in USD, **before** any purchase. Nothing has been bought. Prices change; re-check provider pricing before committing.

## Current (Phase 1)

$0 — everything runs locally in Docker. GitHub Actions usage on a private repo counts against the account's free minutes.

## Per growth profile (infrastructure only)

| Profile  | Compute (API/RT/worker) | Postgres                | Redis     | Storage/CDN | Monitoring      | Est. total / month |
| -------- | ----------------------- | ----------------------- | --------- | ----------- | --------------- | ------------------ |
| 1k users | $15–40                  | $0–25 (free/entry tier) | $0–10     | $0–10       | $0 (free tiers) | **$20–85**         |
| 10k      | $60–150                 | $25–100                 | $10–30    | $10–40      | $0–30           | **$105–350**       |
| 100k     | $300–800                | $200–600                | $50–150   | $100–400    | $50–200         | **$700–2.2k**      |
| 500k     | $1.5k–4k                | $1k–3k                  | $300–800  | $500–2k     | $200–600        | **$3.5k–10k**      |
| 1M       | $3k–8k                  | $2.5k–6k                | $600–1.5k | $1k–4k      | $400–1.2k       | **$7.5k–21k**      |

## Usage-based services (not included above, chosen in later phases)

- SMS OTP: per-message, varies strongly by country (Pakistan/Gulf rates differ) — biggest auth cost driver; prefer email/WhatsApp/OTP fallbacks.
- Push notifications: FCM free; APNs free.
- Live streaming / calls: per-minute pricing from the provider — likely the largest variable cost once Live ships.
- Face verification: per-check pricing.
- Store fees: Google Play / Apple take 15–30 % of subscriptions and coin purchases.
- One-time: Google Play developer account $25, Apple Developer Program $99/year, EAS build credits if exceeding free tier.

## Cost changes in Phase 1

None. No paid service was enabled.
