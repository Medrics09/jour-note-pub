const crypto = require('crypto');

const HEADERS_BASE = { 'User-Agent': 'jour-note/1.0' };

async function syncMergeRequests(db, { userId, force = false, onProgress = null } = {}) {
  const gitlabUrl = db.getSetting(userId, 'gitlab_url');
  const gitlabToken = db.getSetting(userId, 'gitlab_token');
  const gitlabUsername = db.getSetting(userId, 'gitlab_username');
  const targetBranch = db.getSetting(userId, 'gitlab_target_branch');
  const syncFromDate = db.getSetting(userId, 'gitlab_sync_from_date');
  const lastSyncDate = db.getSetting(userId, 'gitlab_last_sync_date');

  if (!gitlabUrl || !gitlabToken || !gitlabUsername) {
    throw new Error('GitLab not configured — set URL, token, and username in settings');
  }

  if (!syncFromDate) {
    throw new Error('No sync start date configured — set "Sync From" date in GitLab settings');
  }

  const gitlabUserRole = db.getSetting(userId, 'gitlab_user_role') || 'assignee';
  const gitlabProjects = db.getSetting(userId, 'gitlab_projects');
  const dateField = db.getSetting(userId, 'gitlab_date_field') || 'merged_at';
  const updatedAfter = (force ? syncFromDate : lastSyncDate) || syncFromDate;

  // Prepare DB statements
  const findExisting = db.prepare('SELECT id FROM notes WHERE source_id = ? AND user_id = ?');
  const insert = db.prepare(
    'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, labels, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const update = db.prepare(
    "UPDATE notes SET content = ?, date = ?, title = ?, labels = ?, origin = 'gitlab', updated_at = datetime('now') WHERE id = ?"
  );
  const upsertLabelColor = db.prepare(
    'INSERT INTO label_colors (user_id, project, name, color, text_color) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project, name) DO UPDATE SET color = excluded.color, text_color = excluded.text_color'
  );
  const upsertSetting = db.prepare(
    'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
  );

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let fetched = 0;

  if (onProgress) onProgress({ phase: 'fetching', message: 'Fetching merge requests from GitLab...' });

  const baseUrl = gitlabUrl.replace(/\/+$/, '');
  const projectPaths = gitlabProjects ? gitlabProjects.split(',').map(s => s.trim()).filter(Boolean) : [];

  function processMRBatch(mrs) {
    for (const mr of mrs) {
      const sourceId = `gitlab:${mr.project_id}!${mr.iid}`;
      const dateValue = dateField === 'created_at' ? mr.created_at : (mr.merged_at || mr.updated_at);
      const date = dateValue.slice(0, 10);
      const projectPath = mr.web_url ? mr.web_url.replace(/^https?:\/\/[^/]+\//, '').replace(/\/-\/merge_requests\/.*$/, '') : '';

      const mrLabels = mr.labels || [];
      const labelNames = mrLabels.map(l => typeof l === 'object' ? l.name : l);
      for (const l of mrLabels) {
        if (typeof l === 'object' && l.color && projectPath) {
          upsertLabelColor.run(userId, projectPath, l.name, l.color, l.text_color || '#fff');
        }
      }

      const labels = [projectPath, ...labelNames].filter(Boolean).join(',');
      const existing = findExisting.get(sourceId, userId);

      if (existing) {
        update.run(mr.title, date, mr.title, labels, existing.id);
        updated++;
      } else {
        insert.run(
          crypto.randomUUID(),
          userId,
          mr.title,
          date,
          null,
          'merge_request',
          mr.title,
          sourceId,
          labels,
          'gitlab'
        );
        imported++;
      }
    }
  }

  async function fetchAndProcessEndpoint(apiPath) {
    let page = 1;
    while (true) {
      const usernameParam = gitlabUserRole === 'author' ? 'author_username' : 'assignee_username';
      const params = new URLSearchParams({
        state: 'merged',
        [usernameParam]: gitlabUsername,
        updated_after: new Date(updatedAfter).toISOString(),
        with_labels_details: 'true',
        per_page: '100',
        page: String(page),
      });
      if (!projectPaths.length) params.set('scope', 'all');
      if (targetBranch) params.set('target_branch', targetBranch);

      const url = `${baseUrl}${apiPath}?${params}`;
      const resp = await fetch(url, {
        headers: { ...HEADERS_BASE, 'PRIVATE-TOKEN': gitlabToken },
      });

      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`GitLab API error ${resp.status}: ${body}`);
      }

      const mrs = await resp.json();
      processMRBatch(mrs);
      fetched += mrs.length;

      if (onProgress) onProgress({ phase: 'processing', message: `Processed ${fetched} merge requests...` });

      const nextPage = resp.headers.get('x-next-page');
      if (!nextPage || nextPage === '') break;
      page = parseInt(nextPage, 10);
    }
  }

  if (projectPaths.length) {
    for (const projectPath of projectPaths) {
      const encoded = encodeURIComponent(projectPath);
      await fetchAndProcessEndpoint(`/api/v4/projects/${encoded}/merge_requests`);
    }
  } else {
    await fetchAndProcessEndpoint('/api/v4/merge_requests');
  }

  // Update last sync date
  upsertSetting.run(userId, 'gitlab_last_sync_date', new Date().toISOString());

  return { imported, updated, skipped };
}

async function testConnection(gitlabUrl, gitlabToken) {
  const baseUrl = gitlabUrl.replace(/\/+$/, '');
  const resp = await fetch(`${baseUrl}/api/v4/user`, {
    headers: { ...HEADERS_BASE, 'PRIVATE-TOKEN': gitlabToken },
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`GitLab API error ${resp.status}: ${body}`);
  }

  return resp.json();
}

module.exports = {
  syncMergeRequests,
  testConnection,
};
