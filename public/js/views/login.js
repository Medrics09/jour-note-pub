import { login, register } from '../api.js';
import { escapeHtml } from '../utils.js';

export function renderLogin(container, { onSuccess } = {}) {
  let isRegister = false;

  function render() {
    container.innerHTML = `
      <div class="login-page">
        <div class="login-card">
          <svg class="login-logo" xmlns="http://www.w3.org/2000/svg" viewBox="4 0 116 36">
            <path d="M10 4h13l6 6v19a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M23 4v4a2 2 0 0 0 2 2h4" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M11 27C16 27 20 20 21 13" fill="none" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round"/>
            <path d="M18 14.7L21 12.5L23 15.3" fill="none" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
            <text x="42" y="24.5" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="18" font-weight="600" fill="var(--text-primary)" letter-spacing="-0.3"><tspan>Jour</tspan><tspan fill="var(--accent)">Note</tspan></text>
          </svg>
          <h2 class="login-title">${isRegister ? 'Create Account' : 'Sign In'}</h2>
          <form id="login-form" autocomplete="on">
            <div class="form-group">
              <label class="form-label" for="login-username">Username</label>
              <input type="text" class="form-input" id="login-username" autocomplete="username" required minlength="3" placeholder="Username">
            </div>
            <div class="form-group">
              <label class="form-label" for="login-password">Password</label>
              <input type="password" class="form-input" id="login-password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required placeholder="Password">
            </div>
            ${isRegister ? `
            <div class="form-group">
              <label class="form-label" for="login-confirm">Confirm Password</label>
              <input type="password" class="form-input" id="login-confirm" autocomplete="new-password" required placeholder="Confirm password">
            </div>
            ` : ''}
            <div id="login-error" class="login-error hidden"></div>
            <button type="submit" class="btn btn-primary btn-lg login-submit">${isRegister ? 'Create Account' : 'Sign In'}</button>
          </form>
          <div class="login-toggle">
            ${isRegister
              ? 'Already have an account? <a href="#" id="toggle-mode">Sign in</a>'
              : 'Need an account? <a href="#" id="toggle-mode">Create one</a>'}
          </div>
        </div>
      </div>
    `;

    const form = container.querySelector('#login-form');
    const errorEl = container.querySelector('#login-error');
    const toggleEl = container.querySelector('#toggle-mode');

    toggleEl.addEventListener('click', (e) => {
      e.preventDefault();
      isRegister = !isRegister;
      render();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorEl.classList.add('hidden');

      const username = container.querySelector('#login-username').value.trim();
      const password = container.querySelector('#login-password').value;

      if (isRegister) {
        const confirm = container.querySelector('#login-confirm').value;
        if (password !== confirm) {
          errorEl.textContent = 'Passwords do not match';
          errorEl.classList.remove('hidden');
          return;
        }
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      submitBtn.textContent = isRegister ? 'Creating...' : 'Signing in...';

      try {
        if (isRegister) {
          await register(username, password);
        } else {
          await login(username, password);
        }
        if (onSuccess) onSuccess();
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = isRegister ? 'Create Account' : 'Sign In';
      }
    });

    // Auto-focus username
    container.querySelector('#login-username').focus();
  }

  render();
}
