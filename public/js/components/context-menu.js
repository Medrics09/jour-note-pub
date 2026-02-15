let menuEl = null;

export function showContextMenu(x, y, items) {
  hideContextMenu();
  menuEl = document.createElement('div');
  menuEl.className = 'context-menu';
  items.forEach(item => {
    if (item.type === 'color-picker') {
      const label = document.createElement('div');
      label.className = 'context-menu-item context-menu-color-label';
      label.textContent = item.label;
      menuEl.appendChild(label);

      const row = document.createElement('div');
      row.className = 'context-menu-color-row';
      item.colors.forEach(color => {
        const swatch = document.createElement('div');
        swatch.className = 'context-menu-color-swatch';
        if (item.activeColor === color) swatch.classList.add('active');
        swatch.style.background = color;
        swatch.addEventListener('click', (e) => {
          e.stopPropagation();
          hideContextMenu();
          item.onSelect(color);
        });
        row.appendChild(swatch);
      });
      menuEl.appendChild(row);
    } else {
      const el = document.createElement('div');
      el.className = 'context-menu-item' + (item.danger ? ' danger' : '');
      el.textContent = item.label;
      el.addEventListener('click', () => {
        hideContextMenu();
        item.action();
      });
      menuEl.appendChild(el);
    }
  });

  menuEl.style.left = Math.min(x, window.innerWidth - 220) + 'px';
  menuEl.style.top = Math.min(y, window.innerHeight - 150) + 'px';
  document.body.appendChild(menuEl);

  setTimeout(() => {
    document.addEventListener('click', hideContextMenu, { once: true });
    document.addEventListener('keydown', onEsc);
  });
}

export function hideContextMenu() {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
  document.removeEventListener('keydown', onEsc);
}

function onEsc(e) {
  if (e.key === 'Escape') hideContextMenu();
}
