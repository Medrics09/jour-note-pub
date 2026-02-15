const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');

/**
 * Scan a directory for .json chat message files and return parsed notes.
 *
 * Accepts an optional onProgress callback for reporting scan progress.
 */
async function scan(dirPath, onProgress) {
  if (!dirPath) {
    throw new Error('Chat messages path is not configured');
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
    const raw = await fsp.readFile(path.join(resolved, filename), 'utf-8');
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      continue;
    }

    if (!data.messages || !Array.isArray(data.messages)) continue;

    for (const msg of data.messages) {
      if (!msg.date || !msg.content) continue;

      results.push({
        filename,
        date: msg.date,
        time: msg.time || null,
        type: 'chat',
        title: `${msg.channel || ''} - ${msg.from || ''}`.replace(/^ - /, '').replace(/ - $/, ''),
        content: msg.content,
      });
    }

    if (onProgress && (i + 1) % 10 === 0) {
      onProgress({ phase: 'scanning', message: `Scanning: ${i + 1} of ${total} files...` });
    }
  }

  return results;
}

module.exports = { scan };
