import { getReminders } from './api.js';

let reminders = [];
let intervalId = null;
let swRegistration = null;
const firedKeys = new Set();

function currentTimeSlot() {
  const now = new Date();
  const m = now.getMinutes();
  const rounded = m - (m % 5);
  return String(now.getHours()).padStart(2, '0') + ':' + String(rounded).padStart(2, '0');
}

function todayKey() {
  const now = new Date();
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
}

function checkAndFire() {
  if (Notification.permission !== 'granted') return;
  if (!swRegistration) return;

  const day = new Date().getDay();
  const time = currentTimeSlot();
  const dateKey = todayKey();

  for (const r of reminders) {
    if (!r.enabled) continue;
    const days = (r.days || '').split(',').map(Number);
    if (!days.includes(day)) continue;
    const times = (r.times || '').split(',').map(t => t.trim());
    if (!times.includes(time)) continue;

    const key = `${r.id}:${time}:${dateKey}`;
    if (firedKeys.has(key)) continue;
    firedKeys.add(key);

    swRegistration.showNotification('Reminder', {
      body: r.label || 'Time for your reminder',
      icon: '/favicon.ico',
      tag: key,
    });
  }

  // Clean old keys (keep only today's)
  for (const k of firedKeys) {
    if (!k.endsWith(dateKey)) firedKeys.delete(k);
  }
}

function alignedInterval() {
  const now = Date.now();
  const fiveMin = 5 * 60 * 1000;
  const next = Math.ceil(now / fiveMin) * fiveMin;
  const delay = next - now;

  setTimeout(() => {
    checkAndFire();
    intervalId = setInterval(checkAndFire, fiveMin);
  }, delay);
}

export async function refreshReminders() {
  try {
    reminders = await getReminders();
  } catch (_) {
    // API unavailable — keep existing list
  }
}

export async function startNotificationScheduler() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return;

  try {
    swRegistration = await navigator.serviceWorker.register('/service-worker.js');
  } catch (_) {
    return;
  }

  await refreshReminders();
  alignedInterval();
}
