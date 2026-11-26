import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { User, Shield, Check, X, Plus, Users, KeyRound, Trash2, Edit3 } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';

const ALL_PERMISSIONS = [
  { id: 'view_conversations', label: 'View Conversations', desc: 'Read incoming Instagram & Facebook chats and mentions' },
  { id: 'edit_conversations', label: 'Reply & Manage Tickets', desc: 'Send messages, media, tags, and update ticket priority' },
  { id: 'publish_posts', label: 'Schedule & Publish Content', desc: 'Create, edit, and publish feed posts, stories, and reels' },
  { id: 'manage_agents', label: 'Manage Team Agents', desc: 'Invite new workspace members, assign roles, and remove agents' },
  { id: 'manage_roles', label: 'Manage Custom Roles', desc: 'Create and modify role-based access control permissions' },
];

export default function SettingsTab({ currentAgent }) {
  const [activeTab, setActiveTab] = useState('roles');

  // State for Roles
  const [roles, setRoles] = useState([]);
  const [editingRole, setEditingRole] = useState(null);

  // State for Agents
  const [agents, setAgents] = useState([]);
  const [pendingRoles, setPendingRoles] = useState({});
  const [isAddingAgent, setIsAddingAgent] = useState(false);
  const [newAgent, setNewAgent] = useState({ name: '', email: '', password: '', role_id: '' });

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

  useEffect(() => {
    fetchRoles();
    fetchAgents();
  }, []);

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

  return (
    <div className="flex-1 bg-[#f8fafc] overflow-y-auto p-6">
      <div className="max-w-6xl mx-auto space-y-6">

        {/* Top Toolbar Card */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Shield size={18} />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Access Control & Team Directory</h2>
              <p className="text-xs text-slate-500">
                Configure granular RBAC permissions and manage agents in <span className="font-semibold text-slate-700">{currentAgent?.workspaceName || 'your workspace'}</span>
              </p>
            </div>
          </div>

          {/* Segmented Switcher */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200/70 w-fit">
            {hasPerm('manage_roles') && (
              <button
                onClick={() => setActiveTab('roles')}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'roles'
                    ? 'bg-white text-indigo-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <KeyRound size={13} />
                Roles & Permissions ({roles.length})
              </button>
            )}
            {hasPerm('manage_agents') && (
              <button
                onClick={() => setActiveTab('agents')}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'agents'
                    ? 'bg-white text-indigo-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users size={13} />
                Team Agents ({agents.length})
              </button>
            )}
          </div>
        </div>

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

      </div>
    </div>
  );
}
