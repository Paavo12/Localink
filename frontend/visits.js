// visits.js – LocalLink Client Tracking & Verification UI.
// Provider dashboard section (initProviderVisits), admin section
// (initAdminVisits), and report exports (on-screen, CSV, PDF, print).
// Relies on script.js globals: apiFetch, escapeHtml, showToast, Chart.

const VISIT_COLUMNS = ['Period', 'Visits', 'Clients', 'New clients', 'Returning clients'];
const visitCharts = {};

function visitStatCard(value, label, sub) {
  return `
    <div class="bg-[var(--card-bg)] p-5 rounded-2xl border">
      <div class="text-3xl font-black text-accent">${escapeHtml(value)}</div>
      <div class="font-semibold">${escapeHtml(label)}</div>
      ${sub ? `<div class="text-xs text-[var(--foreground-muted)] mt-1">${escapeHtml(sub)}</div>` : ''}
    </div>`;
}

const dash = (v) => (v === null || v === undefined ? '—' : v);

function reportRowsForExport(report) {
  const body = report.rows.map(r => [r.label, r.visits, r.clients, r.new_clients, r.returning_clients]);
  const t = report.total;
  body.push([report.period === 'annual' ? 'All time' : `Total ${report.year}`, t.visits, t.clients, t.new_clients, dash(t.returning_clients)]);
  return body;
}

function reportTableHtml(report) {
  const body = reportRowsForExport(report);
  return `
    <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border">
      <table class="w-full text-sm">
        <thead><tr class="border-b text-left">${VISIT_COLUMNS.map((c, i) => `<th class="p-3 ${i ? 'text-right' : ''}">${c}</th>`).join('')}</tr></thead>
        <tbody>
          ${body.map((row, i) => `
            <tr class="border-b last:border-0 ${i === body.length - 1 ? 'font-bold bg-[var(--background-tertiary)]' : ''}">
              ${row.map((cell, j) => `<td class="p-3 ${j ? 'text-right' : ''}">${escapeHtml(cell)}</td>`).join('')}
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function renderVisitChart(canvasId, report) {
  if (typeof Chart === 'undefined') return;
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (visitCharts[canvasId]) visitCharts[canvasId].destroy();
  visitCharts[canvasId] = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: report.rows.map(r => report.period === 'annual' ? r.label : r.label.slice(0, 3)),
      datasets: [
        { label: 'New clients', data: report.rows.map(r => r.new_clients), backgroundColor: '#3f9c17', stack: 'clients' },
        { label: 'Returning clients', data: report.rows.map(r => r.returning_clients), backgroundColor: '#063577', stack: 'clients' },
        { label: 'Visits', data: report.rows.map(r => r.visits), type: 'line', borderColor: '#ff921c', backgroundColor: '#ff921c', tension: 0.3 },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, x: { stacked: true } },
    },
  });
}

function reportControlsHtml(prefix, years) {
  const current = new Date().getFullYear();
  const options = Array.from(new Set([...(years || []), current])).sort((a, b) => b - a);
  return `
    <div class="flex flex-wrap gap-2 items-center mb-4">
      <div class="inline-flex rounded-xl border overflow-hidden">
        <button data-period="monthly" class="${prefix}-period px-4 py-2 text-sm font-semibold">Monthly</button>
        <button data-period="annual" class="${prefix}-period px-4 py-2 text-sm font-semibold">Annual</button>
      </div>
      <select id="${prefix}-year" class="text-sm">${options.map(y => `<option value="${y}">${y}</option>`).join('')}</select>
      <div class="flex gap-2 ml-auto flex-wrap">
        <button id="${prefix}-csv" class="btn-secondary text-xs py-1.5 px-3">⬇ CSV / Excel</button>
        <button id="${prefix}-pdf" class="btn-secondary text-xs py-1.5 px-3">⬇ PDF</button>
        <button id="${prefix}-print" class="btn-secondary text-xs py-1.5 px-3">🖨 Print</button>
      </div>
    </div>`;
}

// Wires the Monthly/Annual toggle and year selector; calls load(period, year)
// whenever either changes, and once initially.
function wireReportControls(prefix, load) {
  const state = { period: 'monthly', year: parseInt(document.getElementById(`${prefix}-year`).value, 10) };
  const sync = () => {
    document.querySelectorAll(`.${prefix}-period`).forEach(btn => {
      const active = btn.dataset.period === state.period;
      btn.classList.toggle('bg-[var(--orange)]', active);
      btn.classList.toggle('text-white', active);
    });
    document.getElementById(`${prefix}-year`).classList.toggle('hidden', state.period === 'annual');
    load(state.period, state.year);
  };
  document.querySelectorAll(`.${prefix}-period`).forEach(btn => btn.addEventListener('click', () => {
    state.period = btn.dataset.period;
    sync();
  }));
  document.getElementById(`${prefix}-year`).addEventListener('change', (e) => {
    state.year = parseInt(e.target.value, 10);
    sync();
  });
  sync();
}

function reportTitle(report) {
  return report.period === 'annual' ? 'Annual report (all years)' : `Monthly report – ${report.year}`;
}

// ---------- Exports ----------
// Each export takes a list of sections: { heading, columns, rows }.

function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  // Business names are user-supplied: stop a name like "=HYPERLINK(...)"
  // from running as a formula when the file is opened in Excel.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename, title, sections) {
  const lines = [[title], [`Generated ${new Date().toLocaleString()}`], []];
  sections.forEach(sec => {
    lines.push([sec.heading], sec.columns, ...sec.rows, []);
  });
  const csv = '﻿' + lines.map(line => line.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let pdfLibPromise = null;
function loadPdfLib() {
  const load = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
  if (!pdfLibPromise) {
    pdfLibPromise = load('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')
      .then(() => load('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'))
      .catch(err => { pdfLibPromise = null; throw err; });
  }
  return pdfLibPromise;
}

async function downloadPdf(filename, title, subtitle, sections) {
  try {
    await loadPdfLib();
  } catch (e) {
    showToast('Could not load the PDF tool. Check your connection and try again.', 'error');
    return;
  }
  const doc = new window.jspdf.jsPDF();
  doc.setFontSize(16);
  doc.text(title, 14, 18);
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`${subtitle} · Generated ${new Date().toLocaleString()}`, 14, 25);
  let y = 32;
  sections.forEach(sec => {
    doc.setFontSize(12);
    doc.setTextColor(20);
    doc.text(sec.heading, 14, y);
    doc.autoTable({
      head: [sec.columns],
      body: sec.rows.map(r => r.map(c => String(c === null || c === undefined ? '' : c))),
      startY: y + 3,
      headStyles: { fillColor: [6, 53, 119] },
      styles: { fontSize: 9 },
    });
    y = doc.lastAutoTable.finalY + 12;
  });
  doc.save(filename);
}

function printReport(title, subtitle, sections) {
  const win = window.open('', '_blank');
  if (!win) {
    showToast('Allow pop-ups for this site to print the report.', 'warning');
    return;
  }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
    <style>
      body { font-family: system-ui, sans-serif; color: #111; margin: 32px; }
      h1 { font-size: 20px; margin: 0 0 4px; } p { color: #555; margin: 0 0 24px; font-size: 12px; }
      h2 { font-size: 15px; margin: 24px 0 8px; }
      table { border-collapse: collapse; width: 100%; font-size: 12px; }
      th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: right; }
      th:first-child, td:first-child { text-align: left; }
      th { background: #063577; color: #fff; }
      tr:last-child td { font-weight: bold; }
    </style></head><body>
    <h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)} · Generated ${escapeHtml(new Date().toLocaleString())}</p>
    ${sections.map(sec => `
      <h2>${escapeHtml(sec.heading)}</h2>
      <table><thead><tr>${sec.columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
      <tbody>${sec.rows.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`).join('')}
    </body></html>`);
  win.document.close();
  win.focus();
  win.print();
}

function wireExports(prefix, getExport) {
  document.getElementById(`${prefix}-csv`)?.addEventListener('click', () => {
    const e = getExport();
    if (e) downloadCsv(`${e.filename}.csv`, `${e.title} – ${e.subtitle}`, e.sections);
  });
  document.getElementById(`${prefix}-pdf`)?.addEventListener('click', () => {
    const e = getExport();
    if (e) downloadPdf(`${e.filename}.pdf`, e.title, e.subtitle, e.sections);
  });
  document.getElementById(`${prefix}-print`)?.addEventListener('click', () => {
    const e = getExport();
    if (e) printReport(e.title, e.subtitle, e.sections);
  });
}

const slug = (s) => String(s || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------- Provider dashboard ----------
async function initProviderVisits(container) {
  if (!container) return;
  let stats;
  try {
    const res = await apiFetch('/api/visits/my-stats');
    if (!res.ok) throw new Error(`status ${res.status}`);
    stats = await res.json();
  } catch (e) {
    console.error('Visit stats error:', e);
    container.innerHTML = '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">Client visit stats could not be loaded.</div>';
    return;
  }

  const tip = (k, o) => (window.infoTip ? window.infoTip(k, o) : '');
  const m = stats.thisMonth;
  const monthName = new Date().toLocaleString('en-GB', { month: 'long' });
  container.innerHTML = `
    <div class="flex justify-between items-start flex-wrap gap-4 mb-4">
      <div>
        <h2 class="text-2xl font-bold">📲 Client Visits ${tip('dash.visits')}</h2>
        <p class="text-sm text-[var(--foreground-muted)] max-w-2xl mt-1">Customers confirm their visit by scanning your check-in QR code after they've been served. Keep the QR screen open on a phone or tablet at your counter — the code changes every 30 seconds, so it only works for people who are actually there.</p>
      </div>
      <a href="checkin-display.html" target="_blank" rel="noopener" class="btn-primary whitespace-nowrap">Open Check-in QR Screen ↗</a>
    </div>

    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      ${visitStatCard(m.visits, `Visits in ${monthName}`)}
      ${visitStatCard(m.new_clients, 'New clients', `first visit in ${monthName}`)}
      ${visitStatCard(m.returning_clients, 'Returning clients', `came back in ${monthName}`)}
      ${visitStatCard(stats.allTime.visits, 'All-time visits', `${stats.allTime.clients} unique client${stats.allTime.clients === 1 ? '' : 's'}`)}
    </div>

    ${stats.reportsEnabled ? `
      <div class="mb-6">
        ${reportControlsHtml('pv', stats.years)}
        <div style="height: 240px;" class="bg-[var(--card-bg)] p-4 rounded-2xl border mb-4"><canvas id="pvChart"></canvas></div>
        <div id="pvTable"></div>
        <p class="text-xs text-[var(--foreground-muted)] mt-2"><strong>Clients</strong> = different customers who confirmed a visit in that period. <strong>New</strong> = their first-ever visit to you. <strong>Returning</strong> = they had visited you before.</p>
      </div>
    ` : `
      <div class="mb-6 p-5 bg-[var(--card-bg)] rounded-2xl border flex justify-between items-center flex-wrap gap-3">
        <div>
          <div class="font-bold">📊 Monthly & annual visit reports</div>
          <div class="text-sm text-[var(--foreground-muted)]">Charts, month-by-month and year-by-year breakdowns, and CSV / PDF downloads are included with Verified and Premium plans.</div>
        </div>
        <a href="checkout.html" class="btn-secondary text-sm">Upgrade</a>
      </div>
    `}

    <h3 class="font-bold mb-2">Recent verified visits</h3>
    ${stats.recent.length ? `
      <div class="space-y-2">
        ${stats.recent.map(v => `
          <div class="p-3 bg-[var(--card-bg)] rounded-xl border flex justify-between items-center flex-wrap gap-2 text-sm">
            <span><strong>${escapeHtml(v.full_name || 'Client')}</strong>
              <span class="ml-2 text-xs px-2 py-0.5 rounded-full ${v.is_new_client ? 'bg-green-500/20 text-green-600 dark:text-green-400' : 'bg-blue-500/20 text-blue-600 dark:text-blue-400'}">${v.is_new_client ? 'New client' : 'Returning'}</span>
            </span>
            <span class="text-[var(--foreground-muted)]">${new Date(v.created_at).toLocaleString()}</span>
          </div>`).join('')}
      </div>
    ` : '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">No verified visits yet. Open the check-in QR screen and ask customers to scan it after their service.</div>'}
  `;

  if (!stats.reportsEnabled) return;

  let current = null;
  wireReportControls('pv', async (period, year) => {
    try {
      const res = await apiFetch(`/api/visits/report?period=${period}&year=${year}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Report failed');
      current = data;
      document.getElementById('pvTable').innerHTML = reportTableHtml(data);
      renderVisitChart('pvChart', data);
    } catch (e) {
      showToast(e.message || 'Could not load report', 'error');
    }
  });
  wireExports('pv', () => current && {
    filename: `locallink-visits-${slug(stats.businessName)}-${current.period === 'annual' ? 'annual' : current.year}`,
    title: 'LocalLink – Client Visits',
    subtitle: `${stats.businessName} · ${reportTitle(current)}`,
    sections: [{ heading: reportTitle(current), columns: VISIT_COLUMNS, rows: reportRowsForExport(current) }],
  });
}

// ---------- Admin ----------
async function initAdminVisits(container) {
  if (!container) return;
  let overview;
  let flagged = [];
  try {
    const [ovRes, flRes] = await Promise.all([apiFetch('/api/visits/admin/overview'), apiFetch('/api/visits/admin/flagged')]);
    if (!ovRes.ok) throw new Error(`status ${ovRes.status}`);
    overview = await ovRes.json();
    if (flRes.ok) flagged = await flRes.json();
  } catch (e) {
    console.error('Admin visits error:', e);
    container.innerHTML = '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">Client visit data could not be loaded.</div>';
    return;
  }

  const m = overview.thisMonth;
  const monthName = new Date().toLocaleString('en-GB', { month: 'long' });
  container.innerHTML = `
    <h2 class="text-2xl font-bold mb-1">📲 Client Visits (verified)</h2>
    <p class="text-sm text-[var(--foreground-muted)] mb-4">Visits customers confirmed by scanning a business's rotating check-in QR code. Client counts are per business: one customer who visits two businesses counts once for each.</p>

    <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
      ${visitStatCard(m.visits, `Visits in ${monthName}`)}
      ${visitStatCard(m.new_clients, 'New clients', monthName)}
      ${visitStatCard(m.returning_clients, 'Returning clients', monthName)}
      ${visitStatCard(overview.allTime.visits, 'All-time visits')}
      ${visitStatCard(overview.activeProviders30d, 'Businesses with visits', 'last 30 days')}
      ${visitStatCard(overview.flaggedPending, 'Flagged for review')}
    </div>

    <div id="avFlagged" class="mb-6"></div>

    ${reportControlsHtml('av', overview.years)}
    <div style="height: 240px;" class="bg-[var(--card-bg)] p-4 rounded-2xl border mb-4"><canvas id="avChart"></canvas></div>
    <div id="avTable" class="mb-6"></div>

    <div class="flex justify-between items-center flex-wrap gap-2 mb-2">
      <h3 class="font-bold" id="avProvidersHeading">By business</h3>
      <input id="avProviderSearch" type="text" placeholder="Search businesses..." class="text-sm">
    </div>
    <div id="avProviders"></div>
  `;

  renderFlagged(flagged);
  // The list is capped at 100; the overview count is the true backlog.
  renderFlaggedBanner(overview.flaggedPending);

  let current = null;
  const providerColumns = ['Business', 'Category', 'Visits', 'Clients', 'New clients', 'Returning clients'];
  const providerRows = (data) => data.providers.map(p => [p.business_name, p.category, p.visits, p.clients, p.new_clients, p.returning_clients]);

  function renderProviders() {
    const q = (document.getElementById('avProviderSearch').value || '').toLowerCase().trim();
    const rows = current.providers.filter(p => !q || `${p.business_name} ${p.category}`.toLowerCase().includes(q));
    document.getElementById('avProviders').innerHTML = rows.length ? `
      <div class="overflow-x-auto bg-[var(--card-bg)] rounded-2xl border max-h-96 overflow-y-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left">${providerColumns.map((c, i) => `<th class="p-3 ${i > 1 ? 'text-right' : ''}">${c}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(p => `
            <tr class="border-b last:border-0">
              <td class="p-3"><a href="business.html?id=${encodeURIComponent(p.provider_id)}" target="_blank" class="hover:underline">${escapeHtml(p.business_name)}</a></td>
              <td class="p-3">${escapeHtml(p.category)}</td>
              <td class="p-3 text-right">${p.visits}</td><td class="p-3 text-right">${p.clients}</td>
              <td class="p-3 text-right">${p.new_clients}</td><td class="p-3 text-right">${p.returning_clients}</td>
            </tr>`).join('')}</tbody>
        </table>
      </div>` : '<div class="text-[var(--foreground-muted)] text-center py-6 bg-[var(--card-bg)] rounded-2xl border">No verified visits in this period.</div>';
  }
  document.getElementById('avProviderSearch').addEventListener('input', () => current && renderProviders());

  wireReportControls('av', async (period, year) => {
    try {
      const res = await apiFetch(`/api/visits/admin/report?period=${period}&year=${year}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Report failed');
      current = data;
      document.getElementById('avTable').innerHTML = reportTableHtml(data);
      document.getElementById('avProvidersHeading').textContent = `By business (${period === 'annual' ? 'all time' : data.year})`;
      renderVisitChart('avChart', data);
      renderProviders();
    } catch (e) {
      showToast(e.message || 'Could not load report', 'error');
    }
  });
  wireExports('av', () => current && {
    filename: `locallink-visits-platform-${current.period === 'annual' ? 'annual' : current.year}`,
    title: 'LocalLink – Client Visits (all businesses)',
    subtitle: reportTitle(current),
    sections: [
      { heading: reportTitle(current), columns: VISIT_COLUMNS, rows: reportRowsForExport(current) },
      { heading: `By business (${current.period === 'annual' ? 'all time' : current.year})`, columns: providerColumns, rows: providerRows(current) },
    ],
  });
}

// Top-of-page banner, so pending reviews are seen without scrolling down to
// the Client Visits section.
let flaggedPendingCount = 0;
function renderFlaggedBanner(count) {
  flaggedPendingCount = count;
  const el = document.getElementById('flaggedVisitsBanner');
  if (!el) return;
  el.innerHTML = count > 0 ? `
    <div class="mb-6 p-4 bg-[var(--card-bg)] rounded-2xl border border-l-4 border-l-yellow-500 flex justify-between items-center flex-wrap gap-3">
      <p class="text-sm"><strong>⚠️ ${count} flagged client visit${count === 1 ? '' : 's'}</strong> waiting for review.</p>
      <a href="#avFlagged" class="btn-secondary text-xs py-1 px-3">Review now</a>
    </div>` : '';
}

function renderFlagged(flagged) {
  const el = document.getElementById('avFlagged');
  if (!el) return;
  renderFlaggedBanner(flagged.length);
  if (!flagged.length) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `
    <div class="p-4 bg-[var(--card-bg)] rounded-2xl border border-l-4 border-l-yellow-500">
      <h3 class="font-bold mb-1">⚠️ Flagged visits (${flagged.length})</h3>
      <p class="text-xs text-[var(--foreground-muted)] mb-3">These still count until you reject them. <strong>Keep</strong> if it looks genuine; <strong>Reject</strong> removes it from every stat and report.</p>
      <div class="space-y-2 max-h-80 overflow-y-auto">
        ${flagged.map(v => `
          <div class="p-3 bg-[var(--background-tertiary)] rounded-xl text-sm flex justify-between items-start flex-wrap gap-2" id="flag-${v.id}">
            <div>
              <strong>${escapeHtml(v.client_name || 'Client')}</strong> <span class="text-[var(--foreground-muted)]">(${escapeHtml(v.client_email)}, joined ${new Date(v.client_joined).toLocaleDateString()})</span>
              → <strong>${escapeHtml(v.business_name)}</strong>
              <div class="text-xs text-yellow-600 dark:text-yellow-400 mt-1">${escapeHtml(v.flag_reason)}</div>
              <div class="text-xs text-[var(--foreground-muted)]">${new Date(v.created_at).toLocaleString()}${v.ip_address ? ` · IP ${escapeHtml(v.ip_address)}` : ''}</div>
            </div>
            <div class="flex gap-2">
              <button onclick="reviewFlaggedVisit('${v.id}', 'keep')" class="btn-secondary text-xs py-1 px-3">Keep</button>
              <button onclick="reviewFlaggedVisit('${v.id}', 'reject')" class="text-xs py-1 px-3 rounded-full bg-red-500/15 text-red-500 font-semibold">Reject</button>
            </div>
          </div>`).join('')}
      </div>
    </div>`;
}

window.reviewFlaggedVisit = async (id, action) => {
  if (action === 'reject' && !confirm('Reject this visit? It will no longer count in any stats or reports.')) return;
  try {
    const res = await apiFetch(`/api/visits/admin/visits/${id}/review`, { method: 'PUT', body: JSON.stringify({ action }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById(`flag-${id}`)?.remove();
    renderFlaggedBanner(Math.max(flaggedPendingCount - 1, 0));
    if (!document.querySelector('#avFlagged [id^="flag-"]')) document.getElementById('avFlagged').innerHTML = '';
    showToast(data.message, 'success');
  } catch (e) {
    showToast(e.message || 'Could not update the visit', 'error');
  }
};
