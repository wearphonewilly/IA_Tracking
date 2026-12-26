/**
 * Dashboard Overview logic
 */

let coverageChart = null;
let currentDays = 30;

document.addEventListener('DOMContentLoaded', () => {
    bindRangeButtons();

    const trackAllBtn = document.getElementById('btn-track-all');
    if (trackAllBtn) trackAllBtn.addEventListener('click', trackAll);

    loadDashboard();
});

function loadDashboard() {
    loadStats();
    loadChart(currentDays);
    loadRanking();
    loadTopPrompts();
}

function bindRangeButtons() {
    const buttons = document.querySelectorAll('.range-btn');
    buttons.forEach(btn => {
        btn.addEventListener('click', () => {
            const days = Number(btn.dataset.days) || 30;
            if (days === currentDays) return;
            currentDays = days;
            buttons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            loadChart(days);
        });
    });
}

async function loadStats() {
    try {
        const res = await fetch(`${API_BASE}/api/stats`);
        if (!res.ok) throw new Error('Error al obtener estadísticas');
        const stats = await res.json();

        const activeQueries = Number(stats.active_queries || 0);
        const totalMentions = Number(stats.total_mentions || 0);
        const totalResults = Number(stats.total_results || 0);
        const avgVis = Number(stats.avg_visibility || 0);
        const totalModels = Number(stats.total_models || 0);

        document.getElementById('stat-active-queries').textContent = formatNumber(activeQueries);
        document.getElementById('stat-total-mentions').textContent = formatNumber(totalMentions);
        document.getElementById('stat-avg-visibility').textContent = `${avgVis.toFixed(1).replace(/\.0$/, '')}%`;
        document.getElementById('stat-active-models').textContent = totalModels;

        // Onboarding banner
        const banner = document.getElementById('onboarding-banner');
        if (banner) {
            banner.style.display = activeQueries === 0 ? 'flex' : 'none';
        }

        // Progress ring (conic-gradient)
        const ring = document.getElementById('visibility-ring');
        if (ring) {
            const clamped = Math.max(0, Math.min(100, avgVis));
            ring.style.setProperty('--pct', clamped);
        }

        // Optional trend badges if provided by API
        renderTrendBadge('stat-mentions-trend', stats.mentions_trend);
        renderTrendBadge('stat-visibility-trend', stats.visibility_trend);

        // Mini avatar chips for active models
        renderModelStack(stats.active_models_list || []);

        // Performance Summary card
        document.getElementById('perf-total-mentions').textContent = totalMentions.toLocaleString('es-ES');
        document.getElementById('perf-results-badge').textContent = `${formatNumber(totalResults)} resultados`;

        const mentionRate = totalResults > 0 ? Math.min(100, (totalMentions / totalResults) * 100) : 0;
        document.getElementById('perf-mentions-bar').style.width = `${mentionRate.toFixed(1)}%`;

        const avgPos = stats.avg_position;
        const posEl = document.getElementById('perf-avg-position');
        const posNote = document.getElementById('perf-pos-note');
        if (avgPos !== undefined && avgPos !== null && Number(avgPos) > 0) {
            posEl.textContent = Number(avgPos).toFixed(1);
            posNote.textContent = `Aparece en promedio en el párrafo #${Number(avgPos).toFixed(1)} cuando es mencionada.`;
        } else {
            posEl.textContent = '—';
            posNote.textContent = 'Aún no hay menciones suficientes para calcular la posición media.';
        }

        const top3 = Number(stats.top_3_rate ?? stats.top3_rate ?? 0);
        document.getElementById('perf-top3-rate').textContent = `${top3.toFixed(1).replace(/\.0$/, '')}%`;
        document.getElementById('perf-top3-bar').style.width = `${Math.max(0, Math.min(100, top3))}%`;
    } catch (error) {
        console.error('Error cargando estadísticas:', error);
        showToast('No se pudieron cargar las estadísticas del dashboard.', 'error');
    }
}

function renderTrendBadge(elementId, trendVal) {
    const el = document.getElementById(elementId);
    if (!el) return;
    if (trendVal === undefined || trendVal === null || trendVal === 0) {
        el.style.display = 'none';
        return;
    }
    const num = Number(trendVal);
    el.style.display = 'inline-flex';
    el.className = `trend-badge ${num > 0 ? 'positive' : 'negative'}`;
    el.textContent = `${num > 0 ? '↗ +' : '↘ '}${num.toFixed(1)}%`;
}

function renderModelStack(modelsList) {
    const stack = document.getElementById('active-models-stack');
    if (!stack) return;
    stack.innerHTML = '';

    const uniqueProviders = [];
    const seen = new Set();

    modelsList.forEach(m => {
        const id = String(m || '').toLowerCase();
        let key = 'other';
        let label = id.charAt(0).toUpperCase() || 'M';
        if (id.includes('llama') || id.includes('qwen') || id.includes('groq') || id.includes('oss')) {
            key = 'groq'; label = 'L';
        } else if (id.includes('gemini') || id.includes('google')) {
            key = 'google'; label = 'G';
        } else if (id.includes('gpt') || id.includes('openai')) {
            key = 'openai'; label = 'O';
        } else if (id.includes('sonar') || id.includes('perplexity')) {
            key = 'perplexity'; label = 'P';
        } else if (id.includes('deepseek')) {
            key = 'google'; label = 'D';
        }
        if (!seen.has(key)) {
            seen.add(key);
            uniqueProviders.push({ key, label });
        }
    });

    uniqueProviders.slice(0, 4).forEach(p => {
        const chip = document.createElement('span');
        chip.className = `model-avatar-chip ${p.key}`;
        chip.textContent = p.label;
        stack.appendChild(chip);
    });
}

async function loadChart(days = 30) {
    const wrapper = document.getElementById('chart-wrapper');
    const emptyEl = document.getElementById('chart-empty');
    const canvas = document.getElementById('coverageChart');
    if (!canvas) return;

    try {
        const res = await fetch(`${API_BASE}/api/chart-data?days=${encodeURIComponent(days)}`);
        if (!res.ok) throw new Error('Error al obtener datos del gráfico');
        const raw = await res.json();

        const labels = Array.isArray(raw.labels) ? raw.labels : [];
        const datasets = Array.isArray(raw.datasets) ? raw.datasets : [];

        if (labels.length === 0 || datasets.length === 0) {
            if (coverageChart) {
                coverageChart.destroy();
                coverageChart = null;
            }
            wrapper.style.display = 'none';
            emptyEl.style.display = 'block';
            return;
        }

        wrapper.style.display = 'block';
        emptyEl.style.display = 'none';

        const ctx = canvas.getContext('2d');
        const palette = ['#2563eb', '#10b981', '#7c3aed', '#f59e0b', '#ef4444', '#06b6d4'];

        const styledDatasets = datasets.map((ds, idx) => {
            const color = ds.borderColor || palette[idx % palette.length];
            const gradient = ctx.createLinearGradient(0, 0, 0, 260);
            gradient.addColorStop(0, hexToRgba(color, 0.18));
            gradient.addColorStop(1, hexToRgba(color, 0.0));

            return {
                ...ds,
                borderColor: color,
                backgroundColor: idx === 0 ? gradient : hexToRgba(color, 0.06),
                borderWidth: 2.2,
                fill: true,
                tension: 0.35,
                pointRadius: labels.length <= 14 ? 3 : 0,
                pointHoverRadius: 5,
                pointBackgroundColor: '#ffffff',
                pointBorderColor: color,
                pointBorderWidth: 2
            };
        });

        if (coverageChart) coverageChart.destroy();

        coverageChart = new Chart(ctx, {
            type: 'line',
            data: { labels, datasets: styledDatasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                    legend: {
                        display: true,
                        position: 'top',
                        align: 'end',
                        labels: {
                            usePointStyle: true,
                            pointStyle: 'circle',
                            boxWidth: 8,
                            padding: 16,
                            font: { family: 'Inter, sans-serif', size: 12, weight: '500' },
                            color: '#475569'
                        }
                    },
                    tooltip: {
                        backgroundColor: '#0f172a',
                        titleColor: '#f8fafc',
                        bodyColor: '#e2e8f0',
                        padding: 12,
                        cornerRadius: 10,
                        displayColors: true,
                        callbacks: {
                            label: (item) => ` ${item.dataset.label}: ${item.parsed.y}%`
                        }
                    }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        suggestedMax: 100,
                        grid: { color: '#f1f5f9' },
                        border: { display: false },
                        ticks: {
                            color: '#94a3b8',
                            font: { family: 'Inter, sans-serif', size: 11 },
                            callback: (v) => `${v}%`
                        }
                    },
                    x: {
                        grid: { display: false },
                        border: { display: false },
                        ticks: {
                            color: '#94a3b8',
                            font: { family: 'Inter, sans-serif', size: 11 },
                            maxRotation: 0,
                            autoSkipPadding: 18
                        }
                    }
                }
            }
        });
    } catch (error) {
        console.error('Error cargando gráfico:', error);
        wrapper.style.display = 'none';
        emptyEl.style.display = 'block';
    }
}

function hexToRgba(hex, alpha) {
    if (!hex || !hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) {
        return `rgba(37, 99, 235, ${alpha})`;
    }
    const clean = hex.slice(1);
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

async function loadRanking() {
    const tbody = document.getElementById('ranking-tbody');
    if (!tbody) return;

    try {
        const res = await fetch(`${API_BASE}/api/ranking`);
        if (!res.ok) throw new Error('Error al obtener ranking');
        const ranking = await res.json();

        if (!Array.isArray(ranking) || ranking.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="4">
                        <div class="empty-state" style="padding: 2rem 1rem;">
                            <p style="margin-bottom: 0;">Sin datos de ranking aún. Ejecuta un tracking para ver el Share of Voice.</p>
                        </div>
                    </td>
                </tr>
            `;
            return;
        }

        const maxSov = Math.max(10, ...ranking.map(r => Number(r.share_of_voice || 0)));

        tbody.innerHTML = ranking.map(item => {
            const rank = Number(item.rank || 0);
            const rankClass = rank === 1 ? 'top-1' : rank <= 3 ? 'top-3' : '';
            const sov = Number(item.share_of_voice || 0);
            const barWidth = Math.max(0, Math.min(100, (sov / maxSov) * 100));
            const trend = Number(item.trend || 0);
            const isCompetitor = Boolean(item.is_competitor);
            const brandName = String(item.brand || '—');
            const initial = brandName.trim().charAt(0).toUpperCase() || '?';

            let trendHtml = '<span class="trend-badge neutral">— 0.0%</span>';
            if (trend > 0) trendHtml = `<span class="trend-badge positive">↑ +${trend.toFixed(1)}%</span>`;
            else if (trend < 0) trendHtml = `<span class="trend-badge negative">↓ ${trend.toFixed(1)}%</span>`;

            return `
                <tr>
                    <td><span class="rank-pill ${rankClass}">#${rank}</span></td>
                    <td>
                        <div class="brand-cell">
                            <span class="brand-avatar ${isCompetitor ? 'competitor' : ''}">${escapeHtml(initial)}</span>
                            <div>
                                <span style="font-weight: 600;">${escapeHtml(brandName)}</span>
                                ${isCompetitor ? '<span class="badge badge-amber" style="margin-left: 0.4rem;">Competidor</span>' : ''}
                            </div>
                        </div>
                    </td>
                    <td>
                        <div class="sov-cell">
                            <div class="sov-bar">
                                <div class="sov-bar-fill ${isCompetitor ? 'competitor' : ''}" style="width: ${barWidth.toFixed(1)}%;"></div>
                            </div>
                            <span class="sov-value">${sov.toFixed(1)}%</span>
                        </div>
                    </td>
                    <td>${trendHtml}</td>
                </tr>
            `;
        }).join('');
    } catch (error) {
        console.error('Error cargando ranking:', error);
        tbody.innerHTML = `<tr><td colspan="4" class="empty-state">Error al cargar el ranking.</td></tr>`;
    }
}

async function loadTopPrompts() {
    const container = document.getElementById('top-prompts-list');
    if (!container) return;

    try {
        const res = await fetch(`${API_BASE}/api/top-prompts`);
        if (!res.ok) throw new Error('Error al obtener top prompts');
        const prompts = await res.json();

        if (!Array.isArray(prompts) || prompts.length === 0) {
            container.innerHTML = `
                <div class="empty-state" style="padding: 2rem 1.25rem;">
                    <h3>Sin prompts aún</h3>
                    <p>Agrega tu primera query para comenzar a analizar qué preguntas generan más menciones.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = prompts.map(p => {
            const freq = Number(p.frequency || 0);
            const avgRank = p.avg_rank && Number(p.avg_rank) > 0 ? `#${Number(p.avg_rank).toFixed(1)}` : '—';
            return `
                <div class="prompt-item">
                    <div class="prompt-item-icon">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                        </svg>
                    </div>
                    <div class="prompt-item-body">
                        <div class="prompt-item-text">"${escapeHtml(p.text || '')}"</div>
                        <div class="prompt-item-meta">
                            <span>Frecuencia: <strong>${freq}</strong></span>
                            <span>•</span>
                            <span>Rank prom.: <strong style="color: var(--emerald-dark);">${avgRank}</strong></span>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    } catch (error) {
        console.error('Error cargando prompts:', error);
        container.innerHTML = `<div class="empty-state">Error al cargar top prompts.</div>`;
    }
}

async function trackAll() {
    const confirmed = await confirmAction(
        'Ejecutar tracking masivo',
        '¿Deseas trackear todas las queries activas? Esto puede tardar varios minutos y consumir cuota de API.',
        'Iniciar Tracking'
    );
    if (!confirmed) return;

    const btn = document.getElementById('btn-track-all');
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Trackeando...</span>';

    try {
        const res = await fetch(`${API_BASE}/api/track-all`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error en tracking masivo');

        showToast(data.message || 'Tracking completado correctamente.', 'success', 5000);
        loadDashboard();
    } catch (error) {
        console.error('Error tracking all:', error);
        showToast(error.message || 'No se pudo completar el tracking masivo.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    }
}
