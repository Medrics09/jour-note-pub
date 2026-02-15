import { getProjectType, updateProjectType, deleteProjectType, copyProjectType } from '../api.js';
import { escapeHtml, debounce, COLORS, emptyStateHtml } from '../utils.js';
import { createDetailPage } from '../components/page-layouts.js';
import { confirmModal } from '../components/modal.js';
import { renderTagList } from '../components/tag-list.js';

function addDaysLocal(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function daysBetweenLocal(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const da = Date.UTC(ay, am - 1, ad);
  const db = Date.UTC(by, bm - 1, bd);
  return Math.floor((db - da) / (1000 * 60 * 60 * 24));
}

export async function renderProjectTypeDetail(container, typeId, { initialTab } = {}) {
  container.innerHTML = emptyStateHtml('Loading...');

  try {
    const type = await getProjectType(typeId);

    const isReadonly = !!type.readonly;
    const sharedBy = type.shared_by || '';
    const isOngoing = type.kind === 'ongoing';
    const isArchived = isOngoing && !type.is_active && type.has_generated_projects;
    const isActive = isOngoing && !!type.is_active;
    const isDraft = isOngoing && !isActive && !isArchived;

    let kindLabel, kindBadgeClass;
    if (isActive) {
      kindLabel = 'Ongoing \u2014 Active';
      kindBadgeClass = ' kind-badge-ongoing';
    } else if (isArchived) {
      kindLabel = 'Ongoing \u2014 Archived';
      kindBadgeClass = ' kind-badge-archived';
    } else if (isOngoing) {
      kindLabel = 'Ongoing';
      kindBadgeClass = ' kind-badge-ongoing';
    } else {
      kindLabel = 'Normal';
      kindBadgeClass = '';
    }

    const tabs = isReadonly
      ? [{ id: 'settings', label: 'Settings' }]
      : [
          { id: 'settings', label: 'Settings' },
          ...(isOngoing ? [{ id: 'ongoing', label: 'Ongoing' }] : []),
          { id: 'danger-zone', label: 'Danger Zone' }
        ];

    const headerHtml = `
      <div class="project-header">
        <a class="project-back" id="back-link">&larr; Back to Project Types</a>
        <h2 class="project-name" ${isReadonly ? '' : 'contenteditable="true"'} id="type-name">${escapeHtml(type.name)}<span class="kind-badge${kindBadgeClass}" contenteditable="false">${kindLabel}</span></h2>
        ${isReadonly ? `
        <div style="display:flex;align-items:center;gap:8px;margin-top:4px">
          <span style="font-size:13px;color:var(--text-muted)">Shared by ${escapeHtml(sharedBy)}</span>
          <button class="btn btn-secondary btn-sm" id="copy-to-mine-btn">Copy to my types</button>
        </div>
        ` : `
        <div style="margin-top:4px">
          <label class="toggle-switch">
            <span style="font-size:13px">Share with other users</span>
            <input type="checkbox" id="share-toggle" ${type.shared ? 'checked' : ''}>
          </label>
        </div>
        `}
      </div>
    `;

    const tabContentHtml = {
      settings: `
        <div class="settings-container settings-container-medium">
          <div class="settings-section">
            <div class="form-group">
              <label class="form-label">Prompt Template</label>
              <textarea class="form-textarea" id="prompt-template" rows="8" placeholder="Define the prompt template for generating reports..." ${isReadonly ? 'disabled' : ''}>${escapeHtml(type.prompt_template || '')}</textarea>
              ${isReadonly ? '' : `<div class="form-hint" style="margin-top:4px">Available variables: <span class="var-chips" id="prompt-template-vars"></span></div>`}
            </div>
            <div class="form-group">
              <label class="form-label">Source Types</label>
              <div class="form-hint" style="margin-bottom:8px">Limit which note types are included for projects of this type. Leave all unchecked to include everything.</div>
              <div class="source-type-checkboxes" id="source-type-checks">
                <label class="source-type-checkbox toggle-switch"><span class="note-indicator note-indicator-note"></span> <span>Notes</span><input type="checkbox" value="note" ${(type.source_types || '').split(',').includes('note') ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}></label>
                <label class="source-type-checkbox toggle-switch"><span class="note-indicator note-indicator-meeting"></span> <span>Meetings</span><input type="checkbox" value="meeting" ${(type.source_types || '').split(',').includes('meeting') ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}></label>
                <label class="source-type-checkbox toggle-switch"><span class="note-indicator note-indicator-chat"></span> <span>Chat</span><input type="checkbox" value="chat" ${(type.source_types || '').split(',').includes('chat') ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}></label>
                <label class="source-type-checkbox toggle-switch"><span class="note-indicator note-indicator-absent"></span> <span>Absent</span><input type="checkbox" value="absent" ${(type.source_types || '').split(',').includes('absent') ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}></label>
                <label class="source-type-checkbox toggle-switch"><span class="note-indicator note-indicator-merge_request"></span> <span>MR</span><input type="checkbox" value="merge_request" ${(type.source_types || '').split(',').includes('merge_request') ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}></label>
              </div>
            </div>
          </div>
        </div>
      `,
      ...(isOngoing ? { ongoing: `
        <div class="settings-container">
          <div class="settings-section" id="ongoing-settings">
            <div class="form-group">
              <label class="form-label">Start Date</label>
              <input type="date" class="form-input" id="ongoing-start-date" value="${type.start_date || ''}" style="max-width:220px" ${isActive || isArchived ? 'disabled' : ''}>
              <div class="form-hint">The date when the first period begins. Cannot be changed after activation.</div>
            </div>
            <div class="form-group">
              <label class="form-label">Period Length</label>
              <div style="display:flex;align-items:center;gap:var(--spacing-sm)">
                <input type="number" class="form-input" id="ongoing-period-days" min="1" value="${type.period_days || 7}" style="max-width:100px" ${isActive || isArchived ? 'disabled' : ''}>
                <span style="color:var(--text-secondary);font-size:13px">days</span>
              </div>
              <div class="form-hint">How many days each generated project covers. Cannot be changed after activation.</div>
            </div>
            <div class="form-group">
              <label class="form-label">End Date (optional)</label>
              <input type="date" class="form-input" id="ongoing-end-date" value="${type.end_date || ''}" style="max-width:220px" ${isArchived ? 'disabled' : ''}>
              <div class="form-hint">Periods ending after this date will not be created. Can be changed while active.</div>
            </div>
            <div class="form-group">
              <label class="form-label">Generated Project Name</label>
              <input type="text" class="form-input" id="ongoing-generated-name" placeholder="e.g. Weekly Review" value="${escapeHtml(type.generated_name || '')}" ${isArchived ? 'disabled' : ''}>
              <div class="form-hint">Name assigned to each generated project. Can be changed while active — updates all existing generated projects.</div>
            </div>
            <div class="form-group">
              <label class="form-label">Generated Project Color</label>
              ${isArchived ? `<div style="color:var(--text-muted);font-size:13px">Disabled for archived types.</div>` : `
              <div class="color-picker" id="ongoing-color-picker">
                ${COLORS.map(c =>
                  `<div class="color-picker-swatch${type.generated_color === c ? ' active' : ''}" data-color="${c}" style="background:${c}"></div>`
                ).join('')}
              </div>
              <div class="form-hint">Color assigned to each generated project. Can be changed while active — updates all existing generated projects.</div>
              `}
            </div>
            <div class="form-group">
              <label class="form-label">Whitelist</label>
              <div class="form-hint" style="margin-bottom:8px">Keywords inherited by all projects of this type. Can be changed while active.</div>
              <div id="type-whitelist-mount"></div>
            </div>
            <div class="form-group">
              <label class="form-label">Blacklist</label>
              <div class="form-hint" style="margin-bottom:8px">Keywords inherited by all projects of this type. Can be changed while active.</div>
              <div id="type-blacklist-mount"></div>
            </div>
            ${isArchived ? `
            <div style="padding:var(--spacing-md);background:var(--bg-tertiary);border:1px solid var(--border-color);border-radius:var(--radius);color:var(--text-secondary);font-size:13px">
              This type has been archived. To create a similar type, use Copy from the list view.
            </div>
            ` : ''}
            <div class="project-actions">
              ${isDraft ? `
              <span class="generate-btn-wrapper" id="activate-btn-wrapper" data-tooltip="Set a start date and generated project name to activate">
                <button class="btn btn-primary" id="toggle-active-btn">Activate</button>
              </span>
              ` : ''}
              ${isActive ? `
              <button class="btn btn-danger" id="toggle-active-btn">Deactivate</button>
              ` : ''}
            </div>
          </div>
        </div>
      ` } : {}),
      'danger-zone': `
        <div class="settings-container">
          <div class="settings-section danger-zone">
            <h3>Danger Zone</h3>
            <button class="btn btn-danger" id="delete-type-btn">Delete Project Type</button>
          </div>
        </div>
      `
    };

    createDetailPage(container, {
      headerHtml,
      tabs,
      initialTab,
      hashBase: `#project-types/${typeId}`,
      tabContentHtml,
      tabStyles: { settings: 'overflow:auto', ...(isOngoing ? { ongoing: 'overflow:auto' } : {}) }
    });

    const backLink = container.querySelector('#back-link');
    const nameEl = container.querySelector('#type-name');
    const promptTemplateEl = container.querySelector('#prompt-template');
    const deleteBtn = container.querySelector('#delete-type-btn');

    // Variable chips — click to insert at cursor in prompt template textarea
    const varChipsEl = container.querySelector('#prompt-template-vars');
    if (varChipsEl) {
      const TEMPLATE_VARS = ['notes', 'document_paths', 'user_name', 'project_name', 'date_from', 'date_until'];
      for (const v of TEMPLATE_VARS) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'var-chip';
        chip.textContent = `{{${v}}}`;
        chip.addEventListener('click', () => {
          const tag = `{{${v}}}`;
          const start = promptTemplateEl.selectionStart;
          const end = promptTemplateEl.selectionEnd;
          const before = promptTemplateEl.value.slice(0, start);
          const after = promptTemplateEl.value.slice(end);
          promptTemplateEl.value = before + tag + after;
          promptTemplateEl.focus();
          const newPos = start + tag.length;
          promptTemplateEl.setSelectionRange(newPos, newPos);
          promptTemplateEl.dispatchEvent(new Event('input'));
        });
        varChipsEl.appendChild(chip);
      }
    }

    backLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.location.hash = '#project-types';
    });

    // Share toggle (for owned types)
    const shareToggle = container.querySelector('#share-toggle');
    if (shareToggle) {
      shareToggle.addEventListener('change', async () => {
        await updateProjectType(typeId, { shared: shareToggle.checked ? 1 : 0 });
      });
    }

    // Copy to my types (for shared types from other users)
    const copyToMineBtn = container.querySelector('#copy-to-mine-btn');
    if (copyToMineBtn) {
      copyToMineBtn.addEventListener('click', async () => {
        const result = await copyProjectType(typeId);
        window.location.hash = `#project-types/${result.id}`;
      });
    }

    // If readonly, skip all editing handlers
    if (isReadonly) return;

    nameEl.addEventListener('blur', async () => {
      const badge = nameEl.querySelector('.kind-badge');
      const name = Array.from(nameEl.childNodes).filter(n => n !== badge).map(n => n.textContent).join('').trim();
      if (name && name !== type.name) {
        await updateProjectType(typeId, { name });
        type.name = name;
      }
    });

    nameEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        nameEl.blur();
      }
    });

    const savePromptTemplate = debounce(async () => {
      await updateProjectType(typeId, { prompt_template: promptTemplateEl.value });
    }, 500);

    promptTemplateEl.addEventListener('input', savePromptTemplate);
    promptTemplateEl.addEventListener('blur', async () => {
      await updateProjectType(typeId, { prompt_template: promptTemplateEl.value });
    });

    // Source type checkboxes
    const sourceTypeChecks = container.querySelector('#source-type-checks');
    sourceTypeChecks.addEventListener('change', async () => {
      const checked = [...sourceTypeChecks.querySelectorAll('input:checked')].map(cb => cb.value);
      await updateProjectType(typeId, { source_types: checked.join(',') });
    });

    deleteBtn.addEventListener('click', async () => {
      if (await confirmModal(`Delete project type "${type.name}"?`, { confirmText: 'Delete', danger: true })) {
        await deleteProjectType(typeId);
        window.location.hash = '#project-types';
      }
    });

    // Ongoing-specific settings
    if (isOngoing) {
      const startDateEl = container.querySelector('#ongoing-start-date');
      const periodDaysEl = container.querySelector('#ongoing-period-days');
      const endDateEl = container.querySelector('#ongoing-end-date');
      const generatedNameEl = container.querySelector('#ongoing-generated-name');
      const colorPicker = container.querySelector('#ongoing-color-picker');
      const toggleActiveBtn = container.querySelector('#toggle-active-btn');
      const activateBtnWrapper = container.querySelector('#activate-btn-wrapper');

      // Set end date minimum based on state; auto-correct if invalid
      function updateEndDateMin() {
        if (!endDateEl || isArchived) return;
        const days = type.period_days && type.period_days >= 1 ? type.period_days : 7;
        if (type.start_date) {
          let minEnd;
          if (isActive) {
            // Active: minimum is after the next full period
            const today = new Date().toISOString().slice(0, 10);
            const daysSinceStart = daysBetweenLocal(type.start_date, today);
            const currentPeriod = daysSinceStart >= 0 ? Math.floor(daysSinceStart / days) : 0;
            minEnd = addDaysLocal(type.start_date, (currentPeriod + 2) * days - 1);
          } else {
            // Draft: at least 1 full period after start
            minEnd = addDaysLocal(type.start_date, days - 1);
          }
          endDateEl.min = minEnd;
          // Auto-correct end date if it's now before the minimum
          if (endDateEl.value && endDateEl.value < minEnd) {
            endDateEl.value = minEnd;
            type.end_date = minEnd;
            updateProjectType(typeId, { end_date: minEnd });
          }
        }
      }
      updateEndDateMin();

      function canActivate() {
        return !!(type.start_date && type.generated_name && type.generated_name.trim());
      }

      function updateActivateBtn() {
        if (!activateBtnWrapper) return;
        const ready = canActivate();
        if (toggleActiveBtn) {
          toggleActiveBtn.disabled = !ready;
        }
        activateBtnWrapper.classList.toggle('has-tooltip', !ready);
      }

      if (isDraft) {
        updateActivateBtn();
      }

      if (!isArchived) {
        startDateEl.addEventListener('change', async () => {
          await updateProjectType(typeId, { start_date: startDateEl.value });
          type.start_date = startDateEl.value;
          updateEndDateMin();
          if (isDraft) updateActivateBtn();
        });

        const savePeriod = debounce(async () => {
          const val = parseInt(periodDaysEl.value);
          if (val >= 1) {
            await updateProjectType(typeId, { period_days: val });
            type.period_days = val;
            updateEndDateMin();
          }
        }, 500);
        periodDaysEl.addEventListener('input', savePeriod);

        endDateEl.addEventListener('change', async () => {
          await updateProjectType(typeId, { end_date: endDateEl.value });
          type.end_date = endDateEl.value;
        });

        const saveGeneratedName = debounce(async () => {
          await updateProjectType(typeId, { generated_name: generatedNameEl.value });
          type.generated_name = generatedNameEl.value;
          if (isDraft) updateActivateBtn();
        }, 500);
        generatedNameEl.addEventListener('input', saveGeneratedName);

        if (colorPicker) {
          colorPicker.addEventListener('click', async (e) => {
            const swatch = e.target.closest('.color-picker-swatch');
            if (!swatch) return;
            const color = swatch.dataset.color;
            await updateProjectType(typeId, { generated_color: color });
            type.generated_color = color;
            colorPicker.querySelectorAll('.color-picker-swatch').forEach(s => s.classList.remove('active'));
            swatch.classList.add('active');
          });
        }
      }

      // Whitelist / Blacklist
      renderTagList(container.querySelector('#type-whitelist-mount'), {
        values: (type.whitelist || '').split(',').filter(Boolean),
        placeholder: 'Add whitelist keyword...',
        onChange: (vals) => updateProjectType(typeId, { whitelist: vals.join(',') }),
        readOnly: isArchived
      });

      renderTagList(container.querySelector('#type-blacklist-mount'), {
        values: (type.blacklist || '').split(',').filter(Boolean),
        placeholder: 'Add blacklist keyword...',
        onChange: (vals) => updateProjectType(typeId, { blacklist: vals.join(',') }),
        readOnly: isArchived
      });

      if (toggleActiveBtn && !isArchived) {
        toggleActiveBtn.addEventListener('click', async () => {
          if (type.is_active) {
            const confirmed = await confirmModal(
              'Deactivating this type will stop generating new projects. Existing generated projects will not be deleted and the type cannot be reactivated afterwards. Are you sure?',
              { confirmText: 'Deactivate', danger: true }
            );
            if (!confirmed) return;
          }
          const newActive = type.is_active ? 0 : 1;
          await updateProjectType(typeId, { is_active: newActive });
          // Re-render the whole view to reflect state change, staying on the ongoing tab
          renderProjectTypeDetail(container, typeId, { initialTab: 'ongoing' });
        });
      }
    }

  } catch (err) {
    container.innerHTML = emptyStateHtml('Project type not found');
  }
}
