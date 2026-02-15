const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const PORT = process.env.PORT || 3334;
const BASE = `http://localhost:${PORT}`;

function api(path, opts = {}) {
  const { method = 'GET', body, headers = {} } = opts;
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return fetch(`${BASE}${path}`, init);
}

describe('Single-user API', () => {
  // ---- Auth ----

  it('GET /api/auth/me returns user without login', async () => {
    const res = await api('/api/auth/me');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.id);
    assert.equal(data.username, 'admin');
    assert.equal(data.multiUser, false);
    assert.equal(data.theme, 'dark');
  });

  it('POST /api/auth/register is disabled in single-user mode', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'hacker', password: 'pass1234' },
    });
    assert.equal(res.status, 403);
  });

  it('POST /api/auth/delete-account is disabled in single-user mode', async () => {
    const res = await api('/api/auth/delete-account', {
      method: 'POST',
      body: { password: 'changeme' },
    });
    assert.equal(res.status, 403);
  });

  // ---- Notes CRUD ----

  let noteId;

  it('POST /api/notes creates a note', async () => {
    const res = await api('/api/notes', {
      method: 'POST',
      body: { content: 'Test note', date: '2025-01-15', time: '10:00' },
    });
    assert.equal(res.status, 201);
    const note = await res.json();
    assert.ok(note.id);
    assert.equal(note.content, 'Test note');
    assert.equal(note.date, '2025-01-15');
    assert.equal(note.time, '10:00');
    assert.ok(note.user_id, 'user_id should be set');
    noteId = note.id;
  });

  it('POST /api/notes rejects missing required fields', async () => {
    const res = await api('/api/notes', {
      method: 'POST',
      body: { content: 'No date' },
    });
    assert.equal(res.status, 400);
  });

  it('GET /api/notes returns the created note', async () => {
    const res = await api('/api/notes');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data.notes));
    assert.ok(data.notes.some(n => n.id === noteId));
    assert.ok(data.label_colors !== undefined);
    assert.equal(typeof data.total, 'number');
  });

  it('GET /api/notes filters by date range', async () => {
    const res = await api('/api/notes?date_from=2025-01-01&date_until=2025-01-31');
    const data = await res.json();
    assert.ok(data.notes.some(n => n.id === noteId));

    const res2 = await api('/api/notes?date_from=2025-02-01&date_until=2025-02-28');
    const data2 = await res2.json();
    assert.equal(data2.notes.length, 0);
  });

  it('GET /api/notes filters by search', async () => {
    const res = await api('/api/notes?search=Test');
    const data = await res.json();
    assert.ok(data.notes.some(n => n.id === noteId));

    const res2 = await api('/api/notes?search=nonexistent');
    const data2 = await res2.json();
    assert.equal(data2.notes.length, 0);
  });

  it('PUT /api/notes/:id updates the note', async () => {
    const res = await api(`/api/notes/${noteId}`, {
      method: 'PUT',
      body: { content: 'Updated note' },
    });
    assert.equal(res.status, 200);
    const note = await res.json();
    assert.equal(note.content, 'Updated note');
  });

  it('PUT /api/notes/:id returns 404 for missing note', async () => {
    const res = await api('/api/notes/nonexistent-id', {
      method: 'PUT',
      body: { content: 'nope' },
    });
    assert.equal(res.status, 404);
  });

  it('DELETE /api/notes/:id deletes the note', async () => {
    const res = await api(`/api/notes/${noteId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);

    const list = await api('/api/notes');
    const listData = await list.json();
    assert.ok(!listData.notes.some(n => n.id === noteId));
  });

  it('DELETE /api/notes/:id returns 404 for missing note', async () => {
    const res = await api('/api/notes/nonexistent-id', { method: 'DELETE' });
    assert.equal(res.status, 404);
  });

  // ---- Notes import ----

  it('POST /api/notes/import bulk-imports notes', async () => {
    const res = await api('/api/notes/import', {
      method: 'POST',
      body: {
        notes: [
          { content: 'Imported 1', date: '2025-03-01' },
          { content: 'Imported 2', date: '2025-03-02', time: '14:00' },
          { date: '2025-03-03' }, // missing content, should be skipped
        ],
      },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.imported, 2);
  });

  // ---- Notes query ----

  it('POST /api/notes/query returns notes for specific dates', async () => {
    const res = await api('/api/notes/query', {
      method: 'POST',
      body: { dates: ['2025-03-01', '2025-03-02'] },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.notes.length, 2);
    assert.ok(data.notes.some(n => n.content === 'Imported 1'));
    assert.ok(data.notes.some(n => n.content === 'Imported 2'));
  });

  it('POST /api/notes/query rejects empty dates', async () => {
    const res = await api('/api/notes/query', {
      method: 'POST',
      body: { dates: [] },
    });
    assert.equal(res.status, 400);
  });

  // ---- Calendar data ----

  it('GET /api/notes/calendar-data returns date summary', async () => {
    const res = await api('/api/notes/calendar-data');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.dateSummary);
    assert.ok(data.dateSummary['2025-03-01']);
    assert.ok(data.dateSummary['2025-03-01'].includes('note'));
  });

  // ---- Project Types: get by ID, copy, delete, export/import ----

  let typeId;

  it('POST /api/project-types creates a type', async () => {
    const res = await api('/api/project-types', {
      method: 'POST',
      body: { name: 'Test Type', whitelist: 'work,dev', source_types: 'note,meeting' },
    });
    assert.equal(res.status, 201);
    const type = await res.json();
    assert.ok(type.id);
    assert.equal(type.name, 'Test Type');
    assert.equal(type.shared, 0);
    typeId = type.id;
  });

  it('POST /api/project-types rejects missing name', async () => {
    const res = await api('/api/project-types', {
      method: 'POST',
      body: {},
    });
    assert.equal(res.status, 400);
  });

  it('GET /api/project-types/:id returns the type', async () => {
    const res = await api(`/api/project-types/${typeId}`);
    assert.equal(res.status, 200);
    const type = await res.json();
    assert.equal(type.id, typeId);
    assert.equal(type.name, 'Test Type');
    assert.equal(type.readonly, false);
    assert.equal(typeof type.has_generated_projects, 'boolean');
  });

  it('GET /api/project-types/:id returns 404 for missing type', async () => {
    const res = await api('/api/project-types/nonexistent');
    assert.equal(res.status, 404);
  });

  it('PUT /api/project-types/:id toggles shared', async () => {
    const res = await api(`/api/project-types/${typeId}`, {
      method: 'PUT',
      body: { shared: true },
    });
    assert.equal(res.status, 200);
    const type = await res.json();
    assert.equal(type.shared, 1);
  });

  it('PUT /api/project-types/:id rejects kind change', async () => {
    const res = await api(`/api/project-types/${typeId}`, {
      method: 'PUT',
      body: { kind: 'ongoing' },
    });
    assert.equal(res.status, 400);
  });

  it('GET /api/project-types lists types', async () => {
    const res = await api('/api/project-types');
    assert.equal(res.status, 200);
    const types = await res.json();
    assert.ok(Array.isArray(types));
    assert.ok(types.some(t => t.id === typeId));
  });

  let copiedTypeId;

  it('POST /api/project-types/:id/copy copies a type', async () => {
    const res = await api(`/api/project-types/${typeId}/copy`, { method: 'POST' });
    assert.equal(res.status, 201);
    const copy = await res.json();
    assert.equal(copy.name, 'Test Type - copy');
    assert.equal(copy.is_active, 0);
    assert.equal(copy.whitelist, 'work,dev');
    copiedTypeId = copy.id;
  });

  it('POST /api/project-types/export exports selected types', async () => {
    const res = await api('/api/project-types/export', {
      method: 'POST',
      body: { ids: [typeId] },
    });
    assert.equal(res.status, 200);
    const types = await res.json();
    assert.equal(types.length, 1);
    assert.equal(types[0].name, 'Test Type');
    assert.ok(!types[0].id, 'export should not include id');
  });

  it('POST /api/project-types/import imports types', async () => {
    const res = await api('/api/project-types/import', {
      method: 'POST',
      body: {
        items: [
          { name: 'Imported Type', whitelist: 'testing' },
          { name: 'Test Type' }, // duplicate, should be skipped
        ],
      },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.imported, 1);
    assert.equal(data.skipped, 1);
    assert.ok(data.skipped_names.includes('Test Type'));
  });

  it('DELETE /api/project-types/:id deletes the copy', async () => {
    const res = await api(`/api/project-types/${copiedTypeId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);

    const check = await api(`/api/project-types/${copiedTypeId}`);
    assert.equal(check.status, 404);
  });

  // ---- Projects CRUD ----

  let projectId;

  it('POST /api/projects creates a project', async () => {
    const res = await api('/api/projects', {
      method: 'POST',
      body: { name: 'Test Project', date_from: '2025-03-01', date_until: '2025-03-31' },
    });
    assert.equal(res.status, 201);
    const project = await res.json();
    assert.ok(project.id);
    assert.equal(project.name, 'Test Project');
    assert.equal(project.date_from, '2025-03-01');
    assert.equal(project.date_until, '2025-03-31');
    projectId = project.id;
  });

  it('POST /api/projects rejects missing required fields', async () => {
    const res = await api('/api/projects', {
      method: 'POST',
      body: { name: 'No dates' },
    });
    assert.equal(res.status, 400);
  });

  it('GET /api/projects lists projects', async () => {
    const res = await api('/api/projects');
    assert.equal(res.status, 200);
    const projects = await res.json();
    assert.ok(Array.isArray(projects));
    assert.ok(projects.some(p => p.id === projectId));
  });

  it('PUT /api/projects/:id updates the project', async () => {
    const res = await api(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: { name: 'Renamed Project', color: '#ff0000' },
    });
    assert.equal(res.status, 200);
    const project = await res.json();
    assert.equal(project.name, 'Renamed Project');
    assert.equal(project.color, '#ff0000');
  });

  it('PUT /api/projects/:id returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent', {
      method: 'PUT',
      body: { name: 'nope' },
    });
    assert.equal(res.status, 404);
  });

  // ---- Project Notes (tested before assigning type with whitelist) ----

  it('GET /api/projects/:id/notes returns notes within project dates', async () => {
    const res = await api(`/api/projects/${projectId}/notes`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.project);
    assert.equal(data.project.id, projectId);
    assert.ok(Array.isArray(data.notes));
    // Should include imported notes from March
    assert.ok(data.notes.length >= 2);
    // All notes should be within project date range
    for (const n of data.notes) {
      assert.ok(n.date >= '2025-03-01');
      assert.ok(n.date <= '2025-03-31');
    }
  });

  it('GET /api/projects/:id/notes supports search filter', async () => {
    const res = await api(`/api/projects/${projectId}/notes?search=Imported%201`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.notes.length, 1);
    assert.equal(data.notes[0].content, 'Imported 1');
  });

  it('GET /api/projects/:id/notes returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent/notes');
    assert.equal(res.status, 404);
  });

  it('PUT /api/projects/:id assigns project type', async () => {
    const res = await api(`/api/projects/${projectId}`, {
      method: 'PUT',
      body: { project_type_id: typeId },
    });
    assert.equal(res.status, 200);
    const project = await res.json();
    assert.equal(project.project_type_id, typeId);
    assert.equal(project.project_type_name, 'Test Type');
  });

  it('DELETE /api/projects/:id deletes the project', async () => {
    const res = await api(`/api/projects/${projectId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);

    const check = await api('/api/projects');
    const projects = await check.json();
    assert.ok(!projects.some(p => p.id === projectId));
  });

  it('DELETE /api/projects/:id returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent', { method: 'DELETE' });
    assert.equal(res.status, 404);
  });

  // ---- Settings ----

  it('GET /api/settings returns default settings', async () => {
    const res = await api('/api/settings');
    assert.equal(res.status, 200);
    const settings = await res.json();
    assert.equal(settings.theme, 'dark');
  });

  it('PUT /api/settings updates theme', async () => {
    const res = await api('/api/settings', {
      method: 'PUT',
      body: { theme: 'light' },
    });
    assert.equal(res.status, 200);
    const settings = await res.json();
    assert.equal(settings.theme, 'light');
  });

  it('GET /api/auth/me reflects updated theme', async () => {
    const res = await api('/api/auth/me');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.theme, 'light');
  });

  // ---- Username ----

  it('PUT /api/auth/username changes username', async () => {
    const res = await api('/api/auth/username', {
      method: 'PUT',
      body: { username: 'newadmin' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.username, 'newadmin');

    // Verify reflected in /me
    const me = await api('/api/auth/me');
    const meData = await me.json();
    assert.equal(meData.username, 'newadmin');
  });

  it('PUT /api/auth/username rejects invalid username', async () => {
    const res = await api('/api/auth/username', {
      method: 'PUT',
      body: { username: 'ab' },
    });
    assert.equal(res.status, 400);
  });

  // ---- Password ----

  it('PUT /api/auth/password rejects wrong current password', async () => {
    const res = await api('/api/auth/password', {
      method: 'PUT',
      body: { oldPassword: 'wrong', newPassword: 'newpass1234' },
    });
    assert.equal(res.status, 401);
  });

  it('PUT /api/auth/password rejects short new password', async () => {
    const res = await api('/api/auth/password', {
      method: 'PUT',
      body: { oldPassword: 'changeme', newPassword: 'ab' },
    });
    assert.equal(res.status, 400);
  });

  it('PUT /api/auth/password changes password', async () => {
    const res = await api('/api/auth/password', {
      method: 'PUT',
      body: { oldPassword: 'changeme', newPassword: 'newpass1234' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
  });

  // ---- Clear Data vs Clear All ----

  it('POST /api/clear-data clears notes/projects but keeps settings', async () => {
    await api('/api/notes', {
      method: 'POST',
      body: { content: 'Will be cleared', date: '2025-02-01' },
    });

    const res = await api('/api/clear-data', { method: 'POST' });
    assert.equal(res.status, 200);

    const notesList = await api('/api/notes');
    const notesData = await notesList.json();
    assert.equal(notesData.notes.length, 0);

    // Project types should also be cleared
    const typesList = await api('/api/project-types');
    const typesData = await typesList.json();
    assert.equal(typesData.length, 0);

    // Settings should be preserved
    const settingsRes = await api('/api/settings');
    const settings = await settingsRes.json();
    assert.equal(settings.theme, 'light');
  });

  // ---- Reminders CRUD ----

  let reminderId;

  it('GET /api/reminders returns empty list initially', async () => {
    const res = await api('/api/reminders');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 0);
  });

  it('POST /api/reminders creates a reminder', async () => {
    const res = await api('/api/reminders', {
      method: 'POST',
      body: { label: 'Stand-up', days: '1,2,3,4,5', times: '09:00' },
    });
    assert.equal(res.status, 200);
    const reminder = await res.json();
    assert.ok(reminder.id);
    assert.equal(reminder.label, 'Stand-up');
    assert.equal(reminder.days, '1,2,3,4,5');
    assert.equal(reminder.times, '09:00');
    assert.equal(reminder.enabled, 1);
    reminderId = reminder.id;
  });

  it('POST /api/reminders creates with defaults', async () => {
    const res = await api('/api/reminders', {
      method: 'POST',
      body: {},
    });
    assert.equal(res.status, 200);
    const reminder = await res.json();
    assert.equal(reminder.label, '');
    assert.equal(reminder.days, '1,2,3,4,5');
    assert.equal(reminder.times, '09:00');
    assert.equal(reminder.enabled, 1);
    // Clean up
    await api(`/api/reminders/${reminder.id}`, { method: 'DELETE' });
  });

  it('GET /api/reminders returns created reminder', async () => {
    const res = await api('/api/reminders');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.length, 1);
    assert.equal(data[0].id, reminderId);
  });

  it('PUT /api/reminders/:id updates the reminder', async () => {
    const res = await api(`/api/reminders/${reminderId}`, {
      method: 'PUT',
      body: { label: 'Updated', days: '1,3,5', enabled: false },
    });
    assert.equal(res.status, 200);
    const reminder = await res.json();
    assert.equal(reminder.label, 'Updated');
    assert.equal(reminder.days, '1,3,5');
    assert.equal(reminder.enabled, 0);
  });

  it('PUT /api/reminders/:id returns 404 for missing reminder', async () => {
    const res = await api('/api/reminders/nonexistent', {
      method: 'PUT',
      body: { label: 'nope' },
    });
    assert.equal(res.status, 404);
  });

  it('DELETE /api/reminders/:id deletes the reminder', async () => {
    const res = await api(`/api/reminders/${reminderId}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);

    const list = await api('/api/reminders');
    const listData = await list.json();
    assert.equal(listData.length, 0);
  });

  it('DELETE /api/reminders/:id returns 404 for missing reminder', async () => {
    const res = await api('/api/reminders/nonexistent', { method: 'DELETE' });
    assert.equal(res.status, 404);
  });

  // ---- Sync & Backup Status ----

  it('GET /api/sync-status returns sync timestamps', async () => {
    const res = await api('/api/sync-status');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok('lastSyncAt' in data);
    assert.ok('nextSyncAt' in data);
  });

  it('GET /api/sync-history/:type returns array', async () => {
    const res = await api('/api/sync-history/meeting-notes');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(Array.isArray(data));
  });

  it('GET /api/backup-status returns backup info', async () => {
    const res = await api('/api/backup-status');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok('lastBackup' in data);
  });

  // ---- Project Reports & Documents ----

  it('GET /api/projects/:id/reports returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent/reports');
    assert.equal(res.status, 404);
  });

  it('DELETE /api/projects/:id/reports/:reportId returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent/reports/fake-report', { method: 'DELETE' });
    assert.equal(res.status, 404);
  });

  it('GET /api/projects/:id/documents returns 404 for missing project', async () => {
    const res = await api('/api/projects/nonexistent/documents');
    assert.equal(res.status, 404);
  });

  // ---- Jobs ----

  it('GET /api/jobs/:jobId returns 404 for missing job', async () => {
    const res = await api('/api/jobs/nonexistent');
    assert.equal(res.status, 404);
  });

  it('POST /api/jobs/:jobId/cancel returns 404 for missing job', async () => {
    const res = await api('/api/jobs/nonexistent/cancel', { method: 'POST' });
    assert.equal(res.status, 404);
  });

  // ---- Clear Data ----

  it('POST /api/clear-all clears everything and resets settings', async () => {
    // Change a setting first
    await api('/api/settings', {
      method: 'PUT',
      body: { theme: 'light', user_name: 'TestUser' },
    });

    const res = await api('/api/clear-all', { method: 'POST' });
    assert.equal(res.status, 200);

    // Settings should be reset to defaults
    const settingsRes = await api('/api/settings');
    const settings = await settingsRes.json();
    assert.equal(settings.theme, 'dark');
    assert.equal(settings.user_name, '');
  });
});
