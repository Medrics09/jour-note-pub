import { initTabs } from '../utils.js';

/**
 * Create a list page with consistent toolbar and scrollable content area.
 * @param {HTMLElement} container
 * @param {{ title: string, toolbarHtml?: string }} options
 * @returns {{ toolbar: HTMLElement, content: HTMLElement }}
 */
export function createListPage(container, { title, toolbarHtml = '' }) {
  container.innerHTML = `
    <div class="toolbar">
      <h2 class="page-title">${title}</h2>
      ${toolbarHtml}
    </div>
    <div class="page-content"></div>
  `;
  return {
    toolbar: container.querySelector('.toolbar'),
    content: container.querySelector('.page-content')
  };
}

/**
 * Create a detail page with header, tabs, and tab content panels.
 * Calls initTabs() internally.
 * @param {HTMLElement} container
 * @param {object} options
 * @param {string} [options.headerHtml] - HTML for the header area above tabs
 * @param {Array<{id: string, label: string}>} options.tabs
 * @param {string} [options.initialTab] - Active tab id (defaults to first)
 * @param {string} options.hashBase - For URL management (e.g. '#settings')
 * @param {Object<string,string>} [options.tabContentHtml] - Map of tab id to inner HTML
 * @param {Object<string,string>} [options.tabStyles] - Map of tab id to inline style
 * @param {function} [options.onTabChange]
 * @returns {{ header: HTMLElement, getTabContent: function(string): HTMLElement }}
 */
export function createDetailPage(container, { headerHtml = '', tabs, initialTab, hashBase, tabContentHtml = {}, tabStyles = {}, onTabChange }) {
  const activeTab = initialTab || tabs[0]?.id;

  container.innerHTML = `
    ${headerHtml}
    <div class="project-tabs">
      ${tabs.map(t =>
        `<button class="project-tab${t.id === activeTab ? ' active' : ''}" data-tab="${t.id}">${t.label}</button>`
      ).join('')}
    </div>
    ${tabs.map(t => {
      const hidden = t.id !== activeTab ? ' hidden' : '';
      const style = tabStyles[t.id] ? ` style="${tabStyles[t.id]}"` : '';
      return `<div class="project-tab-content${hidden}" id="tab-${t.id}"${style}>${tabContentHtml[t.id] || ''}</div>`;
    }).join('')}
  `;

  initTabs(container, hashBase, { onTabChange });

  return {
    header: container.querySelector('.project-header') || container.querySelector('.toolbar'),
    getTabContent: (id) => container.querySelector(`#tab-${id}`)
  };
}
