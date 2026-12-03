# Project Plan

Minglo ships as native Android/iOS apps (Expo), a private admin dashboard and a static download site. Work proceeds in owner-approved phases; each phase ends with a Phase Completion Report and a stop.

| #   | Phase                         | Scope (summary)                                                                                                                |
| --- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Foundation                    | Monorepo, design system, app shell & screens, API/realtime/worker skeletons, DB foundation, CI, tests, load-test harness, docs |
| 2   | Authentication & accounts     | Email/phone OTP, sessions & refresh rotation, device binding, age gate, account deletion, consent capture                      |
| 3   | Profiles & media              | Profile CRUD, photo upload pipeline, moderation hooks, verification groundwork                                                 |
| 4   | Discovery & matching          | Geo search (PostGIS), preference filters, swipe/like/match engine, ranking v1, limits                                          |
| 5   | Messaging                     | 1:1 chat over realtime gateway, delivery/read receipts, media messages, safety filters                                         |
| 6   | Notifications                 | Push (FCM/APNs), in-app inbox, preferences, quiet hours                                                                        |
| 7   | Safety & moderation           | Reporting, blocking, admin review queues, automated signals, audit trail                                                       |
| 8   | Verification                  | Selfie/liveness verification with a vetted provider                                                                            |
| 9   | Subscriptions                 | Store billing (Play Billing / StoreKit), entitlements, tier limits                                                             |
| 10  | Wallet & coins                | Coin packages, ledger, gifts, refunds/chargebacks                                                                              |
| 11  | Live streaming                | Provider integration, live rooms, gifting, moderation                                                                          |
| 12  | Voice/video calls             | 1:1 calls, safety controls                                                                                                     |
| 13  | Admin dashboard (full)        | RBAC + MFA auth, user management, finance, moderation consoles                                                                 |
| 14  | Analytics & experimentation   | Event pipeline, dashboards, A/B framework                                                                                      |
| 15  | Internationalisation polish   | Translation QA, RTL audit, locale-specific content                                                                             |
| 16  | Performance & scale           | Read replicas, caching, partitioning, load tests on staging                                                                    |
| 17  | Security hardening            | Pen-test fixes, secret rotation, abuse/rate-limit tuning                                                                       |
| 18  | Staging & release engineering | Staging infra, EAS pipelines, signed APK distribution                                                                          |
| 19  | Store submission              | Play Store / App Store listings, policy compliance, legal review                                                               |
| 20  | Launch & operations           | Production rollout, monitoring, on-call runbooks                                                                               |

Phase numbering follows the owner's master prompt; exact scope of each later phase is confirmed when that phase starts.
