export function renderTagList(container, { values = [], inheritedValues = [], placeholder = 'Add...', emptyText = 'None', inheritedTitle = 'Inherited', onChange, readOnly = false } = {}) {
  let tags = [...values];
  let inheritedTags = [...inheritedValues];

  const mount = document.createElement('div');
  mount.className = 'tag-list';
  mount.innerHTML = `
    ${readOnly ? '' : `<div class="tag-list-input-row">
      <input type="text" class="form-input tag-list-input" placeholder="${placeholder}">
      <button class="btn btn-secondary btn-sm tag-list-add-btn">Add</button>
    </div>`}
    <div class="tag-list-box">
      <div class="tag-list-tags"></div>
    </div>
  `;
  container.appendChild(mount);

  const tagsEl = mount.querySelector('.tag-list-tags');
  const input = mount.querySelector('.tag-list-input');
  const addBtn = mount.querySelector('.tag-list-add-btn');

  function render() {
    tagsEl.innerHTML = '';
    if (inheritedTags.length === 0 && tags.length === 0) {
      tagsEl.innerHTML = `<span class="tag-list-empty">${escapeForHtml(emptyText)}</span>`;
      return;
    }
    inheritedTags.forEach((tag) => {
      const pill = document.createElement('span');
      pill.className = 'tag-pill tag-pill-inherited';
      pill.title = inheritedTitle;
      pill.textContent = tag;
      tagsEl.appendChild(pill);
    });
    tags.forEach((tag, i) => {
      const pill = document.createElement('span');
      pill.className = readOnly ? 'tag-pill tag-pill-inherited' : 'tag-pill';
      if (readOnly) {
        pill.textContent = tag;
      } else {
        pill.innerHTML = `${escapeForHtml(tag)}<button class="tag-pill-remove" data-index="${i}">&times;</button>`;
      }
      tagsEl.appendChild(pill);
    });
  }

  function escapeForHtml(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function addTag() {
    const val = input.value.trim();
    if (!val) return;
    if (tags.includes(val)) { input.value = ''; return; }
    tags.push(val);
    input.value = '';
    render();
    if (onChange) onChange(tags);
  }

  function removeTag(index) {
    tags.splice(index, 1);
    render();
    if (onChange) onChange(tags);
  }

  if (addBtn) addBtn.addEventListener('click', addTag);
  if (input) input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addTag(); }
  });
  if (!readOnly) tagsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-pill-remove');
    if (btn) removeTag(parseInt(btn.dataset.index));
  });

  render();

  return {
    getValues() { return [...tags]; },
    setValues(arr) { tags = [...arr]; render(); },
    setInheritedValues(arr) { inheritedTags = [...arr]; render(); }
  };
}
