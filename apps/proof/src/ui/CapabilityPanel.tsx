import type { CapabilityReport } from '../lib/capabilities';

const verdictLabel: Record<CapabilityReport['verdict'], string> = {
  full: 'Full support',
  partial: 'Partial',
  fallback: 'Fallback only',
  unsupported: 'Unsupported',
};

const verdictClass: Record<CapabilityReport['verdict'], string> = {
  full: 'good',
  partial: 'warn',
  fallback: 'warn',
  unsupported: 'bad',
};

function formatBytes(bytes: number): string {
  if (!bytes) return '0';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function CapabilityPanel({ report }: { report: CapabilityReport }) {
  const supportedVideo = report.videoCodecs.filter((codec) => codec.supported);
  const supportedAudio = report.audioCodecs.filter((codec) => codec.supported);

  return (
    <section className="card">
      <h2>
        Browser capability
        <span className={`badge ${verdictClass[report.verdict]}`}>{verdictLabel[report.verdict]}</span>
      </h2>
      <p className="sub" style={{ marginBottom: 8 }}>
        {report.browserGuess} · {report.verdictDetail}
      </p>

      <div className="field">
        <span className="k">WebCodecs encoder</span>
        <span className="v">{report.webCodecsPresent ? 'present' : 'absent'}</span>
      </div>
      <div className="field">
        <span className="k">WebGL2 in worker</span>
        <span className="v">
          {report.worker.webgl2 ? 'yes' : 'no'}
          {report.worker.maxTextureSize ? ` · max tex ${report.worker.maxTextureSize}` : ''}
        </span>
      </div>
      <div className="field">
        <span className="k">GPU</span>
        <span className="v">{report.worker.renderer || report.mainThreadRenderer || 'undisclosed'}</span>
      </div>
      <div className="field">
        <span className="k">Video codecs</span>
        <span className="v">{supportedVideo.map((c) => c.codec).join(', ') || 'none'}</span>
      </div>
      <div className="field">
        <span className="k">Audio codecs</span>
        <span className="v">{supportedAudio.map((c) => c.codec).join(', ') || 'none'}</span>
      </div>
      <div className="field">
        <span className="k">MediaRecorder fallback</span>
        <span className="v">{report.mediaRecorderMimeTypes.length > 0 ? `${report.mediaRecorderMimeTypes.length} mime types` : 'none'}</span>
      </div>
      <div className="field">
        <span className="k">Storage quota</span>
        <span className="v">
          {formatBytes(report.storage.quota)} {report.storage.persisted ? '(persistent)' : '(best-effort)'}
        </span>
      </div>

      <div className="chips" style={{ marginTop: 10 }}>
        <span className={`chip ${report.wakeLock ? 'ok' : 'no'}`}>wake lock</span>
        <span className={`chip ${report.webLocks ? 'ok' : 'no'}`}>web locks</span>
        <span className={`chip ${report.indexedDb ? 'ok' : 'no'}`}>indexeddb</span>
        <span className={`chip ${report.videoFrameFromCanvas ? 'ok' : 'no'}`}>VideoFrame(canvas)</span>
        <span className={`chip ${report.webgpu.present ? 'ok' : 'no'}`}>webgpu</span>
        <span className={`chip ${report.isSecureContext ? 'ok' : 'no'}`}>secure context</span>
      </div>

      <details>
        <summary>All codec probes</summary>
        <div className="chips" style={{ marginTop: 6 }}>
          {report.videoCodecs.map((codec) => (
            <span key={codec.codec} className={`chip ${codec.supported ? 'ok' : 'no'}`}>
              {codec.codec}
            </span>
          ))}
          {report.audioCodecs.map((codec) => (
            <span key={codec.codec} className={`chip ${codec.supported ? 'ok' : 'no'}`}>
              {codec.codec}
            </span>
          ))}
        </div>
        <div className="field">
          <span className="k">Device memory</span>
          <span className="v">{report.deviceMemoryGb ? `${report.deviceMemoryGb} GB` : 'not reported'}</span>
        </div>
        <div className="field">
          <span className="k">CPU threads</span>
          <span className="v">{report.hardwareConcurrency ?? 'not reported'}</span>
        </div>
        <div className="field">
          <span className="k">Cross-origin isolated</span>
          <span className="v">{report.crossOriginIsolated ? 'yes' : 'no'}</span>
        </div>
        <div className="field">
          <span className="k">MediaRecorder types</span>
          <span className="v">{report.mediaRecorderMimeTypes.join(', ') || 'none'}</span>
        </div>
        <div className="field">
          <span className="k">User agent</span>
          <span className="v" style={{ fontSize: '0.68rem' }}>
            {report.userAgent}
          </span>
        </div>
      </details>
    </section>
  );
}
