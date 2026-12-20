'use strict';

// Connection page script — extracted from an inline <script> in index.html so
// the page's CSP can use `script-src 'self'` without 'unsafe-inline'. Loaded
// via <script src="connection.js"> from the same origin (file://), so
// contextIsolation/sandbox on the BrowserWindow still applies normally.

// The text comes from the main process (locales/*.json via strings.js) before init runs.
let STRINGS = {};

function detectLanguage() {
    return localStorage.getItem('lala_language') || navigator.language || 'en';
}

function t(key) {
    return STRINGS[key] ?? key;
}

const urlParams = new URLSearchParams(window.location.search);
// The app's message when a server failed to load; auto-connect stays off after one.
const loadError = urlParams.get('error');
const returnedFromError = loadError !== null;

const SAVED_KEY = 'lala_saved_servers';
const LEGACY_KEY = 'lala_recent_servers';
const MAX_SAVED = 10;

// Auto-connect retry delays (initial attempt + 2 retries on transient drops).
const AUTO_CONNECT_RETRY_DELAYS = [700, 1500];

const form = document.getElementById('connectForm');
const input = document.getElementById('urlInput');
const errorMsg = document.getElementById('errorMsg');
if (loadError) errorMsg.textContent = loadError;
const connectBtn = document.getElementById('connectBtn');
const serversSection = document.getElementById('serversSection');
const serverList = document.getElementById('serverList');
const autoConnectToggle = document.getElementById('autoConnectToggle');
const versionInfo = document.getElementById('versionInfo');
const mainLogo = document.getElementById('mainLogo');

// ─── Migration from lala_recent_servers ────────────────────
function migrateRecentServers() {
    if (localStorage.getItem(SAVED_KEY)) return;
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (!legacy) return;
    try {
        const urls = JSON.parse(legacy);
        if (!Array.isArray(urls) || urls.length === 0) return;
        const now = Date.now();
        const migrated = urls.map((url, i) => {
            let label;
            try { label = new URL(url).hostname; } catch { label = url; }
            return { url, label, lastConnected: now - i * 1000 };
        });
        localStorage.setItem(SAVED_KEY, JSON.stringify(migrated));
        localStorage.removeItem(LEGACY_KEY);
    } catch {}
}
migrateRecentServers();

// ─── Saved servers ────────────────────────────────────────
function getSavedServers() {
    try {
        const arr = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
        arr.sort((a, b) => b.lastConnected - a.lastConnected);
        return arr;
    } catch { return []; }
}

function saveServer(url) {
    const servers = getSavedServers();
    const idx = servers.findIndex(s => s.url === url);
    if (idx >= 0) {
        servers[idx].lastConnected = Date.now();
    } else {
        let label;
        try { label = new URL(url).hostname; } catch { label = url; }
        servers.push({ url, label, lastConnected: Date.now() });
    }
    servers.sort((a, b) => b.lastConnected - a.lastConnected);
    if (servers.length > MAX_SAVED) servers.length = MAX_SAVED;
    localStorage.setItem(SAVED_KEY, JSON.stringify(servers));
}

function removeServer(url) {
    const servers = getSavedServers().filter(s => s.url !== url);
    localStorage.setItem(SAVED_KEY, JSON.stringify(servers));
    renderServers();
}

function updateServerLabel(url, label) {
    const servers = getSavedServers();
    const server = servers.find(s => s.url === url);
    if (server) {
        server.label = label.trim() || server.label;
        localStorage.setItem(SAVED_KEY, JSON.stringify(servers));
    }
}

function serverInitial(server) {
    const source = (server.label || server.url || '?').trim();
    return source.charAt(0) || '?';
}

// ─── Health check (via IPC to bypass CORS) ─────────────
const pingCache = new Map(); // url → { ms: number|null, time: number }
const pingInFlight = new Map(); // url → Promise<number|null>
const PING_CACHE_TTL = 15000; // 15s

async function pingServer(url, useCache = false) {
    if (useCache) {
        const cached = pingCache.get(url);
        if (cached && Date.now() - cached.time < PING_CACHE_TTL) return cached.ms;
    }
    const existing = pingInFlight.get(url);
    if (existing) return existing;

    const promise = window.electronAPI.pingServer(url)
        .then((ms) => {
            pingCache.set(url, { ms, time: Date.now() });
            return ms;
        })
        .catch(() => {
            pingCache.set(url, { ms: null, time: Date.now() });
            return null;
        })
        .finally(() => {
            pingInFlight.delete(url);
        });
    pingInFlight.set(url, promise);
    return promise;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectTo(url) {
    connectBtn.disabled = true;
    connectBtn.textContent = t('connecting');
    mainLogo.classList.add('logo--connecting');
    errorMsg.textContent = '';

    const ping = await pingServer(url);
    if (ping === null) {
        errorMsg.textContent = t('connectionFailed');
        connectBtn.disabled = false;
        connectBtn.textContent = t('connect');
        mainLogo.classList.remove('logo--connecting');
        return;
    }

    saveServer(url);
    window.electronAPI.loadUrl(url);
}

let isEditingLabel = false;

function startEditLabel(url, labelEl) {
    const servers = getSavedServers();
    const server = servers.find(s => s.url === url);
    if (!server) return;

    isEditingLabel = true;
    const currentLabel = server.label;
    const editInput = document.createElement('input');
    editInput.type = 'text';
    editInput.className = 'server-card-label-edit';
    editInput.value = currentLabel;

    labelEl.replaceWith(editInput);
    editInput.focus();
    editInput.select();

    function commit() {
        const newLabel = editInput.value.trim() || currentLabel;
        updateServerLabel(url, newLabel);
        isEditingLabel = false;
        renderServers();
    }

    editInput.addEventListener('blur', commit);
    editInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); editInput.blur(); }
        if (e.key === 'Escape') { editInput.value = currentLabel; editInput.blur(); }
    });
}

function renderServers(options = {}) {
    const { skipPing = false } = options;
    const servers = getSavedServers();
    const divider = document.getElementById('addServerDivider');

    if (servers.length === 0) {
        serversSection.style.display = 'none';
        divider.style.display = 'none';
        autoConnectToggle.style.display = 'none';
        return;
    }

    serversSection.style.display = 'block';
    divider.style.display = 'flex';
    autoConnectToggle.style.display = 'flex';
    serverList.innerHTML = '';

    servers.forEach(server => {
        const card = document.createElement('div');
        card.className = 'server-card';

        const avatar = document.createElement('div');
        avatar.className = 'server-card-avatar';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.textContent = serverInitial(server);

        const info = document.createElement('div');
        info.className = 'server-card-info';

        const labelEl = document.createElement('div');
        labelEl.className = 'server-card-label';
        labelEl.textContent = server.label;

        const urlEl = document.createElement('div');
        urlEl.className = 'server-card-url';
        try {
            urlEl.textContent = new URL(server.url).host;
        } catch {
            urlEl.textContent = server.url;
        }

        info.appendChild(labelEl);
        info.appendChild(urlEl);

        // Status indicator (ping dot + latency)
        const status = document.createElement('div');
        status.className = 'server-card-status';
        const pingLabel = document.createElement('span');
        pingLabel.className = 'server-card-ping';
        const dot = document.createElement('div');
        dot.className = 'server-card-dot';
        status.appendChild(pingLabel);
        status.appendChild(dot);

        // Only ping cards when the connection screen is actually shown.
        if (!skipPing) {
            pingServer(server.url, true).then(ms => {
                if (ms !== null) {
                    dot.className = 'server-card-dot server-card-dot--online';
                    pingLabel.textContent = ms + ' ms';
                } else {
                    dot.className = 'server-card-dot server-card-dot--offline';
                }
            });
        }

        const actions = document.createElement('div');
        actions.className = 'server-card-actions';

        // Edit button (pencil icon)
        const editBtn = document.createElement('button');
        editBtn.className = 'server-card-btn';
        editBtn.type = 'button';
        editBtn.innerHTML = '&#9998;';
        editBtn.title = t('editLabel');
        editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            startEditLabel(server.url, labelEl);
        });

        // Remove button
        const removeBtn = document.createElement('button');
        removeBtn.className = 'server-card-btn server-card-btn--danger';
        removeBtn.type = 'button';
        removeBtn.textContent = '×';
        removeBtn.title = t('remove');
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            removeServer(server.url);
        });

        actions.appendChild(editBtn);
        actions.appendChild(removeBtn);

        card.appendChild(avatar);
        card.appendChild(info);
        card.appendChild(status);
        card.appendChild(actions);
        card.addEventListener('click', () => {
            if (isEditingLabel) return;
            input.value = server.url;
            connectTo(server.url);
        });
        serverList.appendChild(card);
    });
}

// ─── Form submit ────────────────────────────────────────────
form.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = input.value.trim();
    if (!url) return;
    connectTo(url);
});

// ─── Error handling ─────────────────────────────────────────
if (window.electronAPI?.onLoadUrlError) {
    window.electronAPI.onLoadUrlError((error) => {
        if (autoConnecting) {
            autoConnecting = false;
            document.getElementById('splashScreen').style.display = 'none';
            document.getElementById('mainContainer').style.display = '';
            renderServers();
        }
        errorMsg.textContent = error.message || t('connectionFailed');
        connectBtn.disabled = false;
        connectBtn.textContent = t('connect');
        mainLogo.classList.remove('logo--connecting');
    });
}

// ─── Auto-connect ────────────────────────────────────────────
let autoConnecting = false;
let autoConnectCancelled = false;
const AUTO_CONNECT_KEY = 'lala_no_auto_connect';

// Renders a translated status template with {{host}}, {{attempt}}, {{total}} via DOM
// construction instead of innerHTML so host is never interpreted as HTML.
function renderSplashTemplate(key, vars) {
    const el = document.getElementById('splashStatus');
    el.textContent = '';
    let template = t(key);
    for (const [name, value] of Object.entries(vars)) {
        if (name !== 'host') template = template.replace(`{{${name}}}`, String(value));
    }
    const PLACEHOLDER = '{{host}}';
    const idx = template.indexOf(PLACEHOLDER);
    if (idx === -1) {
        el.textContent = template;
        return;
    }
    el.appendChild(document.createTextNode(template.slice(0, idx)));
    const strong = document.createElement('strong');
    strong.textContent = vars.host;
    el.appendChild(strong);
    el.appendChild(document.createTextNode(template.slice(idx + PLACEHOLDER.length)));
}

function showConnectionScreen(message) {
    autoConnecting = false;
    document.getElementById('splashScreen').style.display = 'none';
    document.getElementById('mainContainer').style.display = '';
    if (message) errorMsg.textContent = message;
    renderServers();
}

async function showAutoConnect(url) {
    autoConnecting = true;
    autoConnectCancelled = false;
    const host = (() => { try { return new URL(url).host; } catch { return url.replace(/[<>&"']/g, ''); } })();
    const totalAttempts = AUTO_CONNECT_RETRY_DELAYS.length + 1;

    document.getElementById('mainContainer').style.display = 'none';
    const splash = document.getElementById('splashScreen');
    splash.style.display = 'flex';
    const cancelBtn = document.getElementById('splashCancelBtn');
    cancelBtn.textContent = t('cancel');
    cancelBtn.onclick = () => {
        autoConnectCancelled = true;
        showConnectionScreen();
    };

    for (let attempt = 1; attempt <= totalAttempts; attempt++) {
        if (attempt === 1) {
            renderSplashTemplate('connectingTo', { host });
        } else {
            renderSplashTemplate('retrying', { host, attempt, total: totalAttempts });
        }

        const ping = await pingServer(url);
        if (autoConnectCancelled) return;
        if (ping !== null) {
            saveServer(url);
            connectBtn.disabled = true;
            window.electronAPI.loadUrl(url);
            return;
        }

        if (attempt < totalAttempts) {
            await sleep(AUTO_CONNECT_RETRY_DELAYS[attempt - 1]);
            if (autoConnectCancelled) return;
        }
    }

    showConnectionScreen(t('connectionFailed'));
}

// ─── Apply translations ──────────────────────────────────────
function applyTranslations() {
    document.getElementById('subtitleText').textContent = t('subtitle');
    connectBtn.textContent = t('connect');
    document.getElementById('serversHeader').textContent = t('savedServers');
    document.getElementById('addServerDividerText').textContent = t('addNewServer');
    document.getElementById('noAutoConnectLabel').textContent = t('noAutoConnect');
}

// ─── Init ───────────────────────────────────────────────────
async function init() {
    const { lang, strings } = await window.electronAPI.getStrings(detectLanguage());
    STRINGS = strings;
    document.documentElement.lang = lang;

    applyTranslations();

    // Auto-connect toggle
    const noAutoCheckbox = document.getElementById('noAutoConnectCheckbox');
    noAutoCheckbox.checked = localStorage.getItem(AUTO_CONNECT_KEY) === 'true';
    noAutoCheckbox.addEventListener('change', () => {
        if (noAutoCheckbox.checked) {
            localStorage.setItem(AUTO_CONNECT_KEY, 'true');
        } else {
            localStorage.removeItem(AUTO_CONNECT_KEY);
        }
    });

    // Auto-connect to last server unless disabled. Skip card pings while auto-connecting
    // so only a single /api/health request runs on startup.
    const saved = getSavedServers();
    const noAutoConnect = localStorage.getItem(AUTO_CONNECT_KEY) === 'true';
    if (returnedFromError) {
        document.getElementById('mainContainer').style.display = '';
        renderServers();
    } else if (saved.length > 0 && !noAutoConnect) {
        renderServers({ skipPing: true });
        showAutoConnect(saved[0].url);
    } else {
        document.getElementById('mainContainer').style.display = '';
        renderServers();
    }
}

init();

// Show version
if (window.electronAPI?.getAppInfo) {
    window.electronAPI.getAppInfo().then(info => {
        versionInfo.textContent = `v${info.version} · ${info.platform}`;
    });
}
