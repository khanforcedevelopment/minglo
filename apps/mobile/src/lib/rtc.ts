import type { CallJoin } from '@minglo/types';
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
