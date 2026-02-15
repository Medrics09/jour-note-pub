import { today } from '../utils.js';

export function renderCalendar(container, { onSelectionChange, noteDateTypes = new Map() }) {
  const state = {
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    selected: new Set(),
    selectionMode: 'single', // single, multiple, range
    rangeStart: null
  };

  const wrapper = document.createElement('div');
  wrapper.className = 'calendar-container';
  container.appendChild(wrapper);

  function render() {
    const todayStr = today();
    const firstDay = new Date(state.year, state.month, 1);
    const lastDay = new Date(state.year, state.month + 1, 0);
    const startDay = (firstDay.getDay() + 6) % 7; // 0=Mon
    const daysInMonth = lastDay.getDate();

    // Previous month days to fill
    const prevMonth = new Date(state.year, state.month, 0);
    const prevDays = prevMonth.getDate();

    const monthName = firstDay.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    wrapper.innerHTML = `
      <div class="calendar-mode-toggle">
        <div class="view-toggle">
          <button class="btn btn-secondary view-toggle-btn${state.selectionMode === 'single' ? ' active' : ''}" data-mode="single">Single<span class="hotkey-hint"> (1)</span></button>
          <button class="btn btn-secondary view-toggle-btn${state.selectionMode === 'multiple' ? ' active' : ''}" data-mode="multiple">Multiple<span class="hotkey-hint"> (2)</span></button>
          <button class="btn btn-secondary view-toggle-btn${state.selectionMode === 'range' ? ' active' : ''}" data-mode="range">Range<span class="hotkey-hint"> (3)</span></button>
        </div>
        <button class="btn btn-danger btn-sm" id="cal-clear">Clear<span class="hotkey-hint"> (X)</span></button>
      </div>
      <div class="calendar-header">
        <button class="btn btn-icon" id="cal-prev">&larr;</button>
        <h3>${monthName}</h3>
        <button class="btn btn-icon" id="cal-next">&rarr;</button>
      </div>
      <div class="calendar-grid">
        <div class="calendar-day-header">Mon</div>
        <div class="calendar-day-header">Tue</div>
        <div class="calendar-day-header">Wed</div>
        <div class="calendar-day-header">Thu</div>
        <div class="calendar-day-header">Fri</div>
        <div class="calendar-day-header">Sat</div>
        <div class="calendar-day-header">Sun</div>
      </div>
    `;

    // Mode toggle buttons
    wrapper.querySelectorAll('.view-toggle-btn[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectionMode = btn.dataset.mode;
        state.selected.clear();
        state.rangeStart = null;
        onSelectionChange([]);
        render();
      });
    });

    wrapper.querySelector('#cal-clear').addEventListener('click', () => clearSelection());

    const grid = wrapper.querySelector('.calendar-grid');

    // Fill previous month trailing days
    for (let i = startDay - 1; i >= 0; i--) {
      const day = prevDays - i;
      const dateStr = formatDateStr(state.year, state.month - 1, day);
      grid.appendChild(createDayCell(day, dateStr, true, todayStr));
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = formatDateStr(state.year, state.month, d);
      grid.appendChild(createDayCell(d, dateStr, false, todayStr));
    }

    // Fill next month days
    const totalCells = startDay + daysInMonth;
    const remaining = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
    for (let d = 1; d <= remaining; d++) {
      const dateStr = formatDateStr(state.year, state.month + 1, d);
      grid.appendChild(createDayCell(d, dateStr, true, todayStr));
    }

    wrapper.querySelector('#cal-prev').addEventListener('click', () => {
      state.month--;
      if (state.month < 0) { state.month = 11; state.year--; }
      render();
    });

    wrapper.querySelector('#cal-next').addEventListener('click', () => {
      state.month++;
      if (state.month > 11) { state.month = 0; state.year++; }
      render();
    });
  }

  function formatDateStr(year, month, day) {
    const d = new Date(Date.UTC(year, month, day));
    return d.toISOString().slice(0, 10);
  }

  function getDatesInRange(a, b) {
    const dates = [];
    const start = a < b ? a : b;
    const end = a < b ? b : a;
    const [sy, sm, sd] = start.split('-').map(Number);
    const [ey, em, ed] = end.split('-').map(Number);
    const startMs = Date.UTC(sy, sm - 1, sd);
    const endMs = Date.UTC(ey, em - 1, ed);
    for (let ms = startMs; ms <= endMs; ms += 86400000) {
      dates.push(new Date(ms).toISOString().slice(0, 10));
    }
    return dates;
  }

  function handleDayClick(dateStr) {
    if (state.selectionMode === 'single') {
      state.selected.clear();
      state.selected.add(dateStr);
    } else if (state.selectionMode === 'multiple') {
      if (state.selected.has(dateStr)) {
        state.selected.delete(dateStr);
      } else {
        state.selected.add(dateStr);
      }
    } else if (state.selectionMode === 'range') {
      if (!state.rangeStart) {
        state.rangeStart = dateStr;
        state.selected.clear();
        state.selected.add(dateStr);
      } else {
        state.selected.clear();
        getDatesInRange(state.rangeStart, dateStr).forEach(d => state.selected.add(d));
        state.rangeStart = null;
      }
    }
    onSelectionChange([...state.selected].sort());
    render();
  }

  function createDayCell(day, dateStr, otherMonth, todayStr) {
    const cell = document.createElement('div');
    cell.className = 'calendar-day';
    cell.textContent = day;
    if (otherMonth) cell.classList.add('other-month');
    if (dateStr === todayStr) cell.classList.add('today');
    if (state.selected.has(dateStr)) cell.classList.add('selected');
    if (state.selectionMode === 'range' && state.rangeStart === dateStr) cell.classList.add('range-start');

    // Render note type indicator dots
    const types = noteDateTypes.get(dateStr);
    if (types && types.size > 0) {
      cell.classList.add('has-notes');
      const dots = document.createElement('span');
      dots.className = 'calendar-day-dots';
      for (const t of ['note', 'meeting', 'chat', 'absent', 'merge_request']) {
        if (types.has(t)) {
          const dot = document.createElement('span');
          dot.className = `calendar-dot note-indicator-${t}`;
          dots.appendChild(dot);
        }
      }
      cell.appendChild(dots);
    }

    cell.addEventListener('click', () => {
      if (document.activeElement) document.activeElement.blur();
      handleDayClick(dateStr);
    });

    return cell;
  }

  function clearSelection() {
    state.selected.clear();
    state.rangeStart = null;
    onSelectionChange([]);
    render();
  }

  render();

  return {
    getSelectedDates: () => [...state.selected].sort(),
    updateNoteDateTypes: (map) => {
      noteDateTypes = map;
      render();
    },
    setSelectionMode: (mode) => {
      state.selectionMode = mode;
      state.selected.clear();
      state.rangeStart = null;
      onSelectionChange([]);
      render();
    },
    clearSelection
  };
}
