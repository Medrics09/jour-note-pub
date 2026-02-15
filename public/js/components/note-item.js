import { escapeHtml, linkify, formatTime, noteDisplayContent, buildLabelsHtml } from '../utils.js';
import { confirmModal } from './modal.js';

export function renderNoteItem(note, { onUpdate, onDelete, labelColors }) {
  const div = document.createElement('div');
  div.className = 'note-item';
  div.dataset.noteId = note.id;

  const isAbsent = note.type === 'absent';
  const isMergeRequest = note.type === 'merge_request';
  const isCollapsible = !!note.type && !isAbsent && !isMergeRequest;
  const sourceType = isAbsent ? 'absent' : isMergeRequest ? 'merge_request' : (note.type ? (note.type.startsWith('meeting') ? 'meeting' : 'chat') : null);
  const ORIGIN_LABELS = { import: 'Imported', meeting_import: 'Imported', chat_import: 'Imported', gcal: 'Google Cal', gitlab: 'GitLab', slack: 'Slack' };
  const originBadge = note.origin && ORIGIN_LABELS[note.origin] ? `<span class="source-badge">${ORIGIN_LABELS[note.origin]}</span>` : '';

  function getNoteTitle() {
    if (sourceType && sourceType !== 'absent') return note.title || note.content.split('\n')[0].slice(0, 120);
    return note.content;
  }

  function renderDisplay() {
    const indicator = sourceType
      ? `<span class="note-indicator note-indicator-${sourceType}"></span>`
      : '<span class="note-indicator-spacer"></span>';
    const title = getNoteTitle();

    if (isAbsent) {
      div.innerHTML = `
        ${indicator}<span class="note-time">${formatTime(note.time)}</span>
        <span class="note-content">${escapeHtml(noteDisplayContent(note))}${originBadge}</span>
        <span class="note-actions">
          <button class="btn-icon" title="Edit">&#9998;</button>
          <button class="btn-icon" title="Delete">&#10005;</button>
        </span>
      `;
      div.querySelector('[title="Edit"]').addEventListener('click', renderAbsentEdit);
      div.querySelector('[title="Delete"]').addEventListener('click', async () => {
        if (await confirmModal('Delete this note?', { confirmText: 'Delete', danger: true })) {
          await onDelete(note.id);
        }
      });
    } else if (isCollapsible) {
      const labelsHtmlCollapsible = buildLabelsHtml(note, labelColors);
      div.innerHTML = `
        ${indicator}<span class="note-time">${formatTime(note.time)}</span>
        <span class="note-content note-collapsible">
          <span class="note-collapse-header">
            <span class="note-collapse-toggle">&#9654;</span>
            <span class="note-preview">${escapeHtml(title)}${originBadge}${labelsHtmlCollapsible}</span>
          </span>
          <span class="note-full hidden">${linkify(escapeHtml(note.content))}</span>
        </span>
        <span class="note-actions">
          <button class="btn-icon" title="Edit">&#9998;</button>
          <button class="btn-icon" title="Delete">&#10005;</button>
        </span>
      `;
      const toggle = div.querySelector('.note-collapse-toggle');
      const preview = div.querySelector('.note-preview');
      const full = div.querySelector('.note-full');
      const header = div.querySelector('.note-collapse-header');
      header.addEventListener('click', () => {
        const expanded = !full.classList.contains('hidden');
        if (expanded) {
          full.classList.add('hidden');
          toggle.textContent = '\u25B6';
        } else {
          full.classList.remove('hidden');
          toggle.textContent = '\u25BC';
        }
      });
      div.querySelector('[title="Edit"]').addEventListener('click', renderEdit);
      div.querySelector('[title="Delete"]').addEventListener('click', async () => {
        if (await confirmModal('Delete this note?', { confirmText: 'Delete', danger: true })) {
          await onDelete(note.id);
        }
      });
    } else {
      const labelsHtml = buildLabelsHtml(note, labelColors);
      div.innerHTML = `
        ${indicator}<span class="note-time">${formatTime(note.time)}</span>
        <span class="note-content">${linkify(escapeHtml(title))}${originBadge}${labelsHtml}</span>
        <span class="note-actions">
          <button class="btn-icon" title="Edit">&#9998;</button>
          <button class="btn-icon" title="Delete">&#10005;</button>
        </span>
      `;
      div.querySelector('[title="Edit"]').addEventListener('click', renderEdit);
      div.querySelector('[title="Delete"]').addEventListener('click', async () => {
        if (await confirmModal('Delete this note?', { confirmText: 'Delete', danger: true })) {
          await onDelete(note.id);
        }
      });
    }
  }

  function renderAbsentEdit() {
    div.innerHTML = `
      <span class="note-time">${formatTime(note.time)}</span>
      <div class="note-edit-area">
        <select class="absent-type-select">
          <option value="vacation"${note.absent_type !== 'sick_leave' ? ' selected' : ''}>Vacation</option>
          <option value="sick_leave"${note.absent_type === 'sick_leave' ? ' selected' : ''}>Sick Leave</option>
        </select>
        <div class="note-edit-actions">
          <button class="btn btn-primary btn-sm">Save</button>
          <button class="btn btn-secondary btn-sm">Cancel</button>
        </div>
      </div>
    `;

    const select = div.querySelector('.absent-type-select');
    div.querySelector('.btn-primary').addEventListener('click', async () => {
      if (select.value !== note.absent_type) {
        note.absent_type = select.value;
        await onUpdate(note.id, { absent_type: select.value });
      }
      renderDisplay();
    });
    div.querySelector('.btn-secondary').addEventListener('click', renderDisplay);
  }

  function renderEdit() {
    div.innerHTML = `
      <span class="note-time">${formatTime(note.time)}</span>
      <div class="note-edit-area">
        <textarea>${escapeHtml(note.content)}</textarea>
        <div class="note-edit-actions">
          <button class="btn btn-primary btn-sm">Save</button>
          <button class="btn btn-secondary btn-sm">Cancel</button>
        </div>
      </div>
    `;

    const textarea = div.querySelector('textarea');
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);

    div.querySelector('.btn-primary').addEventListener('click', async () => {
      const content = textarea.value.trim();
      if (content && content !== note.content) {
        note.content = content;
        await onUpdate(note.id, { content });
      }
      renderDisplay();
    });

    div.querySelector('.btn-secondary').addEventListener('click', renderDisplay);

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        div.querySelector('.btn-primary').click();
      }
      if (e.key === 'Escape') {
        renderDisplay();
      }
    });
  }

  renderDisplay();
  return div;
}
