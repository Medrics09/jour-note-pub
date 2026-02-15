import { logout, updateSettings, getSyncStatus } from '../api.js';

const NAV_ITEMS = [
  { label: 'Notes', hash: '#notes' },
  { label: 'Calendar', hash: '#calendar' },
  { label: 'Projects', hash: '#projects' },
  { label: 'Project Types', hash: '#project-types' },
  { label: 'Settings', hash: '#settings' },
];

let _currentUser = null;

export function setSidebarUser(user) {
  _currentUser = user;
}

export function renderSidebar(container, { user } = {}) {
  if (user) _currentUser = user;
  const isDark = (_currentUser && _currentUser.theme) ? _currentUser.theme !== 'light' : true;
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', isDark ? 'dark' : 'light');

  const multiUser = _currentUser && _currentUser.multiUser;

  container.innerHTML = `
    <div class="sidebar-header">
      <svg class="sidebar-logo" xmlns="http://www.w3.org/2000/svg" viewBox="4 0 116 36">
        <path d="M10 4h13l6 6v19a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M23 4v4a2 2 0 0 0 2 2h4" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M11 27C16 27 20 20 21 13" fill="none" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M18 14.7L21 12.5L23 15.3" fill="none" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <text x="42" y="24.5" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="18" font-weight="600" fill="var(--text-primary)" letter-spacing="-0.3"><tspan>Jour</tspan><tspan fill="var(--accent)">Note</tspan></text>
      </svg>
      <div class="theme-toggle">
        <input type="checkbox" id="theme-toggle" ${isDark ? 'checked' : ''}>
        <label for="theme-toggle">
          <svg class="sun" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 496 496">
            <path d="M248,88c-88.224,0-160,71.776-160,160s71.776,160,160,160s160-71.776,160-160S336.224,88,248,88z M248,392c-79.4,0-144-64.6-144-144s64.6-144,144-144s144,64.6,144,144S327.4,392,248,392z"/>
            <rect x="240" width="16" height="72"/>
            <rect x="240" y="424" width="16" height="72"/>
            <rect y="240" width="72" height="16"/>
            <rect x="424" y="240" width="72" height="16"/>
            <rect x="62.097" y="90.096" transform="matrix(0.7071 0.7071 -0.7071 0.7071 98.0963 -40.6334)" width="71.999" height="16"/>
            <rect x="361.881" y="389.915" transform="matrix(-0.7071 -0.7071 0.7071 -0.7071 397.8562 960.6281)" width="71.999" height="16"/>
            <rect x="90.091" y="361.915" transform="matrix(-0.7071 -0.7071 0.7071 -0.7071 -113.9157 748.643)" width="16" height="71.999"/>
            <rect x="389.911" y="62.091" transform="matrix(0.7071 0.7071 -0.7071 0.7071 185.9067 -252.6357)" width="16" height="71.999"/>
          </svg>
          <svg class="moon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 49.739 49.739">
            <path d="M25.068,48.889c-9.173,0-18.017-5.06-22.396-13.804C-3.373,23.008,1.164,8.467,13.003,1.979l2.061-1.129l-0.615,2.268c-1.479,5.459-0.899,11.25,1.633,16.306c2.75,5.493,7.476,9.587,13.305,11.526c5.831,1.939,12.065,1.492,17.559-1.258c0.25-0.125,0.492-0.258,0.734-0.391l2.061-1.13l-0.585,2.252c-1.863,6.873-6.577,12.639-12.933,15.822C32.639,48.039,28.825,48.888,25.068,48.889z M12.002,4.936c-9.413,6.428-12.756,18.837-7.54,29.253c5.678,11.34,19.522,15.945,30.864,10.268c5.154-2.582,9.136-7.012,11.181-12.357c-5.632,2.427-11.882,2.702-17.752,0.748c-6.337-2.108-11.473-6.557-14.463-12.528C11.899,15.541,11.11,10.16,12.002,4.936z"/>
          </svg>
        </label>
      </div>
    </div>
    <ul class="sidebar-nav" id="sidebar-nav"></ul>
    <div class="sidebar-footer">
      <div class="sidebar-sync-status" id="sidebar-sync-status"></div>
      ${multiUser && _currentUser ? `<span class="sidebar-username">${_currentUser.username}</span>` : ''}
      ${multiUser ? `<button class="btn btn-secondary sidebar-logout-btn" id="sidebar-logout-btn">Logout</button>` : ''}
    </div>
    <div class="sidebar-hint">&#8593;&#8595; Navigate</div>
  `;

  // Theme toggle — save to DB
  const themeToggle = container.querySelector('#theme-toggle');
  themeToggle.addEventListener('change', () => {
    const theme = themeToggle.checked ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
    if (_currentUser) _currentUser.theme = theme;
    updateSettings({ theme }).catch(() => {});
  });

  // Logout button
  const logoutBtn = container.querySelector('#sidebar-logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try {
        await logout();
      } catch (_) {}
      window.location.href = '/';
    });
  }

  // Sync status indicator
  function formatTimeUntil(ms) {
    if (ms <= 0) return 'any moment';
    const hours = Math.floor(ms / 3600000);
    const minutes = Math.floor((ms % 3600000) / 60000);
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }

  const syncStatusEl = container.querySelector('#sidebar-sync-status');
  async function updateSyncStatus() {
    try {
      const { lastSyncAt, nextSyncAt } = await getSyncStatus();
      if (!lastSyncAt) {
        syncStatusEl.textContent = '';
        return;
      }
      syncStatusEl.textContent = `Next sync: in ${formatTimeUntil(nextSyncAt - Date.now())}`;
    } catch (_) {
      syncStatusEl.textContent = '';
    }
  }

  updateSyncStatus();
  const syncStatusInterval = setInterval(updateSyncStatus, 60000);

  const syncObserver = new MutationObserver(() => {
    if (!document.body.contains(container)) {
      clearInterval(syncStatusInterval);
      syncObserver.disconnect();
    }
  });
  syncObserver.observe(document.body, { childList: true, subtree: true });

  // Create hamburger button and overlay for mobile
  const app = document.getElementById('app');

  // Remove existing hamburger/overlay if re-rendering
  app.querySelector('.hamburger-btn')?.remove();
  app.querySelector('.sidebar-overlay')?.remove();

  const hamburger = document.createElement('button');
  hamburger.className = 'hamburger-btn';
  hamburger.setAttribute('aria-label', 'Menu');
  hamburger.innerHTML = '<span></span><span></span><span></span>';
  app.appendChild(hamburger);

  const overlay = document.createElement('div');
  overlay.className = 'sidebar-overlay';
  app.appendChild(overlay);

  function closeSidebar() {
    container.classList.remove('open');
    overlay.classList.remove('visible');
  }

  function openSidebar() {
    container.classList.add('open');
    overlay.classList.add('visible');
  }

  hamburger.addEventListener('click', () => {
    if (container.classList.contains('open')) {
      closeSidebar();
    } else {
      openSidebar();
    }
  });

  overlay.addEventListener('click', closeSidebar);

  renderNavItems(closeSidebar);

  // Global arrow key navigation
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    const editable = document.activeElement?.isContentEditable;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || editable) return;

    e.preventDefault();

    const currentHash = (window.location.hash || '#notes').split('?')[0];
    let currentIndex = -1;
    let bestLen = 0;
    NAV_ITEMS.forEach((item, i) => {
      if ((currentHash === item.hash || currentHash.startsWith(item.hash + '/')) && item.hash.length > bestLen) {
        bestLen = item.hash.length;
        currentIndex = i;
      }
    });
    if (currentIndex === -1) currentIndex = 0;

    if (e.key === 'ArrowDown') {
      currentIndex = (currentIndex + 1) % NAV_ITEMS.length;
    } else {
      currentIndex = (currentIndex - 1 + NAV_ITEMS.length) % NAV_ITEMS.length;
    }

    window.location.hash = NAV_ITEMS[currentIndex].hash;
  });
}

function renderNavItems(closeSidebar) {
  const nav = document.getElementById('sidebar-nav');
  if (!nav) return;
  const currentHash = (window.location.hash || '#notes').split('?')[0];
  let bestMatch = '';
  NAV_ITEMS.forEach(item => {
    if (currentHash === item.hash || currentHash.startsWith(item.hash + '/')) {
      if (item.hash.length > bestMatch.length) bestMatch = item.hash;
    }
  });
  nav.innerHTML = NAV_ITEMS.map(item => {
    return `<li class="sidebar-nav-item${item.hash === bestMatch ? ' active' : ''}" data-hash="${item.hash}">${item.label}</li>`;
  }).join('');

  nav.querySelectorAll('.sidebar-nav-item').forEach(el => {
    el.addEventListener('click', () => {
      window.location.hash = el.dataset.hash;
      if (closeSidebar) closeSidebar();
    });
  });
}

export function updateSidebarActive(hash) {
  let bestMatch = '';
  NAV_ITEMS.forEach(item => {
    if (hash === item.hash || hash.startsWith(item.hash + '/')) {
      if (item.hash.length > bestMatch.length) {
        bestMatch = item.hash;
      }
    }
  });

  document.querySelectorAll('.sidebar-nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.hash === bestMatch);
  });
}
