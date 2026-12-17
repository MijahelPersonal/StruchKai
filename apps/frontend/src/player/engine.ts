import Hls from 'hls.js';
export class MediaEngine {
  private hls: Hls | null = null;
  constructor(
    readonly video: HTMLVideoElement,
    readonly changed: () => void,
    readonly error: (message: string) => void,
  ) {}
  load(url: string, format: string) {
    this.destroy();
    if (
      !url.startsWith('blob:') &&
      !(
        format === 'mp4' &&
        /^struchkai-media:\/\/catalog\/[0-9a-f-]{36}$/.test(url)
      )
    )
      throw new Error('Origen de reproducción no autorizado');
    if (format === 'hls' && Hls.isSupported()) {
      const hls = (this.hls = new Hls({
        enableWorker: true,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        manifestLoadPolicy: {
          default: {
            maxTimeToFirstByteMs: 8000,
            maxLoadTimeMs: 15000,
            timeoutRetry: {
              maxNumRetry: 1,
              retryDelayMs: 500,
              maxRetryDelayMs: 2000,
            },
            errorRetry: {
              maxNumRetry: 1,
              retryDelayMs: 500,
              maxRetryDelayMs: 2000,
            },
          },
        },
      }));
      hls.on(Hls.Events.MANIFEST_PARSED, this.changed);
      hls.on(Hls.Events.LEVEL_SWITCHED, this.changed);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) this.error('No se pudo reproducir HLS: ' + data.type);
      });
      hls.attachMedia(this.video);
      hls.loadSource(url);
    } else {
      if (
        format === 'hls' &&
        !this.video.canPlayType('application/vnd.apple.mpegurl')
      )
        throw new Error('HLS no compatible');
      this.video.src = url;
    }
  }
  qualities() {
    return (
      this.hls?.levels.map((level, index) => ({
        index,
        label: level.height
          ? level.height + 'p'
          : Math.round(level.bitrate / 1000) + ' kbps',
      })) ?? []
    );
  }
  quality(index: number) {
    if (this.hls) this.hls.nextLevel = index;
  }
  audio() {
    return (
      this.hls?.audioTracks.map((track, index) => ({
        index,
        label: track.name || track.lang || 'Audio ' + (index + 1),
      })) ?? []
    );
  }
  setAudio(index: number) {
    if (this.hls) this.hls.audioTrack = index;
  }
  destroy() {
    this.video.pause();
    this.hls?.destroy();
    this.hls = null;
    this.video.removeAttribute('src');
    this.video.load();
  }
}
