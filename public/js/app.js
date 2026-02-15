import { getAuthMe } from './api.js';
import { renderSidebar, updateSidebarActive } from './components/sidebar.js';
import { renderNotesList } from './views/notes-list.js';
import { renderNotesCalendar } from './views/notes-calendar.js';
import { renderProjects } from './views/projects.js';
import { renderProjectDetail } from './views/project-detail.js';
import { renderProjectTypes } from './views/project-types.js';
import { renderProjectTypeDetail } from './views/project-type-detail.js';
import { renderSettings } from './views/settings.js';
import { renderLogin } from './views/login.js';
import { startNotificationScheduler } from './notification-scheduler.js';

const mainContent = document.getElementById('main-content');
const sidebar = document.getElementById('sidebar');

let currentUser = null;

function parseHash(hash) {
  const [path, query] = hash.split('?');
  const params = {};
  if (query) query.split('&').forEach(p => { const [k, v] = p.split('='); params[k] = decodeURIComponent(v); });
  return { path, params };
}

function applyTheme(theme) {
  const t = theme || 'dark';
  document.documentElement.setAttribute('data-theme', t);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
}

async function checkAuth() {
  try {
    const user = await getAuthMe();
    return user;
  } catch {
    return null;
  }
}

async function route() {
  const { path, params } = parseHash(window.location.hash || '#notes');

  if (!currentUser) {
    // Not authenticated — show login
    sidebar.innerHTML = '';
    sidebar.style.display = 'none';
    document.getElementById('app').classList.add('login-active');
    mainContent.innerHTML = '';
    renderLogin(mainContent, {
      onSuccess: async () => {
        currentUser = await checkAuth();
        if (currentUser) {
          applyTheme(currentUser.theme);
          sidebar.style.display = '';
          document.getElementById('app').classList.remove('login-active');
          renderSidebar(sidebar, { user: currentUser });
          window.location.hash = '#notes';
          route();
        }
      }
    });
    return;
  }

  if (path === '#login') {
    window.location.hash = '#notes';
    return;
  }

  updateSidebarActive(path);
  mainContent.innerHTML = '';

  if (path === '#notes') {
    renderNotesList(mainContent);
  } else if (path === '#calendar') {
    renderNotesCalendar(mainContent);
  } else if (path === '#projects') {
    renderProjects(mainContent);
  } else if (path.startsWith('#projects/')) {
    const id = path.split('/')[1];
    renderProjectDetail(mainContent, id, { initialTab: params.tab });
  } else if (path === '#project-types') {
    renderProjectTypes(mainContent);
  } else if (path.startsWith('#project-types/')) {
    const id = path.split('/')[1];
    renderProjectTypeDetail(mainContent, id, { initialTab: params.tab });
  } else if (path === '#settings') {
    renderSettings(mainContent, { initialTab: params.tab });
  } else {
    renderNotesList(mainContent);
  }
}

// Initialize
(async () => {
  currentUser = await checkAuth();
  if (currentUser) {
    applyTheme(currentUser.theme);
    renderSidebar(sidebar, { user: currentUser });
    startNotificationScheduler();
  }
  window.addEventListener('hashchange', route);
  route();
})();
