import type { CallJoin, LiveJoin } from '@minglo/types';
import {
  ChannelProfileType,
  ClientRoleType,
  ConnectionStateType,
  type IRtcEngine,
  type IRtcEngineEventHandler,
  RemoteVideoState,
  UserOfflineReasonType,
  createAgoraRtcEngine,
} from 'react-native-agora';

export type LinkState = 'connecting' | 'connected' | 'reconnecting' | 'failed' | 'idle';

export interface RtcEvents {
  onLinkState: (state: LinkState) => void;
  onPeerJoined: () => void;
  /** `dropped` is true when the peer lost connection rather than hanging up. */
  onPeerLeft: (dropped: boolean) => void;
  onPeerVideo: (on: boolean) => void;
  /** Worse of uplink/downlink: 0 unknown, 1 excellent … 6 down. */
  onQuality: (quality: number) => void;
  onTokenWillExpire: () => void;
}

/**
 * Thin wrapper around the Agora engine (one per app). Calls never record:
 * nothing here starts local or cloud recording.
 */
export class CallEngine {
  private engine: IRtcEngine | null = null;
  private handler: IRtcEngineEventHandler | null = null;

  join(join: CallJoin, video: boolean, events: RtcEvents): void {
    const engine = this.engine ?? createAgoraRtcEngine();
    this.engine = engine;
    engine.initialize({
      appId: join.rtc.appId,
      channelProfile: ChannelProfileType.ChannelProfileCommunication,
    });
    const peer = join.rtc.peerUid;
    this.handler = {
      onConnectionStateChanged: (_c, state) => {
        events.onLinkState(
          state === ConnectionStateType.ConnectionStateConnected
            ? 'connected'
            : state === ConnectionStateType.ConnectionStateReconnecting
              ? 'reconnecting'
              : state === ConnectionStateType.ConnectionStateFailed
                ? 'failed'
                : state === ConnectionStateType.ConnectionStateConnecting
                  ? 'connecting'
                  : 'idle',
        );
      },
      onUserJoined: (_c, uid) => {
        if (uid === peer) events.onPeerJoined();
      },
      onUserOffline: (_c, uid, reason) => {
        if (uid === peer) events.onPeerLeft(reason === UserOfflineReasonType.UserOfflineDropped);
      },
      onRemoteVideoStateChanged: (_c, uid, state) => {
        if (uid !== peer) return;
        if (state === RemoteVideoState.RemoteVideoStateDecoding) events.onPeerVideo(true);
        if (state === RemoteVideoState.RemoteVideoStateStopped) events.onPeerVideo(false);
      },
      onNetworkQuality: (_c, uid, tx, rx) => {
        if (uid === 0) events.onQuality(Math.max(tx, rx));
      },
      onTokenPrivilegeWillExpire: () => events.onTokenWillExpire(),
    };
    engine.registerEventHandler(this.handler);
    if (video) {
      engine.enableVideo();
      engine.startPreview();
    } else {
      engine.disableVideo();
    }
    engine.setEnableSpeakerphone(video);
    engine.joinChannel(join.rtc.token, join.rtc.channel, join.rtc.uid, {
      clientRoleType: ClientRoleType.ClientRoleBroadcaster,
      publishMicrophoneTrack: true,
      publishCameraTrack: video,
      autoSubscribeAudio: true,
      autoSubscribeVideo: video,
    });
  }

  setMuted(muted: boolean) {
    this.engine?.muteLocalAudioStream(muted);
  }

  setCameraOn(on: boolean) {
    this.engine?.enableLocalVideo(on);
    this.engine?.muteLocalVideoStream(!on);
  }

  switchCamera() {
    this.engine?.switchCamera();
  }

  setSpeaker(on: boolean) {
    this.engine?.setEnableSpeakerphone(on);
  }

  renewToken(token: string) {
    this.engine?.renewToken(token);
  }

  leave() {
    const engine = this.engine;
    if (!engine) return;
    if (this.handler) engine.unregisterEventHandler(this.handler);
    this.handler = null;
    engine.leaveChannel();
    engine.release();
    this.engine = null;
  }
}

export const callEngine = new CallEngine();

export interface LiveRtcEvents {
  onLinkState: (state: LinkState) => void;
  /** Uids of everyone publishing video (host and guests), other than this device. */
  onBroadcasters: (uids: number[]) => void;
  onTokenWillExpire: () => void;
}

/**
 * Live broadcasting: the host and guests publish, viewers only receive.
 * Video is delivered by the provider's edge network, never through Minglo
 * servers, and nothing is recorded.
 */
export class LiveEngine {
  private engine: IRtcEngine | null = null;
  private handler: IRtcEngineEventHandler | null = null;
  private broadcasters = new Set<number>();

  join(join: LiveJoin, events: LiveRtcEvents): void {
    const engine = this.engine ?? createAgoraRtcEngine();
    this.engine = engine;
    this.broadcasters.clear();
    engine.initialize({
      appId: join.rtc.appId,
      channelProfile: ChannelProfileType.ChannelProfileLiveBroadcasting,
    });
    const emit = () => events.onBroadcasters([...this.broadcasters]);
    this.handler = {
      onConnectionStateChanged: (_c, state) => {
        events.onLinkState(
          state === ConnectionStateType.ConnectionStateConnected
            ? 'connected'
            : state === ConnectionStateType.ConnectionStateReconnecting
              ? 'reconnecting'
              : state === ConnectionStateType.ConnectionStateFailed
                ? 'failed'
                : state === ConnectionStateType.ConnectionStateConnecting
                  ? 'connecting'
                  : 'idle',
        );
      },
      // In a live channel only broadcasters raise these events.
      onUserJoined: (_c, uid) => {
        this.broadcasters.add(uid);
        emit();
      },
      onUserOffline: (_c, uid) => {
        this.broadcasters.delete(uid);
        emit();
      },
      onTokenPrivilegeWillExpire: () => events.onTokenWillExpire(),
    };
    engine.registerEventHandler(this.handler);
    engine.enableVideo();
    const publisher = join.rtc.publisher;
    if (publisher) engine.startPreview();
    engine.setEnableSpeakerphone(true);
    engine.joinChannel(join.rtc.token, join.rtc.channel, join.rtc.uid, {
      channelProfile: ChannelProfileType.ChannelProfileLiveBroadcasting,
      clientRoleType: publisher
        ? ClientRoleType.ClientRoleBroadcaster
        : ClientRoleType.ClientRoleAudience,
      publishMicrophoneTrack: publisher,
      publishCameraTrack: publisher,
      autoSubscribeAudio: true,
      autoSubscribeVideo: true,
    });
  }

  /** Guest seat granted or taken away; `token` must carry the matching role. */
  setPublisher(publisher: boolean, token: string) {
    const engine = this.engine;
    if (!engine) return;
    engine.renewToken(token);
    engine.setClientRole(
      publisher ? ClientRoleType.ClientRoleBroadcaster : ClientRoleType.ClientRoleAudience,
    );
    if (publisher) engine.startPreview();
    else engine.stopPreview();
    engine.updateChannelMediaOptions({
      clientRoleType: publisher
        ? ClientRoleType.ClientRoleBroadcaster
        : ClientRoleType.ClientRoleAudience,
      publishMicrophoneTrack: publisher,
      publishCameraTrack: publisher,
    });
  }

  setMuted(muted: boolean) {
    this.engine?.muteLocalAudioStream(muted);
  }

  setCameraOn(on: boolean) {
    this.engine?.enableLocalVideo(on);
    this.engine?.muteLocalVideoStream(!on);
  }

  switchCamera() {
    this.engine?.switchCamera();
  }

  renewToken(token: string) {
    this.engine?.renewToken(token);
  }

  leave() {
    const engine = this.engine;
    if (!engine) return;
    if (this.handler) engine.unregisterEventHandler(this.handler);
    this.handler = null;
    this.broadcasters.clear();
    engine.leaveChannel();
    engine.release();
    this.engine = null;
  }
}

export const liveEngine = new LiveEngine();
