// script.js – Final stable version (all features, fixed errors)
let authToken = localStorage.getItem('token');
let currentUser = null;

// (i) info buttons from info-tips.js; renders nothing if that file is missing.
const tip = (k, o) => (window.infoTip ? window.infoTip(k, o) : '');

// XSS protection
function escapeHtml(str) {
  // null/undefined -> ''. Numbers etc. are converted first: the old version
  // called .replace() directly and threw a TypeError for any non-string
  // (e.g. a numeric field), and returned '' for the number 0.
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------- Scroll reveal ----------
// One consistent system for every page: a [data-reveal] section fades/slides
// in once, the first time it scrolls into view. Deliberately applied at the
// section level (markup), not per-card -- a dozen cards each fading in on
// their own is the generic, scattered version of this effect.
document.addEventListener('DOMContentLoaded', () => {
  const targets = document.querySelectorAll('[data-reveal]');
  if (!targets.length) return;
  if (!('IntersectionObserver' in window)) {
    // No IntersectionObserver support -- just show everything immediately
    // rather than leaving the page stuck invisible.
    targets.forEach(el => el.classList.add('is-visible'));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
  targets.forEach(el => observer.observe(el));
});

function safeUrl(url, fallback = '#') {
  if (typeof url !== 'string') return fallback;
  const trimmed = url.trim();
  return /^(https?:)?\/\//i.test(trimmed) || trimmed.startsWith('/') ? trimmed : fallback;
}

// ========== TOAST NOTIFICATIONS ==========
function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toastContainer') || createToastContainer();
  
  const icons = {
    success: '✅',
    error: '❌',
    warning: '⚠️',
    info: 'ℹ️'
  };
  
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
    <span class="toast-message"></span>
    <button class="toast-close" aria-label="Close notification">&times;</button>
  `;
  toast.querySelector('.toast-message').textContent = message;
  
  container.appendChild(toast);
  
  toast.querySelector('.toast-close').addEventListener('click', () => {
    removeToast(toast);
  });
  
  setTimeout(() => {
    removeToast(toast);
  }, duration);
  
  return toast;
}

function createToastContainer() {
  const container = document.createElement('div');
  container.id = 'toastContainer';
  container.className = 'toast-container';
  document.body.appendChild(container);
  return container;
}

function removeToast(toast) {
  if (toast.classList.contains('hiding')) return;
  toast.classList.add('hiding');
  setTimeout(() => {
    toast.remove();
  }, 300);
}

function setAuthToken(token) {
  if (token) localStorage.setItem('token', token);
  else localStorage.removeItem('token');
  authToken = token;
}

async function apiFetch(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 && !location.pathname.includes('login')) {
    setAuthToken(null);
    location.href = 'login.html?redirect=' + encodeURIComponent(location.pathname + location.search);
    throw new Error('Session expired');
  }
  if (res.status === 429) {
    showToast('Too many requests. Please wait a moment and try again.', 'warning');
  }
  return res;
}

async function login(email, password) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });

  let data;
  try {
    data = await res.json();
  } catch (e) {
    // Response wasn't JSON (e.g. a proxy/rate-limit error page) -- fail
    // gracefully instead of throwing "Unexpected token ... is not valid JSON"
    showToast(`Login failed (server returned an unexpected response, status ${res.status}). Please try again shortly.`, 'error');
    return false;
  }

  if (res.ok) {
    setAuthToken(data.token);
    currentUser = data.user;
    localStorage.setItem('userRole', data.user.role);
    return true;
  }
  showToast(data.error || 'Login failed', 'error');
  return false;
}

async function logout() {
  setAuthToken(null);
  window.location.href = 'index.html';
}

async function loadCurrentUser() {
  if (!authToken) return null;
  try {
    const res = await apiFetch('/api/auth/me');
    if (res.ok) {
      currentUser = await res.json();
      return currentUser;
    }
  } catch (e) {}
  return null;
}

// ---------- NAVBAR AUTH TOGGLE ----------
function updateNavbarAuth() {
  const loggedOutNav = document.getElementById('loggedOutNav');
  const loggedInNav = document.getElementById('loggedInNav');
  if (!loggedOutNav || !loggedInNav) return;

  if (currentUser) {
    loggedOutNav.classList.add('hidden');
    loggedInNav.classList.remove('hidden');
  } else {
    loggedOutNav.classList.remove('hidden');
    loggedInNav.classList.add('hidden');
  }
}

// ---------- THEME TOGGLE ----------
function initTheme() {
  // Site now uses a single fixed theme (dark) — the light/dark toggle was removed.
  document.documentElement.classList.add('dark');
}

// ---------- NAVBAR SCROLL ----------
function initNavbarScroll() {
  const header = document.querySelector('header');
  if (!header) return;
  let ticking = false;
  function handleScroll() {
    if (window.scrollY > 10) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }
    ticking = false;
  }
  window.addEventListener('scroll', () => {
    if (!ticking) {
      window.requestAnimationFrame(handleScroll);
      ticking = true;
    }
  });
  handleScroll();
}

// ---------- Unread messages badge in nav ----------
async function initUnreadMessagesBadge() {
  if (!authToken) return;
  try {
    const res = await apiFetch('/api/messages/unread/count');
    if (!res.ok) return;
    const { count } = await res.json();
    const badge = document.getElementById('navUnreadBadge');
    if (badge && count > 0) {
      badge.textContent = count > 9 ? '9+' : count;
      badge.classList.remove('hidden');
      badge.classList.add('flex');
    }
  } catch (e) { /* silent -- badge just stays hidden */ }
}

// ---------- Highlight current page in the nav ----------
function initActiveNavLink() {
  const currentPage = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav-link[href]').forEach(link => {
    const linkPage = link.getAttribute('href').split('?')[0].split('/').pop();
    if (linkPage === currentPage || (currentPage === '' && linkPage === 'index.html')) {
      link.classList.add('active');
    }
  });
}

// ---------- Broadcast quote request modal ----------
// Shared wiring for the "Request a Quote" modal, used on index.html and
// search.html. Only wires up if the modal markup is actually present on
// the current page, so it's safe to call unconditionally from the router.
function initBroadcastQuoteModal() {
  const bqModal = document.getElementById('broadcastQuoteModal');
  if (!bqModal) return;

  const openBqBtn = document.getElementById('openBroadcastQuoteBtn');
  const closeBqBtn = document.getElementById('closeBroadcastQuoteBtn');
  openBqBtn?.addEventListener('click', () => bqModal.classList.remove('hidden'));
  closeBqBtn?.addEventListener('click', () => bqModal.classList.add('hidden'));
  bqModal.addEventListener('click', (e) => { if (e.target === bqModal) bqModal.classList.add('hidden'); });

  document.getElementById('broadcastQuoteForm')?.addEventListener('submit', async function(e) {
    e.preventDefault();
    const submitBtn = this.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending...';

    const payload = {
      category: document.getElementById('bqCategory').value,
      name: document.getElementById('bqName').value.trim(),
      email: document.getElementById('bqEmail').value.trim(),
      phone: document.getElementById('bqPhone').value.trim(),
      message: document.getElementById('bqMessage').value.trim(),
    };

    try {
      const res = await fetch('/api/quotes/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let data;
      try { data = await res.json(); } catch (e) { data = {}; }
      const successBox = document.getElementById('bqSuccessMessage');
      if (res.ok) {
        this.reset();
        this.classList.add('hidden');
        successBox.classList.remove('hidden');
        successBox.textContent = data.notifiedProviders > 0
          ? `✅ Sent! ${data.notifiedProviders} provider${data.notifiedProviders === 1 ? '' : 's'} notified — expect replies by email or phone soon.`
          : `Your request was recorded, but no providers currently offer this service.`;
        setTimeout(() => { bqModal.classList.add('hidden'); successBox.classList.add('hidden'); this.classList.remove('hidden'); }, 4000);
      } else {
        showToast(data.error || (data.errors && data.errors[0]?.msg) || 'Failed to send request', 'error');
      }
    } catch (err) {
      showToast('Network error. Please try again.', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  });
}

// ---------- Homepage: Featured (Premium) + Popular Right Now ----------
// featuredGrid/topRatedGrid existed in index.html's markup but were never
// actually populated by any JS -- both sections just sat permanently empty.
function businessCardHtml(b) {
  const open = b.hours && b.hours.length ? isOpenNow(b.hours) : null;
  return `
    <a href="business.html?id=${b.id}" class="block bg-[var(--card-bg)] rounded-2xl border border-[var(--border)] overflow-hidden hover:shadow-[var(--card-shadow-hover)] transition-shadow duration-300">
      <div class="relative h-36 bg-[var(--background-tertiary)]">
        <img src="${escapeHtml(b.cover_image_url || b.logo_url || 'https://placehold.co/400x300?text=' + encodeURIComponent(b.name))}" class="w-full h-full object-cover" onerror="this.src='https://placehold.co/400x300?text=No+Image'">
        ${b.subscription_tier === 'premium' ? '<span class="absolute top-2 right-2 badge-premium">⭐ Featured</span>' : b.is_verified ? '<span class="absolute top-2 right-2 badge-verified">✓ Verified</span>' : ''}
      </div>
      <div class="p-4">
        <h3 class="font-bold text-sm truncate">${escapeHtml(b.name)}</h3>
        <p class="text-xs text-[var(--foreground-muted)] mt-0.5">${escapeHtml(b.category || '')}</p>
        <div class="flex items-center justify-between mt-2">
          ${b.avg_rating > 0 ? `<span class="text-xs">⭐ ${parseFloat(b.avg_rating).toFixed(1)}</span>` : '<span></span>'}
          ${open !== null ? `<span class="text-xs ${open ? 'text-green-500' : 'text-red-500'}">${open ? 'Open' : 'Closed'}</span>` : ''}
        </div>
      </div>
    </a>
  `;
}

async function loadFeaturedProviders() {
  try {
    const res = await fetch('/api/businesses?tier=premium&limit=4');
    if (!res.ok) return;
    const businesses = await res.json();
    if (businesses.length === 0) return; // keep section hidden if no premium providers yet
    document.getElementById('featuredGrid').innerHTML = businesses.map(businessCardHtml).join('');
    document.getElementById('featuredSection').style.display = '';
  } catch (e) { console.error('Featured providers error:', e); }
}

async function loadTopRated() {
  const grid = document.getElementById('topRatedGrid');
  if (!grid) return;
  try {
    const res = await fetch('/api/businesses?rating=4&limit=8');
    if (!res.ok) throw new Error('Failed to load');
    const businesses = await res.json();
    if (businesses.length === 0) {
      grid.innerHTML = '<p class="col-span-full text-center text-[var(--foreground-muted)] py-8">No businesses found yet.</p>';
      return;
    }
    grid.innerHTML = businesses.map(businessCardHtml).join('');
  } catch (e) {
    console.error('Top rated error:', e);
    grid.innerHTML = '<p class="col-span-full text-center text-red-500 py-8">Could not load businesses.</p>';
  }
}

// ---------- Photo lightbox (click a thumbnail to view full-size, arrow through) ----------
let lightboxImages = [];
let lightboxIndex = 0;

function ensureLightboxDom() {
  if (document.getElementById('photoLightbox')) return;
  const div = document.createElement('div');
  div.innerHTML = `
    <div id="photoLightbox" class="hidden fixed inset-0 z-[200] bg-black/90 flex items-center justify-center p-4">
      <button onclick="closePhotoLightbox()" class="absolute top-4 right-4 text-white text-3xl leading-none" aria-label="Close">✕</button>
      <button onclick="lightboxNav(-1)" class="absolute left-2 sm:left-6 text-white text-4xl leading-none px-2" aria-label="Previous">‹</button>
      <img id="lightboxImg" src="" class="max-w-full max-h-full rounded-lg object-contain">
      <button onclick="lightboxNav(1)" class="absolute right-2 sm:right-6 text-white text-4xl leading-none px-2" aria-label="Next">›</button>
      <div id="lightboxCounter" class="absolute bottom-4 text-white text-sm"></div>
    </div>
  `;
  document.body.appendChild(div.firstElementChild);
}

function renderLightbox() {
  document.getElementById('lightboxImg').src = lightboxImages[lightboxIndex];
  document.getElementById('lightboxCounter').textContent = `${lightboxIndex + 1} / ${lightboxImages.length}`;
}

window.openPhotoLightbox = (images, startIndex) => {
  if (!images || images.length === 0) return;
  ensureLightboxDom();
  lightboxImages = images;
  lightboxIndex = startIndex || 0;
  renderLightbox();
  document.getElementById('photoLightbox').classList.remove('hidden');
};

window.closePhotoLightbox = () => {
  document.getElementById('photoLightbox')?.classList.add('hidden');
};

window.lightboxNav = (dir) => {
  lightboxIndex = (lightboxIndex + dir + lightboxImages.length) % lightboxImages.length;
  renderLightbox();
};

document.addEventListener('keydown', (e) => {
  const box = document.getElementById('photoLightbox');
  if (!box || box.classList.contains('hidden')) return;
  if (e.key === 'Escape') closePhotoLightbox();
  if (e.key === 'ArrowLeft') lightboxNav(-1);
  if (e.key === 'ArrowRight') lightboxNav(1);
});

// ---------- Shared: render spec chips + amenity tags for a car/room ----------
function specsChipsHtml(s) {
  const specs = s.specs || {};
  const chips = [];
  if (specs.transmission) chips.push(`🚗 ${specs.transmission}`);
  if (specs.seats) chips.push(`👥 ${specs.seats} seats`);
  if (specs.fuel_type) chips.push(`⛽ ${specs.fuel_type}`);
  if (specs.car_type) chips.push(`🚙 ${specs.car_type}`);
  if (specs.bedrooms !== undefined) chips.push(`🛏️ ${specs.bedrooms} bed${specs.bedrooms == 1 ? '' : 's'}`);
  if (specs.beds !== undefined) chips.push(`🛌 ${specs.beds} bed${specs.beds == 1 ? '' : 's'}`);
  if (specs.max_guests !== undefined) chips.push(`👥 Sleeps ${specs.max_guests}`);
  if (specs.bathrooms !== undefined) chips.push(`🚿 ${specs.bathrooms} bath${specs.bathrooms == 1 ? '' : 's'}`);
  let html = '';
  if (chips.length) {
    html += `<div class="flex flex-wrap gap-1.5 mt-2">${chips.map(c => `<span class="text-xs px-2 py-0.5 rounded-full bg-[var(--background-tertiary)] text-[var(--foreground-secondary)]">${escapeHtml(c)}</span>`).join('')}</div>`;
  }
  if (s.amenities && s.amenities.length) {
    html += `<div class="flex flex-wrap gap-1.5 mt-1.5">${s.amenities.map(a => `<span class="text-xs px-2 py-0.5 rounded-full border border-[var(--border)]">✓ ${escapeHtml(a)}</span>`).join('')}</div>`;
  }
  return html;
}

// ---------- Shared: the specs + amenities fields for the Add/Edit car or
// room forms. Used both for the blank "Add Car/Room" form and for each
// "Edit" form, pre-filled with that listing's existing specs/amenities --
// previously only the Add form had these fields, so there was no way to
// set or change a car's accessories/specs after it was first created
// (including the very first car/room added, since the registration flow
// never collects them either).
function specsAmenitiesFieldsHtml(isCarRental, isAccommodation, specs = {}, amenities = []) {
  if (isCarRental) {
    return `
      <div class="grid grid-cols-2 gap-3">
        <select name="spec_transmission" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
          <option value="">Transmission...</option>
          <option value="Manual" ${specs.transmission === 'Manual' ? 'selected' : ''}>Manual</option>
          <option value="Automatic" ${specs.transmission === 'Automatic' ? 'selected' : ''}>Automatic</option>
        </select>
        <input type="number" name="spec_seats" placeholder="Seats" min="1" max="20" value="${specs.seats ?? ''}" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <select name="spec_fuel_type" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
          <option value="">Fuel type...</option>
          ${['Petrol', 'Diesel', 'Electric', 'Hybrid'].map(o => `<option value="${o}" ${specs.fuel_type === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
        <select name="spec_car_type" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
          <option value="">Car type...</option>
          ${['Sedan', 'SUV', 'Bakkie', 'Hatchback'].map(o => `<option value="${o}" ${specs.car_type === o ? 'selected' : ''}>${o}</option>`).join('')}
        </select>
      </div>
      <div>
        <p class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1.5">Amenities</p>
        <div class="flex flex-wrap gap-2">
          ${['GPS', 'Bluetooth', 'Air Conditioning', 'Child Seat'].map(a => `
            <label class="flex items-center gap-1.5 text-sm px-2.5 py-1.5 border rounded-lg cursor-pointer">
              <input type="checkbox" name="amenity" value="${a}" ${amenities.includes(a) ? 'checked' : ''}> ${a}
            </label>
          `).join('')}
        </div>
      </div>
    `;
  }
  if (isAccommodation) {
    return `
      <div class="grid grid-cols-2 gap-3">
        <input type="number" name="spec_bedrooms" placeholder="Bedrooms" min="0" max="50" value="${specs.bedrooms ?? ''}" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <input type="number" name="spec_beds" placeholder="Beds" min="0" max="50" value="${specs.beds ?? ''}" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <input type="number" name="spec_max_guests" placeholder="Max guests" min="1" max="50" value="${specs.max_guests ?? ''}" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <input type="number" name="spec_bathrooms" placeholder="Bathrooms" min="0" max="50" value="${specs.bathrooms ?? ''}" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
      </div>
      <div>
        <p class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1.5">Amenities</p>
        <div class="flex flex-wrap gap-2">
          ${['WiFi', 'Parking', 'Pool', 'Air Conditioning', 'Kitchen', 'TV', 'Washing Machine', 'Hot Water'].map(a => `
            <label class="flex items-center gap-1.5 text-sm px-2.5 py-1.5 border rounded-lg cursor-pointer">
              <input type="checkbox" name="amenity" value="${a}" ${amenities.includes(a) ? 'checked' : ''}> ${a}
            </label>
          `).join('')}
        </div>
      </div>
    `;
  }
  return '';
}

// ---------- Helper: Open Now ----------
function isOpenNow(hours) {
  const now = new Date();
  const day = now.getDay();
  const current = now.getHours() * 60 + now.getMinutes();
  const today = hours.find(h => h.day_of_week === day);
  if (!today || today.is_closed) return false;
  const [openH, openM] = today.open_time.split(':').map(Number);
  const [closeH, closeM] = today.close_time.split(':').map(Number);
  const open = openH * 60 + openM;
  const close = closeH * 60 + closeM;
  return current >= open && current <= close;
}

// ---------- Distance ----------
function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ========== LOADING STATES ==========
function showLoading(container, message = 'Loading...') {
  if (!container) return;
  container.innerHTML = `
    <div class="loading-container">
      <div class="loading-spinner"></div>
      <p>${message}</p>
    </div>
  `;
}
function renderBusinessHours(hours) {
  const container = document.getElementById('hoursDisplay');
  if (!container) return;
  
  if (!hours || hours.length === 0) {
    container.innerHTML = '<p class="text-[var(--foreground-muted)] col-span-2">No trading hours set.</p>';
    return;
  }
  
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const now = new Date();
  const currentDay = now.getDay();
  const currentTime = now.getHours() * 60 + now.getMinutes();
  
  let html = '';
  days.forEach((dayName, index) => {
    const hour = hours.find(h => h.day_of_week === index);
    const isToday = index === currentDay;
    let status = '';
    let timeDisplay = 'Closed';
    
    if (hour) {
      if (hour.is_closed) {
        status = 'text-red-500';
        timeDisplay = 'Closed';
      } else if (hour.open_time && hour.close_time) {
        const open = hour.open_time.substring(0, 5);
        const close = hour.close_time.substring(0, 5);
        timeDisplay = `${open} - ${close}`;
        
        if (isToday) {
          const [openH, openM] = hour.open_time.split(':').map(Number);
          const [closeH, closeM] = hour.close_time.split(':').map(Number);
          const openMinutes = openH * 60 + openM;
          const closeMinutes = closeH * 60 + closeM;
          if (currentTime >= openMinutes && currentTime <= closeMinutes) {
            status = 'text-green-500 font-bold';
            timeDisplay += ' ✅ Open Now';
          } else {
            status = 'text-red-500';
            timeDisplay += ' 🔒 Closed Now';
          }
        }
      }
    }
    
    const isTodayClass = isToday ? 'font-bold bg-[var(--orange)]/10' : '';
    html += `
      <div class="flex justify-between items-center p-2 rounded-lg ${isTodayClass}">
        <span class="font-medium ${isToday ? 'text-[var(--orange)]' : ''}">${dayName} ${isToday ? '(Today)' : ''}</span>
        <span class="${status || 'text-[var(--foreground-muted)]'}">${timeDisplay}</span>
      </div>
    `;
  });
  
  container.innerHTML = html;
}

function showSkeletonCards(container, count = 6) {
  if (!container) return;
  let html = '';
  for (let i = 0; i < count; i++) {
    html += `
      <div class="skeleton-card">
        <div class="skeleton skeleton-image"></div>
        <div class="skeleton skeleton-text w-75"></div>
        <div class="skeleton skeleton-text w-50"></div>
        <div class="skeleton skeleton-text w-25"></div>
      </div>
    `;
  }
  container.innerHTML = html;
}

// ---------- STATUS BADGE COLOR ----------
function getStatusBadgeColor(status) {
  const colors = {
    pending: 'bg-yellow-500/20 text-yellow-600 dark:text-yellow-400',
    confirmed: 'bg-green-500/20 text-green-600 dark:text-green-400',
    completed: 'bg-blue-500/20 text-blue-600 dark:text-blue-400',
    cancelled: 'bg-red-500/20 text-red-600 dark:text-red-400'
  };
  return colors[status] || 'bg-gray-500/20 text-gray-600 dark:text-gray-400';
}

// ---------- Image Upload Helpers ----------
async function uploadLogo(file) {
  const formData = new FormData();
  formData.append('image', file);
  const res = await fetch('/api/upload/logo', { method: 'POST', headers: { 'Authorization': `Bearer ${authToken}` }, body: formData });
  if (res.ok) showToast('Logo uploaded!', 'success');
  else showToast('Upload failed', 'error');
}

async function uploadCover(file) {
  const formData = new FormData();
  formData.append('image', file);
  const res = await fetch('/api/upload/cover', { method: 'POST', headers: { 'Authorization': `Bearer ${authToken}` }, body: formData });
  if (res.ok) showToast('Cover image uploaded!', 'success');
  else showToast('Upload failed', 'error');
}

async function uploadOwnerPhoto(file) {
  const formData = new FormData();
  formData.append('image', file);
  const res = await fetch('/api/upload/owner-photo', { method: 'POST', headers: { 'Authorization': `Bearer ${authToken}` }, body: formData });
  if (res.ok) showToast('Photo uploaded!', 'success');
  else showToast('Upload failed', 'error');
}

// Note: uploadServiceImage is defined once, later in this file as
// window.uploadServiceImage, and supports multiple files at once.

// ========== SEARCH PAGE ==========
async function initSearchPage() {
  const searchInput = document.getElementById('searchInput');
  const categorySelect = document.getElementById('categorySelect');
  const cityFilter = document.getElementById('cityFilter');
  const ratingFilter = document.getElementById('ratingFilter');
  const searchBtn = document.getElementById('searchBtn');
  const grid = document.getElementById('gridContainer');
  const carFilters = document.getElementById('carFilters');
  const transmissionFilter = document.getElementById('transmissionFilter');
  const minSeatsFilter = document.getElementById('minSeatsFilter');
  const financialFilters = document.getElementById('financialFilters');
  const finSpecFilter = document.getElementById('finSpecFilter');
  const nearMeBtn = document.getElementById('nearMeBtn');
  const radiusFilter = document.getElementById('radiusFilter');
  const nearMeStatus = document.getElementById('nearMeStatus');
  const resultsCount = document.getElementById('resultsCount');
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  // Visitor coordinates while "Near me" is on; null when off.
  let nearMe = null;

  function setNearMeUI(active, status = '') {
    if (nearMeBtn) {
      nearMeBtn.setAttribute('aria-pressed', String(active));
      nearMeBtn.classList.toggle('border-[var(--orange)]', active);
      nearMeBtn.classList.toggle('text-[var(--orange)]', active);
    }
    if (nearMeStatus) nearMeStatus.textContent = status;
  }

  function toggleNearMe() {
    if (nearMe) {
      nearMe = null;
      setNearMeUI(false);
      fetchAndRender();
      return;
    }
    if (!navigator.geolocation) {
      showToast('Your browser does not support location', 'error');
      return;
    }
    setNearMeUI(false, 'Finding your location...');
    navigator.geolocation.getCurrentPosition(
      pos => {
        nearMe = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setNearMeUI(true);
        fetchAndRender();
      },
      err => {
        setNearMeUI(false);
        showToast(err.code === err.PERMISSION_DENIED
          ? 'Allow location access to see providers near you'
          : 'Could not get your location. Please try again.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  function toggleCarFilters() {
    if (carFilters) carFilters.classList.toggle('hidden', categorySelect?.value !== 'Car Rental');
  }
  function toggleFinancialFilters() {
    if (financialFilters) financialFilters.classList.toggle('hidden', categorySelect?.value !== 'Financial Services');
  }

  const urlParams = new URLSearchParams(window.location.search);
  // The homepage hero search links here with ?search=...; without this the
  // box stayed empty and every provider was listed.
  const searchParam = urlParams.get('search');
  if (searchParam && searchInput) searchInput.value = searchParam;
  const categoryParam = urlParams.get('category');
  if (categoryParam) {
    const options = Array.from(categorySelect.options);
    const exactMatch = options.find(opt => opt.value === categoryParam);
    if (exactMatch) {
      categorySelect.value = categoryParam;
    } else {
      // Fall back to a case-insensitive match so a mismatched query param
      // (e.g. different capitalization) doesn't silently clear the filter.
      const looseMatch = options.find(opt => opt.value.toLowerCase() === categoryParam.toLowerCase());
      if (looseMatch) {
        categorySelect.value = looseMatch.value;
      } else {
        console.warn(`Category "${categoryParam}" from URL doesn't match any filter option; showing all categories.`);
        categorySelect.value = '';
      }
    }
  }
  toggleCarFilters();
  toggleFinancialFilters();

  // The API returns one page at a time; "Load more" appends the next page
  // with the same filters. requestSeq drops responses from a superseded
  // search (e.g. filters changed while a page was still loading).
  const PAGE_SIZE = 24;
  let filterQuery = '';
  let loaded = 0;
  let total = 0;
  let requestSeq = 0;

  function buildFilterQuery() {
    const search = searchInput?.value.trim() || '';
    const category = categorySelect?.value || '';
    const city = cityFilter?.value || '';
    const rating = ratingFilter?.value || '';
    let query = `search=${encodeURIComponent(search)}&category=${encodeURIComponent(category)}`;
    if (city) query += `&city=${encodeURIComponent(city)}`;
    if (rating) query += `&rating=${encodeURIComponent(rating)}`;
    if (nearMe) query += `&lat=${nearMe.lat}&lng=${nearMe.lng}&radius_km=${encodeURIComponent(radiusFilter?.value || '3')}`;

    // Keep the address bar in sync so results can be shared/refreshed.
    const pageParams = new URLSearchParams();
    if (search) pageParams.set('search', search);
    if (category) pageParams.set('category', category);
    history.replaceState(null, '', pageParams.toString() ? `?${pageParams}` : location.pathname);
    if (category === 'Car Rental') {
      const transmission = transmissionFilter?.value || '';
      const minSeats = minSeatsFilter?.value || '';
      if (transmission) query += `&transmission=${encodeURIComponent(transmission)}`;
      if (minSeats) query += `&min_seats=${encodeURIComponent(minSeats)}`;
    }
    if (category === 'Financial Services') {
      const finSpec = finSpecFilter?.value || '';
      if (finSpec) query += `&financial_specialization=${encodeURIComponent(finSpec)}`;
    }
    return query;
  }

  function updateResultsFooter() {
    if (resultsCount) {
      resultsCount.textContent = total > 0 ? `Showing ${loaded} of ${total} provider${total === 1 ? '' : 's'}` : '';
    }
    if (loadMoreBtn) {
      loadMoreBtn.classList.toggle('hidden', loaded >= total);
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = 'Load more';
    }
  }

  async function fetchAndRender() {
    const seq = ++requestSeq;
    if (grid) showSkeletonCards(grid, 6);
    loadMoreBtn?.classList.add('hidden');
    if (resultsCount) resultsCount.textContent = '';
    filterQuery = buildFilterQuery();
    loaded = 0;
    total = 0;

    try {
      const [res, countRes] = await Promise.all([
        fetch(`/api/businesses?${filterQuery}&limit=${PAGE_SIZE}&offset=0`),
        fetch(`/api/businesses/count?${filterQuery}`),
      ]);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const businesses = await res.json();
      // The count only drives the footer; fall back to what we got if it fails.
      const count = countRes.ok ? await countRes.json() : null;
      if (seq !== requestSeq) return;

      loaded = businesses.length;
      total = Math.max(count?.total ?? loaded, loaded);
      if (nearMe) setNearMeUI(true, `${total} provider${total === 1 ? '' : 's'} within ${radiusFilter?.value || 3} km`);

      if (grid) {
        if (businesses.length === 0) {
          grid.innerHTML = `
            <div class="col-span-3 text-center py-20">
              <p class="text-[var(--foreground-muted)] text-lg">No businesses found</p>
              <p class="text-sm mt-2 text-[var(--foreground-muted)]">${nearMe ? 'Try a larger distance or turn off "Near me"' : 'Try adjusting your filters'}</p>
            </div>
          `;
          updateResultsFooter();
          return;
        }
        grid.innerHTML = businesses.map(renderBusinessCard).join('');
      }
      updateResultsFooter();
    } catch (err) {
      if (seq !== requestSeq) return;
      console.error('Search error:', err);
      if (grid) {
        grid.innerHTML = `
          <div class="col-span-3 text-center py-20">
            <p class="text-red-500">Failed to load results</p>
            <p class="text-sm mt-2 text-[var(--foreground-muted)]">Please try again</p>
          </div>
        `;
      }
    }
  }

  async function loadMore() {
    const seq = requestSeq;
    if (loadMoreBtn) {
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = 'Loading...';
    }
    try {
      const res = await fetch(`/api/businesses?${filterQuery}&limit=${PAGE_SIZE}&offset=${loaded}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const businesses = await res.json();
      if (seq !== requestSeq) return;
      grid?.insertAdjacentHTML('beforeend', businesses.map(renderBusinessCard).join(''));
      loaded += businesses.length;
      // An empty page means the list shrank since the count was taken.
      if (businesses.length === 0) total = loaded;
      updateResultsFooter();
    } catch (err) {
      if (seq !== requestSeq) return;
      console.error('Load more error:', err);
      showToast('Could not load more results. Please try again.', 'error');
      updateResultsFooter();
    }
  }

  function renderBusinessCard(b) {
    return `
          <div class="bg-[var(--card-bg)] p-6 rounded-3xl border border-[var(--border)] hover:shadow-lg transition-shadow">
            <img src="${escapeHtml(b.logo_url || 'https://placehold.co/400x300')}" class="h-40 w-full object-cover rounded-xl mb-3" onerror="this.src='https://placehold.co/400x300'">
            <div class="flex items-start justify-between gap-2">
              <h3 class="text-xl font-black text-[var(--foreground)]">${escapeHtml(b.name)}</h3>
              ${b.hours && b.hours.length ? (isOpenNow(b.hours)
                ? '<span class="shrink-0 text-xs font-bold px-2 py-1 rounded-full bg-[var(--success-bg)] text-[var(--success)]">🟢 Open Now</span>'
                : '<span class="shrink-0 text-xs font-bold px-2 py-1 rounded-full bg-[var(--error-bg)] text-[var(--error)]">🔴 Closed</span>'
              ) : ''}
            </div>
            <p class="text-[var(--foreground-muted)] text-sm mt-2">${escapeHtml(b.description?.substring(0, 100))}</p>
            ${b.financial_specialization ? `<span class="inline-block mt-2 text-xs font-bold px-2 py-1 rounded-full bg-[var(--background-tertiary)] text-[var(--foreground-secondary)]">💼 ${escapeHtml(b.financial_specialization)}</span>` : ''}
            ${b.distance_km != null ? `<span class="inline-block mt-2 text-xs font-bold px-2 py-1 rounded-full bg-[var(--background-tertiary)] text-[var(--foreground-secondary)]">📍 ${b.distance_km < 1 ? `${Math.round(b.distance_km * 1000)} m` : `${b.distance_km.toFixed(1)} km`} away</span>` : ''}
            <div class="mt-4 flex justify-between items-center">
              <span>
                ${b.subscription_tier === 'premium' ? '<span class="badge-premium">⭐ Featured</span>' : ''}
                ${b.subscription_tier === 'verified' ? '<span class="badge-verified">✅ Verified</span>' : ''}
                ${b.subscription_tier === 'basic' ? '<span class="text-xs text-[var(--foreground-muted)]">Basic</span>' : ''}
              </span>
              <a href="business.html?id=${b.id}" class="btn-primary text-sm">View</a>
            </div>
          </div>
        `;
  }

  searchBtn?.addEventListener('click', fetchAndRender);
  loadMoreBtn?.addEventListener('click', loadMore);
  searchInput?.addEventListener('keyup', (e) => { if (e.key === 'Enter') fetchAndRender(); });
  cityFilter?.addEventListener('change', fetchAndRender);
  ratingFilter?.addEventListener('change', fetchAndRender);
  categorySelect?.addEventListener('change', () => { toggleCarFilters(); toggleFinancialFilters(); fetchAndRender(); });
  transmissionFilter?.addEventListener('change', fetchAndRender);
  minSeatsFilter?.addEventListener('change', fetchAndRender);
  finSpecFilter?.addEventListener('change', fetchAndRender);
  nearMeBtn?.addEventListener('click', toggleNearMe);
  radiusFilter?.addEventListener('change', () => { if (nearMe) fetchAndRender(); });

  await fetchAndRender();
}

// ========== BUSINESS PAGE ==========
async function initBusinessPage() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return;
  const res = await fetch(`/api/businesses/${id}`);
  const b = await res.json();
  const container = document.getElementById('businessContent');
  if (!container) return;

  let portfolioItems = [];
  try {
    const portRes = await fetch(`/api/dashboard/portfolio/public/${b.user_id}`);
    if (portRes.ok) portfolioItems = await portRes.json();
  } catch (e) { console.error('Portfolio fetch error:', e); }

  const open = isOpenNow(b.hours);

  let html = `
    <div class="relative mb-8">
      ${b.cover_image_url ? `<img src="${escapeHtml(b.cover_image_url)}" class="w-full h-64 object-cover rounded-2xl">` : ''}
      <div class="flex items-end gap-4 mt-4">
        ${b.logo_url ? `<img src="${escapeHtml(b.logo_url)}" class="w-24 h-24 rounded-full border-4 border-white shadow-lg -mt-12 bg-white">` : ''}
        <h1 class="text-5xl font-black text-[var(--foreground)]">${escapeHtml(b.business_name)}</h1>
      </div>
    </div>
    <div class="flex gap-4 mb-6 flex-wrap items-center">
      ${b.is_verified ? '<span class="badge-verified">✓ Verified</span>' : ''}
      ${b.subscription_tier === 'premium' ? '<span class="badge-premium">⭐ Featured</span>' : ''}
      ${b.financial_specialization ? `<span class="px-3 py-1 rounded-full text-xs bg-[var(--background-tertiary)] text-[var(--foreground-secondary)]">💼 ${escapeHtml(b.financial_specialization)}</span>` : ''}
      <span class="px-3 py-1 rounded-full text-xs ${open ? 'bg-green-500/20 text-green-500' : 'bg-red-500/20 text-red-500'}">${open ? 'Open Now' : 'Closed Now'}</span>
      <button id="messageProviderBtn" data-provider-id="${b.user_id}" class="btn-secondary text-sm ml-auto">💬 Message</button>
    </div>
    <p class="text-[var(--foreground-secondary)] mb-6">${escapeHtml(b.description)}</p>
    ${b.owner_photo_url ? `
      <div class="flex items-center gap-3 mb-6 p-3 bg-[var(--card-bg)] border border-[var(--border)] rounded-2xl w-fit">
        <img src="${escapeHtml(b.owner_photo_url)}" class="w-14 h-14 rounded-full object-cover border-2 border-[var(--orange)]">
        <div>
          <p class="text-xs text-[var(--foreground-muted)]">Run by</p>
          <p class="font-bold">${escapeHtml(b.owner_name || 'The owner')}</p>
        </div>
      </div>
    ` : ''}
  `;

  if (b.lat && b.lng) {
    html += `
      <div class="mt-8">
        <h3 class="text-2xl font-bold mb-4">📍 Location</h3>
        <a href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}" 
           target="_blank" class="btn-secondary inline-flex items-center gap-2">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 20l-4-4m0 0l4-4m-4 4h14m-4-4l4 4-4 4"/>
          </svg>
          Get Directions
        </a>
      </div>
    `;
  } else if (b.address) {
    html += `
      <div class="mt-8">
        <h3 class="text-2xl font-bold mb-4">📍 Location</h3>
        <p class="text-[var(--foreground-muted)]">${escapeHtml(b.address)}</p>
        <a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(b.address)}" target="_blank" class="btn-secondary inline-flex items-center gap-2">Get Directions</a>
      </div>
    `;
  }

  if (portfolioItems.length && b.category !== 'Car Rental' && b.category !== 'Accommodation') {
    html += `
      <div class="mt-8">
        <h3 class="text-2xl font-bold mb-4">📸 Portfolio</h3>
        <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
          ${portfolioItems.map(item => `
            <div class="relative group rounded-lg overflow-hidden shadow-sm hover:shadow-md transition-shadow">
              <img src="${escapeHtml(item.image_url)}" class="w-full h-48 object-cover" onerror="this.src='https://placehold.co/400x300?text=No+Image'">
              ${item.title ? `<div class="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-xs p-2">${escapeHtml(item.title)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  const isCarRentalBiz = b.category === 'Car Rental';
  const isAccommodationBiz = b.category === 'Accommodation';
  const sectionLabel = isCarRentalBiz ? '🚗 Available Cars' : isAccommodationBiz ? '🛏️ Available Rooms' : 'Services';
  const priceSuffix = isCarRentalBiz ? '/ day' : isAccommodationBiz ? '/ night' : null;

  // Airbnb-style card: big image on top, price prominent, availability badge overlaid
  const airbnbCard = (s) => `
    <div class="rounded-2xl overflow-hidden bg-[var(--card-bg)] border border-[var(--border)] hover:shadow-[var(--card-shadow-hover)] transition-shadow duration-300">
      <div class="relative h-48 bg-[var(--background-tertiary)]">
        <img src="${escapeHtml((s.image_urls && s.image_urls[0]) || 'https://placehold.co/400x300?text=' + encodeURIComponent(isCarRentalBiz ? 'Car' : 'Room'))}" class="w-full h-full object-cover cursor-pointer" onclick="${s.image_urls && s.image_urls.length ? `openPhotoLightbox(${JSON.stringify(s.image_urls).replace(/"/g, '&quot;')}, 0)` : ''}" onerror="this.src='https://placehold.co/400x300?text=No+Image'">
        <span class="absolute top-3 right-3 text-xs font-bold px-2.5 py-1 rounded-full shadow ${s.is_available === false ? 'bg-red-500 text-white' : 'bg-white text-green-700'}">${s.is_available === false ? 'Fully Booked' : '🟢 Available'}</span>
      </div>
      <div class="p-4">
        <h3 class="font-bold text-lg">${escapeHtml(s.name)}</h3>
        ${specsChipsHtml(s)}
        <p class="text-sm text-[var(--foreground-secondary)] mt-2 line-clamp-2">${escapeHtml(s.description || '')}</p>
        ${s.image_urls && s.image_urls.length > 1 ? `
          <div class="flex gap-1.5 mt-2">
            ${s.image_urls.slice(1, 4).map((url, i) => `<img src="${escapeHtml(url)}" class="h-12 w-12 object-cover rounded-lg border border-[var(--border)] cursor-pointer hover:opacity-80 transition-opacity" onclick="openPhotoLightbox(${JSON.stringify(s.image_urls).replace(/"/g, '&quot;')}, ${i + 1})">`).join('')}
          </div>
        ` : ''}
        <p class="text-base font-black text-[var(--foreground)] mt-3">N$${s.price} <span class="text-xs font-medium text-[var(--foreground-muted)]">${priceSuffix}</span></p>
        ${s.is_available === false
          ? `<button disabled class="btn-secondary text-sm mt-3 opacity-50 cursor-not-allowed w-full">Fully Booked</button>`
          : `<button data-service-id="${s.id}" class="btn-primary text-sm mt-3 book-service-btn w-full">${isCarRentalBiz ? '🚗 Rent this car' : '🛏️ Book this room'}</button>`
        }
        <div id="bookingForm-${s.id}" class="hidden mt-4 p-4 bg-[var(--background-tertiary)] border border-[var(--border)] rounded-xl">
          <h4 class="font-bold mb-3">Book ${escapeHtml(s.name)}</h4>
          <label class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1 block">${isCarRentalBiz || isAccommodationBiz ? `Pick your ${isCarRentalBiz ? 'rental' : 'stay'} dates` : 'Date & Time'}</label>
          <div class="relative">
            <span class="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--foreground-muted)] pointer-events-none">📅</span>
            <input type="text" id="bookingTime-${s.id}" data-price="${s.price}" data-day-based="${isCarRentalBiz || isAccommodationBiz ? '1' : '0'}" class="w-full p-3 pl-9 mb-1 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20 cursor-pointer" placeholder="${isCarRentalBiz || isAccommodationBiz ? 'Pick a date range' : 'Pick date & time'}" readonly>
          </div>
          ${(isCarRentalBiz || isAccommodationBiz) ? `<p id="priceBreakdown-${s.id}" class="text-sm text-[var(--foreground-secondary)] mb-3"></p>` : ''}
          <label class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1 block">Notes (optional)</label>
          <textarea id="bookingNotes-${s.id}" placeholder="Any special requests?" class="w-full p-3 mb-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20"></textarea>
          <button data-service-id="${s.id}" data-provider-id="${b.user_id}" class="btn-primary text-sm w-full confirm-booking-btn">✅ Confirm Booking</button>
        </div>
      </div>
    </div>
  `;

  // Generic list card (haircuts, plumbing call-outs, etc.) — kept as before
  const genericCard = (s) => `
    <div class="mb-4 p-5 border rounded-2xl bg-[var(--card-bg)] hover:shadow-[var(--card-shadow-hover)] transition-shadow duration-300">
      <div class="flex items-start justify-between gap-2">
        <h3 class="font-bold text-lg">${escapeHtml(s.name)}</h3>
        <span class="shrink-0 text-xs font-bold px-2.5 py-1 rounded-full ${s.is_available === false ? 'bg-red-500/15 text-red-500' : 'bg-[var(--success-bg)] text-[var(--success)]'}">${s.is_available === false ? '🔴 Fully Booked' : '🟢 Available'}</span>
      </div>
      <p class="text-sm font-semibold text-[var(--orange)] mt-1">N$${s.price} <span class="text-[var(--foreground-muted)] font-normal">/ ${s.duration_minutes} min</span></p>
      <p class="text-sm text-[var(--foreground-secondary)] mt-2">${escapeHtml(s.description || '')}</p>
      ${s.image_urls && s.image_urls.length ? `
        <div class="flex gap-2 mt-3 flex-wrap">
          ${s.image_urls.map(url => `<img src="${escapeHtml(url)}" class="h-20 w-20 object-cover rounded-xl border border-[var(--border)]">`).join('')}
        </div>
      ` : ''}
      ${s.is_available === false
        ? `<button disabled class="btn-secondary text-sm mt-4 opacity-50 cursor-not-allowed w-full">Fully Booked</button>`
        : `<button data-service-id="${s.id}" class="btn-primary text-sm mt-4 book-service-btn w-full">📅 Book this service</button>`
      }
      <div id="bookingForm-${s.id}" class="hidden mt-4 p-4 bg-[var(--background-tertiary)] border border-[var(--border)] rounded-xl">
        <h4 class="font-bold mb-3">Book ${escapeHtml(s.name)}</h4>
        <label class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1 block">Date &amp; Time</label>
        <div class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--foreground-muted)] pointer-events-none">📅</span>
          <input type="text" id="bookingTime-${s.id}" class="w-full p-3 pl-9 mb-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20 cursor-pointer" placeholder="Pick date & time" readonly>
        </div>
        <label class="text-xs font-semibold text-[var(--foreground-muted)] uppercase tracking-wide mb-1 block">Notes (optional)</label>
        <textarea id="bookingNotes-${s.id}" placeholder="Any special requests?" class="w-full p-3 mb-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20"></textarea>
        <button data-service-id="${s.id}" data-provider-id="${b.user_id}" class="btn-primary text-sm w-full confirm-booking-btn">✅ Confirm Booking</button>
      </div>
    </div>
  `;

  // Only ever show available/unavailable cars & rooms to clients (not drafts or inactive listings) -- filtering already happens server-side via is_active, this just governs display style.
  html += (isCarRentalBiz || isAccommodationBiz) ? `
    <div class="mt-8">
      <h2 class="text-2xl font-bold mb-4">${sectionLabel}</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        ${b.services.map(airbnbCard).join('')}
      </div>
      <div class="mt-10">
        <h2 class="text-2xl font-bold mb-4">Reviews</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${b.reviews.map(r => `
            <div class="p-4 bg-[var(--card-bg)] rounded-xl border">
              <strong>${escapeHtml(r.full_name)}</strong> ⭐${r.rating}<br/>
              ${escapeHtml(r.comment)}
              ${r.response ? `<div class="mt-2 text-sm text-[var(--foreground-muted)]">Owner reply: ${escapeHtml(r.response)}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  ` : `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-8 mt-8">
      <div>
        <h2 class="text-2xl font-bold mb-4">Services</h2>
        ${b.services.map(genericCard).join('')}
      </div>
      <div>
        <h2 class="text-2xl font-bold mb-4">Reviews</h2>
        ${b.reviews.map(r => `
          <div class="mb-4">
            <strong>${escapeHtml(r.full_name)}</strong> ⭐${r.rating}<br/>
            ${escapeHtml(r.comment)}
            ${r.response ? `<div class="ml-4 text-sm text-[var(--foreground-muted)]">Owner reply: ${escapeHtml(r.response)}</div>` : ''}
          </div><hr/>
        `).join('')}
      </div>
    </div>
  `;

  html += `
    <div class="mt-8">
      <h3 class="text-xl font-bold mb-4">Anonymous comments</h3>
      ${b.anonymousComments.map(c => `
        <div class="text-sm my-2">
          <em>${escapeHtml(c.alias)}</em>: ${escapeHtml(c.comment)} 
          <span class="text-xs text-[var(--foreground-muted)]">(${escapeHtml(c.sentiment)})</span>
        </div>
      `).join('')}
    </div>
    <form id="anonCommentForm" class="mt-6">
      <textarea placeholder="Leave anonymous feedback" class="w-full p-2 border rounded-xl bg-[var(--bg-main)] border-[var(--border)]"></textarea>
      <button type="submit" class="btn-primary mt-2">Post</button>
    </form>
    
    ${currentUser ? `
      <div class="mt-8 p-6 border rounded-2xl bg-[var(--card-bg)]">
        <h3 class="text-xl font-bold mb-4">Write a Review</h3>
        <form id="reviewForm">
          <div class="mb-3">
            <label class="block text-sm font-bold mb-1">Rating (1-5)</label>
            <select id="reviewRating" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]" required>
              <option value="">Select</option>
              <option value="5">5 ★ - Excellent</option>
              <option value="4">4 ★ - Good</option>
              <option value="3">3 ★ - Average</option>
              <option value="2">2 ★ - Poor</option>
              <option value="1">1 ★ - Terrible</option>
            </select>
          </div>
          <textarea id="reviewComment" rows="3" placeholder="Your feedback..." class="w-full p-2 mb-3 border rounded-lg bg-[var(--bg-main)]" required></textarea>
          <label class="flex items-center gap-2 mb-3">
            <input type="checkbox" id="reviewAnonymous"> Post anonymously
          </label>
          <button type="submit" class="btn-primary w-full">Submit Review</button>
        </form>
      </div>
    ` : '<p class="mt-4 text-center"><a href="login.html" class="text-[var(--orange)] hover:underline">Login to leave a review</a></p>'}
    
    <div class="mt-8 p-6 border rounded-2xl bg-[var(--card-bg)]">
      <h3 class="text-xl font-bold mb-4">Request a Quote</h3>
      <form id="quoteForm" class="space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <input type="text" id="quoteName" placeholder="Your Name" required class="w-full p-3 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
          <input type="email" id="quoteEmail" placeholder="Your Email" required class="w-full p-3 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
        </div>
        <input type="tel" id="quotePhone" placeholder="Phone (optional)" class="w-full p-3 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
        <select id="quoteServiceType" required class="w-full p-3 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
          <option value="">Select a service...</option>
        </select>
        <textarea id="quoteMessage" rows="4" placeholder="Describe what you need..." required class="w-full p-3 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20"></textarea>
        <button type="submit" class="btn-primary w-full">Send Quote Request</button>
      </form>
      <div id="quoteSuccessMessage" class="hidden mt-4 p-4 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 rounded-lg border border-green-200 dark:border-green-800">
        ✅ Your quote request has been sent! The provider will contact you shortly.
      </div>
    </div>
    
    ${b.whatsapp_number ? `<a href="https://wa.me/${b.whatsapp_number.replace(/\D/g, '')}" target="_blank" class="btn-primary mt-6 inline-block flex items-center gap-2"><svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg> Contact on WhatsApp</a>` : ''}
    
    ${currentUser ? `<button id="reportBtn" class="btn-secondary mt-4">Report this business</button>` : ''}
  `;

  container.innerHTML = html;

  if (typeof flatpickr !== 'undefined') {
    document.querySelectorAll('[id^="bookingTime-"]').forEach(async input => {
      const serviceId = input.id.replace('bookingTime-', '');
      const isDayBased = input.dataset.dayBased === '1';
      const price = parseFloat(input.dataset.price) || 0;
      // Fetch this service's actual blocked dates (manual blocks + dates
      // already covered by a booking) so the calendar shows real
      // availability instead of just letting anyone pick any date.
      let disabledDates = [];
      try {
        const availRes = await fetch(`/api/services/${serviceId}/availability`);
        if (availRes.ok) {
          const data = await availRes.json();
          disabledDates = data.blockedDates || [];
        }
      } catch (e) { console.error('Availability fetch error:', e); }

      if (isDayBased) {
        // Cars and rooms book by a range of whole days/nights, not a single
        // time slot -- so the client can see and pick more than one day,
        // and see the actual total before confirming.
        flatpickr(input, {
          mode: 'range',
          dateFormat: 'Y-m-d',
          minDate: 'today',
          locale: { firstDayOfWeek: 1 },
          disable: disabledDates,
          onChange: (selectedDates) => {
            const breakdown = document.getElementById(`priceBreakdown-${serviceId}`);
            if (!breakdown) return;
            if (selectedDates.length === 2) {
              const days = Math.max(1, Math.round((selectedDates[1] - selectedDates[0]) / 86400000) + 1);
              breakdown.textContent = `${days} ${days === 1 ? 'day' : 'days'} × N$${price.toFixed(2)} = N$${(days * price).toFixed(2)}`;
              input.dataset.numDays = days;
            } else if (selectedDates.length === 1) {
              breakdown.textContent = `1 day × N$${price.toFixed(2)} = N$${price.toFixed(2)}`;
              input.dataset.numDays = 1;
            } else {
              breakdown.textContent = '';
            }
          },
        });
      } else {
        flatpickr(input, {
          enableTime: true,
          dateFormat: "Y-m-d H:i",
          minDate: "today",
          time_24hr: true,
          locale: { firstDayOfWeek: 1 },
          disable: disabledDates,
        });
      }
    });
  }

  document.querySelectorAll('.book-service-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const serviceId = this.dataset.serviceId;
      showBookingForm(serviceId);
    });
  });

  document.querySelectorAll('.confirm-booking-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const serviceId = this.dataset.serviceId;
      const providerId = this.dataset.providerId;
      submitBooking(serviceId, providerId);
    });
  });

  document.getElementById('messageProviderBtn')?.addEventListener('click', async function() {
    const token = localStorage.getItem('token');
    if (!token) {
      window.location.href = 'login.html?redirect=' + encodeURIComponent(location.pathname + location.search);
      return;
    }
    const providerId = this.dataset.providerId;
    try {
      const res = await apiFetch('/api/messages/conversations/start', {
        method: 'POST',
        body: JSON.stringify({ providerId })
      });
      if (res.ok) {
        const convo = await res.json();
        window.location.href = `messages.html?conversation=${convo.id}`;
      } else {
        const data = await res.json();
        showToast(data.error || 'Could not start conversation', 'error');
      }
    } catch (err) {
      showToast('Network error. Please try again.', 'error');
    }
  });

  // If arriving via a 'Book Again' link (?rebook=<serviceId>), open that
  // service's booking form automatically and scroll it into view.
  const rebookServiceId = new URLSearchParams(location.search).get('rebook');
  if (rebookServiceId) {
    const formDiv = document.getElementById(`bookingForm-${rebookServiceId}`);
    if (formDiv) {
      formDiv.classList.remove('hidden');
      setTimeout(() => formDiv.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200);
    }
  }

  document.getElementById('anonCommentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const comment = e.target.querySelector('textarea').value;
    await fetch(`/api/businesses/${id}/comment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment }) });
    showToast('Comment added', 'success');
    location.reload();
  });

  document.getElementById('reportBtn')?.addEventListener('click', async () => {
    const reason = prompt('Reason for report?');
    if (reason) await fetch(`/api/businesses/${id}/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` }, body: JSON.stringify({ reason }) });
    showToast('Report sent', 'success');
  });
// ===== POPULATE SERVICE TYPE DROPDOWN =====
const quoteServiceType = document.getElementById('quoteServiceType');
if (quoteServiceType && b.services && b.services.length > 0) {
  quoteServiceType.innerHTML = '<option value="">Select a service...</option>';
  b.services.forEach(service => {
    const option = document.createElement('option');
    option.value = service.name;
    option.textContent = service.name;
    quoteServiceType.appendChild(option);
  });
} else if (quoteServiceType) {
  // Fallback options if no services are listed
  quoteServiceType.innerHTML = `
    <option value="">Select a service...</option>
    <option value="General">General Service</option>
    <option value="Consultation">Consultation</option>
    <option value="Repair">Repair</option>
    <option value="Installation">Installation</option>
    <option value="Maintenance">Maintenance</option>
  `;
}
  document.getElementById('quoteForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('quoteName').value.trim();
  const email = document.getElementById('quoteEmail').value.trim();
  const phone = document.getElementById('quotePhone').value.trim();
  const serviceType = document.getElementById('quoteServiceType')?.value.trim() || '';
  const message = document.getElementById('quoteMessage').value.trim();
  
  if (!name || !email || !serviceType || !message) {
    showToast('Please fill in all required fields (including service type).', 'warning');
    return;
  }
  
  try {
    const res = await fetch('/api/quotes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: id, name, email, phone, serviceType, message })
    });
    // ... rest of code stays the same
      if (res.ok) {
        document.getElementById('quoteForm').reset();
        document.getElementById('quoteSuccessMessage').classList.remove('hidden');
        setTimeout(() => {
          document.getElementById('quoteSuccessMessage').classList.add('hidden');
        }, 5000);
      } else {
        const err = await res.json();
        showToast(err.error || 'Failed to send. Please try again.', 'error');
      }
    } catch (err) {
      showToast('Network error. Please try again.', 'error');
    }
  });

  document.getElementById('reviewForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rating = document.getElementById('reviewRating').value;
    const comment = document.getElementById('reviewComment').value;
    const isAnonymous = document.getElementById('reviewAnonymous')?.checked || false;
    if (!rating) {
      showToast('Please select a rating.', 'warning');
      return;
    }
    const res = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${authToken}` },
      body: JSON.stringify({ providerId: id, rating: parseInt(rating), comment, isAnonymous })
    });
    if (res.ok) {
      showToast('Review submitted!', 'success');
      location.reload();
    } else {
      showToast('Failed to submit review.', 'error');
    }
  });
}

// Booking helpers
window.showBookingForm = (serviceId) => {
  const formDiv = document.getElementById(`bookingForm-${serviceId}`);
  if (formDiv) {
    formDiv.classList.toggle('hidden');
  }
};

window.submitBooking = async (serviceId, providerId) => {
  const token = localStorage.getItem('token');
  if (!token) {
    showToast('Please login to book.', 'warning');
    window.location.href = 'login.html?redirect=' + encodeURIComponent(location.pathname + location.search);
    return;
  }
  const input = document.getElementById(`bookingTime-${serviceId}`);
  const isDayBased = input.dataset.dayBased === '1';
  const notes = document.getElementById(`bookingNotes-${serviceId}`).value;

  let startTime, days;
  if (isDayBased) {
    // Range-mode flatpickr's raw input.value is a display string like
    // "2026-01-05 to 2026-01-08", not a parseable date -- read the actual
    // selected dates from the flatpickr instance instead.
    const fp = input._flatpickr;
    if (!fp || fp.selectedDates.length === 0) {
      showToast('Please select your dates.', 'warning');
      return;
    }
    const startDate = new Date(fp.selectedDates[0]);
    startDate.setHours(12, 0, 0, 0); // midday avoids timezone rollover pushing it into the previous/next calendar day
    startTime = startDate.toISOString();
    days = parseInt(input.dataset.numDays, 10) || 1;
  } else {
    startTime = input.value;
    if (!startTime) {
      showToast('Please select a date and time.', 'warning');
      return;
    }
  }

  // Prevent past dates (extra client-side check)
  const selectedDate = new Date(startTime);
  const now = new Date();
  if (isNaN(selectedDate.getTime())) {
    showToast('Please select a valid date.', 'warning');
    return;
  }
  if (selectedDate < now && !isDayBased) {
    showToast('Cannot book a past date or time.', 'warning');
    return;
  }

  const btn = document.querySelector(`.confirm-booking-btn[data-service-id="${serviceId}"]`);
  const originalText = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Booking...'; btn.classList.add('opacity-70'); }

  try {
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      body: JSON.stringify({ providerId, serviceId, startTime, notes, days })
    });
    if (res.ok) {
      showToast('Booking sent! 🎉', 'success');
      location.reload();
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || (data.errors && data.errors[0]?.msg) || 'Booking failed', 'error');
      if (btn) { btn.disabled = false; btn.textContent = originalText; btn.classList.remove('opacity-70'); }
    }
  } catch (err) {
    showToast('Network error. Please try again.', 'error');
    if (btn) { btn.disabled = false; btn.textContent = originalText; btn.classList.remove('opacity-70'); }
  }
};
// Request push notification permission
async function requestPushPermission() {
  if (!('Notification' in window)) {
    console.log('This browser does not support notifications');
    return;
  }
  
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    console.log('🔔 Push notifications enabled');
    // Register service worker here
  }
}

// Call after login
if (currentUser) {
  requestPushPermission();
}
// Google Calendar Integration
async function checkCalendarStatus() {
  try {
    const res = await fetch('/api/calendar/status', {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    const data = await res.json();
    const statusText = document.getElementById('calendarStatusText');
    const connectBtn = document.getElementById('connectCalendarBtn');
    const disconnectBtn = document.getElementById('disconnectCalendarBtn');
    
    if (data.connected) {
      statusText.textContent = '✅ Connected';
      connectBtn.classList.add('hidden');
      disconnectBtn.classList.remove('hidden');
    } else {
      statusText.textContent = '❌ Not connected';
      connectBtn.classList.remove('hidden');
      disconnectBtn.classList.add('hidden');
    }
  } catch (err) {
    console.error('Calendar status error:', err);
  }
}

document.addEventListener('DOMContentLoaded', function() {
  // Google Calendar connect/disconnect wiring lives in initDashboard() below,
  // run after the dashboard content (and calendar section) is rendered.
});
// ========== PROVIDER DASHBOARD ==========
async function initDashboard() {
  const content = document.getElementById('dashboardContent');

  if (!authToken) {
    content.innerHTML = '<div class="text-center py-20">Please <a href="login.html?redirect=dashboard.html" class="text-[var(--orange)] hover:underline">login</a> as a provider.</div>';
    return;
  }

  if (!currentUser) await loadCurrentUser();

  if (!currentUser || currentUser.role !== 'provider') {
    content.innerHTML = '<div class="text-center py-20">Please <a href="login.html?redirect=dashboard.html" class="text-[var(--orange)] hover:underline">login</a> as a provider.</div>';
    return;
  }

  content.innerHTML = '<div class="text-center py-20">Loading dashboard...</div>';

  try {
    let stats = { totalBookings: 0, totalReviews: 0, totalQuotes: 0, profileViews: 0 };
    let bookings = [];
    let services = [];
    let profile = {};
    let hours = [];
    let subInfo = { subscription_tier: 'basic', subscription_end: null };
    let viewData = [];
    let notifications = [];
    let portfolioItems = [];
    let quotes = [];
    let reviews = [];
    let disputes = [];

    // Fire every independent request in parallel instead of one-at-a-time --
    // sequential awaits here were the main cause of slow dashboard loads,
    // since 9 round-trips in series (even at ~200ms each) adds up fast.
    const [
      statsRes, bookingsRes, servicesRes, profileRes, hoursRes,
      subRes, notifRes, portfolioRes, quotesRes, reviewsRes, disputesRes
    ] = await Promise.allSettled([
      apiFetch('/api/dashboard/stats'),
      apiFetch('/api/dashboard/recent-bookings'),
      apiFetch('/api/dashboard/services'),
      apiFetch('/api/dashboard/profile'),
      apiFetch('/api/dashboard/hours'),
      apiFetch('/api/subscriptions/me'),
      apiFetch('/api/dashboard/notifications'),
      apiFetch('/api/dashboard/portfolio'),
      apiFetch('/api/quotes/my'),
      apiFetch('/api/reviews/mine'),
      apiFetch('/api/disputes/mine'),
    ]);

    async function readJsonIfOk(settledResult, label) {
      try {
        if (settledResult.status === 'fulfilled' && settledResult.value.ok) {
          return await settledResult.value.json();
        }
      } catch (e) { console.error(`${label} error:`, e); }
      return null;
    }

    stats = (await readJsonIfOk(statsRes, 'Stats')) || stats;
    bookings = (await readJsonIfOk(bookingsRes, 'Bookings')) || bookings;
    services = (await readJsonIfOk(servicesRes, 'Services')) || services;
    profile = (await readJsonIfOk(profileRes, 'Profile')) || profile;
    hours = (await readJsonIfOk(hoursRes, 'Hours')) || hours;
    subInfo = (await readJsonIfOk(subRes, 'Subscription')) || subInfo;
    notifications = (await readJsonIfOk(notifRes, 'Notifications')) || notifications;
    portfolioItems = (await readJsonIfOk(portfolioRes, 'Portfolio')) || portfolioItems;
    quotes = (await readJsonIfOk(quotesRes, 'Quotes')) || quotes;
    reviews = (await readJsonIfOk(reviewsRes, 'Reviews')) || reviews;
    disputes = (await readJsonIfOk(disputesRes, 'Disputes')) || disputes;

    // This one genuinely depends on subInfo (only fetched for paid tiers),
    // so it has to run after the batch above resolves.
    if (subInfo.subscription_tier !== 'basic') {
      try {
        const viewsRes = await apiFetch('/api/dashboard/profile-views-chart');
        if (viewsRes.ok) viewData = await viewsRes.json();
      } catch (e) { console.error('Chart data error:', e); }
    }

    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const isCarRental = profile.category === 'Car Rental';
    const isAccommodation = profile.category === 'Accommodation';

    const servicesHtml = services.map(s => `
      <div class="p-3 bg-[var(--card-bg)] rounded-xl border mb-2">
        <div class="flex justify-between items-center flex-wrap gap-2">
          <div>
            <strong>${escapeHtml(s.name)}</strong> – N$${s.price} ${isCarRental ? '/day' : isAccommodation ? '/night' : `/ ${s.duration_minutes}min`}
            <span class="ml-2 text-xs px-2 py-0.5 rounded-full ${s.is_available === false ? 'bg-red-500/20 text-red-500' : 'bg-green-500/20 text-green-500'}">${s.is_available === false ? 'Unavailable' : 'Available'}</span>
            ${specsChipsHtml(s)}
          </div>
          <div class="flex gap-2">
            <button onclick="toggleEditService('${s.id}')" class="btn-secondary text-xs py-1 px-2">✏️ Edit</button>
            <button onclick="toggleServiceAvailability('${s.id}', ${s.is_available === false ? 'true' : 'false'}, this)" class="btn-secondary text-xs py-1 px-2">
              Mark ${s.is_available === false ? 'Available' : 'Unavailable'}
            </button>
            ${(isCarRental || isAccommodation) ? `<button onclick="toggleDateManager('${s.id}')" class="btn-secondary text-xs py-1 px-2">📅 Manage Dates</button>` : ''}
            <label class="btn-secondary text-xs py-1 px-2 cursor-pointer">📷 Add Photos
              <input type="file" accept="image/*" multiple class="hidden" onchange="uploadServiceImage('${s.id}', this.files)">
            </label>
            <button onclick="archiveService('${s.id}')" class="btn-secondary text-xs py-1 px-2" title="Remove from view without deleting (safe for cars/rooms with booking history)">📦 Archive</button>
            <button onclick="deleteService('${s.id}')" class="text-red-500">Delete</button>
          </div>
        </div>
        <div id="editService-${s.id}" class="hidden mt-3 p-3 bg-[var(--background-tertiary)] rounded-lg border border-[var(--border)]">
          <form id="editServiceForm-${s.id}" class="space-y-3" data-service-id="${s.id}">
            <input name="name" value="${escapeHtml(s.name)}" placeholder="${isCarRental ? 'Car (e.g. Toyota Corolla 2022)' : isAccommodation ? 'Room type (e.g. Deluxe Double Room)' : 'Service name'}" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
            <textarea name="description" placeholder="${isCarRental ? 'Any other details about the car...' : isAccommodation ? 'Any other details about the room...' : 'Description (optional)'}" rows="2" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">${escapeHtml(s.description || '')}</textarea>
            ${specsAmenitiesFieldsHtml(isCarRental, isAccommodation, s.specs || {}, s.amenities || [])}
            <input name="price" value="${s.price}" placeholder="${isCarRental ? 'Price per day (N$)' : isAccommodation ? 'Price per night (N$)' : 'Price (N$)'}" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
            ${(isCarRental || isAccommodation)
              ? `<input type="hidden" name="duration_minutes" value="1440">`
              : `<input name="duration_minutes" value="${s.duration_minutes}" placeholder="Duration (minutes)" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">`
            }
            <div class="flex gap-2">
              <button type="submit" class="btn-primary flex-1">Save Changes</button>
              <button type="button" onclick="toggleEditService('${s.id}')" class="btn-secondary">Cancel</button>
            </div>
          </form>
        </div>
        ${(isCarRental || isAccommodation) ? `
          <div id="dateManager-${s.id}" class="hidden mt-3 p-3 bg-[var(--background-tertiary)] rounded-lg border border-[var(--border)]">
            <p class="text-xs text-[var(--foreground-muted)] mb-2">Click dates to block them (e.g. maintenance, already committed elsewhere). Dates from actual bookings are blocked automatically and can't be removed here.</p>
            <input type="text" id="dateManagerInput-${s.id}" class="w-full" placeholder="Loading calendar...">
          </div>
        ` : ''}
        ${s.image_urls && s.image_urls.length ? `
          <div class="flex gap-2 mt-2 flex-wrap items-center">
            ${s.image_urls.map((url, i) => `
              <div class="relative group">
                <img src="${escapeHtml(url)}" class="h-14 w-14 object-cover rounded-lg border border-[var(--border)]">
                <button onclick="deleteServiceImage('${s.id}', ${i})" class="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white text-xs opacity-0 group-hover:opacity-100 transition-opacity" title="Remove photo">✕</button>
              </div>
            `).join('')}
            <span class="text-xs text-[var(--foreground-muted)]">${s.image_urls.length} photo${s.image_urls.length > 1 ? 's' : ''}</span>
          </div>
        ` : `<p class="text-xs text-[var(--foreground-muted)] mt-2">No photos yet — add some so clients can see ${isCarRental ? 'the car' : isAccommodation ? 'the room' : 'this'}.</p>`}
      </div>
    `).join('');

    const hoursHtml = days.map((dayName, day) => {
      const hour = hours.find(h => h.day_of_week === day) || {};
      return `
        <div class="p-3 border rounded-lg">
          <div class="font-bold mb-2">${escapeHtml(dayName)}</div>
          <div class="flex gap-2 items-center">
            <input type="time" name="open_${day}" value="${hour.open_time || ''}" class="p-2 border rounded-lg flex-1" ${hour.is_closed ? 'disabled' : ''}>
            <span>–</span>
            <input type="time" name="close_${day}" value="${hour.close_time || ''}" class="p-2 border rounded-lg flex-1" ${hour.is_closed ? 'disabled' : ''}>
          </div>
          <label class="flex items-center gap-2 mt-2 text-sm">
            <input type="checkbox" name="closed_${day}" ${hour.is_closed ? 'checked' : ''} onchange="toggleHoursDisabled(this, ${day})">
            Closed all day
          </label>
        </div>
      `;
    }).join('');

    let html = `
      <!-- Subscription Card -->
      <div class="bg-[var(--card-bg)] p-6 rounded-2xl border mb-12">
        <div class="flex justify-between items-center flex-wrap gap-4">
          <div>
            <h2 class="text-2xl font-bold">Current Plan: <span class="text-accent">${escapeHtml(subInfo.subscription_tier || 'basic')}</span> ${tip('dash.plan')}</h2>
            ${subInfo.subscription_end ? `<p class="text-sm text-gray-500">Renews on ${new Date(subInfo.subscription_end).toLocaleDateString()}</p>` : '<p class="text-sm text-gray-500">Free plan – upgrade for more visibility</p>'}
          </div>
          <a href="checkout.html" class="btn-primary">Upgrade Plan</a>
        </div>
      </div>
    `;

    if (notifications.length > 0) {
      html += `
        <div class="mb-6 p-4 bg-accent-light border-l-4 border-accent rounded-xl">
          <div class="flex justify-between items-center">
            <div>
              <h3 class="font-bold text-accent">🔔 New Notifications ${tip('dash.notifications')}</h3>
              <ul class="mt-2 text-sm space-y-1">
                ${notifications.map(n => `
                  <li>• ${escapeHtml(n.message)} <span class="text-xs text-gray-500">(${new Date(n.created_at).toLocaleString()})</span></li>
                `).join('')}
              </ul>
            </div>
            <button id="markNotificationsReadBtn" class="btn-secondary text-xs py-1 px-3">Mark as read</button>
          </div>
        </div>
      `;
    }

    // "Near me" search only lists providers with a map pin, so an unpinned
    // business is invisible to everyone searching nearby.
    if (profile.lat == null || profile.lng == null) {
      html += `
        <div class="mb-6 p-4 bg-accent-light border-l-4 border-accent rounded-xl flex justify-between items-center flex-wrap gap-3">
          <div>
            <h3 class="font-bold text-accent">📍 Set your location to appear in "Near me"</h3>
            <p class="mt-1 text-sm">Customers can search for businesses close to them. Click your spot on the map under Business Profile, then press Update Profile.</p>
          </div>
          <a href="#locationPicker" class="btn-secondary text-xs py-1 px-3">Set location</a>
        </div>
      `;
    }

    html += `
      <div class="grid grid-cols-1 md:grid-cols-4 gap-6 mb-12">
        <div class="bg-[var(--card-bg)] p-6 rounded-2xl border"><div class="text-3xl font-black text-accent">${stats.totalBookings || 0}</div><div>Bookings ${tip('dash.stat.bookings')}</div></div>
        <div class="bg-[var(--card-bg)] p-6 rounded-2xl border"><div class="text-3xl font-black text-accent">${stats.totalReviews || 0}</div><div>Reviews ${tip('dash.stat.reviews')}</div></div>
        <div class="bg-[var(--card-bg)] p-6 rounded-2xl border"><div class="text-3xl font-black text-accent">${stats.totalQuotes || 0}</div><div>Quotes ${tip('dash.stat.quotes')}</div></div>
        <div class="bg-[var(--card-bg)] p-6 rounded-2xl border"><div class="text-3xl font-black text-accent">${stats.profileViews || 0}</div><div>Profile Views ${tip('dash.stat.views')}</div></div>
      </div>

      ${subInfo.subscription_tier !== 'basic' && viewData.length ? `
        <div class="mb-12">
          <h2 class="text-2xl font-bold mb-4">Profile Views (Last ${subInfo.subscription_tier === 'premium' ? 30 : 7} days) ${tip('dash.viewsChart')}</h2>
          <canvas id="viewsChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas>
        </div>
      ` : ''}

      <!-- Client visits (rendered by visits.js) -->
      <div id="visitsSection" class="mb-12"></div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-12">
        <!-- LEFT COLUMN: BOOKINGS HISTORY + SERVICES -->
        <div>
          <!-- BOOKINGS HISTORY WITH FILTERS -->
          <h2 class="text-2xl font-bold mb-4">Bookings History ${tip('dash.bookings')}</h2>
          <div class="mb-4 flex flex-wrap gap-2">
            <button onclick="filterBookings('all')" class="btn-secondary text-xs py-1.5 px-3 booking-filter active" data-filter="all">All</button>
            <button onclick="filterBookings('pending')" class="btn-secondary text-xs py-1.5 px-3 booking-filter" data-filter="pending">🟡 Pending</button>
            <button onclick="filterBookings('confirmed')" class="btn-secondary text-xs py-1.5 px-3 booking-filter" data-filter="confirmed">🔵 Confirmed</button>
            <button onclick="filterBookings('completed')" class="btn-secondary text-xs py-1.5 px-3 booking-filter" data-filter="completed">🟢 Completed</button>
            <button onclick="filterBookings('cancelled')" class="btn-secondary text-xs py-1.5 px-3 booking-filter" data-filter="cancelled">🔴 Cancelled</button>
          </div>
          <div id="bookingsList" class="space-y-3 max-h-96 overflow-y-auto">
            ${bookings.length ? bookings.map(b => `
              <div class="bg-[var(--card-bg)] p-4 rounded-2xl border hover:shadow-[var(--card-shadow-hover)] transition-shadow duration-300 flex justify-between flex-wrap gap-2">
                <div>
                  <strong>${escapeHtml(b.client_name)}</strong><br>
                  <span class="text-[var(--foreground-secondary)]">📅 ${escapeHtml(b.service_name || 'Service')} – ${new Date(b.start_time).toLocaleString()}</span>
                  <br><span class="text-xs px-2 py-0.5 rounded-full ${getStatusBadgeColor(b.status)}">${b.status}</span>
                </div>
                <select onchange="updateBookingStatus('${b.id}', this.value)" class="p-2 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] h-fit">
                  <option ${b.status==='pending'?'selected':''}>pending</option>
                  <option ${b.status==='confirmed'?'selected':''}>confirmed</option>
                  <option ${b.status==='completed'?'selected':''}>completed</option>
                  <option ${b.status==='cancelled'?'selected':''}>cancelled</option>
                </select>
              </div>
            `).join('') : '<div class="text-[var(--foreground-muted)] text-center py-8 bg-[var(--card-bg)] rounded-2xl border">No bookings yet.</div>'}
          </div>

          <!-- SERVICES / CARS / ROOMS SECTION -->
          <h2 class="text-2xl font-bold mt-8 mb-4">${isCarRental ? `🚗 Your Cars ${services.length ? `(${services.length})` : ''}` : isAccommodation ? `🛏️ Your Rooms ${services.length ? `(${services.length})` : ''}` : 'Services'} ${tip('dash.services', { ideas: profile.category, fill: '#addServiceForm input[name="name"]' })}</h2>
          <p class="text-sm text-[var(--foreground-muted)] -mt-3 mb-4">${isCarRental ? 'Add as many cars as you like. Each one gets its own photos, price, and availability toggle — clients only ever see cars marked Available.' : isAccommodation ? 'Add as many room types as you like. Each one gets its own photos, price, and availability toggle — clients only ever see rooms marked Available.' : 'Manage the services you offer clients.'}</p>
          <div id="servicesList" class="space-y-2 mb-4">${servicesHtml || `<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">${isCarRental ? 'No cars added yet.' : isAccommodation ? 'No rooms added yet.' : 'No services added yet.'}</div>`}</div>
          <form id="addServiceForm" class="bg-[var(--card-bg)] p-5 rounded-2xl border space-y-3">
            <input name="name" placeholder="${isCarRental ? 'Car (e.g. Toyota Corolla 2022)' : isAccommodation ? 'Room type (e.g. Deluxe Double Room)' : 'Service name'}" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
            <textarea name="description" placeholder="${isCarRental ? 'Any other details about the car...' : isAccommodation ? 'Any other details about the room...' : 'Description (optional)'}" rows="2" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20"></textarea>
            ${specsAmenitiesFieldsHtml(isCarRental, isAccommodation)}
            <input name="price" placeholder="${isCarRental ? 'Price per day (N$)' : isAccommodation ? 'Price per night (N$)' : 'Price (N$)'}" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">
            ${(isCarRental || isAccommodation)
              ? `<input type="hidden" name="duration_minutes" value="1440"><p class="text-xs text-[var(--foreground-muted)]">Booked per ${isCarRental ? 'day' : 'night'} (1 day = 1440 min, handled automatically).</p>`
              : `<input name="duration_minutes" placeholder="Duration (minutes)" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">`
            }
            <button type="submit" class="btn-primary w-full">➕ ${isCarRental ? 'Add Car' : isAccommodation ? 'Add Room' : 'Add Service'}</button>
          </form>
        </div>

        <!-- RIGHT COLUMN: PROFILE + HOURS -->
        <div>
          <h2 class="text-2xl font-bold mb-4">Business Profile ${tip('dash.profile')}</h2>
          <form id="profileForm" class="bg-[var(--card-bg)] p-4 rounded-xl border space-y-3">
            <input name="business_name" value="${escapeHtml(profile.business_name || '')}" placeholder="Business Name" class="w-full p-2 border rounded-lg">
            <textarea name="description" placeholder="Description" rows="3" class="w-full p-2 border rounded-lg">${escapeHtml(profile.description || '')}</textarea>
            <label class="text-xs font-black block -mb-2">Category ${tip('dash.category', { ideas: 'auto' })}</label>
            <select name="category" class="w-full p-2 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] text-[var(--foreground)]">
              <option value="">Select Category</option>
              ${[
                ['Salons', 'Salons & Beauty'], ['Cleaning', 'Cleaning Services'], ['Car Rental', 'Car Rentals'],
                ['Accommodation', 'Accommodation'], ['Plumbing', 'Plumbing'], ['Electrical', 'Electrical'],
                ['Catering', 'Catering'], ['Events', 'Events'], ['Home Repairs', 'Home Repairs'],
                ['Photographer', 'Photographer'], ['Financial Services', 'Financial Services']
              ].map(([value, label]) => `<option value="${value}" ${profile.category === value ? 'selected' : ''}>${label}</option>`).join('')}
            </select>
            <div id="financialSpecWrapDash" class="${profile.category === 'Financial Services' ? '' : 'hidden'}">
              <select name="financial_specialization" class="w-full p-2 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] text-[var(--foreground)]">
                <option value="">Select specialization...</option>
                ${['Cash Loans', 'Microlenders', 'Insurance', 'Accounting', 'Financial Advice'].map(s => `<option value="${s}" ${profile.financial_specialization === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </div>
            <input name="address" id="businessAddress" value="${escapeHtml(profile.address || '')}" placeholder="Address" class="w-full p-2 border rounded-lg">
            <input type="hidden" id="businessLat" name="lat" value="${profile.lat || ''}">
            <input type="hidden" id="businessLng" name="lng" value="${profile.lng || ''}">
            <input name="whatsapp_number" value="${escapeHtml(profile.whatsapp_number || '')}" placeholder="WhatsApp Number" class="w-full p-2 border rounded-lg">

            <div id="locationPicker" class="border-t pt-3 scroll-mt-24">
              <label class="font-bold block mb-2">📍 Click on map to set exact location</label>
              <div id="locationPickerMap" style="height: 300px; width: 100%; border-radius: 0.75rem; overflow: hidden; z-index: 1;"></div>
              <p class="text-xs text-gray-500 mt-2">Click anywhere on the map – a marker will appear. Press Update Profile to save it.</p>
            </div>

            <div class="border-t pt-3">
              <label class="font-bold">Logo</label>
              ${profile.logo_url ? `<img src="${escapeHtml(profile.logo_url)}" class="h-20 w-20 object-cover rounded mb-2">` : ''}
              <input type="file" id="logoUpload" accept="image/*" class="w-full">
              <button type="button" id="uploadLogoBtn" class="btn-secondary mt-2">Upload Logo</button>
            </div>
            <div class="border-t pt-3">
              <label class="font-bold">Cover Image</label>
              ${profile.cover_image_url ? `<img src="${escapeHtml(profile.cover_image_url)}" class="h-32 w-full object-cover rounded mb-2">` : ''}
              <input type="file" id="coverUpload" accept="image/*" class="w-full">
              <button type="button" id="uploadCoverBtn" class="btn-secondary mt-2">Upload Cover</button>
            </div>
            <div class="border-t pt-3">
              <label class="font-bold">Your Photo</label>
              <p class="text-xs text-[var(--foreground-muted)] mb-2">A photo of you (or the owner) so clients can see who's actually running the business. Shown on your public profile.</p>
              ${profile.owner_photo_url ? `<img src="${escapeHtml(profile.owner_photo_url)}" class="h-24 w-24 object-cover rounded-full mb-2 border-2 border-[var(--orange)]">` : ''}
              <input type="file" id="ownerPhotoUpload" accept="image/*" class="w-full">
              <button type="button" id="uploadOwnerPhotoBtn" class="btn-secondary mt-2">Upload Your Photo</button>
            </div>
            <button type="submit" class="btn-primary w-full">Update Profile</button>
          </form>

          <h2 class="text-2xl font-bold mt-8 mb-4">Business Hours ${tip('dash.hours')}</h2>
          <form id="hoursForm" class="bg-[var(--card-bg)] p-4 rounded-xl border">
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${hoursHtml}
            </div>
            <button type="submit" class="btn-primary w-full mt-4">Save Hours</button>
          </form>
        </div>
      </div>
    `;

    // Google Calendar sync section
    html += `
      <div class="mt-12 border-t pt-8">
        <h2 class="text-2xl font-bold mb-4">📅 Google Calendar Sync ${tip('dash.calendar')}</h2>
        <p class="text-sm text-[var(--foreground-muted)] mb-4">Connect your Google Calendar so new bookings are automatically added as events, and cancelled bookings are removed.</p>
        <div class="bg-[var(--card-bg)] p-4 rounded-xl border flex items-center justify-between flex-wrap gap-3">
          <div class="font-medium" id="calendarStatusText">Checking status...</div>
          <div class="flex gap-2">
            <button id="connectCalendarBtn" class="btn-primary hidden">Connect Google Calendar</button>
            <button id="disconnectCalendarBtn" class="btn-secondary hidden">Disconnect</button>
          </div>
        </div>
      </div>
    `;

    // Quote Requests section
    html += `
      <div class="mt-12 border-t pt-8">
        <h2 class="text-2xl font-bold mb-4">📋 Quote Requests ${tip('dash.quotes')}</h2>
        <p class="text-sm text-[var(--foreground-muted)] mb-4">Direct requests and broadcast requests for your service category. Higher-priority requests (from your subscription tier ranking) are listed first.</p>
        ${quotes.length === 0 ? '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-xl border">No quote requests yet.</div>' : `
        <div class="space-y-3">
          ${quotes.map(q => `
            <div class="p-4 bg-[var(--card-bg)] rounded-xl border ${!q.is_read && q.priority_rank > 0 ? 'border-l-4 border-l-[var(--orange)]' : ''}">
              <div class="flex justify-between items-start flex-wrap gap-2">
                <div>
                  <strong>${escapeHtml(q.client_name)}</strong>
                  ${q.service_type ? `<span class="ml-2 text-xs px-2 py-0.5 rounded-full bg-[var(--background-tertiary)] text-[var(--foreground-muted)]">${escapeHtml(q.service_type)}</span>` : ''}
                  ${!q.is_read && q.priority_rank > 0 ? '<span class="ml-2 text-xs px-2 py-0.5 rounded-full bg-[var(--orange)]/20 text-[var(--orange)]">New</span>' : ''}
                </div>
                <span class="text-xs text-[var(--foreground-muted)]">${new Date(q.created_at).toLocaleDateString()}</span>
              </div>
              <p class="text-sm mt-2">${escapeHtml(q.message)}</p>
              <div class="text-xs text-[var(--foreground-muted)] mt-2 flex gap-3 flex-wrap">
                <span>✉️ ${escapeHtml(q.client_email)}</span>
                ${q.client_phone ? `<span>📞 ${escapeHtml(q.client_phone)}</span>` : ''}
              </div>
              ${!q.is_read && q.priority_rank > 0 ? `<button onclick="markQuoteRead('${q.id}', this)" class="btn-secondary text-xs py-1 px-2 mt-3">Mark as read</button>` : ''}
            </div>
          `).join('')}
        </div>`}
      </div>
    `;

    // Reviews section
    html += `
      <div class="mt-12 border-t pt-8">
        <h2 class="text-2xl font-bold mb-4">⭐ Reviews ${tip('dash.reviews')}</h2>
        <p class="text-sm text-[var(--foreground-muted)] mb-4">Reply to reviews to show clients you're engaged. Your reply appears publicly under the review.</p>
        ${reviews.length === 0 ? '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-xl border">No reviews yet.</div>' : `
        <div class="space-y-3">
          ${reviews.map(r => `
            <div class="p-4 bg-[var(--card-bg)] rounded-xl border">
              <div class="flex justify-between items-start flex-wrap gap-2">
                <div>
                  <strong>${r.is_anonymous ? 'Anonymous' : escapeHtml(r.full_name)}</strong>
                  <span class="ml-2 text-amber-500">${'⭐'.repeat(r.rating)}</span>
                </div>
                <span class="text-xs text-[var(--foreground-muted)]">${new Date(r.created_at).toLocaleDateString()}</span>
              </div>
              ${r.comment ? `<p class="text-sm mt-2">${escapeHtml(r.comment)}</p>` : '<p class="text-sm mt-2 text-[var(--foreground-muted)] italic">No comment left.</p>'}
              ${r.response ? `
                <div class="mt-3 ml-4 p-3 bg-[var(--background-tertiary)] rounded-lg border-l-2 border-[var(--orange)]">
                  <p class="text-xs font-bold text-[var(--foreground-muted)] uppercase tracking-wide mb-1">Your reply</p>
                  <p class="text-sm">${escapeHtml(r.response)}</p>
                  <button onclick="showReviewReplyForm('${r.id}')" class="text-xs text-[var(--orange)] hover:underline mt-2">Edit reply</button>
                </div>
              ` : `<button onclick="showReviewReplyForm('${r.id}')" class="btn-secondary text-xs py-1 px-2 mt-3">Reply</button>`}
              <div id="reviewReplyForm-${r.id}" class="hidden mt-3">
                <textarea id="reviewReplyText-${r.id}" rows="2" placeholder="Write a public reply..." class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] focus:ring-2 focus:ring-[var(--orange)]/20">${r.response ? escapeHtml(r.response) : ''}</textarea>
                <div class="flex gap-2 mt-2">
                  <button onclick="submitReviewReply('${r.id}')" class="btn-primary text-xs py-1.5 px-3">Post Reply</button>
                  <button onclick="document.getElementById('reviewReplyForm-${r.id}').classList.add('hidden')" class="btn-secondary text-xs py-1.5 px-3">Cancel</button>
                </div>
              </div>
            </div>
          `).join('')}
        </div>`}
      </div>
    `;

    // Disputes section (issues clients have reported against this provider)
    const disputeStatusColorDash = (status) => ({
      open: 'bg-yellow-500/20 text-yellow-600 dark:text-yellow-400',
      investigating: 'bg-blue-500/20 text-blue-600 dark:text-blue-400',
      resolved: 'bg-green-500/20 text-green-600 dark:text-green-400',
      closed: 'bg-gray-500/20 text-gray-600 dark:text-gray-400',
    })[status] || 'bg-gray-500/20 text-gray-600 dark:text-gray-400';

    if (disputes.length > 0) {
      html += `
        <div class="mt-12 border-t pt-8">
          <h2 class="text-2xl font-bold mb-4">🚩 Reported Issues ${tip('dash.issues')}</h2>
          <p class="text-sm text-[var(--foreground-muted)] mb-4">Issues a client has raised about a booking. Our team reviews these; resolutions will show here once decided.</p>
          <div class="space-y-3">
            ${disputes.map(d => `
              <div class="p-4 bg-[var(--card-bg)] rounded-xl border">
                <div class="flex justify-between items-start flex-wrap gap-2">
                  <div>
                    <strong>${escapeHtml(d.reason)}</strong>
                    <span class="ml-2 text-xs text-[var(--foreground-muted)]">${escapeHtml(d.client_name)}${d.service_name ? ` · ${escapeHtml(d.service_name)}` : ''}</span>
                  </div>
                  <span class="px-2 py-1 rounded-full text-xs font-bold ${disputeStatusColorDash(d.status)}">${d.status}</span>
                </div>
                ${d.description ? `<p class="text-sm mt-2">${escapeHtml(d.description)}</p>` : ''}
                ${d.resolution ? `<div class="mt-2 p-2 bg-[var(--background-tertiary)] rounded-lg text-sm"><strong>Resolution:</strong> ${escapeHtml(d.resolution)}</div>` : ''}
                <p class="text-xs text-[var(--foreground-muted)] mt-2">Reported ${new Date(d.created_at).toLocaleDateString()}</p>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Portfolio section (not relevant for Car Rental / Accommodation --
    // those providers showcase individual cars/rooms instead, via the
    // Cars/Rooms section above, so a separate generic photo gallery is
    // redundant for them)
    if (!isCarRental && !isAccommodation) {
      html += `
        <div class="mt-12 border-t pt-8">
          <h2 class="text-2xl font-bold mb-4">📸 Portfolio ${tip('dash.portfolio')}</h2>
          <p class="text-sm text-[var(--foreground-muted)] mb-4">Showcase your work to potential clients.</p>
          <div id="portfolioGrid" class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            ${portfolioItems.length ? portfolioItems.map(item => `
              <div class="relative group border rounded-lg overflow-hidden bg-[var(--card-bg)]">
                <img src="${escapeHtml(item.image_url)}" class="w-full h-40 object-cover" onerror="this.src='https://placehold.co/400x300?text=No+Image'">
                ${item.title ? `<p class="text-xs font-semibold p-2">${escapeHtml(item.title)}</p>` : ''}
                <button onclick="deletePortfolioItem('${item.id}')" class="absolute top-2 right-2 bg-red-500 text-white rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            `).join('') : '<div class="col-span-full text-center text-[var(--foreground-muted)] py-4">No portfolio images yet.</div>'}
          </div>
          <form id="addPortfolioForm" class="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
            <div class="flex-1">
              <label class="block text-sm font-medium">Upload Image</label>
              <input type="file" id="portfolioImageInput" accept="image/*" class="w-full p-2 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] text-[var(--foreground)]">
            </div>
            <div>
              <label class="block text-sm font-medium">Title (optional)</label>
              <input type="text" id="portfolioTitle" placeholder="e.g., Wedding Decor" class="w-full p-2 border rounded-lg bg-[var(--bg-main)] border-[var(--border)] text-[var(--foreground)]">
            </div>
            <button type="submit" class="btn-primary whitespace-nowrap">Add to Portfolio</button>
          </form>
        </div>
      `;
    }

    content.innerHTML = html;

    if (typeof initProviderVisits === 'function') initProviderVisits(document.getElementById('visitsSection'));

    // ---------- GOOGLE CALENDAR SYNC ----------
    // (Wired up here, not at DOMContentLoaded, since these elements are
    // only added to the DOM once the dashboard HTML above is rendered.)
    checkCalendarStatus();

    // If we just got redirected back from Google's OAuth flow, confirm it and clean up the URL
    if (new URLSearchParams(window.location.search).get('calendar') === 'connected') {
      showToast('Google Calendar connected!', 'success');
      history.replaceState(null, '', window.location.pathname);
    }

    document.getElementById('connectCalendarBtn')?.addEventListener('click', async function() {
      try {
        const res = await apiFetch('/api/calendar/connect');
        const data = await res.json();
        if (data.authUrl) {
          window.location.href = data.authUrl;
        } else {
          showToast('Failed to start calendar connection', 'error');
        }
      } catch (err) {
        showToast('Failed to connect calendar', 'error');
      }
    });

    document.getElementById('disconnectCalendarBtn')?.addEventListener('click', async function() {
      if (!confirm('Disconnect your Google Calendar?')) return;
      try {
        const res = await apiFetch('/api/calendar/disconnect', { method: 'DELETE' });
        if (res.ok) {
          showToast('Calendar disconnected', 'success');
          checkCalendarStatus();
        } else {
          showToast('Failed to disconnect', 'error');
        }
      } catch (err) {
        showToast('Failed to disconnect', 'error');
      }
    });

    // ---------- BOOKING FILTER LOGIC ----------
    const allBookings = [...bookings]; // capture all bookings

    window.filterBookings = (filter) => {
      document.querySelectorAll('.booking-filter').forEach(btn => {
        btn.classList.remove('active');
      });
      const activeBtn = document.querySelector(`.booking-filter[data-filter="${filter}"]`);
      if (activeBtn) activeBtn.classList.add('active');

      let filtered = allBookings;
      if (filter !== 'all') {
        filtered = allBookings.filter(b => b.status === filter);
      }

      const list = document.getElementById('bookingsList');
      if (!list) return;

      if (filtered.length === 0) {
        list.innerHTML = '<div class="text-[var(--foreground-muted)] text-center py-8 bg-[var(--card-bg)] rounded-2xl border">No bookings match this filter.</div>';
        return;
      }

      list.innerHTML = filtered.map(b => `
        <div class="bg-[var(--card-bg)] p-4 rounded-2xl border hover:shadow-[var(--card-shadow-hover)] transition-shadow duration-300 flex justify-between flex-wrap gap-2">
          <div>
            <strong>${escapeHtml(b.client_name)}</strong><br>
            <span class="text-[var(--foreground-secondary)]">📅 ${escapeHtml(b.service_name || 'Service')} – ${new Date(b.start_time).toLocaleString()}</span>
            <br><span class="text-xs px-2 py-0.5 rounded-full ${getStatusBadgeColor(b.status)}">${b.status}</span>
          </div>
          <select onchange="updateBookingStatus('${b.id}', this.value)" class="p-2 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)] focus:outline-none focus:border-[var(--orange)] h-fit">
            <option ${b.status==='pending'?'selected':''}>pending</option>
            <option ${b.status==='confirmed'?'selected':''}>confirmed</option>
            <option ${b.status==='completed'?'selected':''}>completed</option>
            <option ${b.status==='cancelled'?'selected':''}>cancelled</option>
          </select>
        </div>
      `).join('');
    };

    // Mark notifications as read
    document.getElementById('markNotificationsReadBtn')?.addEventListener('click', async () => {
      await apiFetch('/api/dashboard/notifications/read', { method: 'PUT' });
      showToast('Notifications marked as read', 'success');
      location.reload();
    });

    // Leaflet map picker
    if (typeof L !== 'undefined' && document.getElementById('locationPickerMap')) {
      initLocationPicker(profile.lat, profile.lng);
    }

    // Chart
    if (subInfo.subscription_tier !== 'basic' && viewData.length && document.getElementById('viewsChart') && typeof Chart !== 'undefined') {
      new Chart(document.getElementById('viewsChart'), {
        type: 'line',
        data: {
          labels: viewData.map(v => v.date),
          datasets: [{ label: 'Views', data: viewData.map(v => parseInt(v.count)) }]
        }
      });
    }

    // Portfolio upload
    document.getElementById('addPortfolioForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fileInput = document.getElementById('portfolioImageInput');
      const title = document.getElementById('portfolioTitle').value.trim();
      if (!fileInput.files.length) {
        showToast('Please select an image.', 'warning');
        return;
      }
      const formData = new FormData();
      formData.append('image', fileInput.files[0]);
      try {
        const uploadRes = await fetch('/api/upload/portfolio', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${authToken}` },
          body: formData
        });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) throw new Error(uploadData.error || 'Upload failed');
        const portfolioRes = await apiFetch('/api/dashboard/portfolio', {
          method: 'POST',
          body: JSON.stringify({ image_url: uploadData.url, title })
        });
        if (portfolioRes.ok) {
          showToast('Portfolio image added!', 'success');
          location.reload();
        } else {
          const err = await portfolioRes.json();
          showToast(err.error || 'Failed to add portfolio item.', 'error');
        }
      } catch (err) {
        showToast('Error: ' + err.message, 'error');
      }
    });

    // Event listeners
    document.getElementById('profileForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(e.target);
      const data = Object.fromEntries(formData);
      await apiFetch('/api/dashboard/profile', { method: 'PUT', body: JSON.stringify(data) });
      showToast('Profile updated', 'success');
      location.reload();
    });

    document.querySelector('#profileForm select[name="category"]')?.addEventListener('change', function() {
      document.getElementById('financialSpecWrapDash')?.classList.toggle('hidden', this.value !== 'Financial Services');
    });

    // Shared by the Add form and every Edit form: pulls name/description/
    // price/duration plus the specs_*/amenity fields into the shape the
    // backend expects ({ ...fields, specs: {}, amenities: [] }).
    function parseServiceFormData(formEl) {
      const formData = new FormData(formEl);
      const data = {};
      const specs = {};
      const amenities = [];
      for (const [key, value] of formData.entries()) {
        if (key === 'amenity') {
          amenities.push(value);
        } else if (key.startsWith('spec_')) {
          if (value !== '') specs[key.replace('spec_', '')] = value;
        } else {
          data[key] = value;
        }
      }
      data.specs = specs;
      data.amenities = amenities;
      return data;
    }

    document.getElementById('addServiceForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = parseServiceFormData(e.target);

      const res = await apiFetch('/api/dashboard/services', { method: 'POST', body: JSON.stringify(data) });
      if (res.ok) {
        showToast(`${isCarRental ? 'Car' : isAccommodation ? 'Room' : 'Service'} added`, 'success');
        location.reload();
      } else {
        let message = 'Failed to add. Please try again.';
        try {
          const errData = await res.json();
          if (errData.error) message = errData.error;
          else if (errData.errors?.[0]?.msg) message = errData.errors[0].msg;
        } catch (e) {}
        showToast(message, 'error');
      }
    });

    // One Edit form per service/car/room (hidden until "Edit" is clicked).
    document.querySelectorAll('[id^="editServiceForm-"]').forEach(formEl => {
      formEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        const serviceId = formEl.dataset.serviceId;
        const data = parseServiceFormData(formEl);
        const res = await apiFetch(`/api/dashboard/services/${serviceId}`, { method: 'PUT', body: JSON.stringify(data) });
        if (res.ok) {
          showToast('Changes saved', 'success');
          location.reload();
        } else {
          let message = 'Failed to save changes. Please try again.';
          try {
            const errData = await res.json();
            if (errData.error) message = errData.error;
            else if (errData.errors?.[0]?.msg) message = errData.errors[0].msg;
          } catch (err) {}
          showToast(message, 'error');
        }
      });
    });

    document.getElementById('hoursForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      for (let day = 0; day <= 6; day++) {
        const openInput = document.querySelector(`[name="open_${day}"]`);
        const closeInput = document.querySelector(`[name="close_${day}"]`);
        const closedCheck = document.querySelector(`[name="closed_${day}"]`);
        let open_time = openInput?.value || '';
        let close_time = closeInput?.value || '';
        const is_closed = closedCheck?.checked || false;
        if (is_closed) { open_time = ''; close_time = ''; }
        await apiFetch('/api/dashboard/hours', { method: 'POST', body: JSON.stringify({ day_of_week: day, open_time: open_time || null, close_time: close_time || null, is_closed }) });
      }
      showToast('Hours saved', 'success');
      location.reload();
    });

    document.getElementById('uploadLogoBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('logoUpload');
      if (input.files.length) await uploadLogo(input.files[0]);
      location.reload();
    });

    document.getElementById('uploadCoverBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('coverUpload');
      if (input.files.length) await uploadCover(input.files[0]);
      location.reload();
    });

    document.getElementById('uploadOwnerPhotoBtn')?.addEventListener('click', async () => {
      const input = document.getElementById('ownerPhotoUpload');
      if (input.files.length) await uploadOwnerPhoto(input.files[0]);
      location.reload();
    });

  } catch (err) {
    console.error('Dashboard error:', err);
    content.innerHTML = `<div class="text-center py-20 text-red-500">Failed to load dashboard. Please <a href="login.html">login again</a>.</div>`;
  }
}

// Map picker for dashboard
let locationMap, locationMarker;
function initLocationPicker(initialLat, initialLng) {
  const mapContainer = document.getElementById('locationPickerMap');
  if (!mapContainer) return;
  const defaultLat = -22.5609;
  const defaultLng = 17.0658;
  const lat = initialLat ? parseFloat(initialLat) : defaultLat;
  const lng = initialLng ? parseFloat(initialLng) : defaultLng;

  locationMap = L.map(mapContainer).setView([lat, lng], 15);
  // Switched from CartoDB's basemap tiles to OpenStreetMap's own tile
  // servers -- Carto changed their free-tier policy to require an API key,
  // which broke this map everywhere it's used (it was showing
  // "API KEY REQUIRED" watermarked tiles instead of an actual map).
  // OSM's tiles are genuinely free with no key needed.
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(locationMap);

  if (initialLat && initialLng) {
    locationMarker = L.marker([lat, lng]).addTo(locationMap);
  }

  locationMap.on('click', function(e) {
    const newLat = e.latlng.lat;
    const newLng = e.latlng.lng;
    if (locationMarker) {
      locationMarker.setLatLng([newLat, newLng]);
    } else {
      locationMarker = L.marker([newLat, newLng]).addTo(locationMap);
    }
    document.getElementById('businessLat').value = newLat;
    document.getElementById('businessLng').value = newLng;
  });
}

// ========== GLOBAL ADMIN HELPER FUNCTIONS ==========
window.updateBookingStatus = async (id, status) => {
  await apiFetch(`/api/dashboard/bookings/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
  location.reload();
};

window.toggleEditService = (id) => {
  document.getElementById(`editService-${id}`)?.classList.toggle('hidden');
};

window.deleteService = async (id) => {
  if (!confirm('Delete this service?')) return;
  const res = await apiFetch(`/api/dashboard/services/${id}`, { method: 'DELETE' });
  if (res.ok) {
    showToast('Deleted', 'success');
    location.reload();
  } else {
    let message = 'Delete failed';
    try {
      const data = await res.json();
      if (data.error) message = data.error;
    } catch (e) { /* fall back to generic message */ }
    showToast(message, 'error');
  }
};

// ---------- Real per-date availability (Manage Dates) ----------
const dateManagerInstances = {}; // serviceId -> flatpickr instance, so we don't reinit on every toggle

window.toggleDateManager = async (serviceId) => {
  const panel = document.getElementById(`dateManager-${serviceId}`);
  if (!panel) return;
  panel.classList.toggle('hidden');
  if (panel.classList.contains('hidden')) return;

  // Lazy-init: only fetch + build the calendar the first time this
  // provider actually opens it for this car/room, not on every dashboard load.
  if (dateManagerInstances[serviceId]) return;

  const input = document.getElementById(`dateManagerInput-${serviceId}`);
  try {
    const [blockedRes, availRes] = await Promise.all([
      apiFetch(`/api/services/${serviceId}/blocked-dates`),
      fetch(`/api/services/${serviceId}/availability`),
    ]);
    const manualBlocks = blockedRes.ok ? await blockedRes.json() : [];
    const allBlocked = availRes.ok ? (await availRes.json()).blockedDates : [];
    // Dates blocked by an actual booking (not manually) can't be removed here
    const bookedOnly = allBlocked.filter(d => !manualBlocks.includes(d));

    dateManagerInstances[serviceId] = flatpickr(input, {
      inline: true,
      mode: 'multiple',
      dateFormat: 'Y-m-d',
      minDate: 'today',
      defaultDate: manualBlocks,
      disable: bookedOnly, // booked dates shown greyed out, can't be clicked
      onChange: async (selectedDates, dateStr, instance) => {
        const nowSelected = selectedDates.map(d => instance.formatDate(d, 'Y-m-d'));
        const toAdd = nowSelected.filter(d => !manualBlocks.includes(d));
        const toRemove = manualBlocks.filter(d => !nowSelected.includes(d));
        for (const d of toAdd) {
          await apiFetch(`/api/services/${serviceId}/blocked-dates`, { method: 'POST', body: JSON.stringify({ date: d }) });
          manualBlocks.push(d);
        }
        for (const d of toRemove) {
          await apiFetch(`/api/services/${serviceId}/blocked-dates/${d}`, { method: 'DELETE' });
          manualBlocks.splice(manualBlocks.indexOf(d), 1);
        }
        if (toAdd.length || toRemove.length) showToast('Availability updated', 'success');
      },
    });
  } catch (e) {
    console.error('Date manager error:', e);
    input.placeholder = 'Failed to load calendar';
  }
};

window.archiveService = async (id) => {
  if (!confirm('Archive this? It will be removed from your listing and hidden from clients, but its booking history stays intact. This cannot be undone from the dashboard.')) return;
  const res = await apiFetch(`/api/dashboard/services/${id}/archive`, { method: 'PUT' });
  if (res.ok) {
    showToast('Archived', 'success');
    location.reload();
  } else {
    let message = 'Archive failed';
    try {
      const data = await res.json();
      if (data.error) message = data.error;
    } catch (e) {}
    showToast(message, 'error');
  }
};

window.toggleServiceAvailability = async (id, makeAvailable, btnEl) => {
  const res = await apiFetch(`/api/dashboard/services/${id}/availability`, {
    method: 'PUT',
    body: JSON.stringify({ is_available: makeAvailable })
  });
  if (res.ok) {
    showToast(makeAvailable ? 'Marked as available' : 'Marked as unavailable', 'success');
    // Update this one card in place instead of reloading the whole
    // dashboard -- the toggle only ever affects this single card's own
    // status badge and button label.
    if (btnEl) {
      const isNowAvailable = makeAvailable === true || makeAvailable === 'true';
      const badge = btnEl.closest('div.p-3')?.querySelector('span.ml-2');
      if (badge) {
        badge.textContent = isNowAvailable ? 'Available' : 'Unavailable';
        badge.className = `ml-2 text-xs px-2 py-0.5 rounded-full ${isNowAvailable ? 'bg-green-500/20 text-green-500' : 'bg-red-500/20 text-red-500'}`;
      }
      btnEl.textContent = `Mark ${isNowAvailable ? 'Unavailable' : 'Available'}`;
      btnEl.setAttribute('onclick', `toggleServiceAvailability('${id}', ${!isNowAvailable}, this)`);
    } else {
      location.reload(); // fallback if called without a button reference
    }
  } else {
    showToast('Failed to update availability', 'error');
  }
};

window.markQuoteRead = async (id, btnEl) => {
  const res = await apiFetch(`/api/quotes/${id}/read`, { method: 'PUT' });
  if (res.ok) {
    btnEl.closest('div.p-4').classList.remove('border-l-4', 'border-l-[var(--orange)]');
    btnEl.remove();
    showToast('Marked as read', 'success');
  } else {
    showToast('Failed to update', 'error');
  }
};

window.showReviewReplyForm = (id) => {
  document.getElementById(`reviewReplyForm-${id}`)?.classList.remove('hidden');
};

window.submitReviewReply = async (id) => {
  const textarea = document.getElementById(`reviewReplyText-${id}`);
  const text = textarea.value.trim();
  if (!text) return showToast('Reply cannot be empty', 'warning');
  const res = await apiFetch(`/api/reviews/${id}/respond`, {
    method: 'PUT',
    body: JSON.stringify({ response: text })
  });
  if (res.ok) {
    showToast('Reply posted', 'success');
    location.reload();
  } else {
    showToast('Failed to post reply', 'error');
  }
};

window.uploadServiceImage = async (serviceId, fileList) => {
  const files = Array.from(fileList);
  if (files.length === 0) return;
  const formData = new FormData();
  files.forEach(file => formData.append('images', file));
  showToast(`Uploading ${files.length} photo${files.length > 1 ? 's' : ''}...`, 'info');
  const res = await fetch(`/api/upload/service/${serviceId}`, { method: 'POST', headers: { 'Authorization': `Bearer ${authToken}` }, body: formData });
  if (res.ok) { showToast('Photos uploaded', 'success'); location.reload(); }
  else showToast('Upload failed', 'error');
};

window.deleteServiceImage = async (serviceId, index) => {
  if (!confirm('Remove this photo?')) return;
  const res = await fetch(`/api/upload/service/${serviceId}/image/${index}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${authToken}` } });
  if (res.ok) { showToast('Photo removed', 'success'); location.reload(); }
  else showToast('Failed to remove photo', 'error');
};

window.toggleHoursDisabled = (checkbox, day) => {
  const openInput = document.querySelector(`[name="open_${day}"]`);
  const closeInput = document.querySelector(`[name="close_${day}"]`);
  if (checkbox.checked) {
    openInput.disabled = true;
    closeInput.disabled = true;
    openInput.value = '';
    closeInput.value = '';
  } else {
    openInput.disabled = false;
    closeInput.disabled = false;
  }
};

// ========== ADMIN DASHBOARD ==========
// *** THIS IS THE UPDATED VERSION WITH THE MANAGE DROPDOWN ***
async function initAdmin() {
  if (!currentUser || currentUser.role !== 'admin') {
    window.location.href = 'login.html?redirect=admin.html';
    return;
  }
  const logoutBtn = document.getElementById('logoutAdminBtn');
  if (logoutBtn) logoutBtn.addEventListener('click', logout);

  const [
    statsRes, chartDataRes, pendingRes, usersRes, feedRes,
    bookingsRes, analyticsRes, invoicesRes, paymentsDataRes, bannersRes
  ] = await Promise.all([
    apiFetch('/api/admin/stats'),
    apiFetch('/api/admin/chart-data'),
    apiFetch('/api/admin/pending-verifications'),
    apiFetch('/api/admin/users'),
    apiFetch('/api/admin/activity-feed'),
    apiFetch('/api/admin/bookings'),
    apiFetch('/api/admin/advanced-analytics'),
    apiFetch('/api/admin/invoices'),
    apiFetch('/api/admin/payments'),
    apiFetch('/api/banners/all'),
  ]);

  // Read each response defensively: if one endpoint fails, log which one
  // and fall back to an empty-but-valid shape, instead of letting a single
  // failure throw partway through rendering and leave the whole admin page
  // stuck on its loading spinner with no visible error.
  async function readAdminJson(res, label, fallback) {
    if (!res.ok) {
      console.error(`Admin ${label} request failed: ${res.status}`);
      return fallback;
    }
    try {
      return await res.json();
    } catch (e) {
      console.error(`Admin ${label} response was not valid JSON:`, e);
      return fallback;
    }
  }

  const [stats, chartData, pending, users, feed, bookings, analytics, invoices, paymentsData, banners] = await Promise.all([
    readAdminJson(statsRes, 'stats', {}),
    readAdminJson(chartDataRes, 'chart-data', { registrations: [], categories: [], tiers: [], cities: [], revenue: [] }),
    readAdminJson(pendingRes, 'pending-verifications', []),
    readAdminJson(usersRes, 'users', []),
    readAdminJson(feedRes, 'activity-feed', []),
    readAdminJson(bookingsRes, 'bookings', []),
    readAdminJson(analyticsRes, 'advanced-analytics', {}),
    readAdminJson(invoicesRes, 'invoices', []),
    readAdminJson(paymentsDataRes, 'payments', { payments: [], summary: { totalRevenue: 0, totalPayments: 0, activeSubscriptions: 0, expiredSubscriptions: 0 } }),
    readAdminJson(bannersRes, 'banners', []),
  ]);

  // Store users globally for deactivate/reactivate toggling
  window._users = users;

  // ---------- PERMANENTLY DELETE USER ----------
  window.deleteUser = async (id) => {
    if (!confirm('⚠️ WARNING: This will permanently delete this user and ALL their data (services, bookings, reviews, etc.). This cannot be undone! Are you sure?')) {
      return;
    }
    
    if (!confirm('Final confirmation: Are you ABSOLUTELY sure you want to delete this user?')) {
      return;
    }
    
    try {
      const res = await apiFetch(`/api/admin/users/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('User permanently deleted.', 'success');
        location.reload();
      } else {
        const data = await res.json();
        showToast(data.error || 'Delete failed.', 'error');
      }
    } catch (err) {
      showToast('Network error. Please try again.', 'error');
    }
  };

  // ---- HTML with fixed chart containers ----
  let html = `
    <!-- Filled by visits.js when flagged visits are waiting for review -->
    <div id="flaggedVisitsBanner"></div>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
      ${Object.entries(stats).map(([k, v]) => {
        const label = k
          .replace(/([A-Z])/g, ' $1')
          .replace(/^./, str => str.toUpperCase())
          .replace(/([a-z])([A-Z])/g, '$1 $2');
        return `
          <div class="p-4 bg-[var(--card-bg)] rounded-2xl border overflow-hidden">
            <div class="text-2xl font-black text-accent">${v}</div>
            <div class="text-xs text-[var(--foreground-muted)] break-words">${label}</div>
          </div>
        `;
      }).join('')}
      <div class="p-4 bg-[var(--card-bg)] rounded-2xl border overflow-hidden">
        <div class="text-2xl font-black text-accent">${analytics.activeProviders || 0}</div>
        <div class="text-xs text-[var(--foreground-muted)] break-words">Active Providers (30d)</div>
      </div>
    </div>

    <div class="grid grid-cols-2 gap-8 mb-8">
      <div style="height: 200px; max-width: 100%;"><canvas id="regChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
      <div style="height: 200px; max-width: 100%;"><canvas id="catChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
    </div>
    <div class="grid grid-cols-2 gap-8 mb-8">
      <div style="height: 200px; max-width: 100%;"><canvas id="tierChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
      <div style="height: 200px; max-width: 100%;"><canvas id="cityChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
    </div>
    <div class="grid grid-cols-2 gap-8 mb-8">
      <div style="height: 200px; max-width: 100%;"><canvas id="revenueChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
      <div style="height: 200px; max-width: 100%;"><canvas id="bookingsByCategoryChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
    </div>
    <div class="grid grid-cols-1 gap-8 mb-8">
      <div style="height: 200px; max-width: 100%;"><canvas id="regionChart" class="bg-[var(--card-bg)] p-4 rounded-2xl"></canvas></div>
    </div>

    <!-- Client visits (rendered by visits.js) -->
    <div id="adminVisitsSection" class="mb-8"></div>

    <div class="mb-8">
      <h2 class="text-2xl font-bold mb-4">All Bookings</h2>
      <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border p-4">
        <table class="w-full text-sm">
          <thead><tr><th>Client</th><th>Provider</th><th>Service</th><th>Date</th><th>Status</th></tr></thead>
          <tbody>
            ${bookings.map(b => `
              <tr class="border-b">
                <td>${escapeHtml(b.client_name)}</td>
                <td>${escapeHtml(b.business_name)}</td>
                <td>${escapeHtml(b.service_name || 'N/A')}</td>
                <td>${new Date(b.start_time).toLocaleString()}</td>
                <td><span class="px-2 py-1 rounded-full text-xs ${b.status === 'confirmed' ? 'bg-green-500/20 text-green-500' : b.status === 'pending' ? 'bg-yellow-500/20 text-yellow-500' : 'bg-red-500/20 text-red-500'}">${b.status}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="mb-8">
      <div class="flex justify-between items-center mb-4 flex-wrap gap-2">
        <h2 class="text-2xl font-bold">Pending Verifications</h2>
        ${pending.length > 0 ? `
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-sm text-[var(--foreground-muted)]"><span id="selectedCount">0</span> selected</span>
            <button id="bulkApproveBtn" class="btn-primary text-xs py-1.5 px-3">Approve Selected</button>
            <button id="bulkRejectBtn" class="btn-secondary text-xs py-1.5 px-3">Reject Selected</button>
          </div>
        ` : ''}
      </div>
      ${pending.length === 0 ? '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">No pending verifications.</div>' : pending.map(p => `
        <div class="p-4 border rounded-xl mb-2 flex justify-between items-center bg-[var(--card-bg)]">
          <label class="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" class="pending-checkbox w-4 h-4" value="${p.user_id}">
            <span>${escapeHtml(p.business_name)} (${escapeHtml(p.email)})</span>
          </label>
          <div>
            <button onclick="approveProvider('${p.user_id}')" class="btn-primary text-sm mr-2">Approve</button>
            <button onclick="rejectProvider('${p.user_id}')" class="btn-secondary text-sm">Reject</button>
          </div>
        </div>
      `).join('')}
    </div>

    <!-- ========== BANNER MANAGEMENT ========== -->
    <div class="mb-8">
      <div class="flex justify-between items-center mb-4">
        <h2 class="text-2xl font-bold">📢 Banners</h2>
        <button id="addBannerBtn" class="btn-primary text-sm">+ Add Banner</button>
      </div>
      <div id="bannersList" class="space-y-3">
        ${banners.length === 0 ? '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">No banners yet.</div>' : banners.map(b => `
          <div class="p-4 border rounded-xl bg-[var(--card-bg)] flex items-center justify-between gap-4 flex-wrap">
            <div class="flex items-center gap-3">
              <img src="${escapeHtml(b.image_url)}" class="h-14 w-24 object-cover rounded-lg border border-[var(--border)]" onerror="this.src='https://placehold.co/200x100?text=No+Image'">
              <div>
                <div class="font-bold">${escapeHtml(b.title || '(no title)')}</div>
                <div class="text-xs text-[var(--foreground-muted)]">${escapeHtml(b.position || 'homepage')} · ${b.is_active ? '🟢 Active' : '⚪ Inactive'}${b.expires_at ? ` · expires ${new Date(b.expires_at).toLocaleDateString()}` : ''}</div>
              </div>
            </div>
            <div class="flex gap-2">
              <button onclick="toggleBannerActive('${b.id}', ${b.is_active ? 'false' : 'true'})" class="btn-secondary text-xs py-1 px-2">${b.is_active ? 'Deactivate' : 'Activate'}</button>
              <button onclick="deleteBanner('${b.id}')" class="text-red-500 text-xs">Delete</button>
            </div>
          </div>
        `).join('')}
      </div>
      <form id="addBannerForm" class="hidden mt-4 bg-[var(--card-bg)] p-5 rounded-2xl border space-y-3">
        <input name="title" placeholder="Banner title" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <input name="image_url" placeholder="Image URL" required class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <input name="link_url" placeholder="Link URL (optional)" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
        <select name="position" class="w-full p-3 border rounded-xl bg-[var(--input-bg)] border-[var(--input-border)]">
          <option value="homepage">Homepage</option>
          <option value="search">Search page</option>
        </select>
        <div class="flex gap-2">
          <button type="submit" class="btn-primary flex-1">Create Banner</button>
          <button type="button" id="cancelAddBannerBtn" class="btn-secondary">Cancel</button>
        </div>
      </form>
    </div>

    <!-- ========== ALL USERS WITH MANAGE DROPDOWN ========== -->
    <div class="mb-8">
      <h2 class="text-2xl font-bold mb-4">All Users</h2>
      <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border p-4">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b">
              <th class="text-left p-2">Email</th>
              <th class="text-left p-2">Role</th>
              <th class="text-left p-2">Status</th>
              <th class="text-left p-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${users.map(u => `
              <tr class="border-b">
                <td class="p-2">${escapeHtml(u.email)}</td>
                <td class="p-2">${escapeHtml(u.role)}</td>
                <td class="p-2">
                  <span class="px-2 py-1 rounded-full text-xs ${u.is_active ? 'bg-green-500/20 text-green-500' : 'bg-red-500/20 text-red-500'}">
                    ${u.is_active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td class="p-2">
                  ${u.role === 'provider' ? `<button onclick="viewProvider('${u.id}')" class="btn-primary text-xs py-1 px-2 mr-1">View</button>` : ''}
                  ${u.role === 'client' ? `<button onclick="viewClient('${u.id}')" class="btn-secondary text-xs py-1 px-2 mr-1">View</button>` : ''}
                  ${u.email !== 'admin@locallink.com' ? `
                    <div class="relative inline-block" id="userMenu_${u.id}">
                      <button onclick="toggleUserMenu('${u.id}')" class="btn-secondary text-xs py-1 px-2">
                        Manage ▼
                      </button>
                      <div id="userMenuDropdown_${u.id}" class="absolute right-0 mt-1 w-40 bg-[var(--background-secondary)] rounded-xl border border-[var(--border)] shadow-lg hidden z-50 py-1">
                        <button onclick="deactivateUser('${u.id}')" class="block w-full text-left px-3 py-1.5 text-xs ${u.is_active ? 'text-yellow-600 dark:text-yellow-400' : 'text-green-600 dark:text-green-400'} hover:bg-[var(--background-tertiary)] transition-colors">
                          ${u.is_active ? '🔒 Deactivate' : '🔓 Reactivate'}
                        </button>
                        <hr class="border-[var(--border)] my-1">
                        <button onclick="deleteUser('${u.id}')" class="block w-full text-left px-3 py-1.5 text-xs text-red-600 dark:text-red-400 hover:bg-[var(--background-tertiary)] transition-colors">
                          🗑️ Delete
                        </button>
                      </div>
                    </div>
                  ` : ''}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <!-- ========== WHO HAS PAID (SUBSCRIPTION PAYMENT TRACKING) ========== -->
    <div class="mb-8">
      <h2 class="text-2xl font-bold mb-4">💰 Who Has Paid</h2>
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
        <div class="p-4 bg-[var(--card-bg)] rounded-2xl border">
          <div class="text-2xl font-black text-accent">N$${paymentsData.summary.totalRevenue.toFixed(2)}</div>
          <div class="text-xs text-[var(--foreground-muted)]">Total Revenue</div>
        </div>
        <div class="p-4 bg-[var(--card-bg)] rounded-2xl border">
          <div class="text-2xl font-black text-accent">${paymentsData.summary.totalPayments}</div>
          <div class="text-xs text-[var(--foreground-muted)]">Total Payments</div>
        </div>
        <div class="p-4 bg-[var(--card-bg)] rounded-2xl border">
          <div class="text-2xl font-black text-green-500">${paymentsData.summary.activeSubscriptions}</div>
          <div class="text-xs text-[var(--foreground-muted)]">Active Subscriptions</div>
        </div>
        <div class="p-4 bg-[var(--card-bg)] rounded-2xl border">
          <div class="text-2xl font-black text-red-500">${paymentsData.summary.expiredSubscriptions}</div>
          <div class="text-xs text-[var(--foreground-muted)]">Expired</div>
        </div>
      </div>
      <input type="text" id="paidProvidersSearch" placeholder="🔍 Search by name or email..." class="w-full p-3 mb-4 border rounded-xl bg-[var(--input-bg)] border-[var(--border)]">
      ${paymentsData.payments.length === 0 ? '<p class="text-[var(--foreground-muted)]">No payments recorded yet.</p>' : `
      <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border p-4">
        <table class="w-full text-sm" id="paidProvidersTable">
          <thead>
            <tr class="border-b">
              <th class="text-left p-2">Provider</th>
              <th class="text-left p-2">Email</th>
              <th class="text-left p-2">Tier</th>
              <th class="text-left p-2">Amount</th>
              <th class="text-left p-2">Paid On</th>
              <th class="text-left p-2">Expires</th>
              <th class="text-left p-2">Status</th>
            </tr>
          </thead>
          <tbody>
            ${paymentsData.payments.map(p => `
              <tr class="border-b paid-provider-row" data-search="${escapeHtml((p.business_name || '') + ' ' + (p.full_name || '') + ' ' + (p.email || '')).toLowerCase()}">
                <td class="p-2">${escapeHtml(p.business_name || p.full_name)}</td>
                <td class="p-2">${escapeHtml(p.email)}</td>
                <td class="p-2 capitalize">${escapeHtml(p.tier)}</td>
                <td class="p-2">N$${parseFloat(p.amount).toFixed(2)}</td>
                <td class="p-2">${new Date(p.paid_at).toLocaleDateString()}</td>
                <td class="p-2">${new Date(p.expiry_date).toLocaleDateString()}</td>
                <td class="p-2">
                  <span class="px-2 py-1 rounded-full text-xs ${p.is_active ? 'bg-green-500/20 text-green-500' : 'bg-red-500/20 text-red-500'}">${p.is_active ? '✅ Active' : '⏰ Expired'}</span>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>`}
    </div>

    <!-- ========== PAYMENT VERIFICATION SECTION ========== -->
    <div class="mb-8">
      <h2 class="text-2xl font-bold mb-4">📄 Payment Verification</h2>
      ${invoices.length === 0 ? '<p class="text-[var(--foreground-muted)]">No payment requests.</p>' : `
      <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border p-4">
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b">
              <th class="text-left p-2">Invoice</th>
              <th class="text-left p-2">User</th>
              <th class="text-left p-2">Tier</th>
              <th class="text-left p-2">Amount</th>
              <th class="text-left p-2">Status</th>
              <th class="text-left p-2">Proof</th>
              <th class="text-left p-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${invoices.map(inv => `
              <tr class="border-b">
                <td class="p-2 font-mono text-xs">${escapeHtml(inv.invoice_number)}</td>
                <td class="p-2">${escapeHtml(inv.full_name || inv.email)}</td>
                <td class="p-2 capitalize">${inv.tier}</td>
                <td class="p-2">N$${inv.amount}</td>
                <td class="p-2">
                  <span class="px-2 py-1 rounded-full text-xs ${inv.status === 'approved' ? 'bg-green-500/20 text-green-500' : inv.status === 'rejected' ? 'bg-red-500/20 text-red-500' : inv.status === 'submitted' ? 'bg-blue-500/20 text-blue-500' : 'bg-yellow-500/20 text-yellow-500'}">${inv.status}</span>
                </td>
                <td class="p-2">
                  ${inv.proof_image_url ? `<a href="${inv.proof_image_url}" target="_blank" class="text-[var(--orange)] hover:underline">View</a>` : '—'}
                </td>
                <td class="p-2">
                  ${inv.status === 'submitted' ? `
                    <button onclick="approveInvoice('${inv.id}')" class="btn-primary text-xs py-1 px-2 mr-1">Approve</button>
                    <button onclick="rejectInvoice('${inv.id}')" class="btn-secondary text-xs py-1 px-2">Reject</button>
                  ` : (inv.status === 'pending' ? '<span class="text-[var(--foreground-muted)]">Awaiting proof</span>' : '<span class="text-[var(--foreground-muted)]">Done</span>')}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>`}
    </div>

    <div>
      <h2 class="text-2xl font-bold mb-4">Activity Feed</h2>
      ${feed.map(f => `
        <div class="p-2 border-b">${escapeHtml(f.type)}: ${escapeHtml(f.name || f.comment || f.id)} – ${new Date(f.created_at).toLocaleString()}</div>
      `).join('')}
    </div>
  `;

  document.getElementById('adminContent').innerHTML = html;
  if (typeof initAdminVisits === 'function') initAdminVisits(document.getElementById('adminVisitsSection'));

  // ---- Who Has Paid search filter ----
  document.getElementById('paidProvidersSearch')?.addEventListener('input', function() {
    const q = this.value.toLowerCase().trim();
    document.querySelectorAll('.paid-provider-row').forEach(row => {
      row.style.display = row.dataset.search.includes(q) ? '' : 'none';
    });
  });

  // ---- Bulk verification actions ----
  function getSelectedPendingIds() {
    return Array.from(document.querySelectorAll('.pending-checkbox:checked')).map(cb => cb.value);
  }
  function updateSelectedCount() {
    const countEl = document.getElementById('selectedCount');
    if (countEl) countEl.textContent = getSelectedPendingIds().length;
  }
  document.querySelectorAll('.pending-checkbox').forEach(cb => cb.addEventListener('change', updateSelectedCount));

  document.getElementById('bulkApproveBtn')?.addEventListener('click', async () => {
    const ids = getSelectedPendingIds();
    if (ids.length === 0) return showToast('Select at least one provider first', 'warning');
    if (!confirm(`Approve ${ids.length} provider(s)?`)) return;
    const res = await apiFetch('/api/admin/providers/bulk-approve', { method: 'POST', body: JSON.stringify({ userIds: ids }) });
    if (res.ok) { showToast('Providers approved', 'success'); location.reload(); }
    else showToast('Bulk approve failed', 'error');
  });

  document.getElementById('bulkRejectBtn')?.addEventListener('click', async () => {
    const ids = getSelectedPendingIds();
    if (ids.length === 0) return showToast('Select at least one provider first', 'warning');
    if (!confirm(`Reject ${ids.length} provider(s)? This removes their pending profile.`)) return;
    const res = await apiFetch('/api/admin/providers/bulk-reject', { method: 'DELETE', body: JSON.stringify({ userIds: ids }) });
    if (res.ok) { showToast('Providers rejected', 'success'); location.reload(); }
    else showToast('Bulk reject failed', 'error');
  });

  // ---- Banner management ----
  const addBannerForm = document.getElementById('addBannerForm');
  document.getElementById('addBannerBtn')?.addEventListener('click', () => {
    addBannerForm.classList.toggle('hidden');
  });
  document.getElementById('cancelAddBannerBtn')?.addEventListener('click', () => {
    addBannerForm.classList.add('hidden');
    addBannerForm.reset();
  });
  addBannerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(addBannerForm));
    const res = await apiFetch('/api/banners', { method: 'POST', body: JSON.stringify(data) });
    if (res.ok) { showToast('Banner created', 'success'); location.reload(); }
    else showToast('Failed to create banner', 'error');
  });

  window.toggleBannerActive = async (id, makeActive) => {
    const res = await apiFetch(`/api/banners/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: makeActive === true || makeActive === 'true' })
    });
    if (res.ok) { showToast('Banner updated', 'success'); location.reload(); }
    else showToast('Failed to update banner', 'error');
  };

  window.deleteBanner = async (id) => {
    if (!confirm('Delete this banner?')) return;
    const res = await apiFetch(`/api/banners/${id}`, { method: 'DELETE' });
    if (res.ok) { showToast('Banner deleted', 'success'); location.reload(); }
    else showToast('Failed to delete banner', 'error');
  };

  // ---- Chart initialization with maintainAspectRatio: false ----
  if (typeof Chart !== 'undefined') {
    const chartOptions = { responsive: true, maintainAspectRatio: false };

    new Chart(document.getElementById('regChart'), {
      type: 'line',
      data: {
        labels: chartData.registrations.map(r => r.date),
        datasets: [{ label: 'Registrations', data: chartData.registrations.map(r => parseInt(r.count)) }]
      },
      options: chartOptions
    });
    new Chart(document.getElementById('catChart'), {
      type: 'bar',
      data: {
        labels: chartData.categories.map(c => c.category),
        datasets: [{ label: 'Providers', data: chartData.categories.map(c => parseInt(c.count)) }]
      },
      options: chartOptions
    });
    new Chart(document.getElementById('tierChart'), {
      type: 'pie',
      data: {
        labels: chartData.tiers.map(t => t.subscription_tier),
        datasets: [{ data: chartData.tiers.map(t => parseInt(t.count)) }]
      },
      options: { responsive: true, maintainAspectRatio: false }
    });
    new Chart(document.getElementById('cityChart'), {
      type: 'bar',
      data: {
        labels: chartData.cities.map(c => c.city),
        datasets: [{ label: 'Listings', data: chartData.cities.map(c => parseInt(c.count)) }]
      },
      options: chartOptions
    });
    if (analytics.revenueOverTime.length) {
      new Chart(document.getElementById('revenueChart'), {
        type: 'line',
        data: {
          labels: analytics.revenueOverTime.map(r => r.month),
          datasets: [{ label: 'Monthly Revenue (N$)', data: analytics.revenueOverTime.map(r => parseInt(r.revenue || 0)) }]
        },
        options: chartOptions
      });
    }
    if (analytics.bookingsByCategory.length) {
      new Chart(document.getElementById('bookingsByCategoryChart'), {
        type: 'bar',
        data: {
          labels: analytics.bookingsByCategory.map(c => c.category),
          datasets: [{ label: 'Bookings', data: analytics.bookingsByCategory.map(c => parseInt(c.booking_count)) }]
        },
        options: chartOptions
      });
    }
    if (analytics.registrationsByRegion.length) {
      new Chart(document.getElementById('regionChart'), {
        type: 'bar',
        data: {
          labels: analytics.registrationsByRegion.map(r => r.region),
          datasets: [{ label: 'Providers', data: analytics.registrationsByRegion.map(r => parseInt(r.count)) }]
        },
        options: chartOptions
      });
    }
  }
}

// ---------- DEACTIVATE / REACTIVATE USER ----------
window.deactivateUser = async (id) => {
  const user = window._users ? window._users.find(u => u.id === id) : null;
  if (!user) {
    showToast('User not found. Please refresh.', 'error');
    return;
  }

  const action = user.is_active ? 'deactivate' : 'reactivate';
  if (!confirm(`Are you sure you want to ${action} this user?`)) return;

  try {
    const res = await apiFetch(`/api/admin/users/${id}/${action}`, { method: 'PUT' });
    if (res.ok) {
      showToast(`User ${action}d successfully.`, 'success');
      location.reload();
    } else {
      const data = await res.json();
      showToast(data.error || `Failed to ${action} user.`, 'error');
    }
  } catch (err) {
    showToast('Network error. Please try again.', 'error');
  }
};

// ---------- TOGGLE USER MENU DROPDOWN ----------
window.toggleUserMenu = (userId) => {
  const dropdown = document.getElementById(`userMenuDropdown_${userId}`);
  if (!dropdown) return;

  // Close all other dropdowns
  document.querySelectorAll('[id^="userMenuDropdown_"]').forEach(el => {
    if (el.id !== `userMenuDropdown_${userId}`) {
      el.classList.add('hidden');
    }
  });

  dropdown.classList.toggle('hidden');
};

// Close dropdowns when clicking outside
document.addEventListener('click', function(e) {
  if (!e.target.closest('[id^="userMenu_"]')) {
    document.querySelectorAll('[id^="userMenuDropdown_"]').forEach(el => {
      el.classList.add('hidden');
    });
  }
});

// ---------- ADMIN: Provider Details Modal ----------
async function viewProvider(userId) {
  const modal = document.getElementById('providerModal');
  const content = document.getElementById('modalContent');
  if (!modal || !content) return;

  modal.classList.remove('hidden');
  content.innerHTML = 'Loading...';

  try {
    const res = await apiFetch(`/api/admin/provider/${userId}`);
    if (!res.ok) {
      const errText = await res.text();
      console.error('Provider fetch error:', res.status, errText);
      throw new Error(`HTTP ${res.status}: ${errText}`);
    }
    const data = await res.json();

    if (!data.profile) {
      content.innerHTML = `
        <div class="text-red-500">No provider profile found for this user.</div>
        <div class="mt-4 flex justify-end">
          <button id="modalCancelBtn3" class="btn-secondary">Close</button>
        </div>
      `;
      document.getElementById('modalCancelBtn3')?.addEventListener('click', () => {
        modal.classList.add('hidden');
      });
      return;
    }

    content.innerHTML = `
      <form id="adminEditProviderForm">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label class="block text-sm font-bold">Business Name</label>
            <input name="business_name" value="${escapeHtml(data.profile.business_name || '')}" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
          </div>
          <div>
            <label class="block text-sm font-bold">Category</label>
            <input name="category" value="${escapeHtml(data.profile.category || '')}" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
          </div>
          <div class="md:col-span-2">
            <label class="block text-sm font-bold">Description</label>
            <textarea name="description" rows="2" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">${escapeHtml(data.profile.description || '')}</textarea>
          </div>
          <div class="md:col-span-2">
            <label class="block text-sm font-bold">Address</label>
            <input name="address" value="${escapeHtml(data.profile.address || '')}" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
          </div>
          <div>
            <label class="block text-sm font-bold">WhatsApp Number</label>
            <input name="whatsapp_number" value="${escapeHtml(data.profile.whatsapp_number || '')}" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
          </div>
          <div>
            <label class="block text-sm font-bold">Verified</label>
            <select name="is_verified" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
              <option value="true" ${data.profile.is_verified ? 'selected' : ''}>Yes</option>
              <option value="false" ${!data.profile.is_verified ? 'selected' : ''}>No</option>
            </select>
          </div>
          <div>
            <label class="block text-sm font-bold">Subscription Tier</label>
            <select name="subscription_tier" class="w-full p-2 border rounded-lg bg-[var(--bg-main)]">
              <option value="basic" ${data.profile.subscription_tier === 'basic' ? 'selected' : ''}>Basic</option>
              <option value="verified" ${data.profile.subscription_tier === 'verified' ? 'selected' : ''}>Verified</option>
              <option value="premium" ${data.profile.subscription_tier === 'premium' ? 'selected' : ''}>Premium</option>
            </select>
          </div>
        </div>
        <div class="mt-4 flex justify-end gap-2">
          <button type="button" id="modalCancelBtn" class="btn-secondary">Cancel</button>
          <button type="submit" class="btn-primary">Save Changes</button>
        </div>
      </form>

      <hr class="my-4 border-[var(--border-main)]">

      <h3 class="text-lg font-bold mb-2">Services</h3>
      ${data.services && data.services.length ? data.services.map(s => `
        <div class="text-sm border-b py-1">${escapeHtml(s.name)} – N$${s.price} / ${s.duration_minutes}min</div>
      `).join('') : '<p class="text-gray-500">No services</p>'}

      <h3 class="text-lg font-bold mt-4 mb-2">Reviews (${data.reviews ? data.reviews.length : 0})</h3>
      ${data.reviews && data.reviews.slice(0, 5).map(r => `
        <div class="text-sm border-b py-1">${escapeHtml(r.full_name)}: ⭐${r.rating} – ${escapeHtml(r.comment || '')}</div>
      `).join('')}
      ${data.reviews && data.reviews.length > 5 ? `<p class="text-xs text-gray-500">... and ${data.reviews.length - 5} more</p>` : ''}

      <h3 class="text-lg font-bold mt-4 mb-2">Bookings: ${data.bookingsCount || 0}</h3>
    `;

    document.getElementById('adminEditProviderForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(e.target);
      const dataObj = Object.fromEntries(formData);
      dataObj.is_verified = dataObj.is_verified === 'true';
      try {
        const res = await apiFetch(`/api/admin/provider/${userId}`, {
          method: 'PUT',
          body: JSON.stringify(dataObj)
        });
        if (res.ok) {
          showToast('Provider updated successfully!', 'success');
          modal.classList.add('hidden');
          initAdmin();
        } else {
          const err = await res.json();
          showToast(err.error || 'Update failed', 'error');
        }
      } catch (err) {
        showToast('Network error', 'error');
      }
    });

    document.getElementById('modalCancelBtn').addEventListener('click', () => {
      modal.classList.add('hidden');
    });

  } catch (err) {
    console.error('View provider error:', err);
    content.innerHTML = `<div class="text-red-500">Failed to load provider details: ${err.message}</div>`;
  }
}

// Close modal on backdrop click
document.addEventListener('click', function(e) {
  const modal = document.getElementById('providerModal');
  if (modal && e.target === modal) {
    modal.classList.add('hidden');
  }
});

document.getElementById('closeModalBtn')?.addEventListener('click', function() {
  document.getElementById('providerModal').classList.add('hidden');
});

window.approveProvider = async (id) => {
  await apiFetch(`/api/admin/verify-provider/${id}`, { method: 'PUT' });
  showToast('Provider approved', 'success');
  location.reload();
};

window.rejectProvider = async (id) => {
  await apiFetch(`/api/admin/reject-provider/${id}`, { method: 'DELETE' });
  showToast('Provider rejected', 'info');
  location.reload();
};

// ---------- ADMIN: Client Details Modal ----------
async function viewClient(userId) {
  const modal = document.getElementById('providerModal');
  const content = document.getElementById('modalContent');
  if (!modal || !content) return;

  modal.classList.remove('hidden');
  content.innerHTML = 'Loading...';

  try {
    const res = await apiFetch(`/api/admin/client/${userId}`);
    if (!res.ok) {
      const errText = await res.text();
      console.error('Client fetch error:', res.status, errText);
      throw new Error(`HTTP ${res.status}: ${errText}`);
    }
    const data = await res.json();

    content.innerHTML = `
      <div class="space-y-4">
        <div><strong>Name:</strong> ${escapeHtml(data.full_name || 'N/A')}</div>
        <div><strong>Email:</strong> ${escapeHtml(data.email)}</div>
        <div><strong>Phone:</strong> ${escapeHtml(data.phone || 'N/A')}</div>
        <div><strong>Role:</strong> ${escapeHtml(data.role)}</div>
        <div><strong>Status:</strong> ${data.is_active ? 'Active' : 'Inactive'}</div>
        <div><strong>Joined:</strong> ${new Date(data.created_at).toLocaleString()}</div>
      </div>
      <div class="mt-4 flex justify-end">
        <button id="modalCancelBtn2" class="btn-secondary">Close</button>
      </div>
    `;

    document.getElementById('modalCancelBtn2').addEventListener('click', () => {
      modal.classList.add('hidden');
    });

  } catch (err) {
    console.error('View client error:', err);
    content.innerHTML = `<div class="text-red-500">Failed to load client details: ${err.message}</div>`;
  }
}

// ========== PORTFOLIO DELETE HELPER ==========
window.deletePortfolioItem = async (id) => {
  if (!confirm('Delete this portfolio image?')) return;
  const res = await apiFetch(`/api/dashboard/portfolio/${id}`, { method: 'DELETE' });
  if (res.ok) {
    showToast('Deleted', 'success');
    location.reload();
  } else {
    showToast('Delete failed', 'error');
  }
};

// ========== PAGE ROUTER ==========
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  initNavbarScroll();
  initActiveNavLink();
  initBroadcastQuoteModal();
  initUnreadMessagesBadge();
  await loadCurrentUser();
  updateNavbarAuth();
  const path = location.pathname;

  if (path.includes('admin.html')) {
    if (!currentUser || currentUser.role !== 'admin') {
      window.location.href = 'login.html?redirect=admin.html';
      return;
    }
    initAdmin();
    return;
  }

  if (path.includes('search.html')) initSearchPage();
  else if (path.includes('business.html')) initBusinessPage();
  else if (path.includes('dashboard.html')) initDashboard();
  else if (path === '/' || path.includes('index.html')) {
    loadFeaturedProviders();
    loadTopRated();
    loadBanners();
  }
});

// ---------- ADMIN INVOICE ACTIONS ----------
window.approveInvoice = async (id) => {
  if (!confirm('Approve this invoice and activate subscription?')) return;
  try {
    const res = await apiFetch(`/api/admin/invoices/${id}/approve`, { 
      method: 'PUT',
      body: JSON.stringify({ adminNotes: null })
    });
    const data = await res.json();
    if (res.ok) {
      showToast('✅ Invoice approved. Subscription activated.', 'success');
      location.reload();
    } else {
      showToast(data.error || 'Approval failed', 'error');
    }
  } catch (err) {
    showToast('Network error', 'error');
  }
};

window.rejectInvoice = async (id) => {
  const reason = prompt('Reason for rejection (optional):');
  try {
    const res = await apiFetch(`/api/admin/invoices/${id}/reject`, {
      method: 'PUT',
      body: JSON.stringify({ adminNotes: reason || null }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast('Invoice rejected', 'info');
      location.reload();
    } else {
      showToast(data.error || 'Rejection failed', 'error');
    }
  } catch (err) {
    showToast('Network error', 'error');
  }
};
async function loadBanners() {
  const container = document.getElementById('bannersContainer');
  if (!container) return;
  try {
    const res = await fetch('/api/banners');
    if (!res.ok) return;
    const banners = await res.json();
    if (!Array.isArray(banners) || banners.length === 0) return;
    container.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        ${banners.map(b => `
          <a href="${escapeHtml(safeUrl(b.link_url))}" class="block rounded-2xl overflow-hidden shadow-md hover:shadow-xl transition-shadow">
            <img src="${escapeHtml(safeUrl(b.image_url, ''))}" alt="${escapeHtml(b.title)}" class="w-full h-40 object-cover" loading="lazy">
            ${b.title ? `<div class="p-3 bg-[var(--card-bg)] font-bold">${escapeHtml(b.title)}</div>` : ''}
          </a>
        `).join('')}
      </div>
    `;
  } catch (err) {
    console.error('Failed to load banners:', err);
  }
}