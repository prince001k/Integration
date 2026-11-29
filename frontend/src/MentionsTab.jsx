import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Smartphone, Globe, ExternalLink, RefreshCw, MessageSquare,
  Image as ImageIcon, Film, Tag, AtSign, X, Users, List,
  CheckCheck, ChevronRight, Mail
} from 'lucide-react';
import io from 'socket.io-client';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';
const PAGE_SIZE = 40;
const SEEN_KEY = 'mentions_seen_v1';

const authenticatedFetch = async (url, options = {}) => {
  const token = localStorage.getItem('agentToken');
  const headers = { ...options.headers };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const cleanHandle = (h) => (h ? String(h).replace(/^@/, '').trim() : null);
const mid = (m) => String(m.id ?? m.externalId ?? `${m.platform}-${m.timestamp}-${m.authorUsername}`);
const personKey = (m) => (cleanHandle(m.authorUsername) || m.authorName || 'unknown').toLowerCase();
const displayName = (m) => m.authorName || m.authorUsername || 'Someone';

function loadSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
}
function saveSeen(set) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-5000))); } catch { /* ignore quota */ }
  return set;
}

function toDate(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  return isNaN(d.getTime()) ? null : d;
}
const toTime = (ts) => toDate(ts)?.getTime() || 0;

function timeAgo(ts) {
  const d = toDate(ts);
  if (!d) return '';
  const sec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'now';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d`;
  return d.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  });
}

function fullDate(ts) {
  const d = toDate(ts);
  if (!d) return '';
  return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function groupLabel(ts) {
  const t = toTime(ts);
  if (!t) return 'Earlier';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (t >= startToday) return 'Today';
  if (t >= startToday - 86400000) return 'Yesterday';
  if (t >= startToday - 6 * 86400000) return 'This week';
  if (t >= startToday - 29 * 86400000) return 'This month';
  return 'Earlier';
}

function HighlightedText({ text }) {
  const parts = String(text).split(/(@[A-Za-z0-9._]+)/g);
  return parts.map((part, i) =>
    part.startsWith('@')
      ? <span key={i} className="font-semibold text-[#0d99ff]">{part}</span>
      : <React.Fragment key={i}>{part}</React.Fragment>
  );
}

function Avatar({ src, name, size = 32 }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const initials = (name || '?').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 2).toUpperCase() || '?';
  const style = { width: size, height: size };
  if (src && failedSrc !== src) {
    return <img src={src} alt={name} style={style} referrerPolicy="no-referrer" onError={() => setFailedSrc(src)} className="rounded-full object-cover border border-zinc-200 shrink-0" />;
  }
  return (
    <div style={style} className="rounded-full bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-600 text-[11px] font-semibold shrink-0">
      {initials}
    </div>
  );
}

function PostThumb({ url, isVideo, size = 48 }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const style = { width: size, height: size };
  const isVideoFile = /\.(mp4|mov|webm)(\?.*)?$/i.test(url || '');
  if (url && failedUrl !== url) {
    return (
      <div style={style} className="rounded-md overflow-hidden bg-zinc-100 border border-zinc-200 shrink-0 relative">
        {isVideoFile
          ? <video src={url} className="w-full h-full object-cover" muted playsInline onError={() => setFailedUrl(url)} />
          : <img src={url} alt="Post" referrerPolicy="no-referrer" className="w-full h-full object-cover" onError={() => setFailedUrl(url)} />}
      </div>
    );
  }
  return (
    <div style={style} className="rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-400 shrink-0">
      {isVideo ? <Film size={16} /> : <ImageIcon size={16} />}
    </div>
  );
}

const isVideoPost = (m) =>
  ['VIDEO', 'REEL', 'REELS'].includes(String(m.postMediaType || '').toUpperCase())
  || /\.(mp4|mov)(\?.*)?$/i.test(m.postMediaUrl || '');

const formatPostAuthor = (m) => {
  const owner = cleanHandle(m.postAuthor);
  if (!owner) return null;
  return m.platform === 'instagram' ? `@${owner}` : owner;
};

function actionText(m) {
  if (m.mentionType === 'post_caption') return 'tagged you in their post';
  const owner = formatPostAuthor(m);
  return owner ? `commented on ${owner}'s post` : 'mentioned you in a comment';
}

// ─── Compact list row (≈56px, so 10+ fit on screen) ───────────────────────────
function MentionRow({ item, selected, unread, onSelect }) {
  const isTag = item.mentionType === 'post_caption';
  const name = displayName(item);
  return (
    <button
      type="button"
      onClick={onSelect}
      data-mention-id={mid(item)}
      className={`relative w-full text-left flex items-start gap-2.5 pl-3 pr-4 py-2.5 border-b border-zinc-100 cursor-pointer ${
        selected ? 'bg-zinc-100' : 'bg-white hover:bg-zinc-50'
      }`}
    >
      {selected && <span className="absolute left-0 top-0 bottom-0 w-[2px] bg-zinc-900" />}
      <span className={`mt-[13px] w-1.5 h-1.5 rounded-full shrink-0 ${unread ? 'bg-[#0d99ff]' : 'bg-transparent'}`} />
      <Avatar src={item.authorAvatar} name={name} size={32} />
      <div className="flex-1 min-w-0">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13px] leading-5 truncate text-zinc-500">
            <span className={`text-zinc-900 ${unread ? 'font-semibold' : 'font-medium'}`}>{name}</span>
            {' '}{actionText(item)}
          </p>
          <time title={fullDate(item.timestamp)} className="text-[11px] font-mono-num text-zinc-400 shrink-0">
            {timeAgo(item.timestamp)}
          </time>
        </div>
        <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
          <span className="text-zinc-400 shrink-0">{isTag ? <Tag size={11} /> : <MessageSquare size={11} />}</span>
          <p className={`text-xs truncate ${unread ? 'text-zinc-700' : 'text-zinc-500'}`}>
            {item.text || 'Tagged without any text'}
          </p>
        </div>
      </div>
    </button>
  );
}

// ─── Right-side detail pane ───────────────────────────────────────────────────
function MentionDetail({ item, related, relatedTotal, unread, onClose, onToggleRead, onSelect, onShowAllFromPerson }) {
  const isIg = item.platform === 'instagram';
  const isTag = item.mentionType === 'post_caption';
  const name = displayName(item);
  const handle = cleanHandle(item.authorUsername);
  const postOwner = cleanHandle(item.postAuthor);
  const formattedPostOwner = formatPostAuthor(item);
  const isVideo = isVideoPost(item);
  const postLink = item.postPermalink || (isIg && postOwner ? `https://www.instagram.com/${postOwner}/` : null);
  const profileLink = isIg && handle ? `https://www.instagram.com/${handle}/` : null;

  return (
    <div className="flex flex-col h-full">
      {/* Pane header */}
      <div className="h-11 px-4 flex items-center justify-between border-b border-zinc-200 shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-zinc-400">Mention details</span>
        <div className="flex items-center gap-1">
          <button
            onClick={onToggleRead}
            title={unread ? 'Mark as read' : 'Mark as unread'}
            className="h-7 px-2 rounded-md text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 inline-flex items-center gap-1 cursor-pointer"
          >
            <Mail size={12} /> {unread ? 'Mark read' : 'Mark unread'}
          </button>
          <button onClick={onClose} title="Close (Esc)" className="w-7 h-7 rounded-md text-zinc-500 hover:bg-zinc-100 flex items-center justify-center cursor-pointer">
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
        {/* Person */}
        <div className="flex items-center gap-3">
          <Avatar src={item.authorAvatar} name={name} size={44} />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-semibold text-zinc-950 truncate">{name}</p>
            <p className="text-xs text-zinc-500 truncate">
              {handle ? `@${handle}` : (isIg ? 'Instagram user' : 'Facebook user')}
            </p>
          </div>
          {profileLink && (
            <a href={profileLink} target="_blank" rel="noreferrer"
              className="shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-[11px] font-medium text-zinc-700">
              Profile <ExternalLink size={11} />
            </a>
          )}
        </div>

        {/* Sentence */}
        <div>
          <p className="text-[13px] text-zinc-700 leading-5">
            <span className="font-semibold text-zinc-900">{name}</span>{' '}
            {isTag ? 'tagged you in their post' : (
              <>mentioned you in a comment{formattedPostOwner ? <> on <span className="font-semibold text-zinc-900">{formattedPostOwner}</span>&apos;s post</> : ' on a post'}</>
            )}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
            {isIg ? <Smartphone size={11} /> : <Globe size={11} />}
            {isIg ? 'Instagram' : 'Facebook'}
            <span className="text-zinc-300">•</span>
            {fullDate(item.timestamp)}
          </p>
        </div>

        {/* What they wrote */}
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-400 mb-1.5">
            {isTag ? 'Their caption' : 'Their comment'}
          </p>
          <div className="rounded-md border border-zinc-200 bg-zinc-50 px-3.5 py-3 text-[13px] leading-relaxed text-zinc-900 whitespace-pre-wrap break-words">
            {item.text ? <HighlightedText text={item.text} /> : <span className="text-zinc-400 italic">No text. You were only tagged.</span>}
          </div>
        </div>

        {/* Which post */}
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-400 mb-1.5">On this post</p>
          <div className="rounded-md border border-zinc-200 p-3 flex gap-3">
            <PostThumb url={item.postMediaUrl} isVideo={isVideo} size={56} />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-zinc-800 truncate">
                {isTag ? `${name}'s post` : formattedPostOwner ? `${formattedPostOwner}'s post` : 'Post'}
                <span className="text-zinc-400 font-normal"> · {isVideo ? 'Reel / Video' : 'Photo'}</span>
              </p>
              <p className="text-xs text-zinc-500 mt-1 line-clamp-2">{item.postCaption || 'No caption'}</p>
            </div>
          </div>
          {postLink && (
            <a href={postLink} target="_blank" rel="noreferrer"
              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium">
              {item.postPermalink ? 'Open post' : (isIg ? 'Open on Instagram' : 'Open on Facebook')} <ExternalLink size={12} />
            </a>
          )}
        </div>

        {/* More from this person */}
        {relatedTotal > 0 && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-400">
                More from {name} · {relatedTotal}
              </p>
              <button onClick={onShowAllFromPerson} className="text-[11px] font-medium text-[#0d99ff] hover:underline cursor-pointer">
                Show all
              </button>
            </div>
            <div className="rounded-md border border-zinc-200 divide-y divide-zinc-100 overflow-hidden">
              {related.map(r => (
                <button key={mid(r)} onClick={() => onSelect(r)}
                  className="w-full text-left px-3 py-2 hover:bg-zinc-50 flex items-center gap-2 cursor-pointer">
                  <span className="text-zinc-400 shrink-0">{r.mentionType === 'post_caption' ? <Tag size={11} /> : <MessageSquare size={11} />}</span>
                  <span className="text-xs text-zinc-700 truncate flex-1">{r.text || 'Tagged without text'}</span>
                  <span className="text-[10px] font-mono-num text-zinc-400 shrink-0">{timeAgo(r.timestamp)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
const TYPE_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'post_comment', label: 'In comments' },
  { id: 'post_caption', label: 'Tagged in posts' },
];

export default function MentionsTab() {
  const [mentions, setMentions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [lastSynced, setLastSynced] = useState(null);
  const [accountInfo, setAccountInfo] = useState({ igUsername: null, fbPageName: null });

  const [activePlatform, setActivePlatform] = useState('instagram');
  const [view, setView] = useState('feed'); // 'feed' | 'people'
  const [typeFilter, setTypeFilter] = useState('all');
  const [personFilter, setPersonFilter] = useState(null); // { key, name }
  const [selectedId, setSelectedId] = useState(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [seenIds, setSeenIds] = useState(loadSeen);

  const listRef = useRef(null);
  const sentinelRef = useRef(null);

  // ── Data ──
  const fetchMentions = useCallback(async () => {
    try {
      const res = await authenticatedFetch(`${API_URL}/api/mentions`);
      if (res.ok) {
        const data = await res.json();
        setMentions(Array.isArray(data.mentions) ? data.mentions : []);
        if (data.accountInfo) setAccountInfo(data.accountInfo);
      }
    } catch (err) {
      console.error('Error fetching mentions:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const syncLiveMentions = useCallback(async (silent = false) => {
    if (!silent) setSyncing(true);
    try {
      const res = await authenticatedFetch(`${API_URL}/api/mentions/sync`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.mentions)) setMentions(data.mentions);
        if (data.accountInfo) setAccountInfo(data.accountInfo);
        setLastSynced(new Date());
      }
    } catch (err) {
      console.error('Error syncing mentions:', err);
    } finally {
      if (!silent) setSyncing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMentions().then(() => syncLiveMentions(false));

    // Real-time Socket.IO updates
    const sock = io(API_URL);
    const handleNewMention = () => fetchMentions();
    sock.on('new_mention', handleNewMention);

    // Auto-sync every 15s and when tab regains focus so users never need to click "Check for new" manually
    const interval = setInterval(() => syncLiveMentions(true), 15000);
    const handleFocus = () => syncLiveMentions(true);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      sock.off('new_mention', handleNewMention);
      sock.disconnect();
    };
  }, [fetchMentions, syncLiveMentions]);

  // ── Read / unread ──
  const isUnread = useCallback((m) => !seenIds.has(mid(m)), [seenIds]);
  const markSeen = useCallback((ids) => {
    setSeenIds(prev => saveSeen(new Set([...prev, ...ids])));
  }, []);
  const markUnread = useCallback((id) => {
    setSeenIds(prev => { const next = new Set(prev); next.delete(id); return saveSeen(next); });
  }, []);

  // Any filter change → back to first page
  const resetPaging = () => {
    setVisibleCount(PAGE_SIZE);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  // ── Derived lists ──
  const myName = activePlatform === 'instagram'
    ? (accountInfo.igUsername ? `@${accountInfo.igUsername}` : 'your Instagram account')
    : (accountInfo.fbPageName || 'your Facebook Page');

  const platformMentions = useMemo(
    () => mentions.filter(m => m.platform === activePlatform),
    [mentions, activePlatform]
  );

  const personScoped = useMemo(
    () => (personFilter ? platformMentions.filter(m => personKey(m) === personFilter.key) : platformMentions),
    [platformMentions, personFilter]
  );

  const counts = useMemo(() => ({
    all: personScoped.length,
    post_comment: personScoped.filter(m => m.mentionType === 'post_comment').length,
    post_caption: personScoped.filter(m => m.mentionType === 'post_caption').length,
  }), [personScoped]);

  const feed = useMemo(() => {
    const list = typeFilter === 'all' ? personScoped : personScoped.filter(m => m.mentionType === typeFilter);
    return [...list].sort((a, b) => toTime(b.timestamp) - toTime(a.timestamp));
  }, [personScoped, typeFilter]);

  const people = useMemo(() => {
    const source = typeFilter === 'all' ? platformMentions : platformMentions.filter(m => m.mentionType === typeFilter);
    const map = new Map();
    source.forEach(m => {
      const k = personKey(m);
      const p = map.get(k) || {
        key: k, name: displayName(m), handle: cleanHandle(m.authorUsername), avatar: m.authorAvatar,
        total: 0, comments: 0, tags: 0, unread: 0, last: 0, lastText: ''
      };
      p.total += 1;
      if (m.mentionType === 'post_caption') p.tags += 1; else p.comments += 1;
      if (isUnread(m)) p.unread += 1;
      const t = toTime(m.timestamp);
      if (t >= p.last) { p.last = t; p.lastText = m.text || ''; if (m.authorAvatar) p.avatar = m.authorAvatar; }
      map.set(k, p);
    });
    return [...map.values()].sort((a, b) => b.total - a.total || b.last - a.last);
  }, [platformMentions, typeFilter, isUnread]);

  const activeList = view === 'feed' ? feed : people;
  const pagedFeed = useMemo(() => feed.slice(0, visibleCount), [feed, visibleCount]);
  const pagedPeople = useMemo(() => people.slice(0, visibleCount), [people, visibleCount]);
  const hasMore = activeList.length > visibleCount;

  const groupedFeed = useMemo(() => {
    const groups = [];
    pagedFeed.forEach(m => {
      const g = groupLabel(m.timestamp);
      const last = groups[groups.length - 1];
      if (last && last.label === g) last.items.push(m); else groups.push({ label: g, items: [m] });
    });
    return groups;
  }, [pagedFeed]);

  const groupTotals = useMemo(() => {
    const t = {};
    feed.forEach(m => { const g = groupLabel(m.timestamp); t[g] = (t[g] || 0) + 1; });
    return t;
  }, [feed]);

  const unreadTotal = useMemo(() => platformMentions.filter(isUnread).length, [platformMentions, isUnread]);

  const selectedItem = useMemo(
    () => (selectedId ? platformMentions.find(m => mid(m) === selectedId) || null : null),
    [platformMentions, selectedId]
  );

  const relatedAll = useMemo(() => {
    if (!selectedItem) return [];
    const k = personKey(selectedItem);
    return platformMentions
      .filter(m => personKey(m) === k && mid(m) !== mid(selectedItem))
      .sort((a, b) => toTime(b.timestamp) - toTime(a.timestamp));
  }, [platformMentions, selectedItem]);

  // ── Selection ──
  const selectMention = useCallback((m) => {
    if (!m) return;
    const id = mid(m);
    setSelectedId(id);
    markSeen([id]);
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(`[data-mention-id="${CSS.escape(id)}"]`);
      el?.scrollIntoView({ block: 'nearest' });
    });
  }, [markSeen]);

  // Keyboard: ↑/↓ or j/k to move, Esc to close
  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (view !== 'feed' || pagedFeed.length === 0) return;
      const idx = pagedFeed.findIndex(m => mid(m) === selectedId);
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        selectMention(pagedFeed[Math.min(idx + 1, pagedFeed.length - 1)]);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        selectMention(pagedFeed[Math.max(idx - 1, 0)]);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, pagedFeed, selectedId, selectMention]);

  // Infinite scroll — load next page as the user nears the bottom
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return;
    const obs = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisibleCount(c => c + PAGE_SIZE); },
      { root: listRef.current, rootMargin: '300px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, view, visibleCount]);

  const switchPlatform = (id) => {
    setActivePlatform(id);
    setPersonFilter(null);
    setSelectedId(null);
    resetPaging();
  };

  const showPerson = (key, name) => {
    setPersonFilter({ key, name });
    setView('feed');
    resetPaging();
  };

  // ── Render ──
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#fafafa]">

      {/* ═════ Header ═════ */}
      <div className="shrink-0 bg-white border-b border-zinc-200 px-6 pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-[17px] font-semibold text-zinc-950 leading-tight">Mentions</h1>
            <p className="text-xs text-zinc-500 mt-1">See who mentioned or tagged your account on other people&apos;s posts.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {lastSynced && <span className="hidden md:inline text-[11px] text-zinc-400 mr-1">Updated {timeAgo(lastSynced)}</span>}
            <button
              onClick={() => markSeen(platformMentions.map(mid))}
              disabled={unreadTotal === 0}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-zinc-700 cursor-pointer"
            >
              <CheckCheck size={13} /> Mark all read
            </button>
            <button
              onClick={() => syncLiveMentions(false)}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
              {syncing ? 'Checking…' : 'Check for new'}
            </button>
          </div>
        </div>

        {/* Platform tabs + view switch */}
        <div className="mt-4 flex items-end justify-between gap-4">
          <div className="flex items-center gap-6">
            {[
              { id: 'instagram', label: 'Instagram', sub: accountInfo.igUsername ? `@${accountInfo.igUsername}` : null, icon: <Smartphone size={14} />, count: mentions.filter(m => m.platform === 'instagram').length },
              { id: 'facebook', label: 'Facebook', sub: accountInfo.fbPageName, icon: <Globe size={14} />, count: mentions.filter(m => m.platform === 'facebook').length },
            ].map(tab => {
              const active = activePlatform === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => switchPlatform(tab.id)}
                  className={`-mb-px flex items-center gap-2 pb-2.5 border-b-2 text-[13px] whitespace-nowrap cursor-pointer ${
                    active ? 'border-zinc-900 text-zinc-950 font-semibold' : 'border-transparent text-zinc-500 hover:text-zinc-800 font-medium'
                  }`}
                >
                  {tab.icon}
                  {tab.label}
                  {tab.sub && <span className="text-[11px] font-normal text-zinc-400 max-w-[150px] truncate">{tab.sub}</span>}
                  <span className={`text-[10px] font-mono-num font-semibold px-1.5 py-0.5 rounded ${active ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-600'}`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mb-2 flex items-center bg-zinc-100 p-0.5 rounded-md border border-zinc-200/80">
            {[
              { id: 'feed', label: 'All mentions', icon: <List size={12} /> },
              { id: 'people', label: 'By person', icon: <Users size={12} /> },
            ].map(v => (
              <button
                key={v.id}
                onClick={() => { setView(v.id); resetPaging(); }}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] text-xs cursor-pointer ${
                  view === v.id ? 'bg-white text-zinc-950 font-semibold shadow-2xs border border-zinc-200/80' : 'text-zinc-600 hover:text-zinc-900 font-medium'
                }`}
              >
                {v.icon}{v.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ═════ Body: list + detail ═════ */}
      <div className="flex-1 min-h-0 flex">

        {/* List column */}
        <div className="flex-1 min-w-0 flex flex-col">

          {/* Toolbar */}
          <div className="shrink-0 px-6 py-3 bg-[#fafafa] border-b border-zinc-200">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 flex-wrap">
                {TYPE_FILTERS.map(f => {
                  const active = typeFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => { setTypeFilter(f.id); resetPaging(); }}
                      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs cursor-pointer ${
                        active ? 'bg-zinc-900 border-zinc-900 text-white font-semibold' : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50 font-medium'
                      }`}
                    >
                      {f.label}
                      <span className={`font-mono-num text-[10px] ${active ? 'text-zinc-300' : 'text-zinc-400'}`}>{counts[f.id]}</span>
                    </button>
                  );
                })}
              </div>

              {personFilter && (
                <span className="inline-flex items-center gap-1 h-6 pl-2.5 pr-1 rounded-full bg-zinc-900 text-white text-[11px] font-medium">
                  From: {personFilter.name}
                  <button onClick={() => { setPersonFilter(null); resetPaging(); }} className="w-4 h-4 rounded-full hover:bg-white/20 flex items-center justify-center cursor-pointer">
                    <X size={10} />
                  </button>
                </span>
              )}
            </div>
          </div>

          {/* Scrollable list */}
          <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto">
            {loading ? (
              <div>
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="flex items-start gap-3 px-6 py-3 border-b border-zinc-100 bg-white animate-pulse">
                    <div className="w-8 h-8 rounded-full bg-zinc-100" />
                    <div className="flex-1 space-y-1.5 py-0.5">
                      <div className="h-3 w-1/2 bg-zinc-100 rounded" />
                      <div className="h-2.5 w-1/3 bg-zinc-100 rounded" />
                    </div>
                  </div>
                ))}
              </div>
            ) : activeList.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <div className="w-10 h-10 mx-auto rounded-full bg-zinc-100 flex items-center justify-center text-zinc-400">
                  <AtSign size={18} />
                </div>
                <p className="mt-3 text-[13px] font-semibold text-zinc-800">
                  No mentions yet
                </p>
                <p className="mt-1 text-xs text-zinc-500 max-w-sm mx-auto">
                  When someone mentions {myName} on {activePlatform === 'instagram' ? 'Instagram' : 'Facebook'}, it will show up here.
                </p>
              </div>
            ) : view === 'feed' ? (
              <div>
                {groupedFeed.map(group => (
                  <section key={group.label}>
                    <h2 className="sticky top-0 z-10 px-6 py-1.5 bg-[#fafafa]/95 backdrop-blur-xs border-b border-zinc-200 text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-500">
                      {group.label}
                      <span className="font-mono-num text-zinc-400"> · {groupTotals[group.label] || group.items.length}</span>
                    </h2>
                    <div className="pl-3">
                      {group.items.map(item => (
                        <MentionRow
                          key={mid(item)}
                          item={item}
                          selected={mid(item) === selectedId}
                          unread={isUnread(item)}
                          onSelect={() => selectMention(item)}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="bg-white">
                {pagedPeople.map((p, idx) => (
                  <button
                    key={p.key}
                    onClick={() => showPerson(p.key, p.name)}
                    className="w-full text-left flex items-center gap-3 px-6 py-2.5 border-b border-zinc-100 hover:bg-zinc-50 cursor-pointer"
                  >
                    <span className="w-5 text-[11px] font-mono-num text-zinc-400 text-right shrink-0">{idx + 1}</span>
                    <Avatar src={p.avatar} name={p.name} size={32} />
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] text-zinc-900 font-medium truncate">
                        {p.name}
                        {p.handle && p.handle.toLowerCase() !== p.name.toLowerCase() && <span className="text-zinc-400 font-normal"> @{p.handle}</span>}
                      </p>
                      <p className="text-xs text-zinc-500 truncate">Last: {p.lastText || 'Tagged without text'}</p>
                    </div>
                    <div className="hidden md:flex items-center gap-3 text-[11px] text-zinc-500 shrink-0">
                      <span className="inline-flex items-center gap-1"><MessageSquare size={11} />{p.comments}</span>
                      <span className="inline-flex items-center gap-1"><Tag size={11} />{p.tags}</span>
                      <span className="w-14 text-right font-mono-num text-zinc-400">{timeAgo(p.last)}</span>
                    </div>
                    <span className="min-w-[34px] text-center text-xs font-mono-num font-semibold px-2 py-0.5 rounded bg-zinc-100 text-zinc-800 shrink-0">
                      {p.total}
                    </span>
                    {p.unread > 0 && <span className="w-1.5 h-1.5 rounded-full bg-[#0d99ff] shrink-0" title={`${p.unread} unread`} />}
                    <ChevronRight size={14} className="text-zinc-300 shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {/* Paging footer */}
            {!loading && activeList.length > 0 && (
              <div className="px-6 py-4 text-center">
                {hasMore ? (
                  <div ref={sentinelRef} className="flex flex-col items-center gap-2">
                    <span className="text-[11px] text-zinc-400 font-mono-num">
                      Showing {Math.min(visibleCount, activeList.length).toLocaleString()} of {activeList.length.toLocaleString()}
                    </span>
                    <button
                      onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
                      className="h-7 px-3 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
                    >
                      Load more
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-zinc-400">
                    {activeList.length.toLocaleString()} {view === 'feed' ? 'mentions' : 'people'} · end of list
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Detail pane — docked on desktop/laptop screens, slide-over on small screens */}
        {view === 'feed' && (
          <aside
            className={`${selectedItem ? 'flex' : 'hidden lg:flex'} fixed inset-0 z-40 lg:static lg:z-auto lg:w-[380px] lg:shrink-0 bg-white lg:border-l border-zinc-200 flex-col`}
          >
            {selectedItem ? (
              <MentionDetail
                item={selectedItem}
                related={relatedAll.slice(0, 5)}
                relatedTotal={relatedAll.length}
                unread={isUnread(selectedItem)}
                onClose={() => setSelectedId(null)}
                onToggleRead={() => (isUnread(selectedItem) ? markSeen([mid(selectedItem)]) : markUnread(mid(selectedItem)))}
                onSelect={selectMention}
                onShowAllFromPerson={() => showPerson(personKey(selectedItem), displayName(selectedItem))}
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
                <div className="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-400">
                  <AtSign size={18} />
                </div>
                <p className="mt-3 text-[13px] font-semibold text-zinc-800">Select a mention</p>
                <p className="mt-1 text-xs text-zinc-500">
                  Click any row to see the full comment and the post.<br />
                  Use <kbd className="px-1 py-0.5 rounded border border-zinc-200 bg-zinc-50 font-mono-num text-[10px]">↑</kbd>{' '}
                  <kbd className="px-1 py-0.5 rounded border border-zinc-200 bg-zinc-50 font-mono-num text-[10px]">↓</kbd> to move through the list.
                </p>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
