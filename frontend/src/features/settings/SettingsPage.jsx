import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings, Shield, Trash2, Save, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../lib/authContext';
import { api } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';

const ALLOWED_LEVELS = ['Junior', 'Mid', 'Senior', 'Staff'];
const ALLOWED_THEMES = ['light', 'ivory', 'dark'];

function normalizeTargetLevel(rawLevel) {
    if (!rawLevel) return 'Mid';
    if (ALLOWED_LEVELS.includes(rawLevel)) return rawLevel;
    const lower = String(rawLevel).toLowerCase();
    if (lower.includes('junior') || lower.includes('l3')) return 'Junior';
    if (lower.includes('staff') || lower.includes('l6') || lower.includes('principal')) return 'Staff';
    if (lower.includes('senior') || lower.includes('l5')) return 'Senior';
    return 'Mid';
}

export const SettingsPage = () => {
    const { user, refreshUser, logout } = useAuth();
    const navigate = useNavigate();
    const [name, setName] = useState('');
    const [targetRole, setTargetRole] = useState('');
    const [targetLevel, setTargetLevel] = useState('Mid');
    const [experienceYears, setExperienceYears] = useState(0);
    const [primaryLanguage, setPrimaryLanguage] = useState('');
    const [theme, setTheme] = useState('light');
    const [timedModeDefault, setTimedModeDefault] = useState(true);
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [saving, setSaving] = useState(false);
    const [successMsg, setSuccessMsg] = useState(null);
    const [errorMsg, setErrorMsg] = useState(null);
    const [deleteConfirm, setDeleteConfirm] = useState(false);
    const [deleteConfirmText, setDeleteConfirmText] = useState('');
    const [deletePassword, setDeletePassword] = useState('');
    const [deleteError, setDeleteError] = useState(null);
    const [deleting, setDeleting] = useState(false);

    useEffect(() => {
        if (user) {
            setName(user.name ?? '');
            setTargetRole(user.profile?.target_role ?? 'Full-Stack Engineer');
            setTargetLevel(normalizeTargetLevel(user.profile?.target_level));
            setExperienceYears(user.profile?.experience_years ?? 0);
            setPrimaryLanguage(user.profile?.primary_language ?? 'Java');
            setTheme(ALLOWED_THEMES.includes(user.preferences?.theme) ? user.preferences.theme : 'light');
            setTimedModeDefault(user.preferences?.timed_mode_default ?? true);
            setSoundEnabled(user.preferences?.sound_enabled ?? true);
        }
    }, [user]);

    const handleSaveProfile = async (e) => {
        e.preventDefault();
        const trimmedName = name.trim();
        const trimmedRole = targetRole.trim();
        const trimmedLang = primaryLanguage.trim();
        const parsedYears = Number(experienceYears);

        if (trimmedName.length < 2 || trimmedName.length > 100) {
            setErrorMsg('Full name must be between 2 and 100 characters.');
            setSuccessMsg(null);
            return;
        }
        if (trimmedRole.length < 2 || trimmedRole.length > 120) {
            setErrorMsg('Target engineering role must be between 2 and 120 characters.');
            setSuccessMsg(null);
            return;
        }
        if (!ALLOWED_LEVELS.includes(targetLevel)) {
            setErrorMsg('Please select a valid target seniority level.');
            setSuccessMsg(null);
            return;
        }
        if (experienceYears === '' || Number.isNaN(parsedYears) || parsedYears < 0 || parsedYears > 50) {
            setErrorMsg('Years of industry experience must be between 0 and 50.');
            setSuccessMsg(null);
            return;
        }
        if (trimmedLang.length < 1 || trimmedLang.length > 60) {
            setErrorMsg('Primary tech/language must be between 1 and 60 characters.');
            setSuccessMsg(null);
            return;
        }
        if (!ALLOWED_THEMES.includes(theme)) {
            setErrorMsg('Please select a valid interface theme.');
            setSuccessMsg(null);
            return;
        }

        try {
            setSaving(true);
            setErrorMsg(null);
            setSuccessMsg(null);
            await api.auth.updateProfile({
                name: trimmedName,
                profile: {
                    target_role: trimmedRole,
                    target_level: targetLevel,
                    experience_years: parsedYears,
                    primary_language: trimmedLang,
                },
                preferences: {
                    theme,
                    timed_mode_default: timedModeDefault,
                    sound_enabled: soundEnabled,
                },
            });
            await refreshUser();
            setSuccessMsg('Profile configuration persisted successfully.');
            setTimeout(() => setSuccessMsg(null), 4000);
        }
        catch (err) {
            setErrorMsg(err.message || 'Failed to update preferences.');
        }
        finally {
            setSaving(false);
        }
    };
    const handleOpenDeleteConfirm = () => {
        setDeleteConfirm(true);
        setDeleteConfirmText('');
        setDeletePassword('');
        setDeleteError(null);
    };

    const handleCancelDelete = () => {
        setDeleteConfirm(false);
        setDeleteConfirmText('');
        setDeletePassword('');
        setDeleteError(null);
    };

    const handleDeleteAccount = async (e) => {
        if (e) e.preventDefault();
        if (deleteConfirmText.trim() !== 'DELETE') {
            setDeleteError('Please type DELETE in all caps to confirm permanent account deletion.');
            return;
        }
        if (!deletePassword) {
            setDeleteError('Please enter your current password to verify your identity.');
            return;
        }
        try {
            setDeleting(true);
            setDeleteError(null);
            await api.auth.deleteAccount({
                confirmation: 'DELETE',
                password: deletePassword,
            });
            await logout();
            navigate('/login', { replace: true });
        }
        catch (err) {
            setDeleteError(err.message || 'Failed to delete account.');
            setDeleting(false);
        }
    };
    return (<div className="space-y-8 pb-16 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-outline-variant/30 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-secondary font-bold">
              Account Preferences & Configuration
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight flex items-center gap-2">
            <Settings className="w-7 h-7 text-secondary"/>
            System Settings
          </h1>
        </div>
      </div>

      {successMsg && (<div role="status" className="p-4 bg-secondary-container/30 border border-secondary/40 rounded-xl flex items-center gap-3 text-xs text-on-surface">
          <CheckCircle2 className="w-4 h-4 text-secondary shrink-0"/>
          <span>{successMsg}</span>
        </div>)}

      {errorMsg && (<div role="alert" className="p-4 bg-error-container/30 border border-error/40 rounded-xl flex items-center gap-3 text-xs text-on-surface">
          <AlertTriangle className="w-4 h-4 text-error shrink-0"/>
          <span>{errorMsg}</span>
        </div>)}

      {/* Profile & Target Form */}
      <form onSubmit={handleSaveProfile} noValidate className="space-y-6">
        <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="border-b border-outline-variant/20 pb-4">
            <h2 className="text-base font-bold tracking-tight">Candidate Profile & Target Role</h2>
            <p className="text-xs text-on-surface-variant">
              The AI Coach uses these parameters to tailor difficulty levels and question domains.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <Input label="Full Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Arjun Patel" required/>

            <div>
              <label htmlFor="settings-email" className="block text-xs font-mono uppercase tracking-wider text-on-surface-variant mb-1.5 font-bold">
                Email Address
              </label>
              <input id="settings-email" type="text" disabled value={user?.email || ''} className="w-full px-3 py-2 bg-surface-container border border-outline-variant/30 rounded-lg text-xs font-mono text-on-surface-variant cursor-not-allowed"/>
              <span className="text-[10px] font-mono text-on-surface-variant mt-1 block">
                Primary identifier cannot be modified.
              </span>
            </div>

            <Input label="Target Engineering Role" value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Backend Engineer, Systems Engineer" required/>

            <div>
              <label htmlFor="target-seniority-level" className="block text-xs font-mono uppercase tracking-wider text-on-surface-variant mb-1.5 font-bold">
                Target Seniority Level
              </label>
              <select id="target-seniority-level" value={targetLevel} onChange={(e) => setTargetLevel(e.target.value)} className="w-full py-2 px-3 bg-surface-container-low border border-outline-variant/40 rounded-lg text-xs font-mono focus:outline-none focus:border-primary transition-colors">
                <option value="Junior">Junior (0-2 YOE)</option>
                <option value="Mid">Mid-Level (2-5 YOE)</option>
                <option value="Senior">Senior (5-8 YOE)</option>
                <option value="Staff">Staff / Principal (8+ YOE)</option>
              </select>
            </div>

            <Input label="Years of Industry Experience" type="number" min="0" max="50" value={experienceYears} onChange={(e) => setExperienceYears(e.target.value === '' ? '' : Number(e.target.value))} required/>

            <Input label="Primary Tech / Language" value={primaryLanguage} onChange={(e) => setPrimaryLanguage(e.target.value)} placeholder="e.g. Java, Python, Go, TypeScript" required/>
          </div>

          <div className="pt-4 border-t border-outline-variant/20 space-y-4">
            <div>
              <h3 className="text-sm font-bold tracking-tight">Interview &amp; Interface Preferences</h3>
              <p className="text-[11px] text-on-surface-variant">
                Customize your workspace theme, default interview timer behavior, and audio feedback.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 items-start">
              <div>
                <label htmlFor="interface-theme" className="block text-xs font-mono uppercase tracking-wider text-on-surface-variant mb-1.5 font-bold">
                  Interface Theme
                </label>
                <select id="interface-theme" value={theme} onChange={(e) => setTheme(e.target.value)} className="w-full py-2 px-3 bg-surface-container-low border border-outline-variant/40 rounded-lg text-xs font-mono focus:outline-none focus:border-primary transition-colors">
                  <option value="light">Warm Light (Default)</option>
                  <option value="ivory">Editorial Ivory</option>
                  <option value="dark">High Contrast Dark</option>
                </select>
              </div>

              <label className="flex items-start gap-3 cursor-pointer pt-1">
                <input type="checkbox" checked={timedModeDefault} onChange={(e) => setTimedModeDefault(e.target.checked)} className="mt-0.5 w-4 h-4 rounded border-outline-variant text-primary focus:ring-0"/>
                <div>
                  <span className="text-xs font-bold block">Enable Timed Mode by Default</span>
                  <span className="text-[11px] text-on-surface-variant block">
                    Enforces 10-minute question time budgets in the Interview Arena.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer pt-1">
                <input type="checkbox" checked={soundEnabled} onChange={(e) => setSoundEnabled(e.target.checked)} className="mt-0.5 w-4 h-4 rounded border-outline-variant text-primary focus:ring-0"/>
                <div>
                  <span className="text-xs font-bold block">Sound Effects Enabled</span>
                  <span className="text-[11px] text-on-surface-variant block">
                    Play subtle audio cues for timer warnings and evaluation completion.
                  </span>
                </div>
              </label>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-end">
              <Button type="submit" variant="primary" disabled={saving} className="gap-2 w-full sm:w-auto">
                <Save className="w-4 h-4"/>
                {saving ? 'Saving...' : 'Save Configuration'}
              </Button>
            </div>
          </div>
        </div>
      </form>

      {/* Security Credentials Card */}
      <div className="bg-surface-container-lowest border border-outline-variant/40 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="text-base font-bold tracking-tight flex items-center gap-2">
          <Shield className="w-4 h-4 text-secondary"/>
          Security & Cryptographic Standards
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div className="p-4 bg-surface-container rounded-xl border border-outline-variant/30 text-xs space-y-1">
            <span className="font-mono text-[10px] uppercase text-on-surface-variant block">Password Hash</span>
            <span className="font-bold font-mono">Argon2id (RFC 9106)</span>
          </div>
          <div className="p-4 bg-surface-container rounded-xl border border-outline-variant/30 text-xs space-y-1">
            <span className="font-mono text-[10px] uppercase text-on-surface-variant block">Session Protocol</span>
            <span className="font-bold font-mono">JWT Bearer Token (HS256)</span>
          </div>
          <div className="p-4 bg-surface-container rounded-xl border border-outline-variant/30 text-xs space-y-1">
            <span className="font-mono text-[10px] uppercase text-on-surface-variant block">Tenant Isolation</span>
            <span className="font-bold font-mono">Scoped user_id Queries</span>
          </div>
        </div>
      </div>

      {/* Danger Zone: Account Deletion */}
      <div className="bg-surface-container-lowest border border-error/40 rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-base font-bold tracking-tight text-error flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-error"/>
              Danger Zone
            </h2>
            <p className="text-xs text-on-surface-variant mt-1">
              Permanent, irreversible account erasure. Your account along with all associated mock interviews, questions, answers, evaluations, achievements, and practice activity will be permanently deleted.
            </p>
          </div>

          {!deleteConfirm && (<Button variant="outline" size="sm" onClick={handleOpenDeleteConfirm} className="text-error border-error/40 hover:bg-error-container/20 shrink-0">
              Delete Account
            </Button>)}
        </div>

        {deleteConfirm && (<form onSubmit={handleDeleteAccount} noValidate className="pt-4 border-t border-error/20 space-y-4">
            {deleteError && (<div role="alert" className="p-3 bg-error-container/30 border border-error/40 rounded-xl flex items-center gap-2.5 text-xs text-on-surface">
                <AlertTriangle className="w-4 h-4 text-error shrink-0"/>
                <span>{deleteError}</span>
              </div>)}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input id="delete-confirmation-input" label="Type DELETE to confirm" placeholder="DELETE" value={deleteConfirmText} onChange={(e) => setDeleteConfirmText(e.target.value)} required/>
              <Input id="delete-password-input" label="Current Password" type="password" autoComplete="current-password" placeholder="Enter your password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required/>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={handleCancelDelete} disabled={deleting}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" size="sm" disabled={deleting} className="gap-1.5">
                <Trash2 className="w-3.5 h-3.5"/>
                {deleting ? 'Deleting Account...' : 'Confirm Account Deletion'}
              </Button>
            </div>
          </form>)}
      </div>
    </div>);
};
