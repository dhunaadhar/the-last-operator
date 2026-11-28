import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, ShieldAlert, UserPlus } from 'lucide-react';
import { api } from '../services/api';
import type { AuthSessionInfo, RecoveryCompletionResponse } from '../shared/types';
import { CredentialRecoveryPanel } from './CredentialRecoveryPanel';

interface LoginPageProps {
  onAuthenticated: (session: AuthSessionInfo) => void;
  sessionNotice?: string | null;
}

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
    <div className="min-h-screen w-screen bg-[#090B10] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 border border-[#1E2534] bg-[#0D1017]">
        {/* Left: Command System Identity & Security Posture */}
        <div className="lg:col-span-5 p-8 border-b lg:border-b-0 lg:border-r border-[#1E2534] flex flex-col justify-between gap-8 bg-[#0B0E14]">
          <div className="space-y-4">
            <div className="text-xs font-mono text-cyan-400 tracking-widest">
              VESPER CRISIS COMMAND
            </div>
            <h1 className="text-2xl font-bold tracking-[0.04em] text-white leading-tight">
              THE LAST OPERATOR
            </h1>
            <p className="text-xs font-mono text-slate-400 tracking-wide">
              WHEN THE PLAN FAILS, THE MISSION DOESN&apos;T.
            </p>
            <p className="text-xs text-slate-300 leading-relaxed pt-2">
              Restricted autonomous crisis-response command console. Operator authorization is
              enforced on all telemetry streams, mission controls, benchmark runners, and emergency
              override operations.
            </p>
          </div>

          <div className="space-y-3 pt-4 border-t border-[#1E2534] text-xs">
            <div className="text-[11px] font-mono text-slate-400">ACTIVE ACCESS SAFEGUARDS</div>
            <ul className="space-y-2 text-slate-300">
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-mono">01.</span>
                <span>Server-verified operator credentials with salted scrypt hashing.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-mono">02.</span>
                <span>Code-only authorization required to both engage and reset the Emergency Kill Switch.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-mono">03.</span>
                <span>Dual-channel recovery via associated email and operator-chosen security questions.</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-mono">04.</span>
                <span>All login, reset, and recovery events recorded in the SHA-256 audit log.</span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right: First-Run Setup, Sign-In Form, or Login Recovery Panel */}
        <div className="lg:col-span-7 p-8 flex flex-col justify-center">
          {view === 'loading' ? (
            <div className="py-12 text-center text-xs font-mono text-slate-400">
              Checking Command Center authorization posture...
            </div>
          ) : view === 'setup' ? (
            <div className="space-y-4">
              <div>
                <div className="flex items-center gap-2 text-slate-300">
                  <UserPlus className="w-4 h-4 text-cyan-400" />
                  <h2 className="text-base font-semibold text-white">First-Run Operator Setup</h2>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  No hardcoded credentials are shipped. Claim initial operator credentials and a
                  Kill Switch code now (this setup locks permanently once claimed).
                </p>
              </div>

              {error && (
                <div className="p-3 bg-red-950/70 border border-red-700/70 text-xs text-red-200 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSetupSubmit} className="space-y-3">
                <div>
                  <label
                    htmlFor="setup-login-id"
                    className="block text-xs font-medium text-slate-300 mb-1"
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
                    className="w-full px-3.5 py-2 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="setup-password"
                      className="block text-xs font-medium text-slate-300 mb-1"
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
                      className="w-full px-3.5 py-2 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-confirm-password"
                      className="block text-xs font-medium text-slate-300 mb-1"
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
                      className="w-full px-3.5 py-2 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="setup-kill-code"
                      className="block text-xs font-medium text-slate-300 mb-1"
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
                      className="w-full px-3.5 py-2 text-sm font-mono bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="setup-recovery-email"
                      className="block text-xs font-medium text-slate-300 mb-1"
                    >
                      Recovery Email (optional)
                    </label>
                    <input
                      id="setup-recovery-email"
                      type="email"
                      value={setupRecoveryEmail}
                      onChange={(e) => setSetupRecoveryEmail(e.target.value)}
                      placeholder="operator@domain.com"
                      className="w-full px-3.5 py-2 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-xs font-semibold tracking-wide bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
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
                <div className="p-3 bg-cyan-950/50 border border-cyan-700/60 text-xs text-cyan-200">
                  {infoBanner}
                </div>
              )}

              {error && (
                <div className="p-3 bg-red-950/70 border border-red-700/70 text-xs text-red-200 flex items-start gap-2">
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
                    className="w-full px-3.5 py-2.5 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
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
                      className="w-full px-3.5 py-2.5 pr-10 text-sm bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 text-xs font-semibold tracking-wide bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submitting ? 'Verifying Credentials...' : 'Sign In to Command Center'}
                </button>
              </form>

              <div className="pt-4 border-t border-[#1E2534] flex items-center justify-between gap-4 text-xs">
                <span className="text-slate-400">Forgot Login ID or Password?</span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setView('recovery');
                  }}
                  className="text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer whitespace-nowrap"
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
