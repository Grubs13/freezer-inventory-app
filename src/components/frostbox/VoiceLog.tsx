'use client';

import { useEffect, useState } from 'react';
import { voiceLog } from './useSpeech';

/** Shows what the speech engine reported during this app session, so a person can copy it into a bug report. */
export function VoiceLog() {
  const [lines, setLines] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => setLines(voiceLog()), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
    } catch {}
  }

  return (
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <p className="t-caption muted">
        What the microphone reported since the app was opened. If voice stops picking you up, use it a few times, come back here and copy this.
      </p>
      {lines.length ? (
        <pre className="t-caption" style={{ margin: 0, padding: 'var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--surface-sunken)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 320, overflow: 'auto' }}>
          {lines.join('\n')}
        </pre>
      ) : (
        <p className="t-caption muted">Nothing yet. Use voice first.</p>
      )}
      <div className="row">
        <button type="button" className="fb-btn fb-btn--secondary fb-btn--sm" onClick={copy} disabled={!lines.length}>{copied ? 'Copied' : 'Copy voice log'}</button>
        <button type="button" className="fb-btn fb-btn--ghost fb-btn--sm" onClick={() => setLines(voiceLog())}>Refresh</button>
      </div>
    </div>
  );
}
