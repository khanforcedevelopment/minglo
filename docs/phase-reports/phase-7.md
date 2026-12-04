# Phase Completion Report — Phase 7: Real-time private messaging

Date: 2026-12-04 · Repo: https://github.com/khanforcedevelopment/minglo (branch `phase-7-messaging`, delivered as a pull request) · Status: **complete** (standing owner approval)

## 1. Completed features

| Requirement                         | Status             | Where / notes                                                                                           |
| ----------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| One-to-one private messaging        | Done               | Messages tab and chat screen                                                                            |
| Match-based conversations           | Done               | "Message" on a match's profile opens the chat                                                           |
| Message requests (accept / decline) | Done               | Phase 5 requests; accepting opens the chat with the request text as the first message                   |
| Text and emojis                     | Done               | Quick emoji row plus the keyboard                                                                       |
| Stickers                            | Done               | 12 original stickers (system emoji on Minglo cards, no third-party art)                                 |
| Photo messages                      | Done               | Stripped and held until approved; sender sees it at once                                                |
| Voice notes                         | Done               | Up to 120 s, M4A, recorded with `expo-audio`                                                            |
| Short video messages                | Done               | Up to 60 s, played with `expo-video`                                                                    |
| Replies and reactions               | Done               | Long-press menu; six reactions                                                                          |
| Delivery status and read receipts   | Done               | Sent, delivered, read ticks; read receipts can be turned off (reciprocal)                               |
| Typing indicators                   | Done               | Over the socket only, members only                                                                      |
| Online presence                     | Done               | Uses the existing presence system and respects "hide online status"                                     |
| Unread counters                     | Done               | Per chat and on the tab badge                                                                           |
| Search, archive, mute, delete       | Done               | Search by name or text; delete hides history for you only                                               |
| Block and report                    | Done               | Report a message (text kept as evidence) and optionally block; block works immediately                  |
| Push notifications                  | Done, **not live** | Worker sends via Expo; uses the log provider until the owner sets up EAS/FCM/APNs                       |
| Horizontally scalable WebSocket     | Done               | Gateways subscribe per connected user on Redis; any number of instances                                 |
| Redis presence                      | Done               | Existing `presence:user:*` keys; used to skip pushes                                                    |
| Distributed event delivery          | Done               | API publishes per-user frames to `rt:u:{userId}`                                                        |
| Durable PostgreSQL storage          | Done               | Every message committed before any event; Redis is never the store                                      |
| Acknowledgements                    | Done               | Send returns the stored message; delivery and read acks through receipts                                |
| Client idempotency keys             | Done               | `clientId`; concurrent retries return one message                                                       |
| Retry-safe delivery                 | Done               | Failed sends stay in the chat with "tap to retry", same key                                             |
| Reconnection and offline sync       | Done               | Backoff with jitter; on reconnect the app fetches `?after=<seq>` for open chats and refreshes the inbox |
| Cursor pagination                   | Done               | Inbox keyset cursor; messages by sequence number                                                        |
| Conversation-level authorization    | Done               | Membership on every route; permission re-checked inside the send transaction                            |
| Message indexing                    | Done               | `(conversation_id, seq)`, id, trigram on text, inbox index                                              |
| Background media processing         | Done               | Outbox → worker moderation approval → `conversation.updated`                                            |
| Partitioning strategy               | Done               | Monthly range partitions, worker keeps 4 months ahead                                                   |
| Anti-spam and configurable limits   | Done               | Per minute, per day, duplicate text across chats; all in `app_settings`                                 |
| No message content in logs          | Done               | Only event types and error messages are logged; pushes never include text                               |

## 2. Incomplete / not done

- Push delivery is not live (needs EAS project and FCM/APNs keys). The app registers for push only when an EAS project id exists.
- Not run on a phone: voice recording, video playback, push, and two people chatting live.
- No end-to-end encryption. No "delete for everyone" for whole chats (unsend is per message). Search is simple `ILIKE`.
- Media moderation still uses the dev auto-approve provider.

## 3. Files

- Database: `database/migrations/20261204000010_messaging.sql`
- API: `apps/api/src/messaging/*`, changes in `match/safety.service.ts`, `discover/social.service.ts`, `profiles/media.service.ts`, `infra/infra.module.ts`
- Realtime: `apps/realtime/src/server.ts`, `main.ts`, `protocol.ts`
- Worker: `apps/worker/src/messaging.ts`, `delivery/handlers.ts`, `main.ts`
- Packages: types, validation, api-client, config (push env), database (idle connection errors)
- Mobile: `src/lib/messaging.ts`, `src/lib/push.ts`, `src/components/chat/*`, `src/app/chat/[id].tsx`, `src/app/(tabs)/messages.tsx`, Message button, privacy setting, tab badge, 6 locales

## 4. Migrations

`20261204000010_messaging` (new tables listed in DATABASE.md). RLS on every new table and on every new partition.

## 5. New dependencies

`expo-audio`, `expo-video`, `expo-notifications`, `expo-clipboard` (all Expo SDK 58 modules, installed with `expo install`).

## 6. Commands

- `pnpm db:migrate`
- Worker push: `PUSH_PROVIDER=log` (default) or `expo` with `EXPO_ACCESS_TOKEN`
- Turn on: `UPDATE feature_flags SET enabled = true WHERE key = 'messaging.enabled';`

## 7. Android testing

Android Hermes bundle export succeeds. No device or emulator in the sandbox, so recording, playback and push were not tried on a phone (owner to-do).

## 8. Test results (real runs, sandbox)

- Format, lint, typecheck, unit tests: all green (mobile 35, realtime 10, validation 19, …).
- Integration: API 54 (10 new messaging), worker 8, database + Redis 10. All pass.
- Build 13/13, Android export OK, `pnpm audit --prod --audit-level high`: no high or critical (7 moderate, transitive).

## 9. Credentials / decisions needed later

EAS project id, FCM and APNs credentials, optional Expo access token. Message limits if the defaults do not suit.

## 10. Security notes

Block takes effect inside the send transaction and removes the Redis typing set. Media hidden from the recipient until approved. Pushes carry ids only. Found and fixed a crash: an idle Postgres connection closed by the server raised an unhandled pool error; pools now handle it.

## 11. Performance notes

Message sends are one short transaction with a row lock per conversation (no global lock). Gateways only subscribe to channels of connected users. Inbox reads use a covering index; message pages use `(conversation_id, seq)`. Partitions keep message indexes small per month.

## 12. Cost notes

No paid services added. Expo push is free at this scale; FCM and APNs are free.

## 13. Git

Branch `phase-7-messaging`, squash-merged when CI is green.
