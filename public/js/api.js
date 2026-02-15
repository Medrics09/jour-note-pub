const BASE = '/api';

async function request(url, options = {}) {
  const res = await fetch(BASE + url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

// Auth
export const login = (username, password) => request('/auth/login', { method: 'POST', body: { username, password } });
export const register = (username, password) => request('/auth/register', { method: 'POST', body: { username, password } });
export const logout = () => request('/auth/logout', { method: 'POST' });
export const getAuthMe = () => request('/auth/me');
export const changeUsername = (username) => request('/auth/username', { method: 'PUT', body: { username } });
export const changePassword = (oldPassword, newPassword) => request('/auth/password', { method: 'PUT', body: { oldPassword, newPassword } });
export const deleteAccount = (password) => request('/auth/delete-account', { method: 'POST', body: { password } });

export const getNotes = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return request('/notes' + (qs ? '?' + qs : ''));
};

export const getCalendarData = () => request('/notes/calendar-data');
export const queryNotes = (body) => request('/notes/query', { method: 'POST', body });
export const createNote = (data) => request('/notes', { method: 'POST', body: data });
export const updateNote = (id, data) => request(`/notes/${id}`, { method: 'PUT', body: data });
export const deleteNote = (id) => request(`/notes/${id}`, { method: 'DELETE' });
export const importNotes = (notes) => request('/notes/import', { method: 'POST', body: { notes } });

export const getProjects = () => request('/projects');
export const createProject = (data) => request('/projects', { method: 'POST', body: data });
export const updateProject = (id, data) => request(`/projects/${id}`, { method: 'PUT', body: data });
export const deleteProject = (id) => request(`/projects/${id}`, { method: 'DELETE' });
export const getProjectNotes = (id, params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return request(`/projects/${id}/notes` + (qs ? '?' + qs : ''));
};

// Project Types
export const getProjectTypes = (params = {}) => {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return request('/project-types' + (qs ? '?' + qs : ''));
};
export const getProjectType = (id) => request(`/project-types/${id}`);
export const createProjectType = (data) => request('/project-types', { method: 'POST', body: data });
export const updateProjectType = (id, data) => request(`/project-types/${id}`, { method: 'PUT', body: data });
export const deleteProjectType = (id) => request(`/project-types/${id}`, { method: 'DELETE' });
export const copyProjectType = (id) => request(`/project-types/${id}/copy`, { method: 'POST' });
export const exportProjectTypes = (ids) => request('/project-types/export', { method: 'POST', body: { ids } });
export const importProjectTypes = (items) => request('/project-types/import', { method: 'POST', body: { items } });

// Settings
export const getSettings = () => request('/settings');
export const updateSettings = (data) => request('/settings', { method: 'PUT', body: data });

// CLI status
export const getCliStatus = () => request('/cli-status');
export const installCli = (agent) => request('/cli-install', { method: 'POST', body: { agent } });

// Documents
export const getProjectDocuments = (projectId) => request(`/projects/${projectId}/documents`);
export const uploadProjectDocument = (projectId, data) => request(`/projects/${projectId}/documents`, { method: 'POST', body: data });
export const deleteProjectDocument = (projectId, docId) => request(`/projects/${projectId}/documents/${docId}`, { method: 'DELETE' });
export const revealProjectDocuments = (projectId) => request(`/projects/${projectId}/documents/reveal`, { method: 'POST' });

// Reports
export const getProjectReports = (projectId) => request(`/projects/${projectId}/reports`);
export const generateProjectReport = (projectId, opts = {}) => request(`/projects/${projectId}/reports/generate`, { method: 'POST', body: opts });
export const deleteProjectReport = (projectId, reportId) => request(`/projects/${projectId}/reports/${reportId}`, { method: 'DELETE' });

// Jobs
export const getJobStatus = (jobId) => request(`/jobs/${jobId}`);
export const cancelJob = (jobId) => request(`/jobs/${jobId}/cancel`, { method: 'POST' });
export const getActiveJob = (projectId) => request(`/projects/${projectId}/active-job`);

// Data management
export const clearData = () => request('/clear-data', { method: 'POST' });
export const clearAllData = () => request('/clear-all', { method: 'POST' });

// Sync
export const getSyncHistory = (type) => request('/sync-history/' + type);
export const getSyncStatus = () => request('/sync-status');
export const getBackupStatus = () => request('/backup-status');

// Meeting Notes & Chat Messages
export async function importMeetingNotes(onProgress = null) {
  await request('/meeting-notes/import', { method: 'POST' });
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/meeting-notes/import-progress');
    if (progress.phase === 'done') return progress;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}
export async function importChatMessages(onProgress = null) {
  await request('/chat-messages/import', { method: 'POST' });
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/chat-messages/import-progress');
    if (progress.phase === 'done') return progress;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}

// Google Calendar
export const getGoogleAuthUrl = () => request('/google/auth-url');
export async function syncGoogleCalendar(opts = {}, onProgress = null) {
  await request('/google/sync', { method: 'POST', body: opts });

  // Poll for progress
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/google/sync-progress');
    if (progress.phase === 'done') return progress;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}
export const disconnectGoogle = () => request('/google/disconnect', { method: 'POST' });

// Reminders
export const getReminders = () => request('/reminders');
export const createReminder = (data) => request('/reminders', { method: 'POST', body: data });
export const updateReminder = (id, data) => request(`/reminders/${id}`, { method: 'PUT', body: data });
export const deleteReminder = (id) => request(`/reminders/${id}`, { method: 'DELETE' });

// GitLab
export async function syncGitlab(opts = {}, onProgress = null) {
  await request('/gitlab/sync', { method: 'POST', body: opts });

  // Poll for progress
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/gitlab/sync-progress');
    if (progress.phase === 'done') return progress;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}
export const testGitlabConnection = () => request('/gitlab/test-connection', { method: 'POST' });

// Slack
export const getSlackAuthUrl = () => request('/slack/auth-url');
export const disconnectSlack = () => request('/slack/disconnect', { method: 'POST' });
export const testSlackConnection = () => request('/slack/test-connection', { method: 'POST' });
export async function loadSlackChannels({ includeDms = false } = {}, onProgress = null) {
  await request('/slack/channels/load', { method: 'POST', body: { include_dms: includeDms } });
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/slack/channels/load-progress');
    if (progress.phase === 'done') return progress.channels;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}
export async function syncSlack(opts = {}, onProgress = null) {
  await request('/slack/sync', { method: 'POST', body: opts });
  while (true) {
    await new Promise(r => setTimeout(r, 500));
    const progress = await request('/slack/sync-progress');
    if (progress.phase === 'done') return progress;
    if (progress.phase === 'error') throw new Error(progress.message);
    if (onProgress) onProgress(progress);
  }
}
