/**
 * Shared UI helpers for AI Tracker
 */

const API_BASE = window.location.origin;

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML;
}

function escapeAttr(text) {
    return escapeHtml(text).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatNumber(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return '0';
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return n.toLocaleString('es-ES');
}

function formatDate(dateVal, includeTime = false) {
    if (!dateVal) return '—';
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return '—';
    const opts = { day: '2-digit', month: 'short', year: 'numeric' };
    if (includeTime) {
        opts.hour = '2-digit';
        opts.minute = '2-digit';
    }
    return d.toLocaleDateString('es-ES', opts);
}

function formatBackendName(backend) {
    if (!backend) return 'Desconectado';
    const map = {
        supabase: 'Supabase',
        firestore: 'Firestore',
        firebase: 'Firestore',
        sqlite: 'SQLite'
    };
    return map[String(backend).toLowerCase()] || String(backend);
}

function showToast(message, type = 'info', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const body = document.createElement('div');
    body.className = 'toast-body';
    body.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Cerrar notificación');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => toast.remove());

    toast.appendChild(body);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    if (duration > 0) {
        setTimeout(() => {
            if (toast.parentNode) toast.remove();
        }, duration);
    }
}

function showModal(title, contentHtml, options = {}) {
    const existing = document.getElementById('app-modal-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'app-modal-overlay';
    overlay.className = 'modal-overlay';

    const sizeClass = options.small ? 'modal-sm' : '';
    const footerHtml = options.footerHtml ? `<div class="modal-footer">${options.footerHtml}</div>` : '';

    overlay.innerHTML = `
        <div class="modal-dialog ${sizeClass}" role="dialog" aria-modal="true">
            <div class="modal-header">
                <h3>${escapeHtml(title)}</h3>
                <button type="button" class="btn-icon" id="modal-close-btn" aria-label="Cerrar">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
            </div>
            <div class="modal-body">${contentHtml}</div>
            ${footerHtml}
        </div>
    `;

    document.body.appendChild(overlay);

    const close = () => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
    };
    const onKey = (e) => {
        if (e.key === 'Escape') close();
    };

    overlay.querySelector('#modal-close-btn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
    });
    document.addEventListener('keydown', onKey);

    return { overlay, close };
}

function confirmAction(title, message, confirmLabel = 'Confirmar', danger = false) {
    return new Promise((resolve) => {
        const confirmClass = danger ? 'btn-danger-solid' : 'btn-primary';
        const { overlay, close } = showModal(
            title,
            `<p style="color: var(--text-secondary); margin: 0;">${escapeHtml(message)}</p>`,
            {
                small: true,
                footerHtml: `
                    <button type="button" class="btn btn-secondary" id="confirm-cancel-btn">Cancelar</button>
                    <button type="button" class="btn ${confirmClass}" id="confirm-ok-btn">${escapeHtml(confirmLabel)}</button>
                `
            }
        );

        let settled = false;
        const done = (value) => {
            if (settled) return;
            settled = true;
            close();
            resolve(value);
        };

        overlay.querySelector('#confirm-cancel-btn').addEventListener('click', () => done(false));
        overlay.querySelector('#confirm-ok-btn').addEventListener('click', () => done(true));
        overlay.querySelector('#modal-close-btn').addEventListener('click', () => done(false));
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) done(false);
        });
    });
}

function isSafeUrl(url) {
    try {
        const parsed = new URL(url, window.location.origin);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

async function loadBackendBadge() {
    const dot = document.getElementById('backend-status-dot');
    const nameEl = document.getElementById('backend-status-name');
    if (!dot || !nameEl) return;

    try {
        const res = await fetch(`${API_BASE}/api/health`);
        if (!res.ok) throw new Error('Health check failed');
        const data = await res.json();
        const backend = data.backend || data.storage || data.database || 'sqlite';
        nameEl.textContent = formatBackendName(backend);
        dot.classList.remove('offline');
        dot.classList.add('online');
    } catch {
        nameEl.textContent = 'Sin conexión';
        dot.classList.remove('online');
        dot.classList.add('offline');
    }
}

function initSidebarDrawer() {
    const sidebar = document.getElementById('app-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    const openBtn = document.getElementById('sidebar-open-btn');
    const closeBtn = document.getElementById('sidebar-close-btn');

    if (!sidebar || !backdrop) return;

    const open = () => {
        sidebar.classList.add('open');
        backdrop.classList.add('open');
    };
    const close = () => {
        sidebar.classList.remove('open');
        backdrop.classList.remove('open');
    };

    if (openBtn) openBtn.addEventListener('click', open);
    if (closeBtn) closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);
}

document.addEventListener('DOMContentLoaded', () => {
    initSidebarDrawer();
    loadBackendBadge();
});
