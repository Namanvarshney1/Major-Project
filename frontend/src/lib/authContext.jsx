/**
 * PrepPulse Authentication React Context & Hook
 */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api } from './api';
const AuthContext = createContext(undefined);
export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [token, setToken] = useState(() => localStorage.getItem('preppulse_token'));
    const [isLoading, setIsLoading] = useState(true);
    const [loggedOut, setLoggedOut] = useState(false);
    const clearSession = useCallback(() => {
        localStorage.removeItem('preppulse_token');
        localStorage.removeItem('preppulse_user');
        setToken(null);
        setUser(null);
    }, []);
    const fetchUserProfile = useCallback(async () => {
        const storedToken = localStorage.getItem('preppulse_token');
        if (!storedToken) {
            setUser(null);
            setIsLoading(false);
            return;
        }
        try {
            const userData = await api.auth.getProfile();
            setUser(userData);
        }
        catch {
            clearSession();
        }
        finally {
            setIsLoading(false);
        }
    }, [clearSession]);
    useEffect(() => {
        api.setUnauthorizedHandler(() => {
            clearSession();
        });
        return () => api.setUnauthorizedHandler(null);
    }, [clearSession]);
    useEffect(() => {
        let active = true;
        const load = async () => {
            const storedToken = localStorage.getItem('preppulse_token');
            if (!storedToken) {
                if (active) {
                    setUser(null);
                    setIsLoading(false);
                }
                return;
            }
            try {
                const userData = await api.auth.getProfile();
                if (active) {
                    setUser(userData);
                }
            }
            catch {
                if (active) {
                    clearSession();
                }
            }
            finally {
                if (active) {
                    setIsLoading(false);
                }
            }
        };
        load();
        return () => {
            active = false;
        };
    }, [token, clearSession]);
    const login = async (email, password) => {
        const data = await api.auth.login({ email: email.trim().toLowerCase(), password });
        localStorage.setItem('preppulse_token', data.access_token);
        setLoggedOut(false);
        setToken(data.access_token);
        setUser(data.user);
        setIsLoading(false);
        return data;
    };
    const register = async (name, email, password, profile) => {
        const data = await api.auth.register({
            name: name.trim(),
            email: email.trim().toLowerCase(),
            password,
            profile,
        });
        localStorage.setItem('preppulse_token', data.access_token);
        setLoggedOut(false);
        setToken(data.access_token);
        setUser(data.user);
        setIsLoading(false);
        return data;
    };
    const logout = async () => {
        setLoggedOut(true);
        const currentToken = localStorage.getItem('preppulse_token');
        if (currentToken) {
            try {
                await api.auth.logout();
            }
            catch {
                // Best-effort server revocation; always clear local session
            }
        }
        clearSession();
    };
    const refreshUser = async () => {
        await fetchUserProfile();
    };
    return (<AuthContext.Provider value={{
            user,
            token,
            isAuthenticated: !!token && !!user,
            isLoading,
            loggedOut,
            login,
            register,
            logout,
            refreshUser,
        }}>
      {children}
    </AuthContext.Provider>);
};
export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
