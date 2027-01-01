import {firstValueFrom} from 'rxjs';
import {PlaybackDelay} from '../../entities/stream';
import {StreamService} from '../../provider/stream.service';
import {Component, EventEmitter, Input, Output, TemplateRef} from '@angular/core';
import {StreamLayoutEditorComponent} from '../stream-layout-editor/stream-layout-editor.component';
import {SettingsTab} from '../settings-panel/settings-panel.component';
import {StreamMixerService} from '../../provider/stream-mixer.service';
import {LobbyService} from '../../provider/lobby.service';

@Component({
  selector: 'shig-stream-settings',
  standalone: false,
  templateUrl: './stream-settings.component.html',
  styleUrl: './stream-settings.component.scss',
})
export class StreamSettingsComponent {
  qualityBusy = false;
  qualityError = '';
  constructor(public readonly mixer: StreamMixerService, private readonly lobby: LobbyService, private readonly streams: StreamService) {}

  async setOutputQuality(value: string): Promise<void> {
    if (this.mixer.outputLocked || this.qualityBusy || (value !== 'hd' && value !== 'fhd')) return;
    this.qualityBusy = true;
    this.mixer.outputChanging = true;
    this.qualityError = '';
    try {
      await this.lobby.setStreamOutputQuality(value);
      this.mixer.setOutputQuality(value);
    } catch {
      this.qualityError = 'Could not change livestream quality. Please try again.';
    } finally {
      this.qualityBusy = false;
      this.mixer.outputChanging = false;
    }
  }

  @Input() playbackDelay: PlaybackDelay = 'auto';
  @Output() playbackDelayChange = new EventEmitter<PlaybackDelay>();
  readonly playbackDelays: PlaybackDelay[] = ['auto', '100ms', '200ms', '350ms', '500ms', '1s'];
  playbackBusy = false;
  playbackError = '';

  async setPlaybackDelay(value: string): Promise<void> {
    if (!this.streamUuid || this.playbackBusy || !this.playbackDelays.includes(value as PlaybackDelay)) return;
    this.playbackBusy = true;
    this.playbackError = '';
    try {
      const response = await firstValueFrom(this.streams.setPlaybackDelay(this.streamUuid, value as PlaybackDelay));
      this.playbackDelay = response.data.playbackDelay;
      this.playbackDelayChange.emit(this.playbackDelay);
    } catch {
      this.playbackError = 'Could not save playback latency. Please try again.';
    } finally {
      this.playbackBusy = false;
    }
  }

  @Input() centered = false;
  @Input() compactTrigger = false;
  @Input() devicesEnabled = false;
  @Input() editorProvider?: () => StreamLayoutEditorComponent | undefined;
  get editor(): StreamLayoutEditorComponent | undefined {
    return this.editorProvider?.();
  }
  @Input() streamUuid?: string;
  @Input() userUuid?: string;
  @Input() recordingPreferenceTemplate?: TemplateRef<unknown>;
  @Input() videosTemplate?: TemplateRef<unknown>;
  open = false;
  activeTab = 'stream';
  newReplay = false;
  get tabs(): SettingsTab[] { return [
    {id: 'stream', label: 'Stream', icon: 'bi-broadcast'},
    {id: 'layout', label: 'Layout', icon: 'bi-grid'},
    {id: 'overlay', label: 'Overlay', icon: 'bi-layers'},
    {id: 'guests', label: 'Guests', icon: 'bi-person-plus'},
    ...(this.devicesEnabled && this.streamUuid ? [{id: 'devices', label: 'Devices', icon: 'bi-camera-video'}] : []),
    ...(this.videosTemplate ? [{
      id: 'videos', label: 'Replays', icon: 'bi-collection-play',
      notificationLabel: this.newReplay ? 'New replay' : undefined,
    }] : []),
  ]; }

  openVideos(): void {
    this.selectTab('videos');
    this.setOpen(true);
  }

  notifyReplayReady(): void {
    this.newReplay = true;
  }

  setOpen(open: boolean): void {
    this.open = open;
    if (!open) this.newReplay = false;
  }

  selectTab(tab: string): void {
    this.activeTab = tab;
    if (tab === 'videos') this.newReplay = false;
  }
}
