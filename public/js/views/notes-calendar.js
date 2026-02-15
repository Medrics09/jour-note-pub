import { getCalendarData, queryNotes, createNote, updateNote, deleteNote } from '../api.js';
import { formatDate, formatTime, escapeHtml, debounce, registerHotkeys, groupNotesByDate, hk, noteDisplayContent, buildLabelsHtml, downloadJson, copyWithFeedback } from '../utils.js';
import { renderCalendar } from '../components/calendar.js';
import { renderNoteItem } from '../components/note-item.js';
import { renderNoteInput } from '../components/note-input.js';
import { renderFilterChips } from '../components/filter-chips.js';
import { noteFormModal } from '../components/modal.js';

function noteSourceType(n) {
  if (!n.type) return 'note';
  if (n.type === 'absent') return 'absent';
  if (n.type === 'chat') return 'chat';
  if (n.type === 'merge_request') return 'merge_request';
  if (n.type.startsWith('meeting')) return 'meeting';
  return 'note';
}

export async function renderNotesCalendar(container) {
  container.innerHTML = `
    <div class="toolbar">
      <h2 class="page-title">Calendar</h2>
    </div>
    <div class="calendar-layout">
      <div class="calendar-panel" id="calendar-panel"></div>
      <div class="notes-panel">
        <div class="toolbar">
          <div class="search-bar">
            <input type="text" class="search-input" placeholder="${hk('Search notes...', 'S')}">
          </div>
          <div class="toolbar-divider"></div>
          <div id="filter-chips-mount"></div>
          <div class="toolbar-divider"></div>
          <button class="btn btn-secondary btn-sm" id="copy-btn" disabled>Copy<span class="hotkey-hint"> (C)</span></button>
          <button class="btn btn-secondary btn-sm" id="export-btn" disabled>Export<span class="hotkey-hint"> (E)</span></button>
        </div>
        <div class="section-header">
          <span class="text-secondary" id="selection-info">Click days to select</span>
        </div>
        <div class="notes-container" id="selected-notes-list"></div>
        <div id="note-input-mount"></div>
      </div>
    </div>
  `;

  const calendarPanel = container.querySelector('#calendar-panel');
  const notesList = container.querySelector('#selected-notes-list');
  const selectionInfo = container.querySelector('#selection-info');
  const copyBtn = container.querySelector('#copy-btn');
  const exportBtn = container.querySelector('#export-btn');
  const searchInput = container.querySelector('.search-input');
  const noteInputMount = container.querySelector('#note-input-mount');

  let loadedNotes = [];
  let allLabelColors = {};
  let selectedDates = [];
  let currentSearch = '';
  let currentNoteInput = null;
  let calendarDateTypes = new Map();

  // Filter chips — re-fetch from server since dataset can be large (year range)
  const filterChips = renderFilterChips(container.querySelector('#filter-chips-mount'), {
    onChange: () => loadSelectedNotes()
  });

  // Load lightweight calendar data for dot indicators
  try {
    const { dateSummary } = await getCalendarData();
    for (const [date, types] of Object.entries(dateSummary)) {
      calendarDateTypes.set(date, new Set(types));
    }
  } catch (err) {
    // continue with empty
  }

  const calendar = renderCalendar(calendarPanel, {
    noteDateTypes: calendarDateTypes,
    onSelectionChange: async (dates) => {
      selectedDates = dates;
      await loadSelectedNotes();
    }
  });

  async function loadSelectedNotes() {
    if (selectedDates.length === 0) {
      loadedNotes = [];
      allLabelColors = {};
      renderSelectedNotes();
      return;
    }
    const body = { dates: selectedDates };
    if (currentSearch) body.search = currentSearch;
    const sourceType = filterChips.getSourceTypeParam();
    if (sourceType) body.source_type = sourceType;
    try {
      const res = await queryNotes(body);
      loadedNotes = res.notes;
      allLabelColors = res.label_colors || {};
    } catch (err) {
      loadedNotes = [];
    }
    renderSelectedNotes();
  }

  async function refreshCalendarDots() {
    try {
      const { dateSummary } = await getCalendarData();
      calendarDateTypes = new Map();
      for (const [date, types] of Object.entries(dateSummary)) {
        calendarDateTypes.set(date, new Set(types));
      }
      calendar.updateNoteDateTypes(calendarDateTypes);
    } catch (err) {
      // ignore
    }
  }

  async function openNoteForm(type, draft = '') {
    const data = await noteFormModal(type, { defaultContent: draft });
    if (data) {
      if (currentNoteInput) currentNoteInput.clearDraft();
      await createNote(data);
      await refreshCalendarDots();
      await loadSelectedNotes();
    }
  }

  function renderSelectedNotes() {
    const hasNotes = loadedNotes.length > 0;
    const singleDate = selectedDates.length === 1;

    copyBtn.disabled = !hasNotes;
    exportBtn.disabled = !hasNotes;

    if (selectedDates.length === 0) {
      selectionInfo.textContent = 'Click days to select';
      notesList.innerHTML = '';
      noteInputMount.innerHTML = '';
      return;
    }

    selectionInfo.textContent = `${selectedDates.length} day(s) selected, ${loadedNotes.length} note(s)`;

    notesList.innerHTML = '';

    // Group by date
    const groups = groupNotesByDate(loadedNotes);

    Object.keys(groups).sort().forEach(date => {
      const group = document.createElement('div');
      group.className = 'date-group';
      const header = document.createElement('div');
      header.className = 'date-header';
      header.textContent = formatDate(date);
      group.appendChild(header);

      groups[date].forEach(note => {
        if (singleDate) {
          // Full CRUD mode
          group.appendChild(renderNoteItem(note, {
            onUpdate: async (id, data) => {
              await updateNote(id, data);
              if (data.content !== undefined) note.content = data.content;
              if (data.absent_type !== undefined) note.absent_type = data.absent_type;
            },
            onDelete: async (id) => {
              await deleteNote(id);
              await refreshCalendarDots();
              await loadSelectedNotes();
            }
          }));
        } else {
          // Read-only mode
          const sourceType = noteSourceType(note);
          const indicator = sourceType !== 'note'
            ? `<span class="note-indicator note-indicator-${sourceType}"></span>`
            : '<span class="note-indicator-spacer"></span>';
          let title;
          if (sourceType === 'meeting' || sourceType === 'chat' || sourceType === 'merge_request') {
            title = note.title || note.content.split('\n')[0].slice(0, 120);
          } else {
            title = noteDisplayContent(note);
          }
          const labelsHtml = buildLabelsHtml(note, allLabelColors);
          const item = document.createElement('div');
          item.className = 'note-item';
          item.innerHTML = `
            ${indicator}<span class="note-time">${formatTime(note.time)}</span>
            <span class="note-content">${escapeHtml(title)}${labelsHtml}</span>
          `;
          group.appendChild(item);
        }
      });

      notesList.appendChild(group);
    });

    // Show note input only in single-date mode
    noteInputMount.innerHTML = '';
    currentNoteInput = null;
    if (singleDate) {
      const singleDateStr = selectedDates[0];
      currentNoteInput = renderNoteInput(noteInputMount, {
        onSubmit: async (data) => {
          data.date = singleDateStr;
          await createNote(data);
          await refreshCalendarDots();
          await loadSelectedNotes();
        },
        dateRange: { from: singleDateStr, until: singleDateStr },
        onFormNote: (type, draft) => openNoteForm(type, draft)
      });
    }
  }

  // Search with debounce — fetch from server with search param
  searchInput.addEventListener('input', debounce(() => {
    currentSearch = searchInput.value.trim();
    loadSelectedNotes();
  }));

  // Copy to clipboard
  copyBtn.addEventListener('click', () => {
    const text = loadedNotes.map(n => {
      const time = n.time ? ` ${formatTime(n.time)}` : '';
      return `[${n.date}${time}] ${noteDisplayContent(n)}`;
    }).join('\n');
    copyWithFeedback(copyBtn, text, 'Copy<span class="hotkey-hint"> (C)</span>');
  });

  // Hotkeys
  registerHotkeys(container, {
    c: () => { if (!copyBtn.disabled) copyBtn.click(); },
    e: () => { if (!exportBtn.disabled) exportBtn.click(); },
    s: () => searchInput.focus(),
    1: () => calendar.setSelectionMode('single'),
    2: () => calendar.setSelectionMode('multiple'),
    3: () => calendar.setSelectionMode('range'),
    f: () => filterChips.toggle('note'),
    g: () => filterChips.toggle('meeting'),
    h: () => filterChips.toggle('chat'),
    j: () => filterChips.toggle('absent'),
    k: () => filterChips.toggle('merge_request'),
    x: () => calendar.clearSelection(),
    a: () => { if (currentNoteInput) currentNoteInput.focusTextarea(); },
    t: () => { if (currentNoteInput) currentNoteInput.cycleType(); },
    n: () => { if (currentNoteInput) currentNoteInput.submit(); }
  });

  // Export JSON
  exportBtn.addEventListener('click', () => {
    downloadJson(loadedNotes, 'notes-export.json');
  });
}
