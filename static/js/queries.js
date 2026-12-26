/**
 * Queries list page logic
 */

let allQueries = [];

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('queries-search');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            renderQueries(filterQueries(searchInput.value));
        });
    }

    fetchQueries();
});

async function fetchQueries() {
    const loading = document.getElementById('queries-loading');
    const grid = document.getElementById('queries-grid');
    const empty = document.getElementById('queries-empty');

    try {
        const res = await fetch(`${API_BASE}/api/queries?t=${Date.now()}`);
        if (!res.ok) throw new Error('Error al cargar queries');
        allQueries = await res.json();

        loading.style.display = 'none';
        renderQueries(allQueries);
    } catch (error) {
        console.error('Error fetching queries:', error);
        loading.style.display = 'none';
        grid.style.display = 'none';
        empty.style.display = 'block';
        document.getElementById('empty-title').textContent = 'Error al cargar queries';
        document.getElementById('empty-desc').textContent = 'Intenta recargar la página o verifica la conexión con el backend.';
        document.getElementById('empty-cta').style.display = 'none';
        showToast('No se pudieron cargar las queries.', 'error');
    }
}

function filterQueries(term) {
    const q = String(term || '').trim().toLowerCase();
    if (!q) return allQueries;

    return allQueries.filter(item => {
        const nameMatch = String(item.name || '').toLowerCase().includes(q);
        const kwMatch = (item.keywords || []).some(k => String(k).toLowerCase().includes(q));
        const compMatch = (item.competitors || []).some(c => String(c).toLowerCase().includes(q));
        return nameMatch || kwMatch || compMatch;
    });
}

function countQuestions(promptsObj) {
    if (!promptsObj || typeof promptsObj !== 'object') return 0;
    return Object.values(promptsObj).reduce((acc, text) => {
        if (!text) return acc;
        return acc + String(text).split('\n').filter(l => l.trim()).length;
    }, 0);
}

function computeAvgVisibility(query) {
    if (query.avg_visibility !== undefined && query.avg_visibility !== null) {
        return Number(query.avg_visibility);
    }
    const km = query.keyword_metrics || {};
    const vals = Object.values(km).map(m => Number(m.avg_visibility)).filter(v => Number.isFinite(v));
    if (vals.length === 0) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function renderQueries(queries) {
    const grid = document.getElementById('queries-grid');
    const empty = document.getElementById('queries-empty');
    const countBadge = document.getElementById('queries-count-badge');
    const searchVal = document.getElementById('queries-search')?.value?.trim() || '';

    countBadge.textContent = `${queries.length} ${queries.length === 1 ? 'query' : 'queries'}`;

    if (queries.length === 0) {
        grid.style.display = 'none';
        empty.style.display = 'block';
        if (allQueries.length > 0 && searchVal) {
            document.getElementById('empty-title').textContent = 'Sin resultados para tu búsqueda';
            document.getElementById('empty-desc').textContent = `No encontramos queries que coincidan con "${searchVal}".`;
            document.getElementById('empty-cta').style.display = 'none';
        } else {
            document.getElementById('empty-title').textContent = 'No tienes queries configuradas';
            document.getElementById('empty-desc').textContent = 'Crea tu primera query para empezar a medir la visibilidad de tu marca en distintos LLMs.';
            document.getElementById('empty-cta').style.display = 'inline-flex';
        }
        return;
    }

    empty.style.display = 'none';
    grid.style.display = 'grid';
    grid.innerHTML = '';

    queries.forEach(query => {
        const keywords = Array.isArray(query.keywords) ? query.keywords : [];
        const competitors = Array.isArray(query.competitors) ? query.competitors : [];
        const models = Array.isArray(query.models) ? query.models : [];
        const questionCount = countQuestions(query.prompts);
        const avgVis = computeAvgVisibility(query);
        const lastTracked = query.last_tracked_at || query.updated_at || query.created_at;

        const maxPills = 4;
        const visibleKws = keywords.slice(0, maxPills);
        const extraKws = keywords.length - visibleKws.length;

        const card = document.createElement('article');
        card.className = 'query-card';

        card.innerHTML = `
            <div class="query-card-header">
                <div style="min-width: 0;">
                    <a href="/query/${encodeURIComponent(query.id)}" class="query-card-title">${escapeHtml(query.name || 'Sin nombre')}</a>
                    <div class="query-card-date">Última actividad: ${escapeHtml(formatDate(lastTracked, true))}</div>
                </div>
                <span class="query-vis-badge" title="Visibilidad promedio">
                    ${avgVis !== null ? `${avgVis.toFixed(1)}%` : 'Sin datos'}
                </span>
            </div>

            <div class="pill-list">
                ${visibleKws.map(kw => `<span class="badge badge-blue">${escapeHtml(kw)}</span>`).join('')}
                ${extraKws > 0 ? `<span class="badge badge-slate">+${extraKws} más</span>` : ''}
                ${keywords.length === 0 ? `<span class="badge badge-slate">Sin keywords</span>` : ''}
            </div>

            <div class="query-meta-row">
                <div class="query-meta-item">
                    <div class="query-meta-num">${questionCount}</div>
                    <div class="query-meta-lbl">Preguntas</div>
                </div>
                <div class="query-meta-item">
                    <div class="query-meta-num">${models.length}</div>
                    <div class="query-meta-lbl">Modelos</div>
                </div>
                <div class="query-meta-item">
                    <div class="query-meta-num">${competitors.length}</div>
                    <div class="query-meta-lbl">Competidores</div>
                </div>
            </div>

            <div class="query-card-actions">
                <a href="/query/${encodeURIComponent(query.id)}" class="btn btn-secondary btn-sm">Ver</a>
                <a href="/query/${encodeURIComponent(query.id)}/edit" class="btn btn-secondary btn-sm">Editar</a>
                <button type="button" class="btn btn-primary btn-sm js-track-btn" data-id="${escapeAttr(query.id)}">
                    Track
                </button>
                <button type="button" class="btn btn-danger btn-sm js-delete-btn" data-id="${escapeAttr(query.id)}" data-name="${escapeAttr(query.name || '')}" title="Eliminar query">
                    Eliminar
                </button>
            </div>
        `;

        const trackBtn = card.querySelector('.js-track-btn');
        trackBtn.addEventListener('click', () => handleTrackQuery(query.id, trackBtn));

        const deleteBtn = card.querySelector('.js-delete-btn');
        deleteBtn.addEventListener('click', () => handleDeleteQuery(query.id, query.name));

        grid.appendChild(card);
    });
}

async function handleTrackQuery(id, btn) {
    const confirmed = await confirmAction(
        'Ejecutar tracking',
        '¿Iniciar el tracking para esta query ahora? Esto consultará los modelos IA configurados.',
        'Trackear'
    );
    if (!confirmed) return;

    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';

    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(id)}/track`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al trackear');
        showToast(data.message || 'Tracking completado.', 'success');
        await fetchQueries();
    } catch (error) {
        console.error('Error tracking query:', error);
        showToast(error.message || 'Error al iniciar tracking.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

async function handleDeleteQuery(id, name) {
    const confirmed = await confirmAction(
        'Eliminar query',
        `¿Estás seguro de eliminar "${name || 'esta query'}"? Esta acción no se puede deshacer.`,
        'Eliminar',
        true
    );
    if (!confirmed) return;

    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Error al eliminar');
        showToast('Query eliminada correctamente.', 'success');
        allQueries = allQueries.filter(q => q.id !== id);
        renderQueries(filterQueries(document.getElementById('queries-search')?.value || ''));
    } catch (error) {
        console.error('Error deleting query:', error);
        showToast('No se pudo eliminar la query.', 'error');
    }
}
