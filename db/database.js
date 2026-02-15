const crypto = require('crypto');
const path = require('path');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const log = require('../lib/logger');

const dbPath = process.env.DB_PATH || path.join(__dirname, 'yourNote.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      content TEXT NOT NULL,
      date TEXT NOT NULL,
      time TEXT,
      type TEXT,
      title TEXT,
      source_id TEXT,
      absent_type TEXT,
      labels TEXT,
      origin TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_notes_date ON notes(date);
  CREATE INDEX IF NOT EXISTS idx_notes_type ON notes(type);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_source_id ON notes(source_id) WHERE source_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS label_colors (
      user_id TEXT,
      project TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL,
      text_color TEXT NOT NULL DEFAULT '#fff',
      PRIMARY KEY (project, name)
  );

  CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      date_from TEXT NOT NULL,
      date_until TEXT NOT NULL,
      project_type_id TEXT,
      color TEXT,
      whitelist TEXT,
      blacklist TEXT,
      source_project_type_id TEXT,
      source_period_start TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_projects_dates ON projects(date_from, date_until);
  CREATE INDEX IF NOT EXISTS idx_projects_type ON projects(project_type_id);
  CREATE INDEX IF NOT EXISTS idx_projects_source ON projects(source_project_type_id, source_period_start);

  CREATE TABLE IF NOT EXISTS project_types (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      prompt_template TEXT,
      kind TEXT NOT NULL DEFAULT 'normal',
      is_active INTEGER NOT NULL DEFAULT 0,
      start_date TEXT,
      end_date TEXT,
      period_days INTEGER NOT NULL DEFAULT 7,
      generated_name TEXT,
      generated_color TEXT,
      whitelist TEXT,
      blacklist TEXT,
      source_types TEXT,
      shared INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (user_id, key)
  );

  CREATE TABLE IF NOT EXISTS project_reports (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      content TEXT,
      prompt TEXT,
      log TEXT,
      command_used TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_reports_project ON project_reports(project_id);

  CREATE TABLE IF NOT EXISTS project_documents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_path TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_documents_project ON project_documents(project_id);

  CREATE TABLE IF NOT EXISTS sync_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      sync_type TEXT NOT NULL,
      status TEXT NOT NULL,
      imported INTEGER DEFAULT 0,
      updated INTEGER DEFAULT 0,
      skipped INTEGER DEFAULT 0,
      error_message TEXT,
      synced_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      days TEXT NOT NULL DEFAULT '1,2,3,4,5',
      times TEXT NOT NULL DEFAULT '09:00',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders(user_id);
`);

// Migrations for adding columns to existing tables
const migrations = [
  "ALTER TABLE notes ADD COLUMN user_id TEXT",
  "ALTER TABLE projects ADD COLUMN user_id TEXT",
  "ALTER TABLE project_types ADD COLUMN user_id TEXT",
  "ALTER TABLE project_types ADD COLUMN shared INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE label_colors ADD COLUMN user_id TEXT",
  "ALTER TABLE sync_history ADD COLUMN user_id TEXT",
];

for (const sql of migrations) {
  try { db.exec(sql); } catch (_) { /* column already exists */ }
}

// Create indexes on user_id columns (after migrations ensure columns exist)
const userIndexes = [
  "CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_project_types_user ON project_types(user_id)",
];
for (const sql of userIndexes) {
  try { db.exec(sql); } catch (_) { /* index already exists */ }
}

// Migrate old settings table to user_settings if settings table exists
try {
  const hasSettings = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'").get();
  if (hasSettings) {
    const rows = db.prepare('SELECT key, value FROM settings').all();
    if (rows.length > 0) {
      // We'll migrate these after default user creation
      db._pendingSettingsMigration = rows;
    }
    db.exec('DROP TABLE IF EXISTS settings');
  }
} catch (_) { /* no old settings table */ }

db.getSetting = (userId, key) => {
  const row = db.prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?').get(userId, key);
  return row ? row.value : '';
};

db.insertSyncHistory = (syncType, status, result = {}, userId = null) => {
  db.prepare(
    'INSERT INTO sync_history (user_id, sync_type, status, imported, updated, skipped, error_message) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, syncType, status, result.imported || 0, result.updated || 0, result.skipped || 0, result.error_message || null);
};

db.getSyncHistory = (syncType, limit = 20, userId = null) => {
  if (userId) {
    return db.prepare(
      'SELECT * FROM sync_history WHERE sync_type = ? AND user_id = ? ORDER BY id DESC LIMIT ?'
    ).all(syncType, userId, limit);
  }
  return db.prepare(
    'SELECT * FROM sync_history WHERE sync_type = ? ORDER BY id DESC LIMIT ?'
  ).all(syncType, limit);
};

// --- Default user creation ---
const DEFAULT_SETTINGS = [
  ['meeting_notes_path', ''],
  ['chat_messages_path', ''],
  ['cli_agent', 'gemini'],
  ['cli_claude_code_allowed_tools', ''],
  ['cli_gemini_allowed_tools', ''],
  ['user_name', ''],
  ['theme', 'dark'],
];

function ensureDefaultUser() {
  const existingUser = db.prepare('SELECT id FROM users LIMIT 1').get();
  if (existingUser) {
    // Migrate pending settings if any
    if (db._pendingSettingsMigration) {
      const upsert = db.prepare(
        'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
      );
      for (const { key, value } of db._pendingSettingsMigration) {
        upsert.run(existingUser.id, key, value);
      }
      delete db._pendingSettingsMigration;
    }
    return existingUser.id;
  }

  const username = process.env.DEFAULT_USER || 'admin';
  const password = process.env.DEFAULT_PASSWORD || 'changeme';
  const userId = crypto.randomUUID();
  const hash = bcrypt.hashSync(password, 10);

  db.prepare('INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)').run(userId, username, hash);

  const upsert = db.prepare(
    'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
  );

  for (const [key, value] of DEFAULT_SETTINGS) {
    upsert.run(userId, key, value);
  }

  // Migrate pending settings from old settings table
  if (db._pendingSettingsMigration) {
    for (const { key, value } of db._pendingSettingsMigration) {
      upsert.run(userId, key, value);
    }
    delete db._pendingSettingsMigration;
  }

  // Assign any existing data to the default user
  db.prepare('UPDATE notes SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE projects SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE project_types SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE label_colors SET user_id = ? WHERE user_id IS NULL').run(userId);
  db.prepare('UPDATE sync_history SET user_id = ? WHERE user_id IS NULL').run(userId);

  log.info(`Default user "${username}" created (id: ${userId})`);
  return userId;
}

const defaultUserId = ensureDefaultUser();
db.getDefaultUserId = () => defaultUserId;

module.exports = db;
