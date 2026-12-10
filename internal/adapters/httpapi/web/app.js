'use strict';
const $ = id => document.getElementById(id);
const state = { photos: [], favorite: false, cursor: '', query: '', selected: -1, maxUpload: 0, uploading: false, loading: false, request: 0, view: 'photos', period: '', timelineRequest: 0, selection: new Set(), selecting: false, downloading: false, deleting: false, selectingAll: false, loadError: false };
const dayPhotos = new Map();
let selectingDay = false, autoLoadFrame = 0;
const selectionBusy = () => state.deleting || state.selectingAll || selectingDay;
const dateFormat = new Intl.DateTimeFormat('en-CA', { day: '2-digit', month: '2-digit', year: 'numeric' });
const isVideo = photo => photo.type.startsWith('video/');
const durationFormat = seconds => { const total = Math.max(0, Math.floor(seconds)); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; };
const sizeFormat = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'X-Lumio-Request': '1', ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers } });
  if (response.status === 401 && path !== '/api/v1/sessions') { showLogin(); throw new Error('Your session expired. Sign in again.'); }
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'Could not complete the request.'); error.status = response.status; throw error; }
  return data;
}

function status(message, error = false) { $('status').textContent = message; $('status').hidden = !message; $('status').classList.toggle('error', error); }
function showLogin() { state.request++; state.selection.clear(); state.selecting = false; state.photos = []; $('gallery').replaceChildren(); $('viewer').close(); $('settings').close(); $('viewer-image').removeAttribute('src'); $('app').hidden = true; $('login-screen').hidden = false; $('password').focus(); }
function showApp() { $('login-screen').hidden = true; $('app').hidden = false; $('password').value = ''; }

$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); $('login-button').disabled = true; $('login-error').textContent = '';
  try { await api('/api/v1/sessions', { method: 'POST', body: JSON.stringify({ password: $('password').value }) }); showApp(); await load(true); }
  catch (error) { $('login-error').textContent = error.message; }
  finally { $('login-button').disabled = false; }
});
$('logout').addEventListener('click', async () => {
  try { await api('/api/v1/sessions/current', { method: 'DELETE' }); showLogin(); } catch (error) { status(error.message, true); }
});

function setView(favorite) {
  $('page-title').textContent = favorite ? 'Favorites' : 'All photos'; state.view = 'photos'; $('photo-panel').hidden = false; $('status-panel').hidden = true; $('nav-status').classList.remove('active'); $('nav-status').removeAttribute('aria-current'); $('search').hidden = false;
  state.favorite = favorite; $('nav-all').classList.toggle('active', !favorite); $('nav-favorites').classList.toggle('active', favorite);
  $('nav-all').setAttribute('aria-current', favorite ? 'false' : 'page'); $('nav-favorites').setAttribute('aria-current', favorite ? 'page' : 'false');
  const title = favorite ? 'Favorites' : 'All photos'; $('page-title').textContent = title;
  load(true);
}
$('nav-all').addEventListener('click', () => setView(false)); $('nav-favorites').addEventListener('click', () => setView(true));
let searchTimer;
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.query = $('search').value.trim(); load(true); }, 250); });

async function load(reset = false) {
  if (!reset && (state.loading || !state.cursor)) return;
  const request = ++state.request; state.loading = true; state.loadError = false;
  renderLoadState();
  if (reset) { dayPhotos.clear(); state.photos = []; state.cursor = ''; render(); loadTimeline(); }
  const params = new URLSearchParams({ q: state.query, favorite: String(state.favorite) });
  if (state.cursor) params.set('cursor', state.cursor);
  if (state.period) { const range = periodRange(state.period); params.set('from', range.from); params.set('until', range.until); }
  try {
    const data = await api(`/api/v1/photos?${params}`); if (request !== state.request) return;
    const from = state.photos.length; state.photos.push(...data.photos); state.cursor = data.nextCursor || ''; render(from);
  } catch (error) { if (request === state.request) { state.loadError = true; status(error.message, true); } }
  finally { if (request === state.request) { state.loading = false; renderLoadState(); $('empty').hidden = state.photos.length !== 0 || state.loadError; scheduleAutoLoad(); } }
}
$('retry-load').addEventListener('click', () => { status(''); load(!state.cursor); });
function renderLoadState() {
  $('gallery').setAttribute('aria-busy', String(state.loading));
  $('load-indicator').textContent = state.photos.length ? 'Loading more…' : 'Loading…';
  $('load-indicator').hidden = !state.loading;
  $('retry-load').hidden = !state.loadError;
}
function scheduleAutoLoad() {
  cancelAnimationFrame(autoLoadFrame);
  autoLoadFrame = requestAnimationFrame(maybeLoadMore);
}
function maybeLoadMore() {
  if (!state.cursor || state.loading || state.loadError || selectionBusy() || state.view !== 'photos' ||
      $('app').hidden || $('viewer').open || $('help').open || document.visibilityState !== 'visible') return;
  const bounds = $('load-sentinel').getBoundingClientRect();
  if (bounds.top <= innerHeight + 400 && bounds.bottom >= 0) load();
}
const pageObserver = new IntersectionObserver(entries => {
  if (entries.some(entry => entry.isIntersecting)) scheduleAutoLoad();
}, { rootMargin: '400px 0px' });
pageObserver.observe($('load-sentinel'));
window.addEventListener('resize', scheduleAutoLoad);
document.addEventListener('visibilitychange', scheduleAutoLoad);
$('viewer').addEventListener('close', scheduleAutoLoad);
$('help').addEventListener('close', scheduleAutoLoad);

function render(from = 0) {
  const gallery = $('gallery'); if (!from) gallery.replaceChildren();
  const groups = new Map();
  state.photos.slice(from).forEach((photo, offset) => {
    const index = from + offset;
    const date = dateFormat.format(new Date(photo.addedAt));
    if (!groups.has(date)) groups.set(date, []); groups.get(date).push({ photo, index });
  });
  for (const [date, items] of groups) {
    let section = from ? [...gallery.children].find(node => node.dataset.date === date) : null;
    if (!section) {
      section = document.createElement('section'); section.className = 'date-group'; section.dataset.date = date;
      const heading = document.createElement('h2'); heading.className = 'date-heading'; heading.textContent = friendlyDate(items[0].photo.addedAt);
      const dayLabel = document.createElement('label'); dayLabel.className = 'day-selection';
      const dayCheck = document.createElement('input'); dayCheck.type = 'checkbox'; dayCheck.className = 'day-checkbox'; dayCheck.dataset.date = date;
      dayCheck.setAttribute('aria-label', `Select all photos from ${friendlyDate(items[0].photo.addedAt)}`);
      dayCheck.addEventListener('change', () => selectDay(date, items[0].photo.addedAt, dayCheck.checked));
      dayLabel.append(dayCheck); heading.prepend(dayLabel);
      const grid = document.createElement('div'); grid.className = 'photo-grid'; section.append(heading, grid);
      gallery.append(section);
    }
    const grid = section.querySelector('.photo-grid');
    for (const { photo, index } of items) {
      const card = document.createElement('article'); card.className = 'photo'; card.dataset.photoId = photo.id;
      const open = document.createElement('button'); open.className = 'photo-open'; open.setAttribute('aria-label', `Open ${photo.name}`);
      const img = document.createElement('img'); img.src = `/api/v1/photos/${photo.id}/thumbnail`; img.alt = photo.name; img.loading = 'lazy'; img.decoding = 'async'; open.append(img); open.addEventListener('click', () => { if (state.selecting) selectPhoto(photo.id, !state.selection.has(photo.id)); else showPhoto(index); });
      if (isVideo(photo)) { const badge = document.createElement('span'); badge.className = 'video-badge'; badge.textContent = `▶ ${durationFormat(photo.duration)}`; badge.setAttribute('aria-label', `Video, ${durationFormat(photo.duration)}`); card.append(badge); }
      const favorite = document.createElement('button'); favorite.className = `photo-fav${photo.favorite ? ' saved' : ''}`; favorite.textContent = photo.favorite ? '♥' : '♡'; favorite.setAttribute('aria-label', photo.favorite ? 'Remove from favorites' : 'Add to favorites'); favorite.setAttribute('aria-pressed', String(photo.favorite)); favorite.addEventListener('click', () => toggleFavorite(photo));
      const name = document.createElement('span'); name.className = 'photo-name'; name.textContent = photo.name; const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.className = 'photo-checkbox'; checkbox.dataset.photoId = photo.id; checkbox.setAttribute('aria-label', `Select ${photo.name}`); checkbox.addEventListener('change', () => selectPhoto(photo.id, checkbox.checked)); card.append(open, checkbox, favorite, name); grid.append(card);
    }
  }
  $('page-title').textContent = `${state.favorite ? 'Favorites' : 'All photos'}${state.period ? ' / ' + state.period : ''}`;
  $('empty').hidden = state.photos.length !== 0 || state.loading;
  $('empty-title').textContent = state.query ? 'No matching photos.' : state.favorite ? 'No favorites yet.' : state.period ? 'No photos in this period.' : 'No photos yet.';
  $('empty-text').textContent = state.query ? 'Try a different filename.' : state.favorite ? 'Use the heart on a photo or video to save it here.' : state.period ? 'Choose another date or select all.' : 'Upload photos or videos to get started.';
  $('empty-upload').hidden = state.favorite || !!state.query;
  renderSelection();
}

for (const id of ['upload-button', 'empty-upload']) $(id).addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async () => {
  const files = [...$('file-input').files]; $('file-input').value = '';
  if (!files.length || state.uploading) return;
  state.uploading = true; $('upload-button').disabled = true; $('empty-upload').disabled = true;
  try { state.maxUpload = (await api('/api/v1/settings')).maxUploadBytes; }
  catch (error) { status(error.message, true); state.uploading = false; $('upload-button').disabled = false; $('empty-upload').disabled = false; return; }
  let added = 0, duplicates = 0; const errors = [];
  for (const [index, file] of files.entries()) {
    if ($('app').hidden) break;
    status(`Uploading ${index + 1} of ${files.length}: ${file.name}`);
    if (state.maxUpload > 0 && file.size > state.maxUpload) { errors.push(`${file.name}: limit is ${sizeFormat(state.maxUpload)}.`); continue; }
    try {
      let data;
      for (let attempt = 0; attempt < 4; attempt++) {
        const body = new FormData(); body.append('photo', file);
        try { data = await api('/api/v1/photos', { method: 'POST', body }); break; }
        catch (error) { if (error.status !== 503 || attempt === 3) throw error; await new Promise(resolve => setTimeout(resolve, 3000)); }
      }
      if (data.duplicate) duplicates++; else added++;
    } catch (error) { errors.push(`${file.name}: ${error.message}`); }
  }
  state.uploading = false; $('upload-button').disabled = false; $('empty-upload').disabled = false;
  await load(true);
  status(`${added} ${added === 1 ? 'file added' : 'files added'}.${duplicates ? ` ${duplicates} already in the library.` : ''}${errors.length ? '\n' + errors.join('\n') : ''}`, errors.length > 0);
});

function showPhoto(index) {
  if (index < 0 || index >= state.photos.length) return;
  $('viewer-position').textContent = `${index + 1} / ${state.photos.length}`;
  state.selected = index; const photo = state.photos[index];
  $('viewer-title').textContent = photo.name; $('viewer-meta').textContent = `${photo.width} × ${photo.height} · ${sizeFormat(photo.size)} · Added ${dateFormat.format(new Date(photo.addedAt))}`;
  const video = $('viewer-video'), image = $('viewer-image');
  const videoPhoto = isVideo(photo);
  const source = `/api/v1/photos/${photo.id}/${videoPhoto ? 'original' : 'preview'}`;
  image.hidden = videoPhoto; video.hidden = !videoPhoto;
  if (videoPhoto) {
    image.removeAttribute('src');
    if (video.getAttribute('src') !== source) { video.pause(); video.src = source; video.poster = `/api/v1/photos/${photo.id}/thumbnail`; video.load(); }
    video.setAttribute('aria-label', photo.name);
  } else {
    resetVideo(); image.src = source; image.alt = photo.name;
  }
  $('viewer-favorite').textContent = photo.favorite ? '♥ Remove from favorites' : '♡ Add to favorites'; $('viewer-favorite').setAttribute('aria-pressed', String(photo.favorite));
  $('download').href = `/api/v1/photos/${photo.id}/original?download=1`; $('viewer-menu').open = false; $('viewer').setAttribute('aria-label', photo.name);
  $('viewer-error').textContent = ''; if (!$('viewer').open) $('viewer').showModal(); (videoPhoto ? video : image).focus({ preventScroll: true });
}
$('viewer-close').addEventListener('click', () => $('viewer').close());
$('viewer').addEventListener('close', () => { $('viewer-image').removeAttribute('src'); resetVideo(); });
function resetVideo() { const video = $('viewer-video'); video.pause(); video.removeAttribute('src'); video.removeAttribute('poster'); video.load(); }
$('viewer-video').addEventListener('error', () => { if (!$('viewer-video').hidden && $('viewer-video').hasAttribute('src')) { $('viewer-menu').open = true; $('viewer-error').textContent = 'This video could not be played. Try downloading the original.'; } });


async function toggleFavorite(photo) {
  if (!photo || photo.busy) return; photo.busy = true;
  try {
    const updated = await api(`/api/v1/photos/${photo.id}`, { method: 'PATCH', body: JSON.stringify({ favorite: !photo.favorite }) }); Object.assign(photo, updated);
    if (state.favorite && !photo.favorite) { state.photos = state.photos.filter(p => p.id !== photo.id); $('viewer').close(); }
    render(); if ($('viewer').open) showPhoto(state.selected);
  } catch (error) { if ($('viewer').open) { $('viewer-menu').open = true; $('viewer-error').textContent = error.message; } else status(error.message, true); }
  finally { photo.busy = false; }
}
$('viewer-favorite').addEventListener('click', () => toggleFavorite(state.photos[state.selected]));
$('delete').addEventListener('click', async () => {
  const photo = state.photos[state.selected]; if (!photo || !confirm(`Permanently delete “${photo.name}”?`)) return;
  $('delete').disabled = true;
  try { await api(`/api/v1/photos/${photo.id}`, { method: 'DELETE' }); $('viewer').close(); state.photos = state.photos.filter(p => p.id !== photo.id); state.selection.delete(photo.id); render(); status('Photo deleted.'); loadTimeline(); }
  catch (error) { $('viewer-error').textContent = error.message; } finally { $('delete').disabled = false; }
});

(async () => {
  try { const session = await api('/api/v1/sessions/current'); state.maxUpload = session.maxUploadBytes; if (session.authenticated) { showApp(); await load(true); } else showLogin(); }
  catch (error) { showLogin(); $('login-error').textContent = 'Could not connect to Lumio. Try reloading.'; }
})();

$('help-button').addEventListener('click', () => $('help').showModal());
$('help-close').addEventListener('click', () => $('help').close());
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a' &&
      !event.target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]') &&
      !$('app').hidden && !$('help').open && !$('settings').open && !$('viewer').open && state.view === 'photos') {
    event.preventDefault(); selectAllPhotos(); return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input, textarea, select, [contenteditable]')) return;
  if ($('app').hidden || $('help').open || $('settings').open) return;
  if ($('viewer').open) {
    if (event.target.closest('video')) return;
    if (['h', 'ArrowLeft'].includes(event.key)) { event.preventDefault(); showPhoto(state.selected - 1); }
    if (['l', 'ArrowRight'].includes(event.key)) { event.preventDefault(); showPhoto(state.selected + 1); }
    if (event.key === ' ' && !event.target.closest('button, a, summary')) { event.preventDefault(); toggleFavorite(state.photos[state.selected]); }
    return;
  }
  if (event.key === 'Escape' && state.selecting && !state.deleting) { state.selection.clear(); state.selecting = false; renderSelection(); return; }
  if (event.key === '/') { event.preventDefault(); if (state.view === 'status') setView(state.favorite); $('search').focus(); return; }
  if (event.key === 'u') { event.preventDefault(); if (!state.uploading) $('file-input').click(); return; }
  if (event.key === 'f') { event.preventDefault(); setView(!state.favorite); return; }
  if (event.key === '?') { event.preventDefault(); $('help').showModal(); return; }
  if (state.view === 'status') return;
  const cards = [...document.querySelectorAll('.photo-open')];
  if (!cards.length || !['h', 'j', 'k', 'l', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const current = cards.indexOf(document.activeElement);
  if (current < 0) { cards[0].focus(); return; }
  const columns = getComputedStyle(cards[current].parentElement.parentElement).gridTemplateColumns.split(' ').length;
  const step = { h: -1, l: 1, j: columns, k: -columns, ArrowLeft: -1, ArrowRight: 1, ArrowDown: columns, ArrowUp: -columns }[event.key];
  cards[Math.max(0, Math.min(cards.length - 1, current + step))].focus();
});
$('search').addEventListener('keydown', event => {
  if (event.key === 'Escape') { $('search').value = ''; state.query = ''; clearTimeout(searchTimer); $('search').blur(); load(true); }
});

const byteSize = n => {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let index = 0;
  while (n >= 1024 && index < units.length - 1) { n /= 1024; index++; }
  return `${n.toFixed(index ? 1 : 0)} ${units[index]}`;
};
async function refreshStatus() {
  $('refresh-status').disabled = true; $('status-error').textContent = '';
  try {
    const data = await api('/api/v1/status');
    const values = { photos: data.photos, favorites: data.favorites, originals: byteSize(data.originalBytes), thumbnails: byteSize(data.thumbnailBytes), library: byteSize(data.originalBytes + data.thumbnailBytes + (data.previewBytes || 0)), pending: data.pendingDeletions, database: data.database, storage: data.storage, access: data.storageAccessible ? 'available' : 'unavailable' };
    for (const [key, value] of Object.entries(values)) $(`usage-${key}`).textContent = value;
    $('preview-usage-row').hidden = !data.previewBytes; $('usage-previews').textContent = byteSize(data.previewBytes || 0);
    document.querySelectorAll('.disk-row').forEach(row => { row.hidden = !data.disk; });
    if (data.disk) {
      $('usage-total').textContent = byteSize(data.disk.total);
      $('usage-used').textContent = `${byteSize(data.disk.used)} (${data.disk.total ? (data.disk.used / data.disk.total * 100).toFixed(1) : '0'}%)`;
      $('usage-available').textContent = byteSize(data.disk.available);
    }
    $('disk-note').textContent = data.disk ? 'Volume usage includes everything on the filesystem, not just this library.' : 'Filesystem capacity is not reported for this storage provider or platform.';
    $('status-checked').textContent = `Last checked ${new Date(data.checkedAt).toLocaleTimeString('en-GB')}`;
  } catch (error) { $('status-error').textContent = error.message; $('status-checked').textContent = 'Status unavailable'; }
  finally { $('refresh-status').disabled = false; }
}
$('nav-status').addEventListener('click', () => {
  $('page-title').textContent = 'Storage and status'; state.view = 'status'; $('photo-panel').hidden = true; $('status-panel').hidden = false; $('search').hidden = true;
  for (const id of ['nav-all', 'nav-favorites']) { $(id).classList.remove('active'); $(id).removeAttribute('aria-current'); }
  $('nav-status').classList.add('active'); $('nav-status').setAttribute('aria-current', 'page');
  refreshStatus();
});
$('refresh-status').addEventListener('click', refreshStatus);
setInterval(() => { if (state.view === 'status' && !$('app').hidden && document.visibilityState === 'visible') refreshStatus(); }, 30000);
let swipeStart;
$('viewer-image').addEventListener('touchstart', event => { swipeStart = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null; }, { passive: true });
$('viewer-image').addEventListener('touchend', event => {
  if (!swipeStart || event.touches.length) { swipeStart = null; return; }
  const touch = event.changedTouches[0], dx = touch.clientX - swipeStart.x, dy = touch.clientY - swipeStart.y;
  if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) showPhoto(state.selected + (dx < 0 ? 1 : -1));
  swipeStart = null;
}, { passive: true });

function periodRange(period) {
  const [year, month] = period.split('-').map(Number);
  const from = new Date(year, month ? month - 1 : 0, 1);
  const until = new Date(month ? year : year + 1, month || 0, 1);
  return { from: from.toISOString(), until: until.toISOString() };
}
function choosePeriod(period) {
  state.period = period;
  load(true);
  window.scrollTo({ top: 0, behavior: 'instant' });
}
async function loadTimeline() {
  const request = ++state.timelineRequest;
  const params = new URLSearchParams({ q: state.query, favorite: String(state.favorite), tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
  try {
    const data = await api(`/api/v1/photos/timeline?${params}`);
    if (request !== state.timelineRequest || $('app').hidden) return;
    const rail = $('timeline'); rail.replaceChildren();
    const button = (text, period, label, className) => {
      const node = document.createElement('button'); node.textContent = text; node.className = className;
      node.setAttribute('aria-label', label); node.title = label;
      if (period === state.period) { node.classList.add('selected'); node.setAttribute('aria-current', 'date'); }
      node.addEventListener('click', () => choosePeriod(period)); return node;
    };
    rail.append(button('All', '', 'Show all upload dates', 'timeline-all'));
    let year;
    const monthFormat = new Intl.DateTimeFormat('en', { month: 'short' });
    for (const item of data.months) {
      const [itemYear, month] = item.month.split('-');
      if (itemYear !== year) { year = itemYear; rail.append(button(year, year, `Uploads in ${year}`, 'timeline-year')); }
      const label = monthFormat.format(new Date(Number(year), Number(month) - 1, 1));
      rail.append(button(label, item.month, `${label} ${year}: ${item.count} ${item.count === 1 ? 'photo' : 'photos'}`, 'timeline-month'));
    }
  } catch (error) { if (request === state.timelineRequest && !$('app').hidden) status(error.message, true); }
}

function renderSelection() {
  scheduleAutoLoad();
  $('photo-panel').classList.toggle('selecting', state.selecting);
  $('selection-bar').hidden = !state.selecting;
  $('selection-count').textContent = state.selectingAll ? 'Selecting…' : `${state.selection.size} selected`;
  $('download-selected').disabled = !state.selection.size || state.downloading || selectionBusy();
  $('delete-selected').disabled = !state.selection.size || state.downloading || selectionBusy();
  $('select-shown').disabled = selectionBusy();
  $('clear-selection').disabled = selectionBusy();
  $('cancel-selection').disabled = state.deleting;
  document.querySelectorAll('.day-checkbox').forEach(node => {
    const ids = dayPhotos.get(node.dataset.date) || state.photos.filter(photo => dateFormat.format(new Date(photo.addedAt)) === node.dataset.date).map(photo => photo.id);
    const selected = ids.filter(id => state.selection.has(id)).length;
    node.checked = ids.length > 0 && selected === ids.length && (dayPhotos.has(node.dataset.date) || !state.cursor);
    node.indeterminate = selected > 0 && !node.checked;
    node.disabled = selectionBusy();
  });
  document.querySelectorAll('.photo-checkbox').forEach(node => { node.checked = state.selection.has(node.dataset.photoId); node.disabled = selectionBusy(); });
  document.querySelectorAll('.photo').forEach(node => { node.classList.toggle('selected', state.selection.has(node.dataset.photoId)); });
}
function selectPhoto(id, selected) {
  if (selectionBusy()) { renderSelection(); return; }
  if (selected && !state.selection.has(id) && state.selection.size >= 1000) { status('Select up to 1000 photos per download.', true); renderSelection(); return; }
  state.selecting = true;
  if (selected) state.selection.add(id); else state.selection.delete(id);
  renderSelection();
}
$('cancel-selection').addEventListener('click', () => {
  if (state.deleting) return;
  state.selecting = false;
  state.selection.clear();
  renderSelection();
});
$('clear-selection').addEventListener('click', () => { if (selectionBusy()) return; state.selection.clear(); renderSelection(); });
$('select-shown').addEventListener('click', selectAllPhotos);
$('download-selected').addEventListener('click', async () => {
  const ids = [...state.selection]; if (!ids.length || state.downloading || selectionBusy()) return;
  state.downloading = true; renderSelection();
  try {
    const archive = await api('/api/v1/photo-archives', { method: 'POST', body: JSON.stringify({ photoIds: ids }) });
    const link = document.createElement('a'); link.href = archive.url; link.download = ''; link.hidden = true;
    document.body.append(link); link.click(); link.remove();
  } catch (error) { status(error.message, true); }
  finally { state.downloading = false; renderSelection(); }
});

// Keep the action menu out of the way after choosing an action.
$('library-menu').addEventListener('click', event => {
  if (event.target.closest('button')) $('library-menu').open = false;
});
document.addEventListener('click', event => {
  if (!event.target.closest('#library-menu')) $('library-menu').open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('library-menu').open) {
    event.preventDefault(); event.stopImmediatePropagation();
    $('library-menu').open = false;
    $('library-menu').querySelector('summary').focus();
  }
}, true);

function friendlyDate(value) {
  const date = new Date(value), today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}
$('theme-select').value = document.documentElement.dataset.theme || 'system';
$('theme-select').addEventListener('change', () => {
  const theme = $('theme-select').value;
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('lumio-theme', theme); } catch (_) {}
  updateThemeColor();
});
function updateThemeColor() {
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', updateThemeColor);
updateThemeColor();

async function selectDay(date, timestamp, selected) {
  if (selectionBusy()) return;
  const request = state.request;
  selectingDay = true; state.selecting = true; renderSelection();
  try {
    let ids = dayPhotos.get(date);
    if (!ids) {
      const from = new Date(timestamp); from.setHours(0, 0, 0, 0);
      const until = new Date(from); until.setDate(until.getDate() + 1);
      const params = new URLSearchParams({ q: state.query, favorite: String(state.favorite), from: from.toISOString(), until: until.toISOString() });
      ids = []; let cursor = '';
      do {
        if (cursor) params.set('cursor', cursor);
        const data = await api(`/api/v1/photos?${params}`);
        if (request !== state.request || $('app').hidden || !state.selecting) return;
        ids.push(...data.photos.map(photo => photo.id)); cursor = data.nextCursor;
        if (selected && new Set([...state.selection, ...ids]).size > 1000) throw new Error('Select up to 1000 photos per download.');
      } while (cursor);
      dayPhotos.set(date, ids);
    }
    if (request !== state.request || $('app').hidden || !state.selecting) return;
    const next = new Set(state.selection);
    for (const id of ids) { if (selected) next.add(id); else next.delete(id); }
    if (next.size > 1000) throw new Error('Select up to 1000 photos per download.');
    state.selection = next; state.selecting = true;
  } catch (error) { if (request === state.request) status(error.message, true); }
  finally { selectingDay = false; renderSelection(); }
}

// Paint selection with a mouse; touch keeps its normal scrolling behavior.
let selectionDrag = null, suppressSelectionClick = false, selectionFrame = 0;
function paintSelection(x, y) {
  if (!selectionDrag || !state.selecting || selectionBusy()) return;
  const card = document.elementFromPoint(x, y)?.closest('.photo');
  if (!card || selectionDrag.visited.has(card.dataset.photoId)) return;
  const id = card.dataset.photoId; selectionDrag.visited.add(id);
  if (selectionDrag.selected && !state.selection.has(id) && state.selection.size >= 1000) {
    status('Select up to 1000 photos per download.', true); return;
  }
  if (selectionDrag.selected) state.selection.add(id); else state.selection.delete(id);
}
function dragScroll() {
  if (!selectionDrag || !state.selecting || selectionBusy()) return;
  const { x, y } = selectionDrag;
  const speed = y < 48 ? -12 : y > innerHeight - 48 ? 12 : 0;
  if (speed) { window.scrollBy(0, speed); paintSelection(x, y); renderSelection(); }
  selectionFrame = requestAnimationFrame(dragScroll);
}
$('gallery').addEventListener('pointerdown', event => {
  suppressSelectionClick = false;
  if (!state.selecting || selectionBusy() || event.pointerType !== 'mouse' || event.button !== 0 || !event.target.closest('.photo-open, .photo-checkbox')) return;
  const card = event.target.closest('.photo'); if (!card) return;
  event.preventDefault();
  selectionDrag = { pointerId: event.pointerId, selected: !state.selection.has(card.dataset.photoId), visited: new Set(), x: event.clientX, y: event.clientY };
  suppressSelectionClick = true;
  card.querySelector('.photo-open').focus({ preventScroll: true });
  paintSelection(event.clientX, event.clientY); renderSelection();
  selectionFrame = requestAnimationFrame(dragScroll);
});
document.addEventListener('pointermove', event => {
  if (!selectionDrag || selectionDrag.pointerId !== event.pointerId) return;
  if (!(event.buttons & 1) || !state.selecting) { endSelectionDrag(); return; }
  const { x, y } = selectionDrag;
  const steps = Math.max(1, Math.ceil(Math.hypot(event.clientX - x, event.clientY - y) / 8));
  for (let i = 1; i <= steps; i++) paintSelection(x + (event.clientX - x) * i / steps, y + (event.clientY - y) * i / steps);
  selectionDrag.x = event.clientX; selectionDrag.y = event.clientY;
  renderSelection();
});
function endSelectionDrag() {
  selectionDrag = null; cancelAnimationFrame(selectionFrame);
  setTimeout(() => { suppressSelectionClick = false; }, 0);
}
document.addEventListener('pointerup', endSelectionDrag);
document.addEventListener('pointercancel', endSelectionDrag);
window.addEventListener('blur', endSelectionDrag);
$('gallery').addEventListener('click', event => {
  if (suppressSelectionClick) { event.preventDefault(); event.stopImmediatePropagation(); }
}, true);
$('gallery').addEventListener('dragstart', event => { if (state.selecting) event.preventDefault(); });

async function selectAllPhotos() {
  if (selectionBusy() || state.loading || state.view !== 'photos') return;
  const request = state.request;
  endSelectionDrag(); state.selectingAll = true; state.selecting = true; renderSelection();
  const params = new URLSearchParams({ q: state.query, favorite: String(state.favorite) });
  if (state.period) { const range = periodRange(state.period); params.set('from', range.from); params.set('until', range.until); }
  try {
    const next = new Set(state.selection); let cursor = '';
    do {
      if (cursor) params.set('cursor', cursor);
      const data = await api(`/api/v1/photos?${params}`);
      if (request !== state.request || $('app').hidden || !state.selecting) return;
      for (const photo of data.photos) next.add(photo.id);
      if (next.size > 1000) throw new Error('Select up to 1000 files at a time. Narrow your search or date filter.');
      cursor = data.nextCursor;
    } while (cursor);
    state.selection = next;
  } catch (error) { if (request === state.request && !$('app').hidden) status(error.message, true); }
  finally { state.selectingAll = false; renderSelection(); }
}

$('delete-selected').addEventListener('click', async () => {
  const ids = [...state.selection];
  if (!ids.length || state.downloading || selectionBusy()) return;
  const names = new Map(state.photos.map(photo => [photo.id, photo.name]));
  const subject = ids.length === 1 ? `“${names.get(ids[0]) || 'the selected file'}”` : `${ids.length} selected files`;
  if (!confirm(`Permanently delete ${subject}? This cannot be undone.`)) return;
  endSelectionDrag(); state.deleting = true; renderSelection();
  const deleted = new Set(), failures = [];
  try {
    for (const [index, id] of ids.entries()) {
      if ($('app').hidden) break;
      status(`Deleting ${index + 1} of ${ids.length}…`);
      try { await api(`/api/v1/photos/${id}`, { method: 'DELETE' }); deleted.add(id); }
      catch (error) {
        if (error.status === 404) deleted.add(id);
        else failures.push(`${names.get(id) || 'A selected file'}: ${error.message}`);
      }
    }
    state.photos = state.photos.filter(photo => !deleted.has(photo.id));
    for (const id of deleted) state.selection.delete(id);
    dayPhotos.clear();
    if (!state.selection.size) state.selecting = false;
    if (!$('app').hidden) {
      if (state.view === 'status') await refreshStatus(); else await load(true);
      status(`${deleted.size} ${deleted.size === 1 ? 'file deleted' : 'files deleted'}.${failures.length ? '\n' + failures.join('\n') : ''}`, failures.length > 0);
    }
  } finally { state.deleting = false; renderSelection(); }
});

$('nav-settings').addEventListener('click', async () => {
  $('settings-message').textContent = ''; $('settings-message').classList.remove('error'); $('save-settings').disabled = true; $('upload-limit').disabled = true; $('unlimited-upload').disabled = true;
  $('settings').showModal();
  try {
    const settings = await api('/api/v1/settings');
    state.maxUpload = settings.maxUploadBytes; $('unlimited-upload').checked = settings.maxUploadBytes === 0;
    $('upload-limit').value = settings.maxUploadBytes ? settings.maxUploadBytes / 1048576 : 1024;
    $('unlimited-upload').disabled = false; updateUploadLimitField(); $('save-settings').disabled = false;
  } catch (error) { $('settings-message').textContent = error.message; $('settings-message').classList.add('error'); }
});
$('settings-close').addEventListener('click', () => $('settings').close());
$('settings-form').addEventListener('submit', async event => {
  event.preventDefault(); $('save-settings').disabled = true; $('settings-message').textContent = ''; $('settings-message').classList.remove('error');
  try {
    const settings = await api('/api/v1/settings', { method: 'PUT', body: JSON.stringify({ maxUploadBytes: $('unlimited-upload').checked ? 0 : Number($('upload-limit').value) * 1048576 }) });
    state.maxUpload = settings.maxUploadBytes;
    $('settings-message').textContent = settings.maxUploadBytes ? 'Upload limit saved.' : 'Saved. Uploads are unlimited.';
  } catch (error) { $('settings-message').textContent = error.message; $('settings-message').classList.add('error'); }
  finally { $('save-settings').disabled = false; }
});

function updateUploadLimitField() {
  const unlimited = $('unlimited-upload').checked;
  $('upload-limit-field').hidden = unlimited; $('upload-limit').disabled = unlimited;
}
$('unlimited-upload').addEventListener('change', updateUploadLimitField);
