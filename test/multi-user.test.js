const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const PORT = process.env.PORT || 3334;
const BASE = `http://localhost:${PORT}`;

function api(path, opts = {}) {
  const { method = 'GET', body, headers = {}, cookie } = opts;
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (cookie) {
    init.headers['Cookie'] = cookie;
  }
  return fetch(`${BASE}${path}`, init);
}

function extractCookie(res) {
  const setCookie = res.headers.getSetCookie?.() || [];
  for (const c of setCookie) {
    if (c.startsWith('token=')) {
      return c.split(';')[0];
    }
  }
  return null;
}

describe('Multi-user API', () => {
  // ---- Unauthenticated ----

  it('GET /api/auth/me without cookie returns 401', async () => {
    const res = await api('/api/auth/me');
    assert.equal(res.status, 401);
  });

  it('GET /api/notes without cookie returns 401', async () => {
    const res = await api('/api/notes');
    assert.equal(res.status, 401);
  });

  it('GET /api/settings without cookie returns 401', async () => {
    const res = await api('/api/settings');
    assert.equal(res.status, 401);
  });

  // ---- Registration validation ----

  it('POST /api/auth/register rejects short username', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'ab', password: 'pass1234' },
    });
    assert.equal(res.status, 400);
  });

  it('POST /api/auth/register rejects invalid username chars', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'bad user!', password: 'pass1234' },
    });
    assert.equal(res.status, 400);
  });

  it('POST /api/auth/register rejects short password', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'validuser', password: 'ab' },
    });
    assert.equal(res.status, 400);
  });

  // ---- Registration & Login ----

  let cookieA;
  let userA;

  it('POST /api/auth/register creates user A', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'pass1234' },
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    assert.equal(data.username, 'alice');
    assert.ok(data.id);
    userA = data;
    cookieA = extractCookie(res);
    assert.ok(cookieA, 'should set token cookie');
  });

  it('POST /api/auth/register rejects duplicate username', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'alice', password: 'otherpass' },
    });
    assert.equal(res.status, 409);
  });

  it('GET /api/auth/me with cookie returns user A', async () => {
    const res = await api('/api/auth/me', { cookie: cookieA });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.username, 'alice');
    assert.equal(data.multiUser, true);
  });

  it('POST /api/auth/login rejects wrong password', async () => {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'alice', password: 'wrongpass' },
    });
    assert.equal(res.status, 401);
  });

  it('POST /api/auth/login rejects nonexistent user', async () => {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'nobody', password: 'pass1234' },
    });
    assert.equal(res.status, 401);
  });

  // ---- User A creates data ----

  let noteAId;
  let typeAId;

  it('User A creates a note', async () => {
    const res = await api('/api/notes', {
      method: 'POST',
      cookie: cookieA,
      body: { content: 'Alice note', date: '2025-03-01' },
    });
    assert.equal(res.status, 201);
    const note = await res.json();
    assert.equal(note.content, 'Alice note');
    noteAId = note.id;
  });

  it('User A creates a project type', async () => {
    const res = await api('/api/project-types', {
      method: 'POST',
      cookie: cookieA,
      body: { name: 'Alice Type', shared: false },
    });
    assert.equal(res.status, 201);
    const type = await res.json();
    typeAId = type.id;
  });

  // ---- User B: data isolation ----

  let cookieB;
  let userB;

  it('POST /api/auth/register creates user B', async () => {
    const res = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'bob', password: 'pass5678' },
    });
    assert.equal(res.status, 201);
    const data = await res.json();
    userB = data;
    cookieB = extractCookie(res);
    assert.ok(cookieB);
  });

  it('User B cannot see user A notes', async () => {
    const res = await api('/api/notes', { cookie: cookieB });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.notes.length, 0);
  });

  it('User B cannot see user A project types', async () => {
    const res = await api('/api/project-types', { cookie: cookieB });
    assert.equal(res.status, 200);
    const types = await res.json();
    assert.ok(!types.some(t => t.id === typeAId));
  });

  it('User B cannot update user A note', async () => {
    const res = await api(`/api/notes/${noteAId}`, {
      method: 'PUT',
      cookie: cookieB,
      body: { content: 'Hacked!' },
    });
    assert.equal(res.status, 404);
  });

  it('User B cannot delete user A note', async () => {
    const res = await api(`/api/notes/${noteAId}`, {
      method: 'DELETE',
      cookie: cookieB,
    });
    assert.equal(res.status, 404);
  });

  it('User A can see their own note', async () => {
    const res = await api('/api/notes', { cookie: cookieA });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.notes.some(n => n.id === noteAId));
  });

  // ---- Shared project types ----

  it('User A shares their project type', async () => {
    const res = await api(`/api/project-types/${typeAId}`, {
      method: 'PUT',
      cookie: cookieA,
      body: { shared: true },
    });
    assert.equal(res.status, 200);
  });

  it('User B sees shared type with include_shared', async () => {
    const res = await api('/api/project-types?include_shared=true', { cookie: cookieB });
    assert.equal(res.status, 200);
    const types = await res.json();
    const shared = types.find(t => t.id === typeAId);
    assert.ok(shared, 'should see shared type');
    assert.equal(shared.readonly, 1);
    assert.equal(shared.shared_by, 'alice');
  });

  it('User B can copy a shared type', async () => {
    const res = await api(`/api/project-types/${typeAId}/copy`, {
      method: 'POST',
      cookie: cookieB,
    });
    assert.equal(res.status, 201);
    const copy = await res.json();
    assert.equal(copy.name, 'Alice Type - copy');
  });

  it('User B cannot edit user A shared type', async () => {
    const res = await api(`/api/project-types/${typeAId}`, {
      method: 'PUT',
      cookie: cookieB,
      body: { name: 'Hacked Type' },
    });
    assert.equal(res.status, 403);
  });

  // ---- Reminders isolation ----

  let reminderAId;

  it('User A creates a reminder', async () => {
    const res = await api('/api/reminders', {
      method: 'POST',
      cookie: cookieA,
      body: { label: 'Alice reminder', days: '1,2,3', times: '10:00' },
    });
    assert.equal(res.status, 200);
    const reminder = await res.json();
    assert.ok(reminder.id);
    assert.equal(reminder.label, 'Alice reminder');
    reminderAId = reminder.id;
  });

  it('User B cannot see user A reminders', async () => {
    const res = await api('/api/reminders', { cookie: cookieB });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(!data.some(r => r.id === reminderAId));
  });

  it('User B cannot update user A reminder', async () => {
    const res = await api(`/api/reminders/${reminderAId}`, {
      method: 'PUT',
      cookie: cookieB,
      body: { label: 'Hacked!' },
    });
    assert.equal(res.status, 404);
  });

  it('User B cannot delete user A reminder', async () => {
    const res = await api(`/api/reminders/${reminderAId}`, {
      method: 'DELETE',
      cookie: cookieB,
    });
    assert.equal(res.status, 404);
  });

  // ---- Username change ----

  it('User A can change username', async () => {
    const res = await api('/api/auth/username', {
      method: 'PUT',
      cookie: cookieA,
      body: { username: 'alice_new' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.username, 'alice_new');
    // Update cookie from response for subsequent requests
    const newCookie = extractCookie(res);
    if (newCookie) cookieA = newCookie;
  });

  it('User B cannot take user A username', async () => {
    const res = await api('/api/auth/username', {
      method: 'PUT',
      cookie: cookieB,
      body: { username: 'alice_new' },
    });
    assert.equal(res.status, 409);
  });

  // ---- Settings isolation ----

  it('User A and B have independent settings', async () => {
    await api('/api/settings', {
      method: 'PUT',
      cookie: cookieA,
      body: { theme: 'light' },
    });

    const resA = await api('/api/settings', { cookie: cookieA });
    const settingsA = await resA.json();
    assert.equal(settingsA.theme, 'light');

    const resB = await api('/api/settings', { cookie: cookieB });
    const settingsB = await resB.json();
    assert.equal(settingsB.theme, 'dark');
  });

  // ---- Login flow ----

  it('POST /api/auth/login works for user A with new username', async () => {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'alice_new', password: 'pass1234' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.username, 'alice_new');
    const newCookie = extractCookie(res);
    assert.ok(newCookie);
    cookieA = newCookie;
  });

  // ---- Logout ----

  it('POST /api/auth/logout clears the cookie', async () => {
    const res = await api('/api/auth/logout', {
      method: 'POST',
      cookie: cookieB,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
  });

  // ---- Delete account ----

  it('POST /api/auth/delete-account rejects wrong password', async () => {
    const res = await api('/api/auth/delete-account', {
      method: 'POST',
      cookie: cookieB,
      body: { password: 'wrongpass' },
    });
    assert.equal(res.status, 401);
  });

  it('POST /api/auth/delete-account deletes user B', async () => {
    const res = await api('/api/auth/delete-account', {
      method: 'POST',
      cookie: cookieB,
      body: { password: 'pass5678' },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
  });

  it('Deleted user B cannot login', async () => {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: { username: 'bob', password: 'pass5678' },
    });
    assert.equal(res.status, 401);
  });

  it('User A data still exists after B deleted', async () => {
    const res = await api('/api/notes', { cookie: cookieA });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.notes.some(n => n.id === noteAId));
  });
});
