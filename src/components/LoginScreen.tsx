import React, { useEffect, useState } from 'react';
import type { AuthMethodInfo, AuthStatusResponse } from '../types/acp';
import { PaneLock } from './AmbientFx';
import { BlossomSpinner, DecodeText, TerminalShimmerText } from './TerminalWidgets';

const ASCII_AGY_LOGIN = [
  ' █████╗  ██████╗ ██╗   ██╗',
  '██╔══██╗██╔════╝ ╚██╗ ██╔╝',
  '███████║██║  ███╗ ╚████╔╝ ',
  '██╔══██║██║   ██║  ╚██╔╝  ',
  '██║  ██║╚██████╔╝   ██║   ',
  '╚═╝  ╚═╝ ╚═════╝    ╚═╝   ',
].join('\n');

const FALLBACK_METHODS: AuthMethodInfo[] = [
  {
    id: 'oauth-personal',
    name: 'Log in with Google',
    description: 'Sign in with your Google account via browser OAuth',
  },
  {
    id: 'oauth-business',
    name: 'Log in with Gemini Enterprise',
    description: 'Sign in with a Gemini Enterprise organization account',
  },
  {
    id: 'gemini-api-key',
    name: 'Gemini API key',
    description: 'Authenticate using a Gemini Developer API key',
  },
  {
    id: 'agent-platform',
    name: 'Gemini Enterprise Agent Platform',
    description: 'Use Vertex AI Application Default Credentials',
  },
];

interface LoginScreenProps {
  status: AuthStatusResponse | null;
  checking: boolean;
  previewOnly?: boolean;
  onAuthenticated: () => void;
  onRecheck: () => Promise<void>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  status,
  checking,
  previewOnly = false,
  onAuthenticated,
  onRecheck,
}) => {
  const methods =
    status?.authMethods && status.authMethods.length > 0 ? status.authMethods : FALLBACK_METHODS;

  const [selectedId, setSelectedId] = useState<string>(methods[0]?.id || 'oauth-personal');
  const [apiKey, setApiKey] = useState('');
  const [busyMethod, setBusyMethod] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [headerTick, setHeaderTick] = useState(0);

  useEffect(() => {
    setHeaderTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (methods.length > 0 && !methods.some((m) => m.id === selectedId)) {
      setSelectedId(methods[0].id);
    }
  }, [methods, selectedId]);

  const handleLogin = async (methodId: string) => {
    if (busyMethod || status?.cliMissing) return;
    if (previewOnly) {
      onAuthenticated();
      return;
    }
    if (methodId === 'gemini-api-key' && !apiKey.trim()) {
      setSelectedId('gemini-api-key');
      setErrorMsg('Enter your GEMINI_API_KEY below, then press Enter.');
      return;
    }

    setBusyMethod(methodId);
    setErrorMsg(null);
    try {
      const login = fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          methodId,
          apiKey: methodId === 'gemini-api-key' ? apiKey.trim() : undefined,
        }),
      });
      if (methodId === 'gemini-api-key') setApiKey('');
      const res = await login;
      let data: (AuthStatusResponse & { error?: string }) | null = null;
      try {
        data = (await res.json()) as AuthStatusResponse & { error?: string };
      } catch {
        data = null;
      }
      if (res.ok && data?.authenticated) {
        onAuthenticated();
      } else {
        setErrorMsg(
          data?.reason ||
            data?.error ||
            (!res.ok
              ? `Authentication failed (HTTP ${res.status}).`
              : 'Authentication did not complete. Please try again.')
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach local Antigravity bridge.');
    } finally {
      setBusyMethod(null);
    }
  };

  // Number keys 1..4 select & trigger method when not typing in API key input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (busyMethod || status?.cliMissing) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < methods.length && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        const m = methods[idx];
        setSelectedId(m.id);
        if (m.id !== 'gemini-api-key') {
          void handleLogin(m.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [methods, busyMethod, apiKey, previewOnly, status?.cliMissing]);

  const versionText = status?.agentInfo?.version
    ? `agy acp v${status.agentInfo.version}`
    : 'agy acp · local';

  return (
    <div className="login-screen" role="main" aria-label="Antigravity Sign In">
      <div className="login-box tty-popup">
        <PaneLock />

        <div className="login-head">
          <pre className="ascii-logo-block login-logo" aria-hidden="true">
            {ASCII_AGY_LOGIN}
          </pre>
          <div className="login-meta">
            <div className="login-kicker">
              <DecodeText text="ANTIGRAVITY · AUTH GATE" trigger={headerTick} />
            </div>
            <div className="login-sub">{versionText}</div>
            <div className="login-status-line">
              {checking ? (
                <>
                  <BlossomSpinner />
                  <TerminalShimmerText text="Checking existing session…" />
                </>
              ) : status?.cliMissing ? (
                <span style={{ color: 'var(--ansi-red)' }}>
                  agy CLI not found in PATH — install Antigravity CLI first
                </span>
              ) : (
                <span style={{ color: 'var(--fg-secondary)' }}>
                  Not signed in · choose an official sign-in method
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="login-methods" role="list">
          {methods.map((m, idx) => {
            const isSelected = selectedId === m.id;
            const isBusy = busyMethod === m.id;
            return (
              <div key={m.id} className="login-method-wrap" role="listitem">
                <button
                  type="button"
                  className="login-method-btn"
                  data-selected={isSelected}
                  disabled={Boolean(busyMethod) || Boolean(status?.cliMissing)}
                  onClick={() => {
                    setSelectedId(m.id);
                    if (m.id !== 'gemini-api-key') {
                      void handleLogin(m.id);
                    }
                  }}
                >
                  <span className="login-method-idx">[{String(idx + 1).padStart(2, '0')}]</span>
                  <span className="login-method-body">
                    <span className="login-method-name">
                      {isSelected ? '❯ ' : '  '}
                      {m.name}
                    </span>
                    {m.description && <span className="login-method-desc">{m.description}</span>}
                  </span>
                  <span className="login-method-tail">
                    {isBusy ? <BlossomSpinner /> : idx === 0 ? '[recommended]' : '[↵]'}
                  </span>
                </button>

                {m.id === 'gemini-api-key' && isSelected && (
                  <form
                    className="login-key-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleLogin('gemini-api-key');
                    }}
                  >
                    <span className="login-key-label">GEMINI_API_KEY</span>
                    <input
                      type="password"
                      className="settings-input"
                      value={apiKey}
                      disabled={Boolean(busyMethod) || Boolean(status?.cliMissing)}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="AIza…"
                      aria-label="Gemini API key"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="settings-seg-btn"
                      data-active="true"
                      disabled={Boolean(busyMethod) || Boolean(status?.cliMissing)}
                    >
                      sign in
                    </button>
                  </form>
                )}
              </div>
            );
          })}
        </div>

        {busyMethod && (
          <div className="login-feedback">
            <BlossomSpinner />
            <TerminalShimmerText
              text={
                busyMethod === 'gemini-api-key'
                  ? 'Verifying Gemini API key…'
                  : 'Waiting for authentication in browser…'
              }
            />
          </div>
        )}

        {errorMsg && <div className="login-error">[err] {errorMsg}</div>}

        <div className="login-foot">
          <span className="login-foot-hint">keys 1–{methods.length} to sign in</span>
          <div className="login-foot-actions">
            <button
              type="button"
              className="quiet-link"
              disabled={checking || Boolean(busyMethod)}
              onClick={() => void onRecheck()}
            >
              [↻ re-check]
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
