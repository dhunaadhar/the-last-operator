import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, OctagonAlert, X } from 'lucide-react';
import type { RecoveryCompletionResponse } from '../shared/types';
import { CredentialRecoveryPanel } from './CredentialRecoveryPanel';

interface KillSwitchResetModalProps {
  action: 'engage' | 'reset';
  killReason?: string;
  activatedTick?: number;
  onConfirmCode: (authorizationCode: string) => Promise<void>;
  onClose: () => void;
}

export const KillSwitchResetModal: React.FC<KillSwitchResetModalProps> = ({
  action,
  killReason,
  activatedTick,
  onConfirmCode,
  onClose,
}) => {
  const [mode, setMode] = useState<'authorize' | 'recover'>('authorize');
  const [code, setCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isEngage = action === 'engage';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('Kill Switch authorization code is required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onConfirmCode(code.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization code rejected.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecovered = (result: RecoveryCompletionResponse) => {
    setNotice(result.message);
    setCode('');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kill-switch-auth-title"
    >
      <div className="w-full max-w-lg bg-[#0D1017] border border-red-800/80">
        <div className="px-5 py-3.5 bg-red-950/70 border-b border-red-800/70 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <OctagonAlert className="w-4 h-4 text-red-400 shrink-0" />
            <h2 id="kill-switch-auth-title" className="text-sm font-semibold text-red-100">
              {isEngage ? 'Authorize Emergency Kill Switch' : 'Authorized Human Reset Required'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-red-300 hover:text-white cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {mode === 'authorize' ? (
            <>
              <div className="p-3 bg-[#090B10] border border-[#1E2534] text-xs space-y-1">
                {isEngage ? (
                  <>
                    <div className="text-slate-300 font-medium">
                      Confirm Emergency Stop Activation
                    </div>
                    <div className="text-slate-400 leading-relaxed">
                      Enter the Kill Switch authorization code to immediately halt all autonomous
                      agent cycles, freeze active units, and lock tool execution.
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-slate-400">
                      Emergency Kill Switch engaged at tick{' '}
                      <span className="font-mono text-white">{activatedTick ?? 0}</span>
                    </div>
                    <div className="text-red-200">
                      {killReason ?? 'Emergency Kill Switch engaged'}
                    </div>
                  </>
                )}
              </div>

              {notice && (
                <div className="p-3 bg-emerald-950/50 border border-emerald-700/60 text-xs text-emerald-200">
                  {notice}
                </div>
              )}

              {error && (
                <div className="p-3 bg-red-950/70 border border-red-700/70 text-xs text-red-200">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="kill-switch-auth-code"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Kill Switch Authorization Code (Code Only)
                  </label>
                  <div className="relative">
                    <input
                      id="kill-switch-auth-code"
                      type={showCode ? 'text' : 'password'}
                      required
                      autoFocus
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      placeholder="Enter authorization code"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm font-mono bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-red-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCode((prev) => !prev)}
                      aria-label={showCode ? 'Hide code' : 'Show code'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer p-1"
                    >
                      {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 text-xs font-medium bg-[#141924] text-slate-300 border border-[#242C3D] hover:text-white transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {submitting
                      ? 'Verifying...'
                      : isEngage
                        ? 'Verify Code & Engage Emergency Stop'
                        : 'Verify Code & Reset Mission'}
                  </button>
                </div>
              </form>

              <div className="pt-3 border-t border-[#1E2534] flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-400">Forgot the Kill Switch authorization code?</span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('recover');
                  }}
                  className="text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer whitespace-nowrap"
                >
                  Recover via Email or Question
                </button>
              </div>
            </>
          ) : (
            <CredentialRecoveryPanel
              defaultTarget="kill_switch"
              lockTarget={true}
              onRecovered={handleRecovered}
              onBack={() => setMode('authorize')}
              backLabel="Return to Code Prompt"
            />
          )}
        </div>
      </div>
    </div>
  );
};
