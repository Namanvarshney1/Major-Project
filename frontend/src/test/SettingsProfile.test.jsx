import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { SettingsPage } from '../features/settings/SettingsPage';
import { AuthProvider } from '../lib/authContext';

describe('SettingsPage Profile & Preferences Management', () => {
    let currentUser;

    beforeEach(() => {
        localStorage.clear();
        localStorage.setItem('preppulse_token', 'valid_token');
        vi.restoreAllMocks();

        currentUser = {
            id: 'user-123',
            name: 'Ananya Verma',
            email: 'ananya@example.com',
            profile: {
                target_role: 'Backend Engineer',
                target_level: 'Junior',
                experience_years: 0,
                primary_language: 'Python',
            },
            preferences: {
                theme: 'ivory',
                timed_mode_default: false,
                sound_enabled: false,
            },
        };

        globalThis.fetch = vi.fn().mockImplementation((url, options = {}) => {
            if (String(url).includes('/auth/me') && (!options.method || options.method === 'GET')) {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(currentUser),
                });
            }
            if (String(url).includes('/auth/me') && options.method === 'PUT') {
                const body = JSON.parse(options.body);
                currentUser = {
                    ...currentUser,
                    name: body.name ?? currentUser.name,
                    profile: { ...currentUser.profile, ...body.profile },
                    preferences: { ...currentUser.preferences, ...body.preferences },
                };
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(currentUser),
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({}),
            });
        });
    });

    it('renders loaded profile including 0 experience years and non-default preferences', async () => {
        render(
            <MemoryRouter>
                <AuthProvider>
                    <SettingsPage />
                </AuthProvider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Ananya Verma');
        });

        expect(screen.getByLabelText(/email address/i)).toHaveValue('ananya@example.com');
        expect(screen.getByLabelText(/email address/i)).toBeDisabled();
        expect(screen.getByLabelText(/target seniority level/i)).toHaveValue('Junior');
        expect(screen.getByLabelText(/years of industry experience/i)).toHaveValue(0);
        expect(screen.getByLabelText(/primary tech \/ language/i)).toHaveValue('Python');
        expect(screen.getByLabelText(/interface theme/i)).toHaveValue('ivory');
        expect(screen.getByLabelText(/enable timed mode by default/i)).not.toBeChecked();
        expect(screen.getByLabelText(/sound effects enabled/i)).not.toBeChecked();
    });

    it('rejects invalid client-side inputs before calling API', async () => {
        render(
            <MemoryRouter>
                <AuthProvider>
                    <SettingsPage />
                </AuthProvider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Ananya Verma');
        });

        fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'A' } });
        fireEvent.click(screen.getByRole('button', { name: /save configuration/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/between 2 and 100 characters/i);
        const putCalls = globalThis.fetch.mock.calls.filter(([, opts]) => opts?.method === 'PUT');
        expect(putCalls.length).toBe(0);

        fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Ananya Verma' } });
        fireEvent.change(screen.getByLabelText(/years of industry experience/i), { target: { value: '60' } });
        fireEvent.click(screen.getByRole('button', { name: /save configuration/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/between 0 and 50/i);
    });

    it('saves updated profile and preferences and reflects persisted values', async () => {
        render(
            <MemoryRouter>
                <AuthProvider>
                    <SettingsPage />
                </AuthProvider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Ananya Verma');
        });

        fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Ananya V.' } });
        fireEvent.change(screen.getByLabelText(/target engineering role/i), { target: { value: 'Distributed Systems Engineer' } });
        fireEvent.change(screen.getByLabelText(/target seniority level/i), { target: { value: 'Senior' } });
        fireEvent.change(screen.getByLabelText(/years of industry experience/i), { target: { value: '5' } });
        fireEvent.change(screen.getByLabelText(/primary tech \/ language/i), { target: { value: 'Go' } });
        fireEvent.change(screen.getByLabelText(/interface theme/i), { target: { value: 'dark' } });
        fireEvent.click(screen.getByLabelText(/enable timed mode by default/i));
        fireEvent.click(screen.getByLabelText(/sound effects enabled/i));

        fireEvent.click(screen.getByRole('button', { name: /save configuration/i }));

        expect(await screen.findByRole('status')).toHaveTextContent(/persisted successfully/i);

        const putCall = globalThis.fetch.mock.calls.find(([, opts]) => opts?.method === 'PUT');
        expect(putCall).toBeTruthy();
        const sentPayload = JSON.parse(putCall[1].body);
        expect(sentPayload).toEqual({
            name: 'Ananya V.',
            profile: {
                target_role: 'Distributed Systems Engineer',
                target_level: 'Senior',
                experience_years: 5,
                primary_language: 'Go',
            },
            preferences: {
                theme: 'dark',
                timed_mode_default: true,
                sound_enabled: true,
            },
        });

        expect(screen.getByLabelText(/target seniority level/i)).toHaveValue('Senior');
        expect(screen.getByLabelText(/interface theme/i)).toHaveValue('dark');
        expect(screen.getByLabelText(/enable timed mode by default/i)).toBeChecked();
        expect(screen.getByLabelText(/sound effects enabled/i)).toBeChecked();
    });

    it('requires DELETE confirmation and password, handles wrong password, and deletes account cleanly', async () => {
        globalThis.fetch = vi.fn().mockImplementation((url, options = {}) => {
            if (String(url).includes('/auth/me') && options.method === 'DELETE') {
                const body = JSON.parse(options.body);
                if (body.password !== 'ValidPassword123!') {
                    return Promise.resolve({
                        ok: false,
                        status: 403,
                        json: () => Promise.resolve({ detail: 'Incorrect password. Account deletion aborted.' }),
                    });
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ success: true }),
                });
            }
            if (String(url).includes('/auth/me')) {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve(currentUser),
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({}),
            });
        });

        render(
            <MemoryRouter initialEntries={['/settings']}>
                <AuthProvider>
                    <Routes>
                        <Route path="/settings" element={<SettingsPage />}/>
                        <Route path="/login" element={<div>Login Redirect Destination</div>}/>
                    </Routes>
                </AuthProvider>
            </MemoryRouter>
        );

        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Ananya Verma');
        });

        // Open confirmation panel
        fireEvent.click(screen.getByRole('button', { name: /delete account/i }));

        // Invalid confirmation text
        fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'nope' } });
        fireEvent.change(screen.getByLabelText(/current password/i), { target: { value: 'ValidPassword123!' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm account deletion/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/type DELETE/i);
        expect(localStorage.getItem('preppulse_token')).toBe('valid_token');

        // Wrong password returns 403 and preserves session
        fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } });
        fireEvent.change(screen.getByLabelText(/current password/i), { target: { value: 'WrongPwd' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm account deletion/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect password/i);
        expect(localStorage.getItem('preppulse_token')).toBe('valid_token');

        // Valid confirmation + password deletes account, clears localStorage, and redirects to /login
        fireEvent.change(screen.getByLabelText(/current password/i), { target: { value: 'ValidPassword123!' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm account deletion/i }));

        expect(await screen.findByText('Login Redirect Destination')).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBeNull();
    });
});
