const crypto = require('crypto');
const { google } = require('googleapis');

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/documents.readonly',
];

function createOAuth2Client(clientId, clientSecret, redirectUri) {
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

function getAuthUrl(oauth2Client, state) {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: SCOPES,
    state,
  });
}

async function exchangeCode(oauth2Client, code) {
  const { tokens } = await oauth2Client.getToken(code);
  return tokens;
}

function extractDocText(doc) {
  const parts = [];
  const body = doc.body;
  if (!body || !body.content) return '';

  for (const element of body.content) {
    if (element.paragraph && element.paragraph.elements) {
      for (const el of element.paragraph.elements) {
        if (el.textRun && el.textRun.content) {
          parts.push(el.textRun.content);
        }
      }
    }
  }
  return parts.join('').trim();
}

function stripHtml(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<a[^>]+href="([^"]*)"[^>]*>[^<]*<\/a>/gi, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

async function syncCalendarEvents(db, { userId, force = false, onProgress = null } = {}) {
  const clientId = db.getSetting(userId, 'google_client_id');
  const clientSecret = db.getSetting(userId, 'google_client_secret');
  const refreshToken = db.getSetting(userId, 'google_refresh_token');

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Google Calendar not configured or not connected');
  }

  const calendarId = db.getSetting(userId, 'google_calendar_id') || 'primary';
  const syncFromDate = db.getSetting(userId, 'google_sync_from_date');
  const lastSyncDate = db.getSetting(userId, 'google_last_sync_date');
  const whitelist = db.getSetting(userId, 'google_whitelist') ? db.getSetting(userId, 'google_whitelist').split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [];
  const blacklist = db.getSetting(userId, 'google_blacklist') ? db.getSetting(userId, 'google_blacklist').split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [];
  const vacationFilter = db.getSetting(userId, 'google_vacation_filter') ? db.getSetting(userId, 'google_vacation_filter').split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [];
  const sickLeaveFilter = db.getSetting(userId, 'google_sick_leave_filter') ? db.getSetting(userId, 'google_sick_leave_filter').split(',').map(s => s.trim().toLowerCase()).filter(Boolean) : [];
  const minAttendees = db.getSetting(userId, 'google_min_attendees') === 'true';
  const emailDomain = db.getSetting(userId, 'google_email_domain');

  const oauth2Client = createOAuth2Client(clientId, clientSecret, '');
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  const calendar = google.calendar({ version: 'v3', auth: oauth2Client });
  const docs = google.docs({ version: 'v1', auth: oauth2Client });

  const timeMin = (force ? syncFromDate : lastSyncDate) || syncFromDate;
  if (!timeMin) {
    throw new Error('No sync start date configured — set "Sync From" date in settings');
  }

  const timeMax = new Date().toISOString();

  // Prepare DB statements
  const findExisting = db.prepare('SELECT id FROM notes WHERE source_id = ? AND user_id = ?');
  const insert = db.prepare(
    'INSERT INTO notes (id, user_id, content, date, time, type, title, source_id, absent_type, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const update = db.prepare(
    "UPDATE notes SET content = ?, date = ?, time = ?, type = ?, title = ?, absent_type = ?, origin = 'gcal', updated_at = datetime('now') WHERE id = ?"
  );
  const upsertSetting = db.prepare(
    'INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value'
  );

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let processedEvents = 0;

  // Fetch and process events page by page
  if (onProgress) onProgress({ phase: 'fetching', message: 'Fetching events from Google Calendar...' });
  let pageToken;
  do {
    const resp = await calendar.events.list({
      calendarId,
      timeMin: new Date(timeMin).toISOString(),
      timeMax,
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 250,
      pageToken,
    });
    const events = resp.data.items || [];
    pageToken = resp.data.nextPageToken;

    for (const event of events) {
      const summary = event.summary || '(No title)';
      const titleLower = summary.toLowerCase();

      // Check vacation/sick leave filters before normal processing
      let absentType = null;
      if (sickLeaveFilter.length && sickLeaveFilter.some(kw => titleLower.includes(kw))) {
        absentType = 'sick_leave';
      } else if (vacationFilter.length && vacationFilter.some(kw => titleLower.includes(kw))) {
        absentType = 'vacation';
      }

      if (absentType) {
        const startDate = event.start.dateTime ? event.start.dateTime.slice(0, 10) : event.start.date;
        const endDate = event.end.dateTime ? event.end.dateTime.slice(0, 10) : event.end.date;

        const dates = [];
        let cur = startDate;
        while (cur < endDate) {
          dates.push(cur);
          const [y, m, d] = cur.split('-').map(Number);
          const next = new Date(Date.UTC(y, m - 1, d + 1));
          cur = next.toISOString().slice(0, 10);
        }
        if (dates.length === 0) dates.push(startDate);

        for (const date of dates) {
          const sourceId = dates.length > 1
            ? `gcal:${event.id}:${date}`
            : `gcal:${event.id}`;
          const existing = findExisting.get(sourceId, userId);

          if (existing) {
            update.run('Absent', date, null, 'absent', summary, absentType, existing.id);
            updated++;
          } else {
            insert.run(crypto.randomUUID(), userId, 'Absent', date, null, 'absent', summary, sourceId, absentType, 'gcal');
            imported++;
          }
        }
        processedEvents++;
        if (onProgress) onProgress({ phase: 'processing', message: `Processed ${processedEvents} events...` });
        continue;
      }

      // Apply whitelist
      if (whitelist.length && !whitelist.some(w => titleLower.includes(w))) {
        skipped++;
        processedEvents++;
        if (onProgress) onProgress({ phase: 'processing', message: `Processed ${processedEvents} events...` });
        continue;
      }

      // Apply blacklist
      if (blacklist.length && blacklist.some(b => titleLower.includes(b))) {
        skipped++;
        processedEvents++;
        if (onProgress) onProgress({ phase: 'processing', message: `Processed ${processedEvents} events...` });
        continue;
      }

      // Apply min attendees filter
      const attendeeCount = event.attendees ? event.attendees.filter(a => !a.resource).length : 0;
      if (minAttendees && attendeeCount < 2) {
        skipped++;
        processedEvents++;
        if (onProgress) onProgress({ phase: 'processing', message: `Processed ${processedEvents} events...` });
        continue;
      }

      let date, time;
      if (event.start.dateTime) {
        date = event.start.dateTime.slice(0, 10);
        time = event.start.dateTime.slice(11, 16);
      } else {
        date = event.start.date;
        time = null;
      }

      const attendeeNames = (event.attendees || [])
        .filter(a => !a.resource)
        .filter(a => !emailDomain || (a.email && a.email.toLowerCase().endsWith('@' + emailDomain.toLowerCase())))
        .map(a => a.displayName || a.email)
        .filter(Boolean);
      const attendeesLine = attendeeNames.length
        ? `Attendees: ${attendeeNames.join(', ')}`
        : '';

      let descriptionLine = '';
      if (event.description) {
        const plainDesc = stripHtml(event.description);
        const isCallBoilerplate = /Microsoft Teams|teams\.microsoft\.com|zoom\.us\/j\/|meet\.google\.com\//i.test(plainDesc);
        if (!isCallBoilerplate) {
          descriptionLine = `Description: ${plainDesc}`;
        }
      }

      let meetingNotesText = '';
      if (event.attachments && event.attachments.length) {
        for (const attachment of event.attachments) {
          if (attachment.mimeType === 'application/vnd.google-apps.document') {
            try {
              const docResp = await docs.documents.get({ documentId: attachment.fileId });
              meetingNotesText = extractDocText(docResp.data);
            } catch (_) {
              // Skip if we can't read the doc
            }
            break;
          }
        }
      }

      const contentParts = [`**${summary}**`];
      if (attendeesLine) contentParts.push(attendeesLine);
      if (descriptionLine) contentParts.push(descriptionLine);
      if (meetingNotesText) {
        contentParts.push('');
        contentParts.push('---');
        contentParts.push('[Meeting Notes]');
        contentParts.push(meetingNotesText);
      }
      const content = contentParts.join('\n');

      const sourceId = `gcal:${event.id}`;
      const existing = findExisting.get(sourceId, userId);

      if (existing) {
        update.run(content, date, time, 'meeting', summary, null, existing.id);
        updated++;
      } else {
        insert.run(crypto.randomUUID(), userId, content, date, time, 'meeting', summary, sourceId, null, 'gcal');
        imported++;
      }
      processedEvents++;
      if (onProgress) onProgress({ phase: 'processing', message: `Processed ${processedEvents} events...` });
    }
  } while (pageToken);

  // Update last sync date
  upsertSetting.run(userId, 'google_last_sync_date', new Date().toISOString());

  return { imported, updated, skipped };
}

module.exports = {
  createOAuth2Client,
  getAuthUrl,
  exchangeCode,
  syncCalendarEvents,
};
