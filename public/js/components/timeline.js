import { showContextMenu } from './context-menu.js';
import { today, COLORS, emptyStateHtml } from '../utils.js';

export function renderTimeline(container, projects, { onNavigate, onRename, onDelete, onResize, onColorChange, zoom = 'daily' }) {
  if (projects.length === 0) {
    container.innerHTML = emptyStateHtml('No projects yet. Create one to get started.');
    return;
  }

  // Build a color map based on project type
  const typeColorMap = {};
  let colorIndex = 1;
  projects.forEach(p => {
    const typeName = p.project_type_name || null;
    if (typeName && !(typeName in typeColorMap)) {
      typeColorMap[typeName] = COLORS[colorIndex % COLORS.length];
      colorIndex++;
    }
  });
  const defaultColor = COLORS[0];

  // Calculate date range for the timeline
  const allDates = projects.flatMap(p => [p.date_from, p.date_until]);
  const todayStr = today();
  allDates.push(todayStr);

  let minDate = new Date(Math.min(...allDates.map(d => new Date(d + 'T00:00:00'))));
  let maxDate = new Date(Math.max(...allDates.map(d => new Date(d + 'T00:00:00'))));

  minDate.setDate(minDate.getDate() - 7);
  maxDate.setDate(maxDate.getDate() + 14);

  const zoomConfig = getZoomConfig(zoom, minDate, maxDate, todayStr);

  // === Two-column layout: names (fixed) | gantt (scrollable) ===
  const wrapper = document.createElement('div');
  wrapper.className = 'timeline-wrapper';

  // -- Left column: project names --
  const namesCol = document.createElement('div');
  namesCol.className = 'timeline-names';

  // Empty header cell to align with the gantt header
  const namesHeader = document.createElement('div');
  namesHeader.className = 'timeline-names-header';
  namesCol.appendChild(namesHeader);

  const namesBody = document.createElement('div');
  namesBody.className = 'timeline-names-body';

  projects.forEach((project) => {
    const typeName = project.project_type_name || null;
    const barColor = project.color || (typeName ? typeColorMap[typeName] : defaultColor);

    const nameRow = document.createElement('div');
    nameRow.className = 'timeline-name-row';
    nameRow.addEventListener('click', () => onNavigate(project.id));

    const dot = document.createElement('span');
    dot.className = 'timeline-name-dot';
    dot.style.background = barColor;
    nameRow.appendChild(dot);

    const label = document.createElement('span');
    label.className = 'timeline-name-label';
    label.textContent = typeName ? `${project.name} (${typeName})` : project.name;
    label.title = label.textContent;
    nameRow.appendChild(label);

    namesBody.appendChild(nameRow);
  });

  namesCol.appendChild(namesBody);
  wrapper.appendChild(namesCol);

  // -- Right column: gantt chart (scrollable) --
  const ganttCol = document.createElement('div');
  ganttCol.className = 'timeline-gantt';

  // Header
  const header = document.createElement('div');
  header.className = 'timeline-header';
  header.style.width = zoomConfig.totalWidth + 'px';

  zoomConfig.columns.forEach(col => {
    const dayEl = document.createElement('div');
    dayEl.className = 'timeline-header-day';
    dayEl.style.minWidth = col.width + 'px';
    if (col.isWeekend) dayEl.classList.add('weekend');
    if (col.isToday) dayEl.classList.add('today');
    if (col.isMonth) dayEl.classList.add('is-month');
    if (col.label.includes('\n')) {
      const [wd, num] = col.label.split('\n');
      dayEl.innerHTML = `<span class="timeline-header-wd">${wd}</span>${num}`;
    } else {
      dayEl.textContent = col.label;
    }
    header.appendChild(dayEl);
  });

  ganttCol.appendChild(header);

  // Body
  const body = document.createElement('div');
  body.className = 'timeline-body';
  body.style.width = zoomConfig.totalWidth + 'px';

  projects.forEach((project) => {
    const row = document.createElement('div');
    row.className = 'timeline-row';

    const fromDate = new Date(project.date_from + 'T00:00:00');
    const untilDate = new Date(project.date_until + 'T00:00:00');
    const { left, width } = getBarPosition(zoom, fromDate, untilDate, minDate, zoomConfig);

    const bar = document.createElement('div');
    bar.className = 'timeline-bar';
    bar.style.left = left + 'px';
    bar.style.width = width + 'px';

    const typeName = project.project_type_name || null;
    bar.style.background = project.color || (typeName ? typeColorMap[typeName] : defaultColor);

    // Left drag handle
    const handleLeft = document.createElement('div');
    handleLeft.className = 'drag-handle drag-handle-left';
    bar.appendChild(handleLeft);

    // Right drag handle
    const handleRight = document.createElement('div');
    handleRight.className = 'drag-handle drag-handle-right';
    bar.appendChild(handleRight);

    // Click to navigate
    bar.addEventListener('click', (e) => {
      if (e.target.classList.contains('drag-handle')) return;
      onNavigate(project.id);
    });

    // Right-click context menu
    bar.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const menuItems = [
        { label: 'Rename', action: () => onRename(project) },
        {
          type: 'color-picker',
          label: 'Change Color',
          colors: COLORS,
          activeColor: project.color || null,
          onSelect: (color) => {
            if (onColorChange) onColorChange(project.id, color);
          }
        },
        { label: 'Delete', danger: true, action: () => onDelete(project) }
      ];
      showContextMenu(e.clientX, e.clientY, menuItems);
    });

    setupDragResize(handleLeft, handleRight, bar, project, minDate, onResize, zoom, zoomConfig);

    row.appendChild(bar);
    body.appendChild(row);
  });

  ganttCol.appendChild(body);
  wrapper.appendChild(ganttCol);
  container.appendChild(wrapper);

  // Sync vertical scroll between names and gantt columns
  let syncing = false;
  ganttCol.addEventListener('scroll', () => {
    if (syncing) return;
    syncing = true;
    namesCol.scrollTop = ganttCol.scrollTop;
    syncing = false;
  });
  namesCol.addEventListener('scroll', () => {
    if (syncing) return;
    syncing = true;
    ganttCol.scrollTop = namesCol.scrollTop;
    syncing = false;
  });

  // Scroll to today
  const todayOffset = getBarPosition(zoom, new Date(todayStr + 'T00:00:00'), new Date(todayStr + 'T00:00:00'), minDate, zoomConfig);
  ganttCol.scrollLeft = Math.max(0, todayOffset.left - ganttCol.clientWidth / 2);
}

function getZoomConfig(zoom, minDate, maxDate, todayStr) {
  if (zoom === 'weekly') {
    return getWeeklyConfig(minDate, maxDate, todayStr);
  } else if (zoom === 'monthly') {
    return getMonthlyConfig(minDate, maxDate, todayStr);
  }
  return getDailyConfig(minDate, maxDate, todayStr);
}

function getDailyConfig(minDate, maxDate, todayStr) {
  const COL_WIDTH = 40;
  const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const totalDays = Math.ceil((maxDate - minDate) / (1000 * 60 * 60 * 24)) + 1;
  const columns = [];
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(minDate);
    d.setDate(d.getDate() + i);
    const dateStr = d.toISOString().slice(0, 10);
    let label;
    if (d.getDate() === 1) {
      label = d.toLocaleDateString('en-US', { month: 'short' });
    } else {
      label = WEEKDAY_LETTERS[d.getDay()] + '\n' + d.getDate();
    }
    columns.push({
      width: COL_WIDTH,
      label,
      isWeekend: d.getDay() === 0 || d.getDay() === 6,
      isToday: dateStr === todayStr,
      isMonth: d.getDate() === 1
    });
  }
  return { columns, totalWidth: totalDays * COL_WIDTH, colWidth: COL_WIDTH, type: 'daily' };
}

function getWeeklyConfig(minDate, maxDate, todayStr) {
  const COL_WIDTH = 40;
  const start = new Date(minDate);
  const day = start.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  start.setDate(start.getDate() + diff);

  const columns = [];
  const d = new Date(start);
  while (d <= maxDate) {
    const weekNum = getISOWeek(d);
    const isFirstWeekOfMonth = d.getDate() <= 7;
    let label;
    if (isFirstWeekOfMonth) {
      label = d.toLocaleDateString('en-US', { month: 'short' });
    } else {
      label = `W${weekNum}`;
    }
    const weekEnd = new Date(d);
    weekEnd.setDate(weekEnd.getDate() + 6);
    const todayD = new Date(todayStr + 'T00:00:00');
    columns.push({
      width: COL_WIDTH,
      label,
      isWeekend: false,
      isToday: todayD >= d && todayD <= weekEnd,
      isMonth: isFirstWeekOfMonth,
      startDate: new Date(d)
    });
    d.setDate(d.getDate() + 7);
  }
  return { columns, totalWidth: columns.length * COL_WIDTH, colWidth: COL_WIDTH, type: 'weekly', weekStart: start };
}

function getMonthlyConfig(minDate, maxDate, todayStr) {
  const COL_WIDTH = 60;
  const columns = [];
  const d = new Date(minDate.getFullYear(), minDate.getMonth(), 1);
  const todayD = new Date(todayStr + 'T00:00:00');
  while (d <= maxDate) {
    columns.push({
      width: COL_WIDTH,
      label: d.toLocaleDateString('en-US', { month: 'short' }),
      isWeekend: false,
      isToday: todayD.getFullYear() === d.getFullYear() && todayD.getMonth() === d.getMonth(),
      startDate: new Date(d)
    });
    d.setMonth(d.getMonth() + 1);
  }
  return { columns, totalWidth: columns.length * COL_WIDTH, colWidth: COL_WIDTH, type: 'monthly' };
}

function getBarPosition(zoom, fromDate, untilDate, minDate, config) {
  if (zoom === 'weekly') {
    const msPerDay = 1000 * 60 * 60 * 24;
    const startDays = (fromDate - config.weekStart) / msPerDay;
    const endDays = (untilDate - config.weekStart) / msPerDay;
    const left = (startDays / 7) * config.colWidth;
    const width = Math.max(config.colWidth / 7, ((endDays - startDays + 1) / 7) * config.colWidth);
    return { left, width };
  } else if (zoom === 'monthly') {
    const startMonthOffset = (fromDate.getFullYear() - config.columns[0].startDate.getFullYear()) * 12 +
      (fromDate.getMonth() - config.columns[0].startDate.getMonth());
    const startDayFraction = (fromDate.getDate() - 1) / daysInMonth(fromDate);
    const endMonthOffset = (untilDate.getFullYear() - config.columns[0].startDate.getFullYear()) * 12 +
      (untilDate.getMonth() - config.columns[0].startDate.getMonth());
    const endDayFraction = untilDate.getDate() / daysInMonth(untilDate);
    const left = (startMonthOffset + startDayFraction) * config.colWidth;
    const right = (endMonthOffset + endDayFraction) * config.colWidth;
    return { left, width: Math.max(config.colWidth * 0.1, right - left) };
  }
  const msPerDay = 1000 * 60 * 60 * 24;
  const startOffset = Math.ceil((fromDate - minDate) / msPerDay);
  const duration = Math.ceil((untilDate - fromDate) / msPerDay) + 1;
  return { left: startOffset * config.colWidth, width: duration * config.colWidth };
}

function daysInMonth(date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

function getISOWeek(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const yearStart = new Date(d.getFullYear(), 0, 4);
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}

function setupDragResize(handleLeft, handleRight, bar, project, minDate, onResize, zoom, config) {
  let dragging = null;
  let startX = 0;
  let origLeft = 0;
  let origWidth = 0;

  const snapWidth = config.colWidth;

  function onMouseDown(side) {
    return (e) => {
      e.stopPropagation();
      e.preventDefault();
      dragging = side;
      startX = e.clientX;
      origLeft = parseFloat(bar.style.left);
      origWidth = parseFloat(bar.style.width);
      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    };
  }

  function onMouseMove(e) {
    const dx = e.clientX - startX;

    if (zoom === 'daily') {
      const daysDelta = Math.round(dx / snapWidth);
      if (dragging === 'left') {
        const newLeft = origLeft + daysDelta * snapWidth;
        const newWidth = origWidth - daysDelta * snapWidth;
        if (newWidth >= snapWidth) {
          bar.style.left = newLeft + 'px';
          bar.style.width = newWidth + 'px';
        }
      } else {
        const newWidth = origWidth + daysDelta * snapWidth;
        if (newWidth >= snapWidth) {
          bar.style.width = newWidth + 'px';
        }
      }
    } else {
      if (dragging === 'left') {
        const newLeft = origLeft + dx;
        const newWidth = origWidth - dx;
        if (newWidth >= snapWidth * 0.5) {
          bar.style.left = newLeft + 'px';
          bar.style.width = newWidth + 'px';
        }
      } else {
        const newWidth = origWidth + dx;
        if (newWidth >= snapWidth * 0.5) {
          bar.style.width = newWidth + 'px';
        }
      }
    }
  }

  function onMouseUp() {
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', onMouseUp);

    const newLeft = parseFloat(bar.style.left);
    const newWidth = parseFloat(bar.style.width);

    let dateFrom, dateUntil;

    if (zoom === 'weekly') {
      const startDays = Math.round((newLeft / config.colWidth) * 7);
      const durationDays = Math.max(1, Math.round((newWidth / config.colWidth) * 7));
      const newFrom = new Date(config.weekStart);
      newFrom.setDate(newFrom.getDate() + startDays);
      const newUntil = new Date(newFrom);
      newUntil.setDate(newUntil.getDate() + durationDays - 1);
      dateFrom = newFrom.toISOString().slice(0, 10);
      dateUntil = newUntil.toISOString().slice(0, 10);
    } else if (zoom === 'monthly') {
      const startMonths = newLeft / config.colWidth;
      const endMonths = (newLeft + newWidth) / config.colWidth;
      const baseDate = config.columns[0].startDate;
      const newFrom = new Date(baseDate.getFullYear(), baseDate.getMonth() + Math.round(startMonths), 1);
      const endMonth = Math.round(endMonths);
      const newUntil = new Date(baseDate.getFullYear(), baseDate.getMonth() + endMonth, 0);
      dateFrom = newFrom.toISOString().slice(0, 10);
      dateUntil = newUntil.toISOString().slice(0, 10);
    } else {
      const startDays = Math.round(newLeft / snapWidth);
      const durationDays = Math.round(newWidth / snapWidth);
      const newFrom = new Date(minDate);
      newFrom.setDate(newFrom.getDate() + startDays);
      const newUntil = new Date(newFrom);
      newUntil.setDate(newUntil.getDate() + durationDays - 1);
      dateFrom = newFrom.toISOString().slice(0, 10);
      dateUntil = newUntil.toISOString().slice(0, 10);
    }

    if (dateFrom !== project.date_from || dateUntil !== project.date_until) {
      onResize(project.id, dateFrom, dateUntil);
    }

    dragging = null;
  }

  handleLeft.addEventListener('mousedown', onMouseDown('left'));
  handleRight.addEventListener('mousedown', onMouseDown('right'));
}
