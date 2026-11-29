import { useState, useEffect, useRef, useCallback } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Send, X, AlertCircle, MessageCircle, Heart, Video, Bell, Activity, Globe, Smartphone, Zap, Tag, User, Flag, ChevronDown, Sparkles, TriangleAlert, Calendar as CalendarIcon, Settings, LogOut, Search, Paperclip, Image, Filter, Menu, AtSign } from 'lucide-react';
import io from 'socket.io-client';
import Dashboard from './Dashboard';
import CalendarTab from './CalendarTab';
import SettingsTab from './SettingsTab';
import MentionsTab from './MentionsTab';

// Reads from .env (local) or .env.production (GitHub Pages build)
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const socket = io(API_URL);

// Automatically attaches the stored agentToken to every fetch request
const authenticatedFetch = async (url, options = {}) => {
  const token = localStorage.getItem('agentToken');
  const headers = { ...options.headers };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return fetch(url, { ...options, headers });
};

// ─── Shared parser for encoded message tags ───────────────────────────────────
// Text format stored in DB:
//   [Comment]: <comment> |||LINK|||<permalink>|||IMAGE|||<thumbnailUrl>|||AVATAR|||<avatarUrl>
// Each section is optional. Always strip tags in reverse order (AVATAR last appended → strip first).
function parseMessageTags(rawText) {
  let text = rawText || '';
  let avatar = null;
  let link = null;
  let thumbnail = null;

  // 1. Strip |||AVATAR||| (always appended last in backend)
  if (text.includes('|||AVATAR|||')) {
    const [before, after] = text.split('|||AVATAR|||');
    text = before;                        // discard avatar from main text
    avatar = after?.trim() || null;
  }

  // 2. Strip |||LINK||| and optional |||IMAGE||||
  if (text.includes('|||LINK|||')) {
    const [msgPart, linkPart] = text.split('|||LINK|||');
    text = msgPart;                       // pure comment text now
    if (linkPart && linkPart.includes('|||IMAGE|||')) {
      const [l, t] = linkPart.split('|||IMAGE|||');
      link = l?.trim() || null;
      thumbnail = t?.trim() || null;
    } else {
      link = linkPart?.trim() || null;
    }
  }

  // Validate link is an actual URL to avoid broken hrefs
  if (link && !link.startsWith('http')) link = null;
  if (thumbnail && !thumbnail.startsWith('http')) thumbnail = null;
  if (avatar && !avatar.startsWith('http')) avatar = null;

  return { text: text.trim(), link, thumbnail, avatar };
}

// Safe date formatter — never shows "Invalid Date"
function formatTime(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Make FB User IDs friendlier — "FB User 284952..." → "Facebook Customer"
function friendlyName(name) {
  if (!name) return 'Customer';
  if (/^(FB User|User)\s+\d+/.test(name)) return 'Facebook Customer';
  if (/^IG User\s+\d+/.test(name)) return 'Instagram Customer';
  return name;
}
// ─────────────────────────────────────────────────────────────────────────────

// Sentiment badge helper (clean monochrome + semantic dot, no emojis)
function SentimentBadge({ sentiment }) {
  if (!sentiment || sentiment === 'neutral') return null;
  const cfg = {
    positive: { label: 'Positive', dot: 'bg-emerald-500', cls: 'bg-emerald-50/80 text-emerald-700 border-emerald-200' },
    negative: { label: 'Urgent', dot: 'bg-rose-500', cls: 'bg-rose-50/80 text-rose-700 border-rose-200' },
  };
  const { label, dot, cls } = cfg[sentiment] || {};
  if (!label) return null;
  return (
    <span className={`inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border ${cls} leading-none`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

const VALID_TABS = ['dashboard', 'calendar', 'chats', 'mention', 'settings'];

function RootRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const tab = params.get('tab');
  const targetTab = VALID_TABS.includes(tab) ? tab : 'dashboard';
  params.delete('tab');
  const remainingQuery = params.toString();
  return <Navigate to={`/${targetTab}${remainingQuery ? `?${remainingQuery}` : ''}`} replace />;
}

function MainApp({ currentAgent }) {
  const [users, setUsers] = useState([]);
  const usersRef = useRef([]);
  const [activeUserId, setActiveUserId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [notification, setNotification] = useState(null);
  
  const location = useLocation();
  const navigate = useNavigate();
  const pathSegment = location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0];
  const activeTab = VALID_TABS.includes(pathSegment) ? pathSegment : 'dashboard';
  const setActiveTab = useCallback((tab) => {
    navigate(`/${tab}`);
  }, [navigate]);
  const [globalNotifications, setGlobalNotifications] = useState([]);
  const [convMeta, setConvMeta] = useState(null); // priority, tags, sentiment, slaBreached, assignedTo
  const [quickReplies, setQuickReplies] = useState([]);

  // ── Ticket Fields & Properties controls ───────────────────────
  const [ticketFields, setTicketFields] = useState([]);
  const [ticketFieldValues, setTicketFieldValues] = useState({}); // { fieldId: value }
  const [agentsList, setAgentsList] = useState([]);
  const [tagInput, setTagInput] = useState('');
  const [showTagSuggestions, setShowTagSuggestions] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [crisisAlert, setCrisisAlert] = useState(null);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [activeView, setActiveView] = useState('all');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [filterSort, setFilterSort] = useState('latest');

  const [showViews, setShowViews] = useState(true);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const [notifFilterTab, setNotifFilterTab] = useState('all'); // 'all' | 'instagram' | 'facebook'
  const notifDropdownRef = useRef(null);
  const messagesEndRef = useRef(null);
  const previousMessagesCount = useRef(0);
  const previousUsersUpdate = useRef({});
  const userHasScrolled = useRef(false);

  // Close notification popover when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(e.target)) {
        setShowNotifDropdown(false);
      }
    };
    if (showNotifDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showNotifDropdown]);

  // Request browser notification permission on load
  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission !== 'granted' && Notification.permission !== 'denied') {
      Notification.requestPermission();
    }
  }, []);

  // Join Socket.IO organization room
  useEffect(() => {
    if (currentAgent?.organizationId) {
      socket.emit('join_org', currentAgent.organizationId);
    }
  }, [currentAgent?.organizationId]);

  // Per-agent connection check — is this agent integrated with any social account?
  const [hasConnections, setHasConnections] = useState(null); // null = still checking

  useEffect(() => {
    const agentId = currentAgent?.id;
    if (!agentId) { setHasConnections(true); return; }
    authenticatedFetch(`${API_URL}/api/integrations/status?agentId=${agentId}`)
      .then(r => r.json())
      .then(data => {
        const connected = data.fbConnected || data.igConnected || (data.connections?.length > 0);
        setHasConnections(connected);
      })
      .catch(() => setHasConnections(true));
  }, [currentAgent]);

  // Poll for users and notifications every 5 seconds — only if agent has integrations
  useEffect(() => {
    if (hasConnections === null) return; // still checking
    if (!hasConnections) return;         // no integrations — don't load global data
    fetchUsers();
    fetchGlobalNotifications();
    const interval = setInterval(() => {
      fetchUsers();
      fetchGlobalNotifications();
    }, 5000);
    return () => clearInterval(interval);
  }, [hasConnections]);

  // Poll for messages of the active user every 3 seconds
  useEffect(() => {
    if (!activeUserId) return;
    
    fetchMessages(activeUserId);
    const interval = setInterval(() => fetchMessages(activeUserId), 3000);
    return () => clearInterval(interval);
  }, [activeUserId]);

  // Only auto-scroll when new messages arrive, not on every poll refresh
  useEffect(() => {
    const newCount = messages.length;
    const prevCount = previousMessagesCount.current;
    if (newCount > prevCount) {
      // New message arrived — scroll to bottom and reset user scroll flag
      userHasScrolled.current = false;
      scrollToBottom();
    }
    previousMessagesCount.current = newCount;
  }, [messages]);

  // Socket.io real-time listeners for Instagram & Facebook
  useEffect(() => {
    const handleNewIgMessage = (data) => {
      if (data?.organizationId && currentAgent?.organizationId && data.organizationId !== currentAgent.organizationId) return;
      showNotification(`New Instagram message${data?.name ? ` from ${data.name}` : ''}`);
      fetchUsers();
      fetchGlobalNotifications();
      if (activeUserId && String(activeUserId) === String(data?.userId)) {
        fetchMessages(activeUserId);
      }
    };

    const handleNewFbMessage = (data) => {
      if (data?.organizationId && currentAgent?.organizationId && data.organizationId !== currentAgent.organizationId) return;
      showNotification(`New Facebook message from ${data.name}`);
      fetchUsers(); // Refresh sidebar order
      if (activeUserId && String(activeUserId) === String(data.senderId)) {
        fetchMessages(data.senderId);
      }
    };

    const handleNewFbComment = (data) => {
      if (data?.organizationId && currentAgent?.organizationId && data.organizationId !== currentAgent.organizationId) return;
      showNotification(`New Facebook comment from ${data.fromName}`);
      fetchGlobalNotifications();
    };

    socket.on('new_message', handleNewIgMessage);
    socket.on('fb_new_message', handleNewFbMessage);
    socket.on('fb_new_comment', handleNewFbComment);

    const handleCrisis = (data) => {
      setCrisisAlert(data.message);
      setTimeout(() => setCrisisAlert(null), 10000);
    };
    socket.on('crisis_alert', handleCrisis);

    return () => {
      socket.off('new_message', handleNewIgMessage);
      socket.off('fb_new_message', handleNewFbMessage);
      socket.off('fb_new_comment', handleNewFbComment);
      socket.off('crisis_alert', handleCrisis);
    };
  }, [activeUserId, currentAgent?.organizationId]);

  // Fetch conversation metadata when active user changes (do NOT depend on users array or it resets every 5s)
  useEffect(() => {
    setConvMeta(null);
    setSummary(null);
    setTicketFieldValues({});
    if (!activeUserId) return;
    const activeUser = usersRef.current.find(u => u.id === activeUserId);
    const platform = activeUser?.platform || 'instagram';
    authenticatedFetch(`${API_URL}/api/conversation/${platform}/${activeUserId}`)
      .then(r => r.json()).then(setConvMeta).catch(() => {});
    // Fetch ticket field values for this conversation
    authenticatedFetch(`${API_URL}/api/ticket-field-values/${activeUserId}?platform=${platform}`)
      .then(r => r.ok ? r.json() : [])
      .then(vals => {
        const map = {};
        (Array.isArray(vals) ? vals : []).forEach(v => { map[v.fieldId] = v.value ?? ''; });
        setTicketFieldValues(map);
      }).catch(() => {});
  }, [activeUserId]);

  // Fetch ticket field definitions & agents on load and whenever entering chats
  useEffect(() => {
    if (activeTab === 'chats' || ticketFields.length === 0) {
      authenticatedFetch(`${API_URL}/api/ticket-fields`)
        .then(r => r.ok ? r.json() : [])
        .then(d => setTicketFields(Array.isArray(d) ? d : []))
        .catch(() => {});
      authenticatedFetch(`${API_URL}/api/agents`)
        .then(r => r.ok ? r.json() : [])
        .then(d => setAgentsList(Array.isArray(d) ? d : []))
        .catch(() => {});
    }
  }, [activeTab]);

  useEffect(() => {
    authenticatedFetch(`${API_URL}/api/quick-replies`).then(r => r.json()).then(setQuickReplies).catch(() => {});
  }, []);

  const updateConvMeta = async (updates) => {
    if (!activeUserId) return;
    const activeUser = usersRef.current.find(u => u.id === activeUserId);
    const platform = activeUser?.platform || 'instagram';
    await authenticatedFetch(`${API_URL}/api/conversation/${platform}/${activeUserId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates)
    });
    setConvMeta(prev => ({ ...prev, ...updates }));
    fetchUsers();
  };

  // Save a single custom ticket field value
  const updateTicketFieldValue = async (fieldId, value) => {
    if (!activeUserId) return;
    const activeUser = usersRef.current.find(u => u.id === activeUserId);
    const platform = activeUser?.platform || 'instagram';
    setTicketFieldValues(prev => ({ ...prev, [fieldId]: value }));
    try {
      await authenticatedFetch(`${API_URL}/api/ticket-field-values`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fieldId, conversationId: activeUserId, platform, value }),
      });
    } catch (e) { console.error('Failed to save field value', e); }
  };

  const fetchSummary = async () => {
    if (!activeUserId) return;
    const activeUser = usersRef.current.find(u => u.id === activeUserId);
    const platform = activeUser?.platform || 'instagram';
    setSummaryLoading(true);
    try {
      const r = await authenticatedFetch(`${API_URL}/api/conversation/${platform}/${activeUserId}/summary`, { method: 'POST' });
      const d = await r.json();
      setSummary(d.summary);
    } finally { setSummaryLoading(false); }
  };

  const fetchUsers = async () => {
    try {
      const [igRes, fbRes] = await Promise.all([
        authenticatedFetch(`${API_URL}/api/users`).catch(() => ({ json: () => [] })),
        authenticatedFetch(`${API_URL}/api/fb/chats`).catch(() => ({ json: () => [] }))
      ]);
      const igData = igRes.ok ? await igRes.json() : [];
      const fbData = fbRes.ok ? await fbRes.json() : [];

      const igUsers = Array.isArray(igData) ? igData.map(u => ({ ...u, platform: 'instagram' })) : [];
      const fbUsers = Array.isArray(fbData) ? fbData.map(u => ({ ...u, platform: 'facebook' })) : [];
      
      const allUsers = [...igUsers, ...fbUsers].sort((a,b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt));
      
      usersRef.current = allUsers;
      setUsers(allUsers);

      // Check for new messages across all users to trigger a notification (Instagram polling fallback)
      allUsers.forEach(user => {
        const lastUpdate = previousUsersUpdate.current[user.id];
        if (lastUpdate && new Date(user.lastMessageAt) > new Date(lastUpdate) && user.platform === 'instagram') {
           showNotification(`New message from ${user.name}`);
        }
        previousUsersUpdate.current[user.id] = user.lastMessageAt;
      });

    } catch (error) {
      console.error('Error fetching users:', error);
    }
  };

  const fetchGlobalNotifications = async () => {
    try {
      const [igRes, fbRes] = await Promise.all([
        authenticatedFetch(`${API_URL}/api/notifications`).catch(() => ({ json: () => [] })),
        authenticatedFetch(`${API_URL}/api/fb/notifications`).catch(() => ({ json: () => [] }))
      ]);
      
      const igData = igRes.ok ? await igRes.json() : [];
      const fbData = fbRes.ok ? await fbRes.json() : [];

      const igNotifs = Array.isArray(igData) ? igData.map(n => ({ ...n, platform: 'instagram' })) : [];
      const fbNotifs = Array.isArray(fbData) ? fbData.map(n => ({
        id: n.id,
        user_id: n.fromId || n.from_id,
        user_name: n.fromName || n.from_name,
        user_profilePic: null,
        text: `[Comment]: ${n.message}`,
        timestamp: n.createdAt || n.created_at,
        platform: 'facebook'
      })) : [];

      const allNotifs = [...igNotifs, ...fbNotifs].sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 50);
      setGlobalNotifications(allNotifs);
    } catch (error) {
      console.error('Error fetching notifications:', error);
    }
  };

  const fetchMessages = async (userId) => {
    try {
      const activeUser = usersRef.current.find(u => u.id === userId);
      const isFb = activeUser?.platform === 'facebook';
      const endpoint = isFb ? `/api/fb/messages/${userId}` : `/api/messages/${userId}`;
      const response = await authenticatedFetch(`${API_URL}${endpoint}`);
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data)) setMessages(data);
    } catch (error) {
      console.error('Error fetching messages:', error);
    }
  };

  const showNotification = (text) => {
    // Show in-app toast
    setNotification(text);
    setTimeout(() => setNotification(null), 4000);

    // Show desktop notification
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('Unified Social App', { body: text });
    }
  };

  const sendMessage = async (e) => {
    e.preventDefault();
    if (!inputValue.trim() || !activeUserId) return;

    const newMessage = { text: inputValue, sender: 'agent' };
    setInputValue('');
    setMessages(prev => [...prev, { ...newMessage, id: Date.now(), timestamp: new Date().toISOString() }]);

    try {
      const activeUser = usersRef.current.find(u => u.id === activeUserId);
      const isFb = activeUser?.platform === 'facebook';
      const endpoint = isFb ? `/api/fb/messages/${activeUserId}` : `/api/messages/${activeUserId}`;
      await authenticatedFetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newMessage),
      });
      fetchMessages(activeUserId);
      fetchUsers();
      setConvMeta(prev => prev ? { ...prev, slaBreached: false, sla_breached: false } : prev);
    } catch (error) { console.error('Error sending message:', error); }
  };

  const sendMedia = async (file) => {
    if (!file || !activeUserId) return;
    const activeUser = users.find(u => u.id === activeUserId);
    const isFb = activeUser?.platform === 'facebook';
    const isVideo = file.type.startsWith('video/');
    const localPreview = URL.createObjectURL(file);
    const pendingId = Date.now();

    setMediaUploading(true);
    setMessages(prev => [...prev, {
      id: pendingId, sender: 'agent',
      text: isVideo ? '[video] __uploading__' : '[image] __uploading__',
      _localPreview: localPreview, _uploading: true,
      timestamp: new Date().toISOString()
    }]);

    try {
      const formData = new FormData();
      formData.append('media', file);
      const uploadRes = await authenticatedFetch(`${API_URL}/api/upload`, { method: 'POST', body: formData });
      if (!uploadRes.ok) throw new Error('Upload failed');
      const { url } = await uploadRes.json();
      const endpoint = isFb ? `/api/fb/messages/${activeUserId}/media` : `/api/messages/${activeUserId}/media`;
      await authenticatedFetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, type: isVideo ? 'video' : 'image' }),
      });
      setMessages(prev => prev.filter(m => m.id !== pendingId));
      fetchMessages(activeUserId);
    } catch (err) {
      console.error('Media send error:', err);
      setMessages(prev => prev.filter(m => m.id !== pendingId));
    } finally {
      setMediaUploading(false);
      URL.revokeObjectURL(localPreview);
    }
  };


  const scrollToBottom = () => {
    if (!userHasScrolled.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const activeUser = users.find(u => u.id === activeUserId);

  return (
    <div className="flex h-full w-full bg-[#fafafa] text-zinc-900 overflow-hidden">
      
      {/* ─── FIGMA / LINEAR STYLE LEFT WORKBENCH SIDEBAR ─── */}
      <aside className="w-[184px] bg-[#f4f4f5] flex flex-col border-r border-zinc-200 shrink-0 z-30 select-none">
        {/* Top Workspace Header */}
        <div className="h-[48px] px-3.5 border-b border-zinc-200 flex items-center justify-between">
          <div
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
          >
            <div className="w-6 h-6 rounded-[5px] bg-zinc-900 flex items-center justify-center text-white font-semibold text-xs shrink-0">
              N
            </div>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-zinc-900 truncate leading-none">
                NEXUS
              </p>
            </div>
          </div>
          <span className="text-[10px] font-mono-num font-medium px-1.5 py-0.5 rounded bg-zinc-200/80 text-zinc-600">
            PRO
          </span>
        </div>

        {/* Navigation Sections */}
        <nav className="flex-1 px-2.5 py-3 space-y-5 overflow-y-auto" aria-label="Primary Navigation">
          <div>
            <p className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
              Workspace
            </p>
            <div className="space-y-0.5">
              {[
                { key: 'dashboard', label: 'Analytics', shortcut: '1', icon: <Activity size={15} strokeWidth={1.75} /> },
                { key: 'calendar', label: 'Calendar', shortcut: '2', icon: <CalendarIcon size={15} strokeWidth={1.75} /> },
                { key: 'chats', label: 'Inbox', shortcut: '3', badge: users.length || null, icon: <MessageCircle size={15} strokeWidth={1.75} /> },
                { key: 'mention', label: 'Mentions', shortcut: '4', icon: <AtSign size={15} strokeWidth={1.75} /> },
              ].map(tab => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`w-full flex items-center justify-between h-[30px] px-2.5 rounded-[6px] text-[12.5px] cursor-pointer ${
                      isActive
                        ? 'bg-white text-zinc-950 font-semibold border border-zinc-200/90 shadow-[0_1px_1px_rgba(0,0,0,0.03)]'
                        : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span className={isActive ? 'text-[#0d99ff]' : 'text-zinc-500'}>{tab.icon}</span>
                      <span className="truncate">{tab.label}</span>
                    </span>
                    {tab.badge ? (
                      <span className="text-[10px] font-mono-num px-1.5 py-0.2 rounded bg-zinc-200/80 text-zinc-700 font-medium">
                        {tab.badge}
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono-num text-zinc-400">⌘{tab.shortcut}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
              System
            </p>
            <div className="space-y-0.5">
              {[
                { key: 'settings', label: 'Settings & Access', shortcut: '5', icon: <Settings size={15} strokeWidth={1.75} /> },
              ].map(tab => {
                const isActive = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`w-full flex items-center justify-between h-[30px] px-2.5 rounded-[6px] text-[12.5px] cursor-pointer ${
                      isActive
                        ? 'bg-white text-zinc-950 font-semibold border border-zinc-200/90 shadow-[0_1px_1px_rgba(0,0,0,0.03)]'
                        : 'text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span className={isActive ? 'text-[#0d99ff]' : 'text-zinc-500'}>{tab.icon}</span>
                      <span className="truncate">{tab.label}</span>
                    </span>
                    <span className="text-[10px] font-mono-num text-zinc-400">⌘{tab.shortcut}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Bottom Operator Footer */}
        <div
          onClick={() => setActiveTab('settings')}
          className="p-2.5 border-t border-zinc-200 flex items-center gap-2.5 cursor-pointer hover:bg-zinc-200/50"
        >
          <div className="relative w-7 h-7 rounded-md bg-zinc-200 border border-zinc-300/80 flex items-center justify-center text-[11px] font-semibold text-zinc-800 shrink-0">
            {(currentAgent?.name || 'A').slice(0, 2).toUpperCase()}
            <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-emerald-500 rounded-full ring-2 ring-[#f4f4f5]" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-semibold text-zinc-900 truncate leading-tight">
              {currentAgent?.name || 'Operator'}
            </p>
            <p className="text-[10px] text-zinc-500 truncate leading-tight">
              {currentAgent?.role || 'Admin'}
            </p>
          </div>
        </div>
      </aside>

      {/* ─── MAIN CONTENT AREA ─── */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        
        {/* TOP FIGMA-STYLE BREADCRUMB TOOLBAR */}
        <header className="h-[48px] bg-white border-b border-zinc-200 flex items-center justify-between px-5 shrink-0 z-30 relative">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-zinc-400 font-medium hidden sm:inline">
                NEXUS
              </span>
              <span className="text-zinc-300 hidden sm:inline">/</span>
              <h1 className="text-[13px] font-semibold text-zinc-900 tracking-tight">
                {{
                  dashboard: 'Analytics Overview',
                  calendar: 'Publishing Schedule',
                  chats: 'Omnichannel Inbox',
                  mention: 'Mentions',
                  settings: 'Settings & Access',
                }[activeTab] || activeTab}
              </h1>
            </div>
            {activeTab === 'chats' && (
              <div className="hidden md:flex items-center bg-zinc-100/80 focus-within:bg-white rounded-md px-2.5 h-[28px] w-56 border border-zinc-200 ml-2">
                <Search size={13} className="text-zinc-400 shrink-0" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={e => setChatSearch(e.target.value)}
                  placeholder="Filter conversations..."
                  className="bg-transparent border-none focus:outline-none text-xs ml-2 w-full text-zinc-800 placeholder-zinc-400"
                />
              </div>
            )}
          </div>

          {/* Top-Right Status & Notification Bell Popover */}
          <div className="flex items-center gap-2.5 relative" ref={notifDropdownRef}>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-1 rounded-md bg-zinc-50 text-zinc-600 border border-zinc-200">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              Realtime Sync
            </span>

            <button
              onClick={() => setShowNotifDropdown(v => !v)}
              title="Notifications"
              className={`relative w-[30px] h-[30px] rounded-md flex items-center justify-center border cursor-pointer ${
                showNotifDropdown
                  ? 'bg-zinc-900 border-zinc-900 text-white'
                  : 'bg-white hover:bg-zinc-100 border-zinc-200 text-zinc-700'
              }`}
            >
              <Bell size={14} />
              {globalNotifications.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-[#0d99ff] text-white text-[9px] font-mono-num font-semibold flex items-center justify-center border border-white">
                  {globalNotifications.length > 99 ? '99+' : globalNotifications.length}
                </span>
              )}
            </button>

            {showNotifDropdown && (
              <div className="absolute right-0 top-10 w-[360px] max-h-[480px] bg-white rounded-lg shadow-lg border border-zinc-200 flex flex-col overflow-hidden z-50">
                {/* Popover Header */}
                <div className="px-4 py-3 border-b border-zinc-100 flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-zinc-900">Notifications</h3>
                  <span className="text-[11px] font-mono-num text-zinc-400">
                    {globalNotifications.length} events
                  </span>
                </div>

                {/* Popover Underline Tabs */}
                <div className="px-4 border-b border-zinc-200 flex items-center gap-4 text-[12px] font-medium bg-zinc-50/50">
                  {[
                    { id: 'all', label: 'All Activity' },
                    { id: 'instagram', label: 'Instagram' },
                    { id: 'facebook', label: 'Facebook' },
                  ].map(t => (
                    <button
                      key={t.id}
                      onClick={() => setNotifFilterTab(t.id)}
                      className={`py-2 border-b-2 transition-colors cursor-pointer ${
                        notifFilterTab === t.id
                          ? 'border-zinc-900 text-zinc-900 font-semibold'
                          : 'border-transparent text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* Scrollable Notification List */}
                <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 max-h-[380px]">
                  {(() => {
                    const list = globalNotifications.filter(n =>
                      notifFilterTab === 'all' ? true : n.platform === notifFilterTab
                    );
                    if (list.length === 0) {
                      return (
                        <div className="py-10 px-4 text-center text-zinc-400 text-xs">
                          No activity events recorded.
                        </div>
                      );
                    }
                    return list.map((notif) => {
                      const rawText = notif.text || '';
                      const isComment = rawText.startsWith('[Comment]:');
                      const isLike = rawText.includes('LIKE') || rawText.includes('Reacted');
                      const isMention = rawText.startsWith('[Mention]:');

                      const parsed = parseMessageTags(rawText);
                      const { link, thumbnail } = parsed;
                      const avatarUrl = parsed.avatar || notif.user_profilePic || notif.user_profile_pic || null;
                      const userName = notif.user_name || 'User';
                      const initials = userName.slice(0, 2).toUpperCase();

                      let subtitleText = 'Interacted with your post';
                      if (isComment) {
                        const rawComment = parsed.text.replace('[Comment]: ', '').replace('[Comment]:', '').trim();
                        subtitleText = `Commented: "${rawComment}"`;
                      } else if (isLike) {
                        subtitleText = 'Liked your media';
                      } else if (isMention) {
                        subtitleText = 'Mentioned you in a post';
                      }

                      return (
                        <div
                          key={`${notif.platform}-${notif.id}`}
                          onClick={() => {
                            if (notif.user_id || notif.userId) {
                              setActiveUserId(notif.user_id || notif.userId);
                              setActiveTab('chats');
                            }
                            setShowNotifDropdown(false);
                          }}
                          className="px-4 py-3 hover:bg-zinc-50 cursor-pointer flex items-center gap-3 transition-colors"
                        >
                          {/* Monochrome Avatar */}
                          <div className="relative flex-shrink-0">
                            {avatarUrl ? (
                              <img
                                src={avatarUrl}
                                alt={userName}
                                className="w-8 h-8 rounded-md object-cover border border-zinc-200"
                                onError={(e) => { e.target.style.display = 'none'; e.target.nextSibling.style.display = 'flex'; }}
                              />
                            ) : null}
                            <div
                              className="w-8 h-8 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700 text-[11px] font-semibold"
                              style={{ display: avatarUrl ? 'none' : 'flex' }}
                            >
                              {initials || <Bell size={13} />}
                            </div>
                          </div>

                          {/* Content */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-zinc-900 truncate">
                                {userName}
                              </p>
                              <span className="text-[10px] font-mono-num text-zinc-400 flex-shrink-0">
                                {new Date(notif.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-500 truncate mt-0.5" title={subtitleText}>
                              {subtitleText}
                            </p>
                          </div>

                          {/* Optional Post Thumbnail / Link */}
                          {thumbnail && thumbnail.trim() !== '' ? (
                            <a
                              href={link || '#'}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="flex-shrink-0 block relative rounded overflow-hidden border border-zinc-200"
                              style={{ width: 34, height: 34 }}
                            >
                              {thumbnail.includes('.mp4') ? (
                                <video src={thumbnail} className="w-full h-full object-cover" muted playsInline />
                              ) : (
                                <img src={thumbnail} alt="post" className="w-full h-full object-cover" />
                              )}
                            </a>
                          ) : link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="flex-shrink-0 bg-zinc-100 text-zinc-700 text-[10px] px-2 py-1 rounded border border-zinc-200 hover:bg-zinc-200 font-medium"
                            >
                              Open ↗
                            </a>
                          ) : null}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* DYNAMIC CONTENT PANES */}
        <div className="flex-1 min-h-0 flex overflow-hidden">

          {/* MIDDLE PANE (Chats List with integrated All / Mine / Unresolved View Switcher) */}
          {activeTab === 'chats' && (
            <div className="w-[268px] bg-white border-r border-zinc-200 flex flex-col shrink-0 z-10">
              {/* Integrated View Switcher (replaces the old extra 220px Views column) */}
              <div className="p-2.5 border-b border-zinc-200 bg-zinc-50/60">
                <div className="grid grid-cols-3 gap-1 bg-zinc-200/70 p-0.5 rounded-md">
                  {[
                    { id: 'all', label: 'All Chats' },
                    { id: 'mine', label: 'Assigned' },
                    { id: 'unresolved', label: 'Unresolved' },
                  ].map(view => (
                    <button
                      key={view.id}
                      onClick={() => setActiveView(view.id)}
                      className={`py-1 px-1.5 rounded-[5px] text-[11px] truncate transition-colors cursor-pointer ${
                        activeView === view.id
                          ? 'bg-white text-zinc-900 font-semibold shadow-2xs'
                          : 'text-zinc-600 hover:text-zinc-900 font-medium'
                      }`}
                    >
                      {view.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1 overflow-y-auto hide-scrollbar">
          {(() => {
            let filtered = [...users];
            
            // Apply sidebar view filter
            if (activeView === 'mine') filtered = filtered.filter(u => String(u.assignedTo || u.assigned_to || '') === String(currentAgent?.id));
            if (activeView === 'unresolved') filtered = filtered.filter(u => u.slaBreached || u.sla_breached || u.sentiment === 'negative');
            if (activeView === 'high') filtered = filtered.filter(u => u.priority === 'high');

            if (chatSearch) filtered = filtered.filter(u => (u.name||'').toLowerCase().includes(chatSearch.toLowerCase()));
            if (filterPriority) filtered = filtered.filter(u => (u.priority || 'normal') === filterPriority);
            if (filterTag) filtered = filtered.filter(u => (u.tags || []).includes(filterTag));
            if (filterSort === 'oldest') filtered.sort((a,b) => new Date(a.lastMessageAt)-new Date(b.lastMessageAt));
            else if (filterSort === 'name') filtered.sort((a,b) => (a.name||'').localeCompare(b.name||''));
            else filtered.sort((a,b) => new Date(b.lastMessageAt)-new Date(a.lastMessageAt));
            
            return filtered.length === 0 ? (
              <div className="p-4 text-center text-gray-500 text-sm mt-10">
                {users.length === 0 ? 'No messages yet. Waiting for someone to DM your Instagram account...' : 'No chats match your filters.'}
              </div>
            ) : (
              filtered.map((user) => (
                <div
                  key={user.id}
                  onClick={() => { setActiveUserId(user.id); setActiveTab('chats'); }}
                  className={`px-4 py-3 border-b border-zinc-100 cursor-pointer hover:bg-zinc-50 transition-colors flex items-center space-x-3 ${activeUserId === user.id ? 'bg-zinc-100/90 hover:bg-zinc-100/90' : ''}`}
                >
                {/* User avatar */}
                <div className="relative flex-shrink-0">
                  {user.profilePic ? (
                    <img
                      src={user.profilePic}
                      alt={user.name}
                      className="w-9 h-9 rounded-md object-cover border border-zinc-200"
                      onError={(e) => { e.target.style.display='none'; e.target.nextSibling.style.display='flex'; }}
                    />
                  ) : null}
                  <div
                    className="w-9 h-9 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700 flex-shrink-0 text-xs font-semibold"
                    style={{ display: user.profilePic ? 'none' : 'flex' }}
                  >
                    {(user.name || '').slice(0,2).toUpperCase() || <MessageCircle size={16} />}
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-baseline mb-1">
                    <h3 className="font-semibold text-gray-800 truncate">{friendlyName(user.name)}</h3>
                    <span className="text-xs text-gray-400 ml-1 shrink-0">{formatTime(user.lastMessageAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm text-gray-500 truncate flex items-center gap-1">
                      {user.platform === 'facebook' ? <Globe size={12} className="text-blue-500"/> : <Smartphone size={12} className="text-pink-500"/>}
                      {user.platform === 'facebook' ? 'Facebook user' : 'Instagram user'}
                    </p>
                    <SentimentBadge sentiment={user.sentiment} />
                  </div>
                </div>

              </div>
            ))
          );
          })()}
              </div>
            </div>
          )}



          {/* RIGHT MAIN PANE */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#fafafa] relative h-full">
            {activeTab === 'dashboard' ? (
          <Dashboard currentAgent={currentAgent} />
        ) : activeTab === 'settings' ? (
          <SettingsTab currentAgent={currentAgent} />
        ) : activeTab === 'calendar' ? (
          <CalendarTab currentAgent={currentAgent} />
        ) : activeTab === 'mention' ? (
          <MentionsTab currentAgent={currentAgent} />
        ) : activeUserId ? (
          <div className="flex flex-1 min-h-0 overflow-hidden h-full">
            {/* Chat Conversation Column */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#fafafa] relative h-full">
            {/* Chat Header */}
            <div className="bg-white z-10 shrink-0">
              {/* Top row: avatar + name + platform + actions */}
              <div className="px-4 py-2.5 flex items-center justify-between gap-3 border-b border-zinc-200">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative flex-shrink-0">
                    {activeUser?.profilePic ? (
                      <img src={activeUser.profilePic} alt={activeUser.name}
                        className="w-8 h-8 rounded-md object-cover border border-zinc-200"
                        onError={(e) => { e.target.style.display='none'; e.target.nextSibling.style.display='flex'; }}
                      />
                    ) : null}
                    <div className="w-8 h-8 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700 text-xs font-semibold"
                      style={{ display: activeUser?.profilePic ? 'none' : 'flex' }}>
                      {(activeUser?.name || '').slice(0,2).toUpperCase() || <MessageCircle size={15} />}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-[13px] text-zinc-900 truncate">
                        {activeUser ? activeUser.name : `User ${activeUserId}`}
                      </h3>
                      {activeUser?.platform === 'facebook' ? <Globe size={12} className="text-zinc-500 shrink-0"/> : <Smartphone size={12} className="text-zinc-500 shrink-0"/>}
                      <SentimentBadge sentiment={convMeta?.sentiment} />
                      {(convMeta?.slaBreached || convMeta?.sla_breached) && (
                        <span className="text-[10px] bg-rose-50 text-rose-600 border border-rose-200 px-1.5 py-0.5 rounded font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                          <TriangleAlert size={10}/>SLA Overdue
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {activeUser?.platform === 'facebook' ? 'Facebook Messenger' : 'Instagram Direct'}
                    </p>
                  </div>
                </div>
                {/* Summary button */}
                <button onClick={fetchSummary} disabled={summaryLoading}
                  className="flex items-center gap-1.5 text-xs bg-zinc-900 hover:bg-zinc-800 text-white px-2.5 py-1.5 rounded-md font-medium transition-colors flex-shrink-0 cursor-pointer whitespace-nowrap">
                  <Sparkles size={11}/>{summaryLoading ? 'Summarizing…' : 'Thread Summary'}
                </button>
              </div>

              {/* Summary panel */}
              {summary && (
                <div className="px-4 py-2 bg-zinc-50 border-b border-zinc-200 flex items-start gap-2">
                  <Sparkles size={12} className="text-zinc-500 mt-0.5 flex-shrink-0"/>
                  <p className="text-xs text-zinc-700 flex-1">{summary}</p>
                  <button onClick={() => setSummary(null)} className="text-zinc-400 hover:text-zinc-600"><X size={13}/></button>
                </div>
              )}
            </div>

            {/* Chat Messages — THE ONLY scrollable area */}
            <div className="flex-1 scroll-y p-5 space-y-4" onScroll={(e) => {
              const el = e.currentTarget;
              const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
              userHasScrolled.current = !isAtBottom;
            }}>
              {messages.map((msg) => {
                const text = msg.text || '';
                const isComment = text.startsWith('[Comment]: ');
                const isLike = text.includes('LIKE') || text.includes('Reacted');
                
                let content = text;
                if (isComment) {
                   // Use shared parser — strips |||AVATAR||| / |||LINK||| / |||IMAGE||| safely
                   const parsedMsg = parseMessageTags(text.replace('[Comment]: ', '').replace('[Comment]:', ''));
                   let commentText = parsedMsg.text;
                   const videoLink = parsedMsg.link; // guaranteed clean URL or null

                  content = (
                    <div className="flex flex-col border-l-2 border-purple-500 pl-3 py-1 my-1">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center space-x-2 text-purple-600">
                          <Video size={14} />
                          <span className="text-[11px] font-bold uppercase tracking-wider">Commented on Video/Post</span>
                        </div>
                        {videoLink && (
                          <a href={videoLink} target="_blank" rel="noreferrer" className="text-[10px] bg-purple-50 hover:bg-purple-100 text-purple-600 px-2 py-1 rounded border border-purple-200 transition-colors shadow-sm ml-4">
                            View Post ↗
                          </a>
                        )}
                      </div>
                      <span className="text-gray-700 italic">"{commentText}"</span>
                    </div>
                  );
                } else if (isLike) {
                  content = (
                    <div className="flex items-center space-x-2 text-pink-500 font-medium py-1">
                      <Heart size={16} fill="currentColor" />
                      <span>Liked your video/post</span>
                    </div>
                  );
                } else if (msg._uploading) {
                  const isVid = msg.text.includes('[video]');
                  content = (
                    <div className="relative w-[200px] h-[140px] rounded-xl overflow-hidden bg-gray-800 flex items-center justify-center">
                      {msg._localPreview && !isVid && (
                        <img src={msg._localPreview} alt="preview" className="absolute inset-0 w-full h-full object-cover opacity-50" />
                      )}
                      {msg._localPreview && isVid && (
                        <video src={msg._localPreview} className="absolute inset-0 w-full h-full object-cover opacity-50" muted />
                      )}
                      <div className="relative flex flex-col items-center gap-2">
                        <div className="w-8 h-8 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        <span className="text-white text-[11px] font-medium drop-shadow">Uploading...</span>
                      </div>
                    </div>
                  );
                } else if (/^\[(image|video)\]\s+(https?:\/\/|\/)/i.test(text)) {
                  const mediaType = text.toLowerCase().startsWith('[video]') ? 'video' : 'image';
                  const rawUrl = text.replace(/^\[(image|video)\]\s+/i, '').trim();
                  const uploadsIdx = rawUrl.indexOf('/uploads/');
                  const mediaUrl = uploadsIdx !== -1
                    ? `${API_URL}${rawUrl.slice(uploadsIdx)}`
                    : (rawUrl.startsWith('http') ? rawUrl : `${API_URL}${rawUrl}`);
                  content = mediaType === 'video' ? (
                    <video src={mediaUrl} controls className="w-full max-w-[220px] max-h-[200px] rounded-md block object-cover" />
                  ) : (
                    <img src={mediaUrl} alt="media" className="w-full max-w-[220px] max-h-[200px] rounded-md block object-cover"
                      onError={e => { e.target.style.display='none'; e.target.insertAdjacentHTML('afterend','<span class="text-xs text-zinc-400">Image unavailable</span>'); }} />
                  );
                }

                return (
                  <div key={msg.id} className={`flex ${msg.sender === 'agent' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[70%] px-3.5 py-2 rounded-lg text-[13px] leading-relaxed ${
                      msg.sender === 'agent' 
                        ? 'bg-zinc-900 text-white' 
                        : 'bg-white border border-zinc-200 text-zinc-800'
                    }`}>
                      {content}
                      <div className={`text-[10px] text-right mt-1 tabular-nums ${msg.sender === 'agent' ? 'text-zinc-400' : 'text-zinc-400'}`}>
                        {formatTime(msg.timestamp)}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Chat Input */}
            <div className="bg-white border-t border-gray-200">
              {/* Quick Replies panel */}
              {showQR && (
                <div className="px-3 pt-2 pb-1 flex flex-wrap gap-1.5 border-b border-gray-100 bg-gray-50">
                  {quickReplies.map(qr => (
                    <button key={qr.id}
                      onClick={() => { setInputValue(qr.body); setShowQR(false); }}
                      className="text-xs bg-white border border-gray-200 hover:border-violet-400 hover:bg-violet-50 text-gray-700 rounded-lg px-2.5 py-1.5 transition-colors">
                      <span className="font-semibold text-violet-600">{qr.title}</span>: {qr.body.slice(0, 35)}…
                    </button>
                  ))}
                  {quickReplies.length === 0 && <p className="text-xs text-gray-400 py-1">No quick replies yet.</p>}
                </div>
              )}
              <div className="p-3 flex items-center gap-2">
                <button onClick={() => setShowQR(v => !v)}
                  className={`flex-shrink-0 p-2 rounded-full transition-colors ${ showQR ? 'bg-violet-100 text-violet-600' : 'text-gray-400 hover:bg-gray-100'}`}
                  title="Quick Replies">
                  <Zap size={18}/>
                </button>
                {/* Media upload button */}
                <label className="flex-shrink-0 p-2 rounded-full text-gray-400 hover:bg-gray-100 hover:text-violet-500 transition-colors cursor-pointer" title="Send image or video">
                  <Paperclip size={18}/>
                  <input type="file" accept="image/*,video/*" className="hidden" onChange={e => { if (e.target.files[0]) sendMedia(e.target.files[0]); e.target.value=''; }} />
                </label>
                <form onSubmit={sendMessage} className="flex-1 flex items-center bg-gray-100 rounded-full px-4 py-2">
                  <input type="text" value={inputValue} onChange={(e) => setInputValue(e.target.value)}
                    placeholder="Type a message" className="flex-1 bg-transparent focus:outline-none text-gray-700 text-sm"/>
                  <button type="submit" disabled={!inputValue.trim()} className="text-gray-400 hover:text-green-500 disabled:opacity-50 transition-colors ml-2">
                    <Send size={20} />
                  </button>
                </form>
              </div>
            </div>
          </div>

            {/* Right Sidebar (Properties) */}
            <div className="w-[244px] bg-white border-l border-zinc-200 flex flex-col shrink-0 overflow-y-auto">

              <div className="px-4 py-3.5 border-b border-zinc-100 flex items-center justify-between">
                 <h2 className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Properties</h2>
                 {(currentAgent?.role?.toLowerCase() === 'admin' || currentAgent?.permissions?.includes('manage_roles')) && (
                   <button
                     type="button"
                     onClick={() => navigate('/settings?tab=ticket-fields')}
                     title="Configure Ticket Fields"
                     className="p-1 rounded text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors cursor-pointer"
                   >
                     <Settings size={13} />
                   </button>
                 )}
              </div>
              <div className="p-4 space-y-4">
                
                {/* Contact Info */}
                <div>
                   <h3 className="text-[10.5px] font-semibold text-zinc-500 mb-2 uppercase tracking-wide">Contact Info</h3>
                   <div className="flex items-center gap-3">
                     <div className="w-9 h-9 rounded-full overflow-hidden bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700 text-xs font-bold shrink-0">
                       {activeUser?.profilePic ? (
                         <img src={activeUser.profilePic} alt="profile" className="w-full h-full object-cover"
                           onError={(e) => { e.target.style.display='none'; e.target.nextSibling.style.display='flex'; }} />
                       ) : (
                         (activeUser?.name || '').slice(0,2).toUpperCase()
                       )}
                     </div>
                     <div className="min-w-0 flex-1">
                       <p className="text-[13px] font-bold text-zinc-900 truncate">{activeUser?.name}</p>
                       <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                         {activeUser?.platform === 'facebook' ? <Globe size={10} className="text-blue-500"/> : <Smartphone size={10} className="text-pink-500"/>}
                         {activeUser?.platform === 'facebook' ? 'Facebook User' : 'Instagram User'}
                       </p>
                     </div>
                   </div>
                </div>

                {/* Priority (Dropdown) */}
                <div>
                  <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                    Priority
                  </label>
                  <select
                    value={convMeta?.priority || 'normal'}
                    onChange={e => updateConvMeta({ priority: e.target.value })}
                    className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400 cursor-pointer"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                  </select>
                </div>

                {/* Tags (Freshdesk chip input style — Image 7) */}
                <div className="relative">
                  <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                    Tags
                  </label>
                  <div className="w-full border border-zinc-200 rounded-md px-2 py-1.5 bg-white focus-within:border-indigo-400 flex flex-wrap items-center gap-1.5 min-h-[34px]">
                    {(convMeta?.tags || []).map(tag => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 bg-zinc-100 text-zinc-800 text-[11px] font-medium px-2 py-0.5 rounded"
                      >
                        {tag}
                        <button
                          type="button"
                          onClick={() => {
                            const next = (convMeta?.tags || []).filter(t => t !== tag);
                            updateConvMeta({ tags: next });
                          }}
                          className="text-zinc-500 hover:text-zinc-900 cursor-pointer leading-none"
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={tagInput}
                      placeholder={(convMeta?.tags || []).length === 0 ? 'Add tag...' : ''}
                      onFocus={() => setShowTagSuggestions(true)}
                      onBlur={() => setTimeout(() => setShowTagSuggestions(false), 150)}
                      onChange={e => { setTagInput(e.target.value); setShowTagSuggestions(true); }}
                      onKeyDown={e => {
                        if ((e.key === 'Enter' || e.key === ',') && tagInput.trim()) {
                          e.preventDefault();
                          const clean = tagInput.replace(/,/g, '').trim();
                          const cur = convMeta?.tags || [];
                          if (clean && !cur.includes(clean)) {
                            updateConvMeta({ tags: [...cur, clean] });
                          }
                          setTagInput('');
                        } else if (e.key === 'Backspace' && !tagInput && (convMeta?.tags || []).length > 0) {
                          const cur = convMeta?.tags || [];
                          updateConvMeta({ tags: cur.slice(0, -1) });
                        }
                      }}
                      className="flex-1 min-w-[60px] text-xs text-zinc-800 placeholder:text-zinc-400 bg-transparent focus:outline-none py-0.5"
                    />
                  </div>
                  {showTagSuggestions && (() => {
                    const preset = ['Complaint', 'Inquiry', 'Feedback', 'Order', 'Pricing'];
                    const cur = convMeta?.tags || [];
                    const q = tagInput.trim().toLowerCase();
                    const suggestions = preset.filter(t => !cur.includes(t) && (!q || t.toLowerCase().includes(q)));
                    const canAddCustom = tagInput.trim() && !cur.includes(tagInput.trim()) && !preset.some(t => t.toLowerCase() === q);
                    if (suggestions.length === 0 && !canAddCustom) return null;
                    return (
                      <div className="absolute left-0 right-0 mt-1 bg-white border border-zinc-200 rounded-md shadow-md z-20 py-1 max-h-36 overflow-y-auto">
                        {canAddCustom && (
                          <button
                            type="button"
                            onMouseDown={e => {
                              e.preventDefault();
                              updateConvMeta({ tags: [...cur, tagInput.trim()] });
                              setTagInput('');
                              setShowTagSuggestions(false);
                            }}
                            className="w-full text-left px-2.5 py-1.5 text-xs text-indigo-600 font-medium hover:bg-zinc-50 cursor-pointer"
                          >
                            + Add &quot;{tagInput.trim()}&quot;
                          </button>
                        )}
                        {suggestions.map(s => (
                          <button
                            key={s}
                            type="button"
                            onMouseDown={e => {
                              e.preventDefault();
                              updateConvMeta({ tags: [...cur, s] });
                              setTagInput('');
                            }}
                            className="w-full text-left px-2.5 py-1.5 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Assigned Agent (Dropdown) */}
                <div>
                  <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                    Assigned Agent
                  </label>
                  <select
                    value={String(convMeta?.assignedTo || convMeta?.assigned_to || '')}
                    onChange={e => {
                      const nextVal = e.target.value || null;
                      updateConvMeta({ assigned_to: nextVal, assignedTo: nextVal });
                    }}
                    className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400 cursor-pointer"
                  >
                    <option value="">Unassigned</option>
                    {agentsList.map(ag => (
                      <option key={ag.id} value={String(ag.id)}>
                        {ag.name}{String(ag.id) === String(currentAgent?.id) ? ' (You)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Unified Ticket Fields (Default + Custom in Ticket Fields order, no separator) */}
                {ticketFields.map(field => {
                  // System-derived Default fields
                  if (field.defaultKey === 'sentiment') {
                    return (
                      <div key={field.id}>
                        <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                          {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
                        </label>
                        <div className={`text-xs border rounded-md px-2.5 py-1.5 font-medium flex items-center gap-2 ${
                          convMeta?.sentiment === 'positive'
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                            : convMeta?.sentiment === 'negative'
                              ? 'bg-rose-50/70 border-rose-200 text-rose-700'
                              : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                        }`}>
                          <span className={`w-2 h-2 rounded-full ${
                            convMeta?.sentiment === 'positive' ? 'bg-emerald-500' : convMeta?.sentiment === 'negative' ? 'bg-rose-500' : 'bg-zinc-400'
                          }`} />
                          {convMeta?.sentiment === 'positive' ? 'Positive Tone' : convMeta?.sentiment === 'negative' ? 'Negative / Urgent' : 'Neutral Tone'}
                        </div>
                      </div>
                    );
                  }
                  if (field.defaultKey === 'source') {
                    const isFb = activeUser?.platform === 'facebook';
                    return (
                      <div key={field.id}>
                        <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                          {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
                        </label>
                        <div className="text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-zinc-50 text-zinc-700 font-medium flex items-center gap-2">
                          {isFb ? <Globe size={12} className="text-blue-500" /> : <Smartphone size={12} className="text-pink-500" />}
                          {isFb ? 'Facebook Message' : 'Instagram Message'}
                        </div>
                      </div>
                    );
                  }

                  const opts = Array.isArray(field.options) ? field.options
                    : (typeof field.options === 'string' ? (() => { try { return JSON.parse(field.options); } catch(err) { return []; } })() : []);
                  const val = ticketFieldValues[field.id] ?? '';
                  return (
                    <div key={field.id}>
                      {field.fieldType !== 'checkbox' && (
                        <label className="block text-[10.5px] font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">
                          {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
                        </label>
                      )}
                      {field.fieldType === 'dropdown' ? (
                        <select className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400 cursor-pointer"
                          value={val} onChange={e => updateTicketFieldValue(field.id, e.target.value)}>
                          <option value="">--</option>
                          {opts.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      ) : field.fieldType === 'checkbox' ? (
                        <label className="flex items-center gap-2 cursor-pointer select-none py-0.5">
                          <input type="checkbox" className="w-4 h-4 rounded border-zinc-300 text-indigo-600 cursor-pointer"
                            checked={val === 'true' || val === true}
                            onChange={e => updateTicketFieldValue(field.id, e.target.checked ? 'true' : 'false')} />
                          <span className="text-xs text-zinc-700 font-medium">
                            {field.label}{field.required && <span className="text-rose-500 ml-0.5">*</span>}
                          </span>
                        </label>
                      ) : field.fieldType === 'date' ? (
                        <input type="date" className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400"
                          value={val} onChange={e => updateTicketFieldValue(field.id, e.target.value)} />
                      ) : field.fieldType === 'textarea' ? (
                        <textarea rows={2} className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400 resize-y"
                          value={val} placeholder="Enter details..."
                          onChange={e => setTicketFieldValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                          onBlur={e => updateTicketFieldValue(field.id, e.target.value)} />
                      ) : field.fieldType === 'number' || field.fieldType === 'decimal' ? (
                        <input type="number" step={field.fieldType === 'decimal' ? 'any' : '1'} className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400"
                          value={val} placeholder={field.fieldType === 'decimal' ? '0.00' : 'Enter number...'}
                          onChange={e => setTicketFieldValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                          onBlur={e => updateTicketFieldValue(field.id, e.target.value)} />
                      ) : (
                        <input type="text" className="w-full text-xs border border-zinc-200 rounded-md px-2.5 py-1.5 bg-white text-zinc-800 font-medium focus:outline-none focus:border-indigo-400"
                          value={val} placeholder="Type value..."
                          onChange={e => setTicketFieldValues(prev => ({ ...prev, [field.id]: e.target.value }))}
                          onBlur={e => updateTicketFieldValue(field.id, e.target.value)} />
                      )}
                    </div>
                  );
                })}

              </div>
            </div>
          </div>
        ) : (
          /* Empty State with Filters on the right */
          <div className="flex-1 flex overflow-hidden h-full">
            {/* Empty state center */}
            <div className="flex-1 flex flex-col items-center justify-center text-gray-400 bg-gray-50/50">
              <MessageCircle size={64} className="mb-4 text-gray-300" />
              <h2 className="text-2xl font-light text-gray-500 mb-2">Unified Social Web</h2>
              <p className="text-gray-400 text-sm">Select a user from the left to start messaging.</p>
            </div>
            {/* STATIC FILTERS SIDEBAR on the right */}
            <div className="w-[280px] bg-white border-l border-slate-200 flex flex-col shrink-0 overflow-y-auto">
              <div className="px-4 py-4 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white z-10">
                <h2 className="text-xs font-bold text-gray-800 uppercase tracking-wider flex items-center gap-2">
                  <Filter size={14} className="text-gray-500"/> FILTERS
                </h2>
                {(chatSearch || filterPriority || filterTag || filterSort !== 'latest') && (
                  <button onClick={() => { setChatSearch(''); setFilterPriority(''); setFilterTag(''); setFilterSort('latest'); }}
                    className="text-[11px] text-violet-600 font-medium hover:underline">Clear All</button>
                )}
              </div>
              <div className="p-4 space-y-6">
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 mb-2 uppercase tracking-wide">Search fields</label>
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input type="text" placeholder="Search by name..." value={chatSearch} onChange={e => setChatSearch(e.target.value)} className="w-full text-[13px] border border-gray-200 rounded-md pl-9 pr-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500 transition-shadow" />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 mb-2 uppercase tracking-wide">Priority</label>
                  <select value={filterPriority} onChange={e => setFilterPriority(e.target.value)} className="w-full text-[13px] border border-gray-200 rounded-md px-3 py-2 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500">
                    <option value="">Any priority</option>
                    <option value="high">High Priority</option>
                    <option value="normal">Normal</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 mb-2 uppercase tracking-wide">Tags</label>
                  <select value={filterTag} onChange={e => setFilterTag(e.target.value)} className="w-full text-[13px] border border-gray-200 rounded-md px-3 py-2 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500">
                    <option value="">Any tag</option>
                    {['Complaint','Inquiry','Feedback','Order','Pricing'].map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-500 mb-2 uppercase tracking-wide">Sort By</label>
                  <select value={filterSort} onChange={e => setFilterSort(e.target.value)} className="w-full text-[13px] border border-gray-200 rounded-md px-3 py-2 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-500">
                    <option value="latest">Newest first (Date created)</option>
                    <option value="oldest">Oldest first</option>
                    <option value="name">Customer Name (A-Z)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  </div>

      {notification && (
        <div className="fixed bottom-6 right-6 bg-white border-l-4 border-indigo-500 shadow-xl rounded-xl p-4 flex items-center gap-3 z-50 animate-in slide-in-from-bottom-4 duration-300 max-w-xs">
          <div className="bg-indigo-100 p-2 rounded-full text-indigo-600 flex-shrink-0">
            <MessageCircle size={18} />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-bold text-slate-800">New Notification</h4>
            <p className="text-xs text-slate-500 truncate">{notification}</p>
          </div>
        </div>
      )}

      {/* CRISIS ALERT MODAL */}
      {crisisAlert && (
        <div className="absolute inset-0 flex items-center justify-center z-50 bg-black/30">
          <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-sm w-full mx-4 border-2 border-red-400">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 bg-red-100 rounded-full">
                <TriangleAlert size={24} className="text-red-500"/>
              </div>
              <h2 className="font-bold text-gray-800 text-base">Crisis Alert</h2>
            </div>
            <p className="text-sm text-gray-600 mb-4">{crisisAlert}</p>
            <button onClick={() => setCrisisAlert(null)}
              className="w-full bg-red-500 hover:bg-red-600 text-white font-semibold py-2 rounded-lg transition-colors text-sm">
              Acknowledge
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('agentToken') || null);
  const [currentAgent, setCurrentAgent] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('currentAgent'));
    } catch {
      return null;
    }
  });

  // On startup, validate the token OR auto-login if there is no token
  useEffect(() => {
    const storedToken = localStorage.getItem('agentToken');
    
    if (!storedToken) {
      // Auto-login (Bypass UI)
      authenticatedFetch(`${API_URL}/api/auth/dev-login`)
        .then(r => r.json())
        .then(data => {
          if (data.token) {
            localStorage.setItem('agentToken', data.token);
            localStorage.setItem('currentAgent', JSON.stringify(data.agent));
            setToken(data.token);
            setCurrentAgent(data.agent);
          }
        })
        .catch(console.error);
      return;
    }

    // Validate existing token
    authenticatedFetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${storedToken}` }
    })
      .then(r => {
        if (!r.ok) {
          localStorage.removeItem('agentToken');
          localStorage.removeItem('currentAgent');
          setToken(null);
          setCurrentAgent(null);
          // Instead of forcing a redirect, try auto-login again
          authenticatedFetch(`${API_URL}/api/auth/dev-login`)
            .then(res => res.json())
            .then(data => {
              if (data.token) {
                localStorage.setItem('agentToken', data.token);
                localStorage.setItem('currentAgent', JSON.stringify(data.agent));
                setToken(data.token);
                setCurrentAgent(data.agent);
              }
            });
          return null;
        }
        return r.json();
      })
      .then(freshAgent => {
        if (!freshAgent) return;
        setCurrentAgent(freshAgent);
        localStorage.setItem('currentAgent', JSON.stringify(freshAgent));
      })
      .catch(() => {});
  }, []);

  if (!token) {
    return <div className="h-screen w-screen flex items-center justify-center bg-[#0b1024] text-white">Logging you in...</div>;
  }

  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/dashboard" element={<MainApp currentAgent={currentAgent} />} />
      <Route path="/calendar" element={<MainApp currentAgent={currentAgent} />} />
      <Route path="/chats" element={<MainApp currentAgent={currentAgent} />} />
      <Route path="/mention" element={<MainApp currentAgent={currentAgent} />} />
      <Route path="/mentions" element={<Navigate to="/mention" replace />} />
      <Route path="/settings" element={<MainApp currentAgent={currentAgent} />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

