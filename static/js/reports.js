/**
 * Reports — Keyword Performance Tracker Table
 */

let rawRows = [];
let filteredRows = [];
let modelsMap = {};
let selectedDays = 30;
let sortKey = 'avg_visibility';
let sortDir = 'desc';

document.addEventListener('DOMContentLoaded', async () => {
    bindReportEvents();
    await loadModelsCatalog();
    await loadReports();
});

function bindReportEvents() {
    document.getElementById('reports-search')?.addEventListener('input', applyFiltersAndRender);
    document.getElementById('reports-model-filter')?.addEventListener('change', () => {
        loadReports();
    });
    document.getElementById('btn-export-csv')?.addEventListener('click', exportCsv);

    document.querySelectorAll('.range-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const days = Number(btn.dataset.days) || 30;
            if (days === selectedDays) return;
            selectedDays = days;
            document.querySelectorAll('.range-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            loadReports();
        });
    });

    document.querySelectorAll('#reports-table th.sortable').forEach(th => {
        th.addEventListener('click', () => {
            const key = th.dataset.sort;
            if (sortKey === key) {
                sortDir = sortDir === 'asc' ? 'desc' : 'asc';
            } else {
                sortKey = key;
                sortDir = (key === 'avg_position' || key === 'keyword' || key === 'query_name' || key === 'model_name') ? 'asc' : 'desc';
            }
            updateSortIndicators();
            applyFiltersAndRender();
        });
    });
}

async function loadModelsCatalog() {
    try {
        const res = await fetch(`${API_BASE}/api/models`);
        if (!res.ok) return;
        const models = await res.json();
        const select = document.getElementById('reports-model-filter');

        modelsMap = {};
        (models || []).forEach(m => {
            modelsMap[m.id] = m.name || m.id;
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = m.name || m.id;
            select.appendChild(opt);
        });
    } catch (error) {
        console.warn('Error cargando modelos:', error);
    }
}

async function loadReports() {
    const tbody = document.getElementById('reports-tbody');
    tbody.innerHTML = `<tr><td colspan="8" class="loading-state"><span class="spinner"></span> Cargando datos...</td></tr>`;

    const modelFilter = document.getElementById('reports-model-filter')?.value || '';

    try {
        const params = new URLSearchParams({ days: String(selectedDays) });
        if (modelFilter) params.set('model', modelFilter);

        const res = await fetch(`${API_BASE}/api/reports?${params.toString()}`);
        if (res.ok) {
            const data = await res.json();
            const items = Array.isArray(data) ? data : (data.rows || data.results || []);
            rawRows = items.map(normalizeReportRow);
        } else {
            rawRows = await fallbackAggregateReports(selectedDays, modelFilter);
        }
    } catch {
        try {
            rawRows = await fallbackAggregateReports(selectedDays, modelFilter);
        } catch (err) {
            console.error('Error cargando reporte:', err);
            tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Error al cargar los datos del reporte.</td></tr>`;
            showToast('No se pudo cargar el reporte.', 'error');
            return;
        }
    }

    applyFiltersAndRender();
}

function normalizeReportRow(row) {
    const modelId = row.model_id || row.model || '';
    return {
        keyword: row.keyword || '—',
        query_id: row.query_id || '',
        query_name: row.query_name || row.query || '—',
        model_id: modelId,
        model_name: row.model_name || modelsMap[modelId] || modelId || '—',
        avg_position: row.avg_position !== undefined && row.avg_position !== null ? Number(row.avg_position) : null,
        change_24h: row.change_24h !== undefined && row.change_24h !== null ? Number(row.change_24h) : null,
        avg_visibility: Number(row.avg_visibility ?? row.visibility ?? 0),
        mentions: Number(row.mentions ?? row.mention_count ?? 0),
        last_tracked: row.last_tracked || row.tracked_at || null
    };
}

async function fallbackAggregateReports(days, modelFilter) {
    const qRes = await fetch(`${API_BASE}/api/queries`);
    if (!qRes.ok) throw new Error('Error fetching queries');
    const queries = await qRes.json();

    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const grouped = new Map();

    await Promise.all((queries || []).map(async (q) => {
        try {
            const rRes = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(q.id)}/results`);
            if (!rRes.ok) return;
            const results = await rRes.json();

            (results || []).forEach(r => {
                if (modelFilter && r.model_id !== modelFilter) return;
                const ts = r.tracked_at ? new Date(r.tracked_at).getTime() : 0;
                if (ts && ts < cutoff) return;

                const key = `${q.id}::${r.keyword}::${r.model_id}`;
                if (!grouped.has(key)) {
                    grouped.set(key, {
                        keyword: r.keyword || '—',
                        query_id: q.id,
                        query_name: q.name || '—',
                        model_id: r.model_id || '',
                        model_name: modelsMap[r.model_id] || r.model_id || '—',
                        visSum: 0,
                        visCount: 0,
                        posSum: 0,
                        posCount: 0,
                        mentions: 0,
                        last_tracked: r.tracked_at || null
                    });
                }

                const entry = grouped.get(key);
                const vis = Number(r.visibility || 0);
                entry.visSum += vis;
                entry.visCount += 1;
                if (vis > 0 || (r.position !== null && r.position !== undefined)) {
                    entry.mentions += 1;
                }
                if (r.position !== null && r.position !== undefined) {
                    entry.posSum += Number(r.position);
                    entry.posCount += 1;
                }
                if (r.tracked_at && (!entry.last_tracked || new Date(r.tracked_at) > new Date(entry.last_tracked))) {
                    entry.last_tracked = r.tracked_at;
                }
            });
        } catch {
            // Skip single query error
        }
    }));

    return Array.from(grouped.values()).map(g => ({
        keyword: g.keyword,
        query_id: g.query_id,
        query_name: g.query_name,
        model_id: g.model_id,
        model_name: g.model_name,
        avg_position: g.posCount > 0 ? g.posSum / g.posCount : null,
        change_24h: null,
        avg_visibility: g.visCount > 0 ? g.visSum / g.visCount : 0,
        mentions: g.mentions,
        last_tracked: g.last_tracked
    }));
}

function updateSortIndicators() {
    document.querySelectorAll('#reports-table th.sortable').forEach(th => {
        const indicator = th.querySelector('.sort-indicator');
        if (th.dataset.sort === sortKey) {
            th.classList.add('sorted');
            indicator.textContent = sortDir === 'asc' ? '↑' : '↓';
        } else {
            th.classList.remove('sorted');
            indicator.textContent = '↕';
        }
    });
}

function applyFiltersAndRender() {
    const searchTerm = (document.getElementById('reports-search')?.value || '').trim().toLowerCase();

    filteredRows = rawRows.filter(row => {
        if (!searchTerm) return true;
        return (
            row.keyword.toLowerCase().includes(searchTerm) ||
            row.query_name.toLowerCase().includes(searchTerm) ||
            row.model_name.toLowerCase().includes(searchTerm)
        );
    });

    filteredRows.sort((a, b) => {
        let va = a[sortKey];
        let vb = b[sortKey];

        if (sortKey === 'last_tracked') {
            va = va ? new Date(va).getTime() : 0;
            vb = vb ? new Date(vb).getTime() : 0;
        }

        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;

        if (typeof va === 'string' && typeof vb === 'string') {
            return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
        }
        return sortDir === 'asc' ? va - vb : vb - va;
    });

    renderTable();
}

function renderTable() {
    const tbody = document.getElementById('reports-tbody');
    const summary = document.getElementById('reports-summary-text');

    summary.textContent = `${filteredRows.length} ${filteredRows.length === 1 ? 'registro' : 'registros'} (${selectedDays} días)`;

    if (filteredRows.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8">
                    <div class="empty-state" style="padding: 2.5rem 1rem;">
                        <h3>Sin resultados para mostrar</h3>
                        <p style="margin-bottom: 0;">Ajusta los filtros o ejecuta un tracking para generar métricas de rendimiento.</p>
                    </div>
                </td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = filteredRows.map(row => {
        const posBadge = row.avg_position !== null
            ? `<span class="rank-pill ${row.avg_position <= 1.5 ? 'top-1' : row.avg_position <= 3 ? 'top-3' : ''}">${row.avg_position.toFixed(1)}</span>`
            : '<span style="color: var(--text-muted);">—</span>';

        let changeHtml = '<span style="color: var(--text-muted);">—</span>';
        if (row.change_24h !== null && row.change_24h !== 0) {
            const cls = row.change_24h > 0 ? 'positive' : 'negative';
            const arrow = row.change_24h > 0 ? '↑ +' : '↓ ';
            changeHtml = `<span class="trend-badge ${cls}">${arrow}${row.change_24h.toFixed(1)}</span>`;
        }

        const queryLink = row.query_id
            ? `<a href="/query/${encodeURIComponent(row.query_id)}" class="link-action" style="color: var(--text); font-weight: 500;">${escapeHtml(row.query_name)}</a>`
            : escapeHtml(row.query_name);

        return `
            <tr>
                <td style="font-weight: 600;">${escapeHtml(row.keyword)}</td>
                <td>${queryLink}</td>
                <td><span class="badge badge-slate">${escapeHtml(row.model_name)}</span></td>
                <td>${posBadge}</td>
                <td>${changeHtml}</td>
                <td>
                    <div class="sov-cell" style="min-width: 110px;">
                        <div class="sov-bar">
                            <div class="sov-bar-fill" style="width: ${Math.max(0, Math.min(100, row.avg_visibility)).toFixed(1)}%;"></div>
                        </div>
                        <span class="sov-value">${row.avg_visibility.toFixed(1)}%</span>
                    </div>
                </td>
                <td style="font-weight: 600;">${row.mentions}</td>
                <td style="color: var(--text-secondary); font-size: 0.82rem; white-space: nowrap;">${escapeHtml(formatDate(row.last_tracked, true))}</td>
            </tr>
        `;
    }).join('');
}

function exportCsv() {
    if (filteredRows.length === 0) {
        showToast('No hay filas para exportar.', 'warning');
        return;
    }

    const headers = ['Keyword', 'Query', 'Modelo', 'Posición Promedio', 'Cambio 24h', 'Visibilidad %', 'Menciones', 'Último Tracking'];
    const csvEscape = (val) => {
        const s = String(val ?? '');
        if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
    };

    const lines = [
        headers.join(','),
        ...filteredRows.map(r => [
            csvEscape(r.keyword),
            csvEscape(r.query_name),
            csvEscape(r.model_name),
            csvEscape(r.avg_position !== null ? r.avg_position.toFixed(2) : ''),
            csvEscape(r.change_24h !== null ? r.change_24h.toFixed(2) : ''),
            csvEscape(r.avg_visibility.toFixed(2)),
            csvEscape(r.mentions),
            csvEscape(r.last_tracked || '')
        ].join(','))
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-tracker-report-${selectedDays}d.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    showToast('Reporte CSV descargado correctamente.', 'success');
}
