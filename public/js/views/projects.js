import { getProjects, createProject, updateProject, deleteProject } from '../api.js';
import { today, registerHotkeys, debounce, hk } from '../utils.js';
import { renderTimeline } from '../components/timeline.js';
import { confirmModal, promptModal } from '../components/modal.js';
import { createListPage } from '../components/page-layouts.js';

export async function renderProjects(container) {
  const { content } = createListPage(container, {
    title: 'Projects',
    toolbarHtml: `
      <div class="search-bar" style="max-width:260px">
        <input type="text" class="search-input" id="project-search" placeholder="${hk('Search projects...', 'S')}">
      </div>
      <div class="toolbar-spacer"></div>
      <div class="view-toggle zoom-toggle">
        <button class="btn btn-secondary view-toggle-btn active" data-zoom="daily">Daily<span class="hotkey-hint"> (D)</span></button>
        <button class="btn btn-secondary view-toggle-btn" data-zoom="weekly">Weekly<span class="hotkey-hint"> (W)</span></button>
        <button class="btn btn-secondary view-toggle-btn" data-zoom="monthly">Monthly<span class="hotkey-hint"> (M)</span></button>
      </div>
      <button class="btn btn-primary" id="new-project-btn">New Project<span class="hotkey-hint"> (N)</span></button>
    `
  });
  content.innerHTML = '<div id="timeline-mount"></div>';

  const timelineMount = container.querySelector('#timeline-mount');
  const newProjectBtn = container.querySelector('#new-project-btn');
  const zoomBtns = container.querySelectorAll('.zoom-toggle .view-toggle-btn');
  const searchInput = container.querySelector('#project-search');

  let currentZoom = 'daily';
  let currentSearch = '';
  let allProjects = [];

  function setZoom(zoom) {
    currentZoom = zoom;
    zoomBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.zoom === zoom);
    });
    renderFilteredTimeline();
  }

  zoomBtns.forEach(btn => {
    btn.addEventListener('click', () => setZoom(btn.dataset.zoom));
  });

  searchInput.addEventListener('input', debounce(() => {
    currentSearch = searchInput.value.trim().toLowerCase();
    renderFilteredTimeline();
  }));

  function renderFilteredTimeline() {
    let projects = allProjects;
    if (currentSearch) {
      projects = projects.filter(p => p.name.toLowerCase().includes(currentSearch));
    }
    timelineMount.innerHTML = '';
    if (projects.length === 0 && allProjects.length > 0) {
      timelineMount.innerHTML = '<div class="empty-state"><p>No matching projects.</p></div>';
      return;
    }
    renderTimeline(timelineMount, projects, {
      zoom: currentZoom,
      onNavigate, onRename, onDelete, onResize, onColorChange
    });
  }

  const onNavigate = (id) => {
    window.location.hash = `#projects/${id}`;
  };
  const onRename = async (project) => {
    const name = await promptModal('Rename project:', { defaultValue: project.name });
    if (name && name.trim() && name !== project.name) {
      await updateProject(project.id, { name: name.trim() });
      await loadTimeline();
    }
  };
  const onDelete = async (project) => {
    if (await confirmModal(`Delete project "${project.name}"?`, { confirmText: 'Delete', danger: true })) {
      await deleteProject(project.id);
      await loadTimeline();
    }
  };
  const onResize = async (id, date_from, date_until) => {
    await updateProject(id, { date_from, date_until });
    await loadTimeline();
  };
  const onColorChange = async (id, color) => {
    await updateProject(id, { color });
    await loadTimeline();
  };

  async function loadTimeline() {
    try {
      allProjects = await getProjects();
      renderFilteredTimeline();
    } catch (err) {
      timelineMount.innerHTML = '<div class="empty-state"><p>Error loading projects</p></div>';
    }
  }

  async function createNewProject() {
    const name = await promptModal('Project name:', { placeholder: 'e.g. Q1 Planning' });
    if (!name || !name.trim()) return;
    const todayStr = today();
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);
    const date_until = nextWeek.toISOString().slice(0, 10);
    await createProject({ name: name.trim(), date_from: todayStr, date_until });
    await loadTimeline();
  }

  newProjectBtn.addEventListener('click', createNewProject);

  // Hotkeys
  registerHotkeys(container, {
    s: () => searchInput.focus(),
    d: () => setZoom('daily'),
    w: () => setZoom('weekly'),
    m: () => setZoom('monthly'),
    n: () => createNewProject()
  });

  await loadTimeline();
}
