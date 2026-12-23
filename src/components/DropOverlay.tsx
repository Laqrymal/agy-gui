import React from 'react';
import { usePresence } from '../hooks/usePresence';
import { useI18n } from '../i18n';

export const DropOverlay: React.FC<{ visible: boolean }> = ({ visible }) => {
  const { mounted, phase } = usePresence(visible, 120, 145);
  const { tr } = useI18n();
  if (!mounted) return null;

  return (
    <div className="drop-overlay" data-presence={phase} aria-hidden="true">
      <div className="drop-reticle-frame" data-presence={phase}>
        <span className="drop-reticle-crosshair tl">+</span>
        <span className="drop-reticle-crosshair tr">+</span>
        <span className="drop-reticle-crosshair bl">+</span>
        <span className="drop-reticle-crosshair br">+</span>
        <div style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.08em' }}>
          {tr('── [ STDIN :: ATTACH BUFFER ] ──', '── [ STDIN :: 附加文件缓冲区 ] ──')}
        </div>
        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fg-primary)' }}>
          {tr('DROP IMAGE OR SOURCE FILE INTO PROMPT', '松开以将图片或源文件附加到输入框')}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
          PNG · JPG · WEBP · TEX · PY · TS · MD · JSON
        </div>
      </div>
    </div>
  );
};
