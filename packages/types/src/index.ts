/**
 * Shared Minglo domain and API types.
 * These types describe the wire contract between apps. Keep them free of runtime dependencies.
 */

export type ServiceName = 'api' | 'realtime' | 'worker' | 'admin' | 'landing' | 'mobile';

export type AppEnvironment = 'development' | 'test' | 'staging' | 'production';

export type DependencyStatus = 'up' | 'down' | 'degraded' | 'not_configured';

export interface HealthResponse {
  status: 'ok';
  service: ServiceName;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface ReadinessResponse {
  status: 'ready' | 'not_ready';
  service: ServiceName;
  checks: Record<string, { status: DependencyStatus; latencyMs?: number; error?: string }>;
  timestamp: string;
}

export interface VersionResponse {
  service: ServiceName;
  version: string;
  commit: string | null;
  environment: AppEnvironment;
  /** Minimum mobile app version the backend still supports (forced-update gate). */
  minimumSupportedAppVersion: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

/** Cursor-based pagination envelope. Never use OFFSET pagination for large tables. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export type Gender = 'woman' | 'man' | 'non_binary' | 'other' | 'prefer_not_to_say';

export type InterestedIn = 'women' | 'men' | 'everyone';

export type RelationshipGoal =
  'long_term' | 'short_term' | 'friendship' | 'figuring_out' | 'networking';

export type MembershipTier = 'free' | 'plus' | 'gold' | 'vip';

export type AccountStatus = 'pending_verification' | 'active' | 'suspended' | 'banned' | 'deleted';

export type SupportedLocale = 'en' | 'ar' | 'ur' | 'es' | 'fr' | 'pt';

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
  /** ISO country codes where the feature is allowed; empty = all regions allowed. */
  allowedCountries: string[];
}

export interface PublicAppConfig {
  appName: string;
  tagline: string;
  maintenanceMode: boolean;
  minimumSupportedAppVersion: string;
  features: Record<string, boolean>;
}

/* ----------------------------- Authentication ---------------------------- */

export type OtpChannel = 'email' | 'sms';

export type OtpPurpose =
  | 'register'
  | 'login'
  | 'step_up'
  | 'password_reset'
  | 'verify_email'
  | 'verify_phone'
  | 'account_deletion';

export interface OtpChallengeInfo {
  challengeId: string;
  purpose: OtpPurpose;
  channel: OtpChannel;
  /** Masked destination, e.g. j•••@gmail.com or +92•••••4567. */
  destination: string;
  expiresAt: string;
  resendAvailableAt: string;
  /** Development only (APP_ENV=development and OTP_DEV_ECHO=true). Never present in staging/production. */
  devCode?: string;
}

export interface AuthTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  sessionId: string;
}

export interface AuthUser {
  id: string;
  status: AccountStatus;
  displayName: string | null;
  email: string | null;
  phone: string | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  mfaEnabled: boolean;
  hasPassword: boolean;
  linkedProviders: Array<'google' | 'apple'>;
  /** Set while an account deletion is scheduled (grace period). */
  deletionScheduledFor: string | null;
}

export type AuthResult =
  | { status: 'authenticated'; tokens: AuthTokens; user: AuthUser }
  | {
      status: 'challenge_required';
      reason: 'verify_contact' | 'suspicious_login' | 'otp_login';
      challenge: OtpChallengeInfo;
    }
  | { status: 'mfa_required'; mfaToken: string; expiresAt: string }
  | {
      status: 'registration_required';
      socialToken: string;
      email: string | null;
      expiresAt: string;
    };

export interface SessionInfo {
  id: string;
  current: boolean;
  authMethod: string;
  platform: string | null;
  deviceModel: string | null;
  country: string | null;
  createdAt: string;
  lastUsedAt: string;
}

export interface TotpSetupResponse {
  secret: string;
  otpauthUrl: string;
}

export interface RecoveryCodesResponse {
  recoveryCodes: string[];
}

/** Access-token claims. `sid` lets services check session revocation cheaply. */
export interface AccessTokenClaims {
  sub: string;
  sid: string;
  typ: 'access';
  amr: string[];
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

/* ------------------------------------------------------------------ */
/* Phase 3: profiles                                                  */
/* ------------------------------------------------------------------ */

export type ModerationStatus = 'pending' | 'approved' | 'rejected';

export interface ProfilePhoto {
  id: string;
  position: number;
  /** Short-lived signed URL. */
  url: string;
  thumbUrl: string;
  width: number;
  height: number;
  /** Only present for the owner; other people only ever see approved photos. */
  moderationStatus?: ModerationStatus;
}

export interface ProfileVideo {
  url: string;
  durationMs: number;
  moderationStatus?: ModerationStatus;
}

export interface ProfilePromptAnswer {
  prompt: string;
  answer: string;
}

/** Coarse presence, never more precise than this. */
export type ActivityStatus = 'online' | 'active_today' | 'active_this_week' | 'inactive' | 'hidden';

/** What other people see. Never contains contact details, exact location or documents. */
export interface PublicProfile {
  userId: string;
  displayName: string;
  age: number;
  gender: Gender;
  pronouns: string | null;
  bio: string | null;
  countryCode: string;
  city: string | null;
  relationshipGoal: RelationshipGoal | null;
  occupation: string | null;
  education: string | null;
  heightCm: number | null;
  languages: string[];
  interests: string[];
  hobbies: string[];
  prompts: ProfilePromptAnswer[];
  photos: ProfilePhoto[];
  introVideo: ProfileVideo | null;
  verified: boolean;
  activity: ActivityStatus;
  /** Bucketed (e.g. "less than 5 km"); null when hidden or unknown. */
  distance: { bucketKm: number; label: string } | null;
}

export interface PrivacySettings {
  showInDiscovery: boolean;
  hideDistance: boolean;
  hideOnlineStatus: boolean;
  incognito: boolean;
  paused: boolean;
}

export interface DiscoveryPreferences {
  interestedIn: InterestedIn;
  ageMin: number;
  ageMax: number;
  maxDistanceKm: number;
}

export type VerificationState = 'none' | 'pending' | 'approved' | 'rejected';

export interface MyProfile extends PublicProfile {
  dateOfBirth: string;
  completionPercent: number;
  /** Suggestions for what to add next, as stable keys the app translates. */
  missing: string[];
  privacy: PrivacySettings;
  preferences: DiscoveryPreferences;
  hasLocation: boolean;
  verification: { selfie: VerificationState; identity: VerificationState | 'unavailable' };
}

export interface UploadTicket {
  uploadId: string;
  /** PUT the raw file bytes here with the given headers before it expires. */
  uploadUrl: string;
  headers: Record<string, string>;
  expiresAt: string;
}

export interface ShareLink {
  code: string;
  url: string;
}

export interface SelfieChallenge {
  challengeId: string;
  pose: string;
  expiresAt: string;
}

/* --------------------------------- Match --------------------------------- */

export type SwipeAction = 'pass' | 'like' | 'super_like';

/** A swipe card: the public profile plus why it was shown. */
export interface MatchCandidate {
  profile: PublicProfile;
  /** This person super liked you (always shown, like other dating apps). */
  superLikedYou: boolean;
  sharedInterests: string[];
}

export interface CandidatePage {
  items: MatchCandidate[];
  nextCursor: string | null;
}

export interface MatchSummary {
  matchId: string;
  matchedAt: string;
  userId: string;
  displayName: string;
  age: number;
  verified: boolean;
  photoUrl: string | null;
}

export interface SwipeResult {
  action: SwipeAction;
  match: MatchSummary | null;
  quota: MatchQuota;
}

export interface MatchQuota {
  tier: MembershipTier;
  likesLeft: number | 'unlimited';
  superLikesLeft: number;
  /** Extra Super Likes bought with coins, used after the daily allowance. */
  superLikeCredits: number;
  boostsLeft: number;
  canRewind: boolean;
  canSeeWhoLikedYou: boolean;
  advancedFilters: boolean;
  activeBoostEndsAt: string | null;
  resetsAt: string;
}

export interface MatchFilters {
  countryCodes: string[];
  city: string | null;
  onlineOnly: boolean;
  recentlyActive: boolean;
  verifiedOnly: boolean;
  languages: string[];
  interests: string[];
  relationshipGoals: RelationshipGoal[];
}

export interface LikesReceived {
  count: number;
  /** Only filled for members whose plan includes "see who liked you". */
  profiles: MatchSummary[];
}

export interface BlockedUser {
  userId: string;
  displayName: string;
  blockedAt: string;
}

/* ------------------------------- Discover (Phase 5) ------------------------------- */

export type DiscoverSection = 'for_you' | 'nearby' | 'online' | 'new' | 'worldwide' | 'verified';
export type DiscoverMode = 'dating' | 'friendship';
export type DiscoverSort = 'recommended' | 'distance' | 'active' | 'newest';

export interface DiscoverCard {
  userId: string;
  displayName: string;
  age: number;
  city: string | null;
  countryCode: string;
  verified: boolean;
  activity: ActivityStatus;
  distance: PublicProfile['distance'];
  photoUrl: string | null;
  sharedInterests: string[];
}

export interface DiscoverPage {
  items: DiscoverCard[];
  nextCursor: string | null;
  /** Nearby needs a saved location; the app asks for one when true. */
  needsLocation: boolean;
}

export interface DiscoverSettings {
  mode: 'dating' | 'friendship' | 'both';
  shareVisits: boolean;
  messageRequests: 'everyone' | 'verified' | 'nobody';
  friendRequests: 'everyone' | 'nobody';
}

export interface PersonSummary {
  userId: string;
  displayName: string;
  age: number;
  verified: boolean;
  photoUrl: string | null;
  /** When the relationship started (follow, favourite, visit, friendship). */
  at: string;
}

export interface PeoplePage {
  items: PersonSummary[];
  nextCursor: string | null;
}

export interface VisitorsPage {
  /** Visitors in the last 30 days. */
  total: number;
  items: PersonSummary[];
  /** Visitors hidden because the plan shows only the latest few. */
  locked: number;
  /** False when the member turned off sharing their own visits. */
  sharing: boolean;
}

export type RequestStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export interface FriendRequestItem {
  id: string;
  direction: 'incoming' | 'outgoing';
  status: RequestStatus;
  person: PersonSummary;
  createdAt: string;
}

export interface MessageRequestItem {
  id: string;
  direction: 'incoming' | 'outgoing';
  status: RequestStatus;
  body: string;
  person: PersonSummary;
  createdAt: string;
}

export interface Relationship {
  following: boolean;
  followsYou: boolean;
  favourite: boolean;
  friendship: 'none' | 'outgoing' | 'incoming' | 'friends';
  friendRequestId: string | null;
  messageRequest: { id: string; direction: 'incoming' | 'outgoing'; status: RequestStatus } | null;
  matched: boolean;
  canSendFriendRequest: boolean;
  canSendMessageRequest: boolean;
  followers: number;
  followingCount: number;
}

/* ------------------------------- Social (Phase 6) ------------------------------- */

export type PostVisibility = 'public' | 'followers' | 'friends' | 'private';
export type ReactionKind = 'like' | 'love' | 'haha' | 'wow' | 'sad' | 'celebrate';
export type PostKind = 'text' | 'photo' | 'video' | 'share';

export interface PostAuthor {
  userId: string;
  displayName: string;
  verified: boolean;
  photoUrl: string | null;
}

export interface PostMedia {
  id: string;
  kind: 'photo' | 'video';
  url: string;
  thumbUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Shown to the author only; others only ever see approved media. */
  moderationStatus?: 'pending' | 'approved' | 'rejected';
}

export interface Post {
  id: string;
  author: PostAuthor;
  kind: PostKind;
  body: string | null;
  visibility: PostVisibility;
  community: string | null;
  media: PostMedia[];
  /** The original post for shares; null when it was removed or is not visible. */
  shared: Post | null;
  hashtags: string[];
  mentions: { userId: string; displayName: string }[];
  counts: { reactions: number; comments: number; shares: number };
  myReaction: ReactionKind | null;
  saved: boolean;
  mine: boolean;
  /** Author only: `pending` while media is being reviewed. */
  moderationStatus?: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  editedAt: string | null;
}

export interface PostPage {
  items: Post[];
  nextCursor: string | null;
}

export interface PostComment {
  id: string;
  postId: string;
  parentId: string | null;
  author: PostAuthor;
  body: string;
  mine: boolean;
  createdAt: string;
}

export interface CommentPage {
  items: PostComment[];
  nextCursor: string | null;
}

export interface Community {
  slug: string;
  memberCount: number;
  joined: boolean;
}

export interface HashtagStat {
  tag: string;
  posts: number;
}

export interface RewardsSummary {
  points: number;
  streak: number;
  checkedInToday: boolean;
  achievements: { slug: string; points: number; awardedAt: string | null }[];
  showInRankings: boolean;
}

export interface CheckInResult {
  streak: number;
  pointsAwarded: number;
  points: number;
  newAchievements: string[];
}

export interface RankingEntry {
  rank: number;
  author: PostAuthor;
  score: number;
}

/* ----------------------------- Messaging (Phase 7) ----------------------------- */

export type MessageKind = 'text' | 'sticker' | 'photo' | 'video' | 'voice' | 'system';

export interface MessageMedia {
  url: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** `pending` while being checked; the recipient gets no URL until approved. */
  status: 'pending' | 'approved' | 'rejected';
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string | null;
  kind: MessageKind;
  body: string | null;
  sticker: string | null;
  media: MessageMedia | null;
  replyTo: {
    id: string;
    senderId: string | null;
    kind: MessageKind;
    preview: string | null;
  } | null;
  reactions: { emoji: string; userId: string }[];
  mine: boolean;
  deleted: boolean;
  createdAt: string;
}

export interface MessagePage {
  items: ChatMessage[];
  /** For `before` paging: pass as `before` to load older messages. */
  nextBefore: number | null;
  /** For `after` sync: true when more newer messages remain. */
  hasMore: boolean;
}

export interface ConversationPeer {
  userId: string;
  displayName: string;
  verified: boolean;
  photoUrl: string | null;
  activity: ActivityStatus | null;
  /** False when the member paused, left, or is otherwise unavailable. */
  available: boolean;
}

export interface Conversation {
  id: string;
  peer: ConversationPeer;
  origin: 'match' | 'request' | 'friend';
  lastMessage: {
    seq: number;
    kind: MessageKind;
    preview: string | null;
    senderId: string | null;
    createdAt: string;
  } | null;
  lastSeq: number;
  unreadCount: number;
  archived: boolean;
  mutedUntil: string | null;
  /** The peer's read/delivered cursors; null when either side turned read receipts off. */
  peerReadSeq: number | null;
  peerDeliveredSeq: number;
  canMessage: boolean;
}

export interface ConversationPage {
  items: Conversation[];
  nextCursor: string | null;
}

/** Frames the realtime gateway pushes to connected devices (protocol v1). */
export type CallKind = 'audio' | 'video';
export type CallStatus =
  'ringing' | 'accepted' | 'declined' | 'missed' | 'cancelled' | 'ended' | 'failed';

/** A call as one participant sees it. */
export interface Call {
  id: string;
  conversationId: string;
  kind: CallKind;
  status: CallStatus;
  direction: 'outgoing' | 'incoming';
  peerId: string;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  endReason: string | null;
  /** Seconds the call keeps ringing (for the incoming screen countdown). */
  ringSeconds: number;
}

/** Everything the app needs to join the RTC channel. Tokens are short-lived. */
export interface CallJoin {
  call: Call;
  rtc: {
    provider: 'agora';
    appId: string;
    channel: string;
    uid: number;
    peerUid: number;
    token: string;
    expiresAt: string;
  };
}

export interface CallHistoryItem extends Call {
  peer: ConversationPeer;
}

export interface CallPage {
  items: CallHistoryItem[];
  nextCursor: string | null;
}

export interface CallAvailability {
  audio: boolean;
  video: boolean;
  /** Why calling is off, if it is: flag off, provider not set up, or not offered in this region. */
  reason: 'disabled' | 'provider' | 'region' | null;
}

/* ------------------------------ Live (Phase 9) ----------------------------- */

export type LiveStatus = 'live' | 'ended' | 'terminated';
export type LiveRole = 'host' | 'guest' | 'viewer';

export interface LivePerson {
  userId: string;
  displayName: string;
  verified: boolean;
  photoUrl: string | null;
}

export interface LiveGuest extends LivePerson {
  /** RTC uid, so the app can show the right video tile. */
  uid: number;
}

export interface LiveStream {
  id: string;
  title: string;
  status: LiveStatus;
  countryCode: string | null;
  host: LivePerson;
  hostUid: number;
  guests: LiveGuest[];
  viewerCount: number;
  likeCount: number;
  commentCount: number;
  commentsEnabled: boolean;
  startedAt: string;
  endedAt: string | null;
  endReason: string | null;
  /** Whether the viewer follows the host. */
  following: boolean;
}

export interface LiveStreamPage {
  items: LiveStream[];
  nextCursor: string | null;
}

export interface LiveJoin {
  stream: LiveStream;
  role: LiveRole;
  /** The host or a moderator stopped this person commenting. */
  muted: boolean;
  rtc: {
    provider: 'agora';
    appId: string;
    channel: string;
    uid: number;
    /** Host and guests publish; viewers only watch. */
    publisher: boolean;
    token: string;
    expiresAt: string;
  };
}

export interface LiveComment {
  id: string;
  streamId: string;
  user: LivePerson;
  body: string;
  createdAt: string;
}

export interface LiveCommentPage {
  items: LiveComment[];
  nextCursor: string | null;
}

export interface LiveGuestRequest {
  id: string;
  streamId: string;
  user: LivePerson;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'ended';
  createdAt: string;
}

export interface LiveViewer extends LivePerson {
  role: LiveRole;
  muted: boolean;
}

export interface LiveAvailability {
  watch: boolean;
  host: boolean;
  reason:
    | 'disabled'
    | 'provider'
    | 'region'
    | 'verification'
    | 'account_age'
    | 'capacity'
    | 'budget'
    | null;
}

export type LiveModerationAction = 'mute' | 'unmute' | 'remove' | 'remove_guest';

/** Events on a stream's room channel and on members' own channels. */
export type LiveEvent =
  | { type: 'live.comment'; data: LiveComment }
  | { type: 'live.comment.hidden'; data: { streamId: string; commentId: string } }
  | { type: 'live.stats'; data: { streamId: string; viewerCount: number; likeCount: number } }
  | { type: 'live.likes'; data: { streamId: string; count: number } }
  | { type: 'live.guests'; data: { streamId: string; guests: LiveGuest[] } }
  | { type: 'live.settings'; data: { streamId: string; commentsEnabled: boolean } }
  | {
      type: 'live.ended';
      data: { streamId: string; status: LiveStatus; endReason: string | null };
    }
  | { type: 'live.guestRequest'; data: LiveGuestRequest }
  | {
      type: 'live.guestDecision';
      data: { streamId: string; requestId: string; status: LiveGuestRequest['status'] };
    }
  | {
      type: 'live.moderated';
      data: { streamId: string; action: LiveModerationAction };
    }
  | { type: 'live.gift'; data: LiveGiftEvent };

export type RealtimeEvent =
  | { type: 'message.new'; data: ChatMessage }
  | { type: 'message.updated'; data: ChatMessage }
  | {
      type: 'receipt';
      data: {
        conversationId: string;
        userId: string;
        deliveredSeq: number;
        readSeq: number | null;
      };
    }
  | { type: 'typing'; data: { conversationId: string; userId: string; typing: boolean } }
  | { type: 'call.incoming'; data: Call }
  | { type: 'call.updated'; data: Call }
  | { type: 'conversation.updated'; data: { conversationId: string } }
  | { type: 'gift.received'; data: GiftTransaction }
  | LiveEvent;

/* ------------------------------ memberships ------------------------------- */

export type PaidTier = Exclude<MembershipTier, 'free'>;
export type MembershipPeriod = 'monthly' | 'quarterly' | 'annual';
export type SubscriptionStatus =
  'active' | 'trial' | 'billing_issue' | 'paused' | 'expired' | 'refunded';

/** A store product the app may sell. The price shown comes from the store SDK. */
export interface MembershipProduct {
  productId: string;
  store: 'app_store' | 'play_store' | 'any';
  tier: PaidTier;
  period: MembershipPeriod;
  trialDays: number;
}

export interface MembershipSubscription {
  id: string;
  store: string;
  productId: string;
  tier: PaidTier;
  period: MembershipPeriod | null;
  status: SubscriptionStatus;
  willRenew: boolean;
  expiresAt: string | null;
  sandbox: boolean;
}

/** What the server has verified this person owns. The app never decides this. */
export interface Membership {
  tier: MembershipTier;
  source: 'free' | 'purchase' | 'admin' | 'promo';
  expiresAt: string | null;
  willRenew: boolean | null;
  subscriptions: MembershipSubscription[];
  limits: {
    dailyLikes: number | 'unlimited';
    dailySuperLikes: number;
    monthlyBoosts: number;
    canRewind: boolean;
    canSeeWhoLikedYou: boolean;
    advancedFilters: boolean;
    adFree: boolean;
    priorityDiscovery: boolean;
    advancedPrivacy: boolean;
    profileCustomization: boolean;
  };
  /** Extra configurable feature keys unlocked by this tier. */
  exclusiveFeatures: string[];
  purchases: { available: boolean; promoCodes: boolean };
}

/* ---------------------------- coins and gifts ----------------------------- */

export interface CoinWallet {
  balance: number;
  /** Spending is paused while the wallet is under review. */
  frozen: boolean;
  superLikeCredits: number;
  prices: { boost: number; superLike: number };
  purchases: { available: boolean };
  gifts: { available: boolean };
}

export interface CoinPackage {
  id: string;
  productId: string;
  coins: number;
  bonusCoins: number;
}

export type CoinLedgerKind =
  | 'purchase'
  | 'purchase_refund'
  | 'gift'
  | 'boost'
  | 'super_like'
  | 'customization'
  | 'feature'
  | 'admin_adjustment';

export interface CoinLedgerEntry {
  id: string;
  delta: number;
  balanceAfter: number;
  kind: CoinLedgerKind;
  referenceType: string;
  referenceId: string;
  createdAt: string;
}

export interface CoinLedgerPage {
  items: CoinLedgerEntry[];
  nextCursor: string | null;
}

export interface Gift {
  id: string;
  name: string;
  coins: number;
  animation: string;
  tier: 'standard' | 'premium' | 'legendary';
}

export type GiftContext = 'chat' | 'live' | 'profile';

export interface GiftTransaction {
  id: string;
  gift: Gift;
  coins: number;
  context: GiftContext;
  contextId: string | null;
  sender: { userId: string; displayName: string };
  recipient: { userId: string; displayName: string };
  createdAt: string;
}

export interface GiftPage {
  items: GiftTransaction[];
  nextCursor: string | null;
}

export interface SendGiftResult {
  gift: GiftTransaction;
  balance: number;
}

export interface LiveGiftEvent {
  streamId: string;
  giftId: string;
  animation: string;
  coins: number;
  senderId: string;
  senderName: string;
  recipientId: string;
}

/* ------------------------------ growth and ads ----------------------------- */

export interface ReferralSummary {
  /** Referrals are switched on (flag `growth.referrals`). */
  available: boolean;
  code: string | null;
  link: string | null;
  invited: number;
  pending: number;
  rewarded: number;
  pointsEarned: number;
  rewards: { referrerPoints: number; referredPoints: number };
  /** Whether this account can still enter someone's code. */
  canClaim: boolean;
}

export interface WelcomeRewardResult {
  points: number;
  alreadyClaimed: boolean;
}

export interface Announcement {
  id: string;
  kind: 'feature' | 'campaign';
  title: string;
  body: string;
  actionPath: string | null;
  actionLabel: string | null;
  startsAt: string;
  endsAt: string | null;
}

export interface NotificationPreferences {
  messages: boolean;
  matches: boolean;
  calls: boolean;
  gifts: boolean;
  social: boolean;
  live: boolean;
  rewards: boolean;
  marketing: boolean;
}

export type NotificationCategory = keyof NotificationPreferences;

export interface AdsConfig {
  /** Ads may be shown at all (flag on and this member's plan is not ad-free). */
  enabled: boolean;
  adFree: boolean;
  nativeEvery: number;
  interstitial: {
    available: boolean;
    minSeconds: number;
    perSession: number;
    afterActions: number;
  };
  rewarded: {
    available: boolean;
    remainingToday: number;
    reward: { kind: 'super_like' | 'none'; amount: number };
  };
}
