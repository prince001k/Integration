import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { User, Shield, Check, X, Plus, Users, KeyRound, Trash2, Edit3, GripVertical, ChevronDown, Type, AlignLeft, Hash, Calendar, CheckSquare, Settings2, Search, ChevronRight, GitBranch, Zap, FileText, CheckCircle2, Building2, MessageSquareText, Globe, Smartphone, Plug, SlidersHorizontal, ArrowLeft, Flag, Tag, Activity, UserCheck } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';

const ALL_PERMISSIONS = [
  { id: 'view_conversations', label: 'View Conversations', desc: 'Read incoming Instagram & Facebook chats and mentions' },
  { id: 'edit_conversations', label: 'Reply & Manage Tickets', desc: 'Send messages, media, tags, and update ticket priority' },
  { id: 'publish_posts', label: 'Schedule & Publish Content', desc: 'Create, edit, and publish feed posts, stories, and reels' },
  { id: 'manage_agents', label: 'Manage Team Agents', desc: 'Invite new workspace members, assign roles, and remove agents' },
  { id: 'manage_roles', label: 'Manage Custom Roles', desc: 'Create and modify role-based access control permissions' },
];

const VALID_VIEWS = [
  'home',
  'agents',
  'roles',
  'ticket-fields',
  'workspace-profile',
  'quick-replies',
  'instagram',
  'facebook',
];

export default function SettingsTab({ currentAgent }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = VALID_VIEWS.includes(searchParams.get('tab'))
    ? searchParams.get('tab')
    : 'home';
  const [activeTab, setActiveTabState] = useState(initialTab);
  const [activeSidebarCategory, setActiveSidebarCategory] = useState('team');
  const [hubSearch, setHubSearch] = useState('');
  const sectionRefs = useRef({});

  const setActiveTab = (tab) => {
    setActiveTabState(tab);
    setSearchParams(tab === 'home' ? {} : { tab }, { replace: true });
  };

  useEffect(() => {
    const t = searchParams.get('tab');
    const next = VALID_VIEWS.includes(t) ? t : 'home';
    if (next !== activeTab) {
      setActiveTabState(next);
    }
  }, [searchParams]);

  // State for Roles
  const [roles, setRoles] = useState([]);
  const [editingRole, setEditingRole] = useState(null);

  // State for Agents
  const [agents, setAgents] = useState([]);
  const [pendingRoles, setPendingRoles] = useState({});
  const [isAddingAgent, setIsAddingAgent] = useState(false);
  const [newAgent, setNewAgent] = useState({ name: '', email: '', password: '', role_id: '' });

  // State for Quick Replies & Integrations Status (for Admin modules)
  const [quickReplies, setQuickReplies] = useState([]);
  const [newQuickReply, setNewQuickReply] = useState({ title: '', body: '' });
  const [integrationsStatus, setIntegrationsStatus] = useState(null);

  // ─── State for Ticket Fields ────────────────────────────────────
  const [ticketFields, setTicketFields] = useState([]);
  const [editingField, setEditingField] = useState(null); // null | { id?, label, fieldType, options, required, position? }
  const [newOption, setNewOption] = useState('');
  const [fieldFilter, setFieldFilter] = useState('all'); // 'all' | 'default' | 'custom'
  const [fieldSearch, setFieldSearch] = useState('');
  const [dragging, setDragging] = useState(null); // index being dragged (existing field)
  const [draggingPaletteType, setDraggingPaletteType] = useState(null); // fieldType dragged from left palette
  const [isCanvasDragOver, setIsCanvasDragOver] = useState(false);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const dragOver = useRef(null);

  const DropdownBoxIcon = () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M5.5 7L8 9.5L10.5 7" />
    </svg>
  );

  const FIELD_TYPES = [
    { id: 'text',     label: 'Single-line text', icon: <Type size={13} strokeWidth={1.75} />,        badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'textarea', label: 'Multi-line text',  icon: <AlignLeft size={13} strokeWidth={1.75} />,   badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'checkbox', label: 'Checkbox',         icon: <CheckSquare size={13} strokeWidth={1.75} />, badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'dropdown', label: 'Dropdown',         icon: <DropdownBoxIcon />,                        badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'date',     label: 'Date',             icon: <Calendar size={13} strokeWidth={1.75} />,    badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'number',   label: 'Number',           icon: <Hash size={13} strokeWidth={1.75} />,        badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
    { id: 'decimal',  label: 'Decimal',          icon: <span className="text-[10px] font-mono font-bold leading-none">1.2</span>, badge: 'bg-zinc-100 text-zinc-700 border-zinc-200' },
  ];

  const getFieldMeta = (field) => {
    const base = FIELD_TYPES.find(t => t.id === field.fieldType) || FIELD_TYPES[0];
    if (field.defaultKey === 'sentiment') return { ...base, icon: <Activity size={13} strokeWidth={1.75} /> };
    if (field.defaultKey === 'source') return { ...base, icon: <Globe size={13} strokeWidth={1.75} /> };
    return base;
  };

  const fetchRoles = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/roles`);
      setRoles(Array.isArray(res.data) ? res.data : []);
    } catch (e) {
      console.error('Failed to fetch roles', e);
    }
  };

  const fetchAgents = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/agents`);
      setAgents(Array.isArray(res.data) ? res.data : []);
      setPendingRoles({});
    } catch (e) {
      console.error('Failed to fetch agents', e);
    }
  };

  const fetchQuickReplies = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/quick-replies`);
      setQuickReplies(Array.isArray(res.data) ? res.data : []);
    } catch (e) { console.error('Failed to fetch quick replies', e); }
  };

  const fetchIntegrationsStatus = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/integrations/status`);
      setIntegrationsStatus(res.data || null);
    } catch (e) { console.error('Failed to fetch integrations status', e); }
  };

  useEffect(() => {
    fetchRoles();
    fetchAgents();
    fetchTicketFields();
    fetchQuickReplies();
    fetchIntegrationsStatus();
  }, []);

  const createQuickReply = async () => {
    if (!newQuickReply.title.trim() || !newQuickReply.body.trim()) return;
    try {
      await axios.post(`${API_URL}/api/quick-replies`, newQuickReply);
      setNewQuickReply({ title: '', body: '' });
      fetchQuickReplies();
    } catch (e) { console.error('Failed to create quick reply', e); }
  };

  const deleteQuickReply = async (id) => {
    try {
      await axios.delete(`${API_URL}/api/quick-replies/${id}`);
      fetchQuickReplies();
    } catch (e) { console.error('Failed to delete quick reply', e); }
  };

  // ─── Ticket Field helpers ─────────────────────────────────────
  const fetchTicketFields = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/ticket-fields`);
      setTicketFields(Array.isArray(res.data) ? res.data : []);
    } catch (e) { console.error('Failed to fetch ticket fields', e); }
  };

  useEffect(() => {
    if (activeTab === 'ticket-fields') fetchTicketFields();
  }, [activeTab]);

  const saveTicketField = async () => {
    if (!editingField?.label?.trim()) return;
    try {
      if (editingField.id) {
        await axios.put(`${API_URL}/api/ticket-fields/${editingField.id}`, editingField);
      } else {
        await axios.post(`${API_URL}/api/ticket-fields`, editingField);
      }
      setEditingField(null);
      setNewOption('');
      fetchTicketFields();
    } catch (e) { console.error('Failed to save ticket field', e); }
  };

  const deleteTicketField = async (id) => {
    if (!confirm('Delete this field? All saved values for this field will also be removed.')) return;
    try {
      await axios.delete(`${API_URL}/api/ticket-fields/${id}`);
      fetchTicketFields();
    } catch (e) { console.error('Failed to delete ticket field', e); }
  };

  // Drag-and-drop handlers (palette -> canvas AND row reorder)
  const handleDragStart = (idx) => {
    setDraggingPaletteType(null);
    setDragging(idx);
  };
  const handleDragEnter = (idx) => {
    dragOver.current = idx;
    setDragOverIdx(idx);
  };
  const handleDragEnd = async () => {
    if (dragging === null || dragOver.current === null || dragging === dragOver.current) {
      setDragging(null); setDragOverIdx(null); dragOver.current = null; return;
    }
    const updated = [...ticketFields];
    const [moved] = updated.splice(dragging, 1);
    updated.splice(dragOver.current, 0, moved);
    const reordered = updated.map((f, i) => ({ ...f, position: i }));
    setTicketFields(reordered);
    setDragging(null);
    setDragOverIdx(null);
    dragOver.current = null;
    try {
      await axios.put(`${API_URL}/api/ticket-fields-reorder`, {
        order: reordered.map((f) => ({ id: f.id, position: f.position })),
      });
    } catch (e) { console.error('Reorder failed', e); fetchTicketFields(); }
  };

  const handlePaletteDragStart = (e, fieldType) => {
    setDragging(null);
    setDraggingPaletteType(fieldType);
    e.dataTransfer.setData('text/plain', fieldType);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleCanvasDrop = (e, dropPosition) => {
    e.preventDefault();
    setIsCanvasDragOver(false);
    setDragOverIdx(null);
    const paletteType = draggingPaletteType || e.dataTransfer.getData('text/plain');
    if (paletteType && FIELD_TYPES.some(t => t.id === paletteType)) {
      setEditingField({
        label: '',
        fieldType: paletteType,
        options: paletteType === 'dropdown' ? [] : [],
        required: false,
        position: typeof dropPosition === 'number' ? dropPosition : ticketFields.length,
      });
      setDraggingPaletteType(null);
    }
  };

  const saveRole = async (role) => {
    if (!role.name?.trim()) return;
    try {
      if (role.id) {
        await axios.put(`${API_URL}/api/roles/${role.id}`, role);
      } else {
        await axios.post(`${API_URL}/api/roles`, role);
      }
      setEditingRole(null);
      fetchRoles();
    } catch (e) {
      console.error('Failed to save role', e);
    }
  };

  const deleteRole = async (id) => {
    if (!confirm('Delete this role?')) return;
    try {
      await axios.delete(`${API_URL}/api/roles/${id}`);
      fetchRoles();
    } catch (e) {
      console.error('Failed to delete role', e);
    }
  };

  const saveAgentRoles = async () => {
    try {
      for (const [agentId, roleId] of Object.entries(pendingRoles)) {
        await axios.put(`${API_URL}/api/agents/${agentId}`, { role_id: roleId || null });
      }
      fetchAgents();
      const storedToken = localStorage.getItem('agentToken');
      if (storedToken) {
        const res = await fetch(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${storedToken}` } });
        if (res.ok) {
          const freshAgent = await res.json();
          localStorage.setItem('currentAgent', JSON.stringify(freshAgent));
          window.location.reload();
        }
      }
    } catch (e) {
      console.error('Failed to update agent roles', e);
    }
  };

  const createAgent = async () => {
    if (!newAgent.name || !newAgent.email) return;
    try {
      await axios.post(`${API_URL}/api/agents`, newAgent);
      setIsAddingAgent(false);
      setNewAgent({ name: '', email: '', password: '', role_id: '' });
      fetchAgents();
    } catch (e) {
      console.error('Failed to create agent', e);
    }
  };

  const deleteAgent = async (id) => {
    if (!confirm('Are you sure you want to remove this agent?')) return;
    try {
      await axios.delete(`${API_URL}/api/agents/${id}`);
      fetchAgents();
    } catch (e) {
      console.error('Failed to delete agent', e);
    }
  };

  const hasPerm = (perm) => {
    if (currentAgent?.role?.toLowerCase() === 'admin') return true;
    return currentAgent?.permissions?.includes(perm);
  };

  if (!hasPerm('manage_roles') && !hasPerm('manage_agents')) {
    return (
      <div className="flex-1 bg-[#f8fafc] p-8 flex items-center justify-center">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center max-w-md shadow-xs">
          <Shield size={36} className="mx-auto text-slate-300 mb-3" />
          <h2 className="text-base font-extrabold text-slate-900">Restricted Access</h2>
          <p className="text-xs text-slate-500 mt-1">
            You do not have permission to manage workspace roles or team members. Contact your workspace administrator.
          </p>
        </div>
      </div>
    );
  }

  const ADMIN_SECTIONS = [
    {
      id: 'team',
      label: 'Team',
      subtitle: "Define agents' access levels and team directory",
      icon: <Users size={16} />,
      items: [
        {
          id: 'agents',
          title: 'Team Agents',
          desc: 'Invite team members, manage workspace agents, and assign roles.',
          icon: <Users size={18} />,
          perm: 'manage_agents',
          configured: agents.length > 0,
          meta: `${agents.length} active`,
        },
        {
          id: 'roles',
          title: 'Roles & Permissions',
          desc: 'Define custom access control permissions for support agents and admins.',
          icon: <KeyRound size={18} />,
          perm: 'manage_roles',
          configured: roles.length > 0,
          meta: `${roles.length} roles`,
        },
      ],
    },
    {
      id: 'workflows',
      label: 'Workflows',
      subtitle: 'Set up your ticket routing and resolution process',
      icon: <GitBranch size={16} />,
      items: [
        {
          id: 'ticket-fields',
          title: 'Ticket Fields',
          desc: 'Customize ticket properties with drag-and-drop fields to categorize and capture details.',
          icon: <SlidersHorizontal size={18} />,
          perm: 'manage_roles',
          configured: ticketFields.length > 0,
          meta: ticketFields.length > 0 ? `${ticketFields.length} custom` : 'Default only',
        },
      ],
    },
    {
      id: 'general',
      label: 'General Settings',
      subtitle: 'Manage workspace profile and canned responses',
      icon: <Settings2 size={16} />,
      items: [
        {
          id: 'workspace-profile',
          title: 'Workspace Profile',
          desc: 'View and manage organization details, domain identity, and workspace defaults.',
          icon: <Building2 size={18} />,
          configured: true,
        },
        {
          id: 'quick-replies',
          title: 'Quick Replies',
          desc: 'Create and reuse canned response templates for faster customer support replies.',
          icon: <MessageSquareText size={18} />,
          configured: quickReplies.length > 0,
          meta: `${quickReplies.length} saved`,
        },
      ],
    },
    {
      id: 'integrations',
      label: 'Integrations',
      subtitle: 'Connect Instagram, Facebook, and external channels',
      icon: <Plug size={16} />,
      items: [
        {
          id: 'instagram',
          title: 'Instagram',
          desc: 'Connect your Instagram business account to handle DMs, comments, and mentions.',
          icon: <Smartphone size={18} />,
          configured: Boolean(integrationsStatus?.igConnected),
        },
        {
          id: 'facebook',
          title: 'Facebook',
          desc: 'Associate your Facebook Page to pull in Messenger conversations and comments.',
          icon: <Globe size={18} />,
          configured: Boolean(integrationsStatus?.fbConnected),
        },
      ],
    },
  ];

  // Lookup current breadcrumb path when inside a module sub-page
  const activeModuleMeta = (() => {
    for (const sec of ADMIN_SECTIONS) {
      const found = sec.items.find(it => it.id === activeTab);
      if (found) return { section: sec, item: found };
    }
    return null;
  })();

  const scrollToSection = (sectionId) => {
    setActiveSidebarCategory(sectionId);
    const el = sectionRefs.current[sectionId];
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Reusable inline field editor card (supports Image 4-6 Default Field rules & Custom Fields)
  const renderFieldEditorCard = (isNew = false) => {
    const typeInfo = getFieldMeta(editingField);
    const isDefaultField = Boolean(editingField.isDefault);
    const canEditChoices = !isDefaultField || editingField.allowAddOptions !== false;
    return (
      <div className="bg-white rounded-md border border-indigo-400 shadow-xs overflow-hidden">
        {/* Card header */}
        <div className="px-4 py-2.5 bg-white border-b border-zinc-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className={`w-6 h-6 rounded border flex items-center justify-center ${typeInfo.badge}`}>
              {typeInfo.icon}
            </span>
            <span className="text-[13px] font-semibold text-zinc-900">
              {isNew ? `New ${typeInfo.label.toLowerCase()}` : (editingField.label || typeInfo.label)}
            </span>
            {isDefaultField && (
              <span className="text-[10px] font-medium bg-zinc-100 text-zinc-500 border border-zinc-200/80 px-1.5 py-0.5 rounded">
                Default
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => { setEditingField(null); setNewOption(''); }}
            className="text-zinc-400 hover:text-zinc-700 p-1 rounded cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div className="bg-[#fafafa] p-4 space-y-4">
          {/* Two-column Behavior section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">Behavior for Agents</p>
              <label className="flex items-center gap-2 text-xs text-zinc-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="w-3.5 h-3.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                  checked={!!editingField.required}
                  onChange={e => setEditingField({ ...editingField, required: e.target.checked })}
                />
                Required when submitting / updating ticket
              </label>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">Properties Panel</p>
              <label className="flex items-center gap-2 text-xs text-zinc-700 select-none">
                <input
                  type="checkbox"
                  checked
                  readOnly
                  className="w-3.5 h-3.5 rounded border-zinc-300 text-indigo-600"
                />
                Reflect in conversation Properties
              </label>
            </div>
          </div>

          {/* Label & Type */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_190px] gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                Label
              </label>
              <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                Field label <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                autoFocus
                placeholder="e.g. Order ID, Issue Category..."
                className="w-full bg-white border border-indigo-400 rounded-md px-3 py-1.5 text-[13px] text-zinc-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
                value={editingField.label}
                onChange={e => setEditingField({ ...editingField, label: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter' && editingField.fieldType !== 'dropdown') saveTicketField(); }}
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                Field Type
              </label>
              <label className="block text-[11px] font-medium text-zinc-600 mb-1">
                Type {isDefaultField && <span className="text-[10px] text-zinc-400">(Locked)</span>}
              </label>
              <select
                disabled={isDefaultField}
                className={`w-full border border-zinc-300 rounded-md px-2.5 py-1.5 text-[13px] focus:outline-none ${
                  isDefaultField
                    ? 'bg-zinc-100 text-zinc-500 cursor-not-allowed'
                    : 'bg-white text-zinc-800 focus:border-indigo-500 cursor-pointer'
                }`}
                value={editingField.fieldType}
                onChange={e => setEditingField({ ...editingField, fieldType: e.target.value, options: e.target.value === 'dropdown' ? (editingField.options || []) : [] })}
              >
                {FIELD_TYPES.map(t => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Dropdown Choices Builder */}
          {editingField.fieldType === 'dropdown' && (
            <div className="pt-1">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Dropdown Choices</p>
                {!canEditChoices && (
                  <span className="text-[10px] text-zinc-400">System-managed values (read-only)</span>
                )}
              </div>
              <div className="space-y-1.5 mb-2.5">
                {(editingField.options || []).map((opt, idx) => (
                  <div
                    key={idx}
                    className={`flex items-center gap-2 border rounded-md px-3 py-1.5 ${
                      canEditChoices ? 'bg-white border-zinc-200' : 'bg-zinc-100/80 border-zinc-200/80'
                    }`}
                  >
                    <GripVertical size={12} className="text-zinc-300 shrink-0" />
                    {canEditChoices ? (
                      <input
                        type="text"
                        value={opt}
                        onChange={e => {
                          const next = [...(editingField.options || [])];
                          next[idx] = e.target.value;
                          setEditingField({ ...editingField, options: next });
                        }}
                        className="flex-1 text-xs text-zinc-800 font-medium bg-transparent focus:outline-none"
                      />
                    ) : (
                      <span className="flex-1 text-xs text-zinc-500 font-medium">{opt}</span>
                    )}
                    {canEditChoices && (
                      <button
                        type="button"
                        onClick={() => setEditingField({
                          ...editingField,
                          options: editingField.options.filter((_, i) => i !== idx),
                        })}
                        className="text-zinc-400 hover:text-rose-500 cursor-pointer"
                        title="Remove choice"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {canEditChoices && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add a choice..."
                    className="flex-1 bg-white border border-zinc-300 rounded-md px-3 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-indigo-500"
                    value={newOption}
                    onChange={e => setNewOption(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && newOption.trim()) {
                        e.preventDefault();
                        setEditingField({ ...editingField, options: [...(editingField.options || []), newOption.trim()] });
                        setNewOption('');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newOption.trim()) return;
                      setEditingField({ ...editingField, options: [...(editingField.options || []), newOption.trim()] });
                      setNewOption('');
                    }}
                    className="bg-white hover:bg-zinc-50 text-zinc-800 border border-zinc-300 px-3 rounded-md text-xs font-semibold cursor-pointer"
                  >
                    + Add choice
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Footer actions (Cancel / Save field) */}
          <div className="flex items-center justify-between pt-2 border-t border-zinc-200">
            <div>
              {!isNew && editingField.id && !isDefaultField && (
                <button
                  type="button"
                  onClick={() => { const id = editingField.id; setEditingField(null); deleteTicketField(id); }}
                  className="text-xs font-semibold text-rose-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 size={12} /> Delete field
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { setEditingField(null); setNewOption(''); }}
                className="bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-300 px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveTicketField}
                disabled={!editingField.label?.trim()}
                className="bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white px-4 py-1.5 rounded-md text-xs font-semibold shadow-2xs cursor-pointer"
              >
                Save field
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white overflow-hidden">

      {/* Clean NEXUS Admin Header (NO top navigation tabs) */}
      <div className="h-12 bg-white border-b border-zinc-200 px-6 flex items-center justify-between shrink-0">
        {activeTab === 'home' ? (
          <div className="flex items-center gap-2 text-[14px] font-semibold text-zinc-900">
            <span>Admin</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[13px]">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              className="text-zinc-500 hover:text-zinc-900 font-medium cursor-pointer transition-colors"
            >
              Admin
            </button>
            {activeModuleMeta?.section && (
              <>
                <ChevronRight size={13} className="text-zinc-400" />
                <button
                  type="button"
                  onClick={() => {
                    const secId = activeModuleMeta.section.id;
                    setActiveTab('home');
                    setTimeout(() => scrollToSection(secId), 60);
                  }}
                  className="text-zinc-500 hover:text-zinc-900 font-medium cursor-pointer transition-colors"
                >
                  {activeModuleMeta.section.label}
                </button>
              </>
            )}
            <ChevronRight size={13} className="text-zinc-400" />
            <span className="font-semibold text-zinc-900">
              {activeModuleMeta?.item?.title || 'Settings'}
            </span>
          </div>
        )}

        {activeTab !== 'home' && (
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-900 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 px-3 py-1.5 rounded-md transition-colors cursor-pointer"
          >
            <ArrowLeft size={13} />
            Back to Admin
          </button>
        )}
      </div>

      {/* ── VIEW 0: CENTRAL ADMIN SETTINGS DASHBOARD ── */}
      {activeTab === 'home' ? (
        <div className="flex-1 flex min-h-0 overflow-hidden bg-white">
          {/* Left Settings Category Sidebar */}
          <aside className="w-[264px] shrink-0 border-r border-zinc-200 bg-[#fafafa] overflow-y-auto py-4 px-3 space-y-1">
            {ADMIN_SECTIONS.map(sec => {
              const visibleItems = sec.items.filter(it => !it.perm || hasPerm(it.perm));
              if (visibleItems.length === 0) return null;
              const isSelected = activeSidebarCategory === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => scrollToSection(sec.id)}
                  className={`w-full text-left flex items-start gap-3 px-3 py-3 rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-white text-zinc-900 border border-zinc-200/80 shadow-2xs'
                      : 'hover:bg-zinc-100/70 text-zinc-600 border border-transparent'
                  }`}
                >
                  <span className={`mt-0.5 shrink-0 ${isSelected ? 'text-indigo-600' : 'text-zinc-500'}`}>
                    {sec.icon}
                  </span>
                  <div className="min-w-0">
                    <p className={`text-[13px] font-semibold leading-tight ${isSelected ? 'text-zinc-900' : 'text-zinc-800'}`}>
                      {sec.label}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-1 leading-snug line-clamp-2">
                      {sec.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Right Main Settings Catalog */}
          <main className="flex-1 overflow-y-auto bg-white px-8 py-6">
            <div className="max-w-[980px] mx-auto space-y-8 pb-12">
              {/* Search Settings Bar */}
              <div className="relative max-w-[780px]">
                <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  placeholder="Search settings"
                  value={hubSearch}
                  onChange={e => setHubSearch(e.target.value)}
                  className="w-full bg-white border border-zinc-200 rounded-md pl-10 pr-9 py-2 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 transition-all"
                />
                {hubSearch && (
                  <button
                    type="button"
                    onClick={() => setHubSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              {/* Section Grids */}
              {ADMIN_SECTIONS.map(sec => {
                const q = hubSearch.trim().toLowerCase();
                const visibleItems = sec.items.filter(it => {
                  if (it.perm && !hasPerm(it.perm)) return false;
                  if (!q) return true;
                  return (
                    it.title.toLowerCase().includes(q) ||
                    it.desc.toLowerCase().includes(q) ||
                    sec.label.toLowerCase().includes(q)
                  );
                });
                if (visibleItems.length === 0) return null;
                const configuredCount = visibleItems.filter(it => it.configured).length;

                return (
                  <section
                    key={sec.id}
                    ref={el => { sectionRefs.current[sec.id] = el; }}
                    className="scroll-mt-6 space-y-3"
                  >
                    {/* Section Header */}
                    <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
                      <h2 className="text-[15px] font-semibold text-zinc-900">{sec.label}</h2>
                      <span className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                        <span>{configuredCount} of {visibleItems.length} Configured</span>
                        {configuredCount > 0 && (
                          <CheckCircle2 size={13} className="text-emerald-500" />
                        )}
                      </span>
                    </div>

                    {/* 3-Column Module Cards Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-3">
                      {visibleItems.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveTab(item.id)}
                          className="group text-left p-4 rounded-lg border border-transparent hover:border-zinc-200 hover:bg-[#fafafa] transition-all flex items-start gap-3.5 cursor-pointer"
                        >
                          <span className="w-8 h-8 rounded-md bg-zinc-50 border border-zinc-200 flex items-center justify-center text-zinc-600 group-hover:text-indigo-600 group-hover:border-indigo-200 group-hover:bg-indigo-50/50 shrink-0 transition-colors">
                            {item.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-semibold text-zinc-900 group-hover:text-indigo-600 transition-colors">
                                {item.title}
                              </span>
                              {item.configured && (
                                <CheckCircle2 size={12} className="text-emerald-500 shrink-0" />
                              )}
                            </div>
                            <p className="text-[11.5px] text-zinc-500 leading-relaxed mt-1">
                              {item.desc}
                            </p>
                            {item.meta && (
                              <span className="inline-block mt-1.5 text-[10px] font-medium text-zinc-400">
                                {item.meta}
                              </span>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}

              {/* Empty Search State */}
              {hubSearch.trim() && ADMIN_SECTIONS.every(sec =>
                sec.items.every(it =>
                  (it.perm && !hasPerm(it.perm)) ||
                  (!it.title.toLowerCase().includes(hubSearch.trim().toLowerCase()) &&
                   !it.desc.toLowerCase().includes(hubSearch.trim().toLowerCase()) &&
                   !sec.label.toLowerCase().includes(hubSearch.trim().toLowerCase()))
                )
              ) && (
                <div className="py-16 text-center">
                  <Search size={32} className="mx-auto text-slate-300 mb-2" />
                  <p className="text-sm font-semibold text-slate-600">No settings match "{hubSearch}"</p>
                  <button
                    type="button"
                    onClick={() => setHubSearch('')}
                    className="mt-2 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </div>
          </main>
        </div>
      ) : activeTab !== 'ticket-fields' ? (
        <div className="flex-1 overflow-y-auto p-6 bg-[#f8fafc]">
          <div className="max-w-6xl mx-auto space-y-6">

        {/* ── TAB 1: ROLES & PERMISSIONS ── */}
        {activeTab === 'roles' && hasPerm('manage_roles') && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Workspace Roles</h3>
                <p className="text-xs text-slate-500">Define custom permission sets for support agents, publishers, and managers</p>
              </div>
              <button
                onClick={() => setEditingRole({ name: '', permissions: [] })}
                className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
              >
                <Plus size={14} /> Create Role
              </button>
            </div>

            {editingRole && (
              <div className="bg-white p-6 rounded-2xl border border-indigo-200 shadow-md space-y-5">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h4 className="text-sm font-extrabold text-slate-900">
                    {editingRole.id ? `Edit Role: ${editingRole.name}` : 'Create New Custom Role'}
                  </h4>
                  <button
                    onClick={() => setEditingRole(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Role Name
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Social Media Manager, Support Responder"
                    className="w-full max-w-md bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 font-medium focus:outline-none focus:bg-white focus:border-indigo-400"
                    value={editingRole.name}
                    onChange={e => setEditingRole({ ...editingRole, name: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                    Assigned Permissions
                  </label>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {ALL_PERMISSIONS.map(p => {
                      const checked = (editingRole.permissions || []).includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer select-none transition-all ${
                            checked
                              ? 'bg-indigo-50/50 border-indigo-300'
                              : 'bg-slate-50/60 border-slate-200/80 hover:border-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            checked={checked}
                            onChange={e => {
                              const newPerms = e.target.checked
                                ? [...editingRole.permissions, p.id]
                                : editingRole.permissions.filter(x => x !== p.id);
                              setEditingRole({ ...editingRole, permissions: newPerms });
                            }}
                          />
                          <div>
                            <p className="text-xs font-bold text-slate-900">{p.label}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">{p.desc}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-2">
                  <button
                    onClick={() => saveRole(editingRole)}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    Save Role
                  </button>
                  <button
                    onClick={() => setEditingRole(null)}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {roles.map(r => {
                const isAdmin = r.name?.toLowerCase() === 'admin';
                return (
                  <div
                    key={r.id}
                    className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                          isAdmin ? 'bg-indigo-50 text-indigo-600 border border-indigo-100' : 'bg-slate-100 text-slate-600'
                        }`}>
                          <Shield size={18} />
                        </div>
                        <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider ${
                          isAdmin ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {(r.permissions || []).length} Permissions
                        </span>
                      </div>

                      <h4 className="font-extrabold text-base text-slate-900 mb-2">{r.name}</h4>

                      <div className="flex flex-wrap gap-1.5">
                        {(r.permissions || []).length === 0 ? (
                          <span className="text-xs text-slate-400 italic">No permissions assigned</span>
                        ) : (
                          (r.permissions || []).map(permId => {
                            const permObj = ALL_PERMISSIONS.find(p => p.id === permId);
                            return (
                              <span
                                key={permId}
                                className="text-[10px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md border border-slate-200/70"
                              >
                                {permObj ? permObj.label : permId}
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
                      <button
                        onClick={() => setEditingRole(r)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-700 px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                      >
                        <Edit3 size={13} /> Edit Role
                      </button>
                      {!isAdmin && (
                        <button
                          onClick={() => deleteRole(r.id)}
                          title="Delete role"
                          className="p-2 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── TAB 2: TEAM AGENTS ── */}
        {activeTab === 'agents' && hasPerm('manage_agents') && (
          <div className="space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Team Members</h3>
                <p className="text-xs text-slate-500">Invite support agents and assign their workspace role</p>
              </div>
              <div className="flex items-center gap-2.5">
                {Object.keys(pendingRoles).length > 0 && (
                  <button
                    onClick={saveAgentRoles}
                    className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2 rounded-xl text-xs transition-colors shadow-xs cursor-pointer"
                  >
                    <Check size={14} /> Save Role Changes
                  </button>
                )}
                <button
                  onClick={() => setIsAddingAgent(!isAddingAgent)}
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-2 rounded-xl text-xs transition-colors shadow-xs cursor-pointer"
                >
                  <Plus size={14} /> Add Agent
                </button>
              </div>
            </div>

            {isAddingAgent && (
              <div className="bg-white p-6 rounded-2xl border border-indigo-200 shadow-md space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h4 className="text-sm font-extrabold text-slate-900">Add New Team Member</h4>
                  <button
                    onClick={() => setIsAddingAgent(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Full Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Sarah Jenkins"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-400"
                      value={newAgent.name}
                      onChange={e => setNewAgent({ ...newAgent, name: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Email Address</label>
                    <input
                      type="email"
                      placeholder="sarah@company.com"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-400"
                      value={newAgent.email}
                      onChange={e => setNewAgent({ ...newAgent, email: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Initial Password</label>
                    <input
                      type="password"
                      placeholder="Default: password123"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-400"
                      value={newAgent.password}
                      onChange={e => setNewAgent({ ...newAgent, password: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Assigned Role</label>
                    <select
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-400 cursor-pointer"
                      value={newAgent.role_id}
                      onChange={e => setNewAgent({ ...newAgent, role_id: e.target.value })}
                    >
                      <option value="">Select Role...</option>
                      {roles.map(r => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    onClick={() => setIsAddingAgent(false)}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={createAgent}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                  >
                    Create Agent
                  </button>
                </div>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-6 py-3.5">Agent</th>
                    <th className="px-6 py-3.5">Email</th>
                    <th className="px-6 py-3.5">Workspace Role</th>
                    <th className="px-6 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agents.map(a => {
                    const isSelf = a.id === currentAgent?.id;
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-6 py-4 font-bold text-slate-900">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 font-extrabold text-xs">
                              {(a.name || 'A').slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span>{a.name}</span>
                                {isSelf && (
                                  <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-bold uppercase">
                                    You
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-slate-600 text-xs font-medium">{a.email}</td>
                        <td className="px-6 py-4">
                          <select
                            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-800 font-semibold outline-none focus:border-indigo-400 text-xs cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                            value={pendingRoles[a.id] !== undefined ? pendingRoles[a.id] : (a.role_id || '')}
                            onChange={e => setPendingRoles({ ...pendingRoles, [a.id]: e.target.value })}
                            disabled={isSelf}
                          >
                            <option value="">No Role</option>
                            {roles.map(r => (
                              <option key={r.id} value={r.id}>{r.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <button
                            onClick={() => deleteAgent(a.id)}
                            disabled={isSelf}
                            title={isSelf ? 'You cannot remove your own account' : 'Remove agent'}
                            className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 size={15} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── MODULE: WORKSPACE PROFILE ── */}
        {activeTab === 'workspace-profile' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Workspace Profile</h3>
              <p className="text-xs text-slate-500">Organization identity and signed-in administrator details</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-xl space-y-4">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Workspace Name</label>
                <p className="text-sm font-bold text-slate-900">{currentAgent?.workspaceName || 'NEXUS'}</p>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Signed-in User</label>
                <p className="text-sm font-semibold text-slate-800">{currentAgent?.name} ({currentAgent?.email})</p>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Role</label>
                <span className="inline-block text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-full">
                  {currentAgent?.role || 'Agent'}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ── MODULE: QUICK REPLIES ── */}
        {activeTab === 'quick-replies' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Quick Replies</h3>
              <p className="text-xs text-slate-500">Manage reusable canned responses available in the chat composer</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 max-w-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr_auto] gap-2">
                <input
                  type="text"
                  placeholder="Shortcut title"
                  value={newQuickReply.title}
                  onChange={e => setNewQuickReply({ ...newQuickReply, title: e.target.value })}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-blue-500"
                />
                <input
                  type="text"
                  placeholder="Message body..."
                  value={newQuickReply.body}
                  onChange={e => setNewQuickReply({ ...newQuickReply, body: e.target.value })}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={createQuickReply}
                  className="bg-[#1e50a2] hover:bg-[#194287] text-white px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  Add Reply
                </button>
              </div>
              <div className="divide-y divide-slate-100 pt-2">
                {quickReplies.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">No quick replies created yet.</p>
                ) : quickReplies.map(qr => (
                  <div key={qr.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800">{qr.title}</p>
                      <p className="text-xs text-slate-500 truncate">{qr.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => deleteQuickReply(qr.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                      title="Delete quick reply"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── MODULE: INSTAGRAM / FACEBOOK INTEGRATIONS ── */}
        {(activeTab === 'instagram' || activeTab === 'facebook') && (
          <div className="space-y-5">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 capitalize">{activeTab} Integration</h3>
              <p className="text-xs text-slate-500">Live connection and webhook status for {activeTab === 'instagram' ? 'Instagram Business' : 'Facebook Pages'}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700">
                    {activeTab === 'instagram' ? <Smartphone size={18} /> : <Globe size={18} />}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 capitalize">{activeTab}</p>
                    <p className="text-xs text-slate-500">Meta Graph API & Real-time Webhooks</p>
                  </div>
                </div>
                <span className="text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                  {(activeTab === 'instagram' ? integrationsStatus?.igConnected : integrationsStatus?.fbConnected) ? 'Connected' : 'Configured'}
                </span>
              </div>
              {(integrationsStatus?.connections || []).filter(c => c.platform === activeTab || (activeTab === 'instagram' && c.igAccountId)).map(conn => (
                <div key={conn.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 text-xs space-y-1">
                  {conn.igUsername && <p className="font-semibold text-slate-800">@{conn.igUsername}</p>}
                  {conn.pageName && <p className="font-semibold text-slate-800">{conn.pageName}</p>}
                  {conn.igAccountId && <p className="text-slate-500">IG Account ID: {conn.igAccountId}</p>}
                  {conn.pageId && <p className="text-slate-500">Page ID: {conn.pageId}</p>}
                </div>
              ))}
            </div>
          </div>
        )}

          </div>
        </div>
      ) : hasPerm('manage_roles') ? (
        /* ── TAB 3: TICKET FIELDS BUILDER (Aligned with NEXUS monochrome/zinc UI) ── */
        <div className="flex-1 flex min-h-0 overflow-hidden bg-white">

          {/* LEFT PALETTE: Drag and drop to create fields */}
          <aside className={`w-[232px] shrink-0 bg-white border-r border-zinc-200 p-4 overflow-y-auto transition-opacity ${
            editingField ? 'opacity-45 pointer-events-none select-none' : ''
          }`}>
            <h3 className="text-[12.5px] font-semibold text-zinc-800 mb-3.5">
              Drag and drop to create fields
            </h3>
            <div className="space-y-2">
              {FIELD_TYPES.map(t => (
                <div
                  key={t.id}
                  draggable={!editingField}
                  onDragStart={(e) => handlePaletteDragStart(e, t.id)}
                  onDragEnd={() => { setDraggingPaletteType(null); setIsCanvasDragOver(false); }}
                  onClick={() => setEditingField({ label: '', fieldType: t.id, options: [], required: false, position: ticketFields.length })}
                  title="Drag onto the list or click to add"
                  className="flex items-center gap-2.5 px-3 py-2 rounded-md border border-zinc-200 bg-white hover:border-zinc-400 hover:bg-zinc-50/70 transition-all cursor-grab active:cursor-grabbing select-none group"
                >
                  <span className={`w-6 h-6 rounded border flex items-center justify-center shrink-0 transition-colors group-hover:text-zinc-900 group-hover:border-zinc-300 ${t.badge}`}>
                    {t.icon}
                  </span>
                  <span className="text-[12px] font-medium text-zinc-700 group-hover:text-zinc-900 truncate">{t.label}</span>
                </div>
              ))}
            </div>
          </aside>

          {/* RIGHT CANVAS: Filter + Search + Field Stack */}
          <div
            onDragOver={(e) => {
              if (draggingPaletteType) {
                e.preventDefault();
                setIsCanvasDragOver(true);
              }
            }}
            onDragLeave={() => setIsCanvasDragOver(false)}
            onDrop={(e) => handleCanvasDrop(e, ticketFields.length)}
            className="flex-1 flex flex-col min-w-0 bg-[#fafafa] overflow-hidden"
          >
            {/* Filter & Search Bar */}
            <div className="px-6 py-3 bg-white border-b border-zinc-200 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                <span>Filter:</span>
                <div className="relative inline-flex items-center">
                  <select
                    value={fieldFilter}
                    onChange={e => setFieldFilter(e.target.value)}
                    className="appearance-none bg-transparent pr-5 py-0.5 font-semibold text-zinc-800 focus:outline-none cursor-pointer"
                  >
                    <option value="all">All fields</option>
                    <option value="default">Default fields</option>
                    <option value="custom">Custom fields ({ticketFields.length})</option>
                  </select>
                  <ChevronDown size={12} className="pointer-events-none absolute right-0.5 text-zinc-500" />
                </div>
              </div>

              <div className="relative w-56">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  placeholder="Search fields"
                  value={fieldSearch}
                  onChange={e => setFieldSearch(e.target.value)}
                  className="w-full bg-white border border-zinc-200 rounded-md pl-8 pr-3 py-1.5 text-xs text-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {/* Scrollable Centered Unified Field List (Default + Custom together, all draggable) */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <div className="max-w-[660px] mx-auto space-y-2 pb-10">

                {/* New Field Editor when list is empty */}
                {editingField && !editingField.id && ticketFields.length === 0 && (
                  renderFieldEditorCard(true)
                )}

                {/* Unified Ticket Fields (Default + Custom ordered by position) */}
                {ticketFields
                  .map((field, idx) => ({ field, idx }))
                  .filter(({ field }) => {
                    if (fieldFilter === 'default' && !field.isDefault) return false;
                    if (fieldFilter === 'custom' && field.isDefault) return false;
                    if (fieldSearch.trim() && !field.label.toLowerCase().includes(fieldSearch.toLowerCase())) return false;
                    return true;
                  })
                  .map(({ field, idx }) => {
                    const typeInfo = getFieldMeta(field);
                    const opts = Array.isArray(field.options)
                      ? field.options
                      : (typeof field.options === 'string' ? (() => { try { return JSON.parse(field.options); } catch { return []; } })() : []);
                    const isEditingThis = editingField && editingField.id === field.id;
                    const showNewBefore = editingField && !editingField.id && editingField.position === idx;
                    const canDrag = !editingField && fieldFilter === 'all' && !fieldSearch.trim();

                    return (
                      <React.Fragment key={field.id}>
                        {showNewBefore && renderFieldEditorCard(true)}

                        {isEditingThis ? (
                          renderFieldEditorCard(false)
                        ) : (
                          <div
                            draggable={canDrag}
                            onDragStart={() => canDrag && handleDragStart(idx)}
                            onDragEnter={() => canDrag && handleDragEnter(idx)}
                            onDragEnd={() => canDrag && handleDragEnd()}
                            onDragOver={e => e.preventDefault()}
                            onDrop={(e) => {
                              if (draggingPaletteType) {
                                e.stopPropagation();
                                handleCanvasDrop(e, idx);
                              }
                            }}
                            onClick={() => !editingField && setEditingField({ ...field, options: opts })}
                            className={`bg-white border rounded-md px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all cursor-pointer group ${
                              dragging === idx
                                ? 'opacity-40 border-indigo-400'
                                : dragOverIdx === idx && dragging !== null
                                  ? 'border-t-2 border-t-indigo-600 border-zinc-200 bg-indigo-50/30'
                                  : 'border-zinc-200 hover:border-zinc-400'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <GripVertical size={14} className={`shrink-0 ${canDrag ? 'text-zinc-300 group-hover:text-zinc-500 cursor-grab' : 'text-zinc-200'}`} />
                              <span className={`w-6 h-6 rounded border flex items-center justify-center shrink-0 ${typeInfo.badge}`}>
                                {typeInfo.icon}
                              </span>
                              <span className="text-[13px] font-medium text-zinc-900 truncate">{field.label}</span>
                              {field.isDefault && (
                                <span className="text-[10px] font-medium bg-zinc-100 text-zinc-500 border border-zinc-200/80 px-1.5 py-0.5 rounded shrink-0">
                                  Default
                                </span>
                              )}
                              {field.required && (
                                <span className="text-[10px] font-medium bg-rose-50 text-rose-600 border border-rose-200 px-1.5 py-0.5 rounded shrink-0">
                                  Required
                                </span>
                              )}
                              {opts.length > 0 && !field.isDefault && (
                                <span className="text-[10px] font-medium bg-zinc-100 text-zinc-500 border border-zinc-200/80 px-1.5 py-0.5 rounded truncate max-w-[200px]">
                                  {opts.slice(0, 3).join(', ')}{opts.length > 3 ? ` +${opts.length - 3}` : ''}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setEditingField({ ...field, options: opts }); }}
                                className="p-1 text-zinc-400 hover:text-zinc-900 rounded cursor-pointer"
                                title="Edit field"
                              >
                                <Edit3 size={13} />
                              </button>
                              {!field.isDefault && (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); deleteTicketField(field.id); }}
                                  className="p-1 text-zinc-400 hover:text-rose-600 rounded cursor-pointer"
                                  title="Delete field"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })}

                {/* New Field Editor appended at end */}
                {editingField && !editingField.id && ticketFields.length > 0 && (editingField.position === undefined || editingField.position >= ticketFields.length) && (
                  renderFieldEditorCard(true)
                )}

                {/* Drop Target Hint */}
                {!editingField && (
                  <div className={`border border-dashed rounded-md py-3.5 px-4 text-center text-xs transition-colors ${
                    isCanvasDragOver || draggingPaletteType
                      ? 'border-indigo-400 bg-indigo-50/50 text-indigo-700 font-semibold'
                      : 'border-zinc-300/80 text-zinc-400 bg-white/50'
                  }`}>
                    {draggingPaletteType
                      ? `Drop here to add new ${FIELD_TYPES.find(t => t.id === draggingPaletteType)?.label || 'field'}`
                      : 'Drag any field to reorder, or drag a field type from the left panel to add to Properties'}
                  </div>
                )}

              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
