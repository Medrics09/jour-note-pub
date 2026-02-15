import { getSettings, updateSettings, importMeetingNotes, importChatMessages, getSyncStatus, getSyncHistory, getBackupStatus, clearData, clearAllData, getGoogleAuthUrl, syncGoogleCalendar, disconnectGoogle, getCliStatus, installCli, syncGitlab, testGitlabConnection, testSlackConnection, loadSlackChannels as loadSlackChannelsApi, syncSlack, getSlackAuthUrl, disconnectSlack, getAuthMe, changeUsername, changePassword, deleteAccount, getReminders, createReminder, updateReminder, deleteReminder } from '../api.js';
import { escapeHtml, errorResultHtml, debounce, emptyStateHtml, formatSyncResult, copyWithFeedback, stabilizeBtn } from '../utils.js';
import { refreshReminders } from '../notification-scheduler.js';
import { createDetailPage } from '../components/page-layouts.js';
import { confirmModal } from '../components/modal.js';
import { renderTagList } from '../components/tag-list.js';
import { showToast } from '../components/toast.js';

const MEETING_TEMPLATE = `{
  "meeting_title": "Weekly Team Sync",
  "date": "2025-01-15",
  "time": "14:00",
  "source": "gather",
  "attendees": ["Alice", "Bob"],
  "content": "## Summary\\n\\nNotes here..."
}`;

const CHAT_TEMPLATE = `{
  "messages": [
    {
      "date": "2026-02-08",
      "time": "14:30",
      "from": "John Doe",
      "channel": "#project-alpha",
      "content": "The deployment went smoothly"
    }
  ]
}`;

function templateBox(label, content, downloadUrl, downloadName) {
  return `
    <div class="template-box">
      <div class="template-box-header">
        <span>${label}</span>
        <div style="display:flex;gap:6px">
          <button class="template-box-copy" data-copy="${escapeHtml(content)}">Copy</button>
          <a class="template-box-copy" href="${downloadUrl}" download="${downloadName}" style="text-decoration:none">Download</a>
        </div>
      </div>
      <pre>${escapeHtml(content)}</pre>
    </div>
  `;
}

function formatSyncLog(entries) {
  if (!entries || entries.length === 0) return 'No sync history yet';
  return entries.map(e => {
    const d = new Date(e.synced_at);
    const ts = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ', ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (e.status === 'error') {
      return `<span style="color:var(--danger)">${ts} — Error: ${escapeHtml(e.error_message || 'Unknown error')}</span>`;
    }
    const parts = [];
    if (e.imported) parts.push(`${e.imported} imported`);
    if (e.updated) parts.push(`${e.updated} updated`);
    if (e.skipped) parts.push(`${e.skipped} skipped`);
    return `${ts} — ${parts.join(', ') || 'No changes'}`;
  }).join('\n');
}

export async function renderSettings(container, { initialTab } = {}) {
  container.innerHTML = emptyStateHtml('Loading...');

  try {
    const [settings, cliStatus, authMe] = await Promise.all([getSettings(), getCliStatus(), getAuthMe()]);

    const isConnected = !!settings.google_refresh_token;
    const isMultiUser = authMe.multiUser;

    container.classList.add('settings-page');

    const headerHtml = `<div class="toolbar"><h2 class="page-title">Settings</h2></div>`;

    const tabs = [
      { id: 'general', label: 'General' },
      { id: 'data-sources', label: 'Data Sources' },
      { id: 'google-calendar', label: 'Google Calendar' },
      { id: 'gitlab', label: 'GitLab' },
      { id: 'slack', label: 'Slack' },
      { id: 'reminders', label: 'Reminders' },
      { id: 'account', label: 'Account' },
      { id: 'danger-zone', label: 'Danger Zone' }
    ];

    const tabContentHtml = {
      account: `
        <div class="settings-container">
          <div class="settings-section">
            <h3>Account</h3>
            <div class="form-group">
              <label class="form-label">Username</label>
              <input type="text" class="form-input" id="username-input" value="${escapeHtml(authMe.username)}" style="max-width:300px">
              <div style="margin-top:8px">
                <button class="btn btn-primary" id="save-username-btn" style="visibility:hidden">Save</button>
              </div>
            </div>
          </div>

          <div class="settings-section">
            <h3>Change Password</h3>
            <form id="change-password-form" autocomplete="off">
              <div class="form-group">
                <label class="form-label">Current Password</label>
                <input type="password" class="form-input" id="current-password" required style="max-width:300px" autocomplete="current-password">
              </div>
              <div class="form-group">
                <label class="form-label">New Password</label>
                <input type="password" class="form-input" id="new-password" required style="max-width:300px" autocomplete="new-password">
              </div>
              <div class="form-group">
                <label class="form-label">Confirm New Password</label>
                <input type="password" class="form-input" id="confirm-password" required style="max-width:300px" autocomplete="new-password">
              </div>
              <div id="password-feedback" style="margin-bottom:8px"></div>
              <button type="submit" class="btn btn-primary">Change Password</button>
            </form>
          </div>

        </div>
      `,
      general: `
        <div class="settings-container">
          <div class="settings-section">
            <div class="form-group">
              <label class="form-label">User Name</label>
              <input type="text" class="form-input" id="user-name" value="${escapeHtml(settings.user_name || '')}" placeholder="Your name">
              <div class="form-hint">Your name as it appears in AI-generated reports. Used as the <code>{{user_name}}</code> variable in project type prompts.</div>
            </div>

            <div class="form-group">
              <label class="form-label">CLI Agent</label>
              <select class="form-select" id="cli-agent">
                <option value="claude_code" ${(settings.cli_agent || 'claude_code') === 'claude_code' ? 'selected' : ''}>Claude Code</option>
                <option value="gemini" ${settings.cli_agent === 'gemini' ? 'selected' : ''}>Gemini CLI</option>
              </select>
              <div class="form-hint">The CLI tool used to generate project reports.</div>
              <div id="cli-status-mount"></div>
            </div>

            <div class="form-group">
              <label class="form-label">Allowed Tools</label>
              <div id="cli-tools-mount"></div>
              <div class="form-hint" id="cli-tools-hint"></div>
            </div>
          </div>
        </div>
      `,
      'data-sources': `
        <div class="settings-container settings-container-wide">
          <div class="settings-section">
            <h3>Meeting Notes</h3>
            <div class="data-source-layout">
              <div class="data-source-config">
                <div class="form-group">
                  <label class="form-label">Path</label>
                  <input type="text" class="form-input" id="meeting-notes-path" value="${escapeHtml(settings.meeting_notes_path || '')}" placeholder="/path/to/meeting-notes">
                  <div class="form-hint">Directory containing one JSON file per meeting. Each file should match the template format. Files are matched by filename to avoid duplicates on re-sync.</div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="sync-meetings-btn" ${settings.meeting_notes_path ? '' : 'disabled'}>Full Sync</button>
                  <label class="toggle-switch">
                    <span>Auto Sync</span>
                    <input type="checkbox" id="meeting-auto-sync" ${settings.meeting_notes_auto_sync === 'true' ? 'checked' : ''} ${settings.meeting_notes_path ? '' : 'disabled'}>
                  </label>
                  <div id="meeting-notes-feedback" style="font-size:13px"></div>
                </div>
                <div class="sync-progress" id="meeting-sync-progress">
                  <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                  <div class="sync-progress-text" id="meeting-sync-progress-text"></div>
                </div>
                <div class="form-hint" id="meeting-auto-sync-hint" ${settings.meeting_notes_path ? 'style="display:none"' : ''}>Set path to enable</div>
              </div>
              <div class="data-source-template">
                ${templateBox('meeting-notes-example.json', MEETING_TEMPLATE, '/examples/meeting-notes-example.json', 'meeting-notes-example.json')}
              </div>
            </div>
          </div>

          <div class="settings-section">
            <h3>Chat Messages</h3>
            <div class="data-source-layout">
              <div class="data-source-config">
                <div class="form-group">
                  <label class="form-label">Path</label>
                  <input type="text" class="form-input" id="chat-messages-path" value="${escapeHtml(settings.chat_messages_path || '')}" placeholder="/path/to/chat-messages">
                  <div class="form-hint">Directory containing JSON files with a <code>messages</code> array. Each message becomes a separate note. Duplicates are detected by filename, date, and time.</div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="sync-chats-btn" ${settings.chat_messages_path ? '' : 'disabled'}>Full Sync</button>
                  <label class="toggle-switch">
                    <span>Auto Sync</span>
                    <input type="checkbox" id="chat-auto-sync" ${settings.chat_messages_auto_sync === 'true' ? 'checked' : ''} ${settings.chat_messages_path ? '' : 'disabled'}>
                  </label>
                  <div id="chat-messages-feedback" style="font-size:13px"></div>
                </div>
                <div class="sync-progress" id="chat-sync-progress">
                  <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                  <div class="sync-progress-text" id="chat-sync-progress-text"></div>
                </div>
                <div class="form-hint" id="chat-auto-sync-hint" ${settings.chat_messages_path ? 'style="display:none"' : ''}>Set path to enable</div>
              </div>
              <div class="data-source-template">
                ${templateBox('chat-messages-example.json', CHAT_TEMPLATE, '/examples/chat-messages-example.json', 'chat-messages-example.json')}
              </div>
            </div>
          </div>

          <div class="settings-section">
            <h3>Auto Sync</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 4px">Meeting notes, chat messages, Google Calendar, GitLab, and Slack are automatically synced on server start and every 24 hours. A database backup is created after each sync.</p>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 4px" id="sync-status"></p>
            <p style="font-size:13px;color:var(--text-muted);margin:0" id="backup-status"></p>
          </div>
        </div>
      `,
      'google-calendar': `
        <div class="settings-container settings-container-wide">
          <div class="gcal-layout" style="align-items:flex-start">
            <div class="gcal-config">
              <div class="settings-section">
                <h3>Connection</h3>
                <div class="form-hint" style="margin-bottom:12px">To connect Google Calendar, create an OAuth2 app in the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" style="color:var(--accent)">Google Cloud Console</a>: create a project, enable the Google Calendar API and Google Docs API, then create an OAuth 2.0 Client ID (type: Web application). Add <code>http://localhost:3333/api/google/callback</code> as an authorized redirect URI.</div>

                <div class="form-group">
                  <label class="form-label">Client ID</label>
                  <input type="text" class="form-input" id="google-client-id" value="${escapeHtml(settings.google_client_id || '')}" placeholder="OAuth2 Client ID">
                  <div class="form-hint">The Client ID from your Google Cloud OAuth 2.0 credentials.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Client Secret</label>
                  <input type="password" class="form-input" id="google-client-secret" value="${escapeHtml(settings.google_client_secret || '')}" placeholder="OAuth2 Client Secret">
                  <div class="form-hint">The Client Secret from the same OAuth 2.0 credential.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Calendar ID</label>
                  <input type="text" class="form-input" id="google-calendar-id" value="${escapeHtml(settings.google_calendar_id || '')}" placeholder="primary">
                  <div class="form-hint">The calendar to sync from. Use <code>primary</code> for your main calendar, or a specific calendar ID from Google Calendar settings.</div>
                </div>

                <div style="margin-bottom:12px">
                  <span style="font-size:13px">Status: </span>
                  <span id="google-status" style="font-size:13px;font-weight:600;color:${isConnected ? 'var(--success, #22c55e)' : 'var(--text-muted)'}">${isConnected ? 'Connected' : 'Not connected'}</span>
                </div>

                <div style="display:flex;gap:8px">
                  <button class="btn btn-secondary" id="google-auth-btn" ${isConnected ? 'style="display:none"' : ''}>Authorize</button>
                  <button class="btn btn-danger" id="google-disconnect-btn" ${isConnected ? '' : 'style="display:none"'}>Disconnect</button>
                </div>
              </div>

              <div class="settings-section">
                <h3>Filters</h3>
                <div class="form-group">
                  <label class="form-label">Sync From</label>
                  <input type="date" class="form-input" id="google-sync-from" value="${escapeHtml(settings.google_sync_from_date || '')}" style="max-width:200px">
                  <div class="form-hint">Only sync calendar events after this date. Changing this resets the last sync date and the next sync will re-fetch all events from this date.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Email Domain</label>
                  <input type="text" class="form-input" id="google-email-domain" value="${escapeHtml(settings.google_email_domain || '')}" placeholder="e.g. company.com">
                  <div class="form-hint">When set, only attendees with emails ending in this domain are shown (e.g. <code>company.com</code> hides external participants).</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Whitelist</label>
                  <div id="google-whitelist-mount"></div>
                  <div class="form-hint">When set, only events whose title contains at least one keyword are synced. Leave empty to sync all.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Blacklist</label>
                  <div id="google-blacklist-mount"></div>
                  <div class="form-hint">Events whose title matches any keyword are skipped.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Vacation Filter</label>
                  <div id="google-vacation-filter-mount"></div>
                  <div class="form-hint">Events matching these keywords will be imported as absent notes (vacation) instead of meetings.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Sick Leave Filter</label>
                  <div id="google-sick-leave-filter-mount"></div>
                  <div class="form-hint">Events matching these keywords will be imported as absent notes (sick leave) instead of meetings.</div>
                </div>

                <div class="form-group">
                  <label class="toggle-switch">
                    <span>Only sync meetings with 2+ attendees</span>
                    <input type="checkbox" id="google-min-attendees" ${settings.google_min_attendees === 'true' ? 'checked' : ''}>
                  </label>
                  <div class="form-hint">Skip events with fewer than 2 human attendees (rooms and resources are excluded from the count).</div>
                </div>
              </div>
            </div>

            <div class="gcal-sync">
              <div class="settings-section">
                <h3>Sync</h3>
                <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px" id="google-last-sync">
                  ${settings.google_last_sync_date ? 'Last synced: ' + new Date(settings.google_last_sync_date).toLocaleString() : 'Never synced'}
                </div>

                <div style="margin-bottom:8px">
                  <label class="toggle-switch">
                    <span>Auto Sync</span>
                    <input type="checkbox" id="google-auto-sync" ${settings.google_calendar_auto_sync === 'true' ? 'checked' : ''} ${isConnected && settings.google_sync_from_date ? '' : 'disabled'}>
                  </label>
                  <div class="form-hint" id="google-auto-sync-hint" ${isConnected && settings.google_sync_from_date ? 'style="display:none"' : ''}>Connect and set Sync From date to enable</div>
                </div>

                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="google-sync-btn" ${isConnected && settings.google_sync_from_date ? '' : 'disabled'}>Sync Now</button>
                  <button class="btn btn-secondary" id="google-force-sync-btn" ${isConnected && settings.google_sync_from_date ? '' : 'disabled'} style="opacity:0.7">Full Sync</button>
                  <div id="google-sync-feedback" style="font-size:13px"></div>
                </div>
                <div class="sync-progress" id="google-sync-progress">
                  <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                  <div class="sync-progress-text" id="google-sync-progress-text"></div>
                </div>
                <div class="form-hint" style="margin-top:8px"><strong>Sync Now</strong> fetches events since last sync. <strong>Full Sync</strong> re-fetches everything from the "Sync From" date. Existing matching notes are overwritten, but no notes are deleted.</div>

                <h3 style="margin:16px 0 8px;font-size:14px">History</h3>
                <div class="report-log" id="gcal-sync-history">Loading...</div>
              </div>
            </div>
          </div>
        </div>
      `,
      gitlab: `
        <div class="settings-container settings-container-wide">
          <div class="gcal-layout" style="align-items:flex-start">
            <div class="gcal-config">
              <div class="settings-section">
                <h3>Connection</h3>
                <div class="form-hint" style="margin-bottom:12px">Connect to GitLab to import merged merge requests as notes. Create a <a href="https://docs.gitlab.com/ee/user/profile/personal_access_tokens.html" target="_blank" style="color:var(--accent)">Personal Access Token</a> with <code>read_api</code> scope.</div>

                <div class="form-group">
                  <label class="form-label">GitLab URL</label>
                  <input type="text" class="form-input" id="gitlab-url" value="${escapeHtml(settings.gitlab_url || '')}" placeholder="https://gitlab.com">
                  <div class="form-hint">The base URL of your GitLab instance (e.g. <code>https://gitlab.com</code> or <code>https://gitlab.example.com</code>).</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Personal Access Token</label>
                  <input type="password" class="form-input" id="gitlab-token" value="${escapeHtml(settings.gitlab_token || '')}" placeholder="glpat-...">
                  <div class="form-hint">A Personal Access Token with <code>read_api</code> scope.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Username</label>
                  <input type="text" class="form-input" id="gitlab-username" value="${escapeHtml(settings.gitlab_username || '')}" placeholder="your.username">
                  <div class="form-hint" id="gitlab-username-hint">Your GitLab username without the @ (e.g. "JohnDoe" not "@JohnDoe"). Only merge requests where this user is ${(settings.gitlab_user_role || 'assignee') === 'author' ? 'the author' : 'an assignee'} will be synced.</div>
                </div>

                <div style="display:flex;gap:8px;align-items:center">
                  <button class="btn btn-secondary" id="gitlab-test-btn">Test Connection</button>
                  <div id="gitlab-test-feedback" style="font-size:13px"></div>
                </div>
              </div>

              <div class="settings-section">
                <h3>Filters</h3>
                <div class="form-group">
                  <label class="form-label">Projects</label>
                  <div class="form-hint" style="margin-bottom:8px">Project paths to sync MRs from (e.g. <code>your-group/your-project</code>). Leave empty to sync from all accessible projects.</div>
                  <div id="gitlab-projects-mount"></div>
                </div>

                <div class="form-group">
                  <label class="form-label">Target Branch</label>
                  <input type="text" class="form-input" id="gitlab-target-branch" value="${escapeHtml(settings.gitlab_target_branch || '')}" placeholder="main">
                  <div class="form-hint">Only sync MRs targeting this branch. Leave empty to sync all branches.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">User Role</label>
                  <select class="form-select" id="gitlab-user-role" style="max-width:200px">
                    <option value="assignee" ${(settings.gitlab_user_role || 'assignee') === 'assignee' ? 'selected' : ''}>Assignee</option>
                    <option value="author" ${settings.gitlab_user_role === 'author' ? 'selected' : ''}>Author</option>
                  </select>
                  <div class="form-hint">Sync MRs where the configured user is an assignee or the author.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Note Date</label>
                  <select class="form-select" id="gitlab-date-field" style="max-width:200px">
                    <option value="merged_at" ${(settings.gitlab_date_field || 'merged_at') === 'merged_at' ? 'selected' : ''}>Merged at</option>
                    <option value="created_at" ${settings.gitlab_date_field === 'created_at' ? 'selected' : ''}>Created at</option>
                  </select>
                  <div class="form-hint">Which MR date to use as the note date.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Sync From</label>
                  <input type="date" class="form-input" id="gitlab-sync-from" value="${escapeHtml(settings.gitlab_sync_from_date || '')}" style="max-width:200px">
                  <div class="form-hint">Only sync merge requests updated after this date. Changing this resets the last sync date.</div>
                </div>
              </div>
            </div>

            <div class="gcal-sync">
              <div class="settings-section">
                <h3>Sync</h3>
                <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px" id="gitlab-last-sync">
                  ${settings.gitlab_last_sync_date ? 'Last synced: ' + new Date(settings.gitlab_last_sync_date).toLocaleString() : 'Never synced'}
                </div>

                <div style="margin-bottom:8px">
                  <label class="toggle-switch">
                    <span>Auto Sync</span>
                    <input type="checkbox" id="gitlab-auto-sync" ${settings.gitlab_auto_sync === 'true' ? 'checked' : ''} ${settings.gitlab_url && settings.gitlab_token && settings.gitlab_username && settings.gitlab_sync_from_date ? '' : 'disabled'}>
                  </label>
                  <div class="form-hint" id="gitlab-auto-sync-hint" ${settings.gitlab_url && settings.gitlab_token && settings.gitlab_username && settings.gitlab_sync_from_date ? 'style="display:none"' : ''}>Set URL, token, username, and Sync From date to enable</div>
                </div>

                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="gitlab-sync-btn" ${settings.gitlab_url && settings.gitlab_token && settings.gitlab_username && settings.gitlab_sync_from_date ? '' : 'disabled'}>Sync Now</button>
                  <button class="btn btn-secondary" id="gitlab-force-sync-btn" ${settings.gitlab_url && settings.gitlab_token && settings.gitlab_username && settings.gitlab_sync_from_date ? '' : 'disabled'} style="opacity:0.7">Full Sync</button>
                  <div id="gitlab-sync-feedback" style="font-size:13px"></div>
                </div>
                <div class="sync-progress" id="gitlab-sync-progress">
                  <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                  <div class="sync-progress-text" id="gitlab-sync-progress-text"></div>
                </div>
                <div class="form-hint" style="margin-top:8px"><strong>Sync Now</strong> fetches MRs since last sync. <strong>Full Sync</strong> re-fetches everything from the "Sync From" date. Existing matching notes are overwritten, but no notes are deleted.</div>

                <h3 style="margin:16px 0 8px;font-size:14px">History</h3>
                <div class="report-log" id="gitlab-sync-history">Loading...</div>
              </div>
            </div>
          </div>
        </div>
      `,
      slack: `
        <div class="settings-container settings-container-wide">
          <div class="gcal-layout" style="align-items:flex-start">
            <div class="gcal-config">
              <div class="settings-section">
                <h3>Connection</h3>
                <div class="form-hint" style="margin-bottom:12px">Connect to Slack to import channel messages as chat notes. Create a <a href="https://api.slack.com/apps" target="_blank" style="color:var(--accent)">Slack App</a> with User Token Scopes: <code>channels:history</code>, <code>channels:read</code>, <code>groups:history</code>, <code>groups:read</code>, <code>im:history</code>, <code>im:read</code>, <code>users:read</code>.</div>

                <div style="margin-bottom:12px">
                  <span style="font-size:13px">Status: </span>
                  <span id="slack-status" style="font-size:13px;font-weight:600;color:${settings.slack_token ? 'var(--success, #22c55e)' : 'var(--text-muted)'}">${settings.slack_token ? 'Connected' : 'Not connected'}</span>
                </div>

                <div class="form-group">
                  <label class="form-label">Client ID</label>
                  <input type="text" class="form-input" id="slack-client-id" value="${escapeHtml(settings.slack_client_id || '')}" placeholder="Slack App Client ID">
                </div>

                <div class="form-group">
                  <label class="form-label">Client Secret</label>
                  <input type="password" class="form-input" id="slack-client-secret" value="${escapeHtml(settings.slack_client_secret || '')}" placeholder="Slack App Client Secret">
                </div>

                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="slack-auth-btn" ${settings.slack_token ? 'style="display:none"' : ''}>Authorize</button>
                  <button class="btn btn-danger" id="slack-disconnect-btn" ${settings.slack_token ? '' : 'style="display:none"'}>Disconnect</button>
                  <div id="slack-auth-feedback" style="font-size:13px"></div>
                </div>
                <div class="form-hint" style="margin-top:8px">Add <code id="slack-redirect-uri"></code> as a redirect URL in your Slack app's OAuth settings. Requires HTTPS — if running on localhost without HTTPS, paste the token manually below.</div>

                <details style="margin-top:12px">
                  <summary style="font-size:13px;color:var(--text-secondary);cursor:pointer">Manual token</summary>
                  <div style="margin-top:8px">
                    <div class="form-group">
                      <input type="password" class="form-input" id="slack-token" value="${escapeHtml(settings.slack_token || '')}" placeholder="xoxp-...">
                      <div class="form-hint">Paste the User OAuth Token from the app's OAuth &amp; Permissions page. Each user's token is specific to whoever installed the app.</div>
                    </div>
                    <div style="display:flex;gap:8px;align-items:center">
                      <button class="btn btn-secondary btn-sm" id="slack-test-btn">Test Connection</button>
                      <div id="slack-test-feedback" style="font-size:13px"></div>
                    </div>
                  </div>
                </details>
              </div>

              <div class="settings-section">
                <h3>Filters</h3>
                <div class="form-group">
                  <label class="toggle-switch">
                    <span>Only threads I started</span>
                    <input type="checkbox" id="slack-only-my-threads" ${settings.slack_only_my_threads === 'true' ? 'checked' : ''}>
                  </label>
                  <div class="form-hint">Skip thread replies unless the root message is yours.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Whitelist</label>
                  <div id="slack-whitelist-mount"></div>
                  <div class="form-hint">When set, only messages containing at least one keyword are imported. Leave empty to import all.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Blacklist</label>
                  <div id="slack-blacklist-mount"></div>
                  <div class="form-hint">Messages containing any keyword are skipped.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Sync From</label>
                  <input type="date" class="form-input" id="slack-sync-from" value="${escapeHtml(settings.slack_sync_from_date || '')}" style="max-width:200px">
                  <div class="form-hint">Only sync messages after this date. Changing this resets the last sync date.</div>
                </div>

                <div class="form-group">
                  <label class="form-label">Channels</label>
                  <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
                    <button class="btn btn-secondary btn-sm" id="slack-load-channels-btn">Load Channels</button>
                    <label class="toggle-switch">
                      <span>Include DMs</span>
                      <input type="checkbox" id="slack-include-dms" ${settings.slack_include_dms === 'true' ? 'checked' : ''}>
                    </label>
                    <div id="slack-channels-feedback" style="font-size:13px"></div>
                  </div>
                  <div class="sync-progress" id="slack-channels-progress">
                    <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                    <div class="sync-progress-text" id="slack-channels-progress-text"></div>
                  </div>
                  <input type="text" class="form-input" id="slack-channels-search" placeholder="Filter channels..." style="margin-bottom:8px;display:none">
                  <div id="slack-channels-list"></div>
                </div>
              </div>
            </div>

            <div class="gcal-sync">
              <div class="settings-section">
                <h3>Sync</h3>
                <div style="font-size:13px;color:var(--text-muted);margin-bottom:8px" id="slack-last-sync">
                  ${settings.slack_last_sync_date ? 'Last synced: ' + new Date(settings.slack_last_sync_date).toLocaleString() : 'Never synced'}
                </div>

                <div style="margin-bottom:8px">
                  <label class="toggle-switch">
                    <span>Auto Sync</span>
                    <input type="checkbox" id="slack-auto-sync" ${settings.slack_auto_sync === 'true' ? 'checked' : ''} ${settings.slack_token && settings.slack_channels && settings.slack_sync_from_date ? '' : 'disabled'}>
                  </label>
                  <div class="form-hint" id="slack-auto-sync-hint" ${settings.slack_token && settings.slack_channels && settings.slack_sync_from_date ? 'style="display:none"' : ''}>Set token, channels, and Sync From date to enable</div>
                </div>

                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <button class="btn btn-secondary" id="slack-sync-btn" ${settings.slack_token && settings.slack_channels && settings.slack_sync_from_date ? '' : 'disabled'}>Sync Now</button>
                  <button class="btn btn-secondary" id="slack-force-sync-btn" ${settings.slack_token && settings.slack_channels && settings.slack_sync_from_date ? '' : 'disabled'} style="opacity:0.7">Full Sync</button>
                  <div id="slack-sync-feedback" style="font-size:13px"></div>
                </div>
                <div class="sync-progress" id="slack-sync-progress">
                  <div class="sync-progress-bar"><div class="sync-progress-bar-fill"></div></div>
                  <div class="sync-progress-text" id="slack-sync-progress-text"></div>
                </div>
                <div class="form-hint" style="margin-top:8px"><strong>Sync Now</strong> fetches messages since last sync. <strong>Full Sync</strong> re-fetches everything from the "Sync From" date. Existing matching notes are overwritten, but no notes are deleted.</div>

                <h3 style="margin:16px 0 8px;font-size:14px">History</h3>
                <div class="report-log" id="slack-sync-history">Loading...</div>
              </div>
            </div>
          </div>
        </div>
      `,
      reminders: `
        <div class="settings-container">
          <div class="settings-section">
            <h3>Notification Permission</h3>
            <div class="notification-permission" id="notification-permission">
              <span id="notification-status"></span>
              <button class="btn btn-secondary" id="enable-notifications-btn" style="display:none">Enable Notifications</button>
            </div>
            <div class="form-hint" style="margin-top:8px">Notifications also need to be enabled at the OS level. On macOS, go to <strong>System Settings &rarr; Notifications</strong> and make sure your browser is allowed to send notifications.</div>
          </div>
          <div class="settings-section">
            <h3>Reminders</h3>
            <div id="reminders-list"></div>
            <div style="display:flex;gap:8px;margin-top:12px">
              <button class="btn btn-secondary" id="add-reminder-btn">Add Reminder</button>
              <button class="btn btn-secondary" id="test-notification-btn">Test Notification</button>
            </div>
          </div>
        </div>
      `,
      'danger-zone': `
        <div class="settings-container">
          <div class="settings-section danger-zone">
            <h3 style="color:var(--danger)">Clear Data (Keep Settings)</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 12px">Delete all notes, projects, project types, reports, and documents. Your settings (paths, API keys, sync config) are preserved.</p>
            <button class="btn btn-danger" id="clear-data-btn">Clear Data</button>
            <div id="clear-data-feedback" style="margin-top:8px"></div>
          </div>
          <div class="settings-section danger-zone">
            <h3 style="color:var(--danger)">Clear All Data</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 12px">Delete everything including settings. Database backups in <code>db/backups/</code> are not affected.</p>
            <button class="btn btn-danger" id="clear-all-btn">Clear All Data</button>
            <div id="clear-all-feedback" style="margin-top:8px"></div>
          </div>
          ${isMultiUser ? `
          <div class="settings-section danger-zone">
            <h3 style="color:var(--danger)">Delete Account</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0 0 12px">Permanently delete your account and all associated data. This cannot be undone.</p>
            <button class="btn btn-danger" id="delete-account-btn">Delete Account</button>
            <div id="delete-account-feedback" style="margin-top:8px"></div>
          </div>
          ` : ''}
        </div>
      `
    };

    createDetailPage(container, { headerHtml, tabs, initialTab: initialTab || 'general', hashBase: '#settings', tabContentHtml });

    // --- Account tab handlers ---
    const passwordForm = container.querySelector('#change-password-form');
    if (passwordForm) {
      const passwordFeedback = container.querySelector('#password-feedback');
      const passwordBtn = passwordForm.querySelector('button[type="submit"]');
      stabilizeBtn(passwordBtn, 'Change Password', 'Changing...');
      passwordForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const oldPassword = container.querySelector('#current-password').value;
        const newPassword = container.querySelector('#new-password').value;
        const confirmPw = container.querySelector('#confirm-password').value;

        if (newPassword !== confirmPw) {
          passwordFeedback.innerHTML = errorResultHtml('Passwords do not match');
          return;
        }

        const btn = passwordForm.querySelector('button[type="submit"]');
        btn.disabled = true;
        btn.textContent = 'Changing...';
        try {
          await changePassword(oldPassword, newPassword);
          passwordFeedback.innerHTML = '';
          showToast('Password changed');
          passwordForm.reset();
        } catch (err) {
          passwordFeedback.innerHTML = errorResultHtml(err.message);
        }
        btn.disabled = false;
        btn.textContent = 'Change Password';
      });
    }

    const usernameInput = container.querySelector('#username-input');
    const saveUsernameBtn = container.querySelector('#save-username-btn');
    let savedUsername = authMe.username;

    usernameInput.addEventListener('input', () => {
      saveUsernameBtn.style.visibility = usernameInput.value !== savedUsername ? 'visible' : 'hidden';
    });

    saveUsernameBtn.addEventListener('click', async () => {
      saveUsernameBtn.disabled = true;
      saveUsernameBtn.textContent = 'Saving...';
      try {
        const result = await changeUsername(usernameInput.value);
        savedUsername = result.username;
        showToast('Username changed');
        saveUsernameBtn.style.visibility = 'hidden';
        // Update sidebar username display
        const sidebarUser = document.querySelector('.sidebar-username');
        if (sidebarUser) sidebarUser.textContent = result.username;
      } catch (err) {
        showToast(err.message, { type: 'error' });
      }
      saveUsernameBtn.disabled = false;
      saveUsernameBtn.textContent = 'Save';
    });

    const deleteAccountBtn = container.querySelector('#delete-account-btn');
    if (deleteAccountBtn) {
      const deleteAccountFeedback = container.querySelector('#delete-account-feedback');
      deleteAccountBtn.addEventListener('click', async () => {
        const password = prompt('Enter your password to confirm account deletion:');
        if (!password) return;
        if (!await confirmModal('This will permanently delete your account and ALL your data. Are you absolutely sure?', { confirmText: 'Delete My Account', danger: true })) return;

        deleteAccountBtn.disabled = true;
        deleteAccountBtn.textContent = 'Deleting...';
        try {
          await deleteAccount(password);
          window.location.href = '/';
        } catch (err) {
          deleteAccountFeedback.innerHTML = errorResultHtml(err.message);
          deleteAccountBtn.disabled = false;
          deleteAccountBtn.textContent = 'Delete Account';
        }
      });
    }

    // Template copy buttons
    container.querySelectorAll('.template-box-copy[data-copy]').forEach(btn => {
      btn.addEventListener('click', () => {
        copyWithFeedback(btn, btn.dataset.copy, btn.textContent);
      });
    });

    const meetingNotesPathInput = container.querySelector('#meeting-notes-path');
    const chatMessagesPathInput = container.querySelector('#chat-messages-path');
    const userNameInput = container.querySelector('#user-name');

    const syncMeetingsBtn = container.querySelector('#sync-meetings-btn');
    const meetingFeedback = container.querySelector('#meeting-notes-feedback');
    const syncChatsBtn = container.querySelector('#sync-chats-btn');
    const chatFeedback = container.querySelector('#chat-messages-feedback');

    async function saveSetting(key, value) {
      await updateSettings({ [key]: value });
    }

    // --- Auto Sync Toggles ---
    const meetingAutoSync = container.querySelector('#meeting-auto-sync');
    const chatAutoSync = container.querySelector('#chat-auto-sync');
    const googleAutoSync = container.querySelector('#google-auto-sync');
    const gitlabAutoSync = container.querySelector('#gitlab-auto-sync');
    const slackAutoSync = container.querySelector('#slack-auto-sync');

    meetingAutoSync.addEventListener('change', () => saveSetting('meeting_notes_auto_sync', meetingAutoSync.checked ? 'true' : 'false'));
    chatAutoSync.addEventListener('change', () => saveSetting('chat_messages_auto_sync', chatAutoSync.checked ? 'true' : 'false'));
    googleAutoSync.addEventListener('change', () => saveSetting('google_calendar_auto_sync', googleAutoSync.checked ? 'true' : 'false'));
    gitlabAutoSync.addEventListener('change', () => saveSetting('gitlab_auto_sync', gitlabAutoSync.checked ? 'true' : 'false'));
    slackAutoSync.addEventListener('change', () => saveSetting('slack_auto_sync', slackAutoSync.checked ? 'true' : 'false'));

    function updateMeetingReadiness() {
      const ready = !!meetingNotesPathInput.value;
      syncMeetingsBtn.disabled = !ready;
      meetingAutoSync.disabled = !ready;
      container.querySelector('#meeting-auto-sync-hint').style.display = ready ? 'none' : '';
    }

    function updateChatReadiness() {
      const ready = !!chatMessagesPathInput.value;
      syncChatsBtn.disabled = !ready;
      chatAutoSync.disabled = !ready;
      container.querySelector('#chat-auto-sync-hint').style.display = ready ? 'none' : '';
    }

    meetingNotesPathInput.addEventListener('change', () => { saveSetting('meeting_notes_path', meetingNotesPathInput.value); updateMeetingReadiness(); });
    chatMessagesPathInput.addEventListener('change', () => { saveSetting('chat_messages_path', chatMessagesPathInput.value); updateChatReadiness(); });
    userNameInput.addEventListener('change', () => saveSetting('user_name', userNameInput.value));

    // --- CLI Agent + Allowed Tools ---
    const cliAgentSelect = container.querySelector('#cli-agent');
    const cliToolsMount = container.querySelector('#cli-tools-mount');
    const cliToolsHint = container.querySelector('#cli-tools-hint');

    const CLI_TOOL_SUGGESTIONS = {
      claude_code: [
        { name: 'Read', desc: 'Read files and documents' },
        { name: 'Bash', desc: 'Run shell commands' },
        { name: 'Glob', desc: 'Find files by pattern' },
        { name: 'Grep', desc: 'Search inside files' },
        { name: 'Write', desc: 'Write files' },
      ],
      gemini: [
        { name: 'Shell', desc: 'Run shell commands' },
        { name: 'ReadFile', desc: 'Read files and documents' },
        { name: 'WriteFile', desc: 'Write files' },
        { name: 'GoogleSearch', desc: 'Search the web' },
      ],
    };

    const CLI_HINTS = {
      claude_code: 'Leave empty for default permissions. Suggested tools let the agent read documents from any directory on your system.',
      gemini: 'Leave empty for default permissions. Suggested tools let the agent read documents from any directory on your system.',
    };

    function renderCliTools(agent, toolValues) {
      cliToolsMount.innerHTML = '';
      const toolsKey = `cli_${agent}_allowed_tools`;
      const tagList = renderTagList(cliToolsMount, {
        values: toolValues,
        placeholder: 'Add tool name...',
        onChange: (vals) => {
          saveSetting(toolsKey, vals.join(','));
          updateSuggestionVisibility();
        }
      });

      const suggestionsEl = document.createElement('div');
      suggestionsEl.className = 'tool-suggestions';
      cliToolsMount.appendChild(suggestionsEl);

      function updateSuggestionVisibility() {
        const current = tagList.getValues();
        suggestionsEl.innerHTML = '';
        const suggestions = CLI_TOOL_SUGGESTIONS[agent] || [];
        for (const s of suggestions) {
          if (current.includes(s.name)) continue;
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'tool-suggestion';
          chip.textContent = s.name;
          chip.title = s.desc;
          chip.addEventListener('click', () => {
            const vals = tagList.getValues();
            if (!vals.includes(s.name)) {
              vals.push(s.name);
              tagList.setValues(vals);
              saveSetting(toolsKey, vals.join(','));
              updateSuggestionVisibility();
            }
          });
          suggestionsEl.appendChild(chip);
        }
      }

      updateSuggestionVisibility();
      cliToolsHint.textContent = CLI_HINTS[agent] || CLI_HINTS.claude_code;
    }

    const currentAgent = settings.cli_agent || 'claude_code';
    const currentToolsKey = `cli_${currentAgent}_allowed_tools`;
    const currentToolValues = (settings[currentToolsKey] || '').split(',').map(s => s.trim()).filter(Boolean);
    renderCliTools(currentAgent, currentToolValues);

    cliAgentSelect.addEventListener('change', async () => {
      const agent = cliAgentSelect.value;
      await saveSetting('cli_agent', agent);
      const freshSettings = await getSettings();
      const newToolsKey = `cli_${agent}_allowed_tools`;
      const newToolValues = (freshSettings[newToolsKey] || '').split(',').map(s => s.trim()).filter(Boolean);
      renderCliTools(agent, newToolValues);
    });

    // --- CLI Status ---
    const CLI_LABELS = { claude_code: 'Claude Code', gemini: 'Gemini CLI' };
    const cliStatusMount = container.querySelector('#cli-status-mount');

    function renderCliStatusUI(status) {
      cliStatusMount.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'cli-status-list';

      for (const [key, label] of Object.entries(CLI_LABELS)) {
        const installed = status[key];
        const row = document.createElement('div');
        row.className = 'cli-status-row';

        const dot = document.createElement('span');
        dot.className = 'cli-status-dot' + (installed ? ' installed' : '');

        const name = document.createElement('span');
        name.className = 'cli-status-label';
        name.textContent = label;

        const state = document.createElement('span');
        state.className = 'cli-status-state' + (installed ? ' installed' : '');
        state.textContent = installed ? 'Installed' : 'Not installed';

        row.append(dot, name, state);

        if (!installed) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-secondary btn-sm';
          btn.textContent = 'Install';
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.textContent = 'Opening terminal...';
            try {
              await installCli(key);
              btn.textContent = 'Check terminal window';
            } catch (err) {
              btn.textContent = 'Failed';
            }
          });
          row.appendChild(btn);
        }

        wrap.appendChild(row);
      }

      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'cli-status-refresh';
      refresh.textContent = 'Refresh status';
      refresh.addEventListener('click', async () => {
        refresh.textContent = 'Checking...';
        try {
          const fresh = await getCliStatus();
          renderCliStatusUI(fresh);
        } catch (_) {
          refresh.textContent = 'Refresh failed';
        }
      });
      wrap.appendChild(refresh);

      cliStatusMount.appendChild(wrap);
    }

    renderCliStatusUI(cliStatus);

    // --- Google Calendar ---
    const googleClientIdInput = container.querySelector('#google-client-id');
    const googleClientSecretInput = container.querySelector('#google-client-secret');
    const googleCalendarIdInput = container.querySelector('#google-calendar-id');
    const googleSyncFromInput = container.querySelector('#google-sync-from');

    const googleMinAttendeesInput = container.querySelector('#google-min-attendees');
    const googleAuthBtn = container.querySelector('#google-auth-btn');
    const googleDisconnectBtn = container.querySelector('#google-disconnect-btn');
    const googleSyncBtn = container.querySelector('#google-sync-btn');
    const googleForceSyncBtn = container.querySelector('#google-force-sync-btn');
    const googleSyncFeedback = container.querySelector('#google-sync-feedback');
    const googleStatusEl = container.querySelector('#google-status');
    const googleLastSyncEl = container.querySelector('#google-last-sync');

    const googleEmailDomainInput = container.querySelector('#google-email-domain');

    let googleConnected = isConnected;

    function updateGoogleReadiness() {
      const ready = googleConnected && !!googleSyncFromInput.value;
      googleSyncBtn.disabled = !ready;
      googleForceSyncBtn.disabled = !ready;
      googleAutoSync.disabled = !ready;
      container.querySelector('#google-auto-sync-hint').style.display = ready ? 'none' : '';
    }

    googleClientIdInput.addEventListener('change', () => saveSetting('google_client_id', googleClientIdInput.value));
    googleClientSecretInput.addEventListener('change', () => saveSetting('google_client_secret', googleClientSecretInput.value));
    googleCalendarIdInput.addEventListener('change', () => saveSetting('google_calendar_id', googleCalendarIdInput.value));
    googleSyncFromInput.addEventListener('change', async () => {
      await updateSettings({ google_sync_from_date: googleSyncFromInput.value, google_last_sync_date: '' });
      googleLastSyncEl.textContent = 'Never synced';
      updateGoogleReadiness();
    });
    googleEmailDomainInput.addEventListener('change', () => saveSetting('google_email_domain', googleEmailDomainInput.value));

    renderTagList(container.querySelector('#google-whitelist-mount'), {
      values: (settings.google_whitelist || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add whitelist keyword...',
      onChange: (vals) => saveSetting('google_whitelist', vals.join(','))
    });

    renderTagList(container.querySelector('#google-blacklist-mount'), {
      values: (settings.google_blacklist || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add blacklist keyword...',
      onChange: (vals) => saveSetting('google_blacklist', vals.join(','))
    });

    renderTagList(container.querySelector('#google-vacation-filter-mount'), {
      values: (settings.google_vacation_filter || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add vacation keyword...',
      onChange: (vals) => saveSetting('google_vacation_filter', vals.join(','))
    });

    renderTagList(container.querySelector('#google-sick-leave-filter-mount'), {
      values: (settings.google_sick_leave_filter || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add sick leave keyword...',
      onChange: (vals) => saveSetting('google_sick_leave_filter', vals.join(','))
    });

    googleMinAttendeesInput.addEventListener('change', () => saveSetting('google_min_attendees', googleMinAttendeesInput.checked ? 'true' : 'false'));

    googleAuthBtn.addEventListener('click', async () => {
      try {
        const { url } = await getGoogleAuthUrl();
        window.open(url, '_blank');
      } catch (err) {
        googleSyncFeedback.innerHTML = errorResultHtml(err.message);
      }
    });

    googleDisconnectBtn.addEventListener('click', async () => {
      try {
        await disconnectGoogle();
        googleConnected = false;
        googleStatusEl.textContent = 'Not connected';
        googleStatusEl.style.color = 'var(--text-muted)';
        googleAuthBtn.style.display = '';
        googleDisconnectBtn.style.display = 'none';
        googleSyncBtn.disabled = true;
        googleForceSyncBtn.disabled = true;
        googleLastSyncEl.textContent = 'Never synced';
        updateGoogleReadiness();
      } catch (err) {
        googleSyncFeedback.innerHTML = errorResultHtml(err.message);
      }
    });

    const syncProgress = container.querySelector('#google-sync-progress');
    const syncProgressText = container.querySelector('#google-sync-progress-text');

    async function runSync(force) {
      googleSyncBtn.disabled = true;
      googleForceSyncBtn.disabled = true;
      const btn = force ? googleForceSyncBtn : googleSyncBtn;
      const origText = btn.textContent;
      btn.textContent = 'Syncing...';
      googleSyncFeedback.innerHTML = '';
      syncProgress.classList.add('active');
      syncProgress.classList.remove('done');
      syncProgressText.textContent = 'Starting sync...';
      try {
        const result = await syncGoogleCalendar(force ? { force: true } : {}, (progress) => {
          syncProgressText.textContent = progress.message;
        });
        syncProgress.classList.add('done');
        syncProgressText.textContent = 'Done!';
        googleSyncFeedback.innerHTML = '';
        showToast(formatSyncResult(result));
        googleLastSyncEl.textContent = 'Last synced: ' + new Date().toLocaleString();
        setTimeout(() => { syncProgress.classList.remove('active', 'done'); }, 2000);
      } catch (err) {
        googleSyncFeedback.innerHTML = errorResultHtml('Sync failed: ' + err.message);
        syncProgress.classList.remove('active', 'done');
      }
      loadSyncHistory('gcal', gcalHistoryEl);
      updateGoogleReadiness();
      btn.textContent = origText;
    }

    googleSyncBtn.addEventListener('click', () => runSync(false));
    googleForceSyncBtn.addEventListener('click', () => runSync(true));

    // --- Sync History ---
    const gcalHistoryEl = container.querySelector('#gcal-sync-history');
    const gitlabHistoryEl = container.querySelector('#gitlab-sync-history');
    const slackHistoryEl = container.querySelector('#slack-sync-history');

    async function loadSyncHistory(type, el) {
      try {
        const entries = await getSyncHistory(type);
        el.innerHTML = formatSyncLog(entries);
      } catch (_) {
        el.textContent = 'Failed to load history';
      }
    }

    loadSyncHistory('gcal', gcalHistoryEl);
    loadSyncHistory('gitlab', gitlabHistoryEl);
    loadSyncHistory('slack', slackHistoryEl);

    // --- GitLab ---
    const gitlabUrlInput = container.querySelector('#gitlab-url');
    const gitlabTokenInput = container.querySelector('#gitlab-token');
    const gitlabUsernameInput = container.querySelector('#gitlab-username');
    const gitlabTargetBranchInput = container.querySelector('#gitlab-target-branch');
    const gitlabSyncFromInput = container.querySelector('#gitlab-sync-from');
    const gitlabTestBtn = container.querySelector('#gitlab-test-btn');
    const gitlabTestFeedback = container.querySelector('#gitlab-test-feedback');
    const gitlabSyncBtn = container.querySelector('#gitlab-sync-btn');
    const gitlabForceSyncBtn = container.querySelector('#gitlab-force-sync-btn');
    const gitlabSyncFeedback = container.querySelector('#gitlab-sync-feedback');
    const gitlabLastSyncEl = container.querySelector('#gitlab-last-sync');
    const gitlabSyncProgressEl = container.querySelector('#gitlab-sync-progress');
    const gitlabSyncProgressText = container.querySelector('#gitlab-sync-progress-text');

    function updateGitlabReadiness() {
      const ready = !!gitlabUrlInput.value && !!gitlabTokenInput.value && !!gitlabUsernameInput.value && !!gitlabSyncFromInput.value;
      gitlabSyncBtn.disabled = !ready;
      gitlabForceSyncBtn.disabled = !ready;
      gitlabAutoSync.disabled = !ready;
      container.querySelector('#gitlab-auto-sync-hint').style.display = ready ? 'none' : '';
    }

    gitlabUrlInput.addEventListener('change', () => { saveSetting('gitlab_url', gitlabUrlInput.value); updateGitlabReadiness(); });
    gitlabTokenInput.addEventListener('change', () => { saveSetting('gitlab_token', gitlabTokenInput.value); updateGitlabReadiness(); });
    gitlabUsernameInput.addEventListener('change', () => { saveSetting('gitlab_username', gitlabUsernameInput.value); updateGitlabReadiness(); });
    renderTagList(container.querySelector('#gitlab-projects-mount'), {
      values: (settings.gitlab_projects || '').split(',').filter(Boolean),
      placeholder: 'Add project path...',
      emptyText: 'All accessible projects',
      onChange: (vals) => saveSetting('gitlab_projects', vals.join(','))
    });
    gitlabTargetBranchInput.addEventListener('change', () => saveSetting('gitlab_target_branch', gitlabTargetBranchInput.value));
    const gitlabUserRoleSelect = container.querySelector('#gitlab-user-role');
    gitlabUserRoleSelect.addEventListener('change', () => {
      saveSetting('gitlab_user_role', gitlabUserRoleSelect.value);
      const hint = container.querySelector('#gitlab-username-hint');
      hint.textContent = `Your GitLab username without the @ (e.g. "JohnDoe" not "@JohnDoe"). Only merge requests where this user is ${gitlabUserRoleSelect.value === 'author' ? 'the author' : 'an assignee'} will be synced.`;
    });
    container.querySelector('#gitlab-date-field').addEventListener('change', (e) => saveSetting('gitlab_date_field', e.target.value));
    gitlabSyncFromInput.addEventListener('change', async () => {
      await updateSettings({ gitlab_sync_from_date: gitlabSyncFromInput.value, gitlab_last_sync_date: '' });
      gitlabLastSyncEl.textContent = 'Never synced';
      updateGitlabReadiness();
    });

    gitlabTestBtn.addEventListener('click', async () => {
      gitlabTestBtn.disabled = true;
      gitlabTestBtn.textContent = 'Testing...';
      gitlabTestFeedback.innerHTML = '';
      try {
        const result = await testGitlabConnection();
        gitlabTestFeedback.innerHTML = '';
        showToast(`Connected as ${result.name} (@${result.username})`);
      } catch (err) {
        gitlabTestFeedback.innerHTML = errorResultHtml(err.message);
      }
      gitlabTestBtn.disabled = false;
      gitlabTestBtn.textContent = 'Test Connection';
    });

    async function runGitlabSync(force) {
      gitlabSyncBtn.disabled = true;
      gitlabForceSyncBtn.disabled = true;
      const btn = force ? gitlabForceSyncBtn : gitlabSyncBtn;
      const origText = btn.textContent;
      btn.textContent = 'Syncing...';
      gitlabSyncFeedback.innerHTML = '';
      gitlabSyncProgressEl.classList.add('active');
      gitlabSyncProgressEl.classList.remove('done');
      gitlabSyncProgressText.textContent = 'Starting sync...';
      try {
        const result = await syncGitlab(force ? { force: true } : {}, (progress) => {
          gitlabSyncProgressText.textContent = progress.message;
        });
        gitlabSyncProgressEl.classList.add('done');
        gitlabSyncProgressText.textContent = 'Done!';
        gitlabSyncFeedback.innerHTML = '';
        showToast(formatSyncResult(result));
        gitlabLastSyncEl.textContent = 'Last synced: ' + new Date().toLocaleString();
        setTimeout(() => { gitlabSyncProgressEl.classList.remove('active', 'done'); }, 2000);
      } catch (err) {
        gitlabSyncFeedback.innerHTML = errorResultHtml('Sync failed: ' + err.message);
        gitlabSyncProgressEl.classList.remove('active', 'done');
      }
      loadSyncHistory('gitlab', gitlabHistoryEl);
      updateGitlabReadiness();
      btn.textContent = origText;
    }

    gitlabSyncBtn.addEventListener('click', () => runGitlabSync(false));
    gitlabForceSyncBtn.addEventListener('click', () => runGitlabSync(true));

    // --- Slack ---
    const slackTokenInput = container.querySelector('#slack-token');
    const slackClientIdInput = container.querySelector('#slack-client-id');
    const slackClientSecretInput = container.querySelector('#slack-client-secret');
    const slackAuthBtn = container.querySelector('#slack-auth-btn');
    const slackDisconnectBtn = container.querySelector('#slack-disconnect-btn');
    const slackAuthFeedback = container.querySelector('#slack-auth-feedback');
    const slackStatusEl = container.querySelector('#slack-status');
    const slackRedirectUriEl = container.querySelector('#slack-redirect-uri');
    const slackSyncFromInput = container.querySelector('#slack-sync-from');
    const slackTestBtn = container.querySelector('#slack-test-btn');
    const slackTestFeedback = container.querySelector('#slack-test-feedback');
    const slackSyncBtn = container.querySelector('#slack-sync-btn');
    const slackForceSyncBtn = container.querySelector('#slack-force-sync-btn');
    const slackSyncFeedback = container.querySelector('#slack-sync-feedback');
    const slackLastSyncEl = container.querySelector('#slack-last-sync');
    const slackSyncProgressEl = container.querySelector('#slack-sync-progress');
    const slackSyncProgressText = container.querySelector('#slack-sync-progress-text');
    const slackLoadChannelsBtn = container.querySelector('#slack-load-channels-btn');
    const slackChannelsFeedback = container.querySelector('#slack-channels-feedback');
    const slackChannelsProgressEl = container.querySelector('#slack-channels-progress');
    const slackChannelsProgressText = container.querySelector('#slack-channels-progress-text');
    const slackChannelsList = container.querySelector('#slack-channels-list');
    const slackChannelsSearch = container.querySelector('#slack-channels-search');
    const slackIncludeDms = container.querySelector('#slack-include-dms');
    const slackOnlyMyThreads = container.querySelector('#slack-only-my-threads');

    let slackConnected = !!settings.slack_token;
    let slackSelectedChannels = (settings.slack_channels || '').split(',').filter(Boolean);
    let slackChannelNames = {};
    try { slackChannelNames = JSON.parse(settings.slack_channel_names || '{}'); } catch (_) {}
    let slackLoadedChannels = null;

    // Populate redirect URI hint (HTTPS port for OAuth)
    const httpsPort = 3443;
    slackRedirectUriEl.textContent = `https://${window.location.hostname}:${httpsPort}/api/slack/callback`;

    // Handle OAuth return
    if (window.location.hash.includes('slack=connected')) {
      slackConnected = true;
      slackStatusEl.textContent = 'Connected';
      slackStatusEl.style.color = 'var(--success, #22c55e)';
      slackAuthBtn.style.display = 'none';
      slackDisconnectBtn.style.display = '';
      showToast('Slack connected successfully');
      window.location.hash = '#settings/slack';
    }

    // Client ID / Client Secret save
    slackClientIdInput.addEventListener('change', () => saveSetting('slack_client_id', slackClientIdInput.value));
    slackClientSecretInput.addEventListener('change', () => saveSetting('slack_client_secret', slackClientSecretInput.value));

    // Authorize via OAuth
    slackAuthBtn.addEventListener('click', async () => {
      slackAuthFeedback.innerHTML = '';
      if (!slackClientIdInput.value || !slackClientSecretInput.value) {
        slackAuthFeedback.innerHTML = errorResultHtml('Enter Client ID and Client Secret first');
        return;
      }
      try {
        const { url } = await getSlackAuthUrl();
        window.open(url, '_blank');
      } catch (err) {
        slackAuthFeedback.innerHTML = errorResultHtml(err.message);
      }
    });

    // Disconnect OAuth
    slackDisconnectBtn.addEventListener('click', async () => {
      try {
        await disconnectSlack();
        slackConnected = false;
        slackTokenInput.value = '';
        slackStatusEl.textContent = 'Not connected';
        slackStatusEl.style.color = 'var(--text-muted)';
        slackAuthBtn.style.display = '';
        slackDisconnectBtn.style.display = 'none';
        updateSlackReadiness();
        showToast('Slack disconnected');
      } catch (err) {
        slackAuthFeedback.innerHTML = errorResultHtml(err.message);
      }
    });

    function updateSlackReadiness() {
      const hasToken = slackConnected || !!slackTokenInput.value;
      const ready = hasToken && slackSelectedChannels.length > 0 && !!slackSyncFromInput.value;
      slackSyncBtn.disabled = !ready;
      slackForceSyncBtn.disabled = !ready;
      slackAutoSync.disabled = !ready;
      container.querySelector('#slack-auto-sync-hint').style.display = ready ? 'none' : '';
    }

    slackTokenInput.addEventListener('change', () => {
      saveSetting('slack_token', slackTokenInput.value);
      slackConnected = !!slackTokenInput.value;
      slackStatusEl.textContent = slackConnected ? 'Connected' : 'Not connected';
      slackStatusEl.style.color = slackConnected ? 'var(--success, #22c55e)' : 'var(--text-muted)';
      slackAuthBtn.style.display = slackConnected ? 'none' : '';
      slackDisconnectBtn.style.display = slackConnected ? '' : 'none';
      updateSlackReadiness();
    });
    slackOnlyMyThreads.addEventListener('change', () => saveSetting('slack_only_my_threads', slackOnlyMyThreads.checked ? 'true' : 'false'));
    renderTagList(container.querySelector('#slack-whitelist-mount'), {
      values: (settings.slack_whitelist || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add whitelist keyword...',
      onChange: (vals) => saveSetting('slack_whitelist', vals.join(','))
    });
    renderTagList(container.querySelector('#slack-blacklist-mount'), {
      values: (settings.slack_blacklist || '').split(',').map(s => s.trim()).filter(Boolean),
      placeholder: 'Add blacklist keyword...',
      onChange: (vals) => saveSetting('slack_blacklist', vals.join(','))
    });
    slackSyncFromInput.addEventListener('change', async () => {
      await updateSettings({ slack_sync_from_date: slackSyncFromInput.value, slack_last_sync_date: '' });
      slackLastSyncEl.textContent = 'Never synced';
      updateSlackReadiness();
    });

    function saveSlackChannels() {
      saveSetting('slack_channels', slackSelectedChannels.join(','));
      saveSetting('slack_channel_names', JSON.stringify(slackChannelNames));
    }

    function buildChannelRow(id, name, checked, { onToggle, removed } = {}) {
      const row = document.createElement('label');
      row.className = 'toggle-switch';
      row.style.cssText = 'justify-content:space-between;width:100%';
      const nameWrap = document.createElement('span');
      nameWrap.style.cssText = 'display:flex;flex-direction:column;min-width:0';
      const nameSpan = document.createElement('span');
      nameSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      nameSpan.textContent = name || id;
      if (removed) {
        nameSpan.style.color = 'var(--danger)';
        nameSpan.textContent += ' (not found in Slack)';
      }
      const idSpan = document.createElement('span');
      idSpan.style.cssText = 'font-size:11px;color:var(--text-muted);font-family:var(--font-mono)';
      idSpan.textContent = id;
      nameWrap.append(nameSpan, idSpan);
      if (removed) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn btn-danger btn-sm';
        removeBtn.textContent = 'Remove';
        removeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          slackSelectedChannels = slackSelectedChannels.filter(i => i !== id);
          delete slackChannelNames[id];
          saveSlackChannels();
          updateSlackReadiness();
          renderSlackChannels();
        });
        row.append(nameWrap, removeBtn);
      } else {
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', onToggle);
        row.append(nameWrap, cb);
      }
      return row;
    }

    function renderSlackChannels() {
      slackChannelsList.innerHTML = '';
      const filter = slackChannelsSearch.value.trim().toLowerCase();

      // Determine removed channels (selected but no longer in Slack)
      const loadedIds = slackLoadedChannels ? new Set(slackLoadedChannels.map(ch => ch.id)) : null;
      const removedIds = loadedIds
        ? slackSelectedChannels.filter(id => !loadedIds.has(id))
        : [];

      function onToggle(id, name) {
        return () => {
          const isNowActive = !slackSelectedChannels.includes(id);
          if (isNowActive) {
            slackSelectedChannels.push(id);
            slackChannelNames[id] = name;
          } else {
            slackSelectedChannels = slackSelectedChannels.filter(i => i !== id);
            delete slackChannelNames[id];
          }
          saveSlackChannels();
          updateSlackReadiness();
          renderSlackChannels();
        };
      }

      // Selected channels (always shown)
      const activeIds = slackSelectedChannels.filter(id => !removedIds.includes(id));
      if (activeIds.length > 0 || removedIds.length > 0) {
        const activeLabel = document.createElement('div');
        activeLabel.style.cssText = 'font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:4px';
        activeLabel.textContent = `Selected (${slackSelectedChannels.length})`;
        slackChannelsList.appendChild(activeLabel);
        const activeWrap = document.createElement('div');
        activeWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;max-height:200px;overflow-y:auto;margin-bottom:12px';
        for (const id of activeIds) {
          const ch = slackLoadedChannels && slackLoadedChannels.find(c => c.id === id);
          const name = ch ? ch.name + (ch.is_private && !ch.is_im ? ' (private)' : '') : slackChannelNames[id];
          activeWrap.appendChild(buildChannelRow(id, name, true, { onToggle: onToggle(id, name) }));
        }
        for (const id of removedIds) {
          activeWrap.appendChild(buildChannelRow(id, slackChannelNames[id], true, { removed: true }));
        }
        slackChannelsList.appendChild(activeWrap);
      }

      // Available channels (only after loading from Slack)
      if (slackLoadedChannels) {
        const inactive = slackLoadedChannels.filter(ch => !slackSelectedChannels.includes(ch.id));
        const filtered = filter
          ? inactive.filter(ch => ch.name.toLowerCase().includes(filter) || ch.id.toLowerCase().includes(filter))
          : inactive;

        const inactiveLabel = document.createElement('div');
        inactiveLabel.style.cssText = 'font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:4px';
        inactiveLabel.textContent = `Available (${filtered.length}${filter ? ' filtered' : ''})`;
        slackChannelsList.appendChild(inactiveLabel);

        if (filtered.length === 0) {
          const hint = document.createElement('div');
          hint.className = 'form-hint';
          hint.textContent = filter ? 'No channels match the filter.' : 'No more channels available.';
          slackChannelsList.appendChild(hint);
        } else {
          const inactiveWrap = document.createElement('div');
          inactiveWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;max-height:300px;overflow-y:auto';
          for (const ch of filtered) {
            const name = ch.name + (ch.is_private && !ch.is_im ? ' (private)' : '');
            inactiveWrap.appendChild(buildChannelRow(ch.id, name, false, { onToggle: onToggle(ch.id, name) }));
          }
          slackChannelsList.appendChild(inactiveWrap);
        }
      }
    }

    slackChannelsSearch.addEventListener('input', debounce(() => {
      renderSlackChannels();
    }));

    async function loadSlackChannels() {
      slackLoadChannelsBtn.disabled = true;
      slackLoadChannelsBtn.textContent = 'Loading...';
      slackChannelsFeedback.innerHTML = '';
      slackChannelsProgressEl.classList.add('active');
      slackChannelsProgressEl.classList.remove('done');
      slackChannelsProgressText.textContent = 'Starting...';
      try {
        const channels = await loadSlackChannelsApi({ includeDms: slackIncludeDms.checked }, (progress) => {
          slackChannelsProgressText.textContent = progress.message || 'Loading...';
        });
        slackLoadedChannels = channels;
        // Update saved channel names
        for (const ch of channels) {
          if (slackSelectedChannels.includes(ch.id)) {
            slackChannelNames[ch.id] = ch.name + (ch.is_private && !ch.is_im ? ' (private)' : '');
          }
        }
        saveSetting('slack_channel_names', JSON.stringify(slackChannelNames));
        slackChannelsSearch.style.display = '';
        slackChannelsProgressEl.classList.add('done');
        renderSlackChannels();
      } catch (err) {
        slackChannelsFeedback.innerHTML = errorResultHtml(err.message);
      }
      setTimeout(() => { slackChannelsProgressEl.classList.remove('active', 'done'); }, 2000);
      slackLoadChannelsBtn.disabled = false;
      slackLoadChannelsBtn.textContent = 'Load Channels';
    }

    slackLoadChannelsBtn.addEventListener('click', loadSlackChannels);
    slackIncludeDms.addEventListener('change', () => {
      saveSetting('slack_include_dms', slackIncludeDms.checked ? 'true' : 'false');
      if (slackLoadedChannels) loadSlackChannels();
    });

    // Render selected channels on page load
    renderSlackChannels();

    slackTestBtn.addEventListener('click', async () => {
      slackTestBtn.disabled = true;
      slackTestBtn.textContent = 'Testing...';
      slackTestFeedback.innerHTML = '';
      try {
        const result = await testSlackConnection();
        slackTestFeedback.innerHTML = '';
        showToast(`Connected as ${result.user} (${result.team})`);
      } catch (err) {
        slackTestFeedback.innerHTML = errorResultHtml(err.message);
      }
      slackTestBtn.disabled = false;
      slackTestBtn.textContent = 'Test Connection';
    });

    async function runSlackSync(force) {
      slackSyncBtn.disabled = true;
      slackForceSyncBtn.disabled = true;
      const btn = force ? slackForceSyncBtn : slackSyncBtn;
      const origText = btn.textContent;
      btn.textContent = 'Syncing...';
      slackSyncFeedback.innerHTML = '';
      slackSyncProgressEl.classList.add('active');
      slackSyncProgressEl.classList.remove('done');
      slackSyncProgressText.textContent = 'Starting sync...';
      try {
        const result = await syncSlack(force ? { force: true } : {}, (progress) => {
          slackSyncProgressText.textContent = progress.message;
        });
        slackSyncProgressEl.classList.add('done');
        slackSyncProgressText.textContent = 'Done!';
        slackSyncFeedback.innerHTML = '';
        showToast(formatSyncResult(result));
        slackLastSyncEl.textContent = 'Last synced: ' + new Date().toLocaleString();
        setTimeout(() => { slackSyncProgressEl.classList.remove('active', 'done'); }, 2000);
      } catch (err) {
        slackSyncFeedback.innerHTML = errorResultHtml('Sync failed: ' + err.message);
        slackSyncProgressEl.classList.remove('active', 'done');
      }
      loadSyncHistory('slack', slackHistoryEl);
      updateSlackReadiness();
      btn.textContent = origText;
    }

    slackSyncBtn.addEventListener('click', () => runSlackSync(false));
    slackForceSyncBtn.addEventListener('click', () => runSlackSync(true));

    // Meeting notes sync
    const meetingSyncProgress = container.querySelector('#meeting-sync-progress');
    const meetingSyncProgressText = container.querySelector('#meeting-sync-progress-text');

    syncMeetingsBtn.addEventListener('click', async () => {
      syncMeetingsBtn.disabled = true;
      syncMeetingsBtn.textContent = 'Syncing...';
      meetingFeedback.innerHTML = '';
      meetingSyncProgress.classList.add('active');
      meetingSyncProgress.classList.remove('done');
      meetingSyncProgressText.textContent = 'Starting sync...';
      try {
        const result = await importMeetingNotes((progress) => {
          meetingSyncProgressText.textContent = progress.message;
        });
        meetingSyncProgress.classList.add('done');
        meetingSyncProgressText.textContent = 'Done!';
        meetingFeedback.innerHTML = '';
        showToast(formatSyncResult(result));
        setTimeout(() => { meetingSyncProgress.classList.remove('active', 'done'); }, 2000);
      } catch (err) {
        meetingFeedback.innerHTML = errorResultHtml('Sync failed: ' + err.message);
        meetingSyncProgress.classList.remove('active', 'done');
      }
      syncMeetingsBtn.disabled = false;
      syncMeetingsBtn.textContent = 'Full Sync';
    });

    // Chat messages sync
    const chatSyncProgress = container.querySelector('#chat-sync-progress');
    const chatSyncProgressText = container.querySelector('#chat-sync-progress-text');

    syncChatsBtn.addEventListener('click', async () => {
      syncChatsBtn.disabled = true;
      syncChatsBtn.textContent = 'Syncing...';
      chatFeedback.innerHTML = '';
      chatSyncProgress.classList.add('active');
      chatSyncProgress.classList.remove('done');
      chatSyncProgressText.textContent = 'Starting sync...';
      try {
        const result = await importChatMessages((progress) => {
          chatSyncProgressText.textContent = progress.message;
        });
        chatSyncProgress.classList.add('done');
        chatSyncProgressText.textContent = 'Done!';
        chatFeedback.innerHTML = '';
        showToast(formatSyncResult(result));
        setTimeout(() => { chatSyncProgress.classList.remove('active', 'done'); }, 2000);
      } catch (err) {
        chatFeedback.innerHTML = errorResultHtml('Sync failed: ' + err.message);
        chatSyncProgress.classList.remove('active', 'done');
      }
      syncChatsBtn.disabled = false;
      syncChatsBtn.textContent = 'Full Sync';
    });

    // Sync status
    const syncStatusEl = container.querySelector('#sync-status');

    function formatTimeUntil(ms) {
      if (ms <= 0) return 'any moment';
      const hours = Math.floor(ms / 3600000);
      const minutes = Math.floor((ms % 3600000) / 60000);
      if (hours > 0) return `${hours}h ${minutes}m`;
      return `${minutes}m`;
    }

    function formatTimeAgo(ts) {
      const ago = Date.now() - ts;
      const minutes = Math.floor(ago / 60000);
      if (minutes < 1) return 'just now';
      if (minutes < 60) return `${minutes}m ago`;
      const hours = Math.floor(minutes / 60);
      return `${hours}h ${minutes % 60}m ago`;
    }

    async function updateSyncStatus() {
      try {
        const { lastSyncAt, nextSyncAt } = await getSyncStatus();
        if (!lastSyncAt) {
          syncStatusEl.textContent = 'No sync has run yet.';
          return;
        }
        const lastStr = formatTimeAgo(lastSyncAt);
        const nextStr = formatTimeUntil(nextSyncAt - Date.now());
        syncStatusEl.textContent = `Last sync: ${lastStr} · Next sync: in ${nextStr}`;
      } catch (_) {
        syncStatusEl.textContent = '';
      }
    }

    updateSyncStatus();
    const syncStatusInterval = setInterval(updateSyncStatus, 60000);

    // Clean up interval when navigating away
    const observer = new MutationObserver(() => {
      if (!document.body.contains(container)) {
        clearInterval(syncStatusInterval);
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // Backup status
    const backupStatusEl = container.querySelector('#backup-status');
    async function updateBackupStatus() {
      try {
        const { lastBackup } = await getBackupStatus();
        if (lastBackup) {
          const d = new Date(lastBackup.mtime);
          const ts = d.getFullYear() + '-' +
            String(d.getMonth() + 1).padStart(2, '0') + '-' +
            String(d.getDate()).padStart(2, '0') + ' ' +
            String(d.getHours()).padStart(2, '0') + ':' +
            String(d.getMinutes()).padStart(2, '0');
          backupStatusEl.textContent = `Last backup: ${ts}`;
        } else {
          backupStatusEl.textContent = 'No backups yet';
        }
      } catch (_) {
        backupStatusEl.textContent = '';
      }
    }
    updateBackupStatus();

    // --- Reminders tab ---
    const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    function timeOptions() {
      const opts = [];
      for (let h = 0; h < 24; h++) {
        for (let m = 0; m < 60; m += 5) {
          const val = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
          opts.push(val);
        }
      }
      return opts;
    }

    function renderReminderCard(reminder, listEl) {
      const card = document.createElement('div');
      card.className = 'reminder-card';
      card.dataset.id = reminder.id;

      const debouncedSave = debounce(async (field, value) => {
        await updateReminder(reminder.id, { [field]: value });
        refreshReminders();
      }, 400);

      // Header row: toggle + label + delete
      const header = document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;gap:8px';

      const toggle = document.createElement('label');
      toggle.className = 'toggle-switch';
      toggle.innerHTML = `<input type="checkbox" ${reminder.enabled ? 'checked' : ''}>`;
      toggle.querySelector('input').addEventListener('change', async (e) => {
        await updateReminder(reminder.id, { enabled: e.target.checked });
        refreshReminders();
      });

      const labelInput = document.createElement('input');
      labelInput.type = 'text';
      labelInput.className = 'form-input';
      labelInput.placeholder = 'Reminder message...';
      labelInput.value = reminder.label || '';
      labelInput.style.cssText = 'flex:1';
      labelInput.addEventListener('input', () => debouncedSave('label', labelInput.value));

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'btn btn-danger btn-sm';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', async () => {
        await deleteReminder(reminder.id);
        card.remove();
        refreshReminders();
      });

      header.append(toggle, labelInput, deleteBtn);

      // Days row
      const daysRow = document.createElement('div');
      daysRow.className = 'reminder-days';
      const activeDays = (reminder.days || '').split(',').map(Number);
      DAY_NAMES.forEach((name, i) => {
        const label = document.createElement('label');
        label.className = 'reminder-day-label' + (activeDays.includes(i) ? ' active' : '');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = activeDays.includes(i);
        cb.style.display = 'none';
        cb.addEventListener('change', async () => {
          label.classList.toggle('active', cb.checked);
          const checked = [...daysRow.querySelectorAll('input')];
          const days = checked.filter(c => c.checked).map((_, idx) => {
            // Find index from the order of checkboxes
            return checked.indexOf(checked.filter(c => c.checked)[idx]);
          });
          const dayValues = checked.map((c, idx) => c.checked ? idx : -1).filter(d => d >= 0);
          await updateReminder(reminder.id, { days: dayValues.join(',') });
          refreshReminders();
        });
        label.append(cb, document.createTextNode(name));
        daysRow.appendChild(label);
      });

      // Times section
      const timesSection = document.createElement('div');
      timesSection.className = 'reminder-times';
      const currentTimes = (reminder.times || '09:00').split(',').map(t => t.trim());

      function rebuildTimes() {
        const allSelects = timesSection.querySelectorAll('select');
        const vals = [...allSelects].map(s => s.value);
        return vals.filter(Boolean).join(',');
      }

      function addTimeRow(value) {
        const row = document.createElement('div');
        row.className = 'reminder-time-row';

        const select = document.createElement('select');
        select.className = 'form-select';
        for (const t of timeOptions()) {
          const opt = document.createElement('option');
          opt.value = t;
          opt.textContent = t;
          if (t === value) opt.selected = true;
          select.appendChild(opt);
        }
        select.addEventListener('change', async () => {
          await updateReminder(reminder.id, { times: rebuildTimes() });
          refreshReminders();
        });

        const removeBtn = document.createElement('button');
        removeBtn.className = 'btn btn-secondary btn-sm';
        removeBtn.textContent = 'Remove';
        removeBtn.addEventListener('click', async () => {
          row.remove();
          const remaining = rebuildTimes();
          if (remaining) {
            await updateReminder(reminder.id, { times: remaining });
            refreshReminders();
          }
        });

        row.append(select, removeBtn);
        timesSection.appendChild(row);
      }

      currentTimes.forEach(t => addTimeRow(t));

      const addTimeBtn = document.createElement('button');
      addTimeBtn.className = 'btn btn-secondary btn-sm';
      addTimeBtn.textContent = 'Add time';
      addTimeBtn.style.cssText = 'margin-top:4px;align-self:flex-start';
      addTimeBtn.addEventListener('click', async () => {
        addTimeRow('09:00');
        await updateReminder(reminder.id, { times: rebuildTimes() });
        refreshReminders();
      });

      card.append(header, daysRow, timesSection, addTimeBtn);
      listEl.appendChild(card);
    }

    async function loadReminders() {
      const listEl = container.querySelector('#reminders-list');
      if (!listEl) return;
      listEl.innerHTML = '';
      try {
        const reminders = await getReminders();
        if (reminders.length === 0) {
          listEl.innerHTML = '<p style="font-size:13px;color:var(--text-muted)">No reminders yet. Click "Add Reminder" to create one.</p>';
        } else {
          reminders.forEach(r => renderReminderCard(r, listEl));
        }
      } catch (err) {
        listEl.innerHTML = errorResultHtml(err.message);
      }
    }

    // Notification permission status
    function updatePermissionStatus() {
      const statusEl = container.querySelector('#notification-status');
      const enableBtn = container.querySelector('#enable-notifications-btn');
      if (!statusEl) return;

      if (!('Notification' in window)) {
        statusEl.textContent = 'Notifications are not supported in this browser.';
        statusEl.style.color = 'var(--text-muted)';
        return;
      }

      const perm = Notification.permission;
      if (perm === 'granted') {
        statusEl.textContent = 'Notifications are enabled.';
        statusEl.style.color = 'var(--success)';
        enableBtn.style.display = 'none';
      } else if (perm === 'denied') {
        statusEl.textContent = 'Notifications are blocked. Please enable them in your browser settings for this site.';
        statusEl.style.color = 'var(--danger)';
        enableBtn.style.display = 'none';
      } else {
        statusEl.textContent = 'Notifications are not yet enabled.';
        statusEl.style.color = 'var(--text-muted)';
        enableBtn.style.display = '';
      }
    }

    updatePermissionStatus();

    const enableNotificationsBtn = container.querySelector('#enable-notifications-btn');
    if (enableNotificationsBtn) {
      enableNotificationsBtn.addEventListener('click', async () => {
        const result = await Notification.requestPermission();
        updatePermissionStatus();
        if (result === 'granted') {
          showToast('Notifications enabled');
        }
      });
    }

    const addReminderBtn = container.querySelector('#add-reminder-btn');
    if (addReminderBtn) {
      addReminderBtn.addEventListener('click', async () => {
        try {
          const reminder = await createReminder({});
          const listEl = container.querySelector('#reminders-list');
          // Clear empty message if present
          const emptyMsg = listEl.querySelector('p');
          if (emptyMsg) emptyMsg.remove();
          renderReminderCard(reminder, listEl);
          refreshReminders();
        } catch (err) {
          showToast(err.message, { type: 'error' });
        }
      });
    }

    const testNotificationBtn = container.querySelector('#test-notification-btn');
    if (testNotificationBtn) {
      testNotificationBtn.addEventListener('click', async () => {
        if (!('Notification' in window)) {
          showToast('Notifications not supported', { type: 'error' });
          return;
        }
        if (Notification.permission !== 'granted') {
          const result = await Notification.requestPermission();
          updatePermissionStatus();
          if (result !== 'granted') return;
        }
        try {
          const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.showNotification('Test Notification', {
              body: 'This is a test notification from jour-note',
              icon: '/favicon.ico',
            });
          } else {
            new Notification('Test Notification', {
              body: 'This is a test notification from jour-note',
            });
          }
        } catch (err) {
          showToast('Failed to show notification: ' + err.message, { type: 'error' });
        }
      });
    }

    loadReminders();

    // Clear data (keep settings)
    const clearDataBtn = container.querySelector('#clear-data-btn');
    const clearDataFeedback = container.querySelector('#clear-data-feedback');

    clearDataBtn.addEventListener('click', async () => {
      if (!await confirmModal('Delete all notes, projects, project types, reports, and documents? Settings will be preserved.', { confirmText: 'Delete Data', danger: true })) return;

      clearDataBtn.disabled = true;
      clearDataBtn.textContent = 'Clearing...';
      try {
        await clearData();
        showToast('Data cleared. Settings preserved.');
        setTimeout(() => { window.location.hash = '#notes'; window.location.reload(); }, 1500);
      } catch (err) {
        clearDataFeedback.innerHTML = errorResultHtml('Failed: ' + err.message);
        clearDataBtn.disabled = false;
        clearDataBtn.textContent = 'Clear Data';
      }
    });

    // Clear all data (including settings)
    const clearAllBtn = container.querySelector('#clear-all-btn');
    const clearAllFeedback = container.querySelector('#clear-all-feedback');

    clearAllBtn.addEventListener('click', async () => {
      if (!await confirmModal('Are you sure you want to delete ALL data including settings? This cannot be undone.', { confirmText: 'Delete All', danger: true })) return;
      if (!await confirmModal('This will permanently delete all notes, projects, project types, reports, documents, and reset settings. Are you really sure?', { confirmText: 'Yes, delete everything', danger: true })) return;

      clearAllBtn.disabled = true;
      clearAllBtn.textContent = 'Clearing...';
      try {
        await clearAllData();
        showToast('All data cleared.');
        setTimeout(() => { window.location.hash = '#notes'; window.location.reload(); }, 1500);
      } catch (err) {
        clearAllFeedback.innerHTML = errorResultHtml('Failed: ' + err.message);
        clearAllBtn.disabled = false;
        clearAllBtn.textContent = 'Clear All Data';
      }
    });

    // --- Stabilize buttons that change text ---
    stabilizeBtn(syncMeetingsBtn, 'Full Sync', 'Syncing...');
    stabilizeBtn(syncChatsBtn, 'Full Sync', 'Syncing...');
    stabilizeBtn(googleSyncBtn, 'Sync Now', 'Syncing...');
    stabilizeBtn(googleForceSyncBtn, 'Full Sync', 'Syncing...');
    stabilizeBtn(googleAuthBtn, 'Authorize');
    stabilizeBtn(googleDisconnectBtn, 'Disconnect');
    stabilizeBtn(gitlabTestBtn, 'Test Connection', 'Testing...');
    stabilizeBtn(gitlabSyncBtn, 'Sync Now', 'Syncing...');
    stabilizeBtn(gitlabForceSyncBtn, 'Full Sync', 'Syncing...');
    stabilizeBtn(slackLoadChannelsBtn, 'Load Channels', 'Loading...');
    stabilizeBtn(slackTestBtn, 'Test Connection', 'Testing...');
    stabilizeBtn(slackSyncBtn, 'Sync Now', 'Syncing...');
    stabilizeBtn(slackForceSyncBtn, 'Full Sync', 'Syncing...');
    stabilizeBtn(slackAuthBtn, 'Authorize');
    stabilizeBtn(slackDisconnectBtn, 'Disconnect');
    stabilizeBtn(clearDataBtn, 'Clear Data', 'Clearing...');
    stabilizeBtn(clearAllBtn, 'Clear All Data', 'Clearing...');
    stabilizeBtn(saveUsernameBtn, 'Save', 'Saving...');
    if (deleteAccountBtn) stabilizeBtn(deleteAccountBtn, 'Delete Account', 'Deleting...');

  } catch (err) {
    container.innerHTML = emptyStateHtml('Error loading settings');
  }
}
