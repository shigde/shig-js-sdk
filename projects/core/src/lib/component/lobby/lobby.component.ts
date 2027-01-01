import {ConnectedPosition} from '@angular/cdk/overlay';
import {
  AfterViewInit,
  Component,
  ChangeDetectorRef,
  DestroyRef,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnInit,
  OnDestroy,
  Output,
  ViewChild,
  ViewEncapsulation,
  TemplateRef
} from '@angular/core';

import {Location} from '@angular/common';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {SkipLoading} from '../../interceptors/loading.interceptor';
import {HttpErrorResponse} from '@angular/common/http';
import {BehaviorSubject, catchError, distinctUntilChanged, EMPTY, filter, finalize, lastValueFrom, map, Observable, of, switchMap, take, tap, timeout, timer} from 'rxjs';
import {environment} from '../../../environments/environment';

import {
  createLogger,
  LobbyService,
  MediaDeviceManager,
  ParameterService,
  PeerTubeService,
  RelayService,
  PollingService,
  SessionService,
  StreamService,
} from '../../provider';

import {LobbyErrorEvent, LobbyMediaPurpose, LobbyMediaStream, Stream, StreamLiveData} from '../../entities';
import {StreamLayoutEditorComponent} from "../stream-layout-editor/stream-layout-editor.component";
import {StreamMixerService} from "../../provider/stream-mixer.service";
import {RecordingControlsComponent} from '../recording-controls/recording-controls.component';
import {MediaRecording} from '../../entities/media-recording';
import {StreamSettingsComponent} from '../stream-settings/stream-settings.component';

@Component({
  selector: 'shig-lobby',
  templateUrl: './lobby.component.html',
  styleUrls: [
    './../../../../assets/scss/lobby.scss',
    './../../../../assets/scss/styles.scss',
    './lobby.component.scss'
  ],
  encapsulation: ViewEncapsulation.None,
  standalone: false
})
export class LobbyComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  audioMixerOpen = false;
  readonly audioSourceSlots = [0, 1, 2, 3, 4];
  mixerPosition?: {left: number; top: number};
  private mixerDrag?: {pointer: number; x: number; y: number};
  private mixerPopup?: Window;
  private mixerAnchor?: Comment;
  private detachedMixer?: HTMLElement;
  private readonly returnMixer = () => this.dockMixer(false);
  private readonly closeMixerPopup = () => this.mixerPopup?.close();

  get mixerDetached(): boolean { return !!this.mixerPopup; }

  startMixerMove(event: PointerEvent, panel: HTMLElement): void {
    if (this.mixerDetached || event.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    this.mixerDrag = {pointer: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top};
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  moveMixer(event: PointerEvent, panel: HTMLElement): void {
    if (this.mixerDrag?.pointer !== event.pointerId) return;
    this.mixerPosition = {
      left: Math.max(8, Math.min(event.clientX - this.mixerDrag.x, window.innerWidth - panel.offsetWidth - 8)),
      top: Math.max(8, Math.min(event.clientY - this.mixerDrag.y, window.innerHeight - panel.offsetHeight - 8)),
    };
  }

  endMixerMove(): void { this.mixerDrag = undefined; }

  detachMixer(panel: HTMLElement): void {
    const popup = window.open('', '_blank', 'popup=yes,width=680,height=380');
    if (!popup) {
      this.audioMixerError = 'Allow pop-ups to detach the mixer.';
      return;
    }
    this.audioMixerError = '';
    this.endMixerMove();
    this.mixerPopup = popup;
    this.detachedMixer = panel;
    try {
      popup.document.title = 'Audio · Shig';
      for (const style of document.querySelectorAll('style, link[rel="stylesheet"]')) {
        const copy = style.cloneNode(true) as HTMLElement;
        if (style instanceof HTMLLinkElement && copy instanceof HTMLLinkElement) copy.href = style.href;
        popup.document.head.appendChild(copy);
      }
      popup.document.documentElement.setAttribute('data-bs-theme', document.documentElement.getAttribute('data-bs-theme') ?? 'light');
      this.mixerAnchor = document.createComment('lobby audio panel');
      panel.before(this.mixerAnchor);
      popup.document.body.append(panel);
      popup.addEventListener('pagehide', this.returnMixer);
      window.addEventListener('pagehide', this.closeMixerPopup);
    } catch {
      this.dockMixer();
      this.audioMixerError = 'Could not open the detached mixer.';
    }
  }

  dockMixer(closeWindow = true): void {
    const popup = this.mixerPopup;
    this.mixerPopup = undefined;
    popup?.removeEventListener('pagehide', this.returnMixer);
    window.removeEventListener('pagehide', this.closeMixerPopup);
    if (this.detachedMixer) this.mixerAnchor?.replaceWith(this.detachedMixer);
    this.detachedMixer = undefined;
    this.mixerAnchor = undefined;
    if (closeWindow) popup?.close();
    this.cdr.markForCheck();
  }

  closeMixer(): void {
    this.dockMixer();
    this.endMixerMove();
    this.audioMixerOpen = false;
  }

  audioMixerError = '';
  audioInputPending = false;

  async addMixerInput(): Promise<void> {
    if (this.audioInputPending) return;
    this.audioMixerError = '';
    this.audioInputPending = true;
    try {
      await this.mixer.addAudioInput();
    } catch {
      this.audioMixerError = 'Could not add a microphone. Check browser permissions and join the lobby.';
    } finally {
      this.audioInputPending = false;
    }
  }

  async selectMixerSource(id: string): Promise<void> {
    this.audioMixerError = '';
    try {
      await this.mixer.selectListeningSource(id);
    } catch {
      this.audioMixerError = 'Could not start headphone monitoring.';
    }
  }
  @ViewChild(RecordingControlsComponent) recordingControls?: RecordingControlsComponent;
  @ViewChild(StreamSettingsComponent) streamSettings?: StreamSettingsComponent;
  private readonly log = createLogger('LobbyComponent');

  private videoStreamRef?: ElementRef<HTMLVideoElement>;
  private remoteMixedStream?: MediaStream;
  remoteVideoPlaying = false;
  @ViewChild('videoStreamElement') set remoteVideo(ref: ElementRef<HTMLVideoElement> | undefined) {
    if (ref?.nativeElement !== this.videoStreamRef?.nativeElement) this.remoteVideoPlaying = false;
    this.videoStreamRef = ref;
    if (ref && this.remoteMixedStream && this.hostPresent) ref.nativeElement.srcObject = this.remoteMixedStream;
  }
  @ViewChild(StreamLayoutEditorComponent)
  streamLayoutEditor?: StreamLayoutEditorComponent;
  readonly getStreamLayoutEditor = () => this.streamLayoutEditor;

  showConnectionDashboard = false;
  isInLobby = false;
  isJoining = false;
  isDeviceLoading = false;
  hostPresent = false;
  lobbyNotice = '';
  private readonly presencePolling$ = new BehaviorSubject(true);
  private destroyed = false;
  private joiningTask?: Promise<unknown>;
  private leavingTask?: Promise<void>;
  @Input() setupPreview?: TemplateRef<any>;

  get connectionActive(): boolean { return this.isInLobby || this.isJoining; }
  private readonly liveSince$ = new BehaviorSubject<number | null>(null);
  private readonly recordingSince$ = new BehaviorSubject<number | null>(null);
  readonly liveElapsed$ = this.elapsedSince(this.liveSince$);
  readonly recordingElapsed$ = this.elapsedSince(this.recordingSince$);

  private elapsedSince(started$: Observable<number | null>): Observable<string | null> {
    return started$.pipe(distinctUntilChanged(), switchMap(started =>
      started === null ? of(null) : timer(0, 1000).pipe(map(() => {
        const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
        const hours = Math.floor(seconds / 3600);
        const minutesAndSeconds = [Math.floor(seconds / 60) % 60, seconds % 60]
          .map(part => String(part).padStart(2, '0')).join(':');
        return hours > 0 ? `${hours}:${minutesAndSeconds}` : minutesAndSeconds;
      })),
    ));
  }
  get state(): 'offline' | 'online' { return this.liveSince$.value === null ? 'offline' : 'online'; }
  set state(value: 'offline' | 'online') {
    if (this.isHost) this.mixer.outputLocked = value === 'online' || this.liveActionBusy;
    if (value !== this.state) this.liveSince$.next(value === 'online' ? Date.now() : null);
  }
  liveActionBusy = false;
  recordOptionsOpen = false;
  readonly recordOptionsPositions: ConnectedPosition[] = [
    {originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -8},
    {originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8},
  ];
  private replayOverride?: boolean;
  get saveReplay(): boolean {
    return this.replayOverride ?? this.recordingControls?.recordReplaysByDefault ?? false;
  }
  set saveReplay(enabled: boolean) {
    this.replayOverride = enabled;
  }

  updateRecordingClock(recording: MediaRecording): void {
    const startedAt = recording.status === 'recording' ? recording.startedAt : null;
    const timestamp = startedAt
      ? Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(startedAt) ? startedAt : startedAt + 'Z')
      : NaN;
    this.recordingSince$.next(Number.isFinite(timestamp) ? timestamp : null);
  }

  stream: Stream | undefined;
  localGuest: LobbyMediaStream | undefined;
  localGuest$ = new BehaviorSubject<LobbyMediaStream | undefined>(undefined);
  hasMediaStreamSet$ = new BehaviorSubject(false);
  displaySettings$ = new BehaviorSubject(false);

  isHost: boolean = false;

  private streamLiveData: StreamLiveData | undefined;

  private readonly config: RTCConfiguration = {
    bundlePolicy: "max-bundle",
    iceServers: environment.iceServers
  };

  private viewReady = false;
  private initialized = false;
  private deviceChange: Promise<void> = Promise.resolve();
  @Input() token: string | undefined;
  @Input('apiPrefix') apiPrefix: string | undefined;
  @Input('streamUuid') streamUuid: string | undefined;
  @Input('channelUuid') channelUuid: string | undefined;
  @Input('userUuid') userUuid: string | undefined | null;
  @Input('basePath') basePath: string | undefined;

  @Input() role: string | null = 'guest';

  @Output() loadComp = new EventEmitter();
  @Output() onError = new EventEmitter<LobbyErrorEvent>();
  @Output() replayOpen = new EventEmitter<string>();

  constructor(
    private session: SessionService,
    private devices: MediaDeviceManager,
    private streamService: StreamService,
    private lobbyService: LobbyService,
    public readonly mixer: StreamMixerService,
    private params: ParameterService,
    private location: Location,
    private relay: RelayService,
    private polling: PollingService,
    private destroyRef: DestroyRef,
    private cdr: ChangeDetectorRef,
  ) {
  }

  async ngOnInit() {
    if (this.basePath === undefined) {
      this.basePath = './assets';
    }

    if (this.apiPrefix !== undefined) {
      this.params.API_PREFIX = this.apiPrefix;
    }

    this.session.setAuthenticationToken(this.getToken());

    setTimeout(() => {
      this.loadComp.emit('Component loaded successfully!');
    }, 100);
  }

  ngOnChanges() {
    if (
      !!this.streamUuid &&
      !!this.userUuid &&
      !!this.token &&
      !!this.apiPrefix
    ) {
      if (this.initialized) return;
      this.initStream(this.streamUuid);
    }
  }

  async ngAfterViewInit() {
    await this.startCamera();
  }

  private initStream(streamUuid:string) {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    this.log.info("Load Stream", this.streamUuid);
    this.streamService.getStream(streamUuid)
      .pipe(
        take(1),
        tap((resp) => this.stream = resp.data),
        tap((s) => {
          this.log.info("Stream Owner:", s.data.ownerUuid, "user uuid:", this.userUuid);
          this.isHost = s.data.ownerUuid === this.userUuid;
          this.watchHostPresence();
          this.relay.pollHasAnnouncement(s.data.channelUuid, s.data.uuid)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe(live => {
              this.state = live ? 'online' : 'offline';
              this.cdr.markForCheck();
            });
        }),
        catchError((err, caught)=> {
          this.log.warn("Could not load stream", err);
          this.onError.emit(LobbyErrorEvent.NO_STREAM_PERMISSIONS);
          return of(null)
        }),
      ).subscribe();
  }

  private watchHostPresence(): void {
    this.lobbyService.hostStatus$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(status => {
        if (!status || this.destroyed) return;
        this.hostPresent = status === 'present';
        if (!this.isHost && status !== 'present') this.resetRemoteVideo();
        if (status === 'closed' && this.connectionActive) {
          this.lobbyNotice = 'The lobby has closed. Waiting for host.';
          void this.leaveCurrentLobby(false).catch(error => this.log.warn('Could not close lobby connections', error));
        } else if (status === 'present') {
          this.lobbyNotice = '';
          if (this.videoStreamRef && this.remoteMixedStream && this.videoStreamRef.nativeElement.srcObject !== this.remoteMixedStream) {
            this.videoStreamRef.nativeElement.srcObject = this.remoteMixedStream;
          }
        }
        this.cdr.markForCheck();
      });

    this.presencePolling$.pipe(
      distinctUntilChanged(),
      switchMap(enabled => enabled && !this.isHost
        ? this.polling.watch({
            key: `host-presence:${this.channelUuid}:${this.streamUuid}`,
            intervalMs: 5000,
            batch: {resource: 'host-presence', channelUuid: this.channelUuid!, streamUuid: this.streamUuid!},
            load: context => this.lobbyService.hostPresence(this.channelUuid!, this.streamUuid!, context.get(SkipLoading)).pipe(timeout(8000)),
          }).pipe(
            filter(state => !state.loading),
            map(state => state.error ? false : state.data?.data ?? false),
          )
        : EMPTY),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(present => {
      this.hostPresent = present;
      if (present) this.lobbyNotice = '';
      this.cdr.markForCheck();
    });
  }

  // getStreamLiveData(): void {
  //   if (this.streamUuid !== undefined && this.token !== undefined) {
  //     this.peerTubeService.fetchStreamLiveData(this.token, this.streamUuid)
  //       .pipe(tap((data) => this.streamLiveData = data))
  //       .subscribe(() => {
  //       });
  //   }
  // }

  startCamera(): Promise<void> {
    this.deviceChange = this.deviceChange.then(() => this.updateCamera());
    return this.deviceChange;
  }

  private async updateCamera(): Promise<void> {
    if (this.destroyed) return;
    this.isDeviceLoading = true;
    let stream: MediaStream | undefined;
    const previous = this.localGuest?.stream;
    try {
      stream = await this.devices.sartDevice();
      if (this.destroyed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      stream.getTracks().forEach(track => {
        const oldTrack = previous?.getTracks().find(old => old.kind === track.kind);
        if (oldTrack) track.enabled = oldTrack.enabled;
      });
      await this.lobbyService.replaceGuestStream(stream);
      if (this.destroyed) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.hasMediaStreamSet$.next(true);
      this.localGuest = LobbyMediaStream.buildLocal('me', stream);
      this.localGuest$.next(this.localGuest);
      previous?.getTracks().forEach(track => track.stop());
    } catch (e) {
      stream?.getTracks().forEach(track => track.stop());
      this.log.error('Could not start camera or Mixer', e);
      this.hasMediaStreamSet$.next(!!previous);
      this.displaySettings$.next(true);
    } finally {
      this.isDeviceLoading = false;
      if (!this.destroyed) this.cdr.markForCheck();
    }
  }

  goBack(): void {
    this.location.back();
  }

  join(): void {
    if (this.connectionActive || this.isDeviceLoading || this.leavingTask || (!this.isHost && !this.hostPresent)) return;
    if (!!this.stream && !!this.localGuest?.stream && this.streamUuid !== undefined && this.channelUuid !== undefined) {
      const streams: Map<LobbyMediaPurpose, MediaStream> = new Map<LobbyMediaPurpose, MediaStream>();
      streams.set(LobbyMediaPurpose.GUEST, this.localGuest.stream);

      if (this.isHost && !!this.mixer) {
        streams.set(LobbyMediaPurpose.STREAM, this.mixer.getMixedStream());
      }

      this.isJoining = true;
      this.lobbyNotice = '';
      this.presencePolling$.next(false);
      this.joiningTask = lastValueFrom(this.session.getUserName().pipe(take(1)))
        .then(name => this.lobbyService.join(streams, this.channelUuid!, this.streamUuid!, this.config, name || 'Guest'))
          .then(() => {
            if (!this.destroyed) {
              this.recordOptionsOpen = false;
              this.isInLobby = true;
            }
          })
          .catch((error) => {
            this.log.error('Could not join lobby', error);
            if (this.isHost) this.mixer.releaseOutputTrack();
            this.isInLobby = false;

            let reason = error.error?.message;
            if (typeof error.error === 'string') {
              try { reason = JSON.parse(error.error).message; } catch { /* Non-JSON HTTP error. */ }
            }
            if (error instanceof HttpErrorResponse && error.status === 409 && reason === 'Waiting for host') {
              this.hostPresent = false;
            } else if (
              (error instanceof HttpErrorResponse && error.status === 409) ||
              error?.message === 'Lobby connection already exists. Leave the lobby before joining again.'
            ) {
              this.onError.emit(LobbyErrorEvent.LOBBY_CONNECTION_EXISTS);
            } else {
              this.onError.emit(LobbyErrorEvent.LOBBY_JOIN_FAILED);
            }
          })
          .finally(() => {
            this.isJoining = false;
            if (!this.isInLobby && !this.destroyed) this.presencePolling$.next(true);
            if (!this.destroyed) this.cdr.markForCheck();
          });
    }
  }

  addLobbyMediaStream(media: LobbyMediaStream): void {
    if (!!this.mixer && media.purpose === LobbyMediaPurpose.GUEST && !!media.stream) {
      const videoId = `video-${media.streamId}`;
      this.mixer.appendStream(videoId, media.name || 'Guest');
    }
    if (!this.isHost && media.purpose === LobbyMediaPurpose.STREAM && !!media.stream) {
      if (this.remoteMixedStream !== media.stream) this.remoteVideoPlaying = false;
      this.remoteMixedStream = media.stream;
      if (this.videoStreamRef && this.hostPresent) this.videoStreamRef.nativeElement.srcObject = media.stream;
    }
  }

  removeLobbyMediaStream(media: LobbyMediaStream): void {
    if (media.purpose === LobbyMediaPurpose.STREAM && media.streamId === this.remoteMixedStream?.id) {
      this.remoteMixedStream = undefined;
      this.resetRemoteVideo();
    }
    if (!!this.mixer && media.purpose === LobbyMediaPurpose.GUEST && !!media.stream) {
      const videoId = `video-${media.streamId}`
      this.mixer.removeStream(videoId);
    }
  }

  private getToken(): string {
    if (typeof this.token !== 'string') {
      this.log.warn('Invalid token: ', this.token);
    }
    return (this.token === undefined) ? 'unauthorized' : this.token;
  }

  private resetRemoteVideo(): void {
    this.remoteVideoPlaying = false;
    const video = this.videoStreamRef?.nativeElement;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.load();
    }
  }

  toggleSettings() {
    if (this.isDeviceLoading || this.isJoining) return;
    let current = this.displaySettings$.getValue();
    this.displaySettings$.next(!current);
  }

  closeSettings() {
    this.displaySettings$.next(false);
  }

  async onDeviceSelect() {
    this.log.info('device settings');
    await this.startCamera();
  }

  toggleActive(videoId: string, checkboxId: string) {
    const shadowRoot = document.getElementById(checkboxId)?.shadowRoot;
    const isSelected = !shadowRoot?.querySelector('div')?.classList.contains('selected');
    this.mixer.toggleActive(isSelected, videoId);
  }

  @ViewChild('actionDialog') actionDialog?: ElementRef<HTMLDialogElement>;
  pendingAction?: 'start' | 'stop' | 'leave';

  requestAction(action: 'start' | 'stop' | 'leave'): void {
    if (this.pendingAction || this.liveActionBusy || this.destroyed) return;
    this.pendingAction = action;
    this.actionDialog?.nativeElement.showModal();
  }

  cancelAction(event: Event): void {
    event.preventDefault();
    this.finishAction(false);
  }

  finishAction(confirmed: boolean): void {
    const action = this.pendingAction;
    this.pendingAction = undefined;
    this.actionDialog?.nativeElement.close();
    if (!confirmed || this.destroyed || !this.isInLobby) return;
    if (action === 'start' && this.isHost && this.state === 'offline' && this.hasMediaStreamSet$.value) this.start(this.saveReplay);
    if (action === 'stop' && this.isHost && this.state === 'online') this.stop();
    if (action === 'leave' && (!this.isHost || this.state !== 'online')) this.leaveLobby();
  }

  start(saveReplay = false): void {
    if (this.mixer.outputChanging) return;
    this.log.info('start', this.streamUuid, this.channelUuid);
    if (!this.liveActionBusy && this.streamUuid != undefined && this.channelUuid != undefined) {
      this.liveActionBusy = true;
      this.mixer.outputLocked = true;
      this.lobbyService.startLiveStream(this.channelUuid, this.streamUuid)
        .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
          this.liveActionBusy = false;
          this.mixer.outputLocked = this.state === 'online';
          this.cdr.markForCheck();
        }))
        .subscribe(response => {
          if (!response) return;
          this.replayOverride = undefined;
          this.recordOptionsOpen = false;
          this.state = 'online';
          if (saveReplay) this.recordingControls?.startForBroadcast();
        });
    }
  }

  stop(): void {
    if (!this.liveActionBusy && this.streamUuid != undefined && this.channelUuid != undefined) {
      this.liveActionBusy = true;
      this.lobbyService.stopLiveStream(this.channelUuid, this.streamUuid)
        .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => {
          this.liveActionBusy = false;
          this.mixer.outputLocked = this.state === 'online';
          this.cdr.markForCheck();
        }))
        .subscribe(response => {
          if (response) {
            this.state = 'offline';
            this.recordOptionsOpen = false;
            this.recordingControls?.refreshReplays();
          }
        });
    }
  }

  leaveLobby(): void {
    void this.leaveCurrentLobby().then(() => window.location.reload());
  }

  leaveCurrentLobby(notifyServer = true): Promise<void> {
    if (this.leavingTask) return this.leavingTask;
    const wasActive = this.connectionActive;
    this.leavingTask = (async () => {
      await this.joiningTask;
      try {
        if (notifyServer && wasActive && this.streamUuid && this.channelUuid) {
          await lastValueFrom(this.lobbyService.leaveLobby(this.channelUuid, this.streamUuid));
        }
      } finally {
        await this.lobbyService.closeConnections();
        if (this.isHost) this.mixer.releaseOutputTrack();
        this.isInLobby = false;
        if (!this.destroyed) this.presencePolling$.next(true);
        this.remoteMixedStream = undefined;
        this.resetRemoteVideo();
        if (!this.destroyed) this.cdr.markForCheck();
      }
    })().finally(() => this.leavingTask = undefined);
    return this.leavingTask;
  }

  ngOnDestroy(): void {
    this.dockMixer();
    this.finishAction(false);
    this.destroyed = true;
    this.presencePolling$.next(false);
    void this.leaveCurrentLobby().catch(error => this.log.warn('Could not leave lobby', error));
    this.localGuest?.stream?.getTracks().forEach(track => track.stop());
  }
}
