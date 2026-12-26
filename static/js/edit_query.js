/**
 * Create / Edit Query Configuration logic
 */

const IS_CREATE_MODE = !queryId || queryId === 'new' || queryId === '0';

let keywords = [];
let competitors = [];
let selectedModels = [];
let availableModels = [];
let promptsByLang = { 'Español': '' };
let activeLang = 'Español';

document.addEventListener('DOMContentLoaded', async () => {
    const titleEl = document.getElementById('page-title');
    const breadcrumbEl = document.getElementById('breadcrumb-mode');

    if (IS_CREATE_MODE) {
        titleEl.textContent = 'Create Query Configuration';
        breadcrumbEl.textContent = 'Crear';
        document.title = 'Crear Query — AI Tracker';
    } else {
        titleEl.textContent = 'Edit Query Configuration';
        breadcrumbEl.textContent = 'Editar';
        document.title = 'Editar Query — AI Tracker';
    }

    bindEvents();
    renderPromptTabs();
    await loadModels();

    if (!IS_CREATE_MODE) {
        await loadExistingQuery(queryId);
    }
});

function bindEvents() {
    document.getElementById('btn-add-keyword')?.addEventListener('click', addKeyword);
    document.getElementById('keyword-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addKeyword();
        }
    });

    document.getElementById('btn-add-competitor')?.addEventListener('click', addCompetitor);
    document.getElementById('competitor-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addCompetitor();
        }
    });

    document.getElementById('prompt-text')?.addEventListener('input', (e) => {
        promptsByLang[activeLang] = e.target.value;
    });

    document.getElementById('btn-insert-keyword')?.addEventListener('click', insertKeywordPlaceholder);
    document.getElementById('btn-add-lang')?.addEventListener('click', addLanguageTab);
    document.getElementById('btn-cancel')?.addEventListener('click', handleCancel);
    document.getElementById('query-form')?.addEventListener('submit', handleSubmit);
}

async function loadModels() {
    try {
        const res = await fetch(`${API_BASE}/api/models`);
        if (!res.ok) throw new Error('Error al cargar modelos');
        availableModels = await res.json();
        renderModels();
    } catch (error) {
        console.error('Error cargando modelos:', error);
        document.getElementById('models-container').innerHTML =
            '<div class="empty-state" style="grid-column: 1 / -1;">No se pudieron cargar los modelos disponibles.</div>';
    }
}

async function loadExistingQuery(id) {
    try {
        const res = await fetch(`${API_BASE}/api/queries/${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error('Query no encontrada');
        const query = await res.json();

        document.getElementById('query-name').value = query.name || '';
        keywords = Array.isArray(query.keywords) ? [...query.keywords] : [];
        competitors = Array.isArray(query.competitors) ? [...query.competitors] : [];
        selectedModels = Array.isArray(query.models) ? [...query.models] : [];

        const existingPrompts = query.prompts && typeof query.prompts === 'object' ? query.prompts : {};
        const langs = Object.keys(existingPrompts);
        if (langs.length > 0) {
            promptsByLang = { ...existingPrompts };
            activeLang = langs[0];
        } else {
            promptsByLang = { 'Español': '' };
            activeLang = 'Español';
        }

        renderKeywords();
        renderCompetitors();
        renderPromptTabs();
        renderModels();
    } catch (error) {
        console.error('Error cargando query:', error);
        showToast('No se pudo cargar la query existente.', 'error');
    }
}

/* Keywords & Competitors Chips */
function addKeyword() {
    const input = document.getElementById('keyword-input');
    const val = input.value.trim();
    if (!val) return;
    if (!keywords.includes(val)) {
        keywords.push(val);
        renderKeywords();
    }
    input.value = '';
    input.focus();
}

function renderKeywords() {
    const container = document.getElementById('keywords-container');
    container.innerHTML = '';
    keywords.forEach(kw => {
        const chip = document.createElement('span');
        chip.className = 'chip chip-keyword';
        chip.innerHTML = `<span>${escapeHtml(kw)}</span><button type="button" class="chip-remove" aria-label="Eliminar">×</button>`;
        chip.querySelector('.chip-remove').addEventListener('click', () => {
            keywords = keywords.filter(k => k !== kw);
            renderKeywords();
        });
        container.appendChild(chip);
    });
}

function addCompetitor() {
    const input = document.getElementById('competitor-input');
    const val = input.value.trim();
    if (!val) return;
    if (!competitors.includes(val)) {
        competitors.push(val);
        renderCompetitors();
    }
    input.value = '';
    input.focus();
}

function renderCompetitors() {
    const container = document.getElementById('competitors-container');
    container.innerHTML = '';
    competitors.forEach(comp => {
        const chip = document.createElement('span');
        chip.className = 'chip chip-competitor';
        chip.innerHTML = `<span>${escapeHtml(comp)}</span><button type="button" class="chip-remove" aria-label="Eliminar">×</button>`;
        chip.querySelector('.chip-remove').addEventListener('click', () => {
            competitors = competitors.filter(c => c !== comp);
            renderCompetitors();
        });
        container.appendChild(chip);
    });
}

/* Multi-language Prompts */
function renderPromptTabs() {
    const tabsEl = document.getElementById('prompt-tabs');
    const textarea = document.getElementById('prompt-text');
    const label = document.getElementById('prompt-textarea-label');

    const langs = Object.keys(promptsByLang);
    if (!langs.includes(activeLang)) activeLang = langs[0] || 'Español';

    tabsEl.innerHTML = '';
    langs.forEach(lang => {
        const tab = document.createElement('div');
        tab.className = `prompt-tab ${lang === activeLang ? 'active' : ''}`;
        tab.innerHTML = `<span>${escapeHtml(lang)}</span>`;

        if (langs.length > 1) {
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'prompt-tab-remove';
            rm.textContent = '×';
            rm.title = `Eliminar idioma ${lang}`;
            rm.addEventListener('click', (e) => {
                e.stopPropagation();
                delete promptsByLang[lang];
                if (activeLang === lang) {
                    activeLang = Object.keys(promptsByLang)[0] || 'Español';
                }
                renderPromptTabs();
            });
            tab.appendChild(rm);
        }

        tab.addEventListener('click', () => {
            promptsByLang[activeLang] = textarea.value;
            activeLang = lang;
            renderPromptTabs();
        });
        tabsEl.appendChild(tab);
    });

    label.textContent = `Prompt — ${activeLang} *`;
    textarea.value = promptsByLang[activeLang] || '';
}

function addLanguageTab() {
    const select = document.getElementById('new-lang-select');
    const lang = select.value;
    if (!lang) return;
    if (!(lang in promptsByLang)) {
        promptsByLang[lang] = '';
    }
    activeLang = lang;
    select.value = '';
    renderPromptTabs();
    document.getElementById('prompt-text')?.focus();
}

function insertKeywordPlaceholder() {
    const textarea = document.getElementById('prompt-text');
    if (!textarea) return;
    const token = '{keyword}';
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    textarea.value = textarea.value.slice(0, start) + token + textarea.value.slice(end);
    textarea.focus();
    const pos = start + token.length;
    textarea.setSelectionRange(pos, pos);
    promptsByLang[activeLang] = textarea.value;
}

/* AI Models Grid */
function renderModels() {
    const container = document.getElementById('models-container');
    if (!Array.isArray(availableModels) || availableModels.length === 0) {
        container.innerHTML = '<div class="empty-state" style="grid-column: 1 / -1;">No hay modelos disponibles.</div>';
        return;
    }

    container.innerHTML = '';
    availableModels.forEach(model => {
        const isChecked = selectedModels.includes(model.id);
        const card = document.createElement('label');
        card.className = `model-card ${isChecked ? 'selected' : ''}`;

        const hasConfiguredField = typeof model.configured === 'boolean';
        const statusBadge = hasConfiguredField
            ? (model.configured
                ? '<span class="badge badge-emerald">API OK</span>'
                : '<span class="badge badge-rose">Sin API Key</span>')
            : '';

        card.innerHTML = `
            <input type="checkbox" ${isChecked ? 'checked' : ''} value="${escapeAttr(model.id)}">
            <div class="model-card-body">
                <div class="model-card-name">${escapeHtml(model.name || model.id)}</div>
                <div class="model-card-id">${escapeHtml(model.id)}</div>
                <div class="model-card-badges">
                    ${model.provider ? `<span class="badge badge-slate">${escapeHtml(model.provider)}</span>` : ''}
                    ${statusBadge}
                </div>
            </div>
        `;

        const checkbox = card.querySelector('input[type="checkbox"]');
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) {
                if (!selectedModels.includes(model.id)) selectedModels.push(model.id);
                card.classList.add('selected');
            } else {
                selectedModels = selectedModels.filter(m => m !== model.id);
                card.classList.remove('selected');
            }
        });

        container.appendChild(card);
    });
}

/* Submit & Cancel */
async function handleSubmit(e) {
    e.preventDefault();

    const name = document.getElementById('query-name').value.trim();
    promptsByLang[activeLang] = document.getElementById('prompt-text').value;

    const cleanedPrompts = {};
    Object.entries(promptsByLang).forEach(([lang, text]) => {
        const trimmed = String(text || '').trim();
        if (trimmed) cleanedPrompts[lang] = trimmed;
    });

    if (!name) {
        showToast('Ingresa un nombre para la query.', 'warning');
        document.getElementById('query-name').focus();
        return;
    }
    if (keywords.length === 0) {
        showToast('Agrega al menos una keyword o marca.', 'warning');
        document.getElementById('keyword-input').focus();
        return;
    }
    if (Object.keys(cleanedPrompts).length === 0) {
        showToast('Ingresa al menos una pregunta o plantilla de prompt.', 'warning');
        document.getElementById('prompt-text').focus();
        return;
    }
    if (selectedModels.length === 0) {
        showToast('Selecciona al menos un modelo de IA.', 'warning');
        return;
    }

    const payload = {
        name,
        keywords,
        competitors,
        prompts: cleanedPrompts,
        models: selectedModels
    };

    const saveBtn = document.getElementById('btn-save');
    const original = saveBtn.innerHTML;
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<span class="spinner"></span><span>Guardando...</span>';

    try {
        const url = IS_CREATE_MODE
            ? `${API_BASE}/api/queries`
            : `${API_BASE}/api/queries/${encodeURIComponent(queryId)}`;
        const method = IS_CREATE_MODE ? 'POST' : 'PUT';

        const res = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error al guardar query');

        showToast(IS_CREATE_MODE ? 'Query creada correctamente.' : 'Query actualizada correctamente.', 'success');
        setTimeout(() => {
            window.location.href = '/queries';
        }, 350);
    } catch (error) {
        console.error('Error saving query:', error);
        showToast(error.message || 'No se pudo guardar la query.', 'error');
        saveBtn.disabled = false;
        saveBtn.innerHTML = original;
    }
}

async function handleCancel() {
    const confirmed = await confirmAction(
        'Descartar cambios',
        '¿Deseas volver a Queries y descartar los cambios no guardados?',
        'Salir',
        true
    );
    if (confirmed) window.location.href = '/queries';
}
