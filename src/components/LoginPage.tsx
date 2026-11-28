import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldAlert, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import type { AuthSessionInfo, RecoveryCompletionResponse } from '../shared/types';
import { CredentialRecoveryPanel } from './CredentialRecoveryPanel';

interface LoginPageProps {
  onAuthenticated: (session: AuthSessionInfo) => void;
  sessionNotice?: string | null;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#080B12] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all';

export const LoginPage: React.FC<LoginPageProps> = ({ onAuthenticated, sessionNotice }) => {
  const [view, setView] = useState<'loading' | 'setup' | 'login' | 'recovery'>('loading');

  // Login form state
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // First-Run Operator Setup state (used only when no env/persisted credentials exist yet)
  const [setupLoginId, setSetupLoginId] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');
  const [setupKillCode, setSetupKillCode] = useState('');
  const [setupRecoveryEmail, setSetupRecoveryEmail] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoBanner, setInfoBanner] = useState<string | null>(sessionNotice ?? null);

  useEffect(() => {
    let active = true;
    api
      .getAuthStatus()
      .then((status) => {
        if (!active) return;
        setView(status.needsSetup ? 'setup' : 'login');
      })
      .catch(() => {
        if (!active) return;
        setView('login');
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoBanner(null);
    setSubmitting(true);
    try {
      const session = await api.login(loginId.trim(), password);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoBanner(null);

    if (setupLoginId.trim().length < 2) {
      setError('Operator Login ID must be at least 2 characters.');
      return;
    }
    if (setupPassword.length < 6) {
      setError('Operator Password must be at least 6 characters.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (setupKillCode.trim().length < 4) {
      setError('Kill Switch Authorization Code must be at least 4 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const session = await api.claimInitialSetup({
        loginId: setupLoginId.trim(),
        password: setupPassword,
        killSwitchCode: setupKillCode.trim(),
        recoveryEmail: setupRecoveryEmail.trim() || undefined,
      });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete initial setup.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecovered = (result: RecoveryCompletionResponse) => {
    if (result.target === 'login') {
      setLoginId(result.recoveredLoginId);
      setPassword('');
      setInfoBanner(result.message);
    } else {
      setInfoBanner(result.message);
    }
  };

  return (
    <div
      className="min-h-screen w-screen bg-[#070A10] text-slate-100 flex items-center justify-center p-6 relative overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 70% 50% at 50% 0%, rgba(34, 211, 238, 0.08), transparent 65%), radial-gradient(ellipse 50% 45% at 85% 95%, rgba(56, 189, 248, 0.05), transparent 60%)',
      }}
    >
      <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-12 rounded-xl overflow-hidden border border-white/[0.08] bg-[#0C1018] shadow-2xl shadow-black/60">
        {/* Left: Command System Identity & Security Posture */}
        <div className="lg:col-span-5 p-8 border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col justify-between gap-8 bg-[#090D15]">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <svg viewBox="0 0 28 28" className="w-8 h-8 shrink-0" aria-hidden="true">
                <rect
                  x="1"
                  y="1"
                  width="26"
                  height="26"
                  rx="6"
                  fill="#0F172A"
                  stroke="#22D3EE"
                  strokeOpacity="0.5"
                  strokeWidth="1.25"
                />
                <path
                  d="M7.5 9.5h13M14 9.5v9.5M9.5 19h9"
                  stroke="#22D3EE"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
              <div>
                <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-cyan-400">
                  Vesper Crisis Command
                </div>
                <h1 className="text-xl font-semibold tracking-tight text-white leading-tight">
                  The Last Operator
                </h1>
              </div>
            </div>

            <p className="text-xs font-medium text-slate-300 pt-1">
              When the plan fails, the mission doesn&apos;t.
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Restricted autonomous crisis-response command console. Operator authorization is
              enforced on all telemetry streams, mission controls, benchmark runners, and emergency
              override operations.
            </p>
          </div>

          <div className="space-y-3 pt-5 border-t border-white/[0.07] text-xs">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">
              Active Access Safeguards
            </div>
            <ul className="space-y-2.5 text-slate-300">
              <li className="flex items-start gap-2.5">
                <span className="text-cyan-400 font-mono text-[11px] mt-0.5 tabular-nums">01</span>
                <span className="leading-relaxed">
                  Server-verified operator credentials with salted scrypt hashing.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-cyan-400 font-mono text-[11px] mt-0.5 tabular-nums">02</span>
                <span className="leading-relaxed">
                  Code-only authorization required to both engage and reset the Emergency Stop.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-cyan-400 font-mono text-[11px] mt-0.5 tabular-nums">03</span>
                <span className="leading-relaxed">
                  Dual-channel recovery via associated email and operator-chosen security questions.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="text-cyan-400 font-mono text-[11px] mt-0.5 tabular-nums">04</span>
                <span className="leading-relaxed">
                  All login, reset, and recovery events recorded in the SHA-256 audit log.
                </span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right: First-Run Setup, Sign-In Form, or Login Recovery Panel */}
        <div className="lg:col-span-7 p-8 sm:p-9 flex flex-col justify-center">
          {view === 'loading' ? (
            <div className="py-12 text-center text-xs font-mono text-slate-400">
              Checking Command Center authorization posture...
            </div>
          ) : view === 'setup' ? (
            <div className="space-y-5">
              <div>
                <div className="flex items-center gap-2 text-slate-300">
                  <UserPlus className="w-4 h-4 text-cyan-400" />
                  <h2 className="text-base font-semibold text-white">First-Run Operator Setup</h2>
                </div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  No hardcoded credentials are shipped. Claim initial operator credentials and a
                  Kill Switch code now (this setup locks permanently once claimed).
                </p>
              </div>

              {error && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="setup-login-id"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Operator Login ID
                  </label>
                  <input
                    id="setup-login-id"
                    type="text"
                    required
                    value={setupLoginId}
                    onChange={(e) => setSetupLoginId(e.target.value)}
                    placeholder="Choose your Login ID (e.g. commander)"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="setup-password"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Password (min 6 chars)
                    </label>
                    <input
                      id="setup-password"
                      type="password"
                      required
                      minLength={6}
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="Set operator password"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-confirm-password"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Confirm Password
                    </label>
                    <input
                      id="setup-confirm-password"
                      type="password"
                      required
                      minLength={6}
                      value={setupConfirmPassword}
                      onChange={(e) => setSetupConfirmPassword(e.target.value)}
                      placeholder="Confirm password"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="setup-kill-code"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Kill Switch Code (min 4 chars)
                    </label>
                    <input
                      id="setup-kill-code"
                      type="password"
                      required
                      minLength={4}
                      value={setupKillCode}
                      onChange={(e) => setSetupKillCode(e.target.value)}
                      placeholder="Code to engage/reset stop"
                      className={`${INPUT_CLASS} font-mono`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-recovery-email"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Recovery Email (optional)
                    </label>
                    <input
                      id="setup-recovery-email"
                      type="email"
                      value={setupRecoveryEmail}
                      onChange={(e) => setSetupRecoveryEmail(e.target.value)}
                      placeholder="operator@domain.com"
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer shadow-sm shadow-cyan-500/20"
                >
                  {submitting ? 'Initializing Credentials...' : 'Initialize & Enter Command Center'}
                </button>
              </form>
            </div>
          ) : view === 'login' ? (
            <div className="space-y-5">
              <div>
                <div className="flex items-center gap-2 text-slate-300">
                  <Lock className="w-4 h-4 text-cyan-400" />
                  <h2 className="text-base font-semibold text-white">Operator Authorization</h2>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Sign in with authorized operator credentials to access mission controls.
                </p>
              </div>

              {infoBanner && (
                <div className="p-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-200">
                  {infoBanner}
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="operator-login-id"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Login ID
                  </label>
                  <input
                    id="operator-login-id"
                    type="text"
                    required
                    autoComplete="username"
                    value={loginId}
                    onChange={(e) => setLoginId(e.target.value)}
                    placeholder="Enter operator Login ID"
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label
                    htmlFor="operator-password"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="operator-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter authorization password"
                      className={`${INPUT_CLASS} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer p-1 rounded"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer shadow-sm shadow-cyan-500/20"
                >
                  {submitting ? 'Verifying Credentials...' : 'Sign In to Command Center'}
                </button>
              </form>

              <div className="pt-4 border-t border-white/[0.07] flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-400">Forgot Login ID or Password?</span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView('recovery');
                  }}
                  className="text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer whitespace-nowrap transition-colors"
                >
                  Recover Login Access
                </button>
              </div>
            </div>
          ) : (
            <CredentialRecoveryPanel
              defaultTarget="login"
              lockTarget
              onRecovered={handleRecovered}
              onBack={() => setView('login')}
              backLabel="Back to Sign In"
            />
          )}
        </div>
      </div>
    </div>
  );
};
