import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Routes, Route } from 'react-router-dom';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { AuthProvider, useAuth } from '../lib/authContext';
import { api } from '../lib/api';

describe('Authentication Form Validation & Behavior', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
        globalThis.fetch = vi.fn().mockImplementation(() => Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({}),
        }));
    });

    it('renders login form with fields and demo quick-fill buttons', () => {
        render(<BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>);
        expect(screen.getByText(/sign in to access your calibrated mock arena/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/candidate email/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /fill admin/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /fill candidate/i })).toBeInTheDocument();
    });

    it('pre-fills credentials when demo button is clicked', () => {
        render(<BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>);
        const demoBtn = screen.getByRole('button', { name: /fill candidate/i });
        fireEvent.click(demoBtn);
        const emailInput = screen.getByLabelText(/candidate email/i);
        const passwordInput = screen.getByLabelText(/password/i);
        expect(emailInput.value).toBe('arjun.patel@example.com');
        expect(passwordInput.value).toBe('ValidPassword123!');
    });

    it('pre-fills credentials when admin button is clicked', () => {
        render(<BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>);
        const adminBtn = screen.getByRole('button', { name: /fill admin/i });
        fireEvent.click(adminBtn);
        const emailInput = screen.getByLabelText(/candidate email/i);
        const passwordInput = screen.getByLabelText(/password/i);
        expect(emailInput.value).toBe('admin@preppulse.ai');
        expect(passwordInput.value).toBe('AdminPassword123!');
    });

    it('shows validation error on login with invalid email format', async () => {
        render(<BrowserRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </BrowserRouter>);
        fireEvent.change(screen.getByLabelText(/candidate email/i), { target: { value: 'invalid-email' } });
        fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'ValidPassword123!' } });
        fireEvent.click(screen.getByRole('button', { name: /sign in to arena/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/valid email address/i);
    });

    it('validates registration form and registers candidate on valid submit', async () => {
        globalThis.fetch = vi.fn().mockImplementation((url) => {
            if (String(url).includes('/auth/register')) {
                return Promise.resolve({
                    ok: true,
                    status: 201,
                    json: () => Promise.resolve({
                        access_token: 'new_jwt_token',
                        token_type: 'bearer',
                        user: {
                            id: 'user-1',
                            name: 'Kavita Rao',
                            email: 'kavita@example.com',
                            profile: { target_role: 'Distributed Systems Architect', target_level: 'Senior', experience_years: 4, primary_language: 'Java' },
                        },
                    }),
                });
            }
            return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({ id: 'user-1', name: 'Kavita Rao', email: 'kavita@example.com', profile: {} }),
            });
        });

        render(<MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <Routes>
            <Route path="/register" element={<RegisterPage />}/>
            <Route path="/dashboard" element={<div>Candidate Dashboard</div>}/>
          </Routes>
        </AuthProvider>
      </MemoryRouter>);

        fireEvent.change(screen.getByLabelText(/candidate full name/i), { target: { value: 'Kavita Rao' } });
        fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'kavita@example.com' } });
        fireEvent.change(screen.getByLabelText(/password/i), { target: { value: '123' } });
        fireEvent.click(screen.getByRole('button', { name: /initialize profile/i }));

        expect(await screen.findByRole('alert')).toHaveTextContent(/at least 6 characters/i);

        fireEvent.change(screen.getByLabelText(/password/i), { target: { value: 'SecurePassword123!' } });
        fireEvent.click(screen.getByRole('button', { name: /initialize profile/i }));

        expect(await screen.findByText('Candidate Dashboard')).toBeInTheDocument();
        expect(localStorage.getItem('preppulse_token')).toBe('new_jwt_token');
    });

    it('clears auth session on logout and on 401 unauthorized API response', async () => {
        localStorage.setItem('preppulse_token', 'active_token');
        globalThis.fetch = vi.fn().mockImplementation((url) => {
            if (String(url).includes('/auth/me')) {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ id: 'u1', name: 'Arjun Patel', email: 'arjun@example.com', profile: {} }),
                });
            }
            if (String(url).includes('/auth/logout')) {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: () => Promise.resolve({ success: true }),
                });
            }
            return Promise.resolve({
                ok: false,
                status: 401,
                json: () => Promise.resolve({ detail: 'Access token has expired.' }),
            });
        });

        const AuthProbe = () => {
            const { isAuthenticated, user, logout } = useAuth();
            return (<div>
          <span data-testid="auth-status">{isAuthenticated ? `authed:${user?.name}` : 'guest'}</span>
          <button onClick={() => logout()}>Logout Now</button>
          <button onClick={() => api.dashboard.getMetrics().catch(() => {})}>Trigger 401</button>
        </div>);
        };

        render(<AuthProvider><AuthProbe /></AuthProvider>);
        expect(await screen.findByTestId('auth-status')).toHaveTextContent('authed:Arjun Patel');

        fireEvent.click(screen.getByText('Trigger 401'));
        await waitFor(() => {
            expect(screen.getByTestId('auth-status')).toHaveTextContent('guest');
        });
        expect(localStorage.getItem('preppulse_token')).toBeNull();
    });
});
