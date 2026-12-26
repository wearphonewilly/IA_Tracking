/**
 * Settings page — Backend & AI Providers status
 */

const DEFAULT_PROVIDERS = [
    { key: 'groq', name: 'Groq', env: 'GROQ_API_KEY', desc: 'Llama 4 Maverick/Scout, Qwen 3, GPT-OSS 120B' },
    { key: 'google', name: 'Google Gemini', env: 'GOOGLE_API_KEY', desc: 'Gemini 2.0 Flash' },
    { key: 'openrouter', name: 'OpenRouter', env: 'OPEN_ROUTER_KEY', desc: 'DeepSeek Chat, GPT 5.2 (via OpenRouter)' },
    { key: 'openai', name: 'OpenAI', env: 'OPENAI_API_KEY', desc: 'GPT 5.2' },
    { key: 'perplexity', name: 'Perplexity', env: 'PERPLEXITY_API_KEY', desc: 'Sonar Pro, Sonar Reasoning Pro' }
];

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btn-refresh-settings')?.addEventListener('click', () => {
        loadSettingsStatus();
        loadBackendBadge();
    });
    loadSettingsStatus();
});

async function loadSettingsStatus() {
    const dbBadge = document.getElementById('settings-db-badge');
    const dbBody = document.getElementById('settings-db-body');
    const providersGrid = document.getElementById('providers-grid');

    try {
        const [healthRes, statusRes] = await Promise.allSettled([
            fetch(`${API_BASE}/api/health`),
            fetch(`${API_BASE}/api/settings/status`)
        ]);

        let healthData = {};
        if (healthRes.status === 'fulfilled' && healthRes.value.ok) {
            healthData = await healthRes.value.json();
        }

        let statusData = {};
        if (statusRes.status === 'fulfilled' && statusRes.value.ok) {
            statusData = await statusRes.value.json();
        }

        // Database card
        const backend = statusData.backend || statusData.storage || healthData.backend || healthData.storage || 'sqlite';
        const backendLabel = formatBackendName(backend);
        const isOnline = healthData.status ? String(healthData.status).toLowerCase() === 'ok' || String(healthData.status).toLowerCase() === 'healthy' : Boolean(backend);

        dbBadge.className = `badge ${isOnline ? 'badge-emerald' : 'badge-rose'}`;
        dbBadge.textContent = isOnline ? `${backendLabel} activo` : 'Sin conexión';

        const descriptions = {
            supabase: 'PostgreSQL gestionado en la nube mediante Supabase. Ideal para producción y despliegue en Vercel.',
            firestore: 'Base de datos NoSQL en Firebase Firestore. Conectado mediante cuenta de servicio.',
            sqlite: 'Base de datos local en archivo SQLite (dashboard.db). Recomendada para pruebas locales o sin credenciales en la nube.'
        };
        const desc = descriptions[String(backend).toLowerCase()] || 'Almacenamiento configurado por el servidor.';

        dbBody.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 0.9rem;">
                    <div class="stat-icon-wrapper ${String(backend).toLowerCase() === 'supabase' ? 'emerald' : String(backend).toLowerCase() === 'firestore' ? 'amber' : 'blue'}">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <ellipse cx="12" cy="5" rx="9" ry="3"/>
                            <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/>
                            <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
                        </svg>
                    </div>
                    <div>
                        <div style="font-size: 1.05rem; font-weight: 700; color: var(--text);">${escapeHtml(backendLabel)}</div>
                        <div style="font-size: 0.85rem; color: var(--text-secondary); margin-top: 0.15rem;">${escapeHtml(desc)}</div>
                    </div>
                </div>
                ${healthData.timestamp ? `<span class="badge badge-slate">Check: ${escapeHtml(formatDate(healthData.timestamp, true))}</span>` : ''}
            </div>
        `;

        // Providers grid
        const apiProviders = statusData.providers || {};
        providersGrid.innerHTML = DEFAULT_PROVIDERS.map(p => {
            let configured = false;
            if (Array.isArray(apiProviders)) {
                const found = apiProviders.find(item => String(item.id || item.name || '').toLowerCase() === p.key);
                configured = Boolean(found && found.configured);
            } else if (apiProviders && typeof apiProviders === 'object') {
                const val = apiProviders[p.key];
                configured = typeof val === 'boolean' ? val : Boolean(val && val.configured);
            }

            return `
                <div class="provider-card">
                    <div class="provider-card-top">
                        <span class="provider-name">${escapeHtml(p.name)}</span>
                        <span class="badge ${configured ? 'badge-emerald' : 'badge-rose'}">
                            ${configured ? 'Configurado' : 'Faltante'}
                        </span>
                    </div>
                    <div style="font-size: 0.8rem; color: var(--text-secondary);">${escapeHtml(p.desc)}</div>
                    <div>
                        <span class="provider-env">${escapeHtml(p.env)}</span>
                    </div>
                </div>
            `;
        }).join('');
    } catch (error) {
        console.error('Error cargando settings:', error);
        dbBadge.className = 'badge badge-rose';
        dbBadge.textContent = 'Error';
        dbBody.innerHTML = '<p style="color: var(--rose-dark); margin: 0;">No se pudo consultar el estado del servidor.</p>';
        showToast('Error al verificar el estado de configuración.', 'error');
    }
}
