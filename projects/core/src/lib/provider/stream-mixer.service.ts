import {Injectable} from "@angular/core";
import {createLogger} from "./logger";
import {SceneNode} from "../entities";
import {StreamOverlayService} from "./stream-overlay.service";
import {createStreamPlaceholder} from './stream-placeholder';
import {STREAM_OUTPUT_PROFILES, StreamOutputQuality} from './stream-output-profile';

const DEFAULT_FPS = 30;

type Tile = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type SceneNodeLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex?: number;
};

export type SceneChoice = {kind: 'picture-in-picture'} | {kind: 'video'; videoId: string; videoName?: string};
export type PictureInPicture = {mainId: string; insetId: string; mainName?: string; insetName?: string;
  x: number; y: number; width: number; height: number};

@Injectable({providedIn: 'root'})
export class StreamMixerService {

  private readonly log = createLogger('StreamMixerService');
  private canvas: HTMLCanvasElement | undefined;
  private img: HTMLImageElement | undefined;
  private logo: HTMLImageElement | undefined;
  private streamPlaceholder?: HTMLCanvasElement;
  private streamPlaceholderTheme?: string;
  private context: CanvasRenderingContext2D | undefined;
  private nodes: Map<string, SceneNode> = new Map<string, SceneNode>();
  private sceneSources: Map<string, SceneNode> = new Map<string, SceneNode>();
  private sceneSlotIds: Array<string | undefined> = [undefined, undefined, undefined, undefined];
  private videoElements: Map<string, HTMLVideoElement> = new Map<string, HTMLVideoElement>();
  private mediaStreams: Map<string, MediaStream> = new Map<string, MediaStream>();
  private captureSources = new Map<string, {name: string; stream: MediaStream}>();
  private monitorGains = new Map<string, GainNode>();
  private monitorMaster?: GainNode;
  private streamMaster?: GainNode;
  private streamMonitor?: GainNode;
  private monitorVolumes = new Map<string, number>();
  listeningTo = 'livestream';
  monitorOutput = 1;
  streamOutput = 1;

  setMonitorOutput(value: number): void {
    this.monitorOutput = this.clamp(value, 0, 1);
    this.updateListeningGains();
  }

  private updateListeningGains(): void {
    if (!this.audioContext) return;
    const time = this.audioContext.currentTime;
    this.streamMonitor?.gain.setTargetAtTime(this.listeningTo === 'livestream' ? this.monitorOutput : 0, time, .02);
    for (const [id, gain] of this.monitorGains) {
      gain.gain.setTargetAtTime(this.listeningTo === id ? this.monitorVolumes.get(id) ?? 1 : 0, time, .02);
    }
  }

  async addAudioInput(): Promise<void> {
    const context = this.audioContext;
    if (!context) throw new Error('Join the lobby before adding audio inputs.');
    const stream = await navigator.mediaDevices.getUserMedia({audio: true});
    if (this.audioContext !== context) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error('Join the lobby before adding audio inputs.');
    }
    const id = 'audio-' + stream.id;
    this.captureSources.set(id, {name: stream.getAudioTracks()[0]?.label || 'Microphone', stream});
    this.connectAudioSource(id, stream);
  }

  removeAudioInput(id: string): void {
    this.captureSources.get(id)?.stream.getTracks().forEach(track => track.stop());
    this.captureSources.delete(id);
    if (this.listeningTo === id) this.listenToLivestream();
    this.monitorVolumes.delete(id);
    this.disconnectAudioSource(id);
    this.volumeById.delete(id);
    this.mutedAudioIds.delete(id);
  }

  async selectListeningSource(id: string): Promise<void> {
    const context = this.audioContext;
    if (!context || (id !== 'livestream' && !this.monitorGains.has(id))) return;
    const selection = id;
    this.listeningTo = selection;
    this.updateListeningGains();
    try {
      await context.resume();
    } catch (error) {
      if (this.audioContext === context && this.listeningTo === selection) this.listenToLivestream();
      throw error;
    }
  }

  private listenToLivestream(): void {
    this.listeningTo = 'livestream';
    this.updateListeningGains();
  }

  setMonitorVolume(id: string, value: number): void {
    this.monitorVolumes.set(id, this.clamp(value, 0, 2));
    this.updateListeningGains();
  }

  setStreamOutput(value: number): void {
    this.streamOutput = value;
    if (this.audioContext) this.streamMaster?.gain.setTargetAtTime(value, this.audioContext.currentTime, .02);
  }

  private audioContext: AudioContext | undefined;
  private audioDestination: MediaStreamAudioDestinationNode | undefined;
  private audioSources: Map<string, MediaStreamAudioSourceNode> = new Map<string, MediaStreamAudioSourceNode>();
  private audioGains: Map<string, GainNode> = new Map<string, GainNode>();
  private sceneAudioIds = new Set<string>();
  private mutedAudioIds = new Set<string>();
  private volumeById: Map<string, number> = new Map<string, number>();
  private silentAudioSource: ConstantSourceNode | undefined;
  private silentAudioGain: GainNode | undefined;
  private running = false;
  private renderTimerId: number | undefined;
  private canvasVideoTrack: CanvasCaptureMediaStreamTrack | undefined;
  private sceneChoice: SceneChoice | undefined;
  private pictureInPicture: PictureInPicture | undefined;
  private outputQuality: StreamOutputQuality = this.readOutputQuality();

  get quality(): StreamOutputQuality { return this.outputQuality; }
  outputLocked = false;
  outputChanging = false;

  releaseOutputTrack(): void {
    this.canvasVideoTrack?.stop();
    this.canvasVideoTrack = undefined;
  }

  setOutputQuality(quality: StreamOutputQuality): void {
    if (this.outputLocked || (quality !== 'hd' && quality !== 'fhd')) return;
    this.outputQuality = quality;
    try { localStorage.setItem('shig.livestream.outputQuality', quality); } catch { /* Storage may be unavailable. */ }
    this.applyOutputSize();
    this.render();
  }

  private readOutputQuality(): StreamOutputQuality {
    try { return localStorage.getItem('shig.livestream.outputQuality') === 'fhd' ? 'fhd' : 'hd'; }
    catch { return 'hd'; }
  }

  private applyOutputSize(): void {
    if (!this.canvas) return;
    const profile = STREAM_OUTPUT_PROFILES[this.outputQuality];
    this.canvas.width = profile.width;
    this.canvas.height = profile.height;
    this.streamPlaceholder = undefined;
    if (this.context) this.context.imageSmoothingEnabled = true;
  }

  constructor(
    private overlays: StreamOverlayService,
  ) {
  }

  init(nativeElement: HTMLCanvasElement, image: HTMLImageElement, logo?: HTMLImageElement) {
    this.canvas = nativeElement;
    this.img = image;
    this.logo = logo;
    this.streamPlaceholder = undefined;
    this.applyOutputSize();
    this.context = this.canvas.getContext('2d') as CanvasRenderingContext2D;
    this.context.imageSmoothingEnabled = true;
  }

  start(fps = DEFAULT_FPS): void {
    if (this.running) return;
    this.running = true;
    this.startRenderTimer(fps);
  };

  stop(): void {
    this.running = false;
    this.nodes.clear();
    this.sceneSources.clear();
    this.sceneSlotIds.fill(undefined);
    this.sceneAudioIds.clear();
    this.videoElements.clear();
    this.mediaStreams.clear();
    this.overlays.clear();
    this.releaseAudio();
    this.stopRenderTimer();
    this.releaseOutputTrack();
  };

  appendStream(videoId: string, name = 'Guest', id = videoId): void {
    const video = document.getElementById(videoId) as HTMLVideoElement | null;
    if (!video) {
      this.log.warn(`Video element not found: ${videoId}`);
      return;
    }

    const node: SceneNode = {
      id,
      videoId,
      video,
      name,
      muted: false,
      cameraOff: false,
      active: true,
    };

    this.nodes.set(id, node);
    this.videoElements.set(videoId, video);

    const stream = video.srcObject as MediaStream | null;
    if (stream) {
      this.mediaStreams.set(id, stream);
      if (this.audioSources.get(id)?.mediaStream !== stream) this.disconnectAudioSource(id);
      this.connectAudioSource(id, stream);
    }
  }

  registerSceneSource(videoId: string, name: string): void {
    const video = document.getElementById(videoId) as HTMLVideoElement | null;
    if (!video) return;
    if (!this.sceneSlotIds.includes(videoId)) {
      const emptySlot = this.sceneSlotIds.indexOf(undefined);
      if (emptySlot !== -1) this.sceneSlotIds[emptySlot] = videoId;
    }
    this.sceneSources.set(videoId, {id: videoId, videoId, video, name,
      muted: false, cameraOff: false, active: true});
    this.syncSceneAudio();
  }

  unregisterSceneSource(videoId: string): void {
    this.sceneSources.delete(videoId);
    if (this.listeningTo === videoId && !this.mediaStreams.has(videoId)) this.listenToLivestream();
    const slot = this.sceneSlotIds.indexOf(videoId);
    if (slot !== -1) this.sceneSlotIds[slot] = undefined;
    this.syncSceneAudio();
  }

  updateStream(videoId: string, stream: MediaStream): void {
    for (const [id, node] of this.nodes) {
      if (node.videoId === videoId && this.mediaStreams.get(id) !== stream) {
        this.disconnectAudioSource(id);
        this.mediaStreams.set(id, stream);
        this.connectAudioSource(id, stream);
      }
    }
  }

  removeStream(videoId: string): void {
    for (const [id, node] of this.nodes) {
      if (node.videoId === videoId) {
        if (this.listeningTo === id && !this.sceneSources.has(id)) this.listenToLivestream();
        this.nodes.delete(id);
        this.videoElements.delete(videoId);
        this.mediaStreams.delete(id);
        this.disconnectAudioSource(id);
        this.volumeById.delete(id);
        this.mutedAudioIds.delete(id);
        this.syncSceneAudio();
        break;
      }
    }
  };

  toggleActive(active: boolean, videoId: string): void {
    for (const node of this.nodes.values()) {
      if (node.videoId === videoId) {
        node.active = active;
        return;
      }
    }
  }

  setVolume(videoId: string, volume: number): void {
    const normalizedVolume = this.clamp(volume, 0, 2);
    this.volumeById.set(videoId, normalizedVolume);
    this.audioGains.get(videoId)?.gain.setTargetAtTime(
      this.mutedAudioIds.has(videoId) ? 0 : normalizedVolume,
      this.audioContext?.currentTime ?? 0,
      0.01,
    );
  }

  updateNodeLayout(id: string, layout: SceneNodeLayout): void {
    if (this.sceneChoice?.kind === 'picture-in-picture' && this.pictureInPicture
      && this.findSceneNode(this.pictureInPicture.insetId, this.pictureInPicture.insetName)?.id === id) {
      const width = this.clamp(layout.width, 0.01, 1);
      const height = this.clamp(layout.height, 0.01, 1);
      this.pictureInPicture = {...this.pictureInPicture,
        x: this.clamp(layout.x, 0, 1 - width), y: this.clamp(layout.y, 0, 1 - height),
        width, height};
      return;
    }
    const node = this.nodes.get(id);
    if (node === undefined) return;

    node.x = this.clamp(layout.x, 0, 1);
    node.y = this.clamp(layout.y, 0, 1);
    node.width = this.clamp(layout.width, 0.01, 1);
    node.height = this.clamp(layout.height, 0.01, 1);
    node.zIndex = layout.zIndex ?? node.zIndex;
  }

  resetTileLayout(): void {
    const activeNodes = this.getActiveNodes();
    const tiles = this.getTileLayout(activeNodes.length, 1, 1);

    activeNodes.forEach((node, index) => {
      const tile = tiles[index];
      node.x = tile.x;
      node.y = tile.y;
      node.width = tile.width;
      node.height = tile.height;
      node.zIndex = index;
    });
  }

  setScene(choice: SceneChoice | undefined, pictureInPicture?: PictureInPicture): void {
    this.sceneChoice = choice;
    this.pictureInPicture = pictureInPicture;
  }

  get audioOutput(): MediaStream | null {
    return this.audioDestination?.stream ?? null;
  }

  getAudioChannels() {
    const sources = new Map([...this.sceneSources, ...this.nodes]);
    const inputs = [
      ...Array.from(sources.values(), node => ({id: node.id, name: node.name,
        stream: this.mediaStreams.get(node.id) ?? node.video.srcObject as MediaStream | null, audioOnly: false})),
      ...Array.from(this.captureSources, ([id, source]) => ({id, ...source, audioOnly: true}))
    ];
    return inputs.flatMap(node => {
      const stream = node.stream;
      if (!stream?.getAudioTracks().length) return [];
      return [{id: node.id, name: node.name, stream, volume: this.volumeById.get(node.id) ?? 1,
        muted: this.mutedAudioIds.has(node.id), audioOnly: node.audioOnly, canListen: this.monitorGains.has(node.id), monitor: this.monitorVolumes.get(node.id) ?? 1}];
    });
  }

  isAudioMuted(id: string): boolean { return this.mutedAudioIds.has(id); }

  toggleAudioMute(id: string): void {
    if (!this.mutedAudioIds.delete(id)) this.mutedAudioIds.add(id);
    this.setVolume(id, this.volumeById.get(id) ?? 1);
  }

  private syncSceneAudio(): void {
    for (const id of this.sceneAudioIds) {
      if (this.sceneSources.has(id) && !this.mediaStreams.has(id)) continue;
      if (!this.mediaStreams.has(id)) this.disconnectAudioSource(id);
      this.sceneAudioIds.delete(id);
    }
    for (const node of this.sceneSources.values()) {
      if (this.mediaStreams.has(node.id)) continue;
      const stream = node.video.srcObject as MediaStream | null;
      if (this.audioSources.get(node.id)?.mediaStream !== stream) this.disconnectAudioSource(node.id);
      if (stream) {
        this.connectAudioSource(node.id, stream);
        this.sceneAudioIds.add(node.id);
      }
    }
  }

  getSceneVideos(): Array<{id: string; name: string}> {
    return [...this.sceneSources.values()].map(node => ({id: node.id, name: node.name}));
  }

  getSceneSlot(index: number): {id: string; name: string} | undefined {
    const id = this.sceneSlotIds[index];
    const node = id ? this.sceneSources.get(id) : undefined;
    return node ? {id: node.id, name: node.name} : undefined;
  }

  isSceneSourceActive(id: string): boolean {
    return this.nodes.get(id)?.active === true;
  }

  getPictureInPicture(): PictureInPicture | undefined {
    return this.pictureInPicture;
  }

  getSceneLayout(): Array<SceneNodeLayout & { id: string; videoId: string; name: string; active: boolean }> {
    const activeNodes = this.getDisplayedNodes();
    const fallbackTiles = this.getTileLayout(activeNodes.length, 1, 1);

    return activeNodes.map((node, index) => {
      const fallbackTile = fallbackTiles[index];

      return {
        id: node.id,
        videoId: node.videoId,
        name: node.name,
        active: this.sceneChoice ? true : node.active,
        x: node.x ?? fallbackTile.x,
        y: node.y ?? fallbackTile.y,
        width: node.width ?? fallbackTile.width,
        height: node.height ?? fallbackTile.height,
        zIndex: node.zIndex,
      };
    });
  }

  getMixedStream(fps = 30): MediaStream {
    if (this.canvas === undefined) {
      return new MediaStream();
    }
    this.releaseOutputTrack();
    const mixedStream = this.canvas.captureStream(0);
    this.canvasVideoTrack = mixedStream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
    if (this.canvasVideoTrack) {
      this.canvasVideoTrack.contentHint = 'motion';
    }
    this.startRenderTimer(fps);

    const mixedAudioStream = this.getMixedAudioStream();

    mixedAudioStream.getAudioTracks().forEach(track => {
      mixedStream.addTrack(track);
    });

    return mixedStream;
  }

  public resizeCanvas(containerWidth: number, containerHeight: number) {
    if (this.canvas === undefined) return;
    const targetAspect = 16 / 9;

    let width = containerWidth;
    let height = width / targetAspect;

    if (height > containerHeight) {
      height = containerHeight;
      width = height * targetAspect;
    }

    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
  }

  private startRenderTimer(fps = DEFAULT_FPS): void {
    this.stopRenderTimer();
    this.render();
    this.renderTimerId = window.setInterval(() => this.render(), 1000 / fps);
  }

  private stopRenderTimer(): void {
    if (this.renderTimerId === undefined) return;

    window.clearInterval(this.renderTimerId);
    this.renderTimerId = undefined;
  }

  private render(): void {
    if (!this.running) return;
    if (this.canvas === undefined) return;
    if (this.context === undefined) return;
    const ctx = this.context;

    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const activeNodes = this.getDisplayedNodes();

    if (activeNodes.length === 0) {
      this.drawNoVideoPlaceholder({x: 0, y: 0, width: this.canvas.width, height: this.canvas.height}, ctx);
      this.overlays.drawScoreboard(ctx, this.canvas.width, this.canvas.height);
      this.requestCanvasFrame();
      return;
    }

    const canvasWidth = this.canvas.width;
    const canvasHeight = this.canvas.height;
    const tiles = this.getTileLayout(activeNodes.length, canvasWidth, canvasHeight);

    activeNodes.forEach((node, index) => {
      this.drawNode(node, this.getNodeTile(node, tiles[index], canvasWidth, canvasHeight), ctx);
    });

    this.overlays.drawScoreboard(ctx, canvasWidth, canvasHeight);
    this.requestCanvasFrame();
  }

  private requestCanvasFrame(): void {
    this.canvasVideoTrack?.requestFrame();
  }

  private getActiveNodes(): SceneNode[] {
    return [...this.nodes.values()]
      .filter(node => node.active)
      .sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
      .slice(0, 4);
  }

  private getDisplayedNodes(): SceneNode[] {
    if (!this.sceneChoice) return this.getActiveNodes();
    if (this.sceneChoice.kind === 'video') {
      const node = this.findSceneNode(this.sceneChoice.videoId, this.sceneChoice.videoName);
      return node ? [{...node, x: 0, y: 0, width: 1, height: 1}] : [];
    }
    const preset = this.pictureInPicture;
    if (!preset || preset.mainId === preset.insetId) return [];
    const main = this.findSceneNode(preset.mainId, preset.mainName);
    const inset = this.findSceneNode(preset.insetId, preset.insetName);
    if (!main || !inset) return [];
    return [
      {...main, x: 0, y: 0, width: 1, height: 1, zIndex: 0},
      {...inset, x: preset.x, y: preset.y, width: preset.width, height: preset.height, zIndex: 1},
    ];
  }

  private findSceneNode(id: string, name?: string): SceneNode | undefined {
    if (/^slot-[0-3]$/.test(id)) {
      const videoId = this.sceneSlotIds[Number(id.slice(-1))];
      return videoId ? this.sceneSources.get(videoId) : undefined;
    }
    return this.sceneSources.get(id) ?? [...this.sceneSources.values()].find(node => name && node.name === name);
  }

  private getNodeTile(node: SceneNode, fallbackTile: Tile, width: number, height: number): Tile {
    if (
      node.x === undefined ||
      node.y === undefined ||
      node.width === undefined ||
      node.height === undefined
    ) {
      return fallbackTile;
    }

    return {
      x: node.x * width,
      y: node.y * height,
      width: node.width * width,
      height: node.height * height,
    };
  }

  private getTileLayout(count: number, w: number, h: number): Tile[] {
    if (count <= 0) return [];

    if (count === 1) {
      return [{x: 0, y: 0, width: w, height: h}];
    }

    if (count === 2) {
      return [
        {x: 0, y: 0, width: w / 2, height: h},
        {x: w / 2, y: 0, width: w / 2, height: h},
      ];
    }

    if (count === 3) {
      return [
        {x: 0, y: 0, width: w / 2, height: h / 2},
        {x: w / 2, y: 0, width: w / 2, height: h / 2},
        {x: 0, y: h / 2, width: w, height: h / 2},
      ];
    }

    return [
      {x: 0, y: 0, width: w / 2, height: h / 2},
      {x: w / 2, y: 0, width: w / 2, height: h / 2},
      {x: 0, y: h / 2, width: w / 2, height: h / 2},
      {x: w / 2, y: h / 2, width: w / 2, height: h / 2},
    ];
  }

  private drawNode(
    node: SceneNode,
    tile: Tile,
    ctx: CanvasRenderingContext2D,
  ): void {
    ctx.save();

    const cameraOff = node.cameraOff || node.video.classList.contains('camera-off');

    if (cameraOff) {
      this.drawMutedVideoPlaceholder(tile, ctx);
    } else if (!this.isVideoRenderable(node.video)) {
      this.drawNoVideoPlaceholder(tile, ctx);
    } else {
      this.drawVideoCover(node.video, tile, ctx);
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(tile.x, tile.y, tile.width, tile.height);

    this.drawNameLabel(node, tile, ctx);

    ctx.restore();
  }

  private isVideoRenderable(video: HTMLVideoElement): boolean {
    return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0;
  }

  private drawMutedVideoPlaceholder(
    tile: Tile,
    ctx: CanvasRenderingContext2D,
  ): void {
    this.drawPlaceholderImage(tile, ctx);
  }

  private drawNoVideoPlaceholder(
    tile: Tile,
    ctx: CanvasRenderingContext2D,
  ): void {
    const theme = document.documentElement.getAttribute('data-bs-theme') ?? 'light';
    if (!this.streamPlaceholder || this.streamPlaceholderTheme !== theme) {
      const style = getComputedStyle(document.body);
      const background = style.getPropertyValue('--bs-secondary-bg').trim()
        || (theme === 'dark' ? '#343a40' : '#e9ecef');
      const foreground = style.getPropertyValue('--bs-secondary-color').trim()
        || (theme === 'dark' ? '#adb5bd' : '#6c757d');
      this.streamPlaceholder = createStreamPlaceholder(this.canvas!.width, this.canvas!.height, this.logo, background, foreground);
      this.streamPlaceholderTheme = theme;
    }
    ctx.drawImage(this.streamPlaceholder, tile.x, tile.y, tile.width, tile.height);
  }

  private drawPlaceholderImage(
    tile: Tile,
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement | undefined = this.img,
    backgroundColor = 'rgba(60, 63, 86, 1)',
  ): void {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(tile.x, tile.y, tile.width, tile.height);

    if (image === undefined || !image.complete || !image.naturalWidth || !image.naturalHeight) {
      return;
    }

    const maxWidth = tile.width * 0.35;
    const maxHeight = tile.height * 0.35;
    const imageAspect = image.naturalWidth / image.naturalHeight;

    let width = maxWidth;
    let height = width / imageAspect;

    if (height > maxHeight) {
      height = maxHeight;
      width = height * imageAspect;
    }

    const x = tile.x + (tile.width - width) / 2;
    const y = tile.y + (tile.height - height) / 2;

    ctx.drawImage(image, x, y, width, height);
  }

  private getPrimaryColor(): string {
    const primary = getComputedStyle(document.body).getPropertyValue('--md-sys-color-primary').trim();
    return primary || '#262a42';
  }

  private drawVideoCover(
    video: HTMLVideoElement,
    tile: Tile,
    ctx: CanvasRenderingContext2D,
  ): void {
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;

    if (!sourceWidth || !sourceHeight) {
      ctx.drawImage(video, tile.x, tile.y, tile.width, tile.height);
      return;
    }

    const sourceAspect = sourceWidth / sourceHeight;
    const tileAspect = tile.width / tile.height;

    let sx = 0;
    let sy = 0;
    let sWidth = sourceWidth;
    let sHeight = sourceHeight;

    if (sourceAspect > tileAspect) {
      sWidth = sourceHeight * tileAspect;
      sx = (sourceWidth - sWidth) / 2;
    } else {
      sHeight = sourceWidth / tileAspect;
      sy = (sourceHeight - sHeight) / 2;
    }

    ctx.drawImage(
      video,
      sx,
      sy,
      sWidth,
      sHeight,
      tile.x,
      tile.y,
      tile.width,
      tile.height,
    );
  }

  private drawNameLabel(
    node: SceneNode,
    tile: Tile,
    ctx: CanvasRenderingContext2D,
  ): void {
    this.overlays.drawNameplate(node.name, tile, ctx, () => this.requestCanvasFrame());
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
  }

  private getMixedAudioStream(): MediaStream {
    if (this.audioContext === undefined) {
      this.audioContext = this.getAudioContext();
    }

    if (this.audioDestination === undefined) {
      this.audioDestination = this.audioContext.createMediaStreamDestination();
      this.streamMaster = this.audioContext.createGain();
      this.streamMaster.gain.value = this.streamOutput;
      this.streamMaster.connect(this.audioDestination);
      this.monitorMaster = this.audioContext.createGain();
      this.streamMonitor = this.audioContext.createGain();
      this.streamMonitor.gain.value = this.listeningTo === 'livestream' ? this.monitorOutput : 0;
      this.streamMaster.connect(this.streamMonitor);
      this.streamMonitor.connect(this.monitorMaster);
      this.monitorMaster.connect(this.audioContext.destination);
      this.connectSilentAudioSource();
    }

    this.mediaStreams.forEach((stream, id) => this.connectAudioSource(id, stream));
    this.syncSceneAudio();

    return this.audioDestination.stream;
  }

  private connectAudioSource(id: string, stream: MediaStream): void {
    if (stream.getAudioTracks().length === 0) return;
    if (this.audioContext === undefined || this.audioDestination === undefined) return;
    if (this.audioSources.has(id)) return;

    const source = this.audioContext.createMediaStreamSource(stream);
    const gain = this.audioContext.createGain();
    gain.gain.value = this.mutedAudioIds.has(id) ? 0 : (this.volumeById.get(id) ?? 1);

    source.connect(gain);
    gain.connect(this.streamMaster!);
    const monitor = this.audioContext.createGain();
    monitor.gain.value = this.listeningTo === id ? this.monitorVolumes.get(id) ?? 1 : 0;
    source.connect(monitor);
    monitor.connect(this.monitorMaster!);
    this.monitorGains.set(id, monitor);

    this.audioSources.set(id, source);
    this.audioGains.set(id, gain);
  }

  private connectSilentAudioSource(): void {
    if (this.audioContext === undefined || this.audioDestination === undefined) return;
    if (this.silentAudioSource !== undefined) return;

    const gain = this.audioContext.createGain();
    gain.gain.value = 0;
    gain.connect(this.audioDestination);

    const source = this.audioContext.createConstantSource();
    source.offset.value = 0;
    source.connect(gain);
    source.start();

    this.silentAudioGain = gain;
    this.silentAudioSource = source;
  }

  private disconnectAudioSource(id: string): void {
    const source = this.audioSources.get(id);
    if (source === undefined) return;

    source.disconnect();
    this.audioSources.delete(id);

    this.audioGains.get(id)?.disconnect();
    this.audioGains.delete(id);
    this.monitorGains.get(id)?.disconnect();
    this.monitorGains.delete(id);
  }

  private getAudioContext(): AudioContext {
    const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
    return new AudioContextCtor();
  }

  private releaseAudio(): void {
    for (const id of this.captureSources.keys()) this.removeAudioInput(id);
    this.monitorGains.forEach(gain => gain.disconnect());
    this.monitorGains.clear();
    this.monitorMaster?.disconnect();
    this.streamMaster?.disconnect();
    this.monitorMaster = this.streamMaster = undefined;
    this.streamMonitor?.disconnect();
    this.streamMonitor = undefined;
    this.monitorVolumes.clear();
    this.listeningTo = 'livestream';
    this.audioSources.forEach(source => source.disconnect());
    this.audioSources.clear();
    this.audioGains.forEach(gain => gain.disconnect());
    this.audioGains.clear();
    this.volumeById.clear();
    this.mutedAudioIds.clear();

    this.silentAudioSource?.stop();
    this.silentAudioSource?.disconnect();
    this.silentAudioSource = undefined;

    this.silentAudioGain?.disconnect();
    this.silentAudioGain = undefined;

    this.audioDestination?.disconnect();
    this.audioDestination = undefined;

    this.audioContext?.close();
    this.audioContext = undefined;
  }
}
