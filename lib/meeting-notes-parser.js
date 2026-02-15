const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');

const TYPE_MAP = {
  gather: 'meeting_gather',
  gemini: 'meeting_gemini',
};

/**
 * Scan a directory for .json meeting note files and return parsed results.
 *
 * Each JSON file represents a single meeting with fields:
 *   { meeting_title, date, time, source, attendees, content }
 *
 * Accepts an optional onProgress callback for reporting scan progress.
 */
async function scan(dirPath, onProgress) {
  if (!dirPath) {
    throw new Error('Meeting notes path is not configured');
  }

  const expanded = dirPath.startsWith('~') ? dirPath.replace('~', require('os').homedir()) : dirPath;
  const resolved = path.resolve(expanded);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Directory not found: ${resolved}`);
  }

  const allFiles = await fsp.readdir(resolved);
  const files = allFiles.filter(f => f.endsWith('.json')).sort();
  const total = files.length;
  const results = [];

  for (let i = 0; i < files.length; i++) {
    const filename = files[i];
    try {
      const raw = await fsp.readFile(path.join(resolved, filename), 'utf-8');
      const m = JSON.parse(raw);
      if (!m.content || !m.date) continue;

      const type = TYPE_MAP[m.source] || m.source || 'meeting';

      const attendeesLine = Array.isArray(m.attendees) && m.attendees.length
        ? `Attendees: ${m.attendees.join(', ')}\n\n`
        : '';

      results.push({
        filename,
        date: m.date,
        time: m.time || null,
        type,
        title: m.meeting_title || null,
        content: attendeesLine + m.content,
      });
    } catch (_) {
      // skip files that aren't valid JSON
    }

    if (onProgress && (i + 1) % 10 === 0) {
      onProgress({ phase: 'scanning', message: `Scanning: ${i + 1} of ${total} files...` });
    }
  }

  return results;
}

module.exports = { scan };
