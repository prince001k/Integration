import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import axios from 'axios';
import './index.css'
import App from './App.jsx'

// --- Global API Setup ---
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const originalFetch = window.fetch;
let refreshPromise = null;

async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = originalFetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (res) => {
        if (res.ok) return res.json();
        // Fallback to dev-login in development when refresh cookie is missing/expired
        const devRes = await originalFetch(`${API_URL}/api/auth/dev-login`, {
          credentials: 'include',
        });
        if (!devRes.ok) throw new Error('Refresh failed');
        return devRes.json();
      })
      .then((data) => {
        if (data?.token) {
          localStorage.setItem('agentToken', data.token);
          if (data.agent) localStorage.setItem('currentAgent', JSON.stringify(data.agent));
          return data.token;
        }
        throw new Error('No token in refresh response');
      })
      .catch(() => null)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

// 1. Axios Interceptors
axios.interceptors.request.use(config => {
  const token = localStorage.getItem('agentToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

axios.interceptors.response.use(
  response => response,
  async error => {
    const originalRequest = error.config;
    if (error.response?.status === 401 && !originalRequest?._retry && !originalRequest?.url?.includes('/api/auth/refresh')) {
      originalRequest._retry = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return axios(originalRequest);
      }
    }
    return Promise.reject(error);
  }
);

// 2. Fetch Monkey-patch for fetch calls
window.fetch = async function(...args) {
  let [resource, config] = args;
  const isApiCall = typeof resource === 'string' && resource.includes('/api/');

  if (isApiCall) {
    config = { ...(config || {}) };
    config.headers = { ...(config.headers instanceof Headers ? Object.fromEntries(config.headers.entries()) : (config.headers || {})) };
    const token = localStorage.getItem('agentToken');
    if (token) {
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    args[1] = config;
  }

  let response = await originalFetch(...args);

  if (isApiCall && response.status === 401 && !resource.includes('/api/auth/refresh') && !resource.includes('/api/auth/login')) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      config.headers['Authorization'] = `Bearer ${newToken}`;
      args[1] = config;
      response = await originalFetch(...args);
    }
  }

  return response;
};
// ------------------------

const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || 'dummy-client-id';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <GoogleOAuthProvider clientId={clientId}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </GoogleOAuthProvider>
  </StrictMode>,
)
