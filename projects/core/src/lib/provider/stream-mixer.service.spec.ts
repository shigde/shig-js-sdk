import {StreamMixerService} from './stream-mixer.service';
import {StreamOverlayService} from './stream-overlay.service';

describe('Composed livestream output', () => {
  let mixer: StreamMixerService;
  let canvas: HTMLCanvasElement;
  let saved: string | null;

  beforeEach(() => {
    saved = localStorage.getItem('shig.livestream.outputQuality');
    localStorage.removeItem('shig.livestream.outputQuality');
    jasmine.clock().install();
    mixer = new StreamMixerService({clear: () => {}, drawScoreboard: () => {}} as unknown as StreamOverlayService);
    canvas = document.createElement('canvas');
    mixer.init(canvas, new Image());
  });

  afterEach(() => {
    mixer.stop();
    jasmine.clock().uninstall();
    if (saved === null) localStorage.removeItem('shig.livestream.outputQuality');
    else localStorage.setItem('shig.livestream.outputQuality', saved);
  });

  it('changes the actual output resolution and remembers the selection', () => {
    expect([canvas.width, canvas.height]).toEqual([1280, 720]);
    mixer.setOutputQuality('hd');
    expect([canvas.width, canvas.height]).toEqual([1280, 720]);
    const restored = new StreamMixerService({} as StreamOverlayService);
    expect(restored.quality).toBe('hd');
    mixer.setOutputQuality('fhd');
    expect([canvas.width, canvas.height]).toEqual([1920, 1080]);
  });

  it('captures completed images at 30 FPS with one render timer and locks active resolution', () => {
    const track = {contentHint: '', readyState: 'live', requestFrame: jasmine.createSpy('requestFrame'), stop: () => {}};
    spyOn(canvas, 'captureStream').and.returnValue({getVideoTracks: () => [track], addTrack: () => {}} as unknown as MediaStream);
    spyOn(mixer as any, 'getMixedAudioStream').and.returnValue({getAudioTracks: () => []});
    mixer.start();
    mixer.getMixedStream();
    expect(canvas.captureStream).toHaveBeenCalledOnceWith(0);
    expect(track.contentHint).toBe('motion');
    expect(mixer.outputLocked).toBeFalse();
    mixer.setOutputQuality('fhd');
    expect(canvas.width).toBe(1920);
    mixer.outputLocked = true;
    mixer.setOutputQuality('hd');
    expect(canvas.width).toBe(1920);
    track.requestFrame.calls.reset();
    jasmine.clock().tick(1000);
    expect(track.requestFrame.calls.count()).toBeGreaterThanOrEqual(29);
    expect(track.requestFrame.calls.count()).toBeLessThanOrEqual(31);
    mixer.outputLocked = false;
    mixer.setOutputQuality('hd');
    expect(canvas.width).toBe(1280);
  });
});
