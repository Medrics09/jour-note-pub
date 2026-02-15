const crypto = require('crypto');
const emoji = require('node-emoji');

const SLACK_API = 'https://slack.com/api';
const SLACK_USER_SCOPES = 'channels:history,channels:read,groups:history,groups:read,im:history,im:read,users:read';

async function slackApi(method, token, params = {}) {
  const url = new URL(`${SLACK_API}/${method}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  const resp = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Slack API HTTP error ${resp.status}`);
  }
  const data = await resp.json();
  if (!data.ok) {
    throw new Error(`Slack API error: ${data.error}`);
  }
  return data;
}

function getAuthUrl(clientId, redirectUri, state) {
  const params = new URLSearchParams({
    client_id: clientId,
    user_scope: SLACK_USER_SCOPES,
    redirect_uri: redirectUri,
    state,
  });
  return `https://slack.com/oauth/v2/authorize?${params}`;
}

async function exchangeCode(code, clientId, clientSecret, redirectUri) {
  const resp = await fetch(`${SLACK_API}/oauth.v2.access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!resp.ok) {
    throw new Error(`Slack OAuth error: HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (!data.ok) {
    throw new Error(`Slack OAuth error: ${data.error}`);
  }
  // The user token is in authed_user.access_token
  if (!data.authed_user || !data.authed_user.access_token) {
    throw new Error('No user access token in Slack OAuth response');
  }
  return {
    access_token: data.authed_user.access_token,
    user_id: data.authed_user.id,
    team: data.team && data.team.name,
  };
}

async function testConnection(token) {
  const data = await slackApi('auth.test', token);
  return { user: data.user, user_id: data.user_id, team: data.team };
}

async function fetchChannels(token, { includeDms = false, onProgress = null } = {}) {
  const channels = [];
  let cursor;
  // Always include IMs so the Lattice channel is available regardless of includeDms
  const types = 'public_channel,private_channel,im';

  if (onProgress) onProgress({ phase: 'fetching', message: 'Fetching channels...' });

  // Paginate through conversations
  do {
    const params = { types, limit: 200 };
    if (cursor) params.cursor = cursor;
    const data = await slackApi('conversations.list', token, params);
    for (const ch of data.channels || []) {
      channels.push({
        id: ch.id,
        name: ch.name || ch.id,
        is_im: !!ch.is_im,
        is_private: !!ch.is_private,
        user: ch.user || null,
      });
    }
    if (onProgress) onProgress({ phase: 'fetching', message: `Fetched ${channels.length} channels...` });
    cursor = data.response_metadata && data.response_metadata.next_cursor;
  } while (cursor);

  // Resolve IM channel names via users.list (single bulk fetch)
  const imChannels = channels.filter(ch => ch.is_im && ch.user);
  if (imChannels.length > 0) {
    if (onProgress) onProgress({ phase: 'resolving', message: 'Resolving names...' });

    const userCache = {};
    let userCursor;
    do {
      const params = { limit: 200 };
      if (userCursor) params.cursor = userCursor;
      const data = await slackApi('users.list', token, params);
      for (const u of data.members || []) {
        userCache[u.id] = u.real_name || u.name || u.id;
      }
      userCursor = data.response_metadata && data.response_metadata.next_cursor;
    } while (userCursor);

    for (const ch of imChannels) {
      const userName = userCache[ch.user] || ch.user;
      if (userName.toLowerCase().includes('lattice')) {
        ch.name = 'Lattice';
        ch.is_lattice = true;
      } else {
        ch.name = `DM: ${userName}`;
      }
    }
  }

  // Filter: always keep Lattice, only keep other DMs if includeDms is on
  if (!includeDms) {
    return channels.filter(ch => !ch.is_im || ch.is_lattice);
  }

  return channels;
}

async function syncMessages(db, { userId, force = false, onProgress = null } = {}) {
  const token = db.getSetting(userId, 'slack_token');
  const channelsCsv = db.getSetting(userId, 'slack_channels');
  const onlyMyThreads = db.getSetting(userId, 'slack_only_my_threads') === 'true';
  const syncFromDate = db.getSetting(userId, 'slack_sync_from_date');
  const lastSyncDate = db.getSetting(userId, 'slack_last_sync_date');
  const whitelist = (db.getSetting(userId, 'slack_whitelist') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const blacklist = (db.getSetting(userId, 'slack_blacklist') || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

  if (!token) {
    throw new Error('Slack not configured — set token in settings');
  }
  if (!channelsCsv) {
    throw new Error('No Slack channels selected — select channels in settings');
  }
  if (!syncFromDate) {
    throw new Error('No sync start date configured — set "Sync From" date in Slack settings');
  }

  if (onProgress) onProgress({ phase: 'fetching', message: 'Connecting to Slack...' });

  // Get authenticated user ID
  const authData = await slackApi('auth.test', token);
  const myUserId = authData.user_id;

  // Cache for resolving user IDs to display names
  const userNameCache = {};
  async function resolveUserMentions(text) {
    if (!text) return text;
    const mentions = text.match(/<@(U[A-Z0-9]+)>/g);
    if (!mentions) return text;
    for (const mention of mentions) {
      const uid = mention.slice(2, -1);
      if (!userNameCache[uid]) {
        try {
          const userData = await slackApi('users.info', token, { user: uid });
          userNameCache[uid] = userData.user.real_name || userData.user.name || uid;
        } catch (_) {
          userNameCache[uid] = uid;
        }
      }
      text = text.replace(mention, userNameCache[uid]);
    }
    return text;
  }

  const channelIds = channelsCsv.split(',').map(s => s.trim()).filter(Boolean);
  const effectiveFrom = (force ? syncFromDate : lastSyncDate) || syncFromDate;
  const oldest = String(new Date(effectiveFrom).getTime() / 1000);

  // Build a channel name map (only for selected channels)
  const channelNameMap = {};
  try {
    for (const chId of channelIds) {
      const info = await slackApi('conversations.info', token, { channel: chId });
      if (info.channel) {
        if (info.channel.is_im && info.channel.user) {
          try {
            const userData = await slackApi('users.info', token, { user: info.channel.user });
            channelNameMap[chId] = `DM: ${userData.user.real_name || userData.user.name}`;
          } catch (_) {
            channelNameMap[chId] = chId;
          }
        } else {
          channelNameMap[chId] = info.channel.name || chId;
        }
      }
    }
  } catch (_) {
    // Fall back to IDs if channel info fails
  }

  // Prepare DB statements
  const findExisting = db.prepare('SELECT id FROM notes WHERE source_id = ? AND user_id = ?');
  const insert = db.prepare(
    'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, labels, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const update = db.prepare(
    "UPDATE notes SET content = ?, date = ?, title = ?, labels = ?, origin = 'slack', updated_at = datetime('now') WHERE id = ?"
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

  for (let ci = 0; ci < channelIds.length; ci++) {
    const channelId = channelIds[ci];
    const channelName = channelNameMap[channelId] || channelId;

    if (onProgress) onProgress({ phase: 'processing', message: `Syncing channel ${ci + 1}/${channelIds.length}: ${channelName}...` });

    // Paginate through channel history
    let cursor;
    do {
      const params = { channel: channelId, oldest, limit: 200 };
      if (cursor) params.cursor = cursor;
      const data = await slackApi('conversations.history', token, params);

      for (const msg of data.messages || []) {
        const fullText = [msg.text || '', ...(msg.attachments || []).flatMap(a => [a.title || '', a.text || ''].filter(Boolean))].join('\n');

        // Only keep messages from the authenticated user
        if (msg.user !== myUserId) {
          // Lattice feedback (contains "Praise:") — check text and attachments
          if (fullText.includes('Praise:')) {
            // pass through
          } else {
            skipped++;
            continue;
          }
        }

        // Thread filter: skip replies to other people's threads
        if (onlyMyThreads && msg.thread_ts && msg.thread_ts !== msg.ts) {
          // This is a reply in a thread — check if root is ours
          try {
            const replies = await slackApi('conversations.replies', token, {
              channel: channelId,
              ts: msg.thread_ts,
              limit: 1,
            });
            const root = replies.messages && replies.messages[0];
            if (!root || root.user !== myUserId) {
              skipped++;
              continue;
            }
          } catch (_) {
            skipped++;
            continue;
          }
        }

        // Whitelist/blacklist filter
        const textLower = fullText.toLowerCase();
        if (whitelist.length > 0 && !whitelist.some(kw => textLower.includes(kw))) {
          skipped++;
          continue;
        }
        if (blacklist.length > 0 && blacklist.some(kw => textLower.includes(kw))) {
          skipped++;
          continue;
        }

        const sourceId = `slack:${channelId}:${msg.ts}`;
        const msgDate = new Date(parseFloat(msg.ts) * 1000);
        const date = msgDate.toISOString().slice(0, 10);
        const time = msgDate.toISOString().slice(11, 16);

        // Detect Lattice feedback
        const isFeedback = msg.user !== myUserId && fullText.includes('Praise:');
        const labels = isFeedback ? 'Feedback 🧡' : '';
        const content = emoji.emojify(await resolveUserMentions(fullText.trim() || msg.text || ''));

        const existing = findExisting.get(sourceId, userId);
        if (existing) {
          update.run(content, date, channelName, labels, existing.id);
          updated++;
        } else {
          try {
            insert.run(
              crypto.randomUUID(),
              userId,
              content,
              date,
              time,
              'chat',
              channelName,
              sourceId,
              labels,
              'slack'
            );
            imported++;
          } catch (e) {
            // source_id UNIQUE constraint — another user already imported this message
            skipped++;
          }
        }
      }

      cursor = data.response_metadata && data.response_metadata.next_cursor;
    } while (cursor);
  }

  // Upsert Feedback label color
  upsertLabelColor.run(userId, 'slack', 'Feedback 🧡', '#fff', '#000');

  // Update last sync date
  upsertSetting.run(userId, 'slack_last_sync_date', new Date().toISOString());

  return { imported, updated, skipped };
}

module.exports = {
  getAuthUrl,
  exchangeCode,
  testConnection,
  fetchChannels,
  syncMessages,
};
