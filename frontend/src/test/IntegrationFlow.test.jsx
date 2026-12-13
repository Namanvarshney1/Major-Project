import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../lib/authContext';
import { ProtectedRoute, PublicOnlyRoute } from '../features/auth/ProtectedRoute';
import { AppLayout } from '../components/layout/AppLayout';
import { RegisterPage } from '../features/auth/RegisterPage';
import { LoginPage } from '../features/auth/LoginPage';
import { SettingsPage } from '../features/settings/SettingsPage';

describe('Phase F: Frontend End-to-End User Flow & Layout Integration', () => {
    let dbUser;
    let activeToken;

    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        dbUser = null;
        activeToken = null;

        globalThis.fetch = vi.fn().mockImplementation((url, options = {}) => {
            const path = String(url);
            const method = options.method || 'GET';
            const authHeader = options.headers?.Authorization || '';

            if (path.endsWith('/auth/register') && method === 'POST') {
                const body = JSON.parse(options.body);
                dbUser = {
                    id: 'u-e2e-1',
                    name: body.name,
                    email: body.email,
                    profile: body.profile || {},
                    preferences: { theme: 'light', timed_mode_default: true, sound_enabled: true },
                };
                activeToken = 'jwt-e2e-1';
                return Promise.resolve({
                    ok: true,
                    status: 201,
                    json: () => Promise.resolve({ access_token: activeToken, token_type: 'bearer', user: dbUser }),
                });
            }

            if (path.endsWith('/auth/login') && method === 'POST') {
                const body = JSON.parse(options.body);
                if (!dbUser || body.email !== dbUser.email) {
                    return Promise.resolve({
                        ok: false,
                        status: 401,
                        json: () => Promise.resolve({ detail: 'Invalid email or password.' }),
                    });
                }
                activeToken = 'jwt-e2e-2';
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ access_token: activeToken, token_type: 'bearer', user: dbUser }),
                });
            }

            if (path.endsWith('/auth/logout') && method === 'POST') {
                activeToken = null;
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ success: true }),
                });
            }

            if (path.endsWith('/auth/me')) {
                if (!activeToken || authHeader !== `Bearer ${activeToken}` || !dbUser) {
                    return Promise.resolve({
                        ok: false,
                        status: 401,
                        json: () => Promise.resolve({ detail: 'Not authenticated.' }),
                    });
                }
                if (method === 'GET') {
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve(dbUser),
                    });
                }
                if (method === 'PUT') {
                    const body = JSON.parse(options.body);
                    dbUser = {
                        ...dbUser,
                        name: body.name ?? dbUser.name,
                        profile: { ...dbUser.profile, ...body.profile },
                        preferences: { ...dbUser.preferences, ...body.preferences },
                    };
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve(dbUser),
                    });
                }
                if (method === 'DELETE') {
                    const body = JSON.parse(options.body || '{}');
                    if (body.confirmation !== 'DELETE' || body.password !== 'Secret123!') {
                        return Promise.resolve({
                            ok: false,
                            status: 403,
                            json: () => Promise.resolve({ detail: 'Incorrect password.' }),
                        });
                    }
                    dbUser = null;
                    activeToken = null;
                    return Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () => Promise.resolve({ success: true }),
                    });
                }
            }

            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({}),
            });
        });
    });

    it('completes register -> dashboard -> settings update -> logout -> login -> account delete flow', async () => {
        const AppShell = () => (
            <AuthProvider>
                <Routes>
                    <Route path="/login" element={<PublicOnlyRoute><LoginPage /></PublicOnlyRoute>}/>
                    <Route path="/register" element={<PublicOnlyRoute><RegisterPage /></PublicOnlyRoute>}/>
                    <Route path="/dashboard" element={<ProtectedRoute><AppLayout><div>Protected Dashboard View</div></AppLayout></ProtectedRoute>}/>
                    <Route path="/settings" element={<ProtectedRoute><AppLayout><SettingsPage /></AppLayout></ProtectedRoute>}/>
                </Routes>
            </AuthProvider>
        );

        render(
            <MemoryRouter initialEntries={['/register']}>
                <AppShell />
            </MemoryRouter>
        );

        // 1. Register
        fireEvent.change(screen.getByLabelText(/candidate full name/i), { target: { value: 'Riya Sen' } });
        fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'riya.sen@example.com' } });
        fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'Secret123!' } });
        fireEvent.click(screen.getByRole('button', { name: /initialize profile/i }));

        expect(await screen.findByText('Protected Dashboard View')).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBe('jwt-e2e-1');

        // 2. Navigate to Settings via Sidebar link and verify responsive mobile menu button exists
        expect(screen.getByRole('button', { name: /open navigation menu/i })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('link', { name: /^settings$/i }));

        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Riya Sen');
        });

        // 3. Update profile & preferences
        fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Riya Sen Updated' } });
        fireEvent.change(screen.getByLabelText(/interface theme/i), { target: { value: 'ivory' } });
        fireEvent.click(screen.getByRole('button', { name: /save configuration/i }));

        expect(await screen.findByRole('status')).toHaveTextContent(/persisted successfully/i);
        expect(dbUser.name).toBe('Riya Sen Updated');
        expect(dbUser.preferences.theme).toBe('ivory');

        // 4. Log out from Sidebar
        fireEvent.click(screen.getByTitle('Log Out'));
        expect(await screen.findByText(/sign in to access your calibrated mock arena/i)).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBeNull();

        // 5. Log back in
        fireEvent.change(screen.getByLabelText(/candidate email/i), { target: { value: 'riya.sen@example.com' } });
        fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'Secret123!' } });
        fireEvent.click(screen.getByRole('button', { name: /sign in to arena/i }));

        expect(await screen.findByText('Protected Dashboard View')).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBe('jwt-e2e-2');

        // 6. Navigate to Settings and delete account
        fireEvent.click(screen.getByRole('link', { name: /^settings$/i }));
        await waitFor(() => {
            expect(screen.getByLabelText(/full name/i)).toHaveValue('Riya Sen Updated');
        });

        fireEvent.click(screen.getByRole('button', { name: /delete account/i }));
        fireEvent.change(screen.getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } });
        fireEvent.change(screen.getByLabelText(/current password/i), { target: { value: 'Secret123!' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm account deletion/i }));

        expect(await screen.findByText(/sign in to access your calibrated mock arena/i)).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBeNull();
        expect(dbUser).toBeNull();
    });
});
