import { getProjects, getProjectTypes, createProjectType, copyProjectType, deleteProjectType, exportProjectTypes, importProjectTypes, getAuthMe } from '../api.js';
import { escapeHtml, registerHotkeys, debounce, hk, downloadJson, emptyStateHtml } from '../utils.js';
import { confirmModal, createTypeModal } from '../components/modal.js';
import { showToast } from '../components/toast.js';
import { createListPage } from '../components/page-layouts.js';

export async function renderProjectTypes(container) {
  const { content } = createListPage(container, {
    title: 'Project Types',
    toolbarHtml: `
      <div class="search-bar" style="max-width:260px">
        <input type="text" class="search-input" id="type-search" placeholder="${hk('Search project types...', 'S')}">
      </div>
      <div class="toolbar-spacer"></div>
      <label class="toggle-switch hidden" id="show-shared-toggle">
        <span>Show shared</span>
        <input type="checkbox" id="show-shared-checkbox">
      </label>
      <button class="btn btn-secondary btn-sm hidden" id="copy-selected-btn">Copy<span class="hotkey-hint"> (C)</span></button>
      <button class="btn btn-secondary btn-sm hidden" id="export-selected-btn">Export<span class="hotkey-hint"> (E)</span></button>
      <button class="btn btn-danger btn-sm hidden" id="delete-selected-btn">Delete<span class="hotkey-hint"> (D)</span></button>
      <div class="toolbar-divider hidden" id="selection-divider"></div>
      <div class="btn-group">
        <button class="btn btn-secondary" id="import-btn">Import<span class="hotkey-hint"> (I)</span></button>
        <button class="btn btn-secondary btn-sm" id="template-btn" title="Download import template">&#8595;</button>
      </div>
      <button class="btn btn-primary" id="new-type-btn">New Type<span class="hotkey-hint"> (N)</span></button>
      <input type="file" accept=".json" id="import-input" style="display:none">
    `
  });
  content.innerHTML = '<div id="types-table-container"></div>';

  const tableContainer = container.querySelector('#types-table-container');
  const newTypeBtn = container.querySelector('#new-type-btn');
  const importBtn = container.querySelector('#import-btn');
  const templateBtn = container.querySelector('#template-btn');
  const importInput = container.querySelector('#import-input');
  const copySelectedBtn = container.querySelector('#copy-selected-btn');
  const deleteSelectedBtn = container.querySelector('#delete-selected-btn');
  const exportSelectedBtn = container.querySelector('#export-selected-btn');
  const selectionDivider = container.querySelector('#selection-divider');
  const searchInput = container.querySelector('#type-search');
  const showSharedToggle = container.querySelector('#show-shared-toggle');
  const showSharedCheckbox = container.querySelector('#show-shared-checkbox');

  let selected = new Set();
  let allTypes = [];
  let allProjects = [];
  let showShared = false;
  let filters = { name: '', kind: '', prompt: '', inUse: '', status: '' };

  // Show the "Show shared" toggle only in multi-user mode
  getAuthMe().then(me => {
    if (me.multiUser) showSharedToggle.classList.remove('hidden');
  }).catch(() => {});

  showSharedCheckbox.addEventListener('change', () => {
    showShared = showSharedCheckbox.checked;
    loadTypes();
  });

  searchInput.addEventListener('input', debounce(() => {
    filters.name = searchInput.value.trim();
    selected = new Set();
    updateActionButtons();
    renderTable();
  }));

  function updateActionButtons() {
    const hasSelection = selected.size > 0;
    copySelectedBtn.classList.toggle('hidden', !hasSelection);
    deleteSelectedBtn.classList.toggle('hidden', !hasSelection);
    exportSelectedBtn.classList.toggle('hidden', !hasSelection);
    selectionDivider.classList.toggle('hidden', !hasSelection);
  }

  function getTypeStatus(type, sourceTypeIds) {
    if (type.kind !== 'ongoing') return '';
    if (type.is_active) return 'Active';
    if (sourceTypeIds.has(type.id)) return 'Archived';
    return 'Draft';
  }

  function applyFiltersAndSort(types, projects) {
    const inUseTypeIds = new Set(projects.map(p => p.project_type_id).filter(Boolean));
    const sourceTypeIds = new Set(projects.map(p => p.source_project_type_id).filter(Boolean));

    let filtered = types.map(type => {
      const hasPrompt = !!(type.prompt_template && type.prompt_template.trim());
      const isInUse = inUseTypeIds.has(type.id);
      const status = getTypeStatus(type, sourceTypeIds);
      return { ...type, hasPrompt, isInUse, status };
    });

    if (filters.name) {
      const q = filters.name.toLowerCase();
      filtered = filtered.filter(t => t.name.toLowerCase().includes(q));
    }
    if (filters.kind) {
      filtered = filtered.filter(t => t.kind === filters.kind);
    }
    if (filters.prompt) {
      filtered = filtered.filter(t => filters.prompt === 'yes' ? t.hasPrompt : !t.hasPrompt);
    }
    if (filters.inUse) {
      filtered = filtered.filter(t => filters.inUse === 'yes' ? t.isInUse : !t.isInUse);
    }
    if (filters.status) {
      filtered = filtered.filter(t => t.status === filters.status);
    }

    // Sort: in-use first, then alphabetically by name
    filtered.sort((a, b) => {
      if (a.isInUse !== b.isInUse) return a.isInUse ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return filtered;
  }

  async function loadTypes() {
    try {
      const params = showShared ? { include_shared: 'true' } : {};
      const [types, projects] = await Promise.all([
        getProjectTypes(params),
        getProjects()
      ]);
      allTypes = types;
      allProjects = projects;
      selected = new Set();
      updateActionButtons();
      renderTable();
    } catch (err) {
      tableContainer.innerHTML = '<div class="empty-state"><p>Error loading project types</p></div>';
    }
  }

  function makeFilterSelect(key, options) {
    const sel = document.createElement('select');
    sel.className = 'form-select';
    sel.style.cssText = 'padding:2px 4px;font-size:11px;min-width:0;width:100%';
    sel.innerHTML = options.map(o => `<option value="${o.value}"${filters[key] === o.value ? ' selected' : ''}>${o.label}</option>`).join('');
    sel.addEventListener('change', () => {
      filters[key] = sel.value;
      selected = new Set();
      updateActionButtons();
      renderTable();
    });
    return sel;
  }

  function renderTable() {
    const enriched = applyFiltersAndSort(allTypes, allProjects);

    if (allTypes.length === 0) {
      tableContainer.innerHTML = emptyStateHtml('No project types yet. Create one to get started.');
      return;
    }

    const table = document.createElement('table');
    table.className = 'data-table';

    // Header row
    const thead = document.createElement('thead');
    thead.innerHTML = `
      <tr>
        <th style="width:1px"><input type="checkbox" id="select-all"></th>
        <th style="width:1px;white-space:nowrap">Name</th>
        <th style="width:1px;white-space:nowrap">Kind</th>
        <th style="width:1px;white-space:nowrap;text-align:center">Prompt</th>
        <th style="width:1px;white-space:nowrap;text-align:center">In Use</th>
        <th style="width:1px;white-space:nowrap">Status</th>
        <th></th>
      </tr>
    `;

    // Filter row
    const filterRow = document.createElement('tr');
    filterRow.className = 'filter-row';

    // Checkbox column — empty
    const filterCb = document.createElement('td');
    filterRow.appendChild(filterCb);

    // Name column — empty (search is in the toolbar)
    filterRow.appendChild(document.createElement('td'));

    // Kind filter
    const filterKindTd = document.createElement('td');
    filterKindTd.appendChild(makeFilterSelect('kind', [
      { value: '', label: 'All' },
      { value: 'normal', label: 'Normal' },
      { value: 'ongoing', label: 'Ongoing' }
    ]));
    filterRow.appendChild(filterKindTd);

    // Prompt filter
    const filterPromptTd = document.createElement('td');
    filterPromptTd.appendChild(makeFilterSelect('prompt', [
      { value: '', label: 'All' },
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'No' }
    ]));
    filterRow.appendChild(filterPromptTd);

    // In Use filter
    const filterInUseTd = document.createElement('td');
    filterInUseTd.appendChild(makeFilterSelect('inUse', [
      { value: '', label: 'All' },
      { value: 'yes', label: 'Yes' },
      { value: 'no', label: 'No' }
    ]));
    filterRow.appendChild(filterInUseTd);

    // Status filter
    const filterStatusTd = document.createElement('td');
    filterStatusTd.appendChild(makeFilterSelect('status', [
      { value: '', label: 'All' },
      { value: 'Draft', label: 'Draft' },
      { value: 'Active', label: 'Active' },
      { value: 'Archived', label: 'Archived' }
    ]));
    filterRow.appendChild(filterStatusTd);

    // Empty trailing column
    const filterTrail = document.createElement('td');
    filterRow.appendChild(filterTrail);

    thead.appendChild(filterRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const selectAll = thead.querySelector('#select-all');

    if (enriched.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="8" style="text-align:center;color:var(--text-muted);padding:var(--spacing-lg)">No matching project types.</td>`;
      tbody.appendChild(tr);
    }

    enriched.forEach(type => {
      const statusColor = type.status === 'Active' ? 'var(--success)' : type.status === 'Archived' ? 'var(--text-muted)' : type.status === 'Draft' ? 'var(--accent)' : 'var(--text-muted)';
      const isShared = type.readonly && type.shared_by;

      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      if (isShared) tr.style.opacity = '0.8';
      tr.innerHTML = `
        <td>${isShared ? '' : `<input type="checkbox" data-id="${type.id}" class="type-checkbox" ${selected.has(type.id) ? 'checked' : ''}>`}</td>
        <td>
          <span class="type-name-cell" title="${escapeHtml(type.name)}">${escapeHtml(type.name)}</span>
          ${isShared ? `<span class="type-shared-by" title="Shared by ${escapeHtml(type.shared_by)}">Shared by ${escapeHtml(type.shared_by)}</span>` : ''}
        </td>
        <td style="color:var(--text-secondary)">${type.kind === 'ongoing' ? 'Ongoing' : 'Normal'}</td>
        <td style="text-align:center;color:${type.hasPrompt ? 'var(--success)' : 'var(--text-muted)'}">${type.hasPrompt ? '&#10003;' : '&mdash;'}</td>
        <td style="text-align:center;color:${type.isInUse ? 'var(--success)' : 'var(--text-muted)'}">${type.isInUse ? '&#10003;' : '&mdash;'}</td>
        <td style="color:${statusColor}">${type.status || '&mdash;'}</td>
        <td>${isShared ? `<button class="btn btn-secondary btn-sm copy-shared-btn" data-id="${type.id}">Copy</button>` : ''}</td>
      `;

      tr.addEventListener('click', (e) => {
        if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
        window.location.hash = `#project-types/${type.id}`;
      });

      const checkbox = tr.querySelector('.type-checkbox');
      if (checkbox) {
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            selected.add(type.id);
          } else {
            selected.delete(type.id);
          }
          selectAll.checked = selected.size === enriched.length && enriched.length > 0;
          updateActionButtons();
        });
      }

      const copySharedBtn = tr.querySelector('.copy-shared-btn');
      if (copySharedBtn) {
        copySharedBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          await copyProjectType(type.id);
          await loadTypes();
        });
      }

      tbody.appendChild(tr);
    });

    selectAll.checked = enriched.length > 0 && selected.size === enriched.length;
    selectAll.addEventListener('change', () => {
      const checkboxes = tbody.querySelectorAll('.type-checkbox');
      checkboxes.forEach(cb => {
        cb.checked = selectAll.checked;
        const id = cb.dataset.id;
        if (selectAll.checked) {
          selected.add(id);
        } else {
          selected.delete(id);
        }
      });
      updateActionButtons();
    });

    table.appendChild(tbody);
    tableContainer.innerHTML = '';
    tableContainer.appendChild(table);
  }

  async function createNewType() {
    const result = await createTypeModal();
    if (!result) return;
    await createProjectType({ name: result.name, kind: result.kind });
    await loadTypes();
  }

  newTypeBtn.addEventListener('click', createNewType);

  templateBtn.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = '/examples/project-types-import-example.json';
    a.download = 'project-types-import-example.json';
    a.click();
  });

  importBtn.addEventListener('click', () => {
    importInput.click();
  });

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const items = JSON.parse(text);
      await importProjectTypes(items);
      showToast('Import successful');
      await loadTypes();
    } catch (err) {
      showToast('Import failed: ' + err.message, { type: 'error' });
    }
    importInput.value = '';
  });

  copySelectedBtn.addEventListener('click', async () => {
    for (const id of selected) {
      await copyProjectType(id);
    }
    await loadTypes();
  });

  deleteSelectedBtn.addEventListener('click', async () => {
    if (!await confirmModal(`Delete ${selected.size} project type(s)?`, { confirmText: 'Delete', danger: true })) return;
    for (const id of selected) {
      await deleteProjectType(id);
    }
    await loadTypes();
  });

  exportSelectedBtn.addEventListener('click', async () => {
    const ids = Array.from(selected);
    const data = await exportProjectTypes(ids);
    downloadJson(data, 'project-types-export.json');
  });

  // Hotkeys
  registerHotkeys(container, {
    s: () => searchInput.focus(),
    n: () => createNewType(),
    i: () => importBtn.click(),
    c: () => { if (selected.size > 0) copySelectedBtn.click(); },
    e: () => { if (selected.size > 0) exportSelectedBtn.click(); },
    d: () => { if (selected.size > 0) deleteSelectedBtn.click(); }
  });

  await loadTypes();
}
