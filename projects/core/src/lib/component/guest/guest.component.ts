import {
  AfterViewInit, ChangeDetectorRef,
  Component, ElementRef,
  HostBinding,
  Input,
  OnDestroy, TemplateRef, ViewChild,
  ViewEncapsulation
} from '@angular/core';
import {LobbyMediaStream} from '../../entities';
import {createLogger, LobbyService} from '../../provider';
import {StreamMixerService} from '../../provider/stream-mixer.service';
import {filter, Subscription} from 'rxjs';
import '@material/web/switch/switch';

@Component({
  selector: 'shig-guest',
  templateUrl: './guest.component.html',
  styleUrls: [
    './../../../../assets/scss/lobby.scss',
    './../../../../assets/scss/styles.scss'
  ],
  encapsulation: ViewEncapsulation.None,
  standalone: false
})
export class GuestComponent implements AfterViewInit, OnDestroy {

  @HostBinding('class.guest-video') public hostClass = true;
  @ViewChild('videoElement') videoRef!: ElementRef<HTMLVideoElement>;

  @Input() activateGuestStreamCbk!: (g: LobbyMediaStream) => void;
  @Input() deactivateGuestStreamCbk!: (g: LobbyMediaStream) => void;
  @Input('media') media!: LobbyMediaStream;
  @Input('onHost') onHost!: boolean;
  @Input('isLocal') isLocal!: boolean;
  @Input() deviceSettingsTemplate?: TemplateRef<unknown>;

  public audioMuted = false;
  public cameraMuted = false;
  private muteSub: Subscription;
  private readonly log = createLogger('GuestComponent');

  constructor(
    private ref: ChangeDetectorRef,
    private lobbyService: LobbyService,
    private mixer: StreamMixerService,
  ) {
    this.muteSub = this.lobbyService.mute$.pipe(
      filter((media) => media !== null),
      filter((media) => media?.streamId == this.media?.streamId),
    ).subscribe((media) => {

      if (media?.kind == 'audio') {
        this.audioMuted = media?.muted;
      }
      if (media?.kind == 'video') {
        this.cameraMuted = media?.muted;
      }
      this.ref.detectChanges();
    });
  }

  ngAfterViewInit() {
    if (this.media && this.media.stream) {
      this.getVideoElement().srcObject = this.media.stream;
      if (this.onHost) this.mixer.registerSceneSource(this.getVideoElement().id, this.media.name || 'Guest');
      if (this.isLocal) {
        this.getVideoElement().muted = true;
        this.getVideoElement().volume = 0;
      }
    }
  }

  public updateGuest(media: LobbyMediaStream): void {
    const oldMedia = this.media;
    this.log.info('updateGuest');
    this.media = media;
    if (this.media.stream) {
      this.getVideoElement().srcObject = this.media.stream;
      if (this.onHost) this.mixer.registerSceneSource(this.getVideoElement().id, this.media.name || 'Guest');
      this.mixer.updateStream(this.getVideoElement().id, this.media.stream);
      this.log.info('update guest tracks - add media:', this.media.stream.getVideoTracks());
    }
    this.ref.detectChanges();
  }

  ngOnDestroy(): void {
    if (this.onHost) this.mixer.unregisterSceneSource(this.getVideoElement().id);
    this.muteSub?.unsubscribe();
    const isSelected = this.isSelected();
    if (isSelected) {
      this.deactivateGuestStreamCbk(this.media);
    }
    this.getVideoElement().srcObject = null;
  }

  toggleMuteVideo() {
    this.cameraMuted = !this.cameraMuted;
    const video = this.media.stream?.getVideoTracks()[0];
    if (!!video && this.isLocal) {
      this.broadcastMute(video.id, this.cameraMuted);
      video.enabled = !this.cameraMuted;
    }
  }

  get audioButtonMuted(): boolean {
    return this.audioMuted || (this.onHost && this.mixer.isAudioMuted?.(`video-${this.media?.streamId}`));
  }

  toggleMuteAudio() {
    if (this.onHost && this.media?.streamId) {
      this.mixer.toggleAudioMute(`video-${this.media.streamId}`);
      return;
    }
    this.audioMuted = !this.audioMuted;
    const audio = this.media.stream?.getAudioTracks()[0];
    if (!!audio && this.isLocal) {
      this.broadcastMute(audio.id, this.audioMuted);
      audio.enabled = !this.audioMuted;
    }
  }

  private broadcastMute(trackId: string, muted: boolean): void {
    this.lobbyService.broadcastMute(trackId, muted);
  }

  toggleActive() {
    const isSelected = this.isSelected();
    if (isSelected) {
      this.activateGuestStreamCbk(this.media);
    } else {
      this.deactivateGuestStreamCbk(this.media);
    }
  }

  private getVideoElement(): HTMLVideoElement {
    return this.videoRef.nativeElement;
  }

  private isSelected(): boolean {
    const shadowRoot = document.getElementById(`switch-${this.media.streamId}`)?.shadowRoot;
    return !shadowRoot?.querySelector('div')?.classList.contains('selected');
  }
}
