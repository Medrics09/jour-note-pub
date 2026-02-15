import { getNotes, createNote, updateNote, deleteNote, importNotes } from '../api.js';
import { formatDate, debounce, registerHotkeys, groupNotesByDate, hk, emptyStateHtml } from '../utils.js';
import { renderNoteItem } from '../components/note-item.js';
import { renderNoteInput } from '../components/note-input.js';
import { renderFilterChips } from '../components/filter-chips.js';
import { noteFormModal, confirmModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { createListPage } from '../components/page-layouts.js';

export async function renderNotesList(container) {
  const { content } = createListPage(container, {
    title: 'Notes',
    toolbarHtml: `
      <div class="search-bar">
        <input type="text" class="search-input" placeholder="${hk('Search notes...', 'S')}">
      </div>
      <div class="toolbar-divider"></div>
      <div id="filter-chips-mount"></div>
      <div class="toolbar-divider"></div>
      <div class="btn-group">
        <button class="btn btn-secondary" id="import-btn">Import<span class="hotkey-hint"> (I)</span></button>
        <button class="btn btn-secondary btn-sm" id="template-btn" title="Download import template">&#8595;</button>
      </div>
      <input type="file" id="import-file" accept=".json" style="display:none">
    `
  });
  content.innerHTML = `
    <div class="select-all-bar hidden" id="select-all-bar">
      <label style="display:flex;align-items:center;gap:var(--spacing-sm);cursor:pointer;font-size:13px;color:var(--text-secondary)">
        <input type="checkbox" id="select-all-checkbox"> Select all
      </label>
      <span class="text-secondary hidden" id="selection-count" style="font-size:12px"></span>
      <button class="btn btn-danger btn-sm hidden" id="delete-selected-btn">Delete<span class="hotkey-hint"> (D)</span></button>
    </div>
    <div class="notes-container"></div>
  `;

  const searchInput = container.querySelector('.search-input');
  const notesContainer = container.querySelector('.notes-container');
  const importBtn = container.querySelector('#import-btn');
  const templateBtn = container.querySelector('#template-btn');
  const importFile = container.querySelector('#import-file');
  const deleteSelectedBtn = container.querySelector('#delete-selected-btn');
  const selectionCount = container.querySelector('#selection-count');
  const selectAllBar = container.querySelector('#select-all-bar');
  const selectAllCheckbox = container.querySelector('#select-all-checkbox');

  let selected = new Set();
  let currentNoteIds = [];

  function updateSelectionUI() {
    const hasSelection = selected.size > 0;
    deleteSelectedBtn.classList.toggle('hidden', !hasSelection);
    selectionCount.classList.toggle('hidden', !hasSelection);
    if (hasSelection) selectionCount.textContent = `${selected.size} selected`;
    selectAllCheckbox.checked = currentNoteIds.length > 0 && selected.size === currentNoteIds.length;
  }

  selectAllCheckbox.addEventListener('change', () => {
    const checkboxes = notesContainer.querySelectorAll('.note-select-checkbox');
    if (selectAllCheckbox.checked) {
      currentNoteIds.forEach(id => selected.add(id));
      checkboxes.forEach(cb => { cb.checked = true; });
    } else {
      selected = new Set();
      checkboxes.forEach(cb => { cb.checked = false; });
    }
    updateSelectionUI();
  });

  deleteSelectedBtn.addEventListener('click', async () => {
    if (!await confirmModal(`Delete ${selected.size} note(s)?`, { confirmText: 'Delete', danger: true })) return;
    for (const id of selected) {
      await deleteNote(id);
    }
    selected = new Set();
    updateSelectionUI();
    await loadNotes();
  });

  async function openNoteForm(type, draft = '') {
    const data = await noteFormModal(type, { defaultContent: draft });
    if (data) {
      noteInput.clearDraft();
      await createNote(data);
      await loadNotes();
    }
  }

  // Template download
  templateBtn.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = '/examples/notes-import-example.json';
    a.download = 'notes-import-example.json';
    a.click();
  });

  // Import functionality
  importBtn.addEventListener('click', () => {
    importFile.click();
  });

  importFile.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await importNotes(data);
      showToast(`Imported ${result.imported || 0} note(s) successfully.`);
      await loadNotes();
    } catch (err) {
      showToast('Import failed: ' + err.message, { type: 'error' });
    }

    // Clear the file input so the same file can be re-imported
    importFile.value = '';
  });

  let currentSearch = '';
  let currentLimit = 200;

  // Filter chips
  const filterChips = renderFilterChips(container.querySelector('#filter-chips-mount'), {
    onChange: () => { currentLimit = 200; selected = new Set(); updateSelectionUI(); loadNotes(); }
  });

  async function loadNotes() {
    try {
      const params = { limit: currentLimit };
      if (currentSearch) params.search = currentSearch;
      const sourceType = filterChips.getSourceTypeParam();
      if (sourceType) params.source_type = sourceType;
      const { notes, total, label_colors } = await getNotes(params);
      renderNotes(notes, total, label_colors);
    } catch (err) {
      notesContainer.innerHTML = emptyStateHtml('Error loading notes');
    }
  }

  function renderNotes(notes, total, labelColors) {
    notesContainer.innerHTML = '';
    currentNoteIds = notes.map(n => n.id);
    selectAllBar.classList.toggle('hidden', notes.length === 0);
    selectAllCheckbox.checked = currentNoteIds.length > 0 && selected.size === currentNoteIds.length;

    if (notes.length === 0) {
      notesContainer.innerHTML = emptyStateHtml('No notes yet. Add your first note below.');
      return;
    }

    // "Load older notes" button
    if (notes.length < total) {
      const loadMore = document.createElement('button');
      loadMore.className = 'btn btn-secondary btn-sm load-more-btn';
      loadMore.textContent = `Load older notes (${total - notes.length} more)`;
      loadMore.addEventListener('click', () => {
        currentLimit += 200;
        loadNotes();
      });
      notesContainer.appendChild(loadMore);
    }

    // Group by date
    const groups = groupNotesByDate(notes);

    // Sort dates ascending (oldest at top)
    const sortedDates = Object.keys(groups).sort();

    sortedDates.forEach(date => {
      const group = document.createElement('div');
      group.className = 'date-group';

      const header = document.createElement('div');
      header.className = 'date-header';
      header.textContent = formatDate(date);
      group.appendChild(header);

      groups[date].forEach(note => {
        const wrapper = document.createElement('div');
        wrapper.className = 'note-select-wrapper';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'note-select-checkbox';
        cb.checked = selected.has(note.id);
        cb.addEventListener('change', () => {
          if (cb.checked) selected.add(note.id); else selected.delete(note.id);
          updateSelectionUI();
        });
        wrapper.appendChild(cb);
        wrapper.appendChild(renderNoteItem(note, {
          onUpdate: async (id, data) => { await updateNote(id, data); },
          onDelete: async (id) => { await deleteNote(id); selected.delete(id); updateSelectionUI(); await loadNotes(); },
          labelColors
        }));
        group.appendChild(wrapper);
      });

      notesContainer.appendChild(group);
    });

    // Scroll to bottom (newest notes near input)
    notesContainer.scrollTop = notesContainer.scrollHeight;
  }

  // Search with debounce
  searchInput.addEventListener('input', debounce(() => {
    currentSearch = searchInput.value.trim();
    currentLimit = 200;
    selected = new Set();
    updateSelectionUI();
    loadNotes();
  }));

  // Note input bar
  const noteInput = renderNoteInput(container, {
    onSubmit: async (data) => {
      await createNote(data);
      await loadNotes();
    },
    onFormNote: (type, draft) => openNoteForm(type, draft)
  });

  // Hotkeys
  registerHotkeys(container, {
    s: () => searchInput.focus(),
    f: () => filterChips.toggle('note'),
    g: () => filterChips.toggle('meeting'),
    h: () => filterChips.toggle('chat'),
    j: () => filterChips.toggle('absent'),
    k: () => filterChips.toggle('merge_request'),
    d: () => { if (selected.size > 0) deleteSelectedBtn.click(); },
    i: () => importBtn.click(),
    a: () => noteInput.focusTextarea(),
    t: () => noteInput.cycleType(),
    n: () => noteInput.submit()
  });

  await loadNotes();
}
