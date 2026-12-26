/**
 * Query Detail page logic (uses real API data — no mock values)
 */

let queryData = null;
let trackingResults = [];
let modelsMap = {};

document.addEventListener('DOMContentLoaded', async () => {
    if (!queryId) {
        showToast('ID de query no válido.', 'error');
        window.location.href = '/queries';
        return;
    }

    const editLink = document.getElementById('btn-edit');
    if (editLink) editLink.href = `/query/${encodeURIComponent(queryId)}/edit`;

    document.getElementById('btn-refresh')?.addEventListener('click', refreshData);
    document.getElementById('btn-track')?.addEventListener('click', trackQuery);
    document.getElementById('btn-delete')?.addEventListener('click', deleteQuery);

    await loadModels();
    await refreshData();
});

async function loadModels() {
    try {
        const res = await fetch(`${API_BASE}/api/models`);
        if (!res.ok) return;
        const models = await res.json();
        modelsMap = {};
        if (Array.isArray(models)) {
            models.forEach(m => {
                modelsMap[m.id] = m;
            });
        }
    } catch (error) {
        console.warn('No se pudo cargar catálogo de modelos:', error);
    }
}

function getModelDisplayName(modelId) {
    return modelsMap[modelId]?.name || modelId;
}

function getModelProvider(modelId) {
    return modelsMap[modelId]?.provider || '';
}

async function refreshData() {
    await Promise.all([loadQuery(), loadTrackingResults()]);
    renderQueryContent();
}

async function loadQuery() {
    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(queryId)}`);
        if (!res.ok) throw new Error('Query no encontrada');
        queryData = await res.json();

        document.title = `${queryData.name || 'Query Detail'} — AI Tracker`;
        document.getElementById('breadcrumb-query-name').textContent = queryData.name || 'Detalle';
        document.getElementById('query-title').textContent = queryData.name || 'Sin nombre';

        const prompts = queryData.prompts || {};
        const totalQuestions = Object.values(prompts).reduce((acc, text) => {
            if (!text) return acc;
            return acc + String(text).split('\n').filter(l => l.trim()).length;
        }, 0);
        const totalModels = (queryData.models || []).length;
        const totalKeywords = (queryData.keywords || []).length;

        document.getElementById('query-subtitle').textContent =
            `${totalQuestions} ${totalQuestions === 1 ? 'pregunta' : 'preguntas'} · ${totalModels} ${totalModels === 1 ? 'modelo' : 'modelos'} · ${totalKeywords} ${totalKeywords === 1 ? 'keyword' : 'keywords'}`;

        renderSummaryPills();
    } catch (error) {
        console.error('Error cargando query:', error);
        showToast('Error al cargar la query.', 'error');
        document.getElementById('query-content').innerHTML = `
            <div class="card empty-state">
                <h3>Query no encontrada</h3>
                <p>Es posible que haya sido eliminada o el enlace no sea válido.</p>
                <a href="/queries" class="btn btn-primary">Volver a Queries</a>
            </div>
        `;
    }
}

function renderSummaryPills() {
    const container = document.getElementById('query-summary-pills');
    if (!container || !queryData) return;

    const kws = queryData.keywords || [];
    const comps = queryData.competitors || [];

    const pills = [
        ...kws.map(k => `<span class="badge badge-blue">Keyword: ${escapeHtml(k)}</span>`),
        ...comps.map(c => `<span class="badge badge-amber">Competidor: ${escapeHtml(c)}</span>`)
    ];
    container.innerHTML = pills.join('');
}

async function loadTrackingResults() {
    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(queryId)}/results`);
        if (!res.ok) throw new Error('Error cargando resultados');
        const data = await res.json();
        trackingResults = Array.isArray(data) ? data : [];
    } catch (error) {
        console.error('Error cargando resultados de tracking:', error);
        trackingResults = [];
    }
}

function findLatestResult(questionText, keyword, modelId) {
    return trackingResults
        .filter(r =>
            r.question_text === questionText &&
            r.keyword === keyword &&
            r.model_id === modelId
        )
        .sort((a, b) => new Date(b.tracked_at || 0) - new Date(a.tracked_at || 0))[0] || null;
}

function renderQueryContent() {
    const container = document.getElementById('query-content');
    if (!queryData || !container) return;

    const prompts = queryData.prompts || {};
    const keywords = queryData.keywords || [];
    const models = queryData.models || [];

    const questions = [];
    Object.entries(prompts).forEach(([language, promptText]) => {
        if (!promptText) return;
        String(promptText).split('\n').forEach(line => {
            const trimmed = line.trim();
            if (trimmed) questions.push({ text: trimmed, language });
        });
    });

    if (questions.length === 0) {
        container.innerHTML = `
            <div class="card empty-state">
                <h3>Sin preguntas configuradas</h3>
                <p>Edita esta query para añadir al menos una pregunta o plantilla de prompt.</p>
                <a href="/query/${encodeURIComponent(queryId)}/edit" class="btn btn-primary">Editar Query</a>
            </div>
        `;
        return;
    }

    container.innerHTML = '';

    questions.forEach((question) => {
        const card = document.createElement('section');
        card.className = 'question-card';

        const headerHtml = `
            <div class="question-card-header">
                <div style="flex: 1; min-width: 220px;">
                    <div class="question-text">${escapeHtml(question.text)}</div>
                    <div class="pill-list">
                        <span class="badge badge-slate">${escapeHtml(question.language)}</span>
                        <span class="badge badge-blue">${keywords.length} ${keywords.length === 1 ? 'keyword' : 'keywords'}</span>
                    </div>
                </div>
            </div>
        `;

        const grid = document.createElement('div');
        grid.className = 'question-results-grid';

        if (models.length === 0) {
            grid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1; padding: 1.5rem;">No hay modelos seleccionados para esta query.</div>`;
        } else {
            models.forEach(modelId => {
                const modelName = getModelDisplayName(modelId);
                const provider = getModelProvider(modelId);

                const resultCard = document.createElement('div');
                resultCard.className = 'result-card';

                const header = document.createElement('div');
                header.className = 'result-card-header';
                header.innerHTML = `
                    <div class="result-model-name">${escapeHtml(modelName)}</div>
                    ${provider ? `<span class="badge badge-slate">${escapeHtml(provider)}</span>` : ''}
                `;
                resultCard.appendChild(header);

                keywords.forEach(keyword => {
                    const result = findLatestResult(question.text, keyword, modelId);
                    const kwBlock = document.createElement('div');
                    kwBlock.className = 'result-kw-block';

                    const hasResult = Boolean(result);
                    const mentioned = hasResult && result.position !== null && result.position !== undefined;
                    const vis = hasResult && result.visibility !== null && result.visibility !== undefined
                        ? Number(result.visibility)
                        : 0;
                    const elapsed = hasResult && result.elapsed_seconds !== undefined && result.elapsed_seconds !== null
                        ? `${Number(result.elapsed_seconds).toFixed(2)}s`
                        : null;
                    const competitorsFound = hasResult && Array.isArray(result.competitors_found)
                        ? result.competitors_found
                        : [];

                    const posText = !hasResult
                        ? 'Sin datos'
                        : mentioned
                            ? `Párrafo #${result.position}`
                            : 'No mencionado';

                    const posClass = hasResult && !mentioned ? 'not-mentioned' : '';

                    kwBlock.innerHTML = `
                        <div class="result-kw-top">
                            <span class="badge badge-blue">${escapeHtml(keyword)}</span>
                            ${hasResult ? (mentioned ? '<span class="badge badge-emerald">Mencionado</span>' : '<span class="badge badge-rose">Ausente</span>') : '<span class="badge badge-slate">Pendiente</span>'}
                        </div>

                        <div class="result-metrics">
                            <div>
                                <div class="result-metric-label">Posición actual</div>
                                <div class="result-metric-value ${posClass}">${escapeHtml(posText)}</div>
                            </div>
                            <div>
                                <div class="result-metric-label">Visibilidad</div>
                                <div class="result-metric-value">${hasResult ? `${vis.toFixed(1)}%` : '—'}</div>
                                <div class="result-mini-bar">
                                    <div class="result-mini-bar-fill" style="width: ${Math.max(0, Math.min(100, vis)).toFixed(1)}%;"></div>
                                </div>
                            </div>
                        </div>

                        ${competitorsFound.length > 0 ? `
                            <div class="pill-list" style="margin-top: 0.45rem;">
                                ${competitorsFound.map(c => `<span class="badge badge-amber">Competidor: ${escapeHtml(c)}</span>`).join('')}
                            </div>
                        ` : ''}

                        ${hasResult ? `
                            <div class="result-meta-footer">
                                <span>${elapsed ? `Tiempo: ${escapeHtml(elapsed)}` : ''}</span>
                                <span>${escapeHtml(formatDate(result.tracked_at, true))}</span>
                            </div>
                            <div class="result-actions">
                                <button type="button" class="btn btn-secondary btn-sm js-sources-btn">Fuentes (${(result.sources || []).length})</button>
                                <button type="button" class="btn btn-secondary btn-sm js-response-btn">Respuesta</button>
                            </div>
                        ` : ''}
                    `;

                    if (hasResult) {
                        kwBlock.querySelector('.js-sources-btn').addEventListener('click', () => {
                            openSourcesModal(modelName, result.sources || []);
                        });
                        kwBlock.querySelector('.js-response-btn').addEventListener('click', () => {
                            openResponseModal(modelName, keyword, result.response_text || '', competitorsFound);
                        });
                    }

                    resultCard.appendChild(kwBlock);
                });

                grid.appendChild(resultCard);
            });
        }

        card.innerHTML = headerHtml;
        card.appendChild(grid);
        container.appendChild(card);
    });
}

function openSourcesModal(modelName, sources) {
    let html = '';
    const validSources = Array.isArray(sources) ? sources : [];

    if (validSources.length === 0) {
        html = '<p style="color: var(--text-muted); margin: 0;">No se encontraron fuentes externas citadas en esta respuesta.</p>';
    } else {
        html = '<ul style="list-style: none; padding: 0; display: flex; flex-direction: column; gap: 0.5rem;">';
        validSources.forEach(src => {
            const url = typeof src === 'string' ? src : (src?.url || '');
            if (isSafeUrl(url)) {
                html += `
                    <li style="padding: 0.55rem 0.75rem; background: var(--bg); border: 1px solid var(--border); border-radius: 8px;">
                        <a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer" style="color: var(--primary); word-break: break-all; font-size: 0.84rem;">
                            ${escapeHtml(url)}
                        </a>
                    </li>
                `;
            } else if (url) {
                html += `<li style="padding: 0.55rem 0.75rem; background: var(--bg); border: 1px solid var(--border); border-radius: 8px;">${escapeHtml(url)}</li>`;
            }
        });
        html += '</ul>';
    }

    showModal(`Fuentes — ${modelName}`, html);
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightTerms(escapedText, keyword, competitors) {
    let output = escapedText;

    if (keyword && keyword.trim()) {
        const escapedKw = escapeHtml(keyword.trim());
        const rx = new RegExp(`(${escapeRegExp(escapedKw)})`, 'gi');
        output = output.replace(rx, '<mark class="highlight-keyword">$1</mark>');
    }

    (competitors || []).forEach(comp => {
        if (!comp || !comp.trim()) return;
        const escapedComp = escapeHtml(comp.trim());
        const rx = new RegExp(`(${escapeRegExp(escapedComp)})`, 'gi');
        output = output.replace(rx, '<mark class="highlight-competitor">$1</mark>');
    });

    return output;
}

function openResponseModal(modelName, keyword, responseText, competitorsFound) {
    const safeText = escapeHtml(responseText || 'Respuesta vacía.');
    const highlighted = highlightTerms(safeText, keyword, competitorsFound);
    const legend = `
        <div class="pill-list" style="margin-bottom: 0.75rem;">
            <span class="badge badge-blue">Resaltado: ${escapeHtml(keyword)}</span>
            ${(competitorsFound || []).length > 0 ? '<span class="badge badge-amber">Competidores detectados</span>' : ''}
        </div>
    `;
    showModal(`Respuesta — ${modelName}`, `${legend}<div class="response-box">${highlighted}</div>`);
}

async function trackQuery() {
    const confirmed = await confirmAction(
        'Ejecutar tracking',
        '¿Deseas consultar ahora todos los modelos configurados para esta query?',
        'Trackear ahora'
    );
    if (!confirmed) return;

    const btn = document.getElementById('btn-track');
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Trackeando...</span>';

    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(queryId)}/track`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al realizar el tracking');

        showToast(data.message || 'Tracking completado correctamente.', 'success');
        await refreshData();
    } catch (error) {
        console.error('Error en tracking:', error);
        showToast(error.message || 'Error al realizar el tracking.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

async function deleteQuery() {
    const confirmed = await confirmAction(
        'Eliminar query',
        `¿Estás seguro de eliminar "${queryData?.name || 'esta query'}"? Esta acción no se puede deshacer.`,
        'Eliminar',
        true
    );
    if (!confirmed) return;

    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(queryId)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Error al eliminar la query');
        showToast('Query eliminada correctamente.', 'success');
        window.location.href = '/queries';
    } catch (error) {
        console.error('Error eliminando query:', error);
        showToast('No se pudo eliminar la query.', 'error');
    }
}
