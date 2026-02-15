let containerEl = null;

function ensureContainer() {
  if (containerEl) return;
  containerEl = document.createElement('div');
  containerEl.className = 'toast-container';
  document.body.appendChild(containerEl);
}

/**
 * Show a toast notification. Never causes layout shifts (fixed positioning).
 * @param {string} message - The message to display
 * @param {object} [options]
 * @param {'success'|'error'|'info'} [options.type='success']
 * @param {number} [options.duration] - Auto-dismiss in ms (default: 3000, error: 5000)
 */
export function showToast(message, { type = 'success', duration } = {}) {
  ensureContainer();

  if (duration === undefined) {
    duration = type === 'error' ? 5000 : 3000;
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;

  // Click to dismiss early
  toast.addEventListener('click', () => dismiss(toast));

  containerEl.appendChild(toast);

  // Trigger enter animation on next frame
  requestAnimationFrame(() => {
    toast.classList.add('toast-visible');
  });

  // Auto-dismiss
  const timer = setTimeout(() => dismiss(toast), duration);
  toast._timer = timer;
}

function dismiss(toast) {
  if (toast._dismissed) return;
  toast._dismissed = true;
  clearTimeout(toast._timer);
  toast.classList.remove('toast-visible');
  toast.addEventListener('transitionend', () => {
    toast.remove();
  });
  // Fallback removal if transitionend doesn't fire
  setTimeout(() => toast.remove(), 300);
}
