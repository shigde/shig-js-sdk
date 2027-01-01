import {StreamService} from '../../provider/stream.service';
import {of, throwError} from 'rxjs';
import {CommonModule} from '@angular/common';
import {CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {OverlayContainer, OverlayModule} from '@angular/cdk/overlay';
import {SettingsPanelComponent} from '../settings-panel/settings-panel.component';
import {StreamSettingsComponent} from './stream-settings.component';
import {StreamLayoutEditorComponent} from '../stream-layout-editor/stream-layout-editor.component';
import {StreamMixerService} from '../../provider/stream-mixer.service';
import {LobbyService} from '../../provider/lobby.service';

describe('Host stream settings', () => {
  it('keeps layout controls wired and separates stream settings', async () => {
    TestBed.configureTestingModule({
      providers: [{provide: StreamService, useValue: {}}, {provide: StreamMixerService, useValue: {
        quality: 'fhd', outputLocked: false, setOutputQuality: jasmine.createSpy('setOutputQuality'),
      }}, {provide: LobbyService, useValue: {setStreamOutputQuality: async () => {}}}],
      declarations: [StreamSettingsComponent],
      imports: [CommonModule, OverlayModule, SettingsPanelComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });
    const fixture = TestBed.createComponent(StreamSettingsComponent);
    const editor = {
      ready: true, layoutEditMode: false,
      toggleLayoutEditMode: jasmine.createSpy('toggleLayoutEditMode'),
      resetTileLayout: jasmine.createSpy('resetTileLayout'),
    };
    fixture.componentInstance.editorProvider = () => editor as unknown as StreamLayoutEditorComponent;
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    const container = TestBed.inject(OverlayContainer).getContainerElement();
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['Stream', 'Layout', 'Overlay', 'Guests']);
    expect(container.querySelector('#stream-playback-delay')).not.toBeNull();
    const quality = container.querySelector<HTMLSelectElement>('#stream-output-quality')!;
    quality.value = 'hd';
    quality.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(TestBed.inject(StreamMixerService).setOutputQuality).toHaveBeenCalledWith('hd');
    tabs[1].click();
    fixture.detectChanges();
    expect(container.querySelector('#stream-output-quality')).toBeNull();
    container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    expect(editor.toggleLayoutEditMode).toHaveBeenCalled();
    container.querySelector<HTMLButtonElement>('[aria-label="Tile grid"] .btn')!.click();
    expect(editor.resetTileLayout).toHaveBeenCalled();
    tabs[2].click();
    fixture.detectChanges();
    expect(container.querySelector('shig-stream-overlay-menu')).not.toBeNull();
    tabs[3].click();
    fixture.detectChanges();
    expect(container.querySelector('app-stream-friends')).not.toBeNull();
    container.querySelector<HTMLButtonElement>('.settings-panel-close')!.click();
    fixture.detectChanges();
    expect(container.querySelector('.settings-panel')).toBeNull();
    fixture.destroy();
  });
});


describe('Stream playback latency', () => {
  it('saves the viewer default and emits only the saved value', async () => {
    const save = jasmine.createSpy().and.returnValue(of({data: {playbackDelay: '200ms'}}));
    const component = new StreamSettingsComponent({} as StreamMixerService, {} as LobbyService,
      {setPlaybackDelay: save} as unknown as StreamService);
    component.streamUuid = 'stream-1';
    const changed = jasmine.createSpy();
    component.playbackDelayChange.subscribe(changed);
    await component.setPlaybackDelay('200ms');
    expect(save).toHaveBeenCalledWith('stream-1', '200ms');
    expect(changed).toHaveBeenCalledWith('200ms');
    expect(component.playbackDelay).toBe('200ms');
  });

  it('keeps the previous default if saving fails and rejects instant mode', async () => {
    const save = jasmine.createSpy().and.returnValue(throwError(() => new Error('offline')));
    const component = new StreamSettingsComponent({} as StreamMixerService, {} as LobbyService,
      {setPlaybackDelay: save} as unknown as StreamService);
    component.streamUuid = 'stream-1';
    const changed = jasmine.createSpy();
    component.playbackDelayChange.subscribe(changed);
    await component.setPlaybackDelay('instant');
    expect(save).not.toHaveBeenCalled();
    await component.setPlaybackDelay('1s');
    expect(component.playbackDelay).toBe('auto');
    expect(changed).not.toHaveBeenCalled();
    expect(component.playbackError).not.toBe('');
    expect(component.playbackBusy).toBeFalse();
  });
});
