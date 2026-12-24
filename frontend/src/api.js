const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const SCORECARD_CACHE_KEY = 'krikbuzz_last_scorecard';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveAuth(token, user) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

export function clearAuth() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export function cacheScorecard(matchId, scorecard) {
  try {
    localStorage.setItem(`${SCORECARD_CACHE_KEY}_${matchId}`, JSON.stringify(scorecard));
  } catch {
    // ignore
  }
}

export function getCachedScorecard(matchId) {
  try {
    const raw = localStorage.getItem(`${SCORECARD_CACHE_KEY}_${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const activeToken = token !== undefined ? token : getStoredToken();
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  signup: (payload) => request('/api/auth/signup', { method: 'POST', body: payload, token: '' }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload, token: '' }),
  me: () => request('/api/auth/me'),
  getMatches: () => request('/api/matches'),
  getMatch: (id) => request(`/api/matches/${encodeURIComponent(id)}`),
  getBalls: (id, since = 0) => request(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}`),
  getLeaderboard: (id) => request(`/api/matches/${encodeURIComponent(id)}/leaderboard`),
  getMyPredictions: (id) => request(`/api/matches/${encodeURIComponent(id)}/predictions/me`),
  submitPrediction: (id, payload) =>
    request(`/api/matches/${encodeURIComponent(id)}/predictions`, { method: 'POST', body: payload }),
  getChat: (id) => request(`/api/matches/${encodeURIComponent(id)}/chat`),
  sendChat: (id, text) =>
    request(`/api/matches/${encodeURIComponent(id)}/chat`, { method: 'POST', body: { text } }),
  askMatch: (id, question) =>
    request(`/api/matches/${encodeURIComponent(id)}/ask`, { method: 'POST', body: { question } }),
  simulateBall: (id, body = {}) =>
    request(`/api/matches/${encodeURIComponent(id)}/simulate`, { method: 'POST', body }),
};
