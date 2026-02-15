export function renderFilterChips(container, { onChange, allowedTypes }) {
  const mount = document.createElement('div');
  mount.className = 'filter-chips';
  mount.innerHTML = `
    <button class="filter-chip" data-filter="note"><span class="note-indicator note-indicator-note"></span> Notes<span class="hotkey-hint"> (F)</span></button>
    <button class="filter-chip" data-filter="meeting"><span class="note-indicator note-indicator-meeting"></span> Meetings<span class="hotkey-hint"> (G)</span></button>
    <button class="filter-chip" data-filter="chat"><span class="note-indicator note-indicator-chat"></span> Chat<span class="hotkey-hint"> (H)</span></button>
    <button class="filter-chip" data-filter="absent"><span class="note-indicator note-indicator-absent"></span> Absent<span class="hotkey-hint"> (J)</span></button>
    <button class="filter-chip" data-filter="merge_request"><span class="note-indicator note-indicator-merge_request"></span> MR<span class="hotkey-hint"> (K)</span></button>
  `;
  container.appendChild(mount);

  const activeFilters = new Set();
  let currentAllowed = allowedTypes && allowedTypes.length ? new Set(allowedTypes) : null;

  mount.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => toggle(chip.dataset.filter));
  });

  function applyAllowedTypes() {
    mount.querySelectorAll('.filter-chip').forEach(chip => {
      if (currentAllowed) {
        chip.style.display = currentAllowed.has(chip.dataset.filter) ? '' : 'none';
      } else {
        chip.style.display = '';
      }
    });
  }

  applyAllowedTypes();

  function toggle(name) {
    const chip = mount.querySelector(`.filter-chip[data-filter="${name}"]`);
    if (!chip) return;
    if (currentAllowed && !currentAllowed.has(name)) return;
    if (activeFilters.has(name)) {
      activeFilters.delete(name);
      chip.classList.remove('active');
    } else {
      activeFilters.add(name);
      chip.classList.add('active');
    }
    onChange();
  }

  function getSourceTypeParam() {
    return activeFilters.size ? [...activeFilters].join(',') : '';
  }

  function getActiveTypes() {
    return activeFilters;
  }

  function setAllowedTypes(types) {
    currentAllowed = types && types.length ? new Set(types) : null;
    // Remove any active filters that are no longer allowed
    if (currentAllowed) {
      for (const f of [...activeFilters]) {
        if (!currentAllowed.has(f)) {
          activeFilters.delete(f);
          const chip = mount.querySelector(`.filter-chip[data-filter="${f}"]`);
          if (chip) chip.classList.remove('active');
        }
      }
    }
    applyAllowedTypes();
  }

  return { toggle, getSourceTypeParam, getActiveTypes, setAllowedTypes };
}
