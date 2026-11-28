import React, { useEffect, useState } from 'react';
import { CheckCircle2, HelpCircle, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import type {
  EmailRecoveryRequestResponse,
  RecoveryCompletionResponse,
  RecoveryOptionsResponse,
  RecoveryTarget,
} from '../shared/types';

interface CredentialRecoveryPanelProps {
  defaultTarget?: RecoveryTarget;
  lockTarget?: boolean;
  onRecovered?: (result: RecoveryCompletionResponse) => void;
  onBack?: () => void;
  backLabel?: string;
}

export const CredentialRecoveryPanel: React.FC<CredentialRecoveryPanelProps> = ({
  defaultTarget = 'login',
  lockTarget = false,
  onRecovered,
  onBack,
  backLabel = 'Back to Sign In',
}) => {
  const [target, setTarget] = useState<RecoveryTarget>(defaultTarget);
  const [method, setMethod] = useState<'email' | 'questions'>('email');
  const [options, setOptions] = useState<RecoveryOptionsResponse | null>(null);
  const [loadingOptions, setLoadingOptions] = useState(true);

  // Email recovery state
  const [emailInput, setEmailInput] = useState('');
  const [challenge, setChallenge] = useState<EmailRecoveryRequestResponse | null>(null);
  const [otpInput, setOtpInput] = useState('');

  // Single selected security question state (never dumps all questions at once)
  const [selectedQuestionId, setSelectedQuestionId] = useState('');
  const [questionAnswer, setQuestionAnswer] = useState('');

  // Shared new credential inputs
  const [newSecret, setNewSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');
  const [updateLoginId, setUpdateLoginId] = useState('');

  // Feedback
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<RecoveryCompletionResponse | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoadingOptions(true);
    api
      .getRecoveryOptions()
      .then((res) => {
        if (!mounted) return;
        setOptions(res);
        if (res.securityQuestions.length > 0) {
          setSelectedQuestionId(res.securityQuestions[0].id);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Unable to load recovery options.');
        }
      })
      .finally(() => {
        if (mounted) setLoadingOptions(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const resetProgress = () => {
    setError(null);
    setChallenge(null);
    setOtpInput('');
    setQuestionAnswer('');
    setNewSecret('');
    setConfirmSecret('');
    setUpdateLoginId('');
    setCompleted(null);
  };

  const handleTargetChange = (nextTarget: RecoveryTarget) => {
    if (lockTarget) return;
    setTarget(nextTarget);
    resetProgress();
  };

  const handleMethodChange = (nextMethod: 'email' | 'questions') => {
    setMethod(nextMethod);
    setError(null);
    setCompleted(null);
  };

  const handleRequestEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.requestEmailRecovery(emailInput.trim(), target);
      setChallenge(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to dispatch recovery email.');
    } finally {
      setSubmitting(false);
    }
  };

  const validateNewSecret = (): string | null => {
    if (target === 'kill_switch') {
      if (newSecret.trim().length < 4) {
        return 'New Kill Switch authorization code must be at least 4 characters.';
      }
      if (newSecret.trim() !== confirmSecret.trim()) {
        return 'New authorization codes do not match.';
      }
      return null;
    }
    if (newSecret.length > 0) {
      if (newSecret.length < 6) {
        return 'New password must be at least 6 characters.';
      }
      if (newSecret !== confirmSecret) {
        return 'New passwords do not match.';
      }
    }
    return null;
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    const validationErr = validateNewSecret();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const result = await api.verifyEmailRecovery({
        challengeId: challenge.challengeId,
        code: otpInput.trim(),
        target,
        ...(newSecret.trim()
          ? { newSecret: target === 'kill_switch' ? newSecret.trim() : newSecret }
          : {}),
        ...(target === 'login' && updateLoginId.trim() ? { newLoginId: updateLoginId.trim() } : {}),
      });
      setCompleted(result);
      onRecovered?.(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifySecurityQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!options || !selectedQuestionId) {
      setError('Please choose a security question.');
      return;
    }
    if (!questionAnswer.trim()) {
      setError('Please enter your answer to the selected security question.');
      return;
    }
    const validationErr = validateNewSecret();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const result = await api.verifySecurityQuestionRecovery({
        questionId: selectedQuestionId,
        answer: questionAnswer.trim(),
        target,
        ...(newSecret.trim()
          ? { newSecret: target === 'kill_switch' ? newSecret.trim() : newSecret }
          : {}),
        ...(target === 'login' && updateLoginId.trim() ? { newLoginId: updateLoginId.trim() } : {}),
      });
      setCompleted(result);
      onRecovered?.(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Security question verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-white">
            {target === 'kill_switch'
              ? 'Recover Kill Switch Authorization Code'
              : 'Recover Operator Access'}
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Verify identity using associated recovery email or a chosen security question.
          </p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white border border-[#242C3D] bg-[#141924] transition-colors cursor-pointer whitespace-nowrap"
          >
            {backLabel}
          </button>
        )}
      </div>

      {/* Recovery Target Selector */}
      {!lockTarget && (
        <div className="grid grid-cols-2 gap-1 p-1 bg-[#090B10] border border-[#1E2534]">
          <button
            type="button"
            onClick={() => handleTargetChange('login')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              target === 'login'
                ? 'bg-[#182132] text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Login ID &amp; Password
          </button>
          <button
            type="button"
            onClick={() => handleTargetChange('kill_switch')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              target === 'kill_switch'
                ? 'bg-[#182132] text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Kill Switch Code
          </button>
        </div>
      )}

      {/* Dual Recovery Method Selector */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-[#090B10] border border-[#1E2534]">
        <button
          type="button"
          onClick={() => handleMethodChange('email')}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            method === 'email'
              ? 'bg-[#1A2233] text-white border border-[#2E3A52]'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Mail className="w-3.5 h-3.5" />
          Method 1: Recovery Email
        </button>
        <button
          type="button"
          onClick={() => handleMethodChange('questions')}
          className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            method === 'questions'
              ? 'bg-[#1A2233] text-white border border-[#2E3A52]'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <HelpCircle className="w-3.5 h-3.5" />
          Method 2: Security Question
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-950/70 border border-red-700/70 text-xs text-red-200">
          {error}
        </div>
      )}

      {completed ? (
        <div className="p-4 bg-emerald-950/40 border border-emerald-700/60 space-y-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-emerald-200">Recovery Verified</div>
              <p className="text-slate-200 leading-relaxed">{completed.message}</p>
              <div className="pt-1 font-mono text-slate-300">
                Authorized Login ID:{' '}
                <span className="text-white font-semibold">{completed.recoveredLoginId}</span>
              </div>
            </div>
          </div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="w-full py-2 px-4 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
            >
              {backLabel}
            </button>
          )}
        </div>
      ) : loadingOptions ? (
        <div className="py-6 text-center text-xs font-mono text-slate-400">
          Loading recovery channels...
        </div>
      ) : method === 'email' ? (
        !challenge ? (
          <form onSubmit={handleRequestEmailCode} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Associated Recovery Email
              </label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="Enter registered recovery email"
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
              {options && (
                <p className="text-[11px] text-slate-400 mt-1 font-mono">
                  {options.emailRecoveryConfigured
                    ? `Registered email: ${options.maskedRecoveryEmail}${options.smtpConfigured ? ' · Live SMTP active' : ' · Configure SMTP in Secrets for email delivery'}`
                    : 'No recovery email configured yet. Set one in Security Settings or use Security Question recovery.'}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting || !options?.emailRecoveryConfigured}
              className="w-full py-2 px-4 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Sending Verification Code...' : 'Send 6-Digit Verification Code'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyEmailCode} className="space-y-3">
            <div className="p-3 bg-[#090B10] border border-[#242C3D] text-xs space-y-1.5">
              <div className="text-slate-300">{challenge.message}</div>
              {challenge.testingInboxPreview && (
                <div className="pt-2 border-t border-[#1E2534] space-y-1">
                  <div className="text-[11px] text-amber-300 font-medium">
                    Testing Email Dispatch Preview ({challenge.testingInboxPreview.to})
                  </div>
                  <div className="font-mono text-xs text-slate-300">
                    One-Time Code:{' '}
                    <span className="text-white font-bold tracking-widest">
                      {challenge.testingInboxPreview.verificationCode}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {challenge.testingInboxPreview.note}
                  </p>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                6-Digit Verification Code
              </label>
              <input
                type="text"
                required
                inputMode="numeric"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder="Enter 6-digit code"
                className="w-full px-3 py-2 text-xs font-mono tracking-widest bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>

            {target === 'login' && (
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  New Login ID (Optional — leave blank to keep current ID)
                </label>
                <input
                  type="text"
                  value={updateLoginId}
                  onChange={(e) => setUpdateLoginId(e.target.value)}
                  placeholder="Keep existing Login ID"
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  {target === 'kill_switch'
                    ? 'New Kill Switch Code'
                    : 'New Password (Optional for ID lookup)'}
                </label>
                <input
                  type="password"
                  required={target === 'kill_switch'}
                  value={newSecret}
                  onChange={(e) => setNewSecret(e.target.value)}
                  placeholder="Min 4 characters"
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Confirm {target === 'kill_switch' ? 'New Code' : 'New Password'}
                </label>
                <input
                  type="password"
                  required={target === 'kill_switch' || newSecret.length > 0}
                  value={confirmSecret}
                  onChange={(e) => setConfirmSecret(e.target.value)}
                  placeholder="Re-enter to confirm"
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {submitting ? 'Verifying...' : 'Verify & Apply Recovery'}
              </button>
              <button
                type="button"
                onClick={() => setChallenge(null)}
                className="py-2 px-3 text-xs font-medium text-slate-300 bg-[#141924] border border-[#242C3D] hover:text-white transition-colors cursor-pointer"
              >
                Resend
              </button>
            </div>
          </form>
        )
      ) : !options?.securityQuestionsConfigured || options.securityQuestions.length === 0 ? (
        <div className="p-4 bg-[#090B10] border border-[#242C3D] space-y-2.5 text-xs">
          <div className="font-medium text-amber-300">No Security Questions Set Up Yet</div>
          <p className="text-slate-300 leading-relaxed">
            No personal security questions have been chosen by an authorized operator yet. Use{' '}
            <span className="text-white font-medium">Method 1: Recovery Email</span> right now, or
            sign in and open{' '}
            <span className="text-white font-medium">Security → Recovery &amp; Questions</span> to
            choose your own security questions from the options list.
          </p>
          <button
            type="button"
            onClick={() => handleMethodChange('email')}
            className="px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
          >
            Switch to Recovery Email
          </button>
        </div>
      ) : (
        <form onSubmit={handleVerifySecurityQuestion} className="space-y-3">
          <div>
            <label
              htmlFor="recovery-question-select"
              className="block text-xs font-medium text-slate-300 mb-1"
            >
              Choose a Security Question to Answer
            </label>
            <select
              id="recovery-question-select"
              value={selectedQuestionId}
              onChange={(e) => {
                setSelectedQuestionId(e.target.value);
                setQuestionAnswer('');
                setError(null);
              }}
              className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white focus:outline-none focus:border-cyan-500"
            >
              {options.securityQuestions.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.question}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="recovery-question-answer"
              className="block text-xs font-medium text-slate-300 mb-1"
            >
              Your Answer
            </label>
            <input
              id="recovery-question-answer"
              type="text"
              required
              value={questionAnswer}
              onChange={(e) => setQuestionAnswer(e.target.value)}
              placeholder="Enter your answer for the selected question"
              className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {target === 'login' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                New Login ID (Optional — leave blank to retrieve current ID)
              </label>
              <input
                type="text"
                value={updateLoginId}
                onChange={(e) => setUpdateLoginId(e.target.value)}
                placeholder="Keep existing Login ID"
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                {target === 'kill_switch'
                  ? 'New Kill Switch Code'
                  : 'New Password (Optional for ID lookup)'}
              </label>
              <input
                type="password"
                required={target === 'kill_switch'}
                value={newSecret}
                onChange={(e) => setNewSecret(e.target.value)}
                placeholder="Min 4 characters"
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Confirm {target === 'kill_switch' ? 'New Code' : 'New Password'}
              </label>
              <input
                type="password"
                required={target === 'kill_switch' || newSecret.length > 0}
                value={confirmSecret}
                onChange={(e) => setConfirmSecret(e.target.value)}
                placeholder="Re-enter to confirm"
                className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {submitting ? 'Verifying Answer...' : 'Verify Security Question'}
          </button>
        </form>
      )}
    </div>
  );
};
