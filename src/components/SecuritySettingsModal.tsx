import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Lock, Plus, Shield, Trash2, X } from 'lucide-react';
import { api } from '../services/api';
import type { OperatorProfile } from '../shared/types';

interface SecuritySettingsModalProps {
  operator: OperatorProfile;
  onOperatorUpdated: (operator: OperatorProfile) => void;
  onClose: () => void;
}

const CUSTOM_OPTION = '__custom__';

const FIELD_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg bg-[#080B12] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20 transition-all';

interface EditableQuestionRow {
  id?: string;
  selectedOption: string;
  customQuestion: string;
  answer: string;
  isExisting: boolean;
}

function toEditableRows(operator: OperatorProfile): EditableQuestionRow[] {
  if (operator.securityQuestions.length > 0) {
    return operator.securityQuestions.map((q) => {
      const inBank = operator.questionBank.includes(q.question);
      return {
        id: q.id,
        selectedOption: inBank ? q.question : CUSTOM_OPTION,
        customQuestion: inBank ? '' : q.question,
        answer: '',
        isExisting: true,
      };
    });
  }
  return [
    {
      selectedOption: operator.questionBank[0] ?? CUSTOM_OPTION,
      customQuestion: '',
      answer: '',
      isExisting: false,
    },
  ];
}

export const SecuritySettingsModal: React.FC<SecuritySettingsModalProps> = ({
  operator,
  onOperatorUpdated,
  onClose,
}) => {
  const [tab, setTab] = useState<'password' | 'kill_switch' | 'recovery'>('password');

  // Change Login Password state
  const [prevPassword, setPrevPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Change Kill Switch Code state
  const [prevKillCode, setPrevKillCode] = useState('');
  const [newKillCode, setNewKillCode] = useState('');
  const [confirmKillCode, setConfirmKillCode] = useState('');

  // Recovery Email & Selectable Security Questions state
  const [currentPasswordForRecovery, setCurrentPasswordForRecovery] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState(operator.recoveryEmail);
  const [questionRows, setQuestionRows] = useState<EditableQuestionRow[]>(() =>
    toEditableRows(operator)
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const switchTab = (next: 'password' | 'kill_switch' | 'recovery') => {
    setTab(next);
    setError(null);
    setSuccess(null);
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.changePassword(prevPassword, newPassword);
      onOperatorUpdated(res.operator);
      setPrevPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleKillCodeChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newKillCode.trim().length < 4) {
      setError('New Kill Switch authorization code must be at least 4 characters.');
      return;
    }
    if (newKillCode.trim() !== confirmKillCode.trim()) {
      setError('New authorization codes do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.changeKillSwitchCode(prevKillCode.trim(), newKillCode.trim());
      onOperatorUpdated(res.operator);
      setPrevKillCode('');
      setNewKillCode('');
      setConfirmKillCode('');
      setSuccess(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update Kill Switch code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddQuestionSlot = () => {
    if (questionRows.length >= 3) return;
    const used = new Set(questionRows.map((r) => r.selectedOption));
    const nextAvailable = operator.questionBank.find((q) => !used.has(q)) ?? CUSTOM_OPTION;
    setQuestionRows((prev) => [
      ...prev,
      {
        selectedOption: nextAvailable,
        customQuestion: '',
        answer: '',
        isExisting: false,
      },
    ]);
  };

  const handleRemoveQuestionSlot = (index: number) => {
    if (questionRows.length <= 1) return;
    setQuestionRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleRecoveryUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!currentPasswordForRecovery) {
      setError('Current login password is required to modify recovery settings.');
      return;
    }

    const preparedQuestions = questionRows.map((row) => {
      const question =
        row.selectedOption === CUSTOM_OPTION ? row.customQuestion.trim() : row.selectedOption;
      return {
        ...(row.id ? { id: row.id } : {}),
        question,
        ...(row.answer.trim() ? { answer: row.answer.trim() } : {}),
      };
    });

    for (let i = 0; i < preparedQuestions.length; i++) {
      if (preparedQuestions[i].question.length < 3) {
        setError(`Question ${i + 1} must be at least 3 characters.`);
        return;
      }
      if (!questionRows[i].isExisting && !preparedQuestions[i].answer) {
        setError(`Please provide an answer for Question ${i + 1}.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await api.updateSecuritySettings({
        currentPassword: currentPasswordForRecovery,
        recoveryEmail: recoveryEmail.trim(),
        securityQuestions: preparedQuestions,
      });
      onOperatorUpdated(res.operator);
      setCurrentPasswordForRecovery('');
      setQuestionRows(toEditableRows(res.operator));
      setSuccess(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update recovery settings.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-settings-title"
    >
      <div className="w-full max-w-xl rounded-xl overflow-hidden bg-[#0C1018] border border-white/[0.1] shadow-2xl shadow-black/70 max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 bg-[#090D15]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Shield className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h2 id="security-settings-title" className="text-sm font-semibold text-white">
                Operator Security &amp; Credentials
              </h2>
              <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                Authorized ID: {operator.loginId} · Recovery: {operator.maskedRecoveryEmail}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security settings"
            className="text-slate-400 hover:text-white hover:bg-white/[0.06] rounded-md cursor-pointer p-1 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3.5 pb-3 border-b border-white/[0.07] bg-[#0B0F17]">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#070A10] border border-white/[0.07]">
            <button
              type="button"
              onClick={() => switchTab('password')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'password'
                  ? 'bg-[#141D2E] text-cyan-300 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Login Password
            </button>
            <button
              type="button"
              onClick={() => switchTab('kill_switch')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'kill_switch'
                  ? 'bg-[#141D2E] text-amber-300 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Kill Switch Code
            </button>
            <button
              type="button"
              onClick={() => switchTab('recovery')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'recovery'
                  ? 'bg-[#141D2E] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Recovery &amp; Questions
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200">
              {error}
            </div>
          )}

          {success && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {tab === 'password' && (
            <form onSubmit={handlePasswordChange} className="space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Authorized personnel must verify the previous password before setting a new login
                password.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Previous Password
                </label>
                <input
                  type="password"
                  required
                  value={prevPassword}
                  onChange={(e) => setPrevPassword(e.target.value)}
                  placeholder="Enter previous password"
                  className={FIELD_CLASS}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className={FIELD_CLASS}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className={FIELD_CLASS}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {submitting ? 'Updating...' : 'Update Login Password'}
              </button>
            </form>
          )}

          {tab === 'kill_switch' && (
            <form onSubmit={handleKillCodeChange} className="space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Change the authorization code required to both engage Emergency Stop and perform an
                Authorized Human Reset.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Previous Kill Switch Authorization Code
                </label>
                <input
                  type="password"
                  required
                  value={prevKillCode}
                  onChange={(e) => setPrevKillCode(e.target.value)}
                  placeholder="Enter previous authorization code"
                  className={`${FIELD_CLASS} font-mono`}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    New Authorization Code
                  </label>
                  <input
                    type="password"
                    required
                    value={newKillCode}
                    onChange={(e) => setNewKillCode(e.target.value)}
                    placeholder="Min 4 characters"
                    className={`${FIELD_CLASS} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Confirm New Code
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmKillCode}
                    onChange={(e) => setConfirmKillCode(e.target.value)}
                    placeholder="Re-enter new code"
                    className={`${FIELD_CLASS} font-mono`}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {submitting ? 'Updating...' : 'Update Kill Switch Code'}
              </button>
            </form>
          )}

          {tab === 'recovery' && (
            <form onSubmit={handleRecoveryUpdate} className="space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                Choose 1 to 3 security questions from the options list (or write your own) and set
                your personal answers. During recovery, you will choose one question at a time to
                verify.
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Associated Recovery Email
                </label>
                <input
                  type="email"
                  required
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  className={FIELD_CLASS}
                />
              </div>

              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Personal Security Questions ({questionRows.length}/3)
                  </span>
                  {questionRows.length < 3 && (
                    <button
                      type="button"
                      onClick={handleAddQuestionSlot}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium text-cyan-300 bg-white/[0.04] border border-white/[0.09] hover:border-cyan-400/50 hover:bg-white/[0.07] transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Question Option
                    </button>
                  )}
                </div>

                {questionRows.map((row, idx) => (
                  <div
                    key={row.id ?? `slot-${idx}`}
                    className="p-3.5 rounded-lg bg-[#080B12] border border-white/[0.07] space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                        Question Option {idx + 1}
                      </label>
                      {questionRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveQuestionSlot(idx)}
                          aria-label={`Remove question ${idx + 1}`}
                          className="text-slate-500 hover:text-red-400 cursor-pointer p-1 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <select
                      value={row.selectedOption}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuestionRows((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  selectedOption: val,
                                  isExisting: false,
                                  id: undefined,
                                }
                              : item
                          )
                        );
                      }}
                      className="w-full px-3 py-2 rounded-lg text-xs bg-[#0E131F] border border-white/[0.1] text-white focus:outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20"
                    >
                      {operator.questionBank.map((q) => (
                        <option key={q} value={q}>
                          {q}
                        </option>
                      ))}
                      <option value={CUSTOM_OPTION}>Write a custom security question...</option>
                    </select>

                    {row.selectedOption === CUSTOM_OPTION && (
                      <input
                        type="text"
                        required
                        value={row.customQuestion}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestionRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, customQuestion: val } : item
                            )
                          );
                        }}
                        placeholder="Type your custom security question"
                        className="w-full px-3 py-2 rounded-lg text-xs bg-[#0E131F] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20"
                      />
                    )}

                    <input
                      type="password"
                      required={!row.isExisting}
                      value={row.answer}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuestionRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, answer: val } : item))
                        );
                      }}
                      placeholder={
                        row.isExisting
                          ? 'New answer (leave blank to keep existing saved answer)'
                          : 'Enter your answer (required)'
                      }
                      className="w-full px-3 py-2 rounded-lg text-xs bg-[#0E131F] border border-white/[0.1] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-500/20"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Confirm Current Login Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPasswordForRecovery}
                  onChange={(e) => setCurrentPasswordForRecovery(e.target.value)}
                  placeholder="Required to save security changes"
                  className={FIELD_CLASS}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                {submitting ? 'Saving...' : 'Save Recovery Configuration'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
