const API_BASE_URL = '/api/v1';
class ApiClient {
    constructor() {
        this.unauthorizedHandler = null;
    }
    setUnauthorizedHandler(handler) {
        this.unauthorizedHandler = typeof handler === 'function' ? handler : null;
    }
    getToken() {
        return localStorage.getItem('preppulse_token');
    }
    async request(endpoint, options = {}) {
        const token = this.getToken();
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers,
        };
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        const response = await fetch(`${API_BASE_URL}${endpoint}`, {
            ...options,
            headers,
        });
        if (!response.ok) {
            let errorMessage = `Request failed (${response.status})`;
            try {
                const errorData = await response.json();
                if (errorData.detail) {
                    if (typeof errorData.detail === 'string') {
                        errorMessage = errorData.detail;
                    }
                    else if (Array.isArray(errorData.detail)) {
                        errorMessage = errorData.detail
                            .map((item) => item?.message || item?.msg || JSON.stringify(item))
                            .join(' ');
                    }
                    else {
                        errorMessage = JSON.stringify(errorData.detail);
                    }
                }
            }
            catch {
                // Fallback to status text
            }
            const isAuthCredentialRoute = endpoint === '/auth/login' || endpoint === '/auth/register';
            if (response.status === 401 && !isAuthCredentialRoute && this.unauthorizedHandler) {
                this.unauthorizedHandler();
            }
            const err = new Error(errorMessage);
            err.status = response.status;
            throw err;
        }
        if (response.status === 204) {
            return null;
        }
        return response.json();
    }
    // Auth Endpoints
    auth = {
        register: (data) => this.request('/auth/register', {
            method: 'POST',
            body: JSON.stringify(data),
        }),
        login: (data) => this.request('/auth/login', {
            method: 'POST',
            body: JSON.stringify(data),
        }),
        logout: () => this.request('/auth/logout', {
            method: 'POST',
        }),
        getProfile: () => this.request('/auth/me'),
        updateProfile: (data) => this.request('/auth/me', {
            method: 'PUT',
            body: JSON.stringify(data),
        }),
        deleteAccount: (data) => this.request('/auth/me', {
            method: 'DELETE',
            body: data ? JSON.stringify(data) : undefined,
        }),
    };
    // Interview Endpoints
    interviews = {
        create: (data, idempotencyKey = null) => this.request('/interviews/', {
            method: 'POST',
            headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
            body: JSON.stringify(idempotencyKey ? { ...data, idempotency_key: idempotencyKey } : data),
        }),
        getActive: () => this.request('/interviews/active'),
        getById: (id) => this.request(`/interviews/${id}`),
        skip: (id, questionId = null) => this.request(`/interviews/${id}/skip`, {
            method: 'POST',
            body: JSON.stringify(questionId ? { question_id: questionId } : {}),
        }),
        end: (id, reason = 'manual') => this.request(`/interviews/${id}/end`, {
            method: 'POST',
            body: JSON.stringify({ reason }),
        }),
        saveAnswer: (interviewId, questionId, answerText, timeSpentSeconds = 0, updateIndex = true) => this.request(`/interviews/${interviewId}/questions/${questionId}/save`, {
            method: 'POST',
            body: JSON.stringify({
                answer_text: answerText,
                time_spent_seconds: timeSpentSeconds,
                update_index: updateIndex,
            }),
        }),
        submitAnswer: (interviewId, questionId, answerText, timeSpentSeconds = 0) => this.request(`/interviews/${interviewId}/questions/${questionId}/answer`, {
            method: 'POST',
            body: JSON.stringify({
                answer_text: answerText,
                time_spent_seconds: timeSpentSeconds,
            }),
        }),
        completeEvaluation: (interviewId) => this.request(`/interviews/${interviewId}/complete-evaluation`, {
            method: 'POST',
        }),
        retryEvaluation: (interviewId) => this.request(`/interviews/${interviewId}/retry-evaluation`, {
            method: 'POST',
        }),
        getEvaluation: (interviewId, questionId) => this.request(`/interviews/${interviewId}/questions/${questionId}/evaluation`),
        getReport: (interviewId) => this.request(`/interviews/${interviewId}/report`),
    };
    // Dashboard Endpoints
    dashboard = {
        getMetrics: () => this.request('/dashboard/'),
    };
    // AI Coach Endpoints
    coach = {
        getRecommendation: () => this.request('/coach/'),
    };
    // Analytics & DNA Endpoints
    analytics = {
        getDna: () => this.request('/analytics/dna'),
        getSkillTree: () => this.request('/analytics/skill-tree'),
    };
    // Gamification Endpoints
    gamification = {
        getAchievements: () => this.request('/gamification/achievements'),
        getStreak: () => this.request('/gamification/streak'),
    };
    // History Endpoints
    history = {
        list: (params = {}) => {
            const search = new URLSearchParams();
            if (params.status)
                search.append('status', params.status);
            if (params.difficulty)
                search.append('difficulty', params.difficulty);
            if (params.role)
                search.append('role', params.role);
            if (params.limit)
                search.append('limit', String(params.limit));
            if (params.skip)
                search.append('skip', String(params.skip));
            const qs = search.toString();
            return this.request(`/history/${qs ? `?${qs}` : ''}`);
        },
    };
}
export const api = new ApiClient();
