const crypto = require('crypto');
const express = require('express');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const cookieParser = require('cookie-parser');
const db = require('./db/database');
const meetingNotesParser = require('./lib/meeting-notes-parser');
const chatMessagesParser = require('./lib/chat-messages-parser');
const aiRunner = require('./lib/ai-runner');
const gcalSync = require('./lib/google-calendar-sync');
const gitlabSync = require('./lib/gitlab-sync');
const slackSync = require('./lib/slack-sync');
const { MULTI_USER, hashPassword, verifyPassword, createToken, authMiddleware } = require('./lib/auth');
const log = require('./lib/logger');

const CLI_AGENTS = {
  claude_code: {
    bin: 'claude',
    buildArgs: (allowedTools) => {
      const args = ['-p', '--output-format', 'stream-json'];
      if (allowedTools.length > 0) {
        args.push('--allowedTools', allowedTools.join(','));
      }
      return args;
    },
    parseChunk: aiRunner.parseClaudeStreamJson,
  },
  gemini: {
    bin: 'gemini',
    buildArgs: (allowedTools) => {
      const args = ['-y'];
      if (allowedTools.length > 0) {
        args.push('--allowed-tools', allowedTools.join(','));
      }
      return args;
    },
    parseChunk: aiRunner.parsePlainText,
  },
};

const BASE_DOCUMENTS_DIR = path.join(__dirname, 'documents');
if (!fs.existsSync(BASE_DOCUMENTS_DIR)) {
  fs.mkdirSync(BASE_DOCUMENTS_DIR, { recursive: true });
}

function userDocumentsDir(userId) {
  return path.join(BASE_DOCUMENTS_DIR, userId);
}

const app = express();

const largeJsonParser = express.json({ limit: '50mb' });

app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/examples', express.static(path.join(__dirname, 'examples')));

// --- Label color cache (per-user) ---
const labelColorCaches = {};
const LABEL_COLOR_CACHE_TTL = 5 * 60 * 1000;

function invalidateLabelColorCache(userId) {
  if (userId) {
    delete labelColorCaches[userId];
  } else {
    Object.keys(labelColorCaches).forEach(k => delete labelColorCaches[k]);
  }
}

function getLabelColorMap(userId) {
  const now = Date.now();
  const cached = labelColorCaches[userId];
  if (cached && (now - cached.time) < LABEL_COLOR_CACHE_TTL) {
    return cached.map;
  }
  const rows = db.prepare('SELECT project, name, color, text_color FROM label_colors WHERE user_id = ?').all(userId);
  const map = {};
  for (const row of rows) {
    if (!map[row.project]) map[row.project] = {};
    map[row.project][row.name] = { color: row.color, text_color: row.text_color };
  }
  labelColorCaches[userId] = { map, time: now };
  return map;
}

function buildSourceTypeCondition(sourceTypeCsv) {
  if (!sourceTypeCsv) return null;
  const conds = [];
  for (const t of sourceTypeCsv.split(',')) {
    if (t === 'note') conds.push('type IS NULL');
    else if (t === 'meeting') conds.push("type LIKE 'meeting%'");
    else if (t === 'chat') conds.push("type = 'chat'");
    else if (t === 'absent') conds.push("type = 'absent'");
    else if (t === 'merge_request') conds.push("type = 'merge_request'");
  }
  return conds.length ? '(' + conds.join(' OR ') + ')' : null;
}

function getProjectKeywords(project, projectTypeId, userId) {
  let typeWhitelist = [];
  let typeBlacklist = [];
  if (projectTypeId) {
    const pType = db.prepare('SELECT whitelist, blacklist FROM project_types WHERE id = ? AND user_id = ?').get(projectTypeId, userId);
    if (pType) {
      typeWhitelist = (pType.whitelist || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      typeBlacklist = (pType.blacklist || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    }
  }
  const projectWhitelist = (project.whitelist || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const projectBlacklist = (project.blacklist || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return {
    whitelist: [...new Set([...typeWhitelist, ...projectWhitelist])],
    blacklist: [...new Set([...typeBlacklist, ...projectBlacklist])],
  };
}

function buildKeywordConditions(whitelist, blacklist, conditions, params) {
  if (whitelist.length > 0) {
    const orClauses = whitelist.map(kw => {
      params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
      return '(LOWER(content) LIKE ? OR LOWER(title) LIKE ? OR LOWER(labels) LIKE ? OR LOWER(type) LIKE ?)';
    });
    conditions.push('(' + orClauses.join(' OR ') + ')');
  }
  if (blacklist.length > 0) {
    for (const kw of blacklist) {
      params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`, `%${kw}%`);
      conditions.push('NOT (LOWER(content) LIKE ? OR LOWER(title) LIKE ? OR LOWER(labels) LIKE ? OR LOWER(type) LIKE ?)');
    }
  }
}

// ---------------------------------------------------------------------------
// Auth endpoints (no auth required)
// ---------------------------------------------------------------------------

app.post('/api/auth/register', (req, res) => {
  if (!MULTI_USER) {
    return res.status(403).json({ error: 'Registration is disabled in single-user mode' });
  }

  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }
    if (username.length < 3 || !/^[a-zA-Z0-9_-]+$/.test(username)) {
      return res.status(400).json({ error: 'Username must be 3+ characters, alphanumeric with _ or -' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    const userId = crypto.randomUUID();
    const hash = hashPassword(password);
    db.prepare('INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)').run(userId, username, hash);

    // Insert default settings
    const upsert = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
    );
    const defaults = [
      ['meeting_notes_path', ''], ['chat_messages_path', ''],
      ['cli_agent', 'gemini'], ['cli_claude_code_allowed_tools', ''],
      ['cli_gemini_allowed_tools', ''], ['user_name', ''], ['theme', 'dark'],
    ];
    for (const [key, value] of defaults) {
      upsert.run(userId, key, value);
    }

    const token = createToken(userId, username);
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', path: '/' });
    res.status(201).json({ id: userId, username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }

    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const token = createToken(user.id, user.username);
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', path: '/' });
    res.json({ id: user.id, username: user.username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  res.json({ success: true });
});

app.get('/api/auth/me', (req, res) => {
  if (!MULTI_USER) {
    const defaultUserId = db.getDefaultUserId();
    const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(defaultUserId);
    const theme = db.getSetting(defaultUserId, 'theme') || 'dark';
    return res.json({ ...user, theme, multiUser: false });
  }

  const token = req.cookies && req.cookies.token;
  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    const { verifyToken } = require('./lib/auth');
    const decoded = verifyToken(token);
    const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(decoded.userId);
    if (!user) {
      return res.status(401).json({ error: 'User not found' });
    }
    const theme = db.getSetting(user.id, 'theme') || 'dark';
    res.json({ ...user, theme, multiUser: true });
  } catch (_) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
});

// Google OAuth callback — must be before authMiddleware because Google's redirect
// is a cross-site navigation and the browser won't send the auth cookie.
app.get('/api/google/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !state) {
      return res.status(400).send('Missing authorization code or state');
    }
    const { verifyToken } = require('./lib/auth');
    const decoded = verifyToken(state);
    const userId = decoded.userId;

    const clientId = db.getSetting(userId, 'google_client_id');
    const clientSecret = db.getSetting(userId, 'google_client_secret');
    const redirectUri = `${req.protocol}://${req.get('host')}/api/google/callback`;
    const oauth2Client = gcalSync.createOAuth2Client(clientId, clientSecret, redirectUri);
    const tokens = await gcalSync.exchangeCode(oauth2Client, code);

    const upsert = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
    );
    if (tokens.refresh_token) {
      upsert.run(userId, 'google_refresh_token', tokens.refresh_token);
    }

    res.redirect('/#settings?google=connected');
  } catch (err) {
    res.redirect('/#settings?google=error&message=' + encodeURIComponent(err.message));
  }
});

// Slack OAuth callback — must be before authMiddleware (same reason as Google)
app.get('/api/slack/callback', async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !state) {
      return res.status(400).send('Missing authorization code or state');
    }
    const { verifyToken } = require('./lib/auth');
    const decoded = verifyToken(state);
    const userId = decoded.userId;

    const clientId = db.getSetting(userId, 'slack_client_id');
    const clientSecret = db.getSetting(userId, 'slack_client_secret');
    // Must match the redirect URI used when generating the auth URL
    const redirectUri = `${req.protocol}://${req.get('host')}/api/slack/callback`;
    const result = await slackSync.exchangeCode(code, clientId, clientSecret, redirectUri);

    const upsert = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
    );
    upsert.run(userId, 'slack_token', result.access_token);

    // Redirect to the main HTTP app with success indicator
    const httpPort = process.env.PORT || 3333;
    res.redirect(`http://${req.hostname}:${httpPort}/#settings/slack?slack=connected`);
  } catch (err) {
    const httpPort = process.env.PORT || 3333;
    res.redirect(`http://${req.hostname}:${httpPort}/#settings/slack?slack=error&message=` + encodeURIComponent(err.message));
  }
});

// All other /api routes require auth
app.use('/api', authMiddleware);

// ---------------------------------------------------------------------------
// Auth - authenticated endpoints
// ---------------------------------------------------------------------------

app.put('/api/auth/username', (req, res) => {
  try {
    const { username } = req.body;
    if (!username) {
      return res.status(400).json({ error: 'Username is required' });
    }
    if (username.length < 3 || !/^[a-zA-Z0-9_-]+$/.test(username)) {
      return res.status(400).json({ error: 'Username must be 3+ characters, alphanumeric with _ or -' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, req.userId);
    if (existing) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    db.prepare('UPDATE users SET username = ? WHERE id = ?').run(username, req.userId);

    // Issue new token with updated username
    const token = createToken(req.userId, username);
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', path: '/' });
    res.json({ success: true, username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/auth/password', (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword) {
      return res.status(400).json({ error: 'Old and new passwords are required' });
    }
    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
    if (!verifyPassword(oldPassword, user.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const hash = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.userId);

    // Issue new token
    const token = createToken(req.userId, req.username);
    res.cookie('token', token, { httpOnly: true, sameSite: 'lax', path: '/' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/delete-account', (req, res) => {
  if (!MULTI_USER) {
    return res.status(403).json({ error: 'Account deletion is disabled in single-user mode' });
  }

  try {
    const { password } = req.body;
    if (!password) {
      return res.status(400).json({ error: 'Password is required' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId);
    if (!verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Incorrect password' });
    }

    // Delete all user data
    db.prepare('DELETE FROM project_reports WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM project_documents WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM notes WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM projects WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM project_types WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM label_colors WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM sync_history WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(req.userId);

    // Remove user's document directory
    const docsDir = userDocumentsDir(req.userId);
    if (fs.existsSync(docsDir)) {
      fs.rmSync(docsDir, { recursive: true, force: true });
    }

    invalidateLabelColorCache(req.userId);
    res.clearCookie('token', { path: '/' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

// GET /api/notes
app.get('/api/notes', (req, res) => {
  try {
    const { search, date_from, date_until, type, source_type } = req.query;
    const conditions = ['user_id = ?'];
    const params = [req.userId];

    if (search) {
      conditions.push('(content LIKE ? OR labels LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (date_from) {
      conditions.push('date >= ?');
      params.push(date_from);
    }
    if (date_until) {
      conditions.push('date <= ?');
      params.push(date_until);
    }
    if (type) {
      conditions.push('type = ?');
      params.push(type);
    }
    const sourceTypeCond = buildSourceTypeCondition(source_type);
    if (sourceTypeCond) conditions.push(sourceTypeCond);

    const whereClause = ' WHERE ' + conditions.join(' AND ');

    const total = db.prepare('SELECT COUNT(*) as count FROM notes' + whereClause).get(...params).count;

    const limit = parseInt(req.query.limit) || 200;
    const sql = `SELECT * FROM (SELECT * FROM notes${whereClause} ORDER BY date DESC, time DESC LIMIT ?) ORDER BY date ASC, time ASC`;

    const notes = db.prepare(sql).all(...params, limit);
    res.json({ notes, total, label_colors: getLabelColorMap(req.userId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notes/query
app.post('/api/notes/query', (req, res) => {
  try {
    const { dates, search, source_type } = req.body;
    if (!Array.isArray(dates) || dates.length === 0) {
      return res.status(400).json({ error: 'dates must be a non-empty array' });
    }

    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    const sorted = [...new Set(dates)].filter(d => dateRegex.test(d)).sort();
    if (sorted.length === 0) {
      return res.status(400).json({ error: 'No valid dates provided' });
    }

    const conditions = ['user_id = ?'];
    const params = [req.userId];

    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const daySpan = daysBetween(first, last) + 1;

    if (sorted.length === daySpan) {
      conditions.push('date >= ? AND date <= ?');
      params.push(first, last);
    } else {
      const placeholders = sorted.map(() => '?').join(', ');
      conditions.push(`date IN (${placeholders})`);
      params.push(...sorted);
    }

    if (search) {
      conditions.push('(content LIKE ? OR labels LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    const sourceTypeCond = buildSourceTypeCondition(source_type);
    if (sourceTypeCond) conditions.push(sourceTypeCond);

    const whereClause = ' WHERE ' + conditions.join(' AND ');
    const sql = `SELECT * FROM notes${whereClause} ORDER BY date ASC, time ASC`;
    const notes = db.prepare(sql).all(...params);

    res.json({ notes, total: notes.length, label_colors: getLabelColorMap(req.userId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/notes/calendar-data
app.get('/api/notes/calendar-data', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT date,
        CASE
          WHEN type IS NULL THEN 'note'
          WHEN type LIKE 'meeting%' THEN 'meeting'
          WHEN type = 'chat' THEN 'chat'
          WHEN type = 'absent' THEN 'absent'
          WHEN type = 'merge_request' THEN 'merge_request'
          ELSE 'note'
        END AS source_type
      FROM notes
      WHERE user_id = ?
      GROUP BY date, source_type
      ORDER BY date
    `).all(req.userId);

    const dateSummary = {};
    for (const row of rows) {
      if (!dateSummary[row.date]) dateSummary[row.date] = [];
      dateSummary[row.date].push(row.source_type);
    }

    res.json({ dateSummary });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notes/import
app.post('/api/notes/import', (req, res) => {
  try {
    const { notes } = req.body;
    if (!Array.isArray(notes)) {
      return res.status(400).json({ error: 'notes must be an array' });
    }

    const insert = db.prepare(
      'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const importMany = db.transaction((items) => {
      let imported = 0;
      for (const n of items) {
        if (!n.content || !n.date) continue;
        insert.run(
          crypto.randomUUID(),
          req.userId,
          n.content,
          n.date,
          n.time || null,
          n.type || null,
          n.title || null,
          n.source_id || null,
          'import'
        );
        imported++;
      }
      return imported;
    });

    const imported = importMany(notes);
    res.json({ imported });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notes
app.post('/api/notes', (req, res) => {
  try {
    const { content, date, time, type, title, source_id, absent_type } = req.body;
    if (!content || !date) {
      return res.status(400).json({ error: 'content and date are required' });
    }

    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, absent_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(id, req.userId, content, date, time || null, type || null, title || null, source_id || null, absent_type || null);

    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(id, req.userId);
    res.status(201).json(note);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/notes/:id
app.put('/api/notes/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!existing) {
      return res.status(404).json({ error: 'Note not found' });
    }

    const fields = [];
    const params = [];

    if (req.body.content !== undefined) {
      fields.push('content = ?');
      params.push(req.body.content);
    }
    if (req.body.date !== undefined) {
      fields.push('date = ?');
      params.push(req.body.date);
    }
    if (req.body.time !== undefined) {
      fields.push('time = ?');
      params.push(req.body.time);
    }
    if (req.body.absent_type !== undefined) {
      fields.push('absent_type = ?');
      params.push(req.body.absent_type);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    fields.push("updated_at = datetime('now')");
    params.push(id, req.userId);

    db.prepare(`UPDATE notes SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...params);

    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(id, req.userId);
    res.json(note);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/notes/:id
app.delete('/api/notes/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!existing) {
      return res.status(404).json({ error: 'Note not found' });
    }

    db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?').run(id, req.userId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

// GET /api/projects
app.get('/api/projects', (req, res) => {
  try {
    const projects = db.prepare(`
      SELECT p.*, pt.name AS project_type_name
      FROM projects p
      LEFT JOIN project_types pt ON p.project_type_id = pt.id
      WHERE p.user_id = ?
      ORDER BY p.date_from DESC
    `).all(req.userId);
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects
app.post('/api/projects', (req, res) => {
  try {
    const { name, date_from, date_until } = req.body;
    if (!name || !date_from || !date_until) {
      return res.status(400).json({ error: 'name, date_from, and date_until are required' });
    }

    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO projects (id, user_id, name, date_from, date_until, source_project_type_id, source_period_start) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, req.userId, name, date_from, date_until, req.body.source_project_type_id || null, req.body.source_period_start || null);

    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    res.status(201).json(project);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/projects/:id
app.put('/api/projects/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const fields = [];
    const params = [];

    if (req.body.name !== undefined) {
      fields.push('name = ?');
      params.push(req.body.name);
    }
    if (req.body.date_from !== undefined) {
      fields.push('date_from = ?');
      params.push(req.body.date_from);
    }
    if (req.body.date_until !== undefined) {
      fields.push('date_until = ?');
      params.push(req.body.date_until);
    }
    if (req.body.project_type_id !== undefined) {
      fields.push('project_type_id = ?');
      params.push(req.body.project_type_id);
    }
    if (req.body.color !== undefined) {
      fields.push('color = ?');
      params.push(req.body.color);
    }
    if (req.body.whitelist !== undefined) {
      fields.push('whitelist = ?');
      params.push(req.body.whitelist);
    }
    if (req.body.blacklist !== undefined) {
      fields.push('blacklist = ?');
      params.push(req.body.blacklist);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    fields.push("updated_at = datetime('now')");
    params.push(id, req.userId);

    db.prepare(`UPDATE projects SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...params);

    const project = db.prepare(`
      SELECT p.*, pt.name AS project_type_name
      FROM projects p
      LEFT JOIN project_types pt ON p.project_type_id = pt.id
      WHERE p.id = ? AND p.user_id = ?
    `).get(id, req.userId);
    res.json(project);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/projects/:id
app.delete('/api/projects/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found' });
    }

    db.prepare('DELETE FROM project_documents WHERE project_id = ?').run(id);
    db.prepare('DELETE FROM project_reports WHERE project_id = ?').run(id);
    db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(id, req.userId);

    // Remove documents directory for this project
    const projectDocsDir = path.join(userDocumentsDir(req.userId), String(id));
    if (fs.existsSync(projectDocsDir)) {
      fs.rmSync(projectDocsDir, { recursive: true, force: true });
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/projects/:id/notes
app.get('/api/projects/:id/notes', (req, res) => {
  try {
    const { id } = req.params;
    const { search, source_type } = req.query;

    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const dateFrom = (req.query.date_from && req.query.date_from >= project.date_from) ? req.query.date_from : project.date_from;
    const dateUntil = (req.query.date_until && req.query.date_until <= project.date_until) ? req.query.date_until : project.date_until;
    const conditions = ['user_id = ?', 'date >= ?', 'date <= ?'];
    const params = [req.userId, dateFrom, dateUntil];

    if (search) {
      conditions.push('(content LIKE ? OR labels LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }

    let effectiveSourceType = source_type;
    if (project.project_type_id) {
      const pType = db.prepare('SELECT source_types FROM project_types WHERE id = ? AND user_id = ?').get(project.project_type_id, req.userId);
      if (pType && pType.source_types) {
        const allowed = new Set(pType.source_types.split(','));
        if (effectiveSourceType) {
          effectiveSourceType = effectiveSourceType.split(',').filter(t => allowed.has(t)).join(',');
        } else {
          effectiveSourceType = pType.source_types;
        }
      }
    }
    const sourceTypeCond = buildSourceTypeCondition(effectiveSourceType);
    if (sourceTypeCond) conditions.push(sourceTypeCond);

    const { whitelist: whitelistKw, blacklist: blacklistKw } = getProjectKeywords(project, project.project_type_id, req.userId);
    buildKeywordConditions(whitelistKw, blacklistKw, conditions, params);

    const all = req.query.all === 'true';
    const totalSql = `SELECT COUNT(*) as count FROM notes WHERE ${conditions.join(' AND ')}`;
    const total = db.prepare(totalSql).get(...params).count;

    let sql;
    if (all) {
      sql = `SELECT * FROM notes WHERE ${conditions.join(' AND ')} ORDER BY date ASC, time ASC`;
    } else {
      const limit = parseInt(req.query.limit) || 500;
      const offset = parseInt(req.query.offset) || 0;
      sql = `SELECT * FROM notes WHERE ${conditions.join(' AND ')} ORDER BY date ASC, time ASC LIMIT ? OFFSET ?`;
      params.push(limit, offset);
    }
    const notes = db.prepare(sql).all(...params);

    res.json({ project, notes, total, label_colors: getLabelColorMap(req.userId) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Project Types
// ---------------------------------------------------------------------------

// GET /api/project-types
app.get('/api/project-types', (req, res) => {
  try {
    const includeShared = req.query.include_shared === 'true';

    if (includeShared) {
      const types = db.prepare(`
        SELECT *,
          CASE WHEN user_id = ? THEN 0 ELSE 1 END AS readonly,
          CASE WHEN user_id != ? THEN (SELECT username FROM users WHERE id = project_types.user_id) ELSE NULL END AS shared_by
        FROM project_types
        WHERE user_id = ? OR (shared = 1 AND user_id != ?)
        ORDER BY name ASC
      `).all(req.userId, req.userId, req.userId, req.userId);
      res.json(types);
    } else {
      const types = db.prepare('SELECT * FROM project_types WHERE user_id = ? ORDER BY name ASC').all(req.userId);
      res.json(types);
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/project-types/export
app.post('/api/project-types/export', (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ error: 'ids must be a non-empty array' });
    }

    const placeholders = ids.map(() => '?').join(', ');
    const types = db.prepare(
      `SELECT name, prompt_template, kind, start_date, end_date, period_days, generated_name, generated_color, whitelist, blacklist, source_types FROM project_types WHERE id IN (${placeholders}) AND user_id = ?`
    ).all(...ids, req.userId);

    res.json(types);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/project-types/import
app.post('/api/project-types/import', (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'items must be an array' });
    }

    const existingNames = new Set(
      db.prepare('SELECT name FROM project_types WHERE user_id = ?').all(req.userId).map(r => r.name)
    );

    const insert = db.prepare(
      'INSERT INTO project_types (id, user_id, name, prompt_template, kind, is_active, start_date, end_date, period_days, generated_name, generated_color, whitelist, blacklist, source_types) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );

    let imported = 0;
    let skipped = 0;
    const skipped_names = [];

    const importAll = db.transaction((rows) => {
      for (const item of rows) {
        if (!item.name) continue;
        if (existingNames.has(item.name)) {
          skipped++;
          skipped_names.push(item.name);
          continue;
        }
        insert.run(
          crypto.randomUUID(), req.userId, item.name, item.prompt_template || null,
          item.kind || 'normal', 0, item.start_date || null, item.end_date || null, item.period_days || 7,
          item.generated_name || null, item.generated_color || null,
          item.whitelist || null, item.blacklist || null,
          item.source_types || null
        );
        existingNames.add(item.name);
        imported++;
      }
    });

    importAll(items);
    res.json({ imported, skipped, skipped_names });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/project-types/:id
app.get('/api/project-types/:id', (req, res) => {
  try {
    const type = db.prepare('SELECT * FROM project_types WHERE id = ?').get(req.params.id);
    if (!type) {
      return res.status(404).json({ error: 'Project type not found' });
    }

    // Allow viewing shared types from other users
    if (type.user_id !== req.userId && !type.shared) {
      return res.status(404).json({ error: 'Project type not found' });
    }

    const readonly = type.user_id !== req.userId;
    const sharedBy = readonly ? (db.prepare('SELECT username FROM users WHERE id = ?').get(type.user_id) || {}).username : null;

    const hasGeneratedProjects = !!db.prepare(
      'SELECT 1 FROM projects WHERE source_project_type_id = ? LIMIT 1'
    ).get(type.id);
    res.json({ ...type, has_generated_projects: hasGeneratedProjects, readonly, shared_by: sharedBy });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/project-types
app.post('/api/project-types', (req, res) => {
  try {
    const { name, prompt_template } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'name is required' });
    }

    const kind = (req.body.kind === 'ongoing') ? 'ongoing' : 'normal';

    const id = crypto.randomUUID();
    db.prepare(
      'INSERT INTO project_types (id, user_id, name, prompt_template, kind, start_date, end_date, period_days, generated_name, generated_color, whitelist, blacklist, source_types) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id, req.userId, name, prompt_template || null, kind,
      req.body.start_date || null, req.body.end_date || null, req.body.period_days || 7,
      req.body.generated_name || null, req.body.generated_color || null,
      req.body.whitelist || null, req.body.blacklist || null,
      req.body.source_types || null
    );

    const type = db.prepare('SELECT * FROM project_types WHERE id = ? AND user_id = ?').get(id, req.userId);
    res.status(201).json(type);
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'A project type with this name already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/project-types/:id
app.put('/api/project-types/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM project_types WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Project type not found' });
    }
    if (existing.user_id !== req.userId) {
      return res.status(403).json({ error: 'Cannot edit a shared project type' });
    }

    if (req.body.kind !== undefined) {
      return res.status(400).json({ error: 'kind cannot be changed' });
    }

    if (req.body.is_active && !existing.is_active) {
      const hasProjects = db.prepare('SELECT 1 FROM projects WHERE source_project_type_id = ? LIMIT 1').get(id);
      if (hasProjects) {
        return res.status(400).json({ error: 'This type has been archived and cannot be reactivated' });
      }
    }

    if (existing.is_active && (req.body.start_date !== undefined || req.body.period_days !== undefined)) {
      return res.status(400).json({ error: 'start_date and period_days cannot be changed while active' });
    }

    const fields = [];
    const params = [];

    if (req.body.name !== undefined) {
      fields.push('name = ?');
      params.push(req.body.name);
    }
    if (req.body.prompt_template !== undefined) {
      fields.push('prompt_template = ?');
      params.push(req.body.prompt_template);
    }
    if (req.body.is_active !== undefined) {
      fields.push('is_active = ?');
      params.push(req.body.is_active ? 1 : 0);
    }
    if (req.body.start_date !== undefined) {
      fields.push('start_date = ?');
      params.push(req.body.start_date);
    }
    if (req.body.end_date !== undefined) {
      fields.push('end_date = ?');
      params.push(req.body.end_date);
    }
    if (req.body.period_days !== undefined) {
      fields.push('period_days = ?');
      params.push(req.body.period_days);
    }
    if (req.body.generated_name !== undefined) {
      fields.push('generated_name = ?');
      params.push(req.body.generated_name);
    }
    if (req.body.generated_color !== undefined) {
      fields.push('generated_color = ?');
      params.push(req.body.generated_color);
    }
    if (req.body.whitelist !== undefined) {
      fields.push('whitelist = ?');
      params.push(req.body.whitelist);
    }
    if (req.body.blacklist !== undefined) {
      fields.push('blacklist = ?');
      params.push(req.body.blacklist);
    }
    if (req.body.source_types !== undefined) {
      fields.push('source_types = ?');
      params.push(req.body.source_types);
    }
    if (req.body.shared !== undefined) {
      fields.push('shared = ?');
      params.push(req.body.shared ? 1 : 0);
    }

    if (fields.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    fields.push("updated_at = datetime('now')");
    params.push(id, req.userId);

    db.prepare(`UPDATE project_types SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...params);

    // Propagate generated_name/color to existing generated projects
    if (req.body.generated_name !== undefined) {
      db.prepare('UPDATE projects SET name = ? WHERE source_project_type_id = ? AND user_id = ?')
        .run(req.body.generated_name, id, req.userId);
    }
    if (req.body.generated_color !== undefined) {
      db.prepare('UPDATE projects SET color = ? WHERE source_project_type_id = ? AND user_id = ?')
        .run(req.body.generated_color, id, req.userId);
    }

    // If is_active changed from 0 to 1, generate ongoing projects
    if (req.body.is_active && !existing.is_active) {
      try {
        generateOngoingProjects(id, req.userId);
      } catch (err) {
        log.warn(`Ongoing generation after activation failed: ${err.message}`);
      }
    }

    const type = db.prepare('SELECT * FROM project_types WHERE id = ? AND user_id = ?').get(id, req.userId);
    res.json(type);
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'A project type with this name already exists' });
    }
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/project-types/:id
app.delete('/api/project-types/:id', (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM project_types WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!existing) {
      return res.status(404).json({ error: 'Project type not found' });
    }

    db.prepare('UPDATE projects SET project_type_id = NULL WHERE project_type_id = ? AND user_id = ?').run(id, req.userId);
    db.prepare('DELETE FROM project_types WHERE id = ? AND user_id = ?').run(id, req.userId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/project-types/:id/copy
app.post('/api/project-types/:id/copy', (req, res) => {
  try {
    const { id } = req.params;
    // Allow copying shared types from other users
    const original = db.prepare('SELECT * FROM project_types WHERE id = ?').get(id);
    if (!original) {
      return res.status(404).json({ error: 'Project type not found' });
    }
    // Must be own type or shared
    if (original.user_id !== req.userId && !original.shared) {
      return res.status(404).json({ error: 'Project type not found' });
    }

    const baseName = `${original.name} - copy`;
    let newName = baseName;
    let counter = 1;

    while (db.prepare('SELECT id FROM project_types WHERE name = ? AND user_id = ?').get(newName, req.userId)) {
      counter++;
      newName = `${baseName} ${counter}`;
    }

    const newId = crypto.randomUUID();
    db.prepare(
      'INSERT INTO project_types (id, user_id, name, prompt_template, kind, is_active, start_date, end_date, period_days, generated_name, generated_color, whitelist, blacklist, source_types) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      newId, req.userId, newName, original.prompt_template,
      original.kind, 0, original.start_date, original.end_date,
      original.period_days, original.generated_name, original.generated_color,
      original.whitelist, original.blacklist, original.source_types
    );

    const copy = db.prepare('SELECT * FROM project_types WHERE id = ? AND user_id = ?').get(newId, req.userId);
    res.status(201).json(copy);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

// GET /api/settings
app.get('/api/settings', (req, res) => {
  try {
    const rows = db.prepare('SELECT key, value FROM user_settings WHERE user_id = ?').all(req.userId);
    const settings = {};
    for (const row of rows) {
      settings[row.key] = row.value;
    }
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/settings
app.put('/api/settings', (req, res) => {
  try {
    const upsert = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
    );
    const updateAll = db.transaction((entries) => {
      for (const [key, value] of entries) {
        upsert.run(req.userId, key, String(value));
      }
    });

    updateAll(Object.entries(req.body));

    const rows = db.prepare('SELECT key, value FROM user_settings WHERE user_id = ?').all(req.userId);
    const settings = {};
    for (const row of rows) {
      settings[row.key] = row.value;
    }
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/cli-status
app.get('/api/cli-status', (req, res) => {
  const { execSync } = require('child_process');
  const status = {};
  for (const [key, config] of Object.entries(CLI_AGENTS)) {
    try {
      execSync(`command -v ${config.bin}`, { stdio: 'ignore' });
      status[key] = true;
    } catch (_) {
      status[key] = false;
    }
  }
  res.json(status);
});

// POST /api/cli-install
app.post('/api/cli-install', (req, res) => {
  const { agent } = req.body;
  const packages = {
    claude_code: { pkg: '@anthropic-ai/claude-code', bin: 'claude' },
    gemini: { pkg: '@google/gemini-cli', bin: 'gemini' },
  };
  const info = packages[agent];
  if (!info) return res.status(400).json({ error: 'Unknown agent' });

  const script = `npm install -g ${info.pkg} && echo '\\n✓ Installed. Starting ${info.bin} for authentication...\\n' && ${info.bin}`;

  if (process.platform === 'darwin') {
    exec(`osascript -e 'tell application "Terminal" to do script "${script}"'`);
  } else if (process.platform === 'linux') {
    exec(`which gnome-terminal xfce4-terminal konsole x-terminal-emulator 2>/dev/null | head -1`, (err, stdout) => {
      const term = (stdout || '').trim().split('\n')[0];
      if (term && term.includes('gnome-terminal')) {
        exec(`gnome-terminal -- bash -c '${script}; exec bash'`);
      } else if (term) {
        exec(`${term} -e bash -c '${script}; exec bash'`);
      }
    });
  } else {
    return res.status(400).json({ error: 'Auto-install not supported on this platform. Run manually: npm install -g ' + info.pkg });
  }

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Meeting Notes & Chat Messages — import logic
// ---------------------------------------------------------------------------

async function importMeetingNotesFromDir(userId, onProgress) {
  const dirPath = db.getSetting(userId, 'meeting_notes_path');
  if (!dirPath) return null;

  const notes = await meetingNotesParser.scan(dirPath, onProgress);

  if (onProgress) onProgress({ phase: 'importing', message: `Importing ${notes.length} items...` });

  const insert = db.prepare(
    'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const findExisting = db.prepare('SELECT id FROM notes WHERE source_id = ? AND user_id = ?');
  const update = db.prepare(
    "UPDATE notes SET content = ?, date = ?, time = ?, type = ?, title = ?, origin = 'meeting_import', updated_at = datetime('now') WHERE id = ?"
  );

  let imported = 0;
  let updated = 0;

  const importAll = db.transaction((items) => {
    for (const n of items) {
      if (!n.content || !n.date) continue;
      const existing = n.filename ? findExisting.get(n.filename, userId) : null;
      if (existing) {
        update.run(n.content, n.date, n.time || null, n.type || null, n.title || null, existing.id);
        updated++;
      } else {
        insert.run(crypto.randomUUID(), userId, n.content, n.date, n.time || null, n.type || null, n.title || null, n.filename || null, 'meeting_import');
        imported++;
      }
    }
  });

  importAll(notes);
  return { imported, updated };
}

async function importChatMessagesFromDir(userId, onProgress) {
  const dirPath = db.getSetting(userId, 'chat_messages_path');
  if (!dirPath) return null;

  const notes = await chatMessagesParser.scan(dirPath, onProgress);

  if (onProgress) onProgress({ phase: 'importing', message: `Importing ${notes.length} items...` });

  const insert = db.prepare(
    'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const findExisting = db.prepare('SELECT id FROM notes WHERE source_id = ? AND date = ? AND time IS ? AND type = ? AND user_id = ?');
  const update = db.prepare(
    'UPDATE notes SET content = ?, title = ?, origin = \'chat_import\', updated_at = datetime(\'now\') WHERE id = ?'
  );

  let imported = 0;
  let updated = 0;

  const importAll = db.transaction((items) => {
    for (const n of items) {
      if (!n.content || !n.date) continue;
      const existing = n.filename ? findExisting.get(n.filename, n.date, n.time || null, n.type || 'chat', userId) : null;
      if (existing) {
        update.run(n.content, n.title || null, existing.id);
        updated++;
      } else {
        insert.run(crypto.randomUUID(), userId, n.content, n.date, n.time || null, n.type || 'chat', n.title || null, n.filename || null, 'chat_import');
        imported++;
      }
    }
  });

  importAll(notes);
  return { imported, updated };
}

// ---------------------------------------------------------------------------
// Ongoing Project Types — auto-create projects on a periodic schedule
// ---------------------------------------------------------------------------

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const da = Date.UTC(ay, am - 1, ad);
  const dbv = Date.UTC(by, bm - 1, bd);
  return Math.floor((dbv - da) / (1000 * 60 * 60 * 24));
}

function generateOngoingProjects(typeId, userId) {
  const today = new Date().toISOString().slice(0, 10);
  let types;
  if (typeId) {
    const t = db.prepare('SELECT * FROM project_types WHERE id = ? AND kind = ? AND is_active = 1 AND user_id = ?').get(typeId, 'ongoing', userId);
    types = t ? [t] : [];
  } else if (userId) {
    types = db.prepare("SELECT * FROM project_types WHERE kind = 'ongoing' AND is_active = 1 AND user_id = ?").all(userId);
  } else {
    types = db.prepare("SELECT * FROM project_types WHERE kind = 'ongoing' AND is_active = 1").all();
  }

  let created = 0;

  const findOngoingProject = db.prepare('SELECT id FROM projects WHERE source_project_type_id = ? AND source_period_start = ?');
  const insertOngoingProject = db.prepare(
    'INSERT INTO projects (id, user_id, name, date_from, date_until, project_type_id, color, whitelist, blacklist, source_project_type_id, source_period_start) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );

  const processType = db.transaction((type) => {
    if (!type.start_date || !type.period_days || type.period_days < 1) return;

    const daysSinceStart = daysBetween(type.start_date, today);
    let maxPeriod;
    if (daysSinceStart < 0) {
      maxPeriod = 0;
    } else {
      const currentPeriod = Math.floor(daysSinceStart / type.period_days);
      maxPeriod = currentPeriod + 1;
    }

    for (let i = 0; i <= maxPeriod; i++) {
      const periodStart = addDays(type.start_date, i * type.period_days);
      const periodEnd = addDays(type.start_date, (i + 1) * type.period_days - 1);

      if (type.end_date && periodEnd > type.end_date) continue;

      const existing = findOngoingProject.get(type.id, periodStart);
      if (existing) continue;

      insertOngoingProject.run(
        crypto.randomUUID(),
        type.user_id,
        type.generated_name || type.name,
        periodStart,
        periodEnd,
        type.id,
        type.generated_color || null,
        null,
        null,
        type.id,
        periodStart
      );
      created++;
    }
  });

  for (const type of types) {
    processType(type);
  }

  return { created };
}

// ---------------------------------------------------------------------------
// Database Backup
// ---------------------------------------------------------------------------

const BACKUPS_DIR = path.join(__dirname, 'db', 'backups');

async function backupDatabase() {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }

  const today = new Date().toISOString().slice(0, 10);
  const filename = `yourNote-${today}.sqlite`;
  const targetPath = path.join(BACKUPS_DIR, filename);

  await db.backup(targetPath);

  const files = fs.readdirSync(BACKUPS_DIR)
    .filter(f => f.startsWith('yourNote-') && f.endsWith('.sqlite'))
    .sort()
    .reverse();

  let deleted = 0;
  for (const f of files.slice(7)) {
    fs.unlinkSync(path.join(BACKUPS_DIR, f));
    deleted++;
  }

  return { file: filename, deleted };
}

const SYNC_INTERVAL = 24 * 60 * 60 * 1000;
let lastSyncAt = null;
let nextSyncAt = null;

async function autoSync() {
  lastSyncAt = Date.now();
  nextSyncAt = lastSyncAt + SYNC_INTERVAL;

  // Iterate over all users
  const users = db.prepare('SELECT id FROM users').all();
  for (const user of users) {
    const userId = user.id;

    if (db.getSetting(userId, 'meeting_notes_auto_sync') === 'true') {
      try {
        const meetings = await importMeetingNotesFromDir(userId);
        if (meetings) log.info(`Meeting notes (user ${userId.slice(0,8)}): ${meetings.imported} imported, ${meetings.updated} updated`);
      } catch (err) {
        log.warn(`Meeting notes skipped: ${err.message}`);
      }
    }
    if (db.getSetting(userId, 'chat_messages_auto_sync') === 'true') {
      try {
        const chats = await importChatMessagesFromDir(userId);
        if (chats) log.info(`Chat messages (user ${userId.slice(0,8)}): ${chats.imported} imported, ${chats.updated} updated`);
      } catch (err) {
        log.warn(`Chat messages skipped: ${err.message}`);
      }
    }
    try {
      const ongoing = generateOngoingProjects(null, userId);
      if (ongoing.created > 0) log.info(`Ongoing projects (user ${userId.slice(0,8)}): ${ongoing.created} created`);
    } catch (err) {
      log.warn(`Ongoing projects skipped: ${err.message}`);
    }
    if (db.getSetting(userId, 'google_calendar_auto_sync') === 'true') {
      gcalSync.syncCalendarEvents(db, { userId }).then(result => {
        log.info(`Google Calendar (user ${userId.slice(0,8)}): ${result.imported} imported, ${result.updated} updated`);
        db.insertSyncHistory('gcal', 'success', result, userId);
      }).catch(err => {
        log.warn(`Google Calendar skipped: ${err.message}`);
        db.insertSyncHistory('gcal', 'error', { error_message: err.message }, userId);
      });
    }
    if (db.getSetting(userId, 'gitlab_auto_sync') === 'true') {
      gitlabSync.syncMergeRequests(db, { userId }).then(result => {
        invalidateLabelColorCache(userId);
        log.info(`GitLab (user ${userId.slice(0,8)}): ${result.imported} imported, ${result.updated} updated`);
        db.insertSyncHistory('gitlab', 'success', result, userId);
      }).catch(err => {
        log.warn(`GitLab skipped: ${err.message}`);
        db.insertSyncHistory('gitlab', 'error', { error_message: err.message }, userId);
      });
    }
    if (db.getSetting(userId, 'slack_auto_sync') === 'true') {
      slackSync.syncMessages(db, { userId }).then(result => {
        invalidateLabelColorCache(userId);
        log.info(`Slack (user ${userId.slice(0,8)}): ${result.imported} imported, ${result.updated} updated`);
        db.insertSyncHistory('slack', 'success', result, userId);
      }).catch(err => {
        log.warn(`Slack skipped: ${err.message}`);
        db.insertSyncHistory('slack', 'error', { error_message: err.message }, userId);
      });
    }
  }

  backupDatabase().then(backup => {
    log.info(`Backup created ${backup.file}` + (backup.deleted ? ` (removed ${backup.deleted} old)` : ''));
  }).catch(err => {
    log.error(`Backup failed: ${err.message}`, err);
  });
}

// GET /api/sync-history/:type
app.get('/api/sync-history/:type', (req, res) => {
  try {
    const entries = db.getSyncHistory(req.params.type, 20, req.userId);
    res.json(entries);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/sync-status
app.get('/api/sync-status', (req, res) => {
  res.json({ lastSyncAt, nextSyncAt });
});

// GET /api/backup-status
app.get('/api/backup-status', (req, res) => {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) {
      return res.json({ lastBackup: null });
    }
    const files = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.startsWith('yourNote-') && f.endsWith('.sqlite'))
      .sort()
      .reverse();
    if (files.length === 0) {
      return res.json({ lastBackup: null });
    }
    const newest = files[0];
    const stat = fs.statSync(path.join(BACKUPS_DIR, newest));
    res.json({ lastBackup: { file: newest, mtime: stat.mtime.toISOString() } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Progress map cleanup — prevent unbounded growth
// ---------------------------------------------------------------------------
function scheduleProgressCleanup(map, userId, delayMs = 5 * 60 * 1000) {
  setTimeout(() => { delete map[userId]; }, delayMs);
}

// ---------------------------------------------------------------------------
// Meeting Notes
// ---------------------------------------------------------------------------

// Meeting notes sync progress tracking (per-user)
const meetingSyncProgressMap = {};

// POST /api/meeting-notes/import
app.post('/api/meeting-notes/import', (req, res) => {
  const progress = meetingSyncProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
    return res.status(409).json({ error: 'Sync already in progress' });
  }

  meetingSyncProgressMap[req.userId] = { phase: 'starting' };

  importMeetingNotesFromDir(req.userId, (p) => { meetingSyncProgressMap[req.userId] = p; })
    .then(result => {
      meetingSyncProgressMap[req.userId] = { phase: 'done', ...(result || { imported: 0, updated: 0 }) };
      scheduleProgressCleanup(meetingSyncProgressMap, req.userId);
    }).catch(err => {
      meetingSyncProgressMap[req.userId] = { phase: 'error', message: err.message };
      scheduleProgressCleanup(meetingSyncProgressMap, req.userId);
    });

  res.json({ started: true });
});

// GET /api/meeting-notes/import-progress
app.get('/api/meeting-notes/import-progress', (req, res) => {
  res.json(meetingSyncProgressMap[req.userId] || { phase: 'idle' });
});

// ---------------------------------------------------------------------------
// Google Calendar
// ---------------------------------------------------------------------------

// GET /api/google/auth-url
app.get('/api/google/auth-url', (req, res) => {
  try {
    const clientId = db.getSetting(req.userId, 'google_client_id');
    const clientSecret = db.getSetting(req.userId, 'google_client_secret');
    if (!clientId || !clientSecret) {
      return res.status(400).json({ error: 'Google Client ID and Secret must be configured first' });
    }
    const redirectUri = `${req.protocol}://${req.get('host')}/api/google/callback`;
    const oauth2Client = gcalSync.createOAuth2Client(clientId, clientSecret, redirectUri);
    const state = createToken(req.userId, req.username);
    const url = gcalSync.getAuthUrl(oauth2Client, state);
    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// Google Calendar sync progress tracking (per-user)
const gcalSyncProgressMap = {};

// POST /api/google/sync
app.post('/api/google/sync', (req, res) => {
  const progress = gcalSyncProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
    return res.status(409).json({ error: 'Sync already in progress' });
  }

  const force = req.body && req.body.force === true;
  gcalSyncProgressMap[req.userId] = { phase: 'starting' };

  gcalSync.syncCalendarEvents(db, {
    userId: req.userId,
    force,
    onProgress: (p) => { gcalSyncProgressMap[req.userId] = p; }
  }).then(result => {
    gcalSyncProgressMap[req.userId] = { phase: 'done', ...result };
    db.insertSyncHistory('gcal', 'success', result, req.userId);
    scheduleProgressCleanup(gcalSyncProgressMap, req.userId);
  }).catch(err => {
    gcalSyncProgressMap[req.userId] = { phase: 'error', message: err.message };
    db.insertSyncHistory('gcal', 'error', { error_message: err.message }, req.userId);
    scheduleProgressCleanup(gcalSyncProgressMap, req.userId);
  });

  res.json({ started: true });
});

// GET /api/google/sync-progress
app.get('/api/google/sync-progress', (req, res) => {
  res.json(gcalSyncProgressMap[req.userId] || { phase: 'idle' });
});

// POST /api/google/disconnect
app.post('/api/google/disconnect', (req, res) => {
  try {
    db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = 'google_refresh_token'").run(req.userId);
    db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = 'google_last_sync_date'").run(req.userId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// GitLab
// ---------------------------------------------------------------------------

// GitLab sync progress tracking (per-user)
const gitlabSyncProgressMap = {};

// POST /api/gitlab/sync
app.post('/api/gitlab/sync', (req, res) => {
  const progress = gitlabSyncProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
    return res.status(409).json({ error: 'Sync already in progress' });
  }

  const force = req.body && req.body.force === true;
  gitlabSyncProgressMap[req.userId] = { phase: 'starting' };

  gitlabSync.syncMergeRequests(db, {
    userId: req.userId,
    force,
    onProgress: (p) => { gitlabSyncProgressMap[req.userId] = p; }
  }).then(result => {
    invalidateLabelColorCache(req.userId);
    gitlabSyncProgressMap[req.userId] = { phase: 'done', ...result };
    db.insertSyncHistory('gitlab', 'success', result, req.userId);
    scheduleProgressCleanup(gitlabSyncProgressMap, req.userId);
  }).catch(err => {
    gitlabSyncProgressMap[req.userId] = { phase: 'error', message: err.message };
    db.insertSyncHistory('gitlab', 'error', { error_message: err.message }, req.userId);
    scheduleProgressCleanup(gitlabSyncProgressMap, req.userId);
  });

  res.json({ started: true });
});

// GET /api/gitlab/sync-progress
app.get('/api/gitlab/sync-progress', (req, res) => {
  res.json(gitlabSyncProgressMap[req.userId] || { phase: 'idle' });
});

// POST /api/gitlab/test-connection
app.post('/api/gitlab/test-connection', async (req, res) => {
  try {
    const gitlabUrl = db.getSetting(req.userId, 'gitlab_url');
    const gitlabToken = db.getSetting(req.userId, 'gitlab_token');
    if (!gitlabUrl || !gitlabToken) {
      return res.status(400).json({ error: 'GitLab URL and token must be configured first' });
    }
    const user = await gitlabSync.testConnection(gitlabUrl, gitlabToken);
    res.json({ username: user.username, name: user.name });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------

// GET /api/slack/auth-url
app.get('/api/slack/auth-url', (req, res) => {
  try {
    const clientId = db.getSetting(req.userId, 'slack_client_id');
    const clientSecret = db.getSetting(req.userId, 'slack_client_secret');
    if (!clientId || !clientSecret) {
      return res.status(400).json({ error: 'Slack Client ID and Secret must be configured first' });
    }
    const hostname = req.hostname;
    const redirectUri = hasCerts
      ? `https://${hostname}:${HTTPS_PORT}/api/slack/callback`
      : `${req.protocol}://${req.get('host')}/api/slack/callback`;
    const state = createToken(req.userId, req.username);
    const url = slackSync.getAuthUrl(clientId, redirectUri, state);
    res.json({ url });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/slack/disconnect
app.post('/api/slack/disconnect', (req, res) => {
  try {
    db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = 'slack_token'").run(req.userId);
    db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key = 'slack_last_sync_date'").run(req.userId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Slack sync progress tracking (per-user)
const slackSyncProgressMap = {};

// POST /api/slack/test-connection
app.post('/api/slack/test-connection', async (req, res) => {
  try {
    const token = db.getSetting(req.userId, 'slack_token');
    if (!token) {
      return res.status(400).json({ error: 'Slack token must be configured first' });
    }
    const result = await slackSync.testConnection(token);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Slack channel loading progress (per-user)
const slackChannelsProgressMap = {};

// POST /api/slack/channels/load
app.post('/api/slack/channels/load', (req, res) => {
  const progress = slackChannelsProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error' && progress.phase !== 'idle') {
    return res.status(409).json({ error: 'Channel loading already in progress' });
  }
  const token = db.getSetting(req.userId, 'slack_token');
  if (!token) {
    return res.status(400).json({ error: 'Slack token must be configured first' });
  }
  const includeDms = req.body.include_dms === true;
  slackChannelsProgressMap[req.userId] = { phase: 'starting' };
  slackSync.fetchChannels(token, {
    includeDms,
    onProgress: (p) => { slackChannelsProgressMap[req.userId] = p; }
  }).then((channels) => {
    slackChannelsProgressMap[req.userId] = { phase: 'done', channels };
    scheduleProgressCleanup(slackChannelsProgressMap, req.userId);
  }).catch((err) => {
    slackChannelsProgressMap[req.userId] = { phase: 'error', message: err.message };
    scheduleProgressCleanup(slackChannelsProgressMap, req.userId);
  });
  res.json({ started: true });
});

// GET /api/slack/channels/load-progress
app.get('/api/slack/channels/load-progress', (req, res) => {
  res.json(slackChannelsProgressMap[req.userId] || { phase: 'idle' });
});

// POST /api/slack/sync
app.post('/api/slack/sync', (req, res) => {
  const progress = slackSyncProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
    return res.status(409).json({ error: 'Sync already in progress' });
  }

  const force = req.body && req.body.force === true;
  slackSyncProgressMap[req.userId] = { phase: 'starting' };

  slackSync.syncMessages(db, {
    userId: req.userId,
    force,
    onProgress: (p) => { slackSyncProgressMap[req.userId] = p; }
  }).then(result => {
    invalidateLabelColorCache(req.userId);
    slackSyncProgressMap[req.userId] = { phase: 'done', ...result };
    db.insertSyncHistory('slack', 'success', result, req.userId);
    scheduleProgressCleanup(slackSyncProgressMap, req.userId);
  }).catch(err => {
    slackSyncProgressMap[req.userId] = { phase: 'error', message: err.message };
    db.insertSyncHistory('slack', 'error', { error_message: err.message }, req.userId);
    scheduleProgressCleanup(slackSyncProgressMap, req.userId);
  });

  res.json({ started: true });
});

// GET /api/slack/sync-progress
app.get('/api/slack/sync-progress', (req, res) => {
  res.json(slackSyncProgressMap[req.userId] || { phase: 'idle' });
});

// ---------------------------------------------------------------------------
// Chat Messages
// ---------------------------------------------------------------------------

// Chat messages sync progress tracking (per-user)
const chatSyncProgressMap = {};

// POST /api/chat-messages/import
app.post('/api/chat-messages/import', (req, res) => {
  const progress = chatSyncProgressMap[req.userId];
  if (progress && progress.phase !== 'done' && progress.phase !== 'error') {
    return res.status(409).json({ error: 'Sync already in progress' });
  }

  chatSyncProgressMap[req.userId] = { phase: 'starting' };

  importChatMessagesFromDir(req.userId, (p) => { chatSyncProgressMap[req.userId] = p; })
    .then(result => {
      chatSyncProgressMap[req.userId] = { phase: 'done', ...(result || { imported: 0, updated: 0 }) };
      scheduleProgressCleanup(chatSyncProgressMap, req.userId);
    }).catch(err => {
      chatSyncProgressMap[req.userId] = { phase: 'error', message: err.message };
      scheduleProgressCleanup(chatSyncProgressMap, req.userId);
    });

  res.json({ started: true });
});

// GET /api/chat-messages/import-progress
app.get('/api/chat-messages/import-progress', (req, res) => {
  res.json(chatSyncProgressMap[req.userId] || { phase: 'idle' });
});

// ---------------------------------------------------------------------------
// Project Documents
// ---------------------------------------------------------------------------

// GET /api/projects/:id/documents
app.get('/api/projects/:id/documents', (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const docsDir = path.join(userDocumentsDir(req.userId), String(id));
    const documents = db.prepare(
      'SELECT * FROM project_documents WHERE project_id = ? ORDER BY created_at ASC'
    ).all(id).map(d => ({ ...d, absolute_path: path.join(docsDir, d.filename) }));
    res.json(documents);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects/:id/documents (base64 upload)
app.post('/api/projects/:id/documents', largeJsonParser, (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const { filename, data, original_path } = req.body;
    if (!filename || !data) {
      return res.status(400).json({ error: 'filename and data are required' });
    }

    const projectDocsDir = path.join(userDocumentsDir(req.userId), String(id));
    if (!fs.existsSync(projectDocsDir)) {
      fs.mkdirSync(projectDocsDir, { recursive: true });
    }

    const safeName = path.basename(filename);
    const filePath = path.join(projectDocsDir, safeName);
    const buffer = Buffer.from(data, 'base64');
    fs.writeFileSync(filePath, buffer);

    const docId = crypto.randomUUID();
    db.prepare(
      'INSERT INTO project_documents (id, project_id, filename, original_path) VALUES (?, ?, ?, ?)'
    ).run(docId, id, safeName, original_path || null);

    const doc = db.prepare('SELECT * FROM project_documents WHERE id = ?').get(docId);
    res.status(201).json(doc);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/projects/:id/documents/:docId
app.delete('/api/projects/:id/documents/:docId', (req, res) => {
  try {
    const { id, docId } = req.params;
    // Verify project belongs to user
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const doc = db.prepare(
      'SELECT * FROM project_documents WHERE id = ? AND project_id = ?'
    ).get(docId, id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const projectDocsDir = path.join(userDocumentsDir(req.userId), String(id));
    const filePath = path.join(projectDocsDir, doc.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    db.prepare('DELETE FROM project_documents WHERE id = ?').run(docId);

    // Remove project docs directory if no documents remain
    const remaining = db.prepare('SELECT COUNT(*) as count FROM project_documents WHERE project_id = ?').get(id);
    if (remaining.count === 0 && fs.existsSync(projectDocsDir)) {
      fs.rmSync(projectDocsDir, { recursive: true, force: true });
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects/:id/documents/reveal
app.post('/api/projects/:id/documents/reveal', (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const projectDocsDir = path.join(userDocumentsDir(req.userId), String(id));
    if (!fs.existsSync(projectDocsDir)) {
      fs.mkdirSync(projectDocsDir, { recursive: true });
    }
    const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
    exec(`${cmd} "${projectDocsDir}"`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Project Reports
// ---------------------------------------------------------------------------

// GET /api/projects/:id/reports
app.get('/api/projects/:id/reports', (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const reports = db.prepare(
      'SELECT * FROM project_reports WHERE project_id = ? ORDER BY created_at DESC'
    ).all(id);
    res.json(reports);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/projects/:id/reports/generate
app.post('/api/projects/:id/reports/generate', (req, res) => {
  try {
    const { id } = req.params;
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    if (!project.project_type_id) {
      return res.status(400).json({ error: 'Project has no project type assigned' });
    }

    const projectType = db.prepare('SELECT * FROM project_types WHERE id = ?').get(project.project_type_id);
    if (!projectType) {
      return res.status(400).json({ error: 'Project type not found' });
    }

    if (!projectType.prompt_template) {
      return res.status(400).json({ error: 'Project type has no prompt template configured' });
    }

    // Gather document filenames
    const projectDocsDir = path.join(userDocumentsDir(req.userId), String(id));
    if (!fs.existsSync(projectDocsDir)) {
      fs.mkdirSync(projectDocsDir, { recursive: true });
    }
    let documentPaths = '';
    try {
      documentPaths = fs.readdirSync(projectDocsDir).join(' ');
    } catch (_) { /* empty */ }

    const dateFrom = req.body.date_from || project.date_from;
    const dateUntil = req.body.date_until || project.date_until;

    if (dateFrom < project.date_from || dateUntil > project.date_until) {
      return res.status(400).json({ error: 'Date range must be within project dates' });
    }
    if (dateFrom > dateUntil) {
      return res.status(400).json({ error: 'Start date must be before end date' });
    }

    const includeAbsent = req.body.include_absent === true;
    const includeChat = req.body.include_chat === true;
    const noteConds = ['user_id = ?', 'date >= ?', 'date <= ?'];
    const noteParams = [req.userId, dateFrom, dateUntil];
    if (!includeAbsent) {
      noteConds.push("(type IS NULL OR type != 'absent')");
    }
    if (!includeChat) {
      noteConds.push("(type IS NULL OR type != 'chat')");
    }
    if (projectType.source_types) {
      const stCond = buildSourceTypeCondition(projectType.source_types);
      if (stCond) noteConds.push(stCond);
    }
    const { whitelist: whitelistKw, blacklist: blacklistKw } = getProjectKeywords(project, project.project_type_id, req.userId);
    buildKeywordConditions(whitelistKw, blacklistKw, noteConds, noteParams);

    const notesSql = `SELECT * FROM notes WHERE ${noteConds.join(' AND ')} ORDER BY date ASC, time ASC`;
    const notes = db.prepare(notesSql).all(...noteParams);

    const ABSENT_LABELS = { vacation: 'Vacation', sick_leave: 'Sick Leave' };
    const notesText = '<notes>\n' + notes.map(n => {
      const noteType = !n.type ? 'note' : n.type === 'absent' ? 'absent' : n.type.startsWith('meeting') ? 'meeting' : n.type;
      const attrs = [`date="${n.date}"`];
      if (n.time) attrs.push(`time="${n.time}"`);
      if (n.title) attrs.push(`title="${n.title}"`);
      const content = (n.type === 'absent' && n.absent_type)
        ? `Absent - ${ABSENT_LABELS[n.absent_type] || n.absent_type}`
        : n.content;
      return `<note type="${noteType}" ${attrs.join(' ')}>\n${content}\n</note>`;
    }).join('\n') + '\n</notes>';

    const userName = db.getSetting(req.userId, 'user_name');
    const cliAgent = db.getSetting(req.userId, 'cli_agent') || 'claude_code';
    const agentConfig = CLI_AGENTS[cliAgent] || CLI_AGENTS.claude_code;
    const toolsSetting = db.getSetting(req.userId, `cli_${cliAgent}_allowed_tools`) || '';
    const allowedTools = toolsSetting.split(',').map(s => s.trim()).filter(Boolean);

    const prompt = aiRunner.substituteVars(projectType.prompt_template, {
      notes: notesText,
      project_name: project.name,
      date_from: dateFrom,
      date_until: dateUntil,
      document_paths: documentPaths,
      user_name: userName,
    });

    const cliArgs = agentConfig.buildArgs(allowedTools);
    const commandUsed = `${agentConfig.bin} ${cliArgs.join(' ')} < prompt`;
    log.info(`Generate starting job: ${commandUsed}, CWD: ${projectDocsDir}, prompt: ${prompt.length} chars`);

    const reportId = crypto.randomUUID();
    db.prepare(
      'INSERT INTO project_reports (id, project_id, content, prompt, command_used) VALUES (?, ?, ?, ?, ?)'
    ).run(reportId, id, '', prompt, commandUsed);
    log.info(`Generate report row ${reportId} created with prompt`);

    const jobId = aiRunner.startJob(agentConfig.bin, cliArgs, {
      cwd: projectDocsDir,
      stdin: prompt,
      projectId: String(id),
      parseChunk: agentConfig.parseChunk,
      onComplete: (job) => {
        log.info(`Generate job ${jobId} finished — exitCode: ${job.exitCode}, result: ${job.result.length} chars, error: ${job.error || 'none'}`);
        const content = job.result || '';
        const jobLog = job.output || '';
        if (job.exitCode === 0 && content) {
          db.prepare('UPDATE project_reports SET content = ?, log = ? WHERE id = ?').run(content, jobLog, reportId);
          log.info(`Generate report ${reportId} updated with content`);
        } else {
          db.prepare('UPDATE project_reports SET content = ?, log = ? WHERE id = ?').run(
            job.error ? `[Error] ${job.error}` : '[Error] Generation failed',
            jobLog,
            reportId
          );
        }
      }
    });
    log.info(`Generate job started: ${jobId}`);

    res.json({ jobId, reportId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/jobs/:jobId
app.get('/api/jobs/:jobId', (req, res) => {
  const job = aiRunner.getJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }
  res.json({ output: job.output, done: job.done, error: job.error, startedAt: job.startedAt });
});

// POST /api/jobs/:jobId/cancel
app.post('/api/jobs/:jobId/cancel', (req, res) => {
  const cancelled = aiRunner.cancelJob(req.params.jobId);
  if (!cancelled) {
    return res.status(404).json({ error: 'Job not found or already finished' });
  }
  res.json({ ok: true });
});

// GET /api/projects/:id/active-job
app.get('/api/projects/:id/active-job', (req, res) => {
  const jobId = aiRunner.getActiveJobForProject(req.params.id);
  res.json({ jobId });
});

// DELETE /api/projects/:id/reports/:reportId
app.delete('/api/projects/:id/reports/:reportId', (req, res) => {
  try {
    const { id, reportId } = req.params;
    // Verify project belongs to user
    const project = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, req.userId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const report = db.prepare(
      'SELECT * FROM project_reports WHERE id = ? AND project_id = ?'
    ).get(reportId, id);
    if (!report) {
      return res.status(404).json({ error: 'Report not found' });
    }

    db.prepare('DELETE FROM project_reports WHERE id = ?').run(reportId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Clear data
// ---------------------------------------------------------------------------
app.post('/api/clear-data', (req, res) => {
  try {
    db.prepare('DELETE FROM project_reports WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM project_documents WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM notes WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM projects WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM project_types WHERE user_id = ?').run(req.userId);

    // Remove user's document directory
    const docsDir = userDocumentsDir(req.userId);
    if (fs.existsSync(docsDir)) {
      fs.rmSync(docsDir, { recursive: true, force: true });
    }
    invalidateLabelColorCache(req.userId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/clear-all', (req, res) => {
  try {
    db.prepare('DELETE FROM project_reports WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM project_documents WHERE project_id IN (SELECT id FROM projects WHERE user_id = ?)').run(req.userId);
    db.prepare('DELETE FROM notes WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM projects WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM project_types WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM user_settings WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM label_colors WHERE user_id = ?').run(req.userId);
    db.prepare('DELETE FROM sync_history WHERE user_id = ?').run(req.userId);

    // Re-insert default settings
    const upsert = db.prepare(
      'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
    );
    const defaults = [
      ['meeting_notes_path', ''], ['chat_messages_path', ''],
      ['cli_agent', 'gemini'], ['cli_claude_code_allowed_tools', ''],
      ['cli_gemini_allowed_tools', ''], ['user_name', ''], ['theme', 'dark'],
    ];
    for (const [key, value] of defaults) {
      upsert.run(req.userId, key, value);
    }

    // Remove user's document directory
    const docsDir = userDocumentsDir(req.userId);
    if (fs.existsSync(docsDir)) {
      fs.rmSync(docsDir, { recursive: true, force: true });
    }
    invalidateLabelColorCache(req.userId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// Reminders CRUD
// ---------------------------------------------------------------------------

app.get('/api/reminders', (req, res) => {
  try {
    const rows = db.prepare('SELECT * FROM reminders WHERE user_id = ? ORDER BY created_at').all(req.userId);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/reminders', (req, res) => {
  try {
    const id = crypto.randomUUID();
    const { label, days, times, enabled } = req.body;
    db.prepare(
      'INSERT INTO reminders (id, user_id, label, days, times, enabled) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, req.userId, label || '', days || '1,2,3,4,5', times || '09:00', enabled !== undefined ? (enabled ? 1 : 0) : 1);
    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(id);
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/reminders/:id', (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?').get(req.params.id, req.userId);
    if (!existing) return res.status(404).json({ error: 'Reminder not found' });

    const fields = [];
    const values = [];
    if (req.body.label !== undefined) { fields.push('label = ?'); values.push(req.body.label); }
    if (req.body.days !== undefined) { fields.push('days = ?'); values.push(req.body.days); }
    if (req.body.times !== undefined) { fields.push('times = ?'); values.push(req.body.times); }
    if (req.body.enabled !== undefined) { fields.push('enabled = ?'); values.push(req.body.enabled ? 1 : 0); }

    if (fields.length > 0) {
      values.push(req.params.id, req.userId);
      db.prepare(`UPDATE reminders SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`).run(...values);
    }

    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(req.params.id);
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/reminders/:id', (req, res) => {
  try {
    const result = db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ?').run(req.params.id, req.userId);
    if (result.changes === 0) return res.status(404).json({ error: 'Reminder not found' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// SPA fallback (must be last)
// ---------------------------------------------------------------------------
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3333;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

// Optional HTTPS server for OAuth callbacks (Slack requires HTTPS redirect URLs)
const certPath = path.join(__dirname, 'localhost.pem');
const keyPath = path.join(__dirname, 'localhost-key.pem');
const hasCerts = fs.existsSync(certPath) && fs.existsSync(keyPath);

const server = app.listen(PORT, () => {
  log.info(`Server running on http://localhost:${PORT}`);
  log.info(`Multi-user mode: ${MULTI_USER ? 'enabled' : 'disabled'}`);

  // Auto-sync on startup and every 24 hours
  autoSync();
  setInterval(autoSync, SYNC_INTERVAL);
});

let httpsServer;
if (hasCerts) {
  const https = require('https');
  httpsServer = https.createServer({ cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) }, app);
  httpsServer.listen(HTTPS_PORT, () => {
    log.info(`HTTPS running on https://localhost:${HTTPS_PORT} (for Slack OAuth)`);
  });
} else {
  log.info('TIP: Run "make local" to set up HTTPS (needed for Slack OAuth)');
}

function gracefulShutdown(signal) {
  log.info(`Received ${signal}, shutting down...`);
  if (httpsServer) httpsServer.close();
  server.close(() => {
    for (const jobId of aiRunner.getActiveJobs()) {
      aiRunner.cancelJob(jobId);
    }
    db.close();
    log.info('Shutdown cleanup complete');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
