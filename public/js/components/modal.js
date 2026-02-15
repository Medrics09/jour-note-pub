let modalEl = null;

function ensureModal() {
  if (modalEl) return;
  modalEl = document.createElement('div');
  modalEl.className = 'modal-overlay hidden';
  modalEl.innerHTML = `
    <div class="modal-box">
      <div class="modal-body" id="modal-body"></div>
      <div class="modal-actions" id="modal-actions"></div>
    </div>
  `;
  document.body.appendChild(modalEl);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closeModal();
  });
}

function closeModal() {
  if (modalEl) modalEl.classList.add('hidden');
}

/**
 * Show a confirmation dialog. Returns a promise that resolves to true/false.
 */
export function confirmModal(message, { confirmText = 'Confirm', danger = false } = {}) {
  ensureModal();
  return new Promise((resolve) => {
    const body = modalEl.querySelector('#modal-body');
    const actions = modalEl.querySelector('#modal-actions');
    body.textContent = message;
    const confirmHint = danger ? '<span class="hotkey-hint"> (D)</span>' : '';
    actions.innerHTML = `
      <button class="btn btn-secondary" id="modal-cancel">Cancel<span class="hotkey-hint"> (Esc)</span></button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="modal-confirm">${confirmText}${confirmHint}</button>
    `;
    modalEl.classList.remove('hidden');

    const cleanup = (result) => {
      closeModal();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };

    actions.querySelector('#modal-cancel').addEventListener('click', () => cleanup(false));
    actions.querySelector('#modal-confirm').addEventListener('click', () => cleanup(true));

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(false); }
      if (e.key === 'Enter' || (danger && e.key === 'd')) { e.preventDefault(); cleanup(true); }
    };
    document.addEventListener('keydown', onKey);
  });
}

/**
 * Show a prompt dialog with a text input. Returns a promise that resolves to the input value or null.
 */
export function promptModal(message, { placeholder = '', defaultValue = '', confirmText = 'OK' } = {}) {
  ensureModal();
  return new Promise((resolve) => {
    const body = modalEl.querySelector('#modal-body');
    const actions = modalEl.querySelector('#modal-actions');
    body.innerHTML = `
      <div style="margin-bottom:var(--spacing-sm)">${message}</div>
      <input type="text" class="form-input" id="modal-input" placeholder="${placeholder}" value="${defaultValue.replace(/"/g, '&quot;')}">
    `;
    actions.innerHTML = `
      <button class="btn btn-secondary" id="modal-cancel">Cancel<span class="hotkey-hint"> (Esc)</span></button>
      <button class="btn btn-primary" id="modal-confirm">${confirmText}<span class="hotkey-hint"> (Enter)</span></button>
    `;
    modalEl.classList.remove('hidden');

    const input = body.querySelector('#modal-input');
    input.focus();
    input.select();

    const cleanup = (result) => {
      closeModal();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };

    actions.querySelector('#modal-cancel').addEventListener('click', () => cleanup(null));
    actions.querySelector('#modal-confirm').addEventListener('click', () => cleanup(input.value));

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(null); }
      if (e.key === 'Enter') { e.preventDefault(); cleanup(input.value); }
    };
    document.addEventListener('keydown', onKey);
  });
}

/**
 * Show a note creation form modal. Returns a promise resolving to form data or null.
 * @param {'meeting'|'chat'} type
 */
export function noteFormModal(type, { defaultContent = '', dateRange } = {}) {
  ensureModal();
  return new Promise((resolve) => {
    const body = modalEl.querySelector('#modal-body');
    const actions = modalEl.querySelector('#modal-actions');
    const isMeeting = type === 'meeting';
    const titleLabel = isMeeting ? 'Title' : 'Channel';
    const heading = isMeeting ? 'New Meeting Note' : 'New Chat Message';
    let today = new Date().toISOString().slice(0, 10);
    if (dateRange) {
      if (today < dateRange.from) today = dateRange.from;
      else if (today > dateRange.until) today = dateRange.until;
    }
    const now = new Date().toTimeString().slice(0, 5);

    body.innerHTML = `
      <div style="font-weight:600;font-size:15px;margin-bottom:var(--spacing-md)">${heading}</div>
      <div class="form-group">
        <label class="form-label">${titleLabel}</label>
        <input type="text" class="form-input" id="modal-note-title" placeholder="${titleLabel}">
      </div>
      <div class="form-group">
        <label class="form-label">Content</label>
        <textarea class="form-textarea" id="modal-note-content" rows="4" placeholder="Enter content...">${defaultContent.replace(/</g, '&lt;')}</textarea>
      </div>
      <div style="display:flex;gap:var(--spacing-sm)">
        <div class="form-group" style="flex:1">
          <label class="form-label">Date</label>
          <input type="date" class="form-input" id="modal-note-date" value="${today}" ${dateRange ? `min="${dateRange.from}" max="${dateRange.until}"` : ''}>
        </div>
        <div class="form-group" style="flex:1">
          <label class="form-label">Time</label>
          <input type="time" class="form-input" id="modal-note-time" value="${now}">
        </div>
      </div>
    `;
    actions.innerHTML = `
      <button class="btn btn-secondary" id="modal-cancel">Cancel<span class="hotkey-hint"> (Esc)</span></button>
      <button class="btn btn-primary" id="modal-confirm">Create<span class="hotkey-hint"> (Enter)</span></button>
    `;
    modalEl.classList.remove('hidden');

    const titleInput = body.querySelector('#modal-note-title');
    const contentInput = body.querySelector('#modal-note-content');
    const dateInput = body.querySelector('#modal-note-date');
    const timeInput = body.querySelector('#modal-note-time');
    titleInput.focus();

    const cleanup = (result) => {
      closeModal();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };

    const submit = () => {
      const content = contentInput.value.trim();
      if (!content) return;
      cleanup({
        content,
        date: dateInput.value,
        time: timeInput.value,
        type: type === 'meeting' ? 'meeting' : 'chat',
        title: titleInput.value.trim() || undefined
      });
    };

    actions.querySelector('#modal-cancel').addEventListener('click', () => cleanup(null));
    actions.querySelector('#modal-confirm').addEventListener('click', submit);

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(null); }
      if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); submit(); }
    };
    document.addEventListener('keydown', onKey);
  });
}

/**
 * Show a project type creation modal with name and kind selection.
 * Returns { name, kind } or null.
 */
export function createTypeModal() {
  ensureModal();
  return new Promise((resolve) => {
    const body = modalEl.querySelector('#modal-body');
    const actions = modalEl.querySelector('#modal-actions');

    body.innerHTML = `
      <div style="font-weight:600;font-size:15px;margin-bottom:var(--spacing-md)">New Project Type</div>
      <div class="form-group">
        <label class="form-label">Name</label>
        <input type="text" class="form-input" id="modal-type-name" placeholder="e.g. Sprint Review">
      </div>
      <div class="form-group">
        <label class="form-label">Kind</label>
        <div style="display:flex;gap:var(--spacing-md);margin-top:var(--spacing-xs)">
          <label style="display:flex;align-items:center;gap:var(--spacing-xs);cursor:pointer">
            <input type="radio" name="modal-type-kind" value="normal" checked> Normal
          </label>
          <label style="display:flex;align-items:center;gap:var(--spacing-xs);cursor:pointer">
            <input type="radio" name="modal-type-kind" value="ongoing"> Ongoing
          </label>
        </div>
        <div class="form-hint">Ongoing types auto-create projects on a periodic schedule. This cannot be changed later.</div>
      </div>
    `;
    actions.innerHTML = `
      <button class="btn btn-secondary" id="modal-cancel">Cancel<span class="hotkey-hint"> (Esc)</span></button>
      <button class="btn btn-primary" id="modal-confirm">Create<span class="hotkey-hint"> (Enter)</span></button>
    `;
    modalEl.classList.remove('hidden');

    const nameInput = body.querySelector('#modal-type-name');
    nameInput.focus();

    const cleanup = (result) => {
      closeModal();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };

    const submit = () => {
      const name = nameInput.value.trim();
      if (!name) return;
      const kind = body.querySelector('input[name="modal-type-kind"]:checked').value;
      cleanup({ name, kind });
    };

    actions.querySelector('#modal-cancel').addEventListener('click', () => cleanup(null));
    actions.querySelector('#modal-confirm').addEventListener('click', submit);

    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(null); }
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    };
    document.addEventListener('keydown', onKey);
  });
}

/**
 * Show an alert dialog. Returns a promise that resolves when dismissed.
 */
export function alertModal(message) {
  ensureModal();
  return new Promise((resolve) => {
    const body = modalEl.querySelector('#modal-body');
    const actions = modalEl.querySelector('#modal-actions');
    body.textContent = message;
    actions.innerHTML = `<button class="btn btn-primary" id="modal-ok">OK</button>`;
    modalEl.classList.remove('hidden');

    const cleanup = () => { closeModal(); resolve(); };
    actions.querySelector('#modal-ok').addEventListener('click', cleanup);

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') { cleanup(); document.removeEventListener('keydown', onKey); }
    };
    document.addEventListener('keydown', onKey);
  });
}
