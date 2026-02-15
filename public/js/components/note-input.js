import { today, currentTime, registerHotkeys, hk } from '../utils.js';

const TYPES = [
  { key: 'note', label: 'Note', cssClass: 'note-indicator-note' },
  { key: 'meeting', label: 'Meeting', cssClass: 'note-indicator-meeting' },
  { key: 'chat', label: 'Chat', cssClass: 'note-indicator-chat' },
  { key: 'absent', label: 'Absent', cssClass: 'note-indicator-absent' }
];

export function renderNoteInput(container, { onSubmit, dateRange, onFormNote, allowedTypes } = {}) {
  const div = document.createElement('div');
  div.className = 'note-input-bar';
  const defaultDate = dateRange
    ? (today() < dateRange.from ? dateRange.from : today() > dateRange.until ? dateRange.until : today())
    : today();
  div.innerHTML = `
    <div class="note-input-fields">
      <input type="date" class="note-date" value="${defaultDate}"
        ${dateRange ? `min="${dateRange.from}" max="${dateRange.until}"` : ''}>
      <input type="time" class="note-time">
    </div>
    <div class="note-input-row">
      <textarea class="note-textarea" placeholder="${hk('What did you accomplish?', 'A')}" rows="1"></textarea>
      <div class="absent-subtype-selector hidden">
        <select class="absent-type-select">
          <option value="vacation">Vacation</option>
          <option value="sick_leave">Sick Leave</option>
        </select>
      </div>
      <div class="note-type-selector">
        <button class="btn btn-secondary note-type-btn" id="type-toggle">
          <span class="note-indicator note-indicator-note"></span>
          <span class="note-type-label">Note</span><span class="hotkey-hint"> (T)</span>
        </button>
        <div class="note-type-dropdown hidden" id="type-dropdown">
          ${TYPES.map(t => `
            <div class="note-type-option${t.key === 'note' ? ' active' : ''}" data-type="${t.key}">
              <span class="note-indicator ${t.cssClass}"></span>
              <span class="note-type-label">${t.label}</span>${t.key === 'note' ? '<span class="hotkey-hint"> (T)</span>' : ''}
            </div>
          `).join('')}
        </div>
      </div>
      <button class="btn btn-primary note-add-btn">Add<span class="hotkey-hint"> (N)</span></button>
    </div>
  `;

  const textarea = div.querySelector('.note-textarea');
  const dateInput = div.querySelector('.note-date');
  const timeInput = div.querySelector('.note-time');
  const addBtn = div.querySelector('.note-add-btn');
  const typeToggle = div.querySelector('#type-toggle');
  const typeDropdown = div.querySelector('#type-dropdown');
  const absentSubtypeSelector = div.querySelector('.absent-subtype-selector');
  const absentTypeSelect = div.querySelector('.absent-type-select');

  let currentType = 'note';
  let currentAllowed = allowedTypes && allowedTypes.length ? new Set(allowedTypes) : null;

  function isTypeAllowed(key) {
    if (!currentAllowed) return true;
    return currentAllowed.has(key);
  }

  function getVisibleTypes() {
    return TYPES.filter(t => isTypeAllowed(t.key));
  }

  function applyAllowedTypes() {
    typeDropdown.querySelectorAll('.note-type-option').forEach(opt => {
      opt.style.display = isTypeAllowed(opt.dataset.type) ? '' : 'none';
    });
    // If current type is no longer allowed, switch to first allowed
    if (!isTypeAllowed(currentType)) {
      const visible = getVisibleTypes();
      if (visible.length) setType(visible[0].key);
    }
  }

  applyAllowedTypes();

  function setType(typeKey) {
    currentType = typeKey;
    const t = TYPES.find(x => x.key === typeKey);
    const indicator = typeToggle.querySelector('.note-indicator');
    indicator.className = `note-indicator ${t.cssClass}`;
    typeToggle.querySelector('.note-type-label').textContent = t.label;
    typeDropdown.querySelectorAll('.note-type-option').forEach(opt => {
      const isActive = opt.dataset.type === typeKey;
      opt.classList.toggle('active', isActive);
      const hint = opt.querySelector('.hotkey-hint');
      if (hint) hint.remove();
      if (isActive) {
        opt.querySelector('.note-type-label').insertAdjacentHTML('afterend', '<span class="hotkey-hint"> (T)</span>');
      }
    });

    // Show/hide absent subtype selector and textarea
    if (typeKey === 'absent') {
      absentSubtypeSelector.classList.remove('hidden');
      textarea.classList.add('hidden');
    } else {
      absentSubtypeSelector.classList.add('hidden');
      textarea.classList.remove('hidden');
    }
  }

  function cycleType() {
    const visible = getVisibleTypes();
    if (visible.length <= 1) return;
    const idx = visible.findIndex(t => t.key === currentType);
    setType(visible[(idx + 1) % visible.length].key);
  }

  // Toggle dropdown
  typeToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    typeDropdown.classList.toggle('hidden');
  });

  // Select type from dropdown
  typeDropdown.addEventListener('click', (e) => {
    const opt = e.target.closest('.note-type-option');
    if (!opt) return;
    setType(opt.dataset.type);
    typeDropdown.classList.add('hidden');
  });

  // Close dropdown when clicking outside
  document.addEventListener('click', () => {
    typeDropdown.classList.add('hidden');
  });

  async function submit() {
    if (currentType === 'absent') {
      const time = timeInput.value || currentTime();
      await onSubmit({ content: 'Absent', date: dateInput.value, time, type: 'absent', absent_type: absentTypeSelect.value });
      timeInput.value = '';
    } else if (currentType === 'note') {
      const content = textarea.value.trim();
      if (!content) return;
      const time = timeInput.value || currentTime();
      await onSubmit({ content, date: dateInput.value, time });
      textarea.value = '';
      textarea.style.height = 'auto';
      timeInput.value = '';
    } else if (onFormNote) {
      onFormNote(currentType, textarea.value.trim());
    }
  }

  addBtn.addEventListener('click', submit);
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  });

  // Auto-resize textarea
  textarea.addEventListener('input', () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  });

  container.appendChild(div);

  function setAllowedNoteTypes(types) {
    currentAllowed = types && types.length ? new Set(types) : null;
    applyAllowedTypes();
  }

  return {
    focusTextarea: () => textarea.focus(),
    getDraft: () => textarea.value.trim(),
    clearDraft: () => { textarea.value = ''; textarea.style.height = 'auto'; },
    cycleType,
    submit,
    setAllowedNoteTypes
  };
}
