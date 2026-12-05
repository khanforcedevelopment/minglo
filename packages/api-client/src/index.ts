import type {
  AdsConfig,
  Announcement,
  NotificationPreferences,
  ReferralSummary,
  WelcomeRewardResult,
  Call,
  CoinLedgerPage,
  CoinPackage,
  CoinWallet,
  Gift,
  GiftPage,
  SendGiftResult,
  Membership,
  MembershipProduct,
  CallAvailability,
  CallJoin,
  CallPage,
  LiveAvailability,
  LiveComment,
  LiveCommentPage,
  LiveGuestRequest,
  LiveJoin,
  LiveStream,
  LiveStreamPage,
  LiveViewer,
  ApiErrorBody,
  BlockedUser,
  CandidatePage,
  LikesReceived,
  MatchCandidate,
  MatchFilters,
  MatchQuota,
  MatchSummary,
  SwipeResult,
  AuthResult,
  AuthUser,
  HealthResponse,
  MyProfile,
  OtpChallengeInfo,
  PrivacySettings,
  ProfilePhoto,
  ProfileVideo,
  PublicAppConfig,
  PublicProfile,
  ReadinessResponse,
  RecoveryCodesResponse,
  SelfieChallenge,
  SessionInfo,
  ShareLink,
  TotpSetupResponse,
  UploadTicket,
  VersionResponse,
  DiscoverPage,
  DiscoverSettings,
  FriendRequestItem,
  MessageRequestItem,
  PeoplePage,
  Relationship,
  VisitorsPage,
  CheckInResult,
  CommentPage,
  Community,
  HashtagStat,
  Post,
  PostComment,
  PostPage,
  RankingEntry,
  ReactionKind,
  RewardsSummary,
  ChatMessage,
  Conversation,
  ConversationPage,
  MessagePage,
} from '@minglo/types';
import type {
  MatchFiltersInput,
  ReportUserRequest,
  SwipeInput,
  AppleLoginRequest,
  CreateUploadInput,
  CropInput,
  LocationUpdateInput,
  PreferencesUpdateInput,
  PrivacyUpdateInput,
  ProfileUpdateInput,
  PromptAnswersInput,
  EmailLoginRequest,
  ForgotPasswordRequest,
  GoogleLoginRequest,
  MfaVerifyRequest,
  OtpVerifyRequest,
  PhoneLoginRequest,
  RegisterEmailRequest,
  RegisterPhoneRequest,
  ResetPasswordRequest,
  SocialCompleteRequest,
  CommentInput,
  CreatePostRequest,
  ReportPostInput,
  UpdatePostInput,
  ConversationSettingsInput,
  MessageReactionEmoji,
  PushTokenInput,
  ReceiptsInput,
  ReportMessageRequest,
  SendMessageInput,
  EndCallRequest,
  StartCallInput,
  LiveCommentInput,
  LiveListRequest,
  LiveModerateInput,
  LiveSettingsInput,
  StartLiveInput,
} from '@minglo/validation';

export interface ApiClientOptions {
  baseUrl: string;
  timeoutMs?: number;
  /** Returns the current access token, if any. Tokens are never logged. */
  getAccessToken?: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
  defaultHeaders?: Record<string, string>;
  /**
   * Called once when an authenticated request gets 401. Should rotate the
   * refresh token (single-flight) and return the new access token, or null
   * when the user must sign in again.
   */
  refreshAccessToken?: () => Promise<string | null>;
}

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly requestId?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }

  get isNetworkError(): boolean {
    return this.status === 0;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Skip the Authorization header (public auth endpoints). */
  anonymous?: boolean;
}

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  async function request<T>(path: string, req: RequestOptions = {}): Promise<T> {
    try {
      return await send<T>(path, req, null);
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        err.status === 401 &&
        !req.anonymous &&
        options.refreshAccessToken
      ) {
        const fresh = await options.refreshAccessToken();
        if (fresh) return send<T>(path, req, fresh);
      }
      throw err;
    }
  }

  async function send<T>(
    path: string,
    req: RequestOptions,
    tokenOverride: string | null,
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
    for (const [k, v] of Object.entries(req.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...options.defaultHeaders,
    };
    if (req.body !== undefined) headers['Content-Type'] = 'application/json';
    if (req.idempotencyKey) headers['Idempotency-Key'] = req.idempotencyKey;
    const token = req.anonymous ? null : (tokenOverride ?? (await options.getAccessToken?.()));
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    req.signal?.addEventListener('abort', () => controller.abort(), { once: true });

    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: req.method ?? 'GET',
        headers,
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = (err as Error).name === 'AbortError';
      throw new ApiClientError(
        aborted ? 'Request timed out' : 'Network request failed',
        0,
        aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
      );
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    const data: unknown = text ? safeJson(text) : undefined;

    if (!response.ok) {
      const body = data as Partial<ApiErrorBody> | undefined;
      throw new ApiClientError(
        body?.error?.message ?? `Request failed with status ${response.status}`,
        response.status,
        body?.error?.code ?? 'HTTP_ERROR',
        body?.error?.requestId ?? response.headers.get('x-request-id') ?? undefined,
        (body?.error?.details as Record<string, unknown> | undefined) ?? undefined,
      );
    }
    return data as T;
  }

  return {
    request,
    health: () => request<HealthResponse>('/health'),
    ready: () => request<ReadinessResponse>('/ready'),
    version: () => request<VersionResponse>('/v1/version'),
    appConfig: () => request<PublicAppConfig>('/v1/app-config'),
    auth: {
      registerEmail: (body: RegisterEmailRequest) =>
        post<AuthResult>('/v1/auth/register/email', body),
      registerPhone: (body: RegisterPhoneRequest) =>
        post<AuthResult>('/v1/auth/register/phone', body),
      verifyOtp: (body: OtpVerifyRequest) => post<AuthResult>('/v1/auth/otp/verify', body),
      resendOtp: (challengeId: string) =>
        post<OtpChallengeInfo>('/v1/auth/otp/resend', { challengeId }),
      loginEmail: (body: EmailLoginRequest) => post<AuthResult>('/v1/auth/login/email', body),
      loginPhone: (body: PhoneLoginRequest) => post<AuthResult>('/v1/auth/login/phone', body),
      verifyMfa: (body: MfaVerifyRequest) => post<AuthResult>('/v1/auth/mfa/verify', body),
      google: (body: GoogleLoginRequest) => post<AuthResult>('/v1/auth/social/google', body),
      apple: (body: AppleLoginRequest) => post<AuthResult>('/v1/auth/social/apple', body),
      completeSocial: (body: SocialCompleteRequest) =>
        post<AuthResult>('/v1/auth/social/complete', body),
      refresh: (refreshToken: string) => post<AuthResult>('/v1/auth/refresh', { refreshToken }),
      forgotPassword: (body: ForgotPasswordRequest) =>
        post<OtpChallengeInfo>('/v1/auth/password/forgot', body),
      resetPassword: (body: ResetPasswordRequest) =>
        post<{ status: 'ok' }>('/v1/auth/password/reset', body),
      logout: () => request<void>('/v1/auth/logout', { method: 'POST' }),
    },
    me: {
      get: () => request<AuthUser>('/v1/me'),
      sessions: () => request<{ items: SessionInfo[] }>('/v1/me/sessions'),
      revokeSession: (id: string) =>
        request<void>(`/v1/me/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      revokeOtherSessions: () =>
        request<{ revoked: number }>('/v1/me/sessions/revoke-others', { method: 'POST' }),
      changePassword: (currentPassword: string, newPassword: string) =>
        request<void>('/v1/me/password', {
          method: 'POST',
          body: { currentPassword, newPassword },
        }),
      mfaSetup: () => request<TotpSetupResponse>('/v1/me/mfa/totp/setup', { method: 'POST' }),
      mfaEnable: (code: string) =>
        request<RecoveryCodesResponse>('/v1/me/mfa/totp/enable', {
          method: 'POST',
          body: { code },
        }),
      mfaDisable: (code: string) =>
        request<void>('/v1/me/mfa/totp/disable', { method: 'POST', body: { code } }),
      regenerateRecoveryCodes: (code: string) =>
        request<RecoveryCodesResponse>('/v1/me/mfa/recovery-codes', {
          method: 'POST',
          body: { code },
        }),
      startEmailChange: (email: string) =>
        request<OtpChallengeInfo>('/v1/me/email', { method: 'POST', body: { email } }),
      confirmEmailChange: (challengeId: string, code: string) =>
        request<AuthUser>('/v1/me/email/verify', { method: 'POST', body: { challengeId, code } }),
      startPhoneChange: (phone: string) =>
        request<OtpChallengeInfo>('/v1/me/phone', { method: 'POST', body: { phone } }),
      confirmPhoneChange: (challengeId: string, code: string) =>
        request<AuthUser>('/v1/me/phone/verify', { method: 'POST', body: { challengeId, code } }),
      requestDeletion: (body: { password?: string; reason?: string }) =>
        request<{ scheduledFor: string }>('/v1/me/deletion', { method: 'POST', body }),
      cancelDeletion: () =>
        request<{ cancelled: boolean }>('/v1/me/deletion', { method: 'DELETE' }),
    },
    profiles: {
      me: () => request<MyProfile>('/v1/profiles/me'),
      update: (body: ProfileUpdateInput) =>
        request<MyProfile>('/v1/profiles/me', { method: 'PATCH', body }),
      updatePreferences: (body: PreferencesUpdateInput) =>
        request<MyProfile>('/v1/profiles/me/preferences', { method: 'PATCH', body }),
      updatePrivacy: (body: PrivacyUpdateInput) =>
        request<PrivacySettings>('/v1/profiles/me/privacy', { method: 'PATCH', body }),
      setLocation: (body: LocationUpdateInput) =>
        request<{ ok: true }>('/v1/profiles/me/location', { method: 'PUT', body }),
      clearLocation: () => request<void>('/v1/profiles/me/location', { method: 'DELETE' }),
      setPrompts: (body: PromptAnswersInput) =>
        request<MyProfile>('/v1/profiles/me/prompts', { method: 'PUT', body }),
      preview: () => request<PublicProfile>('/v1/profiles/me/preview'),
      shareLink: () => request<ShareLink>('/v1/profiles/me/share-link', { method: 'POST' }),
      revokeShareLink: () => request<void>('/v1/profiles/me/share-link', { method: 'DELETE' }),
      options: () =>
        request<{
          interests: { slug: string; category: string }[];
          prompts: string[];
          languages: string[];
        }>('/v1/profiles/options'),
      get: (userId: string) => request<PublicProfile>(`/v1/profiles/${encodeURIComponent(userId)}`),
      openShared: (code: string) =>
        request<PublicProfile>(`/v1/profiles/share/${encodeURIComponent(code)}`),
      createUpload: (body: CreateUploadInput) =>
        request<UploadTicket>('/v1/media/uploads', { method: 'POST', body }),
      addPhoto: (uploadId: string, crop?: CropInput) =>
        request<ProfilePhoto>('/v1/profiles/me/photos', {
          method: 'POST',
          body: crop ? { uploadId, crop } : { uploadId },
        }),
      reorderPhotos: (photoIds: string[]) =>
        request<{ photos: ProfilePhoto[] }>('/v1/profiles/me/photos/order', {
          method: 'PUT',
          body: { photoIds },
        }),
      removePhoto: (id: string) =>
        request<void>(`/v1/profiles/me/photos/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      setIntroVideo: (uploadId: string) =>
        request<ProfileVideo>('/v1/profiles/me/video', { method: 'PUT', body: { uploadId } }),
      removeIntroVideo: () => request<void>('/v1/profiles/me/video', { method: 'DELETE' }),
      selfieChallenge: () =>
        request<SelfieChallenge>('/v1/profiles/me/verification/selfie/challenge', {
          method: 'POST',
        }),
      submitSelfie: (uploadId: string, challengeId: string) =>
        request<{ status: string }>('/v1/profiles/me/verification/selfie', {
          method: 'POST',
          body: { uploadId, challengeId },
        }),
    },
    match: {
      candidates: (cursor?: string, limit = 10) =>
        request<CandidatePage>('/v1/match/candidates', { query: { cursor, limit } }),
      swipe: (body: SwipeInput) =>
        request<SwipeResult>('/v1/match/swipes', { method: 'POST', body }),
      rewind: () =>
        request<{ candidate: MatchCandidate | null; quota: MatchQuota }>('/v1/match/rewind', {
          method: 'POST',
        }),
      boost: () => request<MatchQuota>('/v1/match/boost', { method: 'POST' }),
      quota: () => request<MatchQuota>('/v1/match/quota'),
      filters: () => request<MatchFilters>('/v1/match/filters'),
      updateFilters: (body: MatchFiltersInput) =>
        request<MatchFilters>('/v1/match/filters', { method: 'PUT', body }),
      matches: (cursor?: string, limit = 30) =>
        request<{ items: MatchSummary[]; nextCursor: string | null }>('/v1/match/matches', {
          query: { cursor, limit },
        }),
      unmatch: (matchId: string) =>
        request<void>(`/v1/match/matches/${encodeURIComponent(matchId)}`, { method: 'DELETE' }),
      likes: () => request<LikesReceived>('/v1/match/likes'),
    },
    discover: {
      feed: (params: DiscoverParams) =>
        request<DiscoverPage>('/v1/discover', { query: discoverQuery(params) }),
      search: (q: string, cursor?: string, limit = 20) =>
        request<DiscoverPage>('/v1/discover/search', { query: { q, cursor, limit } }),
      visitors: () => request<VisitorsPage>('/v1/discover/visitors'),
      settings: () => request<DiscoverSettings>('/v1/discover/settings'),
      updateSettings: (body: Partial<DiscoverSettings>) =>
        request<DiscoverSettings>('/v1/discover/settings', { method: 'PUT', body }),
      relationship: (userId: string) =>
        request<Relationship>(`/v1/discover/relationship/${encodeURIComponent(userId)}`),
      people: (
        list: 'following' | 'followers' | 'favourites' | 'friends',
        cursor?: string,
        limit = 30,
      ) => request<PeoplePage>(`/v1/discover/${list}`, { query: { cursor, limit } }),
      follow: (userId: string) =>
        request<void>(`/v1/discover/following/${encodeURIComponent(userId)}`, { method: 'PUT' }),
      unfollow: (userId: string) =>
        request<void>(`/v1/discover/following/${encodeURIComponent(userId)}`, {
          method: 'DELETE',
        }),
      favourite: (userId: string) =>
        request<void>(`/v1/discover/favourites/${encodeURIComponent(userId)}`, { method: 'PUT' }),
      unfavourite: (userId: string) =>
        request<void>(`/v1/discover/favourites/${encodeURIComponent(userId)}`, {
          method: 'DELETE',
        }),
      unfriend: (userId: string) =>
        request<void>(`/v1/discover/friends/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
      friendRequests: (box: 'incoming' | 'outgoing' = 'incoming') =>
        request<FriendRequestItem[]>('/v1/friend-requests', { query: { box } }),
      sendFriendRequest: (userId: string) =>
        request<{ status: 'pending' | 'accepted'; requestId: string }>('/v1/friend-requests', {
          method: 'POST',
          body: { userId },
        }),
      respondFriendRequest: (id: string, action: 'accept' | 'decline' | 'cancel') =>
        request<void>(`/v1/friend-requests/${encodeURIComponent(id)}/${action}`, {
          method: 'POST',
        }),
      messageRequests: (box: 'incoming' | 'outgoing' = 'incoming') =>
        request<MessageRequestItem[]>('/v1/message-requests', { query: { box } }),
      sendMessageRequest: (userId: string, body: string) =>
        request<{ requestId: string; remaining: number }>('/v1/message-requests', {
          method: 'POST',
          body: { userId, body },
        }),
      respondMessageRequest: (id: string, action: 'accept' | 'decline' | 'cancel') =>
        request<void>(`/v1/message-requests/${encodeURIComponent(id)}/${action}`, {
          method: 'POST',
        }),
    },
    social: {
      feed: (cursor?: string, limit?: number) =>
        request<PostPage>('/v1/feed', { query: { cursor, limit } }),
      trending: (cursor?: string, limit?: number) =>
        request<PostPage>('/v1/feed/trending', { query: { cursor, limit } }),
      trendingHashtags: () => request<HashtagStat[]>('/v1/hashtags/trending'),
      hashtag: (tag: string, cursor?: string, limit?: number) =>
        request<PostPage>(`/v1/hashtags/${encodeURIComponent(tag)}/posts`, {
          query: { cursor, limit },
        }),
      communities: () => request<Community[]>('/v1/communities'),
      joinCommunity: (slug: string) =>
        request<Community>(`/v1/communities/${encodeURIComponent(slug)}/membership`, {
          method: 'PUT',
        }),
      leaveCommunity: (slug: string) =>
        request<Community>(`/v1/communities/${encodeURIComponent(slug)}/membership`, {
          method: 'DELETE',
        }),
      communityPosts: (slug: string, cursor?: string, limit?: number) =>
        request<PostPage>(`/v1/communities/${encodeURIComponent(slug)}/posts`, {
          query: { cursor, limit },
        }),
      userPosts: (userId: string, cursor?: string, limit?: number) =>
        request<PostPage>(`/v1/users/${encodeURIComponent(userId)}/posts`, {
          query: { cursor, limit },
        }),
      saved: (cursor?: string, limit?: number) =>
        request<PostPage>('/v1/saved-posts', { query: { cursor, limit } }),
      create: (body: CreatePostRequest) => request<Post>('/v1/posts', { method: 'POST', body }),
      get: (id: string) => request<Post>(`/v1/posts/${encodeURIComponent(id)}`),
      update: (id: string, body: Partial<UpdatePostInput>) =>
        request<Post>(`/v1/posts/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
      remove: (id: string) =>
        request<void>(`/v1/posts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      share: (id: string, body?: string) =>
        request<Post>(`/v1/posts/${encodeURIComponent(id)}/share`, {
          method: 'POST',
          body: body ? { body } : {},
        }),
      react: (id: string, reaction: ReactionKind = 'like') =>
        request<Post>(`/v1/posts/${encodeURIComponent(id)}/reaction`, {
          method: 'PUT',
          body: { reaction },
        }),
      unreact: (id: string) =>
        request<void>(`/v1/posts/${encodeURIComponent(id)}/reaction`, { method: 'DELETE' }),
      save: (id: string) =>
        request<void>(`/v1/posts/${encodeURIComponent(id)}/saved`, { method: 'PUT' }),
      unsave: (id: string) =>
        request<void>(`/v1/posts/${encodeURIComponent(id)}/saved`, { method: 'DELETE' }),
      report: (id: string, body: ReportPostInput) =>
        request<{ reportId: string }>(`/v1/posts/${encodeURIComponent(id)}/report`, {
          method: 'POST',
          body,
        }),
      comments: (id: string, cursor?: string, limit?: number) =>
        request<CommentPage>(`/v1/posts/${encodeURIComponent(id)}/comments`, {
          query: { cursor, limit },
        }),
      comment: (id: string, body: CommentInput) =>
        request<PostComment>(`/v1/posts/${encodeURIComponent(id)}/comments`, {
          method: 'POST',
          body,
        }),
      deleteComment: (id: string) =>
        request<void>(`/v1/comments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      rewards: () => request<RewardsSummary>('/v1/rewards'),
      checkIn: () => request<CheckInResult>('/v1/rewards/check-in', { method: 'POST' }),
      rewardSettings: (showInRankings: boolean) =>
        request<{ showInRankings: boolean }>('/v1/rewards/settings', {
          method: 'PUT',
          body: { showInRankings },
        }),
      rankings: () => request<RankingEntry[]>('/v1/rankings'),
    },
    messaging: {
      conversations: (
        params: { cursor?: string; limit?: number; archived?: boolean; q?: string } = {},
      ) =>
        request<ConversationPage>('/v1/conversations', {
          query: {
            cursor: params.cursor,
            limit: params.limit,
            archived: params.archived ? 'true' : undefined,
            q: params.q || undefined,
          },
        }),
      open: (userId: string) =>
        request<Conversation>('/v1/conversations', { method: 'POST', body: { userId } }),
      unread: () =>
        request<{ conversations: number; messages: number }>('/v1/conversations/unread'),
      get: (id: string) => request<Conversation>(`/v1/conversations/${encodeURIComponent(id)}`),
      update: (id: string, body: ConversationSettingsInput) =>
        request<Conversation>(`/v1/conversations/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body,
        }),
      clear: (id: string) =>
        request<void>(`/v1/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      messages: (id: string, params: { before?: number; after?: number; limit?: number } = {}) =>
        request<MessagePage>(`/v1/conversations/${encodeURIComponent(id)}/messages`, {
          query: params,
        }),
      send: (id: string, body: SendMessageInput) =>
        request<ChatMessage>(`/v1/conversations/${encodeURIComponent(id)}/messages`, {
          method: 'POST',
          body,
        }),
      receipts: (id: string, body: ReceiptsInput) =>
        request<{ deliveredSeq: number; readSeq: number }>(
          `/v1/conversations/${encodeURIComponent(id)}/receipts`,
          { method: 'PUT', body },
        ),
      unsend: (messageId: string) =>
        request<void>(`/v1/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' }),
      react: (messageId: string, emoji: MessageReactionEmoji) =>
        request<ChatMessage>(`/v1/messages/${encodeURIComponent(messageId)}/reaction`, {
          method: 'PUT',
          body: { emoji },
        }),
      unreact: (messageId: string) =>
        request<ChatMessage>(`/v1/messages/${encodeURIComponent(messageId)}/reaction`, {
          method: 'DELETE',
        }),
      report: (messageId: string, body: ReportMessageRequest) =>
        request<{ reportId: string }>(`/v1/messages/${encodeURIComponent(messageId)}/report`, {
          method: 'POST',
          body,
        }),
      settings: () => request<{ readReceipts: boolean }>('/v1/messaging/settings'),
      updateSettings: (readReceipts: boolean) =>
        request<{ readReceipts: boolean }>('/v1/messaging/settings', {
          method: 'PUT',
          body: { readReceipts },
        }),
      registerPushToken: (body: PushTokenInput) =>
        request<void>('/v1/push-tokens', { method: 'PUT', body }),
      removePushToken: (token: string) =>
        request<void>('/v1/push-tokens', { method: 'DELETE', body: { token } }),
    },
    calls: {
      availability: () => request<CallAvailability>('/v1/calls/availability'),
      list: (params: { cursor?: string; limit?: number; missed?: boolean } = {}) =>
        request<CallPage>('/v1/calls', {
          query: {
            cursor: params.cursor,
            limit: params.limit,
            missed: params.missed ? 'true' : undefined,
          },
        }),
      start: (body: StartCallInput) => request<CallJoin>('/v1/calls', { method: 'POST', body }),
      get: (id: string) => request<Call>(`/v1/calls/${encodeURIComponent(id)}`),
      accept: (id: string) =>
        request<CallJoin>(`/v1/calls/${encodeURIComponent(id)}/accept`, { method: 'POST' }),
      end: (id: string, body: EndCallRequest = {}) =>
        request<Call>(`/v1/calls/${encodeURIComponent(id)}/end`, { method: 'POST', body }),
      token: (id: string) =>
        request<CallJoin>(`/v1/calls/${encodeURIComponent(id)}/token`, { method: 'POST' }),
      hide: (id: string) =>
        request<void>(`/v1/calls/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      report: (id: string, body: ReportMessageRequest) =>
        request<{ reportId: string }>(`/v1/calls/${encodeURIComponent(id)}/report`, {
          method: 'POST',
          body,
        }),
    },
    live: {
      availability: () => request<LiveAvailability>('/v1/live/availability'),
      list: (params: LiveListRequest = {}) =>
        request<LiveStreamPage>('/v1/live', {
          query: {
            tab: params.tab,
            country: params.country,
            cursor: params.cursor,
            limit: params.limit,
          },
        }),
      start: (body: StartLiveInput) => request<LiveJoin>('/v1/live', { method: 'POST', body }),
      get: (id: string) => request<LiveStream>(`/v1/live/${encodeURIComponent(id)}`),
      join: (id: string) =>
        request<LiveJoin>(`/v1/live/${encodeURIComponent(id)}/join`, { method: 'POST' }),
      leave: (id: string) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/leave`, { method: 'POST' }),
      heartbeat: (id: string) =>
        request<{ viewerCount: number; likeCount: number; status: LiveStream['status'] }>(
          `/v1/live/${encodeURIComponent(id)}/heartbeat`,
          { method: 'POST' },
        ),
      token: (id: string) =>
        request<LiveJoin>(`/v1/live/${encodeURIComponent(id)}/token`, { method: 'POST' }),
      end: (id: string) =>
        request<LiveStream>(`/v1/live/${encodeURIComponent(id)}/end`, { method: 'POST' }),
      settings: (id: string, body: LiveSettingsInput) =>
        request<LiveStream>(`/v1/live/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
      comments: (id: string, params: { cursor?: string; limit?: number } = {}) =>
        request<LiveCommentPage>(`/v1/live/${encodeURIComponent(id)}/comments`, {
          query: { cursor: params.cursor, limit: params.limit },
        }),
      comment: (id: string, body: LiveCommentInput) =>
        request<LiveComment>(`/v1/live/${encodeURIComponent(id)}/comments`, {
          method: 'POST',
          body,
        }),
      hideComment: (id: string, commentId: string) =>
        request<void>(
          `/v1/live/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`,
          { method: 'DELETE' },
        ),
      like: (id: string, count: number) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/likes`, {
          method: 'POST',
          body: { count },
        }),
      follow: (id: string) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/follow`, { method: 'PUT' }),
      unfollow: (id: string) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/follow`, { method: 'DELETE' }),
      requestGuest: (id: string) =>
        request<LiveGuestRequest>(`/v1/live/${encodeURIComponent(id)}/guests`, {
          method: 'POST',
        }),
      leaveGuest: (id: string) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/guests/me`, { method: 'DELETE' }),
      guestRequests: (id: string) =>
        request<LiveGuestRequest[]>(`/v1/live/${encodeURIComponent(id)}/guests/requests`),
      decideGuest: (id: string, requestId: string, accept: boolean) =>
        request<LiveGuestRequest>(
          `/v1/live/${encodeURIComponent(id)}/guests/requests/${encodeURIComponent(requestId)}`,
          { method: 'POST', body: { accept } },
        ),
      removeGuest: (id: string, userId: string) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/guests/${encodeURIComponent(userId)}`, {
          method: 'DELETE',
        }),
      viewers: (id: string) => request<LiveViewer[]>(`/v1/live/${encodeURIComponent(id)}/viewers`),
      moderate: (id: string, body: LiveModerateInput) =>
        request<void>(`/v1/live/${encodeURIComponent(id)}/moderate`, { method: 'POST', body }),
      report: (id: string, body: ReportMessageRequest) =>
        request<{ reportId: string }>(`/v1/live/${encodeURIComponent(id)}/report`, {
          method: 'POST',
          body,
        }),
    },
    billing: {
      /** The membership the server has verified for you. */
      membership: () => request<Membership>('/v1/billing/membership'),
      products: () => request<MembershipProduct[]>('/v1/billing/products'),
      /** Ask the server to re-check your purchases with the store (after buying or restoring). */
      sync: () => request<Membership>('/v1/billing/sync', { method: 'POST' }),
      redeem: (code: string) =>
        request<Membership>('/v1/billing/promo', { method: 'POST', body: { code } }),
    },
    coins: {
      wallet: () => request<CoinWallet>('/v1/coins/wallet'),
      packages: () => request<CoinPackage[]>('/v1/coins/packages'),
      history: (params: { kind?: 'all' | 'purchases' | 'spending'; cursor?: string } = {}) =>
        request<CoinLedgerPage>(`/v1/coins/history${qs(params)}`),
      /** Ask the server to credit store purchases it has not seen yet (after buying or restoring). */
      sync: () => request<CoinWallet>('/v1/coins/sync', { method: 'POST' }),
      boost: (idempotencyKey: string) =>
        request<CoinWallet>('/v1/coins/spend/boost', { method: 'POST', body: { idempotencyKey } }),
      superLikes: (idempotencyKey: string, quantity = 1) =>
        request<CoinWallet>('/v1/coins/spend/super-likes', {
          method: 'POST',
          body: { idempotencyKey, quantity },
        }),
    },
    gifts: {
      catalog: () => request<Gift[]>('/v1/gifts/catalog'),
      send: (body: {
        recipientId: string;
        giftId: string;
        context: 'chat' | 'live' | 'profile';
        contextId?: string;
        idempotencyKey: string;
      }) => request<SendGiftResult>('/v1/gifts', { method: 'POST', body }),
      history: (params: { direction?: 'sent' | 'received'; cursor?: string } = {}) =>
        request<GiftPage>(`/v1/gifts/history${qs(params)}`),
    },
    growth: {
      referral: () => request<ReferralSummary>('/v1/growth/referral'),
      claimReferral: (code: string, source: 'link' | 'qr' | 'code' = 'code') =>
        request<ReferralSummary>('/v1/growth/referral/claim', {
          method: 'POST',
          body: { code, source },
        }),
      welcome: () => request<WelcomeRewardResult>('/v1/growth/welcome', { method: 'POST' }),
      announcements: () => request<Announcement[]>('/v1/growth/announcements'),
      dismissAnnouncement: (id: string) =>
        request<void>(`/v1/growth/announcements/${encodeURIComponent(id)}/dismiss`, {
          method: 'POST',
        }),
    },
    experiments: {
      assignments: () => request<{ assignments: Record<string, string> }>('/v1/experiments'),
      expose: (key: string) =>
        request<{ variant: string; recorded: boolean }>(
          `/v1/experiments/${encodeURIComponent(key)}/exposure`,
          { method: 'POST' },
        ),
    },
    notificationPreferences: {
      get: () => request<NotificationPreferences>('/v1/notification-preferences'),
      update: (body: Partial<NotificationPreferences>) =>
        request<NotificationPreferences>('/v1/notification-preferences', {
          method: 'PATCH',
          body,
        }),
    },
    analytics: {
      /** Onboarding funnel events (whitelisted names, no personal data). */
      track: (body: {
        anonymousId: string;
        platform?: 'android' | 'ios' | 'web';
        appVersion?: string;
        events: {
          name: string;
          occurredAt: string;
          properties?: Record<string, string | number | boolean>;
        }[];
      }) => request<{ accepted: number }>('/v1/analytics/events', { method: 'POST', body }),
    },
    ads: {
      config: () => request<AdsConfig>('/v1/ads/config'),
      consent: (personalized: boolean) =>
        request<void>('/v1/ads/consent', { method: 'POST', body: { personalized } }),
    },
    safety: {
      blocked: () => request<BlockedUser[]>('/v1/blocks'),
      block: (userId: string) => request<void>('/v1/blocks', { method: 'POST', body: { userId } }),
      unblock: (userId: string) =>
        request<void>(`/v1/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE' }),
      report: (body: ReportUserRequest) =>
        request<{ reportId: string }>('/v1/reports', { method: 'POST', body }),
    },
  };

  function post<T>(path: string, body: unknown): Promise<T> {
    return request<T>(path, { method: 'POST', body, anonymous: true });
  }
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** `?a=1&b=2` from defined values, or an empty string. */
function qs(params: Record<string, string | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined);
  return entries.length ? `?${new URLSearchParams(entries).toString()}` : '';
}

/** Discover feed parameters; lists are sent comma separated. */
export interface DiscoverParams {
  section?: 'for_you' | 'nearby' | 'online' | 'new' | 'worldwide' | 'verified';
  mode?: 'dating' | 'friendship';
  sort?: 'recommended' | 'distance' | 'active' | 'newest';
  cursor?: string;
  limit?: number;
  countryCodes?: string[];
  city?: string;
  distanceKm?: number;
  onlineOnly?: boolean;
  verifiedOnly?: boolean;
  ageMin?: number;
  ageMax?: number;
  languages?: string[];
  interests?: string[];
  goals?: string[];
}

export function discoverQuery(
  p: DiscoverParams,
): Record<string, string | number | boolean | undefined> {
  const list = (v?: string[]) => (v && v.length > 0 ? v.join(',') : undefined);
  return {
    section: p.section,
    mode: p.mode,
    sort: p.sort,
    cursor: p.cursor,
    limit: p.limit,
    countryCodes: list(p.countryCodes),
    city: p.city || undefined,
    distanceKm: p.distanceKm,
    onlineOnly: p.onlineOnly || undefined,
    verifiedOnly: p.verifiedOnly || undefined,
    ageMin: p.ageMin,
    ageMax: p.ageMax,
    languages: list(p.languages),
    interests: list(p.interests),
    goals: list(p.goals),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Compares dotted versions ("1.2.10" > "1.2.9"). Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}
