export function hk(text, key) {
  return window.innerWidth > 768 ? `${text} (${key})` : text;
}

export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

export function errorResultHtml(message) {
  const escaped = escapeHtml(message);
  const dataAttr = escaped.replace(/"/g, '&quot;');
  return `<div class="import-result error"><span class="error-message">${escaped}</span><button class="error-copy-btn" onclick="navigator.clipboard.writeText(this.dataset.msg);this.textContent='Copied!';setTimeout(()=>this.textContent='Copy',2000)" data-msg="${dataAttr}">Copy</button></div>`;
}

export function linkify(escapedHtml) {
  return escapedHtml.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

export function formatDate(dateStr) {
  const date = new Date(dateStr + 'T00:00:00');
  return date.toLocaleDateString('de-DE', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

export function formatDateShort(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${d}.${m}.${y}`;
}

export function formatTime(timeStr) {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':');
  const date = new Date();
  date.setHours(parseInt(h), parseInt(m));
  return date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

export function debounce(fn, ms = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function currentTime() {
  return new Date().toTimeString().slice(0, 5);
}

const ABSENT_TYPE_LABELS = { vacation: 'Vacation', sick_leave: 'Sick Leave' };

export function noteDisplayContent(note) {
  if (note.type === 'absent' && note.absent_type) {
    return `Absent - ${ABSENT_TYPE_LABELS[note.absent_type] || note.absent_type}`;
  }
  return note.content;
}

/**
 * Build label badge HTML for a note, with optional color lookup.
 * @param {object} note - The note object (must have .labels string)
 * @param {object} labelColors - Map of { project: { labelName: { color, text_color } } }
 */
export function buildLabelsHtml(note, labelColors) {
  if (!note.labels) return '';
  const parts = note.labels.split(',').filter(Boolean).map(s => s.trim());
  if (parts.length === 0) return '';
  // First label is the project path, rest are actual labels
  const project = parts[0];
  const projectColors = labelColors?.[project] || {};
  return `<span class="note-labels">${parts.map(name => {
    const colors = projectColors[name];
    if (colors) {
      return `<span class="note-label" style="background-color:${escapeHtml(colors.color)};color:${escapeHtml(colors.text_color)};border-color:${escapeHtml(colors.color)}">${escapeHtml(name)}</span>`;
    }
    return `<span class="note-label">${escapeHtml(name)}</span>`;
  }).join('')}</span>`;
}

export function groupNotesByDate(notes) {
  const groups = {};
  for (const note of notes) {
    if (!groups[note.date]) groups[note.date] = [];
    groups[note.date].push(note);
  }
  return groups;
}

/**
 * Register keyboard hotkeys scoped to a container's lifecycle.
 * When the container is removed from the DOM, listeners are automatically cleaned up.
 * @param {HTMLElement} container - The view container element
 * @param {Object<string, function>} keyMap - Map of lowercase key to handler function
 */
export const COLORS = ['#58a6ff','#3fb950','#d29922','#f85149','#bc8cff','#79c0ff','#56d364','#e3b341','#f778ba','#db6d28'];

export function emptyStateHtml(msg) {
  return `<div class="empty-state"><p>${msg}</p></div>`;
}

export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function stabilizeBtn(btn, ...htmlTexts) {
  if (btn.dataset.stabilized) return;
  btn.dataset.stabilized = '1';
  const measure = btn.cloneNode(true);
  // Append to body so hidden-tab buttons still get measured
  measure.style.cssText = getComputedStyle(btn).cssText + ';position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap';
  // Copy classes for correct styling (padding, font-size, etc.)
  measure.className = btn.className;
  document.body.appendChild(measure);
  let maxWidth = 0;
  for (const html of htmlTexts) {
    measure.innerHTML = html;
    maxWidth = Math.max(maxWidth, measure.offsetWidth);
  }
  measure.remove();
  btn.style.minWidth = maxWidth + 'px';
  btn.style.justifyContent = 'center';
}

export function copyWithFeedback(btn, text, originalHtml) {
  stabilizeBtn(btn, originalHtml, 'Copied!');
  navigator.clipboard.writeText(text);
  btn.innerHTML = 'Copied!';
  setTimeout(() => { btn.innerHTML = originalHtml; }, 2000);
}

export function formatSyncResult(result) {
  const parts = [];
  if (result.imported) parts.push(`${result.imported} imported`);
  if (result.updated) parts.push(`${result.updated} updated`);
  if (result.skipped) parts.push(`${result.skipped} skipped`);
  return parts.join(', ') || 'No changes';
}

export function initTabs(container, hashBase, { onTabChange } = {}) {
  const tabBtns = container.querySelectorAll('.project-tab');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      container.querySelectorAll('.project-tab-content').forEach(c => c.classList.add('hidden'));
      container.querySelector(`#tab-${btn.dataset.tab}`).classList.remove('hidden');
      history.replaceState(null, '', `${hashBase}?tab=${btn.dataset.tab}`);
      if (onTabChange) onTabChange(btn.dataset.tab);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!container.isConnected) return;
    const el = document.activeElement;
    if (el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT' || el?.isContentEditable) return;
    const tabs = [...tabBtns];
    const idx = tabs.findIndex(b => b.classList.contains('active'));
    const next = idx + (e.key === 'ArrowLeft' ? -1 : 1);
    if (next >= 0 && next < tabs.length) { e.preventDefault(); tabs[next].click(); }
  });
}

export function registerHotkeys(container, keyMap) {
  const ac = new AbortController();
  // Track a child element so we detect when container's content is replaced
  const sentinel = container.firstElementChild;

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    const tag = el?.tagName;
    const editable = el?.isContentEditable;
    const isTextInput = (tag === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio') || tag === 'TEXTAREA' || tag === 'SELECT';
    if (isTextInput || editable) {
      if (e.key === 'Escape') {
        e.preventDefault();
        document.activeElement.blur();
      }
      return;
    }
    const handler = keyMap[e.key.toLowerCase()];
    if (handler) {
      e.preventDefault();
      handler();
    }
  }, { signal: ac.signal });

  // Clean up when container or its content is removed from the DOM
  const observer = new MutationObserver(() => {
    if (!document.body.contains(sentinel || container)) {
      ac.abort();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
