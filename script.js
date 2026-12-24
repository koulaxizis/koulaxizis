// ========================================
// === PERFORMANCE & SECURITY INIT ===
// ========================================
document.addEventListener('DOMContentLoaded', () => {
    // Clean URL after hard refresh
    if (window.location.search.includes('nocache=')) {
        const cleanUrl = window.location.origin + window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
    }
});

// ========================================
// === THEME TOGGLE LOGIC ===
// ========================================
const themeToggle = document.getElementById('themeToggle');
const body = document.body;

function setTheme(theme, save) {
    if (theme === 'light') {
        body.classList.add('light-mode');
        document.documentElement.classList.add('light-mode');
        if (themeToggle) themeToggle.textContent = '🌙';
        if (save) localStorage.setItem('theme', 'light');
    } else {
        body.classList.remove('light-mode');
        document.documentElement.classList.remove('light-mode');
        if (themeToggle) themeToggle.textContent = '☀️';
        if (save) localStorage.setItem('theme', 'dark');
    }
    // Apply preference to meta theme-color for mobile browsers
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if(metaThemeColor) {
        metaThemeColor.setAttribute('content', theme === 'light' ? '#f4f4f9' : '#bb86fc');
    }
}

const savedTheme = localStorage.getItem('theme');
if (savedTheme === 'light') {
    setTheme('light');
} else {
    // Respect system preference initially if no saved preference
    if (!savedTheme && window.matchMedia('(prefers-color-scheme: light)').matches) {
        setTheme('light');
    } else {
        setTheme('dark');
    }
}

if (themeToggle) {
    themeToggle.addEventListener('click', () => {
        const isLight = body.classList.contains('light-mode');
        setTheme(isLight ? 'dark' : 'light', true); // stored only on a click (ePrivacy art. 5(3))
    });
}

// ========================================
// === UPDATES LOADING FROM JSON ===
// ========================================
const updatesContainer = document.getElementById('updates-container');
const loadMoreBtn = document.getElementById('loadMoreBtn');
const itemsPerPage = 5;
let allUpdates = [];
let visibleCount = itemsPerPage;
let allUniqueTags = [];
let currentFilter = 'all';
let filterBarBuilt = false;
// updates.json holds the newest 30 updates; older ones are in updates-archive.json
// (moved there by rotate-updates.js) and load only when the visitor asks for them.
let archiveLoaded = false;
let archiveLoading = false;

async function loadArchive() {
    if (archiveLoaded || archiveLoading) return;
    archiveLoading = true;
    try {
        const response = await fetch('/updates-archive.json', { cache: 'no-cache' });
        if (response.ok) {
            const data = await response.json();
            const seen = new Set(allUpdates.map(u => u.date + '|' + u.content));
            (data.updates || []).forEach(u => {
                if (!seen.has(u.date + '|' + u.content)) allUpdates.push(u);
            });
            allUpdates.sort((a, b) => new Date(b.date) - new Date(a.date));
        }
    } catch (error) {
        console.error('Σφάλμα φόρτωσης παλαιότερων updates:', error);
    }
    archiveLoaded = true;
    archiveLoading = false;
}

function showSkeletons() {
    if (!updatesContainer) return;
    updatesContainer.innerHTML = '';
    for (let i = 0; i < 3; i++) {
        const skeleton = document.createElement('div');
        skeleton.className = 'skeleton-card';
        skeleton.setAttribute('aria-hidden', 'true');
        skeleton.innerHTML = '<div class="skeleton-line date"></div><div class="skeleton-line content-1"></div><div class="skeleton-line content-2"></div><div class="skeleton-line tags"></div>';
        updatesContainer.appendChild(skeleton);
    }
}

async function loadUpdates() {
    if (!updatesContainer) return;
    showSkeletons();
    try {
        const updatesSidebar = document.querySelector('.updates-sidebar');
        if (updatesSidebar && visibleCount === itemsPerPage) {
            updatesSidebar.scrollTop = 0;
        }
        
        const timestamp = new Date().getTime();
        const response = await fetch('updates.json?t=' + timestamp, { cache: 'no-cache' });
        
        if (!response.ok) throw new Error('Δεν βρέθηκε το updates.json');
        const data = await response.json();
        allUpdates = data.updates || [];
        
        allUpdates.sort((a, b) => new Date(b.date) - new Date(a.date));
        
        const tagSet = new Set();
        allUpdates.forEach(update => {
            if (update.tags && Array.isArray(update.tags)) {
                update.tags.forEach(tag => tagSet.add(tag));
            }
        });
        allUniqueTags = Array.from(tagSet).sort();

        updatesContainer.innerHTML = '';
        visibleCount = itemsPerPage;
        
        buildTagsFilterBar();
        renderUpdates();
        updateButton();
        
    } catch (error) {
        console.error('Σφάλμα φόρτωσης updates:', error);
        if (updatesContainer) updatesContainer.innerHTML = '<p style="color: var(--secondary-text);">Δεν μπόρεσαν να φορτωθούν οι ενημερώσεις.</p>';
        if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    }
}

// ========================================
// === RELATIVE TIMESTAMPS ===
// ========================================
// Dates in updates.json are Athens time without an offset ("2026-11-22T20:10:00").
// Read them as Athens time, so visitors in other time zones never see a date in the future.
function parseAthensDate(isoDate) {
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(isoDate)) return new Date(isoDate);
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(isoDate);
    if (!m) return new Date(isoDate);
    const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    try {
        // Athens offset at that moment (EET +2 / EEST +3)
        const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
            .formatToParts(new Date(asUtc)).reduce((o, p) => (o[p.type] = p.value, o), {});
        const athensAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
        return new Date(asUtc - (athensAsUtc - asUtc));
    } catch (e) {
        return new Date(isoDate);
    }
}

function getRelativeTime(isoDate) {
    if (!isoDate) return '';
    const now = new Date();
    const then = isoDate instanceof Date ? isoDate : parseAthensDate(String(isoDate));
    const diffMs = Math.max(0, now - then);
    const diffSeconds = Math.floor(diffMs / 1000);
    const diffMinutes = Math.floor(diffSeconds / 60);
    const diffHours = Math.floor(diffMinutes / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffDays > 7) {
        const months = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μάι', 'Ιούν', 'Ιούλ', 'Αύγ', 'Σεπτ', 'Οκτ', 'Νοέμ', 'Δεκ'];
        const day = String(then.getDate()).padStart(2, '0');
        const month = months[then.getMonth()];
        const year = then.getFullYear();
        const hours = String(then.getHours()).padStart(2, '0');
        const mins = String(then.getMinutes()).padStart(2, '0');
        return day + ' ' + month + ' ' + year + ', ' + hours + ':' + mins;
    }

    if (diffSeconds < 60) return 'μόλις τώρα';
    if (diffMinutes < 60) return 'πριν από ' + diffMinutes + ' λεπτά';
    if (diffHours < 24) return 'πριν από ' + diffHours + ' ώρες' + (diffHours > 1 ? '' : '');
    if (diffDays === 1) return 'χθες';
    return 'πριν από ' + diffDays + ' μέρες';
}

// ========================================
// === MAKE LINKS CLICKABLE ===
// ========================================
function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function makeLinksClickable(text) {
    if (!text) return '';
    text = escapeHtml(text);
    // Text is already escaped, so stop a URL at an escaped quote or bracket.
    const urlRegex = /(?:https?:\/\/|www\.)(?:(?!&quot;|&#39;|&lt;|&gt;)\S)+/g;
    return text.replace(urlRegex, function(url) {
        let href = url;
        if (!url.match(/^https?:\/\//i)) href = 'http://' + url;
        // Show the address without "https://" so it is shorter on phones; the link itself is unchanged.
        const label = url.replace(/^https?:\/\//i, '');
        return `<a href="${href}" target="_blank" rel="noopener noreferrer" style="color: var(--accent-color); text-decoration: underline; font-weight: bold;">${label}</a>`;
    });
}

// ========================================
// === SEARCH LOGIC ===
// ========================================
const searchInput = document.getElementById('searchInput');
const searchClearBtn = document.getElementById('searchClearBtn');
let searchQuery = '';

if (searchInput) {
    searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim().toLowerCase();
        if (searchClearBtn) searchClearBtn.style.display = searchQuery ? 'flex' : 'none';
        applySearchAndFilter();
    });
}

if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
        searchQuery = '';
        searchInput.value = '';
        searchClearBtn.style.display = 'none';
        searchInput.focus();
        visibleCount = itemsPerPage;
        if (updatesContainer) updatesContainer.innerHTML = '';
        renderUpdates();
        updateButton();
    });
}

function applySearchAndFilter() {
    if (!updatesContainer) return;
    
    let filteredResults = allUpdates;
    
    if (currentFilter !== 'all') {
        filteredResults = filteredResults.filter(update => {
            if (!update.tags || !Array.isArray(update.tags)) return false;
            return update.tags.includes(currentFilter);
        });
    }
    
    if (searchQuery) {
        filteredResults = filteredResults.filter(update => {
            const contentText = (update.content || '').toLowerCase();
            const tagString = (update.tags || []).join(' ');
            return contentText.includes(searchQuery) || tagString.includes(searchQuery);
        });
    }
    
    updatesContainer.innerHTML = '';
    
    if (filteredResults.length === 0) {
        const msg = document.createElement('p');
        msg.className = 'no-results';
        msg.textContent = 'Δεν βρέθηκαν αποτελέσματα για "' + searchQuery + '"';
        updatesContainer.appendChild(msg);
        if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    } else {
        filteredResults.forEach(update => {
            updatesContainer.appendChild(createArticleElement(update));
        });
        if (loadMoreBtn) loadMoreBtn.style.display = 'none';
    }
}

// ========================================
// === FILTER LOGIC ===
// ========================================
function buildTagsFilterBar() {
    const bar = document.getElementById('tagsFilterBar');
    if (!bar || filterBarBuilt) return;
    
    while (bar.children.length > 2) bar.removeChild(bar.lastChild);
    
    allUniqueTags.forEach(tag => {
        const btn = document.createElement('button');
        btn.className = 'tag-filter-btn';
        btn.textContent = tag;
        btn.dataset.filter = tag;
        btn.setAttribute('aria-label', `Φιλτράρισμα με ετικέτα ${tag}`);
        btn.addEventListener('click', () => applyFilter(tag));
        bar.appendChild(btn);
    });
    
    const filterAllBtn = document.getElementById('filterAllBtn');
    if (filterAllBtn) filterAllBtn.addEventListener('click', () => applyFilter('all'));
    
    filterBarBuilt = true;
}

function applyFilter(tag) {
    currentFilter = tag;
    
    document.querySelectorAll('.tag-filter-btn').forEach(btn => {
        if (btn.dataset.filter === tag) btn.classList.add('active');
        else btn.classList.remove('active');
    });
    
    visibleCount = itemsPerPage;
    if (updatesContainer) updatesContainer.innerHTML = '';
    renderUpdates();
    updateButton();
}

// ========================================
// === CREATE ARTICLE ELEMENT ===
// ========================================
function createArticleElement(update) {
    const article = document.createElement('article');
    article.className = 'update h-entry';
    
    if (update.tags && Array.isArray(update.tags)) {
        article.dataset.tags = update.tags.join(',');
    }

    const contentText = update.content || '';
    const formattedContent = makeLinksClickable(contentText);

    let tagsHtml = '';
    if (update.tags && update.tags.length > 0) {
        tagsHtml = '<div class="update-tags">' + update.tags.map(tag => {
            const safeTag = escapeHtml(tag);
            return `<span class="tag-display" data-filter="${safeTag}" style="cursor: pointer;" aria-label="Φιλτράρισμα με ετικέτα ${safeTag}">${safeTag}</span>`;
        }).join('') + '</div>';
    }

    const relativeTime = getRelativeTime(update.parsedDate || update.date);
    article.innerHTML = `<time class="date dt-published" datetime="${escapeHtml(update.date || '')}">${relativeTime}</time>` +
        `<div class="content e-content"><p>${formattedContent}</p></div>` +
        `<div class="update-bottom-row">${tagsHtml}<button class="share-update-btn" aria-label="Κοινοποίηση ενημέρωσης" title="Κοινοποίηση"><svg class="icon" viewBox="0 0 448 512" aria-hidden="true"><use href="/assets/icons.svg?v=3.80#share-nodes"></use></svg></button></div>`;

    article.querySelectorAll('.tag-display').forEach(span => {
        span.addEventListener('click', (e) => {
            e.stopPropagation();
            applyFilter(span.getAttribute('data-filter'));
        });
    });

    const shareBtn = article.querySelector('.share-update-btn');
    shareBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const isDesktop = window.innerWidth > 900 || !('ontouchstart' in window);
        
        if (isDesktop) {
            try {
                await navigator.clipboard.writeText(update.content);
                shareBtn.innerHTML = '<svg class="icon" viewBox="0 0 448 512" aria-hidden="true"><use href="/assets/icons.svg?v=3.80#check"></use></svg>';
                shareBtn.classList.add('copied');
                setTimeout(() => { 
                    shareBtn.innerHTML = '<svg class="icon" viewBox="0 0 448 512" aria-hidden="true"><use href="/assets/icons.svg?v=3.80#share-nodes"></use></svg>'; 
                    shareBtn.classList.remove('copied'); 
                }, 2000);
            } catch (err) {
                alert('Αδυναμία αντιγραφής.');
            }
        } else {
            const shareData = { text: update.content };
            if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
                try {
                    await navigator.share(shareData);
                } catch (err) {
                    if (err.name !== 'AbortError') console.error('Share error:', err);
                }
            } else {
                try {
                    await navigator.clipboard.writeText(update.content);
                    shareBtn.innerHTML = '<svg class="icon" viewBox="0 0 448 512" aria-hidden="true"><use href="/assets/icons.svg?v=3.80#check"></use></svg>';
                    shareBtn.classList.add('copied');
                    setTimeout(() => { 
                        shareBtn.innerHTML = '<svg class="icon" viewBox="0 0 448 512" aria-hidden="true"><use href="/assets/icons.svg?v=3.80#share-nodes"></use></svg>'; 
                        shareBtn.classList.remove('copied'); 
                    }, 2000);
                } catch (err) {
                    alert('Αδυναμία αντιγραφής.');
                }
            }
        }
    });
    
    return article;
}

// ========================================
// === RENDER UPDATES ===
// ========================================
function renderUpdates() {
    if (!updatesContainer) return;
    
    let filteredUpdates = allUpdates;
    if (currentFilter !== 'all') {
        filteredUpdates = allUpdates.filter(update => {
            if (!update.tags || !Array.isArray(update.tags)) return false;
            return update.tags.includes(currentFilter);
        });
    }
    
    if (allUpdates.length === 0) {
        updatesContainer.innerHTML = '<p style="color: var(--secondary-text);">Δεν υπάρχουν ενημερώσεις ακόμη.</p>';
        return;
    }

    const updatesToShow = filteredUpdates.slice(0, visibleCount);
    const startIndex = Math.max(0, visibleCount - itemsPerPage);
    updatesToShow.slice(startIndex).forEach(update => {
        updatesContainer.appendChild(createArticleElement(update));
    });
}

function updateButton() {
    if (!loadMoreBtn) return;
    
    let filteredUpdates = allUpdates;
    if (currentFilter !== 'all') {
        filteredUpdates = allUpdates.filter(update => {
            if (!update.tags || !Array.isArray(update.tags)) return false;
            return update.tags.includes(currentFilter);
        });
    }
    
    if (visibleCount >= filteredUpdates.length) {
        if (archiveLoaded) {
            loadMoreBtn.style.display = 'none';
        } else {
            loadMoreBtn.style.display = 'block';
            loadMoreBtn.textContent = 'Παλαιότερες ενημερώσεις';
        }
    } else {
        loadMoreBtn.style.display = 'block';
        loadMoreBtn.textContent = `Προβολή προηγούμενων (${filteredUpdates.length - visibleCount} ακόμη)`;
    }
}

if (loadMoreBtn) {
    loadMoreBtn.addEventListener('click', async () => {
        const scrollPos = window.scrollY;
        if (!archiveLoaded && visibleCount >= allUpdates.length) {
            loadMoreBtn.disabled = true;
            await loadArchive();
            loadMoreBtn.disabled = false;
        }
        visibleCount += itemsPerPage;
        renderUpdates();
        updateButton();
        window.scrollTo(0, scrollPos);
    });
}

// Init loading on desktop/mobile index only
if (updatesContainer) loadUpdates();

// ========================================
// === 404 PAGE: LATEST UPDATE FETCH ===
// ========================================
const latestUpdateContainer = document.getElementById('latestUpdate');
if (latestUpdateContainer) {
    (async function() {
        const dateEl = document.getElementById('updateDate');
        const contentEl = document.getElementById('updateContent');
        
        try {
            const response = await fetch('/updates.json?t=' + new Date().getTime(), { cache: 'no-cache' });
            if (!response.ok) throw new Error('Not available');
            
            const data = await response.json();
            const items = (data.updates || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date));
            
            if (items.length > 0) {
                const firstItem = items[0];
                const pubDate = new Date(firstItem.date);
                
                if(dateEl) dateEl.textContent = pubDate.toLocaleDateString('el-GR', {
                    year: 'numeric', month: 'long', day: 'numeric'
                });
                
                if(contentEl) {
                    contentEl.textContent = firstItem.content.substring(0, 160) + (firstItem.content.length > 160 ? '...' : '');
                    contentEl.classList.remove('loading-msg');
                }
                latestUpdateContainer.classList.remove('loading');
            } else {
                if(dateEl) dateEl.textContent = '';
                if(contentEl) {
                    contentEl.textContent = 'Δεν υπάρχουν ενημερώσεις ακόμη.';
                    contentEl.classList.remove('loading-msg');
                }
                latestUpdateContainer.classList.remove('loading');
            }
        } catch (error) {
            if(dateEl) dateEl.textContent = '';
            if(contentEl) contentEl.innerHTML = '<span class="error-msg">Αδυναμία φόρτωσης της τελευταίας ενημέρωσης.</span>';
            if(latestUpdateContainer) latestUpdateContainer.classList.remove('loading');
        }
    })();
}

// ========================================
// === BACK TO TOP BUTTON ===
// ========================================
const backToTopBtn = document.getElementById("backToTop");
if (backToTopBtn) {
    window.addEventListener('scroll', function() {
        backToTopBtn.style.display = window.scrollY > 300 ? "block" : "none";
    });
    
    backToTopBtn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });
}

// ========================================
// === AVATAR HARD REFRESH ===
// ========================================
function setupAvatarRefresh() {
    const avatarImg = document.getElementById('avatarImg');
    if (!avatarImg) return;
    
    const newAvatar = avatarImg.cloneNode(true);
    avatarImg.parentNode.replaceChild(newAvatar, avatarImg);
    
    newAvatar.addEventListener('click', async () => {
        if ('caches' in window) {
            try {
                const names = await caches.keys();
                await Promise.all(names.map(n => caches.delete(n)));
            } catch (e) {}
        }
        
        if ('serviceWorker' in navigator) {
            try {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map(r => r.unregister()));
            } catch (e) {}
        }
        
        window.location.href = window.location.origin + window.location.pathname + '?nocache=' + new Date().getTime();
    });
}

document.addEventListener('DOMContentLoaded', setupAvatarRefresh);

// ========================================
// === PWA INSTALL BUTTON (FOOTER INTEGRATION) ===
// ========================================
(function() {
    let deferredPrompt = null;
    const installBtn = document.getElementById('pwa-install-btn-footer');
    const oldContainer = document.getElementById('pwa-install-container');
    
    if (!installBtn) return;
    
    if (oldContainer) oldContainer.style.display = 'none';
    
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        installBtn.style.display = 'inline-flex';
    });
    
    installBtn.addEventListener('click', async () => {
        if (!deferredPrompt) return;
        
        try {
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            console.log(`User response to install prompt: ${outcome}`);
            installBtn.style.display = 'none';
            deferredPrompt = null;
        } catch (err) {
            console.error('PWA install failed:', err);
        }
    });
    
    window.addEventListener('appinstalled', () => {
        console.log('PWA was installed');
        installBtn.style.display = 'none';
        deferredPrompt = null;
    });
})();

// ========================================
// === NAVIGATION HAMBURGER ===
// ========================================
const hamburgerBtn = document.querySelector('.hamburger-btn');
const mobileMenu = document.querySelector('.mobile-menu');

if (hamburgerBtn && mobileMenu) {
    mobileMenu.classList.remove('active');
    hamburgerBtn.setAttribute('aria-expanded', 'false');
    hamburgerBtn.textContent = '☰';
    
    hamburgerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = mobileMenu.classList.contains('active');
        
        if (isOpen) {
            mobileMenu.classList.remove('active');
            hamburgerBtn.textContent = '☰';
            hamburgerBtn.setAttribute('aria-expanded', 'false');
        } else {
            mobileMenu.classList.add('active');
            hamburgerBtn.textContent = '✕';
            hamburgerBtn.setAttribute('aria-expanded', 'true');
        }
    });
    
    document.addEventListener('click', (e) => {
        if (!mobileMenu.contains(e.target) && !hamburgerBtn.contains(e.target)) {
            if (mobileMenu.classList.contains('active')) {
                mobileMenu.classList.remove('active');
                hamburgerBtn.textContent = '☰';
                hamburgerBtn.setAttribute('aria-expanded', 'false');
            }
        }
    });
    
    mobileMenu.querySelectorAll('a').forEach(link => {
        link.addEventListener('click', () => {
            mobileMenu.classList.remove('active');
            hamburgerBtn.textContent = '☰';
            hamburgerBtn.setAttribute('aria-expanded', 'false');
        });
    });
}

// ========================================
// === FORCED SMOOTH SCROLL FALLBACK ===
// ========================================
document.addEventListener('DOMContentLoaded', () => {
    const allLinks = document.querySelectorAll('a[href^="#"]');
    
    allLinks.forEach(link => {
        link.addEventListener('click', function(e) {
            const targetId = this.getAttribute('href');
            if (!targetId || targetId === '#') return;
            
            const targetElement = document.getElementById(targetId.substring(1));
            
            if (targetElement) {
                e.preventDefault();
                
                try {
                    targetElement.scrollIntoView({ 
                        behavior: 'smooth', 
                        block: 'start' 
                    });
                    
                    history.pushState(null, null, targetId);
                } catch (err) {
                    console.error("Smooth scroll failed, using fallback", err);
                    const start = window.pageYOffset;
                    const end = targetElement.offsetTop;
                    const duration = 700;
                    let startTime = null;

                    function step(timestamp) {
                        if (!startTime) startTime = timestamp;
                        const progress = timestamp - startTime;
                        const percentage = Math.min(progress / duration, 1);
                        const ease = 1 - Math.pow(1 - percentage, 3);
                        window.scrollTo(0, start + (end - start) * ease);
                        
                        if (progress < duration) {
                            window.requestAnimationFrame(step);
                        } else {
                            history.pushState(null, null, targetId);
                        }
                    }
                    
                    window.requestAnimationFrame(step);
                }
            }
        });
    });
});

// ========================================
// === PROGRESSIVE ENHANCEMENT & FEATURES ===
// ========================================
document.addEventListener('DOMContentLoaded', () => {
    const features = {
        serviceWorker: 'serviceWorker' in navigator,
        pushNotification: 'PushManager' in window,
        shareAPI: 'share' in navigator,
        offline: navigator.onLine
    };
    console.table(features);
});
// ========================================
// === DOWNLOAD COUNTS (NULL JSFX, Noxpress, Soffitta) ===
// ========================================
// downloads.json is refreshed every day by .github/workflows/update-downloads.yml
// from the public GitHub Releases counters. Same-origin file, no third-party request.
// The numbers already written in index.html stay as they are if this fetch fails.
document.addEventListener('DOMContentLoaded', async () => {
    const items = document.querySelectorAll('[data-downloads]');
    if (!items.length) return;
    try {
        const response = await fetch('/downloads.json?t=' + Date.now(), { cache: 'no-cache' });
        if (!response.ok) return;
        const data = await response.json();
        if (!data || !data.projects) return;

        let dateText = '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(data.updated || '')) {
            const [y, m, d] = data.updated.split('-');
            dateText = '· ' + d + '/' + m + '/' + y;
        }

        items.forEach((item) => {
            const project = data.projects[item.dataset.downloads];
            if (!project || !Number.isFinite(project.downloads)) return;
            const numberEl = item.querySelector('.downloads-number');
            const dateEl = item.querySelector('.downloads-date');
            if (numberEl) numberEl.textContent = project.downloads.toLocaleString('el-GR');
            if (dateEl && dateText) dateEl.textContent = dateText;
        });
    } catch (error) {
        console.log('Download counts: keeping the numbers in the page', error);
    }
});

// Koulaxizis Apps card (APPS-DL): downloads.json "android" {manager, all, via},
// copied every day from the Koulaxizis Apps download counter. Each line stays
// hidden while its number is 0 or missing.
document.addEventListener('DOMContentLoaded', async () => {
    const lines = document.querySelectorAll('[data-android]');
    if (!lines.length) return;
    try {
        const response = await fetch('/downloads.json?t=' + Date.now(), { cache: 'no-cache' });
        if (!response.ok) return;
        const data = await response.json();
        const droid = data && data.android;
        if (!droid) return;
        lines.forEach((line) => {
            const n = droid[line.dataset.android];
            if (!Number.isFinite(n) || n <= 0) return;
            const numberEl = line.querySelector('.downloads-number');
            if (numberEl) numberEl.textContent = n.toLocaleString('el-GR');
            line.hidden = false;
        });
    } catch (error) {
        console.log('Android counts: not shown', error);
    }
});

// GitHub stars / forks / watchers (REPO-STATS): downloads.json "repos"
// {key: {stars, forks, watchers}}, copied every day by update-downloads.js.
// Card lines ([data-repo]) show each number only when it is above 0 and hide
// the whole line when none is. [data-repo-num="key.field"] elements in
// «Σύνδεσμοι» get the number as it is. The numbers in the page stay if the
// fetch fails.
document.addEventListener('DOMContentLoaded', async () => {
    const cards = document.querySelectorAll('[data-repo]');
    const nums = document.querySelectorAll('[data-repo-num]');
    if (!cards.length && !nums.length && !document.querySelector('[data-version], [data-oss-totals]')) return;
    const label = (el, n) => {
        if (el && el.dataset.one && el.dataset.many) el.textContent = n === 1 ? el.dataset.one : el.dataset.many;
    };
    try {
        const response = await fetch('/downloads.json?t=' + Date.now(), { cache: 'no-cache' });
        if (!response.ok) return;
        const data = await response.json();
        const repos = data && data.repos;
        if (!repos) return;
        cards.forEach((card) => {
            const repo = repos[card.dataset.repo];
            if (!repo) return;
            let any = false;
            card.querySelectorAll('[data-stat]').forEach((part) => {
                const n = repo[part.dataset.stat];
                const show = Number.isFinite(n) && n > 0;
                if (show) {
                    const numberEl = part.querySelector('.repo-number');
                    if (numberEl) numberEl.textContent = n.toLocaleString('el-GR');
                    label(part.querySelector('.repo-label'), n);
                    any = true;
                }
                part.hidden = !show;
            });
            card.hidden = !any;
        });
        // Latest version line on the project cards (OSS-VER): "Έκδοση X · πριν
        // από N μέρες" or "Ενημέρωση ..." when there is no version.
        document.querySelectorAll('[data-version]').forEach((line) => {
            const repo = repos[line.dataset.version];
            if (!repo || !/^\d{4}-\d{2}-\d{2}$/.test(repo.date || '')) return;
            const textEl = line.querySelector('.version-text');
            if (!textEl) return;
            const [y, m, d] = repo.date.split('-').map(Number);
            const now = new Date();
            const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(y, m - 1, d)) / 86400000);
            let when;
            if (days <= 0) when = 'σήμερα';
            else if (days === 1) when = 'χθες';
            else if (days <= 30) when = 'πριν από ' + days + ' μέρες';
            else when = String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
            textEl.textContent = repo.version ? 'Έκδοση ' + repo.version + ' · ' + when : 'Ενημέρωση ' + when;
        });

        // Totals above the Open source cards: downloads of the counted projects
        // and stars of the five project repositories.
        const totals = document.querySelector('[data-oss-totals]');
        if (totals) {
            const dl = Object.values(data.projects || {}).reduce((sum, p) => sum + (Number.isFinite(p.downloads) ? p.downloads : 0), 0);
            const stars = ['oros', 'nulljsfx', 'noxpress', 'waymark', 'soffitta'].reduce((sum, k) => sum + (repos[k] && Number.isFinite(repos[k].stars) ? repos[k].stars : 0), 0);
            const dlEl = totals.querySelector('.oss-downloads');
            const starsEl = totals.querySelector('.oss-stars');
            if (dlEl && dl > 0) dlEl.textContent = dl.toLocaleString('el-GR');
            if (starsEl) starsEl.textContent = stars.toLocaleString('el-GR');
        }

        nums.forEach((el) => {
            const [key, field] = el.dataset.repoNum.split('.');
            const n = repos[key] && repos[key][field];
            if (!Number.isFinite(n)) return;
            el.textContent = n.toLocaleString('el-GR');
            label(document.querySelector('[data-repo-label="' + el.dataset.repoNum + '"]'), n);
        });
    } catch (error) {
        console.log('Repo stats: keeping the numbers in the page', error);
    }
});

// ========================================
// === PWA SERVICE WORKER REGISTRATION ===
// ========================================
// Moved here from inline <script> tags so the CSP can use script-src 'self' without 'unsafe-inline'.
// Only pages with <body data-sw="on"> (index.html) register the service worker.
if (document.body && document.body.dataset.sw === 'on') {
    if ('serviceWorker' in navigator && 'caches' in window) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js', { scope: '/' })
                .then((registration) => {
                    console.log('✅ SW registered successfully:', registration.scope);
                    setInterval(() => {
                        registration.update().catch(console.error);
                    }, 3600000);
                })
                .catch((err) => {
                    console.warn('⚠️ SW registration failed (optional):', err.message);
                });

            navigator.serviceWorker.addEventListener('controllerchange', () => {
                console.log('🔄 Service Worker updated');
            });
        });
    } else {
        console.log('ℹ️ PWA features not supported by this browser');
        document.querySelectorAll('.btn-install-pwa, #pwa-install-container').forEach(btn => { btn.style.display = 'none'; });
    }
}

// ========================================
// === KEYBOARD FOCUS STYLES & FOOTER RELOAD ===
// ========================================
document.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') document.body.classList.add('keyboard-nav');
});
document.addEventListener('mousedown', () => document.body.classList.remove('keyboard-nav'));

const designerReload = document.getElementById('designerReload');
if (designerReload) {
    designerReload.addEventListener('click', (e) => {
        e.preventDefault();
        window.location.reload();
    });
}

// ========================================
// === PRESENTATION VIDEOS (one shared dialog) ===
// ========================================
// Cards with data-video open their self-hosted MP4 here. Without JS (or without <dialog>) the link opens the file itself.
(function () {
    const dlg = document.getElementById('vidDialog');
    const player = document.getElementById('vidPlayer');
    const title = document.getElementById('vidTitle');
    const closeBtn = document.getElementById('vidClose');
    if (!dlg || !player || typeof dlg.showModal !== 'function') return;
    let opener = null;
    document.querySelectorAll('a[data-video]').forEach((link) => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            opener = link;
            title.textContent = link.getAttribute('data-video-title') || 'Βίντεο';
            player.src = link.getAttribute('href');
            dlg.showModal();
            const p = player.play();
            if (p && p.catch) p.catch(() => { /* the visitor presses play */ });
        });
    });
    function stop() {
        player.pause();
        player.removeAttribute('src');
        player.load();
    }
    closeBtn.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => {
        stop();
        if (opener) opener.focus();
    });
})();
