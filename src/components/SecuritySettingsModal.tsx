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
    if (newPassword.length < 4) {
      setError('New password must be at least 4 characters.');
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
    const nextAvailable =
      operator.questionBank.find((q) => !used.has(q)) ?? CUSTOM_OPTION;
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
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-settings-title"
    >
      <div className="w-full max-w-xl bg-[#0D1017] border border-[#242C3D] max-h-[90vh] flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#1E2534] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Shield className="w-4 h-4 text-cyan-400" />
            <div>
              <h2 id="security-settings-title" className="text-sm font-semibold text-white">
                Operator Security &amp; Credentials
              </h2>
              <div className="text-[11px] font-mono text-slate-400">
                Authorized ID: {operator.loginId} · Recovery: {operator.maskedRecoveryEmail}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security settings"
            className="text-slate-400 hover:text-white cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-3 gap-1 p-2 bg-[#090B10] border-b border-[#1E2534]">
          <button
            type="button"
            onClick={() => switchTab('password')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'password'
                ? 'bg-[#182132] text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Login Password
          </button>
          <button
            type="button"
            onClick={() => switchTab('kill_switch')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'kill_switch'
                ? 'bg-[#182132] text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Kill Switch Code
          </button>
          <button
            type="button"
            onClick={() => switchTab('recovery')}
            className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'recovery'
                ? 'bg-[#182132] text-white border border-[#2E3A52]'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Recovery &amp; Questions
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="p-3 bg-red-950/70 border border-red-700/70 text-xs text-red-200">
              {error}
            </div>
          )}

          {success && (
            <div className="p-3 bg-emerald-950/50 border border-emerald-700/60 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {tab === 'password' && (
            <form onSubmit={handlePasswordChange} className="space-y-3.5">
              <p className="text-xs text-slate-400">
                Authorized personnel must verify the previous password before setting a new login
                password.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Previous Password
                </label>
                <input
                  type="password"
                  required
                  value={prevPassword}
                  onChange={(e) => setPrevPassword(e.target.value)}
                  placeholder="Enter previous password"
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 4 characters"
                    className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {submitting ? 'Updating...' : 'Update Login Password'}
              </button>
            </form>
          )}

          {tab === 'kill_switch' && (
            <form onSubmit={handleKillCodeChange} className="space-y-3.5">
              <p className="text-xs text-slate-400">
                Change the authorization code required to both engage Emergency Stop and perform an
                Authorized Human Reset.
              </p>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Previous Kill Switch Authorization Code
                </label>
                <input
                  type="password"
                  required
                  value={prevKillCode}
                  onChange={(e) => setPrevKillCode(e.target.value)}
                  placeholder="Enter previous authorization code"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    New Authorization Code
                  </label>
                  <input
                    type="password"
                    required
                    value={newKillCode}
                    onChange={(e) => setNewKillCode(e.target.value)}
                    placeholder="Min 4 characters"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Confirm New Code
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmKillCode}
                    onChange={(e) => setConfirmKillCode(e.target.value)}
                    placeholder="Re-enter new code"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {submitting ? 'Updating...' : 'Update Kill Switch Code'}
              </button>
            </form>
          )}

          {tab === 'recovery' && (
            <form onSubmit={handleRecoveryUpdate} className="space-y-3.5">
              <p className="text-xs text-slate-400">
                Choose 1 to 3 security questions from the options list (or write your own) and set
                your personal answers. During recovery, you will choose one question at a time to
                verify.
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Associated Recovery Email
                </label>
                <input
                  type="email"
                  required
                  value={recoveryEmail}
                  onChange={(e) => setRecoveryEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">
                    Personal Security Questions ({questionRows.length}/3)
                  </span>
                  {questionRows.length < 3 && (
                    <button
                      type="button"
                      onClick={handleAddQuestionSlot}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-cyan-300 bg-[#141924] border border-[#242C3D] hover:border-cyan-500/50 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Question Option
                    </button>
                  )}
                </div>

                {questionRows.map((row, idx) => (
                  <div
                    key={row.id ?? `slot-${idx}`}
                    className="p-3 bg-[#090B10] border border-[#1E2534] space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-mono text-slate-400">
                        QUESTION OPTION {idx + 1}
                      </label>
                      {questionRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveQuestionSlot(idx)}
                          aria-label={`Remove question ${idx + 1}`}
                          className="text-slate-500 hover:text-red-400 cursor-pointer p-0.5"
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
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0D1017] border border-[#242C3D] text-white focus:outline-none focus:border-cyan-500"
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
                        className="w-full px-2.5 py-1.5 text-xs bg-[#0D1017] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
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
                      className="w-full px-2.5 py-1.5 text-xs bg-[#0D1017] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Confirm Current Login Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPasswordForRecovery}
                  onChange={(e) => setCurrentPasswordForRecovery(e.target.value)}
                  placeholder="Required to save security changes"
                  className="w-full px-3 py-2 text-xs bg-[#090B10] border border-[#242C3D] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-50 transition-colors cursor-pointer"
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
