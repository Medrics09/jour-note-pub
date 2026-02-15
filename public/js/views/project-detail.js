import { getProjectNotes, updateProject, deleteProject, createNote, updateNote, deleteNote, getProjectTypes, getProjectDocuments, uploadProjectDocument, deleteProjectDocument, revealProjectDocuments, getProjectReports, generateProjectReport, deleteProjectReport, getJobStatus, cancelJob, getActiveJob, getSettings } from '../api.js';
import { formatDate, formatDateShort, formatTime, escapeHtml, debounce, registerHotkeys, groupNotesByDate, hk, noteDisplayContent, COLORS, emptyStateHtml, downloadJson, copyWithFeedback, stabilizeBtn } from '../utils.js';
import { createDetailPage } from '../components/page-layouts.js';
import { renderNoteItem } from '../components/note-item.js';
import { renderNoteInput } from '../components/note-input.js';
import { renderFilterChips } from '../components/filter-chips.js';
import { renderTagList } from '../components/tag-list.js';
import { confirmModal, alertModal, noteFormModal } from '../components/modal.js';

export async function renderProjectDetail(container, projectId, { initialTab } = {}) {
  container.innerHTML = emptyStateHtml('Loading...');

  try {
    const [projectNotesResult, projectTypes] = await Promise.all([
      getProjectNotes(projectId),
      getProjectTypes()
    ]);
    const { project, notes, total: initialTotal } = projectNotesResult;

    const hasType = !!project.project_type_id;
    const currentType = hasType ? projectTypes.find(t => t.id === project.project_type_id) : null;
    const canGenerate = hasType && currentType && !!currentType.prompt_template;
    const isOngoingSourced = !!project.source_project_type_id;

    const headerHtml = `
      <div class="project-header">
        <a class="project-back" id="back-link">&larr; Back to Projects</a>
        <div style="display:flex;align-items:center;gap:var(--spacing-sm);flex-wrap:wrap">
          <h2 class="project-name" contenteditable="${isOngoingSourced ? 'false' : 'true'}" id="project-name" style="flex:1">${escapeHtml(project.name)}</h2>
          <div style="display:flex;gap:var(--spacing-xs);flex-shrink:0">
            <button class="btn btn-secondary btn-sm" id="copy-btn">Copy<span class="hotkey-hint"> (C)</span></button>
            <button class="btn btn-secondary btn-sm" id="export-btn">Export<span class="hotkey-hint"> (E)</span></button>
          </div>
        </div>
        <div style="font-size:13px;color:var(--text-secondary);margin-top:2px">${formatDateShort(project.date_from)} &mdash; ${formatDateShort(project.date_until)}</div>
      </div>
    `;

    const tabs = [
      { id: 'settings', label: 'Settings' },
      { id: 'notes', label: 'Notes' },
      { id: 'documents', label: 'Documents' },
      { id: 'reports', label: 'Reports' },
      { id: 'danger-zone', label: 'Danger Zone' }
    ];

    const tabContentHtml = {
      notes: `
        <div class="project-notes-section">
          <div class="toolbar">
            <div class="search-bar">
              <input type="text" class="search-input" placeholder="${hk('Search project notes...', 'S')}">
            </div>
            <div class="toolbar-divider"></div>
            <div id="filter-chips-mount"></div>
            <div class="source-type-info hidden" id="source-type-info">
              Filtered by type: <span id="source-type-info-labels"></span>
            </div>
          </div>
          <div class="notes-container" id="project-notes"></div>
        </div>
      `,
      documents: `
        <div class="section-header">
          <h3>Documents</h3>
          <div style="display:flex;gap:8px">
            <button class="btn btn-secondary btn-sm" id="add-doc-btn">Add File</button>
            <button class="btn btn-secondary btn-sm" id="reveal-docs-btn">Reveal in Finder</button>
          </div>
        </div>
        <input type="file" id="doc-file-input" style="display:none" multiple>
        <div class="documents-list" id="documents-list"></div>
      `,
      reports: `
        <div class="section-header">
          <h3>Reports</h3>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <label class="report-date-label">From <input type="date" class="report-date-input" id="report-date-from" min="${project.date_from}" max="${project.date_until}" title="Start date (empty = project start)"></label>
            <label class="report-date-label">Until <input type="date" class="report-date-input" id="report-date-until" min="${project.date_from}" max="${project.date_until}" title="End date (empty = project end)"></label>
            <label class="toggle-switch">
              <span>Include absent</span>
              <input type="checkbox" id="include-absent-toggle">
            </label>
            <label class="toggle-switch">
              <span>Include chat</span>
              <input type="checkbox" id="include-chat-toggle">
            </label>
            <span class="generate-btn-wrapper ${!canGenerate ? 'has-tooltip' : ''}" data-tooltip="${!hasType ? 'Assign a project type first' : 'Set a prompt template on the project type'}">
              <button class="btn btn-secondary btn-sm" id="copy-prompt-btn" ${!canGenerate ? 'disabled' : ''}>Copy Prompt</button>
              <button class="btn btn-primary btn-sm" id="generate-report-btn" ${!canGenerate ? 'disabled' : ''}>Generate</button>
            </span>
          </div>
        </div>
        <div id="job-output" class="job-log-box">
          <div class="job-log-header" id="job-log-header">
            <span class="job-log-toggle" id="job-log-toggle">&#9654;</span>
            <span class="job-log-status" id="job-log-status">No generation running</span>
            <button class="btn btn-danger btn-xs hidden" id="cancel-job-btn">Cancel</button>
          </div>
          <div class="job-log-body hidden" id="job-log-body">
            <pre id="job-output-text"></pre>
          </div>
        </div>
        <div id="reports-list"></div>
      `,
      settings: `
        <div class="settings-container">
          <div class="settings-section">
            <h3>Dates</h3>
            <div class="project-dates">
              <label>From <input type="date" id="date-from" value="${project.date_from}"></label>
              <label>Until <input type="date" id="date-until" value="${project.date_until}"></label>
            </div>
          </div>
          <div class="settings-section">
            <h3>Project Type</h3>
            <select class="form-select" id="project-type-select">
              <option value="">None</option>
              ${projectTypes.map(t => `<option value="${t.id}" ${project.project_type_id == t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
            </select>
          </div>
          <div class="settings-section">
            <h3>Whitelist</h3>
            <div class="form-hint" style="margin-bottom:8px">Only notes matching at least one keyword are included. Leave empty to include all.</div>
            <div id="project-whitelist-mount"></div>
          </div>
          <div class="settings-section">
            <h3>Blacklist</h3>
            <div class="form-hint" style="margin-bottom:8px">Notes matching any keyword are excluded.</div>
            <div id="project-blacklist-mount"></div>
          </div>
          <div class="settings-section">
            <h3>Color</h3>
            ${isOngoingSourced ? `
            <div class="form-hint">Name and color are managed by the ongoing project type.</div>
            ` : `
            <div class="color-picker" id="project-color-picker">
              ${COLORS.map(c =>
                `<div class="color-picker-swatch${project.color === c ? ' active' : ''}" data-color="${c}" style="background:${c}"></div>`
              ).join('')}
            </div>
            `}
          </div>
        </div>
      `,
      'danger-zone': `
        <div class="settings-container">
          <div class="settings-section danger-zone">
            <h3>Danger Zone</h3>
            <button class="btn btn-danger" id="delete-project-btn">Delete Project</button>
          </div>
        </div>
      `
    };

    createDetailPage(container, {
      headerHtml,
      tabs,
      initialTab: initialTab || 'settings',
      hashBase: `#projects/${projectId}`,
      tabContentHtml,
      tabStyles: { settings: 'overflow:auto', reports: 'overflow:auto' },
      onTabChange: (tab) => { if (tab === 'notes') loadNotes(); }
    });

    if (initialTab === 'notes') loadNotes();

    const backLink = container.querySelector('#back-link');
    const nameEl = container.querySelector('#project-name');
    const dateFromInput = container.querySelector('#date-from');
    const dateUntilInput = container.querySelector('#date-until');
    const projectTypeSelect = container.querySelector('#project-type-select');
    const searchInput = container.querySelector('.search-input');
    const notesEl = container.querySelector('#project-notes');
    const copyBtn = container.querySelector('#copy-btn');
    const exportBtn = container.querySelector('#export-btn');
    const deleteBtn = container.querySelector('#delete-project-btn');

    const addDocBtn = container.querySelector('#add-doc-btn');
    const docFileInput = container.querySelector('#doc-file-input');
    const revealDocsBtn = container.querySelector('#reveal-docs-btn');
    const documentsListEl = container.querySelector('#documents-list');

    const generateReportBtn = container.querySelector('#generate-report-btn');
    const copyPromptBtn = container.querySelector('#copy-prompt-btn');
    const reportsListEl = container.querySelector('#reports-list');
    const reportDateFrom = container.querySelector('#report-date-from');
    const reportDateUntil = container.querySelector('#report-date-until');
    const includeAbsentToggle = container.querySelector('#include-absent-toggle');
    const includeChatToggle = container.querySelector('#include-chat-toggle');

    stabilizeBtn(copyPromptBtn, 'Copy Prompt', 'Building...', 'Copied!', 'Failed');
    stabilizeBtn(generateReportBtn, 'Generate', 'Generating...');

    async function openNoteForm(type, draft = '') {
      const data = await noteFormModal(type, { defaultContent: draft, dateRange: { from: project.date_from, until: project.date_until } });
      if (data) {
        noteInput.clearDraft();
        await createNote(data);
        await loadNotes();
      }
    }

    let currentNotes = notes;
    let currentTotal = initialTotal || notes.length;
    let currentDocs = [];
    let currentSearch = '';
    let activePollInterval = null;

    // Source types helper
    const SOURCE_TYPE_LABELS = { note: 'Notes', meeting: 'Meetings', chat: 'Chat', absent: 'Absent', merge_request: 'MR' };
    function getTypeSourceTypes(typeId) {
      const pt = projectTypes.find(t => t.id === typeId);
      if (!pt || !pt.source_types) return null;
      return pt.source_types.split(',').filter(Boolean);
    }

    const sourceTypeInfoEl = container.querySelector('#source-type-info');
    const sourceTypeInfoLabels = container.querySelector('#source-type-info-labels');

    function updateSourceTypeInfo(typeId) {
      const types = getTypeSourceTypes(typeId);
      if (types && types.length) {
        sourceTypeInfoLabels.textContent = types.map(t => SOURCE_TYPE_LABELS[t] || t).join(', ');
        sourceTypeInfoEl.classList.remove('hidden');
      } else {
        sourceTypeInfoEl.classList.add('hidden');
      }
    }

    // Filter chips
    const initialAllowed = getTypeSourceTypes(project.project_type_id);
    const filterChips = renderFilterChips(container.querySelector('#filter-chips-mount'), {
      onChange: () => loadNotes(),
      allowedTypes: initialAllowed
    });
    updateSourceTypeInfo(project.project_type_id);

    backLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.hash = '#projects';
    });

    // Editable name
    if (!isOngoingSourced) {
      nameEl.addEventListener('blur', async () => {
        const name = nameEl.textContent.trim();
        if (name && name !== project.name) {
          await updateProject(projectId, { name });
          project.name = name;
        }
      });

      nameEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          nameEl.blur();
        }
      });
    }

    // Date changes
    dateFromInput.addEventListener('change', async () => {
      await updateProject(projectId, { date_from: dateFromInput.value });
      project.date_from = dateFromInput.value;
      reportDateFrom.min = project.date_from;
      reportDateUntil.min = project.date_from;
      await loadNotes();
    });

    dateUntilInput.addEventListener('change', async () => {
      await updateProject(projectId, { date_until: dateUntilInput.value });
      project.date_until = dateUntilInput.value;
      reportDateFrom.max = project.date_until;
      reportDateUntil.max = project.date_until;
      await loadNotes();
    });

    // Project type change
    projectTypeSelect.addEventListener('change', async () => {
      const val = projectTypeSelect.value;
      await updateProject(projectId, { project_type_id: val || null });
      project.project_type_id = val || null;
      // Update generate button state
      const wrapper = container.querySelector('.generate-btn-wrapper');
      const selectedType = projectTypes.find(t => t.id === val);
      const ready = !!val && selectedType && !!selectedType.prompt_template;
      generateReportBtn.disabled = !ready;
      copyPromptBtn.disabled = !ready;
      if (ready) {
        wrapper.classList.remove('has-tooltip');
      } else {
        wrapper.dataset.tooltip = !val ? 'Assign a project type first' : 'Set a prompt template on the project type';
        wrapper.classList.add('has-tooltip');
      }
      // Update inherited keywords
      const newTypeKw = getTypeKeywords(val);
      whitelistTagList.setInheritedValues(newTypeKw.whitelist);
      blacklistTagList.setInheritedValues(newTypeKw.blacklist);
      // Update source type filter chips, info line, and note input allowed types
      const newAllowed = getTypeSourceTypes(val);
      filterChips.setAllowedTypes(newAllowed);
      noteInput.setAllowedNoteTypes(newAllowed);
      updateSourceTypeInfo(val);
    });

    // Whitelist / Blacklist tag lists with inherited values from project type
    function getTypeKeywords(typeId) {
      const pt = projectTypes.find(t => t.id === typeId);
      if (!pt) return { whitelist: [], blacklist: [] };
      return {
        whitelist: (pt.whitelist || '').split(',').filter(Boolean),
        blacklist: (pt.blacklist || '').split(',').filter(Boolean)
      };
    }

    const typeKw = getTypeKeywords(project.project_type_id);

    const whitelistTagList = renderTagList(container.querySelector('#project-whitelist-mount'), {
      values: (project.whitelist || '').split(',').filter(Boolean),
      inheritedValues: typeKw.whitelist,
      placeholder: 'Add whitelist keyword...',
      onChange: (vals) => updateProject(projectId, { whitelist: vals.join(',') })
    });

    const blacklistTagList = renderTagList(container.querySelector('#project-blacklist-mount'), {
      values: (project.blacklist || '').split(',').filter(Boolean),
      inheritedValues: typeKw.blacklist,
      placeholder: 'Add blacklist keyword...',
      onChange: (vals) => updateProject(projectId, { blacklist: vals.join(',') })
    });

    // Color picker
    const colorPicker = container.querySelector('#project-color-picker');
    if (colorPicker) {
      colorPicker.addEventListener('click', async (e) => {
        const swatch = e.target.closest('.color-picker-swatch');
        if (!swatch) return;
        const color = swatch.dataset.color;
        await updateProject(projectId, { color });
        project.color = color;
        colorPicker.querySelectorAll('.color-picker-swatch').forEach(s => s.classList.remove('active'));
        swatch.classList.add('active');
      });
    }

    // Delete project
    deleteBtn.addEventListener('click', async () => {
      if (await confirmModal(`Delete project "${project.name}"?`, { confirmText: 'Delete', danger: true })) {
        await deleteProject(projectId);
        window.location.hash = '#projects';
      }
    });

    // Search
    searchInput.addEventListener('input', debounce(() => {
      currentSearch = searchInput.value.trim();
      loadNotes();
    }));

    let currentLabelColors = {};

    async function loadNotes() {
      try {
        const params = {};
        if (currentSearch) params.search = currentSearch;
        const sourceType = filterChips.getSourceTypeParam();
        if (sourceType) params.source_type = sourceType;
        const result = await getProjectNotes(projectId, params);
        currentNotes = result.notes;
        currentTotal = result.total || result.notes.length;
        currentLabelColors = result.label_colors || {};
        renderNotes(currentNotes);
      } catch (err) {
        notesEl.innerHTML = emptyStateHtml('Error loading notes');
      }
    }

    async function loadMoreNotes() {
      try {
        const params = { offset: currentNotes.length };
        if (currentSearch) params.search = currentSearch;
        const sourceType = filterChips.getSourceTypeParam();
        if (sourceType) params.source_type = sourceType;
        const result = await getProjectNotes(projectId, params);
        currentNotes = currentNotes.concat(result.notes);
        currentTotal = result.total || currentNotes.length;
        currentLabelColors = result.label_colors || {};
        renderNotes(currentNotes);
      } catch (err) {
        // ignore
      }
    }

    function renderNotes(notesList) {
      notesEl.innerHTML = '';

      if (notesList.length === 0) {
        notesEl.innerHTML = emptyStateHtml('No notes in this date range.');
        return;
      }

      const groups = groupNotesByDate(notesList);

      Object.keys(groups).sort().forEach(date => {
        const group = document.createElement('div');
        group.className = 'date-group';
        const header = document.createElement('div');
        header.className = 'date-header';
        header.textContent = formatDate(date);
        group.appendChild(header);

        groups[date].forEach(note => {
          group.appendChild(renderNoteItem(note, {
            onUpdate: async (id, data) => { await updateNote(id, data); },
            onDelete: async (id) => { await deleteNote(id); await loadNotes(); },
            labelColors: currentLabelColors
          }));
        });

        notesEl.appendChild(group);
      });

      if (notesList.length < currentTotal) {
        const loadMoreBtn = document.createElement('button');
        loadMoreBtn.className = 'btn btn-secondary btn-sm';
        loadMoreBtn.style.cssText = 'display:block;margin:var(--spacing-md) auto';
        loadMoreBtn.textContent = `Load more (${notesList.length} of ${currentTotal})`;
        loadMoreBtn.addEventListener('click', () => loadMoreNotes());
        notesEl.appendChild(loadMoreBtn);
      }
    }

    // Note input
    const noteInput = renderNoteInput(container.querySelector('.project-notes-section'), {
      onSubmit: async (data) => {
        await createNote(data);
        await loadNotes();
      },
      dateRange: { from: project.date_from, until: project.date_until },
      onFormNote: (type, draft) => openNoteForm(type, draft),
      allowedTypes: initialAllowed
    });

    // Copy
    copyBtn.addEventListener('click', () => {
      let text = currentNotes.map(n => {
        const time = n.time ? ` ${formatTime(n.time)}` : '';
        return `[${n.date}${time}] ${noteDisplayContent(n)}`;
      }).join('\n');
      if (currentDocs.length > 0) {
        text += '\n\nDocuments:\n' + currentDocs.map(d => d.absolute_path).join('\n');
      }
      copyWithFeedback(copyBtn, text, 'Copy<span class="hotkey-hint"> (C)</span>');
    });

    // Export
    exportBtn.addEventListener('click', () => {
      const data = {
        notes: currentNotes,
        documents: currentDocs.map(d => ({ id: d.id, filename: d.filename, absolute_path: d.absolute_path, original_path: d.original_path, created_at: d.created_at }))
      };
      downloadJson(data, `project-${project.name.replace(/\s+/g, '-')}.json`);
    });

    // Hotkeys
    registerHotkeys(container, {
      s: () => searchInput.focus(),
      f: () => filterChips.toggle('note'),
      g: () => filterChips.toggle('meeting'),
      h: () => filterChips.toggle('chat'),
      j: () => filterChips.toggle('absent'),
      k: () => filterChips.toggle('merge_request'),
      a: () => noteInput.focusTextarea(),
      t: () => noteInput.cycleType(),
      n: () => noteInput.submit(),
      c: () => copyBtn.click(),
      e: () => exportBtn.click()
    });

    renderNotes(notes);

    // --- Documents Section ---
    async function loadDocuments() {
      try {
        const docs = await getProjectDocuments(projectId);
        currentDocs = docs;
        renderDocuments(docs);
      } catch (err) {
        documentsListEl.innerHTML = emptyStateHtml('Error loading documents');
      }
    }

    function renderDocuments(docs) {
      documentsListEl.innerHTML = '';
      if (docs.length === 0) {
        documentsListEl.innerHTML = emptyStateHtml('No documents attached.');
        return;
      }
      docs.forEach(doc => {
        const item = document.createElement('div');
        item.className = 'document-item';
        item.innerHTML = `
          <span class="document-name">${escapeHtml(doc.filename)}</span>
          <button class="btn btn-danger btn-sm delete-doc-btn">Delete</button>
        `;
        item.querySelector('.delete-doc-btn').addEventListener('click', async () => {
          await deleteProjectDocument(projectId, doc.id);
          await loadDocuments();
        });
        documentsListEl.appendChild(item);
      });
    }

    addDocBtn.addEventListener('click', () => {
      docFileInput.click();
    });

    docFileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files);
      if (files.length === 0) return;
      for (const file of files) {
        const base64 = await readFileAsBase64(file);
        await uploadProjectDocument(projectId, {
          filename: file.name,
          data: base64
        });
      }
      await loadDocuments();
      docFileInput.value = '';
    });

    function readFileAsBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    revealDocsBtn.addEventListener('click', async () => {
      try {
        await revealProjectDocuments(projectId);
      } catch (err) {
        alertModal('Could not reveal documents: ' + err.message);
      }
    });

    await loadDocuments();

    // --- Reports Section ---
    async function loadReports() {
      try {
        const reports = await getProjectReports(projectId);
        renderReports(reports);
      } catch (err) {
        reportsListEl.innerHTML = emptyStateHtml('Error loading reports');
      }
    }

    function formatReportDate(utcStr) {
      if (!utcStr) return 'Unknown date';
      // SQLite datetime('now') is UTC but without 'Z' suffix — append it
      const d = new Date(utcStr.endsWith('Z') ? utcStr : utcStr + 'Z');
      return d.toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
    }

    function renderReports(reports, expandId) {
      reportsListEl.innerHTML = '';
      if (reports.length === 0) {
        reportsListEl.innerHTML = emptyStateHtml('No reports generated yet.');
        return;
      }
      reports.forEach(c => {
        const dateStr = formatReportDate(c.created_at);
        const isPending = !c.content;
        const isError = c.content && c.content.startsWith('[Error]');
        const shouldExpand = expandId && c.id === expandId;
        const item = document.createElement('div');
        item.className = 'report-item';
        let statusLabel = '';
        if (isPending) statusLabel = ' <span class="report-status pending">(generating...)</span>';
        else if (isError) statusLabel = ' <span class="report-status error">(failed)</span>';
        item.innerHTML = `
          <div class="report-header">
            <span class="report-toggle">${shouldExpand ? '\u25BC' : '\u25B6'}</span>
            <span class="report-title">${dateStr}${statusLabel}</span>
            <button class="btn btn-danger btn-sm delete-report-btn">Delete</button>
          </div>
          <div class="report-body${shouldExpand ? '' : ' hidden'}">
            ${c.content ? `<div class="report-section"><div class="report-section-label">Result <button class="btn btn-secondary btn-xs copy-result-btn">Copy</button></div><div class="report-content">${escapeHtml(c.content)}</div></div>` : ''}
            ${c.prompt ? `<div class="report-section"><div class="report-section-label">Prompt <button class="btn btn-secondary btn-xs copy-prompt-btn">Copy</button></div><div class="report-prompt">${escapeHtml(c.prompt)}</div></div>` : ''}
            ${c.log ? `<div class="report-section"><div class="report-section-label">Process Log <button class="btn btn-secondary btn-xs copy-log-btn">Copy</button></div><div class="report-log">${escapeHtml(c.log)}</div></div>` : ''}
          </div>
        `;
        const header = item.querySelector('.report-header');
        const body = item.querySelector('.report-body');
        const toggle = item.querySelector('.report-toggle');
        header.addEventListener('click', (e) => {
          if (e.target.closest('.delete-report-btn')) return;
          body.classList.toggle('hidden');
          toggle.textContent = body.classList.contains('hidden') ? '\u25B6' : '\u25BC';
        });
        item.querySelector('.delete-report-btn').addEventListener('click', async () => {
          await deleteProjectReport(projectId, c.id);
          await loadReports();
        });
        for (const [sel, text] of [
          ['.copy-result-btn', c.content],
          ['.copy-prompt-btn', c.prompt],
          ['.copy-log-btn', c.log],
        ]) {
          const btn = item.querySelector(sel);
          if (btn) {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              copyWithFeedback(btn, text, 'Copy');
            });
          }
        }
        reportsListEl.appendChild(item);
        if (shouldExpand) {
          item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    }

    const jobOutputEl = container.querySelector('#job-output');
    const jobOutputText = container.querySelector('#job-output-text');
    const jobLogHeader = container.querySelector('#job-log-header');
    const jobLogToggle = container.querySelector('#job-log-toggle');
    const jobLogStatus = container.querySelector('#job-log-status');
    const jobLogBody = container.querySelector('#job-log-body');
    const cancelJobBtn = container.querySelector('#cancel-job-btn');

    let activeReportId = null;
    let logExpanded = false;

    jobLogHeader.addEventListener('click', (e) => {
      if (e.target.closest('#cancel-job-btn')) return;
      if (!jobOutputEl.classList.contains('has-content')) return;
      logExpanded = !logExpanded;
      jobLogBody.classList.toggle('hidden', !logExpanded);
      jobLogToggle.innerHTML = logExpanded ? '&#9660;' : '&#9654;';
      if (logExpanded) {
        jobLogBody.scrollTop = jobLogBody.scrollHeight;
      }
    });

    function formatElapsed(seconds) {
      if (seconds < 60) return `${seconds}s`;
      const m = Math.floor(seconds / 60);
      const s = seconds % 60;
      return `${m}m ${String(s).padStart(2, '0')}s`;
    }

    function setGeneratingState(isGenerating) {
      if (isGenerating) {
        generateReportBtn.disabled = true;
        generateReportBtn.textContent = 'Generating...';
        cancelJobBtn.classList.remove('hidden');
        jobOutputEl.classList.add('generating', 'has-content');
      } else {
        const typeNow = project.project_type_id ? projectTypes.find(t => t.id === project.project_type_id) : null;
        generateReportBtn.disabled = !(typeNow && typeNow.prompt_template);
        generateReportBtn.textContent = 'Generate';
        cancelJobBtn.classList.add('hidden');
        jobOutputEl.classList.remove('generating');
        jobLogStatus.textContent = jobOutputText.textContent ? 'Last generation complete' : 'No generation running';
        if (activePollInterval) {
          clearInterval(activePollInterval);
          activePollInterval = null;
        }
      }
    }

    function startPolling(jobId, startTime) {
      setGeneratingState(true);

      activePollInterval = setInterval(async () => {
        try {
          const status = await getJobStatus(jobId);
          const elapsed = Math.floor((Date.now() - startTime) / 1000);

          jobLogStatus.textContent = `Generating report... (${formatElapsed(elapsed)})`;

          if (status.output) {
            jobOutputText.textContent = status.output;
          } else {
            jobOutputText.textContent = `Waiting for CLI agent response...`;
          }
          jobLogBody.scrollTop = jobLogBody.scrollHeight;

          if (status.done) {
            setGeneratingState(false);
            const reports = await getProjectReports(projectId);
            renderReports(reports, activeReportId);
            activeReportId = null;
          }
        } catch (err) {
          jobOutputText.textContent += `\n\nPolling error: ${err.message}`;
          setGeneratingState(false);
        }
      }, 1000);
    }

    copyPromptBtn.addEventListener('click', async () => {
      copyPromptBtn.disabled = true;
      copyPromptBtn.textContent = 'Building...';
      try {
        const projectType = projectTypes.find(t => t.id === project.project_type_id);
        const resolvedDateFrom = reportDateFrom.value || project.date_from;
        const resolvedDateUntil = reportDateUntil.value || project.date_until;

        // Build server-side filter params — dates, source types, all in SQL
        const noteParams = { all: 'true' };
        if (resolvedDateFrom !== project.date_from) noteParams.date_from = resolvedDateFrom;
        if (resolvedDateUntil !== project.date_until) noteParams.date_until = resolvedDateUntil;
        const excludeTypes = [];
        if (!includeAbsentToggle.checked) excludeTypes.push('absent');
        if (!includeChatToggle.checked) excludeTypes.push('chat');
        if (excludeTypes.length) {
          const st = projectType.source_types
            ? projectType.source_types.split(',').filter(t => !excludeTypes.includes(t))
            : ['note', 'meeting', 'chat', 'merge_request'].filter(t => !excludeTypes.includes(t));
          noteParams.source_type = st.join(',');
        }

        const [{ notes: filteredNotes }, settings] = await Promise.all([
          getProjectNotes(projectId, noteParams),
          getSettings()
        ]);

        const notesText = '<notes>\n' + filteredNotes.map(n => {
          const noteType = !n.type ? 'note' : n.type === 'absent' ? 'absent' : n.type.startsWith('meeting') ? 'meeting' : n.type;
          const attrs = [`date="${n.date}"`];
          if (n.time) attrs.push(`time="${n.time}"`);
          if (n.title) attrs.push(`title="${n.title}"`);
          return `<note type="${noteType}" ${attrs.join(' ')}>\n${noteDisplayContent(n)}\n</note>`;
        }).join('\n') + '\n</notes>';
        const documentPaths = currentDocs.map(d => d.filename).join(' ');
        let prompt = projectType.prompt_template;
        const vars = {
          notes: notesText,
          project_name: project.name,
          date_from: resolvedDateFrom,
          date_until: resolvedDateUntil,
          document_paths: documentPaths,
          user_name: settings.user_name || '',
        };
        for (const [key, value] of Object.entries(vars)) {
          prompt = prompt.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value || '');
        }
        await navigator.clipboard.writeText(prompt);
        copyPromptBtn.textContent = 'Copied!';
        setTimeout(() => { copyPromptBtn.textContent = 'Copy Prompt'; copyPromptBtn.disabled = false; }, 2000);
      } catch (err) {
        copyPromptBtn.textContent = 'Failed';
        setTimeout(() => { copyPromptBtn.textContent = 'Copy Prompt'; copyPromptBtn.disabled = false; }, 2000);
      }
    });

    generateReportBtn.addEventListener('click', async () => {
      setGeneratingState(true);
      jobOutputText.textContent = '';
      jobLogStatus.textContent = 'Starting CLI agent...';

      try {
        const opts = {};
        if (reportDateFrom.value) opts.date_from = reportDateFrom.value;
        if (reportDateUntil.value) opts.date_until = reportDateUntil.value;
        if (includeAbsentToggle.checked) opts.include_absent = true;
        if (includeChatToggle.checked) opts.include_chat = true;
        const { jobId, reportId } = await generateProjectReport(projectId, opts);
        activeReportId = reportId;
        await loadReports();
        startPolling(jobId, Date.now());
      } catch (err) {
        jobLogStatus.textContent = `Failed to start: ${err.message}`;
        setGeneratingState(false);
      }
    });

    cancelJobBtn.addEventListener('click', async () => {
      cancelJobBtn.disabled = true;
      cancelJobBtn.textContent = 'Cancelling...';
      try {
        const { jobId } = await getActiveJob(projectId);
        if (jobId) {
          await cancelJob(jobId);
          jobLogStatus.textContent = 'Generation cancelled';
        }
      } catch (err) {
        jobLogStatus.textContent = `Cancel failed: ${err.message}`;
      }
      cancelJobBtn.disabled = false;
      cancelJobBtn.textContent = 'Cancel';
      setGeneratingState(false);
    });

    await loadReports();

    // Check for an active job on page load and resume polling
    try {
      const { jobId } = await getActiveJob(projectId);
      if (jobId) {
        const status = await getJobStatus(jobId);
        if (!status.done) {
          jobOutputText.textContent = status.output || '';
          startPolling(jobId, status.startedAt || Date.now());
        }
      }
    } catch (_) { /* no active job */ }

  } catch (err) {
    container.innerHTML = emptyStateHtml('Project not found');
  }
}
