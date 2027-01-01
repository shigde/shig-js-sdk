import {CommonModule} from '@angular/common';
import {CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {BehaviorSubject} from 'rxjs';
import {GuestComponent} from './guest.component';
import {LobbyService} from '../../provider/lobby.service';
import {StreamMixerService} from '../../provider/stream-mixer.service';
import {LobbyMediaStream} from '../../entities';

describe('Guest preview', () => {
  it('lets the host select the video without resetting the audio mixer volume', () => {
    const setVolume = jasmine.createSpy('setVolume');
    TestBed.configureTestingModule({
      declarations: [GuestComponent],
      imports: [CommonModule],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {provide: LobbyService, useValue: {mute$: new BehaviorSubject(null)}},
        {provide: StreamMixerService, useValue: {setVolume}},
      ],
    });
    const fixture = TestBed.createComponent(GuestComponent);
    const guest = fixture.componentInstance;
    guest.media = LobbyMediaStream.buildLocal('Guest', new MediaStream());
    guest.onHost = true;
    const activate = jasmine.createSpy('activateGuestStream');
    guest.activateGuestStreamCbk = activate;
    guest.deactivateGuestStreamCbk = () => {};
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.guest-audio-mixer-toggle')).toBeNull();
    guest.toggleActive();
    expect(activate).toHaveBeenCalledWith(guest.media);
    expect(setVolume).not.toHaveBeenCalled();
  });
});
