import React, { useState, useEffect, useRef } from 'react';
import {
  Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight,
  MoreHorizontal, Image as ImageIcon, Link, Camera, Smile, Hash, FilePlus, UserPlus,
  MapPin, AtSign, Globe, Smartphone, Send, Trash2, Plus, Edit3, AlertCircle, X
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const authenticatedFetch = async (url, options = {}) => {
  const token = localStorage.getItem('agentToken');
  const headers = { ...options.headers };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return fetch(url, { ...options, headers });
};

export default function CalendarTab({ currentAgent }) {
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasConnections, setHasConnections] = useState(null);

  // Date State (always starts at current month/year)
  const today = new Date();
  const currentRealYear = today.getFullYear();
  const currentRealMonth = today.getMonth();
  const todayStart = new Date(currentRealYear, currentRealMonth, today.getDate());

  const [currentDate, setCurrentDate] = useState(() => new Date(currentRealYear, currentRealMonth, 1));
  const [showMonthYearPicker, setShowMonthYearPicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(currentRealYear);
  const pickerRef = useRef(null);

  // Past-date warning toast state
  const [pastDateError, setPastDateError] = useState(null);
  const warningTimerRef = useRef(null);

  const triggerPastDateWarning = (msg = 'You cannot post for the past date.') => {
    setPastDateError(msg);
    if (warningTimerRef.current) clearTimeout(warningTimerRef.current);
    warningTimerRef.current = setTimeout(() => {
      setPastDateError(null);
    }, 3500);
  };

  // Close Month/Year picker when clicking outside
  useEffect(() => {
    const handleOutside = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setShowMonthYearPicker(false);
      }
    };
    if (showMonthYearPicker) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showMonthYearPicker]);

  // Modal / Compose state
  const [showCompose, setShowCompose] = useState(false);
  const [selectedDayPost, setSelectedDayPost] = useState(null);
  const [editingPostId, setEditingPostId] = useState(null);
  const [publishing, setPublishing] = useState(false);

  // Form state
  const [platform, setPlatform] = useState('instagram');
  const [postType, setPostType] = useState('feed');
  const [text, setText] = useState('');
  const [file, setFile] = useState(null);
  const [publicUrl, setPublicUrl] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');

  // Minimum datetime-local string (now)
  const tzOffsetMs = today.getTimezoneOffset() * 60000;
  const minDateTimeLocal = new Date(Date.now() - tzOffsetMs).toISOString().slice(0, 16);

  // Check if agent has connections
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

  const fetchPosts = async () => {
    try {
      const r = await authenticatedFetch(`${API_URL}/api/schedule`);
      if (r.ok) {
        const data = await r.json();
        setPosts(Array.isArray(data) ? data : []);
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (hasConnections === false) return;
    fetchPosts();
    const interval = setInterval(fetchPosts, 30000);
    return () => clearInterval(interval);
  }, [hasConnections]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!scheduledAt) return alert('Please select a scheduled time');

    const chosenDate = new Date(scheduledAt);
    const chosenDayStart = new Date(chosenDate.getFullYear(), chosenDate.getMonth(), chosenDate.getDate());
    if (chosenDayStart < todayStart) {
      triggerPastDateWarning('You cannot post for the past date.');
      return;
    }

    setLoading(true);
    try {
      let media_url = null;
      if (publicUrl) {
        media_url = publicUrl;
      } else if (file) {
        const formData = new FormData();
        formData.append('media', file);
        const uploadRes = await authenticatedFetch(`${API_URL}/api/upload`, {
          method: 'POST',
          body: formData
        });
        const uploadData = await uploadRes.json();
        if (uploadData.error) throw new Error(uploadData.error);
        media_url = uploadData.url;
      }

      const isoScheduledAt = chosenDate.toISOString();
      const url = editingPostId ? `${API_URL}/api/schedule/${editingPostId}` : `${API_URL}/api/schedule`;
      const method = editingPostId ? 'PUT' : 'POST';

      const scheduleRes = await authenticatedFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, text, media_url, scheduled_at: isoScheduledAt, post_type: postType })
      });
      const scheduleData = await scheduleRes.json();
      if (scheduleData.error) throw new Error(scheduleData.error);

      // Reset form
      setText('');
      setFile(null);
      setPublicUrl('');
      setScheduledAt('');
      setEditingPostId(null);
      setShowCompose(false);
      fetchPosts();
    } catch (err) {
      alert('Error scheduling post: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('Are you sure you want to delete this scheduled post?')) return;
    try {
      await authenticatedFetch(`${API_URL}/api/schedule/${id}`, { method: 'DELETE' });
      setSelectedDayPost(null);
      fetchPosts();
    } catch {
      alert('Error deleting post');
    }
  };

  const handleEdit = (post) => {
    setEditingPostId(post.id);
    setPlatform(post.platform || 'instagram');
    setPostType(post.postType || post.post_type || 'feed');
    setText(post.text || '');
    setPublicUrl(post.mediaUrl || post.media_url || '');
    setFile(null);
    const rawDate = post.scheduledAt || post.scheduled_at;
    if (rawDate) {
      const dt = new Date(rawDate);
      const tzoffset = dt.getTimezoneOffset() * 60000;
      setScheduledAt(new Date(dt - tzoffset).toISOString().slice(0, 16));
    }
    setSelectedDayPost(null);
    setShowCompose(true);
  };

  const handlePublishNow = async (post) => {
    setPublishing(true);
    try {
      const res = await authenticatedFetch(`${API_URL}/api/schedule/${post.id}/publish`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed to publish post');
      setSelectedDayPost(null);
      fetchPosts();
    } catch (err) {
      alert('Publish failed: ' + err.message);
    } finally {
      setPublishing(false);
    }
  };

  // Helper functions for Calendar
  const getDaysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const getFirstDayOfMonth = (y, m) => new Date(y, m, 1).getDay();

  const year = currentDate.getFullYear();
  const monthIdx = currentDate.getMonth();
  const monthName = MONTH_NAMES[monthIdx];

  // Block navigating to any previous month or previous year
  const isAtMinMonth = year < currentRealYear || (year === currentRealYear && monthIdx <= currentRealMonth);

  const handlePrevMonth = () => {
    if (isAtMinMonth) {
      triggerPastDateWarning('Cannot select a previous month or year.');
      return;
    }
    setCurrentDate(new Date(year, monthIdx - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(year, monthIdx + 1, 1));
  };

  const daysInMonth = getDaysInMonth(year, monthIdx);
  const firstDay = getFirstDayOfMonth(year, monthIdx);
  const totalCells = firstDay + daysInMonth > 35 ? 42 : 35;

  // Group posts by date
  const postsByDate = {};
  posts.forEach(post => {
    const rawDate = post.scheduledAt || post.scheduled_at;
    const d = new Date(rawDate);
    if (!isNaN(d.getTime()) && d.getFullYear() === year && d.getMonth() === monthIdx) {
      const day = d.getDate();
      if (!postsByDate[day]) postsByDate[day] = [];
      postsByDate[day].push(post);
    }
  });

  // Available years (current year + next 6 years; previous years are excluded)
  const availableYears = Array.from({ length: 7 }, (_, idx) => currentRealYear + idx);

  return (
    <div className="flex flex-1 min-h-0 h-full w-full bg-[#fafafa] overflow-hidden p-3 relative">

      {/* Past-Date Toast Banner */}
      {pastDateError && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-zinc-900 text-white px-4 py-2.5 rounded-lg shadow-lg border border-zinc-700 flex items-center gap-2.5 text-xs font-medium animate-in fade-in slide-in-from-top-2 duration-150">
          <AlertCircle size={15} className="text-rose-400 shrink-0" />
          <span>{pastDateError}</span>
          <button
            onClick={() => setPastDateError(null)}
            className="text-zinc-400 hover:text-white ml-1 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* MAIN CALENDAR AREA */}
      <div className="flex-1 min-w-0 min-h-0 bg-white rounded-lg border border-zinc-200 flex flex-col z-10 overflow-hidden">

        {/* HEADER */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-200 gap-2 shrink-0">

          <div className="flex items-center gap-2 flex-shrink-0 relative" ref={pickerRef}>
            <div className="flex bg-zinc-100 p-0.5 rounded-md border border-zinc-200/80">
              <button
                onClick={handlePrevMonth}
                disabled={isAtMinMonth}
                title={isAtMinMonth ? 'Previous months cannot be selected' : 'Previous month'}
                className={`p-1 rounded transition-all ${
                  isAtMinMonth
                    ? 'text-zinc-300 cursor-not-allowed'
                    : 'text-zinc-500 hover:bg-white hover:text-zinc-800 cursor-pointer'
                }`}
              >
                <ChevronLeft size={15} />
              </button>
              <button
                onClick={handleNextMonth}
                title="Next month"
                className="p-1 rounded text-zinc-500 hover:bg-white hover:text-zinc-800 transition-all cursor-pointer"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {/* Clickable Month & Year Selector Button */}
            <button
              type="button"
              onClick={() => {
                setPickerYear(year);
                setShowMonthYearPicker(v => !v);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-200 hover:bg-zinc-50 text-xs font-semibold text-zinc-900 tracking-tight whitespace-nowrap cursor-pointer"
              title="Click to select month and year"
            >
              <span>{monthName}</span>
              <span className="text-zinc-500 font-mono-num">{year}</span>
              <ChevronDown size={13} className="text-zinc-400" />
            </button>

            {/* Interactive Month & Year Picker Popover (Past Years & Past Months Disabled) */}
            {showMonthYearPicker && (
              <div className="absolute left-0 top-10 w-[264px] bg-white rounded-lg shadow-xl border border-zinc-200 p-3 z-50">
                {/* Year Switcher Header */}
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-zinc-100">
                  <button
                    type="button"
                    disabled={pickerYear <= currentRealYear}
                    onClick={() => {
                      if (pickerYear > currentRealYear) setPickerYear(y => y - 1);
                    }}
                    className={`p-1 rounded border ${
                      pickerYear <= currentRealYear
                        ? 'border-zinc-100 text-zinc-300 cursor-not-allowed'
                        : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50 cursor-pointer'
                    }`}
                    title={pickerYear <= currentRealYear ? 'Previous years are disabled' : 'Previous year'}
                  >
                    <ChevronLeft size={13} />
                  </button>

                  <select
                    value={pickerYear}
                    onChange={e => setPickerYear(Number(e.target.value))}
                    className="text-xs font-mono-num font-semibold text-zinc-900 bg-zinc-50 border border-zinc-200 rounded px-2 py-1 cursor-pointer focus:outline-none"
                  >
                    {availableYears.map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setPickerYear(y => y + 1)}
                    className="p-1 rounded border border-zinc-200 text-zinc-600 hover:bg-zinc-50 cursor-pointer"
                    title="Next year"
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>

                {/* 12-Month Grid */}
                <div className="grid grid-cols-3 gap-1.5">
                  {SHORT_MONTHS.map((mLabel, mIndex) => {
                    const isPastMonth = pickerYear < currentRealYear || (pickerYear === currentRealYear && mIndex < currentRealMonth);
                    const isSelected = pickerYear === year && mIndex === monthIdx;
                    return (
                      <button
                        key={mLabel}
                        type="button"
                        disabled={isPastMonth}
                        onClick={() => {
                          if (isPastMonth) return;
                          setCurrentDate(new Date(pickerYear, mIndex, 1));
                          setShowMonthYearPicker(false);
                        }}
                        className={`py-1.5 px-2 rounded text-xs font-medium transition-colors ${
                          isPastMonth
                            ? 'bg-zinc-50 text-zinc-300 cursor-not-allowed line-through'
                            : isSelected
                              ? 'bg-zinc-900 text-white font-semibold cursor-pointer'
                              : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-700 cursor-pointer'
                        }`}
                      >
                        {mLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 relative flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                setCurrentDate(new Date(currentRealYear, currentRealMonth, 1));
                setShowMonthYearPicker(false);
              }}
              className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-xs font-medium text-zinc-700 cursor-pointer"
            >
              Today
            </button>

            <button
              onClick={() => {
                const defaultDate = new Date(Date.now() + 3600000 - tzOffsetMs).toISOString().slice(0, 16);
                setScheduledAt(defaultDate);
                setShowCompose(true);
              }}
              className="bg-zinc-900 hover:bg-zinc-800 text-white px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> <span className="hidden sm:inline">New Post</span>
            </button>
          </div>
        </div>

        {/* CALENDAR GRID */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Days of week — aligned with cell columns and vertical grid dividers */}
          <div className="grid grid-cols-7 border-b border-zinc-200 bg-zinc-50/80 shrink-0">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, idx) => (
              <div
                key={d}
                className={`px-2.5 py-1.5 text-[10px] uppercase tracking-[0.06em] font-semibold text-zinc-500 border-r border-zinc-200/70 ${
                  idx === 6 ? 'border-r-0' : ''
                }`}
              >
                {d}
              </div>
            ))}
          </div>

          {/* Grid Cells - Equal rows fitting 100% inside the viewport */}
          <div className={`flex-1 min-h-0 grid grid-cols-7 ${totalCells === 42 ? 'grid-rows-6' : 'grid-rows-5'}`}>
            {Array.from({ length: totalCells }).map((_, i) => {
              const day = i - firstDay + 1;
              const isCurrentMonth = day > 0 && day <= daysInMonth;
              const displayDay = isCurrentMonth ? day : (day <= 0 ? getDaysInMonth(year, monthIdx - 1) + day : day - daysInMonth);
              const dayPosts = isCurrentMonth ? (postsByDate[day] || []) : [];
              const isToday = isCurrentMonth && day === today.getDate() && monthIdx === currentRealMonth && year === currentRealYear;

              const cellDate = new Date(year, monthIdx, day);
              const isPastDate = !isCurrentMonth ? (day <= 0 || cellDate < todayStart) : (cellDate < todayStart);
              const isLastRow = i >= totalCells - 7;

              return (
                <div
                  key={i}
                  onClick={() => {
                    if (!isCurrentMonth || isPastDate) {
                      triggerPastDateWarning('You cannot post for the past date.');
                      return;
                    }
                    const selectedDate = new Date(year, monthIdx, day, 12, 0);
                    if (isToday) {
                      const nextHour = new Date(Date.now() + 30 * 60000 - tzOffsetMs);
                      setScheduledAt(nextHour.toISOString().slice(0, 16));
                    } else {
                      const localISOTime = new Date(selectedDate - tzOffsetMs).toISOString().slice(0, 16);
                      setScheduledAt(localISOTime);
                    }
                    setShowCompose(true);
                  }}
                  className={`px-2 py-1.5 flex flex-col min-h-0 overflow-hidden border-r border-zinc-200/70 transition-colors ${
                    isLastRow ? 'border-b-0' : 'border-b'
                  } ${
                    !isCurrentMonth || isPastDate
                      ? 'bg-zinc-50/60 cursor-not-allowed'
                      : 'bg-white hover:bg-zinc-50/80 cursor-pointer'
                  } ${i % 7 === 6 ? 'border-r-0' : ''}`}
                >
                  {/* Day Number Row */}
                  <div className="flex items-center justify-between mb-1 shrink-0">
                    <span
                      className={`text-[11px] font-mono-num font-semibold leading-none inline-flex items-center justify-center rounded-[5px] ${
                        isToday
                          ? 'bg-zinc-900 text-white min-w-[22px] h-[20px] px-1.5 shadow-2xs'
                          : (!isCurrentMonth || isPastDate)
                            ? 'text-zinc-400/80 h-[20px] px-1'
                            : 'text-zinc-800 h-[20px] px-1'
                      }`}
                    >
                      {displayDay}
                    </span>
                    {dayPosts.length > 0 && (
                      <span className="text-[9px] font-mono-num font-medium text-zinc-400 px-1">
                        {dayPosts.length}
                      </span>
                    )}
                  </div>

                  {/* Scheduled Posts — Symmetric Full-Width Chips without Clipping */}
                  <div className="flex flex-col gap-[3px] overflow-y-auto no-scrollbar flex-1 min-h-0 w-full pr-0">
                    {dayPosts.map((p, idx) => {
                      const isFb = p.platform === 'facebook';
                      const isPublished = p.status === 'published';
                      return (
                        <div
                          key={p.id || idx}
                          onClick={(e) => { e.stopPropagation(); setSelectedDayPost(p); }}
                          className={`group relative w-full h-[18px] text-[10px] leading-none rounded-[4px] px-1.5 flex items-center justify-between cursor-pointer border shrink-0 transition-colors ${
                            isFb
                              ? 'bg-blue-50/70 border-blue-200/90 text-zinc-800 hover:bg-blue-100/70'
                              : 'bg-zinc-100 border-zinc-200/90 text-zinc-900 hover:bg-zinc-200/80'
                          }`}
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            {isFb ? (
                              <Globe size={9} className="text-[#0d99ff] shrink-0" />
                            ) : (
                              <Smartphone size={9} className="text-zinc-700 shrink-0" />
                            )}
                            <span className="font-medium truncate capitalize">{p.postType || p.post_type}</span>
                          </div>
                          <span
                            className={`font-mono-num font-bold ml-1 shrink-0 text-[9px] ${
                              isPublished ? 'text-emerald-600' : 'text-amber-500'
                            }`}
                          >
                            {isPublished ? '✓' : '•'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* SELECTED POST POPOVER CARD */}
      {selectedDayPost && (() => {
        const postScheduledAt = selectedDayPost.scheduledAt || selectedDayPost.scheduled_at;
        const postTypeVal = selectedDayPost.postType || selectedDayPost.post_type;
        const rawMediaUrl = selectedDayPost.mediaUrl || selectedDayPost.media_url;
        const resolvedMediaUrl = rawMediaUrl ? (rawMediaUrl.startsWith('http') ? rawMediaUrl : `${API_URL}${rawMediaUrl}`) : null;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/25 backdrop-blur-xs p-4">
            <div className="absolute inset-0" onClick={() => setSelectedDayPost(null)}></div>

            <div className="relative bg-white w-full max-w-sm rounded-lg shadow-xl border border-zinc-200 flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-zinc-200 flex justify-between items-center bg-white">
                <h3 className="font-semibold text-zinc-900 text-xs flex items-center gap-2">
                  <CalendarIcon size={14} className="text-zinc-500" />
                  {new Date(postScheduledAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: '2-digit' })}
                </h3>
                <button onClick={() => setSelectedDayPost(null)} className="p-1 text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 rounded transition-colors cursor-pointer">
                  <X size={15} />
                </button>
              </div>

              <div className="p-4 flex-1 bg-zinc-50/50">
                <div className="flex items-center gap-3 mb-3">
                  <div className="w-9 h-9 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-800 relative flex-shrink-0">
                    <span className="font-bold text-xs uppercase">{selectedDayPost.platform.slice(0, 2)}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-xs text-zinc-900 leading-tight capitalize truncate">{selectedDayPost.platform} Post</h4>
                    <div className="text-[10px] text-zinc-500 flex items-center gap-1.5 mt-0.5 font-mono-num">
                      {new Date(postScheduledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      <span>•</span>
                      <span className="font-semibold text-zinc-700 uppercase">{postTypeVal}</span>
                      <span>•</span>
                      <span className={`font-semibold capitalize ${selectedDayPost.status === 'published' ? 'text-emerald-600' : selectedDayPost.status === 'failed' ? 'text-rose-600' : 'text-amber-600'}`}>
                        {selectedDayPost.status || 'pending'}
                      </span>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-zinc-700 mb-3 whitespace-pre-wrap leading-relaxed">{selectedDayPost.text}</p>

                {resolvedMediaUrl && (
                  <div className="rounded-md overflow-hidden border border-zinc-200 bg-black relative group">
                    {resolvedMediaUrl.match(/\.(mp4|mov)$/i) ? (
                      <video src={resolvedMediaUrl} className="w-full h-44 object-cover" controls />
                    ) : (
                      <img src={resolvedMediaUrl} className="w-full h-44 object-cover" alt="Media" />
                    )}
                  </div>
                )}
              </div>

              <div className="p-3 bg-white border-t border-zinc-200 flex items-center justify-between">
                <div className="flex gap-1">
                  <button onClick={() => handleDelete(selectedDayPost.id)} title="Delete scheduled post" className="p-1.5 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"><Trash2 size={15} /></button>
                  <button onClick={() => handleEdit(selectedDayPost)} title="Edit scheduled post" className="p-1.5 text-zinc-400 hover:text-zinc-800 hover:bg-zinc-100 rounded-md transition-colors cursor-pointer"><Edit3 size={15} /></button>
                </div>
                <button
                  onClick={() => handlePublishNow(selectedDayPost)}
                  disabled={publishing || selectedDayPost.status === 'published'}
                  className="bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white px-3.5 py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer"
                >
                  {publishing ? 'Publishing…' : selectedDayPost.status === 'published' ? 'Published' : 'Publish Now'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* COMPOSE NEW POST MODAL */}
      {showCompose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/30 backdrop-blur-xs p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-lg border border-zinc-200 overflow-hidden flex flex-col">

            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 flex-shrink-0">
              <h3 className="font-semibold text-zinc-900 flex items-center gap-2 text-xs">
                <Edit3 size={14} className="text-zinc-500" /> {editingPostId ? 'Edit Scheduled Post' : 'New Scheduled Post'}
              </h3>
              <button onClick={() => { setShowCompose(false); setEditingPostId(null); }} className="text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 p-1 rounded-md transition-colors cursor-pointer">
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-4 space-y-3">
              {/* Row 1: Platform + Post Type side by side */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1">Platform</label>
                  <div className="flex bg-zinc-100 p-0.5 rounded-md border border-zinc-200">
                    <button
                      type="button"
                      onClick={() => setPlatform('facebook')}
                      className={`flex-1 py-1.5 flex justify-center items-center gap-1.5 rounded-[5px] text-xs font-medium transition-all cursor-pointer ${
                        platform === 'facebook' ? 'bg-white shadow-2xs text-zinc-900 font-semibold border border-zinc-200/80' : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      <Globe size={12} /> Facebook
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlatform('instagram')}
                      className={`flex-1 py-1.5 flex justify-center items-center gap-1.5 rounded-[5px] text-xs font-medium transition-all cursor-pointer ${
                        platform === 'instagram' ? 'bg-white shadow-2xs text-zinc-900 font-semibold border border-zinc-200/80' : 'text-zinc-500 hover:text-zinc-800'
                      }`}
                    >
                      <Smartphone size={12} /> Instagram
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1">Post Type</label>
                  <div className="relative">
                    <select
                      value={postType}
                      onChange={e => setPostType(e.target.value)}
                      className="w-full appearance-none border border-zinc-200 rounded-md px-3 py-1.5 text-xs font-medium focus:outline-none bg-zinc-50 text-zinc-800 cursor-pointer"
                    >
                      <option value="feed">Feed Post</option>
                      <option value="story">Story</option>
                      <option value="reel">Reel</option>
                    </select>
                    <ChevronDown size={12} className="absolute right-2.5 top-2 text-zinc-400 pointer-events-none" />
                  </div>
                </div>
              </div>

              {/* Caption */}
              <div>
                <label className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1">Caption</label>
                <textarea
                  required
                  rows="3"
                  value={text}
                  onChange={e => setText(e.target.value)}
                  className="w-full border border-zinc-200 rounded-md p-2.5 text-xs focus:outline-none focus:bg-white resize-none bg-zinc-50 placeholder-zinc-400"
                  placeholder="Write post caption..."
                ></textarea>
              </div>

              {/* Media */}
              <div className="border border-zinc-200 rounded-md overflow-hidden">
                <div className="relative">
                  <input
                    type="file"
                    onChange={e => { setFile(e.target.files[0]); setPublicUrl(''); }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    accept="image/*,video/*"
                  />
                  <div className={`flex items-center gap-3 p-2.5 transition-all ${file ? 'bg-zinc-100' : 'bg-zinc-50 hover:bg-zinc-100/70'}`}>
                    <div className="w-8 h-8 rounded bg-white border border-zinc-200 flex items-center justify-center flex-shrink-0 text-zinc-500">
                      <ImageIcon size={15} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-zinc-800 truncate">{file ? file.name : 'Upload Photo or Video'}</p>
                      <p className="text-[10px] text-zinc-400">{file ? 'Ready to upload' : 'Click to browse local file'}</p>
                    </div>
                    {file && (
                      <button type="button" onClick={() => setFile(null)} className="text-rose-500 hover:text-rose-700 text-xs font-semibold flex-shrink-0 z-20 relative cursor-pointer">
                        ✕
                      </button>
                    )}
                  </div>
                </div>
                <div className="border-t border-zinc-200 bg-white px-3 py-1.5">
                  <input
                    type="url"
                    placeholder="Or paste public media URL…"
                    value={publicUrl}
                    onChange={e => { setPublicUrl(e.target.value); setFile(null); }}
                    className="w-full text-xs text-zinc-700 placeholder-zinc-400 focus:outline-none bg-transparent"
                  />
                </div>
              </div>

              {/* Date & Time (Past dates disabled via min attribute) */}
              <div>
                <label className="block text-[10px] font-semibold text-zinc-500 uppercase tracking-wider mb-1">Schedule Date & Time</label>
                <input
                  type="datetime-local"
                  required
                  min={minDateTimeLocal}
                  value={scheduledAt}
                  onChange={e => setScheduledAt(e.target.value)}
                  className="w-full border border-zinc-200 rounded-md px-3 py-1.5 text-xs font-mono-num focus:outline-none bg-zinc-50 font-medium text-zinc-800 cursor-pointer"
                />
              </div>

              {/* Submit */}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-zinc-900 hover:bg-zinc-800 text-white font-medium py-2 rounded-md transition-all flex items-center justify-center gap-2 disabled:opacity-60 text-xs cursor-pointer"
              >
                {loading ? 'Scheduling…' : 'Schedule Post'} <Send size={13} className={loading ? 'animate-pulse' : ''} />
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
