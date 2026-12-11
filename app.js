// =========================================================================
// المنصة التعليمية الافتراضية - الصف العاشر (app.js - الإصدار v15)
// متوافق 100% مع Google Apps Script (Code.gs) بدون أي تعديل على السيرفر
// هوية بصرية جديدة + وضع ليلي + Spotlight Pill + بحث فوري + تنبيهات + PWA
// =========================================================================

const APP_VERSION = "17";
const MAX_DEVICE_SWITCHES = 3;
const WEEK_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
const BREAK_1_TIME = "09:30 - 09:45";
const BREAK_2_TIME = "11:15 - 11:30";
const DEFAULT_CLOUD_URL = "https://script.google.com/macros/s/AKfycbzoOp5PCZdUxl8shKoJm5oGak7bhc8wwmPr1gGItWw_UaBfZfVKNUCgtMlTX0OWJX1EYA/exec";
// ضع رابط Cloudflare Worker هنا بعد النشر (أو من لوحة المدير) — وعند فراغه أو تعذره تعمل المنصة تلقائياً على Code.gs
const DEFAULT_WORKER_URL = "https://edu-platform-proxy.munafjamoll121.workers.dev";
// المفتاح العام لـ VAPID (اختياري هنا؛ يتم جلبه تلقائياً من مسار /push/vapid-public-key في الـ Worker)
const DEFAULT_VAPID_PUBLIC_KEY = "";
const CUSTOM_LOGO_URL = "";

let deferredPwaPrompt = null;
let isSyncingNow = false;
let isScheduleEditorDirty = false;
let lookupDebounceTimer = null;
let swRegRef = null;
let swReloading = false;
const dirtyLinkInputs = new Set();

// تنظيف أي بيانات حساسة قديمة
["g10_admin_pin", "g10_admin_device_id", "g10_teachers_v9", "g10_hosts_v10", "g10_students_v9", "g10_logs_v9"].forEach(k => {
    try { localStorage.removeItem(k); } catch (e) {}
});

// =========================================================================
// 1. أدوات الحماية (XSS + URL) والتاريخ والوقت النسبي
// =========================================================================
function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sanitizeUrl(url) {
    const clean = String(url || "").trim();
    if (!clean) return "";
    return /^https?:\/\//i.test(clean) ? clean : "";
}

function safeKey(str) {
    return String(str || "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60);
}

function formatLocalDateISO(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function getTodayISO(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return formatLocalDateISO(d);
}

function isWeekendISO(isoDate) {
    if (!isoDate) return false;
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return false;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    const day = d.getDay();
    return day === 5 || day === 6;
}

function getLastSchoolDayISO() {
    const d = new Date();
    const day = d.getDay();
    if (day === 5) d.setDate(d.getDate() - 1);
    else if (day === 6) d.setDate(d.getDate() - 2);
    return formatLocalDateISO(d);
}

function getArabicDayNameFromISO(isoDate) {
    if (!isoDate) return "";
    const names = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
    const parts = String(isoDate).split('-');
    if (parts.length !== 3) return "";
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return names[d.getDay()] || "";
}

function formatArabicRelativeTime(ts, fallback = "الآن") {
    if (!ts || isNaN(ts)) return fallback;
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return "الآن";
    const mins = Math.floor(diffSec / 60);
    if (mins === 1) return "منذ دقيقة";
    if (mins === 2) return "منذ دقيقتين";
    if (mins < 11) return `منذ ${mins} دقائق`;
    if (mins < 60) return `منذ ${mins} دقيقة`;
    const hrs = Math.floor(mins / 60);
    if (hrs === 1) return "منذ ساعة";
    if (hrs === 2) return "منذ ساعتين";
    if (hrs < 11) return `منذ ${hrs} ساعات`;
    if (hrs < 24) return `منذ ${hrs} ساعة`;
    const days = Math.floor(hrs / 24);
    if (days === 1) return "منذ يوم";
    if (days === 2) return "منذ يومين";
    if (days < 11) return `منذ ${days} أيام`;
    return new Date(ts).toLocaleDateString('ar-SY', { month: 'short', day: 'numeric' });
}

function normalizeSecretText(str) {
    if (!str) return "";
    return String(str)
        .trim()
        .replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
        .replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
        .toUpperCase();
}

function normalizeArabicName(str) {
    if (!str) return "";
    return String(str).trim().replace(/\s+/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
}

function isAlaaSpecialTeacher(name) {
    const norm = normalizeArabicName(name);
    return norm.includes('الاء') && (norm.includes('موال') || norm.includes('سلمان'));
}

function safeParseJSON(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}

function safeSetLocal(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

// =========================================================================
// 2. الوضع الليلي، نظام Toast، ونوافذ Input / Confirm (بديل alert/prompt)
// =========================================================================
function applyDarkMode(isDark) {
    document.documentElement.classList.toggle('dark', Boolean(isDark));
    const icon = document.getElementById('dark-mode-icon');
    if (icon) icon.innerText = isDark ? 'light_mode' : 'dark_mode';
}

function toggleDarkMode() {
    const next = !document.documentElement.classList.contains('dark');
    applyDarkMode(next);
    safeSetLocal('g10_dark_mode', next);
    showToast(next ? 'تم تفعيل الوضع الليلي 🌙' : 'تم التبديل للوضع النهاري ☀️', 'info');
}

function showToast(msg, type = 'success') {
    const c = document.getElementById('toast-container');
    if (!c) return;
    const styles = {
        success: 'bg-lms-navy text-emerald-300 border border-emerald-400/40',
        error: 'bg-rose-700 text-white border border-rose-400/50',
        warning: 'bg-amber-600 text-white border border-amber-300/50',
        info: 'bg-lms-primary text-indigo-50 border border-indigo-300/40'
    };
    const d = document.createElement('div');
    d.className = `${styles[type] || styles.success} px-4 py-3 rounded-2xl shadow-xl text-xs font-extrabold pointer-events-auto transition-opacity duration-300 text-center leading-relaxed`;
    d.innerText = String(msg || '');
    c.appendChild(d);
    setTimeout(() => {
        d.style.opacity = '0';
        setTimeout(() => d.remove(), 320);
    }, 3400);
}

let activeInputCallback = null;
function openInputModal({ title = "إدخال", subtitle = "", defaultValue = "", placeholder = "", type = "text", dir = "rtl", options = null, onConfirm = null }) {
    const modal = document.getElementById('custom-input-modal');
    const titleEl = document.getElementById('input-modal-title');
    const subEl = document.getElementById('input-modal-subtitle');
    const inp = document.getElementById('input-modal-field');
    const sel = document.getElementById('input-modal-select');
    const okBtn = document.getElementById('input-modal-ok-btn');
    if (!modal) return;

    titleEl.innerText = title;
    subEl.innerText = subtitle;
    subEl.classList.toggle('hidden', !subtitle);
    activeInputCallback = onConfirm;

    if (Array.isArray(options) && options.length > 0) {
        inp.classList.add('hidden');
        sel.classList.remove('hidden');
        sel.innerHTML = options.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
        if (defaultValue && options.includes(defaultValue)) sel.value = defaultValue;
    } else {
        sel.classList.add('hidden');
        inp.classList.remove('hidden');
        inp.type = type;
        inp.dir = dir;
        inp.placeholder = placeholder;
        inp.value = defaultValue || "";
    }

    okBtn.onclick = () => {
        const val = (Array.isArray(options) && options.length > 0) ? sel.value : inp.value;
        const cb = activeInputCallback;
        closeInputModal();
        if (typeof cb === 'function') cb(val);
    };

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    setTimeout(() => {
        if (!inp.classList.contains('hidden')) inp.focus();
    }, 80);
}

function closeInputModal() {
    activeInputCallback = null;
    const modal = document.getElementById('custom-input-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}

let activeConfirmCallback = null;
function openConfirmModal({ title = "تأكيد الإجراء", message = "", confirmText = "تأكيد", danger = false, onConfirm = null }) {
    const modal = document.getElementById('custom-confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-modal-ok-btn');
    if (!modal) return;

    titleEl.innerText = title;
    msgEl.innerText = message;
    okBtn.innerText = confirmText;
    okBtn.className = danger
        ? 'flex-1 bg-rose-600 hover:bg-rose-700 text-white py-2.5 rounded-2xl text-xs font-extrabold'
        : 'flex-1 bg-lms-primary hover:bg-indigo-700 text-white py-2.5 rounded-2xl text-xs font-extrabold';
    activeConfirmCallback = onConfirm;

    okBtn.onclick = () => {
        const cb = activeConfirmCallback;
        closeConfirmModal();
        if (typeof cb === 'function') cb();
    };

    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function closeConfirmModal() {
    activeConfirmCallback = null;
    const modal = document.getElementById('custom-confirm-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }
}

// =========================================================================
// 3. التحديث التلقائي الآمن لكسر الكاش (لا يطالب بالعودة لإصدار أقدم)
// =========================================================================
function isUserActivelyEditing() {
    if (isScheduleEditorDirty || isStaffLoggingIn || dirtyLinkInputs.size > 0) return true;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return true;
    const modals = ['student-reg-modal', 'login-modal', 'custom-input-modal', 'custom-confirm-modal'];
    for (const mid of modals) {
        const m = document.getElementById(mid);
        if (m && !m.classList.contains('hidden')) return true;
    }
    const prepTab = document.getElementById('prep-tab');
    if (prepTab && prepTab.classList.contains('active')) {
        const t = document.getElementById('prep-title')?.value?.trim();
        const n = document.getElementById('prep-notes')?.value?.trim();
        if (t || n) return true;
    }
    return false;
}

function applyAppUpdateNow(newVer) {
    try { sessionStorage.setItem('g10_auto_reloaded_v', String(newVer)); } catch (e) {}
    const u = new URL(window.location.href);
    u.searchParams.set('v', String(newVer));
    window.location.replace(u.toString());
}

function showUpdateAvailableBanner(newVer) {
    if (document.getElementById('auto-update-banner')) return;
    const div = document.createElement('div');
    div.id = 'auto-update-banner';
    div.className = 'fixed bottom-24 left-4 right-4 md:bottom-4 md:left-auto md:right-6 md:w-96 z-50 bg-lms-navy text-white px-4 py-3 rounded-2xl shadow-xl border border-amber-400 flex items-center justify-between gap-3 text-xs font-bold';
    div.innerHTML = `<span>🔄 يتوفر تحديث جديد للمنصة (v${escapeHtml(newVer)})</span><button type="button" onclick="applyAppUpdateNow('${escapeHtml(newVer)}')" class="bg-amber-400 hover:bg-amber-300 text-indigo-950 px-3 py-1.5 rounded-xl font-extrabold whitespace-nowrap">تحديث الآن</button>`;
    document.body.appendChild(div);
}

function checkAutoUpdate(serverVersion) {
    if (!serverVersion) return;
    const sv = String(serverVersion).trim();
    const sNum = parseFloat(sv);
    const cNum = parseFloat(APP_VERSION);
    if (isNaN(sNum) || sNum <= cNum) return;

    let alreadyTried = "";
    try { alreadyTried = sessionStorage.getItem('g10_auto_reloaded_v') || ""; } catch (e) {}
    if (alreadyTried === sv || isUserActivelyEditing()) {
        showUpdateAvailableBanner(sv);
        return;
    }
    applyAppUpdateNow(sv);
}

// =========================================================================
// 4. أيقونات التطبيق وتثبيت PWA الذكي (أندرويد + آيفون + إخفاء 7 أيام)
// =========================================================================
function isRunningStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches
        || window.navigator.standalone === true
        || document.referrer.includes('android-app://')
        || safeParseJSON(localStorage.getItem('g10_pwa_installed'), false) === true;
}

function isPwaDismissedRecently() {
    const ts = Number(safeParseJSON(localStorage.getItem('g10_pwa_dismissed_ts'), 0));
    return Boolean(ts && (Date.now() - ts) < 7 * 24 * 3600 * 1000);
}

function updateSmartPwaBanner() {
    const banner = document.getElementById('pwa-install-banner');
    const headerBtn = document.getElementById('header-install-btn');
    if (isRunningStandalone()) {
        if (banner) banner.classList.add('hidden');
        if (headerBtn) headerBtn.classList.add('hidden');
        return;
    }
    if (!banner || isPwaDismissedRecently()) {
        if (banner) banner.classList.add('hidden');
        return;
    }
    const titleEl = document.getElementById('pwa-banner-title');
    const descEl = document.getElementById('pwa-banner-desc');
    const btnEl = document.getElementById('pwa-banner-btn');
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

    if (deferredPwaPrompt) {
        if (titleEl) titleEl.innerText = 'ثبّت «منصة العاشر» بضغطة واحدة ⚡';
        if (descEl) descEl.innerText = 'تثبيت فوري من Chrome لتجربة تطبيق سريعة ومستقرة';
        if (btnEl) btnEl.innerText = 'تثبيت فوري';
        banner.classList.remove('hidden');
    } else if (isIOS) {
        if (titleEl) titleEl.innerText = 'ثبّت «منصة العاشر» على الآيفون 🍏';
        if (descEl) descEl.innerText = 'اضغط زر المشاركة ⬆️ ثم «إضافة إلى الشاشة الرئيسية»';
        if (btnEl) btnEl.innerText = 'الطريقة';
        banner.classList.remove('hidden');
    } else {
        if (titleEl) titleEl.innerText = 'ثبّت «منصة العاشر» على شاشتك الرئيسية';
        if (descEl) descEl.innerText = 'وصول مباشر للقاعة والدروس بدون الحاجة لفتح الرابط كل مرة';
        if (btnEl) btnEl.innerText = 'تثبيت';
        banner.classList.remove('hidden');
    }
}

function setupAppIconsAndPWA() {
    if (CUSTOM_LOGO_URL) {
        ['header-app-logo', 'banner-app-icon', 'modal-app-icon'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.src = CUSTOM_LOGO_URL;
        });
    }

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
        const hadController = Boolean(navigator.serviceWorker.controller);
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (hadController && !swReloading && !isUserActivelyEditing()) {
                swReloading = true;
                window.location.reload();
            }
        });
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then((reg) => {
                swRegRef = reg;
                reg.update().catch(() => {});
            }).catch(() => {});
        });
    }

    updateSmartPwaBanner();
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    updateSmartPwaBanner();
});

window.addEventListener('appinstalled', () => {
    safeSetLocal('g10_pwa_installed', true);
    deferredPwaPrompt = null;
    updateSmartPwaBanner();
    showToast('تم تثبيت «منصة العاشر» على شاشتك الرئيسية بنجاح ✓');
});

async function triggerPwaInstall() {
    if (deferredPwaPrompt) {
        try {
            deferredPwaPrompt.prompt();
            const { outcome } = await deferredPwaPrompt.userChoice;
            deferredPwaPrompt = null;
            if (outcome === 'accepted') {
                safeSetLocal('g10_pwa_installed', true);
                updateSmartPwaBanner();
                showToast('جاري تثبيت التطبيق على شاشتك الرئيسية ✓');
            } else {
                dismissPwaBanner();
            }
        } catch (err) {
            deferredPwaPrompt = null;
        }
    } else {
        const m = document.getElementById('pwa-guide-modal');
        if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
    }
}

function dismissPwaBanner() {
    safeSetLocal('g10_pwa_dismissed_ts', Date.now());
    const b = document.getElementById('pwa-install-banner');
    if (b) b.classList.add('hidden');
}

function closePwaGuideModal() {
    const m = document.getElementById('pwa-guide-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

// =========================================================================
// 5. معرّف الجهاز وجلسة الطالب والروابط العميقة (Deep Links)
// =========================================================================
function setCookie(name, value, days) {
    try {
        const d = new Date();
        d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
        document.cookie = `${name}=${encodeURIComponent(value)};expires=${d.toUTCString()};path=/;SameSite=Lax`;
    } catch (e) {}
}

function getCookie(name) {
    try {
        const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return match ? decodeURIComponent(match[2]) : "";
    } catch (e) { return ""; }
}

function getOrCreateDeviceId() {
    const lsId = localStorage.getItem('g10_unique_device_id');
    const ckId = getCookie('g10_unique_device_id');
    let devId = lsId || ckId;
    if (!devId) {
        devId = 'DEV-' + Math.random().toString(36).substring(2, 10).toUpperCase() + '-' + Date.now().toString(36).toUpperCase();
    }
    localStorage.setItem('g10_unique_device_id', devId);
    setCookie('g10_unique_device_id', devId, 365);
    return devId;
}
const THIS_DEVICE_ID = getOrCreateDeviceId();

function getSavedSessionId() {
    const s = localStorage.getItem('g10_active_session_id') || getCookie('g10_active_session_id') || "";
    if (s) {
        localStorage.setItem('g10_active_session_id', s);
        setCookie('g10_active_session_id', s, 365);
    }
    return s;
}

function saveSessionId(id) {
    MY_SESSION_ID = id || "";
    if (id) {
        localStorage.setItem('g10_active_session_id', id);
        setCookie('g10_active_session_id', id, 365);
    } else {
        localStorage.removeItem('g10_active_session_id');
        setCookie('g10_active_session_id', '', -1);
    }
}
let MY_SESSION_ID = getSavedSessionId();

let pendingDeepLink = (() => {
    try {
        const sp = new URLSearchParams(window.location.search || '');
        const tab = (sp.get('tab') || '').trim();
        const subject = (sp.get('subject') || '').trim();
        const lesson = (sp.get('lesson') || '').trim();
        return (tab || subject || lesson) ? { tab, subject, lesson } : null;
    } catch (e) { return null; }
})();

function getLessonKey(l) {
    if (!l) return "";
    return l.id ? String(l.id) : safeKey(`${l.subject || ''}_${l.title || ''}_${l.date || ''}`);
}

function tryHandlePendingDeepLink() {
    if (!pendingDeepLink) return;
    const { tab, subject, lesson } = pendingDeepLink;

    if (lesson) {
        const found = lessons.find(l => getLessonKey(l) === lesson || String(l.title || '').trim() === lesson);
        if (!found && lessons.length === 0) return; // بانتظار جلب الدروس من السحابة
        pendingDeepLink = null;
        if (subject) filterLessons(subject);
        else if (found) filterLessons(found.subject);
        openTabById('subjects-tab');
        if (found) {
            const key = escapeHtml(getLessonKey(found));
            setTimeout(() => {
                const els = document.querySelectorAll(`[data-lesson-key="${key}"]`);
                els.forEach(el => {
                    if (el.offsetParent !== null) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        el.classList.add('deep-link-highlight');
                        setTimeout(() => el.classList.remove('deep-link-highlight'), 3500);
                    }
                });
            }, 220);
        }
    } else if (subject) {
        pendingDeepLink = null;
        filterLessons(subject);
        openTabById('subjects-tab');
    } else if (tab && document.getElementById(tab)) {
        pendingDeepLink = null;
        openTabById(tab);
    }

    try {
        if (!pendingDeepLink && window.history && window.history.replaceState) {
            window.history.replaceState(null, '', window.location.pathname);
        }
    } catch (e) {}
}

// =========================================================================
// 6. الحالة العامة والبرنامج الأسبوعي (مساران مستقلان: علمي + أدبي)
// =========================================================================
const defaultPeriodTimes = [
    "08:00 - 08:45", "08:45 - 09:30",
    "09:45 - 10:30", "10:30 - 11:15",
    "11:30 - 12:15", "12:15 - 01:00"
];

function createEmptyBranchSlots() {
    return Array.from({ length: 6 }, () => ({ subject: "فراغ", teacher: "" }));
}

function normalizeWeeklySchedule(ws) {
    const makeDays = () => ({
        "0": createEmptyBranchSlots(), "1": createEmptyBranchSlots(),
        "2": createEmptyBranchSlots(), "3": createEmptyBranchSlots(), "4": createEmptyBranchSlots()
    });
    const base = { periodTimes: [...defaultPeriodTimes], sci: makeDays(), lit: makeDays() };
    if (!ws || typeof ws !== 'object') return base;

    if (Array.isArray(ws.periodTimes) && ws.periodTimes.length === 6) {
        base.periodTimes = ws.periodTimes.map((t, idx) => (t && String(t).trim()) ? String(t).trim() : defaultPeriodTimes[idx]);
    }

    if ((ws.sci && typeof ws.sci === 'object') || (ws.lit && typeof ws.lit === 'object')) {
        ["0", "1", "2", "3", "4"].forEach(dk => {
            if (ws.sci && Array.isArray(ws.sci[dk])) {
                base.sci[dk] = Array.from({ length: 6 }, (_, p) => {
                    const s = ws.sci[dk][p];
                    return (s && typeof s === 'object')
                        ? { subject: s.subject || "فراغ", teacher: s.subject === "فراغ" ? "" : (s.teacher || "") }
                        : { subject: "فراغ", teacher: "" };
                });
            }
            if (ws.lit && Array.isArray(ws.lit[dk])) {
                base.lit[dk] = Array.from({ length: 6 }, (_, p) => {
                    const s = ws.lit[dk][p];
                    return (s && typeof s === 'object')
                        ? { subject: s.subject || "فراغ", teacher: s.subject === "فراغ" ? "" : (s.teacher || "") }
                        : { subject: "فراغ", teacher: "" };
                });
            }
        });
        return base;
    }

    if (ws.days && typeof ws.days === 'object') {
        ["0", "1", "2", "3", "4"].forEach(dk => {
            if (Array.isArray(ws.days[dk])) {
                for (let p = 0; p < 6; p++) {
                    const s = ws.days[dk][p];
                    if (!s || typeof s !== 'object' || !s.subject || s.subject === "فراغ") continue;
                    const item = { subject: s.subject, teacher: s.teacher || "" };
                    if (s.branch === "علمي") base.sci[dk][p] = { ...item };
                    else if (s.branch === "أدبي") base.lit[dk][p] = { ...item };
                    else { base.sci[dk][p] = { ...item }; base.lit[dk][p] = { ...item }; }
                }
            }
        });
    }
    return base;
}

const subjectColorPalettes = [
    "bg-indigo-50/90 dark:bg-indigo-950/40 border-indigo-200/80 dark:border-indigo-500/30 text-indigo-950 dark:text-indigo-100",
    "bg-purple-50/90 dark:bg-purple-950/40 border-purple-200/80 dark:border-purple-500/30 text-purple-950 dark:text-purple-100",
    "bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-500/30 text-emerald-950 dark:text-emerald-100",
    "bg-teal-50/90 dark:bg-teal-950/40 border-teal-200/80 dark:border-teal-500/30 text-teal-950 dark:text-teal-100",
    "bg-amber-50/90 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-500/30 text-amber-950 dark:text-amber-100",
    "bg-sky-50/90 dark:bg-sky-950/40 border-sky-200/80 dark:border-sky-500/30 text-sky-950 dark:text-sky-100",
    "bg-pink-50/90 dark:bg-pink-950/40 border-pink-200/80 dark:border-pink-500/30 text-pink-950 dark:text-pink-100",
    "bg-cyan-50/90 dark:bg-cyan-950/40 border-cyan-200/80 dark:border-cyan-500/30 text-cyan-950 dark:text-cyan-100",
    "bg-orange-50/90 dark:bg-orange-950/40 border-orange-200/80 dark:border-orange-500/30 text-orange-950 dark:text-orange-100",
    "bg-lime-50/90 dark:bg-lime-950/40 border-lime-200/80 dark:border-lime-500/30 text-lime-950 dark:text-lime-100"
];

const defaultSyrianSubjects = [
    { name: "الرياضيات", icon: "📐", driveUrl: "" },
    { name: "الفيزياء", icon: "⚡", driveUrl: "" },
    { name: "الكيمياء", icon: "🧪", driveUrl: "" },
    { name: "علم الأحياء", icon: "🧬", driveUrl: "" },
    { name: "اللغة العربية", icon: "📖", driveUrl: "" },
    { name: "التربية الدينية", icon: "🕌", driveUrl: "" },
    { name: "اللغة الإنكليزية", icon: "🌐", driveUrl: "" },
    { name: "اللغة الفرنسية", icon: "🗼", driveUrl: "" },
    { name: "المعلوماتية", icon: "💻", driveUrl: "" },
    { name: "التاريخ", icon: "🏛️", driveUrl: "" },
    { name: "الجغرافيا", icon: "🌍", driveUrl: "" },
    { name: "الفلسفة", icon: "💡", driveUrl: "" },
    { name: "التربية الوطنية", icon: "🇸🇾", driveUrl: "" }
];

let syrianG10Subjects = safeParseJSON(localStorage.getItem('g10_subjects_v10'), defaultSyrianSubjects);
let dailyMeetLinks = safeParseJSON(localStorage.getItem('g10_daily_meet_v9'), {
    sci: "", lit: "", generalDrive: "", homeworkDrive: "", weeklySchedule: null
});
let weeklySchedule = normalizeWeeklySchedule(dailyMeetLinks.weeklySchedule || safeParseJSON(localStorage.getItem('g10_weekly_schedule_v10'), null));
dailyMeetLinks.weeklySchedule = weeklySchedule;

let lessons = safeParseJSON(localStorage.getItem('g10_lessons_v9'), []);
let quizzes = safeParseJSON(localStorage.getItem('g10_quizzes_v9'), []);
let students = [];
let teachers = [];
let broadcastHosts = [];
let teacherLogs = [];
let adminHasDeviceLock = false;
let adminDevicePrefix = "";

let currentSubjectFilter = "الكل";
let currentLessonBranchFilter = "الكل";
let currentLessonSearchQuery = "";
let filterOnlyMyClasses = false;
let loginMode = "teacher";
let isStaffLoggingIn = false;
let activeTabId = "subjects-tab";

let jsDayNow = new Date().getDay();
let selectedScheduleDay = (jsDayNow >= 0 && jsDayNow <= 4) ? jsDayNow : 0;
let userPickedScheduleDay = false;

let savedStaffSession = safeParseJSON(sessionStorage.getItem('g10_staff_session'), null);
if (savedStaffSession && !savedStaffSession.token) {
    sessionStorage.removeItem('g10_staff_session');
    savedStaffSession = null;
}

let currentRole = savedStaffSession ? savedStaffSession.role : "student";
let currentTeacherName = savedStaffSession ? (savedStaffSession.name || "") : "";
let currentTeacherSubject = savedStaffSession ? (savedStaffSession.subject || "") : "";
let currentHostCode = savedStaffSession ? (savedStaffSession.hostCode || "") : "";
let staffAuthToken = savedStaffSession ? (savedStaffSession.token || "") : "";

let currentStudentProfile = safeParseJSON(localStorage.getItem('g10_student_profile'), null);

function savePublicCacheLocal() {
    dailyMeetLinks.weeklySchedule = weeklySchedule;
    try {
        localStorage.setItem('g10_subjects_v10', JSON.stringify(syrianG10Subjects));
        localStorage.setItem('g10_weekly_schedule_v10', JSON.stringify(weeklySchedule));
        localStorage.setItem('g10_lessons_v9', JSON.stringify(lessons));
        localStorage.setItem('g10_quizzes_v9', JSON.stringify(quizzes));
        localStorage.setItem('g10_daily_meet_v9', JSON.stringify(dailyMeetLinks));
    } catch (e) {}
}

// =========================================================================
// 7. مركز التنبيهات الذكي (يرصد التحديثات تلقائياً بدون تعديل Code.gs)
// =========================================================================
let localNotifications = safeParseJSON(localStorage.getItem('g10_notifications_v15'), [
    {
        id: 'welcome-v15',
        type: 'info',
        title: 'أهلاً بك في الإصدار الجديد من منصة العاشر 🎓',
        body: 'تمت ترقية المنصة بالوضع الليلي، البحث الفوري في الدروس، وتنبيهات التحديثات التلقائية.',
        ts: Date.now(),
        read: false
    }
]);
let notifSnapshot = safeParseJSON(localStorage.getItem('g10_notif_snapshot_v15'), null);
let deviceNotifEnabled = safeParseJSON(localStorage.getItem('g10_notif_enabled'), false);

function playAlertFeedback() {
    try { if (navigator.vibrate) navigator.vibrate([140, 70, 140]); } catch (e) {}
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC(), now = ctx.currentTime;
        [587.33, 880].forEach((f, i) => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.setValueAtTime(f, now + i * 0.11);
            g.gain.setValueAtTime(0.12, now + i * 0.11);
            g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.2);
            o.connect(g); g.connect(ctx.destination);
            o.start(now + i * 0.11); o.stop(now + i * 0.11 + 0.2);
        });
    } catch (e) {}
}

async function showOSNotification(title, body) {
    if (!deviceNotifEnabled || !('Notification' in window) || Notification.permission !== 'granted') return;
    const opts = { body, icon: './icon-192.png', badge: './icon-192.png', dir: 'rtl', lang: 'ar', tag: 'g10-' + Date.now() };
    try {
        if ('serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.ready;
            if (reg && reg.showNotification) { await reg.showNotification(title, opts); return; }
        }
        new Notification(title, opts);
    } catch (e) {}
}

function addLocalNotification({ type = 'info', title, body, tab = 'subjects-tab', subject = '', lesson = '' }) {
    const n = {
        id: 'n-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        type, title, body, tab, subject, lesson,
        ts: Date.now(),
        read: false
    };
    localNotifications.unshift(n);
    localNotifications = localNotifications.slice(0, 40);
    safeSetLocal('g10_notifications_v15', localNotifications);
    renderNotifications();
    if (deviceNotifEnabled) {
        playAlertFeedback();
        showOSNotification(title, body);
    }
}


// =========================================================================
// 7ج. جرس المدرسة التلقائي (08:00 صباحاً + كل حصة واستراحة)
// =========================================================================
let lastTriggeredBellSlot = safeParseJSON(localStorage.getItem('g10_last_bell_slot'), "");

function playSchoolBellFeedback(showNotice = false) {
    try { if (navigator.vibrate) navigator.vibrate([280, 90, 280, 90, 420]); } catch (e) {}
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
            const ctx = new AC();
            const now = ctx.currentTime;
            // رنين جرس مدرسي مزدوج النبرة (حلقات متتابعة مثل جرس المدرسة)
            const rings = [0, 0.36, 0.72, 1.15, 1.51];
            rings.forEach((offset, idx) => {
                const dur = idx >= 3 ? 0.32 : 0.24;
                [1046.5, 1318.5, 1567.98].forEach((freq, hIdx) => {
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = hIdx === 0 ? 'triangle' : 'sine';
                    osc.frequency.setValueAtTime(freq, now + offset);
                    gain.gain.setValueAtTime(hIdx === 0 ? 0.16 : 0.07, now + offset);
                    gain.gain.exponentialRampToValueAtTime(0.0008, now + offset + dur);
                    osc.connect(gain);
                    gain.connect(ctx.destination);
                    osc.start(now + offset);
                    osc.stop(now + offset + dur + 0.02);
                });
            });
        }
    } catch (e) {}
    if (showNotice) showToast("🔔 رنّ جرس المدرسة!", "info");
}

function getDamascusNowHM() {
    try {
        const parts = new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Damascus",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
        }).formatToParts(new Date());
        const map = {};
        for (const p of parts) map[p.type] = p.value;
        return {
            hh: Number(map.hour),
            mm: Number(map.minute),
            hm: `${map.hour}:${map.minute}`
        };
    } catch (e) {
        const d = new Date();
        const hh = d.getHours();
        const mm = d.getMinutes();
        return { hh, mm, hm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
    }
}

function getSchoolBellEventsToday() {
    const times = (weeklySchedule && Array.isArray(weeklySchedule.periodTimes) && weeklySchedule.periodTimes.length === 6)
        ? weeklySchedule.periodTimes
        : defaultPeriodTimes;
    const events = [
        { hm: "08:00", title: "🔔 جرس بداية الدوام الصباحي (08:00)", body: "دقّ جرس المدرسة لبداية اليوم الدراسي — استعد للحصة الأولى.", tab: "subjects-tab" }
    ];

    times.forEach((rangeStr, idx) => {
        const parts = String(rangeStr || "").split("-");
        const startRaw = (parts[0] || "").trim();
        const mStart = startRaw.match(/^(\d{1,2}):(\d{2})/);
        if (mStart) {
            let h = Number(mStart[1]);
            const min = mStart[2];
            // تحويل توقيت الظهر/بعد الظهر (مثل 01:00 = 13:00) إذا كان أقل من 07:00
            if (h > 0 && h < 7) h += 12;
            const startHm = `${String(h).padStart(2, '0')}:${min}`;
            if (startHm !== "08:00") {
                events.push({
                    hm: startHm,
                    title: `🔔 جرس الحصة ${idx + 1} (${startHm})`,
                    body: `انتهت الاستراحة — دقّ جرس الحصة رقم ${idx + 1}.`,
                    tab: "schedule-tab"
                });
            }
        }
    });

    events.push(
        { hm: "09:30", title: "☕🔔 جرس الاستراحة الأولى (09:30)", body: "دقّ جرس الاستراحة الأولى لمدة 15 دقيقة.", tab: "schedule-tab" },
        { hm: "11:15", title: "☕🔔 جرس الاستراحة الثانية (11:15)", body: "دقّ جرس الاستراحة الثانية لمدة 15 دقيقة.", tab: "schedule-tab" }
    );

    return events;
}

function checkSchoolBellSchedule() {
    // أيام الدوام الرسمية الأحد (0) إلى الخميس (4)
    const dayIdx = (typeof jsDayNow === "number") ? jsDayNow : new Date().getDay();
    if (dayIdx === 5 || dayIdx === 6) return;

    const now = getDamascusNowHM();
    const todayIso = getTodayISO(0);
    const events = getSchoolBellEventsToday();
    const matched = events.find(ev => ev.hm === now.hm);
    if (!matched) return;

    const slotKey = `${todayIso}_${matched.hm}`;
    if (lastTriggeredBellSlot === slotKey) return;

    lastTriggeredBellSlot = slotKey;
    safeSetLocal('g10_last_bell_slot', slotKey);

    addLocalNotification({
        type: 'live',
        title: matched.title,
        body: matched.body,
        tab: matched.tab || 'schedule-tab'
    });
    playSchoolBellFeedback(false);
    if (deviceNotifEnabled) {
        showOSNotification(matched.title, matched.body);
    }
}

function detectCloudChangesForNotifications() {
    const currentLessonKeys = lessons.map(getLessonKey);
    const currentQuizKeys = quizzes.map(q => q.id ? String(q.id) : safeKey(`${q.subject}_${q.q}`));
    const sciMeet = sanitizeUrl(dailyMeetLinks.sci);
    const litMeet = sanitizeUrl(dailyMeetLinks.lit);

    if (!notifSnapshot) {
        notifSnapshot = { lessonKeys: currentLessonKeys, quizKeys: currentQuizKeys, sciMeet, litMeet };
        safeSetLocal('g10_notif_snapshot_v15', notifSnapshot);
        return;
    }

    const oldLessons = new Set(notifSnapshot.lessonKeys || []);
    const newLessons = lessons.filter(l => !oldLessons.has(getLessonKey(l)));
    newLessons.slice(0, 3).forEach(l => {
        addLocalNotification({
            type: 'lesson',
            title: `📚 درس جديد في ${l.subject}`,
            body: `${l.title}${l.teacher ? ' — أ. ' + l.teacher : ''}`,
            tab: 'subjects-tab',
            subject: l.subject,
            lesson: getLessonKey(l)
        });
    });

    const oldQuizzes = new Set(notifSnapshot.quizKeys || []);
    const newQuizzes = quizzes.filter(q => !oldQuizzes.has(q.id ? String(q.id) : safeKey(`${q.subject}_${q.q}`)));
    if (newQuizzes.length > 0) {
        addLocalNotification({
            type: 'quiz',
            title: `⚡ ${newQuizzes.length === 1 ? 'سؤال سبر جديد' : newQuizzes.length + ' أسئلة سبر جديدة'}`,
            body: `تمت إضافة أسئلة في ${newQuizzes[0].subject} — اختبر معلوماتك الآن!`,
            tab: 'quiz-tab'
        });
    }

    if ((sciMeet && sciMeet !== notifSnapshot.sciMeet) || (litMeet && litMeet !== notifSnapshot.litMeet)) {
        addLocalNotification({
            type: 'live',
            title: '📹 تم تحديث رابط قاعة الدوام المباشرة',
            body: 'رابط Google Meet لليوم الدراسي جاهز الآن في القاعة الرئيسية.',
            tab: 'subjects-tab'
        });
    }

    notifSnapshot = { lessonKeys: currentLessonKeys, quizKeys: currentQuizKeys, sciMeet, litMeet };
    safeSetLocal('g10_notif_snapshot_v15', notifSnapshot);
}


// =========================================================================
// 7ب. اشتراك Web Push الحقيقي عبر Cloudflare Worker + VAPID
// =========================================================================
let cachedVapidPublicKey = DEFAULT_VAPID_PUBLIC_KEY || "";

function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
}

async function resolveVapidPublicKey(workerUrl) {
    if (cachedVapidPublicKey) return cachedVapidPublicKey;
    if (!workerUrl) return "";
    try {
        const res = await fetchWithTimeout(`${workerUrl}/push/vapid-public-key`, { method: "GET" }, 8000);
        const data = await res.json();
        if (data && data.ok && data.publicKey) {
            cachedVapidPublicKey = String(data.publicKey).trim();
            return cachedVapidPublicKey;
        }
    } catch (e) {}
    return "";
}

async function subscribeWebPushOnWorker(silent = false) {
    const workerUrl = getActiveWorkerUrl();
    if (!workerUrl || !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
    try {
        const pubKey = await resolveVapidPublicKey(workerUrl);
        if (!pubKey) return false;
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
            sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(pubKey)
            });
        }
        const payload = {
            subscription: sub.toJSON(),
            role: currentRole || "student",
            branch: (currentRole === "student" && currentStudentProfile && currentStudentProfile.branch)
                ? currentStudentProfile.branch
                : "الكل",
            userCode: (currentRole === "student" && currentStudentProfile && currentStudentProfile.code)
                ? currentStudentProfile.code
                : (currentHostCode || "")
        };
        const res = await fetchWithTimeout(`${workerUrl}/push/subscribe`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        }, 10000);
        const data = await res.json();
        return Boolean(data && data.ok);
    } catch (e) {
        if (!silent) console.warn("Web Push subscribe skipped:", e);
        return false;
    }
}

async function unsubscribeWebPushOnWorker() {
    const workerUrl = getActiveWorkerUrl();
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
            if (workerUrl) {
                fetchWithTimeout(`${workerUrl}/push/unsubscribe`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ endpoint })
                }, 8000).catch(() => {});
            }
        }
    } catch (e) {}
}

async function sendAdminBroadcast(e) {
    e.preventDefault();
    if (currentRole !== "admin" || !staffAuthToken) {
        showToast("⛔ إرسال الإشعارات الجماعية محصور بالمدير العام فقط!", "error");
        return;
    }
    const workerUrl = getActiveWorkerUrl();
    if (!workerUrl) {
        showToast("⚠️ يرجى ضبط رابط Cloudflare Worker أولاً لتفعيل إشعارات الخلفية الجماعية.", "warning");
        return;
    }
    const title = document.getElementById("broadcast-title").value.trim();
    const body = document.getElementById("broadcast-body").value.trim();
    const branch = document.getElementById("broadcast-branch").value;
    const tab = document.getElementById("broadcast-tab").value;
    const btn = document.getElementById("broadcast-send-btn");
    if (!title || !body) { showToast("يرجى إدخال العنوان ونص الإشعار", "warning"); return; }

    if (btn) { btn.disabled = true; btn.innerText = "⏳ جارٍ إرسال الإشعارات..."; }
    try {
        const res = await fetchWithTimeout(`${workerUrl}/push/broadcast`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: staffAuthToken, title, body, branch, tab })
        }, 25000);
        const data = await res.json();
        if (!data || !data.ok) {
            showToast((data && data.error) || "تعذر إرسال الإشعار الجماعي", "error");
        } else {
            e.target.reset();
            showToast(`✅ تم إرسال الإشعار بنجاح إلى ${data.sent || 0} جهاز مشترك!`);
        }
    } catch (err) {
        showToast("تعذر الاتصال بـ Cloudflare Worker لإرسال الإشعار", "error");
    } finally {
        if (btn) { btn.disabled = false; btn.innerText = "📣 إرسال الإشعار الفوري الآن"; }
    }
}

async function toggleDeviceNotifications() {
    if (!('Notification' in window)) {
        deviceNotifEnabled = !deviceNotifEnabled;
        safeSetLocal('g10_notif_enabled', deviceNotifEnabled);
        updateNotifToggleUI();
        showToast(deviceNotifEnabled ? 'تم تفعيل التنبيهات الصوتية داخل المنصة ✓' : 'تم إيقاف التنبيهات', deviceNotifEnabled ? 'success' : 'warning');
        return;
    }
    if (Notification.permission === 'denied') {
        showToast('الإشعارات محظورة من إعدادات المتصفح — فعّلها من أيقونة القفل بجانب الرابط', 'error');
        updateNotifToggleUI();
        return;
    }
    if (!deviceNotifEnabled || Notification.permission !== 'granted') {
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm === 'granted') {
            deviceNotifEnabled = true;
            safeSetLocal('g10_notif_enabled', true);
            playAlertFeedback();
            const pushed = await subscribeWebPushOnWorker(false);
            await showOSNotification(
                'تم تفعيل تنبيهات منصة العاشر 🔔',
                pushed
                    ? 'ستصلك إشعارات الدروس والسبر والقاعة حتى عند إغلاق التطبيق.'
                    : 'ستصلك إشعارات الدروس والسبر وروابط القاعة الجديدة.'
            );
            showToast(pushed ? 'تم تفعيل إشعارات الخلفية الحقيقية بنجاح 🔔' : 'تم تفعيل التنبيهات بنجاح 🔔');
        } else {
            deviceNotifEnabled = false;
            safeSetLocal('g10_notif_enabled', false);
            showToast('لم يتم منح إذن الإشعارات', 'warning');
        }
    } else {
        deviceNotifEnabled = false;
        safeSetLocal('g10_notif_enabled', false);
        await unsubscribeWebPushOnWorker();
        showToast('تم إيقاف التنبيهات وإلغاء الاشتراك', 'warning');
    }
    updateNotifToggleUI();
}

function updateNotifToggleUI() {
    const btn = document.getElementById('notif-toggle-btn');
    if (!btn) return;
    const supported = 'Notification' in window;
    const isOn = deviceNotifEnabled && (!supported || Notification.permission === 'granted');
    if (supported && Notification.permission === 'denied') {
        btn.innerText = 'محظورة';
        btn.className = 'shrink-0 bg-rose-500/15 text-rose-600 px-3 py-2 rounded-xl text-xs font-extrabold';
        return;
    }
    btn.innerText = isOn ? 'مفعّل ✓' : 'تفعيل';
    btn.className = isOn
        ? 'shrink-0 bg-emerald-600 text-white px-3.5 py-2 rounded-xl text-xs font-extrabold'
        : 'shrink-0 bg-lms-primary text-white px-3.5 py-2 rounded-xl text-xs font-extrabold';
}

function markAllNotificationsRead(silent = false) {
    localNotifications = localNotifications.map(n => ({ ...n, read: true }));
    safeSetLocal('g10_notifications_v15', localNotifications);
    renderNotifications();
    if (!silent) showToast('تم تحديد جميع التنبيهات كمقروءة ✓', 'info');
}

function openNotificationTarget(idx) {
    const n = localNotifications[idx];
    if (!n) return;
    n.read = true;
    safeSetLocal('g10_notifications_v15', localNotifications);
    renderNotifications();
    if (n.lesson) {
        pendingDeepLink = { tab: n.tab || 'subjects-tab', subject: n.subject || '', lesson: n.lesson };
        tryHandlePendingDeepLink();
    } else if (n.tab) {
        openTabById(n.tab);
    }
}

function renderNotifications() {
    const list = document.getElementById('notifications-list');
    const unread = localNotifications.some(n => !n.read);
    const hDot = document.getElementById('header-notif-dot');
    const bDot = document.getElementById('bottom-notif-dot');
    if (hDot) hDot.classList.toggle('hidden', !unread);
    if (bDot) bDot.classList.toggle('hidden', !unread);
    updateNotifToggleUI();

    if (!list) return;
    if (!localNotifications.length) {
        list.innerHTML = `<div class="lms-card p-6 rounded-3xl text-center text-xs text-slate-400">لا توجد تنبيهات حالياً.</div>`;
        return;
    }
    const borderByType = {
        live: 'border-r-emerald-500',
        lesson: 'border-r-lms-primary',
        quiz: 'border-r-amber-500',
        info: 'border-r-indigo-400'
    };
    list.innerHTML = localNotifications.map((n, idx) => `
        <div onclick="openNotificationTarget(${idx})" class="cursor-pointer lms-card border-r-4 ${borderByType[n.type] || 'border-r-indigo-500'} rounded-2xl p-4 ${n.read ? 'opacity-80' : 'ring-1 ring-indigo-500/20'}">
            <div class="flex justify-between items-center gap-2 mb-1">
                <strong class="text-xs sm:text-sm text-indigo-950 dark:text-indigo-100">${escapeHtml(n.title)}</strong>
                <span class="text-[10px] text-slate-400 shrink-0">${escapeHtml(formatArabicRelativeTime(n.ts))}</span>
            </div>
            <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${escapeHtml(n.body)}</p>
        </div>
    `).join('');
}

function openNotificationsTab() {
    openTabById('notifications-tab');
    markAllNotificationsRead(true);
}

// =========================================================================
// 8. طبقة الاتصال الآمن بالسيرفر (Google Apps Script — متطابقة 100%)
// =========================================================================
function getActiveCloudUrl() {
    const saved = localStorage.getItem('g10_admin_cloud_url');
    return (saved && saved.trim() !== "") ? saved.trim() : DEFAULT_CLOUD_URL;
}

function getActiveWorkerUrl() {
    const saved = localStorage.getItem('g10_worker_url');
    const raw = (saved && saved.trim() !== "") ? saved.trim() : DEFAULT_WORKER_URL;
    return sanitizeUrl(raw).replace(/\/+$/, "");
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function fetchJsonWithFallback(queryString, postBody = null) {
    const workerUrl = getActiveWorkerUrl();
    const gasUrl = getActiveCloudUrl();
    const buildReq = (base) => {
        if (postBody !== null) {
            return fetchWithTimeout(base, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: postBody,
                redirect: 'follow'
            }, 15000);
        }
        return fetchWithTimeout(`${base}?${queryString}`, { method: 'GET', redirect: 'follow' }, 12000);
    };

    // المحاولة الأولى عبر Cloudflare Worker (مع رجوع تلقائي صامت إلى Code.gs عند أي خلل)
    if (workerUrl) {
        try {
            const wRes = await buildReq(workerUrl);
            if (wRes.ok) {
                const wData = await wRes.json();
                if (wData && typeof wData === 'object') return wData;
            }
        } catch (workerErr) {
            // Fallback صامت ومباشر إلى Google Apps Script
        }
    }

    const gRes = await buildReq(gasUrl);
    return await gRes.json();
}

function updateSyncBadge(text, classes) {
    const el = document.getElementById('sync-status');
    if (!el) return;
    el.innerText = text;
    el.className = `text-[10px] px-2.5 py-0.5 rounded-full font-bold ${classes}`;
}

async function apiPost(action, payload = {}, silentBadge = false) {
    const url = getActiveCloudUrl();
    if (!url) return { ok: false, error: "رابط المنصة غير محدد." };

    if (!silentBadge) updateSyncBadge("⬆️ جارٍ الحفظ...", "bg-sky-500/20 text-sky-700 dark:text-sky-300");
    try {
        const bodyStr = JSON.stringify({
            action: action,
            payload: payload,
            token: staffAuthToken || ""
        });
        const data = await fetchJsonWithFallback("", bodyStr);
        if (data && data.unauthorized) {
            updateSyncBadge("🔒 انتهت الجلسة", "bg-amber-500/20 text-amber-700 dark:text-amber-300");
            showToast(data.error || "⛔ انتهت جلستك، يرجى إعادة تسجيل الدخول.", 'error');
            logoutUser(true);
            return data;
        }
        if (!silentBadge) {
            updateSyncBadge(
                data && data.ok ? "🟢 متصل" : "⚠️ تعذر الحفظ",
                data && data.ok ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-amber-500/20 text-amber-700 dark:text-amber-300"
            );
        }
        return data || { ok: false, error: "تعذر إتمام الطلب، حاول مجدداً." };
    } catch (e) {
        if (!silentBadge) updateSyncBadge("🔴 غير متصل", "bg-rose-500/15 text-rose-700 dark:text-rose-300");
        return { ok: false, error: "تعذر الاتصال، تأكد من الإنترنت وحاول مجدداً." };
    }
}

async function fetchFromCloud(showAlert = false, silent = false, skipSessionVerify = false, forceFetch = false) {
    if (!forceFetch && isSyncingNow) return false;
    const url = getActiveCloudUrl();
    if (!url) return false;

    isSyncingNow = true;
    if (!silent) updateSyncBadge("⏳ جارٍ التحديث...", "bg-sky-500/20 text-sky-700 dark:text-sky-300");

    try {
        const qs = new URLSearchParams();
        qs.set("t", String(Date.now()));
        if (staffAuthToken) {
            qs.set("token", staffAuthToken);
        } else if (currentRole === "student" && currentStudentProfile && currentStudentProfile.code) {
            qs.set("studentCode", currentStudentProfile.code);
            qs.set("sessionId", MY_SESSION_ID || "");
        }

        const data = await fetchJsonWithFallback(qs.toString(), null);

        if (!data || !data.ok) {
            updateSyncBadge("⚠️ بانتظار البيانات", "bg-amber-500/20 text-amber-700 dark:text-amber-300");
            return false;
        }

        if (data.appVersion) checkAutoUpdate(data.appVersion);
        if (typeof data.serverDay === "number" && data.serverDay >= 0 && data.serverDay <= 6) {
            if (jsDayNow !== data.serverDay) {
                jsDayNow = data.serverDay;
                if (!userPickedScheduleDay) {
                    selectedScheduleDay = (jsDayNow >= 0 && jsDayNow <= 4) ? jsDayNow : 0;
                }
            }
        }

        if (Array.isArray(data.lessons)) lessons = data.lessons;
        if (Array.isArray(data.quizzes)) quizzes = data.quizzes;
        if (Array.isArray(data.subjects) && data.subjects.length > 0) syrianG10Subjects = data.subjects;
        if (Array.isArray(data.teachers)) teachers = data.teachers;
        if (data.dailyMeetLinks) {
            dailyMeetLinks = data.dailyMeetLinks;
            weeklySchedule = normalizeWeeklySchedule(dailyMeetLinks.weeklySchedule);
            dailyMeetLinks.weeklySchedule = weeklySchedule;
            updateDailyMeetInputsUI();
        }

        if (Array.isArray(data.students)) students = data.students;
        if (Array.isArray(data.broadcastHosts)) broadcastHosts = data.broadcastHosts;
        if (Array.isArray(data.teacherLogs)) teacherLogs = data.teacherLogs;
        if (typeof data.adminHasDeviceLock === "boolean") {
            adminHasDeviceLock = data.adminHasDeviceLock;
            adminDevicePrefix = data.adminDevicePrefix || "";
        }

        if (staffAuthToken && data.staffSession) {
            if (!data.staffSession.valid) {
                if (!skipSessionVerify && !isStaffLoggingIn) {
                    showToast("🔄 انتهت الجلسة، يرجى إعادة تسجيل الدخول.", 'warning');
                    logoutUser(true);
                }
            } else {
                currentRole = data.staffSession.role;
                currentTeacherName = data.staffSession.name || "";
                currentTeacherSubject = data.staffSession.subject || "";
                currentHostCode = data.staffSession.hostCode || "";
                updateStudentBarUI();
            }
        }

        if (currentRole === "student" && !skipSessionVerify && !isStaffLoggingIn) {
            if (!currentStudentProfile) {
                openStudentRegModal(false, false);
            } else if (data.mySession) {
                if (!data.mySession.valid) {
                    clearLocalStudentSession(data.mySession.message || "🔄 يرجى إعادة تسجيل الدخول برمزك.");
                } else if (data.mySession.profile) {
                    currentStudentProfile = data.mySession.profile;
                    localStorage.setItem('g10_student_profile', JSON.stringify(currentStudentProfile));
                    updateStudentBarUI();
                    updateHeaderButtons();
                }
            }
        }

        savePublicCacheLocal();
        detectCloudChangesForNotifications();
        renderSubjects();
        renderWeeklySchedule();
        renderLessons();
        renderStudents();
        renderQuizzes();
        if (!isScheduleEditorDirty) renderAdminScheduleEditor();
        renderAdminDashboard();
        updateHeaderButtons();
        tryHandlePendingDeepLink();
        updateSyncBadge("🟢 متصل", "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300");

        if (showAlert) showToast("تم تحديث البيانات والبرنامج وسجل الحضور بنجاح ✓");
        return true;
    } catch (e) {
        if (!silent) updateSyncBadge("🔴 غير متصل", "bg-rose-500/15 text-rose-700 dark:text-rose-300");
        if (showAlert) showToast("تعذر الاتصال، تأكد من الإنترنت وحاول مجدداً", 'error');
        return false;
    } finally {
        isSyncingNow = false;
    }
}

async function syncToCloud(showAlert = false) {
    const ok = await fetchFromCloud(false, false, false, true);
    if (showAlert) {
        showToast(ok ? "كل التعديلات محفوظة ومحدّثة الآن ✓" : "تعذر الاتصال حالياً", ok ? 'success' : 'warning');
    }
    return ok;
}

// =========================================================================
// 9. مسودة تحضير الدرس وقفل المادة للأساتذة
// =========================================================================
function getDraftStorageKey() {
    const ownerKey = currentRole === 'teacher'
        ? `teacher_${normalizeArabicName(currentTeacherName)}`
        : (currentRole === 'admin' ? 'admin_global' : 'guest');
    return `g10_lesson_draft_v1_${ownerKey}`;
}

function saveLessonDraft() {
    if (currentRole !== 'teacher' && currentRole !== 'admin') return;
    const draft = {
        subject: document.getElementById('prep-subject').value,
        branch: document.getElementById('prep-branch').value,
        date: document.getElementById('prep-date').value,
        title: document.getElementById('prep-title').value,
        notes: document.getElementById('prep-notes').value,
        pdf: document.getElementById('prep-pdf').value,
        video: document.getElementById('prep-video').value,
        updatedAt: new Date().toLocaleTimeString('ar-SY', { hour: '2-digit', minute: '2-digit' })
    };
    localStorage.setItem(getDraftStorageKey(), JSON.stringify(draft));
    updateDraftBadgeUI(draft);
}

function restoreLessonDraftIfAny() {
    const badge = document.getElementById('prep-draft-badge');
    const clearBtn = document.getElementById('clear-draft-btn');
    if (currentRole !== 'teacher' && currentRole !== 'admin') {
        if (badge) badge.classList.add('hidden');
        if (clearBtn) clearBtn.classList.add('hidden');
        return;
    }
    const draft = safeParseJSON(localStorage.getItem(getDraftStorageKey()), null);
    const hasContent = draft && (draft.title?.trim() || draft.notes?.trim() || draft.pdf?.trim() || draft.video?.trim());
    if (!hasContent) {
        if (badge) badge.classList.add('hidden');
        if (clearBtn) clearBtn.classList.add('hidden');
        return;
    }
    if (draft.branch) document.getElementById('prep-branch').value = draft.branch;
    if (draft.date) document.getElementById('prep-date').value = draft.date;
    if (draft.title) document.getElementById('prep-title').value = draft.title;
    if (draft.notes) document.getElementById('prep-notes').value = draft.notes;
    if (draft.pdf) document.getElementById('prep-pdf').value = draft.pdf;
    if (draft.video) document.getElementById('prep-video').value = draft.video;

    const subSelect = document.getElementById('prep-subject');
    if (draft.subject && Array.from(subSelect.options).some(o => o.value === draft.subject)) {
        subSelect.value = draft.subject;
    }
    updateDraftBadgeUI(draft);
}

function updateDraftBadgeUI(draft) {
    const badge = document.getElementById('prep-draft-badge');
    const clearBtn = document.getElementById('clear-draft-btn');
    if (!badge || !clearBtn) return;
    const hasContent = draft && (draft.title?.trim() || draft.notes?.trim() || draft.pdf?.trim() || draft.video?.trim());
    if (hasContent) {
        badge.innerText = `💾 مسودة محفوظة (${draft.updatedAt || 'الآن'})`;
        badge.classList.remove('hidden');
        clearBtn.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
        clearBtn.classList.add('hidden');
    }
}

function clearLessonDraft(askConfirm = false) {
    const doClear = () => {
        localStorage.removeItem(getDraftStorageKey());
        document.getElementById('prep-title').value = '';
        document.getElementById('prep-notes').value = '';
        document.getElementById('prep-pdf').value = '';
        document.getElementById('prep-video').value = '';
        document.getElementById('prep-date').value = getTodayISO(0);
        enforceTeacherSubjectLock();
        updateDraftBadgeUI(null);
        showToast('تم مسح المسودة المحفوظة ✓', 'info');
    };
    if (askConfirm) {
        openConfirmModal({
            title: 'مسح المسودة',
            message: 'هل تريد مسح المسودة المحفوظة حالياً والبدء من جديد؟',
            confirmText: 'مسح المسودة',
            danger: true,
            onConfirm: doClear
        });
    } else {
        doClear();
    }
}

function enforceTeacherSubjectLock() {
    const prepSubSelect = document.getElementById('prep-subject');
    const lockText = document.getElementById('prep-lock-status-text');
    if (!prepSubSelect) return;

    if (currentRole === 'teacher') {
        const normCurrent = normalizeArabicName(currentTeacherName);
        const tObj = teachers.find(t => normalizeArabicName(t.name) === normCurrent);
        const isAlaa = isAlaaSpecialTeacher(currentTeacherName);

        if (isAlaa) {
            const allowedSubs = ["اللغة العربية", "التربية الدينية"];
            const prevVal = prepSubSelect.value;
            prepSubSelect.innerHTML = allowedSubs.map(sName => `<option value="${escapeHtml(sName)}">${escapeHtml(sName)}</option>`).join('');
            prepSubSelect.value = allowedSubs.includes(prevVal) ? prevVal : (allowedSubs.includes(currentTeacherSubject) ? currentTeacherSubject : "اللغة العربية");
            prepSubSelect.disabled = false;
            prepSubSelect.className = "w-full border-2 border-amber-400 rounded-xl p-2.5 bg-amber-50 dark:bg-amber-950/40 font-extrabold text-xs";
            if (lockText) lockText.innerHTML = `✨ متاح لك النشر في <span class="text-amber-700 dark:text-amber-300 underline">اللغة العربية</span> و<span class="text-emerald-700 dark:text-emerald-300 underline">التربية الدينية</span>.`;
        } else {
            const assignedSubject = currentTeacherSubject || (tObj && tObj.subject) || "الرياضيات";
            prepSubSelect.innerHTML = `<option value="${escapeHtml(assignedSubject)}">${escapeHtml(assignedSubject)}</option>`;
            prepSubSelect.value = assignedSubject;
            prepSubSelect.disabled = true;
            prepSubSelect.className = "w-full border-2 border-indigo-400/50 rounded-xl p-2.5 bg-indigo-50/80 dark:bg-indigo-950/60 font-extrabold text-xs cursor-not-allowed pointer-events-none";
            if (lockText) lockText.innerHTML = `🔒 المادة المثبّتة: <span class="bg-lms-primary text-white px-2.5 py-0.5 rounded-lg">${escapeHtml(assignedSubject)}</span>`;
        }
    } else if (currentRole === 'admin') {
        const prevVal = prepSubSelect.value;
        prepSubSelect.innerHTML = syrianG10Subjects.map(sub => `<option value="${escapeHtml(sub.name)}">${escapeHtml(sub.name)}</option>`).join('');
        if (prevVal && Array.from(prepSubSelect.options).some(o => o.value === prevVal)) prepSubSelect.value = prevVal;
        prepSubSelect.disabled = false;
        prepSubSelect.className = "w-full border border-slate-300 rounded-xl p-2.5 text-xs font-bold";
        if (lockText) lockText.innerHTML = `👑 يمكنك اختيار أي مادة من المنهاج.`;
    } else {
        prepSubSelect.disabled = false;
        prepSubSelect.className = "w-full border border-slate-300 rounded-xl p-2.5 text-xs";
    }
}

// =========================================================================
// 10. شريط التنقّل السفلي المتوهّج (Spotlight Pill) والأدوار
// =========================================================================
function getBottomNavConfigForRole() {
    if (currentRole === 'admin') {
        return [
            { tab: 'subjects-tab', icon: 'meeting_room', label: 'القاعة' },
            { tab: 'schedule-tab', icon: 'calendar_month', label: 'البرنامج' },
            { tab: 'attendance-tab', icon: 'fact_check', label: 'الحضور' },
            { tab: 'prep-tab', icon: 'edit_note', label: 'تحضير' },
            { tab: 'admin-tab', icon: 'admin_panel_settings', label: 'الإدارة' }
        ];
    }
    if (currentRole === 'teacher') {
        return [
            { tab: 'subjects-tab', icon: 'meeting_room', label: 'القاعة' },
            { tab: 'schedule-tab', icon: 'calendar_month', label: 'البرنامج' },
            { tab: 'prep-tab', icon: 'edit_note', label: 'تحضير' },
            { tab: 'attendance-tab', icon: 'fact_check', label: 'الحضور' },
            { tab: 'quiz-tab', icon: 'quiz', label: 'السبر' }
        ];
    }
    if (currentRole === 'broadcaster') {
        return [
            { tab: 'subjects-tab', icon: 'meeting_room', label: 'القاعة' },
            { tab: 'schedule-tab', icon: 'calendar_month', label: 'البرنامج' },
            { tab: 'attendance-tab', icon: 'fact_check', label: 'الحضور' },
            { tab: 'notifications-tab', icon: 'notifications', label: 'التنبيهات', isNotif: true }
        ];
    }
    return [
        { tab: 'subjects-tab', icon: 'meeting_room', label: 'القاعة' },
        { tab: 'schedule-tab', icon: 'calendar_month', label: 'البرنامج' },
        { tab: 'quiz-tab', icon: 'quiz', label: 'السبر' },
        { tab: 'notifications-tab', icon: 'notifications', label: 'التنبيهات', isNotif: true }
    ];
}

function renderBottomNav() {
    const nav = document.getElementById('bottom-spotlight-nav');
    if (!nav) return;
    const items = getBottomNavConfigForRole();
    const pct = 100 / items.length;
    const unread = localNotifications.some(n => !n.read);

    nav.style.gridTemplateColumns = `repeat(${items.length}, minmax(0, 1fr))`;
    nav.innerHTML = `
        <div id="spotlight-indicator" class="spotlight-indicator" style="right: 0%; width: ${pct}%;">
            <div class="spotlight-bar"></div>
            <div class="spotlight-beam"></div>
        </div>
        ${items.map((it, idx) => `
            <button type="button" data-bottom-tab="${it.tab}" onclick="openTabById('${it.tab}')" class="nav-pill-btn ${activeTabId === it.tab ? 'active' : ''} flex flex-col items-center justify-center h-full">
                <div class="relative">
                    <span class="material-symbols-outlined nav-icon ${activeTabId === it.tab ? 'icon-filled' : ''} text-[21px]">${it.icon}</span>
                    ${it.isNotif ? `<span id="bottom-notif-dot" class="${unread ? '' : 'hidden'} absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-500 rounded-full border border-lms-navy pulse-dot"></span>` : ''}
                </div>
                <span class="text-[10px] font-bold mt-0.5">${it.label}</span>
            </button>
        `).join('')}
    `;
    updateSpotlightIndicator();
}

function updateSpotlightIndicator() {
    const nav = document.getElementById('bottom-spotlight-nav');
    const spot = document.getElementById('spotlight-indicator');
    if (!nav || !spot) return;
    const btns = Array.from(nav.querySelectorAll('[data-bottom-tab]'));
    const activeIdx = btns.findIndex(b => b.dataset.bottomTab === activeTabId);
    const pct = 100 / Math.max(1, btns.length);

    if (activeIdx >= 0) {
        spot.style.opacity = '1';
        spot.style.width = pct + '%';
        spot.style.right = (activeIdx * pct) + '%';
    } else {
        spot.style.opacity = '0';
    }

    btns.forEach((btn, idx) => {
        const isAct = idx === activeIdx;
        btn.classList.toggle('active', isAct);
        const ic = btn.querySelector('.nav-icon');
        if (ic) ic.classList.toggle('icon-filled', isAct);
    });
}

function applyRoleUI() {
    const roleBadge = document.getElementById('role-badge');
    const prepLabel = document.getElementById('prep-teacher-label');

    document.body.classList.remove('role-teacher', 'role-broadcaster', 'role-admin', 'role-student');
    if (currentRole === 'teacher') {
        document.body.classList.add('role-teacher');
        if (roleBadge) {
            roleBadge.innerText = "أستاذ 👨‍🏫";
            roleBadge.className = "hidden sm:inline-flex bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/30 text-[10px] px-2 py-0.5 rounded-full font-extrabold shrink-0";
        }
        if (prepLabel) prepLabel.innerText = `الأستاذ: ${currentTeacherName}`;
    } else if (currentRole === 'broadcaster') {
        document.body.classList.add('role-broadcaster');
        if (roleBadge) {
            roleBadge.innerText = "جهاز البث 💻";
            roleBadge.className = "hidden sm:inline-flex bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-400/30 text-[10px] px-2 py-0.5 rounded-full font-extrabold shrink-0";
        }
    } else if (currentRole === 'admin') {
        document.body.classList.add('role-admin');
        if (roleBadge) {
            roleBadge.innerText = "المدير العام 👑";
            roleBadge.className = "hidden sm:inline-flex bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/30 text-[10px] px-2 py-0.5 rounded-full font-extrabold shrink-0";
        }
        if (prepLabel) prepLabel.innerText = "إشراف الإدارة";
    } else {
        document.body.classList.add('role-student');
        if (roleBadge) {
            roleBadge.innerText = "طالب 👨‍🎓";
            roleBadge.className = "hidden sm:inline-flex bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/30 text-[10px] px-2 py-0.5 rounded-full font-extrabold shrink-0";
        }
    }

    enforceTeacherSubjectLock();
    restoreLessonDraftIfAny();
    updateHeaderButtons();
    updateStudentBarUI();
    renderBottomNav();
}

function detectInAppBrowserTip() {
    const ua = navigator.userAgent || "";
    const isInApp = /WhatsApp|FBAN|FBAV|Instagram|Telegram|wv\)/i.test(ua);
    const warnEl = document.getElementById('inapp-browser-warning');
    if (warnEl) warnEl.classList.toggle('hidden', !isInApp);
}

function initStaticUiCleanup() {
    ['daily-meet-sci', 'daily-meet-lit', 'general-drive-input', 'homework-drive-input'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => dirtyLinkInputs.add(id));
    });
    const daySel = document.getElementById('admin-edit-day-select');
    if (daySel) {
        daySel.addEventListener('change', () => {
            isScheduleEditorDirty = false;
            renderAdminScheduleEditor();
        });
    }
}

document.addEventListener('DOMContentLoaded', function() {
    applyDarkMode(safeParseJSON(localStorage.getItem('g10_dark_mode'), false));
    setupAppIconsAndPWA();
    initStaticUiCleanup();
    document.getElementById('prep-date').value = getTodayISO(0);
    document.getElementById('att-date-picker').value = getLastSchoolDayISO();
    document.getElementById('cloud-url').value = getActiveCloudUrl();
    const wUrlEl = document.getElementById('worker-url');
    if (wUrlEl) wUrlEl.value = getActiveWorkerUrl();
    detectInAppBrowserTip();
    updateDailyMeetInputsUI();
    renderSubjects();
    applyRoleUI();
    renderWeeklySchedule();
    renderLessons();
    renderStudents();
    renderQuizzes();
    renderNotifications();
    renderAdminScheduleEditor();
    renderAdminDashboard();

    if (currentRole === 'student' && !currentStudentProfile) {
        openStudentRegModal(false, false);
    }

    fetchFromCloud(false, true, false, true);

    checkSchoolBellSchedule();
    setInterval(checkSchoolBellSchedule, 20000);

    // مزامنة ذكية: تتوقف تلقائياً عندما يكون التطبيق بالخلفية
    setInterval(() => {
        if (!document.hidden && !isStaffLoggingIn && !isSyncingNow) {
            fetchFromCloud(false, true, false, false);
        }
    }, 30000);

    // تحديث فوري عند العودة للتطبيق + فحص تحديث Service Worker
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            if (!isStaffLoggingIn && !isSyncingNow) fetchFromCloud(false, true, false, false);
            if (swRegRef) swRegRef.update().catch(() => {});
        }
    });
});

// =========================================================================
// 11. القاعة المباشرة وروابط Google Drive
// =========================================================================
function setInputIfSafe(id, value) {
    const el = document.getElementById(id);
    if (!el) return;
    if (document.activeElement === el || dirtyLinkInputs.has(id)) return;
    el.value = value || "";
}

function updateDailyMeetInputsUI() {
    setInputIfSafe('daily-meet-sci', dailyMeetLinks.sci);
    setInputIfSafe('daily-meet-lit', dailyMeetLinks.lit);
    setInputIfSafe('general-drive-input', dailyMeetLinks.generalDrive);
    setInputIfSafe('homework-drive-input', dailyMeetLinks.homeworkDrive);

    const hwBtn = document.getElementById('homework-drive-btn');
    if (hwBtn) {
        if (sanitizeUrl(dailyMeetLinks.homeworkDrive)) {
            hwBtn.classList.remove('hidden');
            hwBtn.classList.add('flex');
        } else {
            hwBtn.classList.add('hidden');
            hwBtn.classList.remove('flex');
        }
    }
}

async function openGeneralDriveFolder() {
    const url = sanitizeUrl(dailyMeetLinks.generalDrive);
    if (!url) {
        if (currentRole === 'admin' || currentRole === 'teacher') {
            openInputModal({
                title: '📂 رابط مجلد Google Drive العام',
                subtitle: 'الصق رابط مجلد المنهاج والوظائف (يجب أن يبدأ بـ https://):',
                placeholder: 'https://drive.google.com/drive/folders/...',
                type: 'url',
                dir: 'ltr',
                onConfirm: async (inputUrl) => {
                    const clean = sanitizeUrl(inputUrl);
                    if (!clean) { showToast('رابط غير صالح — يجب أن يبدأ بـ https://', 'warning'); return; }
                    const res = await apiPost("update_drive_links", {
                        generalDrive: clean,
                        homeworkDrive: sanitizeUrl(dailyMeetLinks.homeworkDrive)
                    });
                    if (res.ok) {
                        dirtyLinkInputs.delete('general-drive-input');
                        await fetchFromCloud(false, true, false, true);
                        showToast('تم حفظ رابط مجلد Drive بنجاح ✓');
                        window.open(clean, '_blank', 'noopener,noreferrer');
                    } else {
                        showToast(res.error || 'تعذر الحفظ', 'error');
                    }
                }
            });
        } else {
            showToast('سيتم رفع رابط مجلد الـ Drive العام قريباً', 'info');
        }
        return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
}

function openHomeworkDriveFolder() {
    const url = sanitizeUrl(dailyMeetLinks.homeworkDrive);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
}

async function saveGeneralDriveLinks() {
    if (currentRole !== 'admin' && currentRole !== 'teacher') return;
    const generalDrive = document.getElementById('general-drive-input').value.trim();
    const homeworkDrive = document.getElementById('homework-drive-input').value.trim();
    if (generalDrive && !sanitizeUrl(generalDrive)) { showToast('رابط Drive العام يجب أن يبدأ بـ https://', 'warning'); return; }
    if (homeworkDrive && !sanitizeUrl(homeworkDrive)) { showToast('رابط الوظائف يجب أن يبدأ بـ https://', 'warning'); return; }

    const res = await apiPost("update_drive_links", { generalDrive, homeworkDrive });
    if (!res.ok) { showToast(res.error || 'تعذر حفظ الروابط', 'error'); return; }
    dirtyLinkInputs.delete('general-drive-input');
    dirtyLinkInputs.delete('homework-drive-input');
    await fetchFromCloud(false, true, false, true);
    showToast('تم حفظ وتعميم روابط مجلد الـ Drive العام بنجاح ✓');
}

async function saveDailyMeetLinks() {
    if (currentRole !== 'admin' && currentRole !== 'teacher' && currentRole !== 'broadcaster') return;
    const sci = document.getElementById('daily-meet-sci').value.trim();
    const lit = document.getElementById('daily-meet-lit').value.trim();
    if (!sanitizeUrl(sci)) { showToast('يرجى وضع رابط Google Meet صحيح يبدأ بـ https://', 'warning'); return; }
    if (lit && !sanitizeUrl(lit)) { showToast('رابط قاعة الأدبي يجب أن يبدأ بـ https://', 'warning'); return; }

    const res = await apiPost("update_daily_meet", { sci, lit });
    if (!res.ok) { showToast(res.error || 'تعذر حفظ الرابط', 'error'); return; }
    dirtyLinkInputs.delete('daily-meet-sci');
    dirtyLinkInputs.delete('daily-meet-lit');
    await fetchFromCloud(false, true, false, true);
    showToast('تم تثبيت رابط القاعة المباشرة لليوم الدراسي ✓');
}

async function joinDailyLiveRoom(branchType) {
    if (currentRole === 'student' && !currentStudentProfile) {
        openStudentRegModal(false, true, "⚠️ يرجى تسجيل الدخول برمزك أولاً قبل دخول القاعة.");
        return;
    }

    let targetUrl = sanitizeUrl(dailyMeetLinks.sci);
    if (branchType === 'أدبي' && sanitizeUrl(dailyMeetLinks.lit)) {
        targetUrl = sanitizeUrl(dailyMeetLinks.lit);
    }
    if (!targetUrl) { showToast('لم يتم تفعيل رابط القاعة المباشرة لهذا اليوم بعد!', 'warning'); return; }

    if (currentRole === 'student' && currentStudentProfile) {
        const res = await apiPost("student_mark_attendance", {
            code: currentStudentProfile.code,
            sessionId: MY_SESSION_ID,
            note: `متواجد في قاعة الدوام (${branchType})`
        }, true);
        if (res && res.sessionExpired) {
            clearLocalStudentSession("🔄 انتهت جلستك أو تم فتح حسابك من جهاز آخر، يرجى إعادة تسجيل الدخول.");
            return;
        }
    }
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
}

function shareDailyRoomWhatsApp() {
    const sciLink = sanitizeUrl(dailyMeetLinks.sci) || "https://meet.google.com/new";
    const today = getTodayISO(0);
    const appUrl = window.location.origin + window.location.pathname;
    let text = `🎓 *رابط الدوام المدرسي الافتراضي الموحد لليوم (${today})*\n` +
               `📌 يبقى هذا الرابط مفعلاً طوال اليوم الدراسي ويتبدل الأساتذة داخل القاعة حسب برنامج الحصص:\n\n` +
               `🔬 *رابط قاعة Google Meet:*\n${sciLink}`;
    if (sanitizeUrl(dailyMeetLinks.lit)) text += `\n\n📖 *رابط قاعة الأدبي:*\n${sanitizeUrl(dailyMeetLinks.lit)}`;
    if (sanitizeUrl(dailyMeetLinks.generalDrive)) text += `\n\n📂 *مجلد المواد والوظائف (Drive):*\n${sanitizeUrl(dailyMeetLinks.generalDrive)}`;
    text += `\n\n📱 *الدخول للمنصة:*\n${appUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

// =========================================================================
// 12. دخول الطلاب ولابتوبات البث (H)
// =========================================================================
function updateStudentPreviewByCode(cleanCode) {
    const namePreview = document.getElementById('reg-official-name-preview');
    const branchPreview = document.getElementById('reg-official-branch-preview');
    if (!namePreview || !branchPreview) return;

    clearTimeout(lookupDebounceTimer);

    if (!cleanCode) {
        namePreview.innerText = "يُعرض تلقائياً عند مطابقة الرمز";
        branchPreview.innerText = "-";
        return;
    }

    if (!/^A\d+$/.test(cleanCode)) {
        namePreview.innerText = "بانتظار إدخال رمز صحيح (مثل A101)";
        branchPreview.innerText = "-";
        return;
    }

    namePreview.innerText = "⏳ جارٍ التحقق...";
    branchPreview.innerText = "-";

    lookupDebounceTimer = setTimeout(async () => {
        const currentVal = normalizeSecretText(document.getElementById('reg-student-code')?.value);
        if (currentVal !== cleanCode) return;
        const res = await apiPost("student_lookup", { code: cleanCode }, true);
        if (normalizeSecretText(document.getElementById('reg-student-code')?.value) !== cleanCode) return;
        if (res && res.ok && res.found) {
            namePreview.innerText = res.name || "";
            branchPreview.innerText = res.branch || "علمي";
        } else if (res && res.ok) {
            namePreview.innerText = "غير موجود في القائمة المعتمدة";
            branchPreview.innerText = "-";
        } else {
            namePreview.innerText = "يُتحقق منه عند الضغط على تسجيل الدخول";
            branchPreview.innerText = "-";
        }
    }, 450);
}

function checkSecretHostCode(val) {
    const clean = normalizeSecretText(val);
    const pinWrapper = document.getElementById('secret-host-pin-wrapper');
    const pinInput = document.getElementById('reg-secret-host-pin');
    const officialWrapper = document.getElementById('reg-official-info-wrapper');

    if (clean.startsWith('H')) {
        pinWrapper.classList.remove('hidden');
        pinInput.required = true;
        if (officialWrapper) officialWrapper.classList.add('hidden');
    } else {
        pinWrapper.classList.add('hidden');
        pinInput.required = false;
        pinInput.value = '';
        if (officialWrapper) officialWrapper.classList.remove('hidden');
        updateStudentPreviewByCode(clean);
    }
}

function clearLocalStudentSession(warningMsg) {
    localStorage.removeItem('g10_student_profile');
    saveSessionId("");
    currentStudentProfile = null;
    updateHeaderButtons();
    updateStudentBarUI();
    openStudentRegModal(false, true, warningMsg);
}

function openStudentRegModal(allowClose = false, showSecurityWarning = false, customMsg = "") {
    if (isStaffLoggingIn || currentRole !== 'student') return;
    const modal = document.getElementById('student-reg-modal');
    const closeBtn = document.getElementById('close-reg-btn');
    const secAlert = document.getElementById('reg-security-alert');

    closeBtn.classList.toggle('hidden', !(allowClose && currentStudentProfile));

    if (showSecurityWarning) {
        secAlert.innerText = customMsg || "⚠️ يرجى إدخال رمز الطالب المعتمد من الإدارة (A...) للمتابعة.";
        secAlert.classList.remove('hidden');
    } else {
        secAlert.classList.add('hidden');
    }

    const codeInput = document.getElementById('reg-student-code');
    if (currentStudentProfile) codeInput.value = currentStudentProfile.code;
    checkSecretHostCode(codeInput.value);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function closeStudentRegModal() {
    if (currentRole === 'student' && !currentStudentProfile) {
        showToast('يرجى إدخال رمز الطالب المعتمد من الإدارة (A...) أولاً!', 'warning');
        return;
    }
    document.getElementById('student-reg-modal').classList.add('hidden');
    document.getElementById('student-reg-modal').classList.remove('flex');
}

function switchFromRegToStaff(mode) {
    isStaffLoggingIn = true;
    document.getElementById('student-reg-modal').classList.add('hidden');
    document.getElementById('student-reg-modal').classList.remove('flex');
    openLoginModal(mode);
}

async function saveStudentFirstTime(event) {
    event.preventDefault();
    const btn = document.getElementById('reg-submit-btn');
    const secAlert = document.getElementById('reg-security-alert');
    secAlert.classList.add('hidden');
    const code = normalizeSecretText(document.getElementById('reg-student-code').value);

    // 1) لابتوبات البث المخفية (H)
    if (code.startsWith('H')) {
        if (!/^H\d+$/.test(code)) { showToast('صيغة الرمز غير صحيحة!', 'warning'); return; }
        const secretPin = document.getElementById('reg-secret-host-pin').value.trim();
        if (!secretPin) { showToast('يرجى إدخال كلمة المرور الخاصة بهذا الرمز!', 'warning'); return; }

        isStaffLoggingIn = true;
        btn.disabled = true;
        btn.innerText = "⏳ جارٍ تسجيل الدخول...";

        const res = await apiPost("staff_login", {
            mode: "broadcaster",
            hostCode: code,
            pin: secretPin,
            deviceId: THIS_DEVICE_ID
        });

        btn.disabled = false;
        btn.innerText = "✅ تسجيل الدخول وتفعيل الجلسة";

        if (!res.ok) {
            isStaffLoggingIn = false;
            secAlert.innerText = res.error || "❌ الرمز أو كلمة المرور غير صحيحة!";
            secAlert.classList.remove('hidden');
            return;
        }

        staffAuthToken = res.token;
        currentRole = "broadcaster";
        currentTeacherName = res.name;
        currentHostCode = res.hostCode;
        sessionStorage.setItem('g10_staff_session', JSON.stringify({
            role: 'broadcaster', name: res.name, hostCode: res.hostCode, token: res.token
        }));

        isStaffLoggingIn = false;
        document.getElementById('reg-secret-host-pin').value = '';
        document.getElementById('student-reg-modal').classList.add('hidden');
        document.getElementById('student-reg-modal').classList.remove('flex');
        applyRoleUI();
        showToast(`مرحباً بجهاز البث: ${res.name} 💻`);
        await fetchFromCloud(false, true, false, true);
        return;
    }

    // 2) دخول الطالب
    if (!/^A\d+$/.test(code)) {
        showToast('يرجى إدخال رمز طالب صحيح يبدأ بحرف A وبجانبه رقم (مثال: A101)', 'warning');
        return;
    }

    btn.disabled = true;
    btn.innerText = "⏳ جارٍ تسجيل الدخول...";

    const res = await apiPost("student_login", {
        code: code,
        deviceId: THIS_DEVICE_ID,
        source: "main"
    });

    btn.disabled = false;
    btn.innerText = "✅ تسجيل الدخول وتفعيل الجلسة";

    if (!res.ok) {
        secAlert.innerText = res.error || "⛔ تعذر تسجيل الدخول، يرجى التحقق من الرمز أو الاتصال.";
        secAlert.classList.remove('hidden');
        return;
    }

    saveSessionId(res.sessionId);
    currentStudentProfile = res.profile;
    localStorage.setItem('g10_student_profile', JSON.stringify(currentStudentProfile));

    updateHeaderButtons();
    updateStudentBarUI();
    renderWeeklySchedule();
    closeStudentRegModal();

    showToast(`أهلاً بك يا ${res.profile.name} 🎓${res.switchNotice ? ' • ' + res.switchNotice : ''}`);
    if (deviceNotifEnabled) subscribeWebPushOnWorker(true);
    fetchFromCloud(false, true, false, true);
}

function updateStudentBarUI() {
    const bar = document.getElementById('student-info-bar');
    const lockBadge = document.getElementById('device-lock-badge');
    if (lockBadge) lockBadge.innerText = "جلسة نشطة";

    if (currentRole === 'teacher') {
        const subPart = currentTeacherSubject ? ` • <span class="text-lms-primary dark:text-indigo-300">${escapeHtml(currentTeacherSubject)}</span>` : '';
        bar.innerHTML = `<b class="text-amber-700 dark:text-amber-300">${escapeHtml(currentTeacherName)}</b>${subPart}`;
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentRole === 'broadcaster') {
        bar.innerHTML = `<b class="text-cyan-700 dark:text-cyan-300">${escapeHtml(currentTeacherName)}</b> • <span class="font-mono">${escapeHtml(currentHostCode)}</span>`;
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentRole === 'admin') {
        bar.innerHTML = `<b class="text-rose-700 dark:text-rose-300">المدير العام — صلاحية كاملة 👑</b>`;
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentStudentProfile) {
        bar.innerHTML = `<b>${escapeHtml(currentStudentProfile.name)}</b> • <b class="text-lms-primary dark:text-amber-300 font-mono">${escapeHtml(currentStudentProfile.code)}</b> • <b class="text-emerald-700 dark:text-emerald-300">${escapeHtml(currentStudentProfile.branch)}</b>`;
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else {
        bar.innerText = "الصف العاشر (علمي / أدبي) - المنهاج السوري";
        if (lockBadge) lockBadge.classList.add('hidden');
    }
}

// =========================================================================
// 13. البرنامج التفاعلي الأسبوعي المستقل للعلمي والأدبي + محرر المدير
// =========================================================================
function isSameSlotData(a, b) {
    if (!a || !b) return false;
    const aFree = !a.subject || a.subject === "فراغ";
    const bFree = !b.subject || b.subject === "فراغ";
    if (aFree || bFree) return false;
    return a.subject === b.subject && normalizeArabicName(a.teacher) === normalizeArabicName(b.teacher);
}

function renderWeeklySchedule() {
    const branchFilterEl = document.getElementById('schedule-branch-filter');
    if (!branchFilterEl) return;

    if (currentRole === 'student' && currentStudentProfile && branchFilterEl.dataset.autoSet !== currentStudentProfile.code) {
        branchFilterEl.value = currentStudentProfile.branch || "علمي";
        branchFilterEl.dataset.autoSet = currentStudentProfile.code;
    }
    const branchFilter = branchFilterEl.value;
    const times = weeklySchedule.periodTimes || defaultPeriodTimes;

    const tabsEl = document.getElementById('schedule-days-tabs');
    tabsEl.innerHTML = WEEK_DAYS.map((dayName, idx) => {
        const isToday = (idx === jsDayNow);
        const isSelected = (idx === selectedScheduleDay);
        const cls = isSelected
            ? 'bg-lms-primary text-white shadow-md'
            : (isToday ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40' : 'bg-indigo-50/70 dark:bg-indigo-950/60 text-slate-700 dark:text-slate-200');
        return `<button type="button" onclick="selectScheduleDay(${idx})" class="${cls} px-4 py-2 rounded-2xl text-xs font-extrabold transition flex items-center gap-1.5 shrink-0">
            <span>${escapeHtml(dayName)}</span>
            ${isToday ? '<span class="w-2 h-2 rounded-full bg-emerald-400"></span>' : ''}
        </button>`;
    }).join('');

    const cardsWrap = document.getElementById('schedule-selected-day-cards');
    const dk = String(selectedScheduleDay);
    const sciDay = weeklySchedule.sci[dk] || createEmptyBranchSlots();
    const litDay = weeklySchedule.lit[dk] || createEmptyBranchSlots();

    const matchesTeacher = (slot) => {
        if (!filterOnlyMyClasses || currentRole !== 'teacher') return true;
        return normalizeArabicName(slot.teacher) === normalizeArabicName(currentTeacherName);
    };

    function buildSingleBranchCard(pIdx, slot, branchKey, branchLabel) {
        const isFree = !slot || !slot.subject || slot.subject === "فراغ";
        if (filterOnlyMyClasses && currentRole === 'teacher' && (isFree || !matchesTeacher(slot))) return '';

        if (isFree) {
            return `<div class="p-4 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 flex flex-col justify-between">
                <div class="flex justify-between items-center text-xs text-slate-500 font-bold mb-2">
                    <span>الحصة ${pIdx + 1}</span>
                    <span dir="ltr" class="font-mono bg-slate-200 dark:bg-slate-800 px-2 py-0.5 rounded-lg">${escapeHtml(times[pIdx] || '')}</span>
                </div>
                <div class="text-center py-2"><span class="text-lg">🌿</span><h4 class="font-extrabold text-slate-500 text-xs">حصة فراغ</h4></div>
            </div>`;
        }

        const bBadge = branchLabel === "أدبي"
            ? `<span class="bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] px-2.5 py-0.5 rounded-full font-bold">أدبي</span>`
            : (branchLabel === "مشترك"
                ? `<span class="bg-purple-500/15 text-purple-800 dark:text-purple-300 text-[11px] px-2.5 py-0.5 rounded-full font-bold">مشترك</span>`
                : `<span class="bg-sky-500/15 text-sky-800 dark:text-sky-300 text-[11px] px-2.5 py-0.5 rounded-full font-bold">علمي</span>`);

        return `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, '${branchKey}')" class="cursor-pointer lms-card p-4 rounded-2xl hover:shadow-md transition flex flex-col justify-between">
            <div class="flex justify-between items-center text-xs mb-2">
                <div class="flex items-center gap-1.5">
                    <span class="font-extrabold text-lms-primary dark:text-indigo-300 bg-indigo-500/10 px-2.5 py-0.5 rounded-full">الحصة ${pIdx + 1}</span>
                    ${bBadge}
                </div>
                <span dir="ltr" class="font-mono text-[11px] text-slate-500 dark:text-slate-400 font-bold">${escapeHtml(times[pIdx] || '')}</span>
            </div>
            <div class="mb-2.5">
                <h4 class="text-base font-extrabold text-indigo-950 dark:text-white">${escapeHtml(slot.subject)}</h4>
                <p class="text-xs text-slate-500 dark:text-slate-300 font-semibold mt-0.5">👨‍🏫 ${escapeHtml(slot.teacher || 'أستاذ المادة')}</p>
            </div>
            <div class="flex justify-end pt-2 border-t border-indigo-500/10 text-xs">
                <span class="bg-indigo-500/10 text-lms-primary dark:text-indigo-300 px-3 py-1 rounded-xl font-extrabold">عرض الدروس ←</span>
            </div>
        </div>`;
    }

    function buildSlotCard(pIdx) {
        const sSci = sciDay[pIdx] || { subject: "فراغ", teacher: "" };
        const sLit = litDay[pIdx] || { subject: "فراغ", teacher: "" };

        if (branchFilter === "علمي") return buildSingleBranchCard(pIdx, sSci, 'sci', 'علمي');
        if (branchFilter === "أدبي") return buildSingleBranchCard(pIdx, sLit, 'lit', 'أدبي');

        const sciFree = !sSci.subject || sSci.subject === "فراغ";
        const litFree = !sLit.subject || sLit.subject === "فراغ";

        if (sciFree && litFree) return filterOnlyMyClasses && currentRole === 'teacher' ? '' : buildSingleBranchCard(pIdx, sSci, 'sci', 'علمي');
        if (isSameSlotData(sSci, sLit)) return buildSingleBranchCard(pIdx, sSci, 'sci', 'مشترك');

        const showSci = !sciFree && matchesTeacher(sSci);
        const showLit = !litFree && matchesTeacher(sLit);
        if (filterOnlyMyClasses && currentRole === 'teacher' && !showSci && !showLit) return '';

        const sciBlock = sciFree
            ? `<div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-400 flex items-center justify-between"><span class="bg-sky-500/10 text-sky-700 dark:text-sky-300 px-2 py-0.5 rounded-full font-bold text-[10px]">علمي</span><span>فراغ</span></div>`
            : `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, 'sci')" class="cursor-pointer p-2.5 rounded-xl bg-sky-500/10 hover:bg-sky-500/15 border border-sky-500/25 transition">
                <div class="flex items-center justify-between gap-1">
                    <span class="font-extrabold text-indigo-950 dark:text-white text-sm">${escapeHtml(sSci.subject)}</span>
                    <span class="bg-sky-500/20 text-sky-800 dark:text-sky-200 text-[10px] px-2 py-0.5 rounded-full font-bold">🔬 علمي</span>
                </div>
                <div class="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">👨‍🏫 ${escapeHtml(sSci.teacher || 'أستاذ المادة')}</div>
            </div>`;

        const litBlock = litFree
            ? `<div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-400 flex items-center justify-between"><span class="bg-amber-500/10 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full font-bold text-[10px]">أدبي</span><span>فراغ</span></div>`
            : `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, 'lit')" class="cursor-pointer p-2.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/25 transition">
                <div class="flex items-center justify-between gap-1">
                    <span class="font-extrabold text-indigo-950 dark:text-white text-sm">${escapeHtml(sLit.subject)}</span>
                    <span class="bg-amber-500/20 text-amber-800 dark:text-amber-200 text-[10px] px-2 py-0.5 rounded-full font-bold">📖 أدبي</span>
                </div>
                <div class="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">👨‍🏫 ${escapeHtml(sLit.teacher || 'أستاذ المادة')}</div>
            </div>`;

        return `<div class="lms-card p-3.5 rounded-2xl flex flex-col gap-2">
            <div class="flex justify-between items-center text-xs pb-1.5 border-b border-indigo-500/10">
                <span class="font-extrabold text-lms-primary dark:text-indigo-300">الحصة ${pIdx + 1}</span>
                <span dir="ltr" class="font-mono bg-indigo-500/10 text-lms-primary dark:text-indigo-200 px-2 py-0.5 rounded-lg font-bold">${escapeHtml(times[pIdx] || '')}</span>
            </div>
            ${(!filterOnlyMyClasses || currentRole !== 'teacher' || showSci) ? sciBlock : ''}
            ${(!filterOnlyMyClasses || currentRole !== 'teacher' || showLit) ? litBlock : ''}
        </div>`;
    }

    const g1 = [buildSlotCard(0), buildSlotCard(1)].filter(Boolean).join('');
    const g2 = [buildSlotCard(2), buildSlotCard(3)].filter(Boolean).join('');
    const g3 = [buildSlotCard(4), buildSlotCard(5)].filter(Boolean).join('');

    if (!g1 && !g2 && !g3) {
        cardsWrap.innerHTML = `<div class="lms-card p-6 text-center text-slate-400 text-xs rounded-2xl">لا توجد حصص مطابقة للفلتر في هذا اليوم.</div>`;
    } else {
        cardsWrap.innerHTML = `
            ${g1 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g1}</div>` : ''}
            <div class="bg-amber-500/15 border border-amber-500/35 text-amber-900 dark:text-amber-200 rounded-2xl px-4 py-2.5 text-xs font-extrabold flex flex-wrap justify-between items-center gap-2">
                <span>☕ الاستراحة الأولى (15 دقيقة)</span>
                <span dir="ltr" class="font-mono bg-amber-500/20 px-2.5 py-0.5 rounded-lg">${BREAK_1_TIME}</span>
            </div>
            ${g2 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g2}</div>` : ''}
            <div class="bg-amber-500/15 border border-amber-500/35 text-amber-900 dark:text-amber-200 rounded-2xl px-4 py-2.5 text-xs font-extrabold flex flex-wrap justify-between items-center gap-2">
                <span>☕ الاستراحة الثانية (15 دقيقة)</span>
                <span dir="ltr" class="font-mono bg-amber-500/20 px-2.5 py-0.5 rounded-lg">${BREAK_2_TIME}</span>
            </div>
            ${g3 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g3}</div>` : ''}
        `;
    }

    const thead = document.getElementById('schedule-full-thead');
    const tbody = document.getElementById('schedule-full-tbody');

    thead.innerHTML = `<tr class="bg-lms-navy text-white">
        <th class="p-2.5 text-right">اليوم</th>
        <th class="p-2">الحصة 1<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[0])}</span></th>
        <th class="p-2">الحصة 2<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[1])}</span></th>
        <th class="p-2 bg-amber-600/40 text-amber-200">استراحة 1<br><span dir="ltr" class="text-[10px] font-mono">${BREAK_1_TIME}</span></th>
        <th class="p-2">الحصة 3<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[2])}</span></th>
        <th class="p-2">الحصة 4<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[3])}</span></th>
        <th class="p-2 bg-amber-600/40 text-amber-200">استراحة 2<br><span dir="ltr" class="text-[10px] font-mono">${BREAK_2_TIME}</span></th>
        <th class="p-2">الحصة 5<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[4])}</span></th>
        <th class="p-2">الحصة 6<br><span dir="ltr" class="text-[10px] text-amber-300 font-mono">${escapeHtml(times[5])}</span></th>
    </tr>`;

    tbody.innerHTML = WEEK_DAYS.map((dayName, dIdx) => {
        const isToday = (dIdx === jsDayNow);
        const sArr = weeklySchedule.sci[String(dIdx)] || createEmptyBranchSlots();
        const lArr = weeklySchedule.lit[String(dIdx)] || createEmptyBranchSlots();

        const buildCell = (p) => {
            const sSci = sArr[p] || { subject: "فراغ", teacher: "" };
            const sLit = lArr[p] || { subject: "فراغ", teacher: "" };

            if (branchFilter === "علمي" || branchFilter === "أدبي") {
                const bk = branchFilter === "أدبي" ? 'lit' : 'sci';
                const s = bk === 'lit' ? sLit : sSci;
                const isFree = !s.subject || s.subject === "فراغ";
                if (isFree) return `<td class="p-2 text-slate-400 border-r border-indigo-500/10">فراغ</td>`;
                return `<td onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, '${bk}')" class="p-2 border-r border-indigo-500/10 cursor-pointer hover:bg-indigo-500/10 transition">
                    <div class="font-extrabold">${escapeHtml(s.subject)}</div>
                    <div class="text-[10px] text-slate-500 dark:text-slate-400">${escapeHtml(s.teacher || '')}</div>
                </td>`;
            }

            const sciFree = !sSci.subject || sSci.subject === "فراغ";
            const litFree = !sLit.subject || sLit.subject === "فراغ";
            if (sciFree && litFree) return `<td class="p-2 text-slate-400 border-r border-indigo-500/10">فراغ</td>`;
            if (isSameSlotData(sSci, sLit)) {
                return `<td onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'sci')" class="p-2 border-r border-indigo-500/10 cursor-pointer hover:bg-indigo-500/10 transition">
                    <div class="font-extrabold">${escapeHtml(sSci.subject)}</div>
                    <div class="text-[10px] text-slate-500 dark:text-slate-400">${escapeHtml(sSci.teacher || '')}</div>
                    <div class="text-[9px] font-bold text-purple-600 dark:text-purple-300">مشترك</div>
                </td>`;
            }
            return `<td class="p-1.5 border-r border-indigo-500/10 align-top space-y-1">
                ${!sciFree ? `<div onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'sci')" class="cursor-pointer bg-sky-500/10 rounded p-1"><div class="text-[9px] font-bold text-sky-700 dark:text-sky-300">علمي</div><div class="font-extrabold text-[11px]">${escapeHtml(sSci.subject)}</div></div>` : ''}
                ${!litFree ? `<div onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'lit')" class="cursor-pointer bg-amber-500/10 rounded p-1"><div class="text-[9px] font-bold text-amber-700 dark:text-amber-300">أدبي</div><div class="font-extrabold text-[11px]">${escapeHtml(sLit.subject)}</div></div>` : ''}
            </td>`;
        };

        return `<tr class="${isToday ? 'bg-emerald-500/10' : ''}">
            <td class="p-2.5 text-right font-extrabold whitespace-nowrap">${escapeHtml(dayName)} ${isToday ? '🟢' : ''}</td>
            ${buildCell(0)}${buildCell(1)}
            <td class="p-1.5 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-bold text-[10px] border-r border-amber-500/20">☕ 15 د</td>
            ${buildCell(2)}${buildCell(3)}
            <td class="p-1.5 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-bold text-[10px] border-r border-amber-500/20">☕ 15 د</td>
            ${buildCell(4)}${buildCell(5)}
        </tr>`;
    }).join('');

    renderTodayQuickStrip();
}

function renderTodayQuickStrip() {
    const strip = document.getElementById('today-quick-strip');
    if (!strip) return;
    const isWeekend = (jsDayNow === 5 || jsDayNow === 6);
    const displayDayIdx = isWeekend ? 0 : jsDayNow;
    const dk = String(displayDayIdx);
    const sciDay = weeklySchedule.sci[dk] || createEmptyBranchSlots();
    const litDay = weeklySchedule.lit[dk] || createEmptyBranchSlots();
    const times = weeklySchedule.periodTimes || defaultPeriodTimes;
    const studentBranch = (currentRole === 'student' && currentStudentProfile) ? (currentStudentProfile.branch || "علمي") : "الكل";

    let pills = '';
    for (let idx = 0; idx < 6; idx++) {
        if (idx === 2) pills += `<span class="bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25 px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0">☕ استراحة 09:30</span>`;
        if (idx === 4) pills += `<span class="bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25 px-2.5 py-1 rounded-xl text-[11px] font-bold shrink-0">☕ استراحة 11:15</span>`;
        const startT = (times[idx] || '').split('-')[0].trim();

        if (studentBranch === "علمي" || studentBranch === "أدبي") {
            const bk = studentBranch === "أدبي" ? 'lit' : 'sci';
            const s = bk === 'lit' ? litDay[idx] : sciDay[idx];
            const isFree = !s || !s.subject || s.subject === "فراغ";
            pills += isFree
                ? `<span class="bg-slate-100 dark:bg-slate-800/70 text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 px-2.5 py-1 rounded-xl text-xs shrink-0">ح${idx + 1}: فراغ</span>`
                : `<button type="button" onclick="jumpToSubjectFromSlot(${displayDayIdx}, ${idx}, '${bk}')" class="bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-950 dark:text-indigo-100 border border-indigo-500/20 px-3 py-1 rounded-xl text-xs font-bold transition shrink-0"><span class="text-lms-primary dark:text-amber-300">ح${idx + 1}</span> (${escapeHtml(startT)}): ${escapeHtml(s.subject)}</button>`;
        } else {
            const sSci = sciDay[idx] || { subject: "فراغ", teacher: "" };
            const sLit = litDay[idx] || { subject: "فراغ", teacher: "" };
            const sciFree = !sSci.subject || sSci.subject === "فراغ";
            const litFree = !sLit.subject || sLit.subject === "فراغ";
            if (sciFree && litFree) {
                pills += `<span class="bg-slate-100 dark:bg-slate-800/70 text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 px-2.5 py-1 rounded-xl text-xs shrink-0">ح${idx + 1}: فراغ</span>`;
            } else if (isSameSlotData(sSci, sLit)) {
                pills += `<button type="button" onclick="jumpToSubjectFromSlot(${displayDayIdx}, ${idx}, 'sci')" class="bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-950 dark:text-indigo-100 border border-indigo-500/20 px-3 py-1 rounded-xl text-xs font-bold transition shrink-0"><span class="text-lms-primary dark:text-amber-300">ح${idx + 1}</span> (${escapeHtml(startT)}): ${escapeHtml(sSci.subject)}</button>`;
            } else {
                const labelParts = [];
                if (!sciFree) labelParts.push(`علمي: ${escapeHtml(sSci.subject)}`);
                if (!litFree) labelParts.push(`أدبي: ${escapeHtml(sLit.subject)}`);
                pills += `<button type="button" onclick="openTabById('schedule-tab')" class="bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-950 dark:text-indigo-100 border border-indigo-500/20 px-3 py-1 rounded-xl text-xs font-bold transition shrink-0"><span class="text-lms-primary dark:text-amber-300">ح${idx + 1}</span> (${escapeHtml(startT)}): ${labelParts.join(' | ')}</button>`;
            }
        }
    }

    strip.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <span class="text-xs font-extrabold text-indigo-950 dark:text-indigo-100">⚡ ${isWeekend ? 'عطلة رسمية — برنامج يوم الأحد القادم:' : 'حصص اليوم (' + escapeHtml(WEEK_DAYS[displayDayIdx]) + '):'}</span>
            <button type="button" onclick="openTabById('schedule-tab')" class="text-xs text-lms-primary dark:text-amber-300 font-extrabold hover:underline">البرنامج الكامل ↗</button>
        </div>
        <div class="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">${pills}</div>
    `;
}

function selectScheduleDay(dayIdx) {
    userPickedScheduleDay = true;
    selectedScheduleDay = dayIdx;
    renderWeeklySchedule();
}

function toggleMyClassesFilter() {
    filterOnlyMyClasses = !filterOnlyMyClasses;
    const btn = document.getElementById('schedule-my-classes-btn');
    if (btn) {
        btn.className = filterOnlyMyClasses
            ? "staff-only bg-amber-500 text-indigo-950 px-3 py-2 rounded-xl text-xs font-extrabold transition shadow"
            : "staff-only bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-3 py-2 rounded-xl text-xs font-extrabold transition";
    }
    renderWeeklySchedule();
}

function jumpToSubjectFromSlot(dayIdx, periodIdx, branchKey = 'sci') {
    const bk = branchKey === 'lit' ? 'lit' : 'sci';
    const slots = weeklySchedule[bk] && weeklySchedule[bk][String(dayIdx)];
    if (slots && slots[periodIdx] && slots[periodIdx].subject && slots[periodIdx].subject !== "فراغ") {
        filterLessons(slots[periodIdx].subject);
        openTabById('subjects-tab');
    }
}

function copySciToLitSlot(p) {
    const sciSub = document.getElementById(`ed-sci-sub-${p}`);
    const sciTeacher = document.getElementById(`ed-sci-teacher-${p}`);
    const litSub = document.getElementById(`ed-lit-sub-${p}`);
    const litTeacher = document.getElementById(`ed-lit-teacher-${p}`);
    if (sciSub && litSub) litSub.value = sciSub.value;
    if (sciTeacher && litTeacher) litTeacher.value = sciTeacher.value;
    isScheduleEditorDirty = true;
}

function renderAdminScheduleEditor() {
    const daySelect = document.getElementById('admin-edit-day-select');
    const container = document.getElementById('admin-schedule-editor-rows');
    if (!daySelect || !container) return;

    const dayKey = daySelect.value;
    const sciSlots = weeklySchedule.sci[dayKey] || createEmptyBranchSlots();
    const litSlots = weeklySchedule.lit[dayKey] || createEmptyBranchSlots();
    const times = weeklySchedule.periodTimes || defaultPeriodTimes;

    let subjectOpts = `<option value="فراغ">🌿 حصة فراغ</option>`;
    syrianG10Subjects.forEach(s => {
        subjectOpts += `<option value="${escapeHtml(s.name)}">${escapeHtml(s.name)}</option>`;
    });

    container.innerHTML = '';
    for (let p = 0; p < 6; p++) {
        if (p === 2) container.innerHTML += `<div class="bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 rounded-xl px-3 py-1.5 text-xs font-extrabold text-center">☕ الاستراحة الأولى (${BREAK_1_TIME} — 15 دقيقة)</div>`;
        if (p === 4) container.innerHTML += `<div class="bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 rounded-xl px-3 py-1.5 text-xs font-extrabold text-center">☕ الاستراحة الثانية (${BREAK_2_TIME} — 15 دقيقة)</div>`;
        const sSci = sciSlots[p] || { subject: "فراغ", teacher: "" };
        const sLit = litSlots[p] || { subject: "فراغ", teacher: "" };

        container.innerHTML += `
            <div class="bg-indigo-500/5 p-3 rounded-2xl border border-indigo-500/15 space-y-2 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-indigo-500/15">
                    <div class="flex items-center gap-2">
                        <span class="font-extrabold text-lms-primary dark:text-indigo-200 text-sm">الحصة ${p + 1}</span>
                        <input type="text" id="ed-time-${p}" dir="ltr" value="${escapeHtml(times[p] || defaultPeriodTimes[p])}" oninput="isScheduleEditorDirty=true" class="w-32 border rounded-xl px-2 py-1 text-center font-mono font-bold">
                    </div>
                    <button type="button" onclick="copySciToLitSlot(${p})" class="bg-indigo-500/15 hover:bg-indigo-500/25 text-lms-primary dark:text-indigo-200 px-2.5 py-1 rounded-xl font-bold transition">= نفس العلمي للأدبي</button>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-sky-500/10 p-2 rounded-xl border border-sky-500/20">
                    <div class="md:col-span-2 font-extrabold text-sky-800 dark:text-sky-300">🔬 العلمي</div>
                    <div class="md:col-span-5"><select id="ed-sci-sub-${p}" onchange="isScheduleEditorDirty=true" class="w-full border rounded-xl p-2 font-bold">${subjectOpts}</select></div>
                    <div class="md:col-span-5"><input type="text" id="ed-sci-teacher-${p}" value="${escapeHtml(sSci.teacher || '')}" oninput="isScheduleEditorDirty=true" placeholder="اسم أستاذ العلمي" class="w-full border rounded-xl p-2"></div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-amber-500/10 p-2 rounded-xl border border-amber-500/20">
                    <div class="md:col-span-2 font-extrabold text-amber-800 dark:text-amber-300">📖 الأدبي</div>
                    <div class="md:col-span-5"><select id="ed-lit-sub-${p}" onchange="isScheduleEditorDirty=true" class="w-full border rounded-xl p-2 font-bold">${subjectOpts}</select></div>
                    <div class="md:col-span-5"><input type="text" id="ed-lit-teacher-${p}" value="${escapeHtml(sLit.teacher || '')}" oninput="isScheduleEditorDirty=true" placeholder="اسم أستاذ الأدبي" class="w-full border rounded-xl p-2"></div>
                </div>
            </div>`;
    }

    for (let p = 0; p < 6; p++) {
        const sSci = sciSlots[p] || { subject: "فراغ", teacher: "" };
        const sLit = litSlots[p] || { subject: "فراغ", teacher: "" };
        document.getElementById(`ed-sci-sub-${p}`).value = sSci.subject || "فراغ";
        document.getElementById(`ed-lit-sub-${p}`).value = sLit.subject || "فراغ";
    }
}

async function saveAdminDaySchedule() {
    if (currentRole !== 'admin') return;
    const btn = document.getElementById('save-schedule-btn');
    const dayKey = document.getElementById('admin-edit-day-select').value;
    const periodTimes = [], sciSlots = [], litSlots = [];

    for (let p = 0; p < 6; p++) {
        periodTimes.push(document.getElementById(`ed-time-${p}`).value.trim() || defaultPeriodTimes[p]);
        const sciSub = document.getElementById(`ed-sci-sub-${p}`).value;
        const litSub = document.getElementById(`ed-lit-sub-${p}`).value;
        sciSlots.push({ subject: sciSub, teacher: sciSub === "فراغ" ? "" : document.getElementById(`ed-sci-teacher-${p}`).value.trim() });
        litSlots.push({ subject: litSub, teacher: litSub === "فراغ" ? "" : document.getElementById(`ed-lit-teacher-${p}`).value.trim() });
    }

    if (btn) { btn.disabled = true; btn.innerText = "⬆️ جارٍ الحفظ..."; }
    const res = await apiPost("save_schedule_day", { dayKey, periodTimes, sciSlots, litSlots });
    if (btn) { btn.disabled = false; btn.innerText = "💾 حفظ وتعميم برنامج هذا اليوم في السحابة"; }

    if (!res.ok) { showToast(res.error || 'تعذر حفظ البرنامج', 'error'); return; }
    isScheduleEditorDirty = false;
    await fetchFromCloud(false, true, false, true);
    showToast(`تم حفظ برنامج يوم (${WEEK_DAYS[Number(dayKey)]}) للشعبتين بنجاح ✓`);
}

// =========================================================================
// 14. دخول الأساتذة والمدير والتنقل بين التبويبات
// =========================================================================
async function openLoginModal(mode) {
    isStaffLoggingIn = true;
    loginMode = mode;
    const modal = document.getElementById('login-modal');
    const tFields = document.getElementById('teacher-login-fields');
    const aFields = document.getElementById('admin-login-fields');
    const title = document.getElementById('login-modal-title');
    const submitBtn = document.getElementById('staff-login-submit-btn');
    document.getElementById('staff-security-alert').classList.add('hidden');

    document.getElementById('student-reg-modal').classList.add('hidden');
    document.getElementById('student-reg-modal').classList.remove('flex');
    tFields.classList.add('hidden');
    aFields.classList.add('hidden');
    if (submitBtn) submitBtn.innerText = "تسجيل الدخول";

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    if (mode === 'teacher') {
        title.innerText = "👨‍🏫 دخول الأستاذ";
        tFields.classList.remove('hidden');
        const select = document.getElementById('login-teacher-select');
        select.innerHTML = '<option value="">⏳ جارٍ جلب قائمة الأساتذة...</option>';
        document.getElementById('login-teacher-pin').value = '';
        await fetchFromCloud(false, true, true, true);
        select.innerHTML = teachers.map((t, i) => `<option value="${i}">${escapeHtml(t.name)} (${escapeHtml(t.subject)})</option>`).join('');
    } else {
        title.innerText = "👑 دخول المدير العام";
        aFields.classList.remove('hidden');
        document.getElementById('login-admin-pin').value = '';
    }
}

function closeLoginModalSuccess() {
    isStaffLoggingIn = false;
    document.getElementById('login-modal').classList.add('hidden');
    document.getElementById('login-modal').classList.remove('flex');
    document.getElementById('student-reg-modal').classList.add('hidden');
    document.getElementById('student-reg-modal').classList.remove('flex');
}

function cancelStaffLogin() {
    isStaffLoggingIn = false;
    document.getElementById('login-modal').classList.add('hidden');
    document.getElementById('login-modal').classList.remove('flex');
    if (currentRole === 'student' && !currentStudentProfile) {
        openStudentRegModal(false, true, "⚠️ يرجى إدخال رمز الطالب المعتمد أولاً.");
    }
}

async function confirmStaffLogin() {
    isStaffLoggingIn = true;
    const btn = document.getElementById('staff-login-submit-btn');
    const staffAlert = document.getElementById('staff-security-alert');
    staffAlert.classList.add('hidden');
    btn.disabled = true;
    btn.innerText = "⏳ جارٍ تسجيل الدخول...";

    let payload = { mode: loginMode, deviceId: THIS_DEVICE_ID };
    if (loginMode === 'teacher') {
        const idx = document.getElementById('login-teacher-select').value;
        const t = teachers[idx];
        if (!t) {
            btn.disabled = false;
            btn.innerText = "تسجيل الدخول";
            showToast('يرجى اختيار اسم الأستاذ', 'warning');
            return;
        }
        payload.teacherName = t.name;
        payload.pin = document.getElementById('login-teacher-pin').value;
    } else {
        payload.pin = document.getElementById('login-admin-pin').value;
    }

    const res = await apiPost("staff_login", payload);
    btn.disabled = false;
    btn.innerText = "تسجيل الدخول";

    if (!res.ok) {
        staffAlert.innerText = res.error || "❌ بيانات الدخول غير صحيحة!";
        staffAlert.classList.remove('hidden');
        return;
    }

    staffAuthToken = res.token;
    currentRole = res.role;
    currentTeacherName = res.name || "";
    currentTeacherSubject = res.subject || "";
    currentHostCode = res.hostCode || "";
    sessionStorage.setItem('g10_staff_session', JSON.stringify({
        role: currentRole, name: currentTeacherName, subject: currentTeacherSubject,
        hostCode: currentHostCode, token: staffAuthToken
    }));

    applyRoleUI();
    closeLoginModalSuccess();
    await fetchFromCloud(false, true, false, true);

    showToast(currentRole === 'admin' ? 'أهلاً بك يا مدير المنصة 👑' : `مرحباً أستاذ ${currentTeacherName} 👨‍🏫`);
    if (deviceNotifEnabled) subscribeWebPushOnWorker(true);
    openTabById(currentRole === 'admin' ? 'admin-tab' : 'subjects-tab');
}

async function logoutUser(skipServerRevoke = false) {
    if (!skipServerRevoke && staffAuthToken) {
        apiPost("staff_logout", {}, true);
    }
    sessionStorage.removeItem('g10_staff_session');
    staffAuthToken = "";
    currentRole = "student";
    currentTeacherName = "";
    currentTeacherSubject = "";
    currentHostCode = "";
    students = [];
    broadcastHosts = [];
    teacherLogs = [];
    filterOnlyMyClasses = false;
    isScheduleEditorDirty = false;
    dirtyLinkInputs.clear();
    applyRoleUI();
    openTabById('subjects-tab');
    renderWeeklySchedule();
    renderLessons();
    renderQuizzes();
    if (!skipServerRevoke) showToast('تم تسجيل الخروج بأمان ✓', 'info');
    if (!currentStudentProfile) openStudentRegModal(false, false);
    else fetchFromCloud(false, true, false, true);
}

function updateHeaderButtons() {
    const tBtn = document.getElementById('teacher-login-btn');
    const aBtn = document.getElementById('admin-login-btn');
    const outBtn = document.getElementById('logout-btn');
    const quizNote = document.getElementById('student-quiz-note');

    if (currentRole === 'student') {
        if (tBtn) tBtn.style.display = currentStudentProfile ? 'none' : 'inline-flex';
        if (aBtn) aBtn.style.display = currentStudentProfile ? 'none' : 'inline-flex';
        if (outBtn) outBtn.style.display = 'none';
        if (quizNote) quizNote.style.display = 'block';
    } else {
        if (tBtn) tBtn.style.display = 'none';
        if (aBtn) aBtn.style.display = 'none';
        if (outBtn) outBtn.style.display = 'inline-flex';
        if (quizNote) quizNote.style.display = 'none';
    }
}

function openTabById(tabId) {
    const mapBtn = {
        'subjects-tab': 'nav-btn-subjects',
        'schedule-tab': 'nav-btn-schedule',
        'quiz-tab': 'nav-btn-quiz',
        'prep-tab': 'nav-btn-prep',
        'attendance-tab': 'nav-btn-attendance',
        'notifications-tab': 'nav-btn-notifications',
        'admin-tab': 'nav-btn-admin'
    };
    switchTab(tabId, document.getElementById(mapBtn[tabId]));
}

function switchTab(tabId, btnElement) {
    if (tabId === 'admin-tab' && currentRole !== 'admin') {
        showToast('هذا القسم مخصص للمدير العام فقط!', 'error');
        return;
    }
    if (tabId === 'prep-tab' && currentRole !== 'admin' && currentRole !== 'teacher') {
        showToast('هذا القسم مخصص للأساتذة والإدارة فقط!', 'error');
        return;
    }
    if (tabId === 'attendance-tab' && currentRole === 'student') {
        showToast('سجل الحضور مخصص للكادر التعليمي فقط!', 'error');
        return;
    }

    activeTabId = tabId;
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    const target = document.getElementById(tabId);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('bg-lms-primary', 'text-white');
        btn.classList.add('text-slate-600', 'dark:text-slate-300');
    });
    if (btnElement) {
        btnElement.classList.add('bg-lms-primary', 'text-white');
        btnElement.classList.remove('text-slate-600', 'dark:text-slate-300');
    }

    updateSpotlightIndicator();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (tabId === 'prep-tab') { enforceTeacherSubjectLock(); restoreLessonDraftIfAny(); }
    if (tabId === 'schedule-tab') renderWeeklySchedule();
    if (tabId === 'attendance-tab') renderStudents();
    if (tabId === 'notifications-tab') { renderNotifications(); markAllNotificationsRead(true); }
    if (tabId === 'admin-tab') { if (!isScheduleEditorDirty) renderAdminScheduleEditor(); renderAdminDashboard(); }
}

// =========================================================================
// 15. المواد والدروس والبحث الفوري ومشغّل الفيديو
// =========================================================================
function renderSubjects() {
    const grid = document.getElementById('subjects-grid');
    const quizSelect = document.getElementById('quiz-sub');
    const newTSub = document.getElementById('new-t-subject');
    if (!grid) return;

    grid.innerHTML = '';
    if (quizSelect) quizSelect.innerHTML = '';
    if (newTSub) newTSub.innerHTML = '';

    syrianG10Subjects.forEach((sub, idx) => {
        const safeDrive = sanitizeUrl(sub.driveUrl);
        const driveBtnHtml = safeDrive
            ? `<a href="${escapeHtml(safeDrive)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" class="mt-1 inline-flex items-center gap-1 text-[10px] bg-white/90 dark:bg-[#0e1224] text-lms-primary dark:text-amber-300 px-2 py-0.5 rounded-lg shadow-sm font-extrabold border border-indigo-500/20">📁 Drive ↗</a>`
            : `<span class="text-[10px] opacity-70 block mt-0.5">أرشيف الدروس</span>`;

        const palette = subjectColorPalettes[idx % subjectColorPalettes.length];
        const isActive = currentSubjectFilter === sub.name;
        grid.innerHTML += `
            <div onclick="filterLessonsByIdx(${idx})" class="cursor-pointer p-3 rounded-2xl border ${palette} ${isActive ? 'ring-2 ring-lms-primary dark:ring-amber-400' : ''} shadow-sm flex items-center gap-2.5 hover:scale-[1.02] transition text-right">
                <span class="text-2xl shrink-0">${escapeHtml(sub.icon || '📘')}</span>
                <div class="truncate flex-1"><h4 class="font-extrabold text-xs sm:text-sm truncate">${escapeHtml(sub.name)}</h4>${driveBtnHtml}</div>
            </div>`;
        const opt = `<option value="${escapeHtml(sub.name)}">${escapeHtml(sub.name)}</option>`;
        if (quizSelect) quizSelect.innerHTML += opt;
        if (newTSub) newTSub.innerHTML += opt;
    });

    enforceTeacherSubjectLock();
}

function filterLessonsByIdx(idx) {
    if (syrianG10Subjects[idx]) filterLessons(syrianG10Subjects[idx].name);
}

function filterLessons(sub) {
    currentSubjectFilter = sub;
    const badge = document.getElementById('current-filter-badge');
    if (badge) badge.innerText = sub;
    renderSubjects();
    renderLessons();
}

function setLessonBranchFilter(branch) {
    currentLessonBranchFilter = branch || 'الكل';
    document.querySelectorAll('.lesson-branch-pill').forEach(btn => {
        const isAct = btn.dataset.branchPill === currentLessonBranchFilter;
        btn.className = isAct
            ? 'lesson-branch-pill px-3 py-1.5 rounded-full text-xs font-extrabold bg-lms-primary text-white shrink-0'
            : 'lesson-branch-pill px-3 py-1.5 rounded-full text-xs font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 shrink-0';
    });
    renderLessons();
}


// =========================================================================
// 15ب. محرك إجابات «سنفور» الذكي (الأسئلة الشائعة + الأدوات الهندسية)
// =========================================================================
const SANFOUR_FAQ_KB = [
    {
        id: "install",
        title: "📲 كيف تثبّت المنصة كتطبيق على هاتفك؟",
        keywords: ["تثبيت", "ثبت", "تطبيق", "تنزيل", "تحميل", "شاشة", "شاشه", "ايقونة", "ايقونه", "pwa", "apk", "اندرويد", "ايفون"],
        answer: "1) على أندرويد (Chrome): اضغط زر «تثبيت التطبيق» بالأعلى، أو اضغط القائمة (⋮) ← «تثبيت التطبيق» (Install app).\n2) على آيفون (Safari): اضغط زر المشاركة (⬆️) أسفل الشاشة ← «إضافة إلى الشاشة الرئيسية».\n✨ بعد التثبيت ستظهر أيقونة «منصة العاشر» على شاشتك وتفتح بدون شريط المتصفح.",
        actionLabel: "📲 تثبيت التطبيق الآن",
        actionFn: "triggerPwaInstall()"
    },
    {
        id: "homework",
        title: "📝 كيف ترفع وتسلم وظيفتك على Google Drive؟",
        keywords: ["وظيفة", "وظيفه", "وظائف", "واجب", "تسليم", "رفع", "درايف", "drive", "ملف", "صورة", "pdf"],
        answer: "1) صوّر ورقة الوظيفة بوضوح أو جهّزها كملف PDF، واكتب اسمك الثلاثي وفرعك (علمي/أدبي) بوضوح على الورقة.\n2) من الصفحة الرئيسية، اضغط زر «تسليم الوظائف (Drive)» أو «فتح مجلد الكتب والمواد (Drive)».\n3) ارفع الملف داخل مجلد مادتك أو عبر النموذج المخصص وانتظر حتى يكتمل الرفع 100%.",
        actionLabel: "📂 فتح مكتبة Drive",
        actionFn: "openGeneralDriveFolder()"
    },
    {
        id: "protractor",
        title: "📐 كيف تستخدم المنقلة لقياس أو رسم زاوية بدقة؟",
        keywords: ["منقلة", "منقله", "زاوية", "زاويه", "زوايا", "قياس", "رسم", "هندسة", "هندسه", "فرجار", "مسطرة", "مسطره", "درجة", "درجه"],
        answer: "1) ثبّت نقطة «مركز المنقلة» (علامة + أو الثقب الصغير في المنتصف) تماماً على رأس الزاوية.\n2) طابق «خط الصفر» (0° – 180°) على أحد ضلعي الزاوية بدقة.\n3) اقرأ الرقم من التدريج الذي يبدأ بـ 0° من جهة الضلع المطابق (داخلي أو خارجي) حتى تصل إلى الضلع الثاني.\n💡 للرسم: ارسم ضلعاً، ضع المركز على بدايته، ضع نقطة عند الدرجة المطلوبة، ثم صِل بينهما بالمسطرة.",
        actionLabel: "📐 عرض دروس الرياضيات",
        actionFn: "filterLessons('الرياضيات')"
    },
    {
        id: "live_attendance",
        title: "📹 كيف تدخل القاعة المباشرة وتُسجّل حضورك؟",
        keywords: ["قاعة", "قاعه", "بث", "ميت", "meet", "مباشر", "حضور", "حاضر", "غياب", "غائب", "حصة", "حصه"],
        answer: "1) تأكد أولاً أنك مسجّل الدخول برمزك الرسمي (مثال: A101).\n2) اضغط زر «دخول قاعة العلمي» أو «دخول قاعة الأدبي» في أعلى الصفحة الرئيسية.\n3) يُسجّل حضورك تلقائياً بتاريخ اليوم ووقت الدخول فور الضغط على زر القاعة!",
        actionLabel: "📅 عرض حصص اليوم",
        actionFn: "openTabById('schedule-tab')"
    },
    {
        id: "notifications",
        title: "🔔 كيف تفعّل إشعارات الدروس والتنبيهات الفورية؟",
        keywords: ["اشعار", "إشعار", "اشعارات", "إشعارات", "تنبيه", "تنبيهات", "جرس", "صوت"],
        answer: "1) افتح تبويب «التنبيهات» (أيقونة الجرس 🔔).\n2) اضغط زر «تفعيل» ووافق على إذن الإشعارات في المتصفح.\n✨ ستصلك التنبيهات فوراً عند رفع درس جديد أو سبر أو تحديث رابط القاعة حتى لو كان التطبيق مغلقاً!",
        actionLabel: "🔔 فتح مركز التنبيهات",
        actionFn: "openNotificationsTab()"
    },
    {
        id: "login_lock",
        title: "🔐 مشكلة في الرمز أو قفل الجهاز (3 تبديلات)؟",
        keywords: ["رمز", "كود", "دخول", "مقفل", "قفل", "تبديل", "جهاز", "اجهزة", "أجهزة", "نسيت", "بصمة", "حساب"],
        answer: "1) رمز الطالب يبدأ دائماً بحرف A متبوعاً برقم (مثل A101) ويُسلّم من الإدارة.\n2) يُسمح بتبديل الجهاز حتى 3 مرات فقط لحماية حسابك؛ وإذا وصلت للحد الأقصى يُقفل الحساب تلقائياً.\n3) لفك القفل أو استعادة رمزك، تواصل مع مدير المنصة ليقوم بـ «فك القفل وتصفير العداد» بضغطة زر.",
        actionLabel: "",
        actionFn: ""
    },
    {
        id: "quiz_dark",
        title: "🧠 سبر المعلومات والوضع الليلي",
        keywords: ["سبر", "اختبار", "امتحان", "علامة", "علامه", "نتيجة", "نتيجه", "ليلي", "داكن", "الوضع"],
        answer: "• سبر المعلومات: افتح تبويب «سبر المعلومات»، اختر إجاباتك ثم اضغط «تصحيح الاختبار» لمعرفة نتيجتك والإجابات الصحيحة فوراً.\n• الوضع الليلي: اضغط أيقونة الهلال 🌙 في أعلى الشاشة للتبديل بين الوضع النهاري والليلي.",
        actionLabel: "🧠 فتح سبر المعلومات",
        actionFn: "openTabById('quiz-tab')"
    }
];

function findSanfourFaqAnswer(rawQuery) {
    const q = normalizeArabicName(rawQuery || "").toLowerCase();
    if (!q || q.length < 2) return null;

    let bestItem = null;
    let bestScore = 0;

    for (const item of SANFOUR_FAQ_KB) {
        let score = 0;
        for (const kw of item.keywords) {
            const normKw = normalizeArabicName(kw).toLowerCase();
            if (q.includes(normKw)) score += normKw.length >= 4 ? 3 : 2;
        }
        if (score > bestScore) {
            bestScore = score;
            bestItem = item;
        }
    }
    return bestScore >= 2 ? bestItem : null;
}

function updateSanfourAssistant(rawQuery) {
    const card = document.getElementById('sanfour-answer-card');
    const titleEl = document.getElementById('sanfour-answer-title');
    const bodyEl = document.getElementById('sanfour-answer-body');
    const actionsEl = document.getElementById('sanfour-answer-actions');
    if (!card || !titleEl || !bodyEl || !actionsEl) return;

    const match = findSanfourFaqAnswer(rawQuery);
    if (!match) {
        card.classList.add('hidden');
        return;
    }

    titleEl.innerText = match.title;
    bodyEl.innerText = match.answer;
    actionsEl.innerHTML = match.actionLabel && match.actionFn
        ? `<button type="button" onclick="${match.actionFn}" class="bg-lms-primary hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition">${escapeHtml(match.actionLabel)}</button>`
        : '';
    card.classList.remove('hidden');
}

function askSanfourQuick(questionText) {
    const inp = document.getElementById('lesson-search-input');
    if (inp) {
        inp.value = questionText;
        inp.focus();
    }
    handleLessonSearch(questionText);
    const card = document.getElementById('sanfour-answer-card');
    if (card && !card.classList.contains('hidden')) {
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
}

function hideSanfourAnswer() {
    const card = document.getElementById('sanfour-answer-card');
    if (card) card.classList.add('hidden');
}

function handleLessonSearch(q) {
    currentLessonSearchQuery = String(q || '').trim();
    const clr = document.getElementById('clear-lesson-search-btn');
    if (clr) clr.classList.toggle('hidden', !currentLessonSearchQuery);
    updateSanfourAssistant(currentLessonSearchQuery);
    renderLessons();
}

function clearLessonSearch() {
    const inp = document.getElementById('lesson-search-input');
    if (inp) inp.value = '';
    handleLessonSearch('');
}

function insertMath(latex) {
    const area = document.getElementById('prep-notes');
    if (!area) return;
    area.value += " " + latex + " ";
    area.focus();
    saveLessonDraft();
}

function renderLessons() {
    const tbody = document.getElementById('lessons-table-body');
    const cardsBody = document.getElementById('lessons-cards-body');
    const countBadge = document.getElementById('lessons-count-badge');
    if (!tbody || !cardsBody) return;

    const qNorm = normalizeArabicName(currentLessonSearchQuery).toLowerCase();
    const filtered = lessons.filter(l => {
        if (currentSubjectFilter !== "الكل" && l.subject !== currentSubjectFilter) return false;
        if (currentLessonBranchFilter !== "الكل") {
            const br = l.branch || 'علمي';
            if (br !== currentLessonBranchFilter && br !== 'علمي وأدبي') return false;
        }
        if (qNorm) {
            const hay = normalizeArabicName(`${l.title || ''} ${l.subject || ''} ${l.teacher || ''} ${l.notes || ''}`).toLowerCase();
            if (!hay.includes(qNorm)) return false;
        }
        return true;
    });

    if (countBadge) countBadge.innerText = `${filtered.length} درس`;
    const sanfourHint = document.getElementById('sanfour-status-hint');
    if (sanfourHint) {
        if (currentLessonSearchQuery) {
            const hasFaq = Boolean(findSanfourFaqAnswer(currentLessonSearchQuery));
            if (hasFaq && filtered.length === 0) {
                sanfourHint.innerText = 'سنفور جاوبك على سؤالك بالأعلى ✨';
            } else {
                sanfourHint.innerText = filtered.length > 0
                    ? `سنفور وجد لك ${filtered.length} ${filtered.length === 1 ? 'درس مطابق' : 'دروس مطابقة'}`
                    : `سنفور ما لقى نتائج لـ "${currentLessonSearchQuery}"`;
            }
        } else if (currentSubjectFilter !== "الكل" || currentLessonBranchFilter !== "الكل") {
            sanfourHint.innerText = `سنفور يعرض لك ${filtered.length} درس حسب الفلتر`;
        } else {
            sanfourHint.innerText = 'جاهز للبحث في الدروس والملخصات';
        }
    }

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-slate-400">سنفور ما لقى دروس مطابقة للبحث أو الفلتر الحالي — جرّب كلمة أخرى أو اضغط «عرض كل المواد».</td></tr>`;
        cardsBody.innerHTML = `<div class="p-6 text-center text-slate-400 text-xs bg-indigo-500/5 rounded-2xl">سنفور ما لقى دروس مطابقة للبحث أو الفلتر الحالي — جرّب كلمة أخرى أو اضغط «عرض كل المواد».</div>`;
        return;
    }

    const isStaff = (currentRole === 'admin' || currentRole === 'teacher');
    let tableRows = '';
    let mobileCards = '';

    filtered.forEach((lesson) => {
        const realIdx = lessons.indexOf(lesson);
        const lKey = escapeHtml(getLessonKey(lesson));
        const branchBadge = lesson.branch === "أدبي"
            ? `<span class="bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] px-2 py-0.5 rounded-full font-bold">أدبي</span>`
            : (lesson.branch === "علمي وأدبي"
                ? `<span class="bg-purple-500/15 text-purple-800 dark:text-purple-300 text-[11px] px-2 py-0.5 rounded-full font-bold">مشترك</span>`
                : `<span class="bg-sky-500/15 text-sky-800 dark:text-sky-300 text-[11px] px-2 py-0.5 rounded-full font-bold">علمي</span>`);

        const canEditThisSubject = currentRole === 'admin' || (currentRole === 'teacher' && (isAlaaSpecialTeacher(currentTeacherName) || normalizeArabicName(lesson.teacher) === normalizeArabicName(currentTeacherName)));
        const editSubBtn = canEditThisSubject
            ? `<button type="button" onclick="editLessonSubject(${realIdx})" class="mt-1 inline-flex items-center gap-0.5 bg-indigo-500/10 text-lms-primary dark:text-indigo-300 px-2 py-0.5 rounded-lg text-[10px] font-bold">✏️ المادة</button>`
            : '';

        const safePdf = sanitizeUrl(lesson.pdf);
        let pdfCellHtml = `<span class="text-[11px] text-slate-400">لا يوجد</span>`;
        if (safePdf) {
            pdfCellHtml = `<div class="flex items-center justify-center gap-1">
                <a href="${escapeHtml(safePdf)}" target="_blank" rel="noopener noreferrer" class="bg-amber-500/15 hover:bg-amber-500/25 text-amber-900 dark:text-amber-200 px-2.5 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap">📄 الملخص PDF</a>
                ${isStaff ? `<button type="button" onclick="attachLessonPdf(${realIdx})" class="bg-slate-200 dark:bg-slate-800 px-1.5 py-1 rounded-lg text-xs">✏️</button>` : ''}
            </div>`;
        } else if (isStaff) {
            pdfCellHtml = `<button type="button" onclick="attachLessonPdf(${realIdx})" class="bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-500/25 px-2.5 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap">+ رفع PDF</button>`;
        }

        const safeVideo = sanitizeUrl(lesson.video);
        let videoCellHtml = `<span class="text-[11px] text-slate-400">بعد الحصة</span>`;
        if (safeVideo) {
            videoCellHtml = `<div class="flex items-center justify-center gap-1">
                <button type="button" onclick="openVideoPlayerByIdx(${realIdx})" class="bg-lms-navy hover:bg-indigo-900 text-white px-3 py-1.5 rounded-xl font-bold text-xs shadow-sm whitespace-nowrap transition">▶️ التسجيل</button>
                ${isStaff ? `<button type="button" onclick="attachLessonRecording(${realIdx})" class="bg-slate-200 dark:bg-slate-800 px-1.5 py-1 rounded-lg text-xs">✏️</button>` : ''}
            </div>`;
        } else if (isStaff) {
            videoCellHtml = `<button type="button" onclick="attachLessonRecording(${realIdx})" class="bg-purple-500/10 text-purple-800 dark:text-purple-300 border border-purple-500/25 px-2.5 py-1.5 rounded-xl font-bold text-xs whitespace-nowrap">+ رفع تسجيل</button>`;
        }

        const delBtn = isStaff ? `<button type="button" onclick="deleteLesson(${realIdx})" class="bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 px-2 py-1.5 rounded-xl text-xs font-bold">🗑️</button>` : '';

        tableRows += `
            <tr data-lesson-key="${lKey}" class="hover:bg-indigo-500/5 transition">
                <td class="p-3 font-extrabold text-indigo-950 dark:text-indigo-100"><div>${escapeHtml(lesson.subject)}</div>${editSubBtn}</td>
                <td class="p-3 whitespace-nowrap">${branchBadge}</td>
                <td class="p-3 text-xs font-bold text-amber-700 dark:text-amber-300">${escapeHtml(lesson.teacher || 'الإدارة')}</td>
                <td class="p-3 font-bold">${escapeHtml(lesson.title)}</td>
                <td class="p-3 text-slate-600 dark:text-slate-300 whitespace-pre-line">${escapeHtml(lesson.notes)}</td>
                <td class="p-3 text-slate-500 text-xs whitespace-nowrap">${escapeHtml(lesson.date)}</td>
                <td class="p-3 text-center whitespace-nowrap">${pdfCellHtml}</td>
                <td class="p-3 text-center whitespace-nowrap">${videoCellHtml}</td>
                <td class="p-3 text-center"><div class="flex items-center justify-center gap-1"><button type="button" onclick="shareWhatsApp(${realIdx})" class="bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap">📲 مشاركة</button>${delBtn}</div></td>
            </tr>`;

        // بطاقة الموبايل الأنيقة
        const cardPdfBtn = safePdf
            ? `<a href="${escapeHtml(safePdf)}" target="_blank" rel="noopener noreferrer" class="flex-1 bg-indigo-500/10 text-lms-primary dark:text-indigo-200 py-2 px-3 rounded-xl font-extrabold text-xs text-center">📄 الملخص PDF</a>`
            : (isStaff ? `<button type="button" onclick="attachLessonPdf(${realIdx})" class="flex-1 bg-amber-500/10 text-amber-800 dark:text-amber-300 py-2 px-3 rounded-xl font-bold text-xs">+ إرفاق PDF</button>` : '');

        const cardVideoBtn = safeVideo
            ? `<button type="button" onclick="openVideoPlayerByIdx(${realIdx})" class="flex-1 bg-lms-navy text-white py-2 px-3 rounded-xl font-extrabold text-xs">▶️ التسجيل الكامل</button>`
            : (isStaff ? `<button type="button" onclick="attachLessonRecording(${realIdx})" class="flex-1 bg-purple-500/10 text-purple-800 dark:text-purple-300 py-2 px-3 rounded-xl font-bold text-xs">+ إرفاق فيديو</button>` : '');

        mobileCards += `
            <article data-lesson-key="${lKey}" class="lms-card p-4 rounded-2xl space-y-2.5">
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="bg-indigo-500/15 text-lms-primary dark:text-indigo-200 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full">${escapeHtml(lesson.subject)}</span>
                        ${branchBadge}
                        ${editSubBtn}
                    </div>
                    <span class="text-[11px] text-slate-400 font-mono shrink-0">${escapeHtml(lesson.date || '')}</span>
                </div>
                <div>
                    <h4 class="font-extrabold text-sm text-indigo-950 dark:text-white leading-snug">${escapeHtml(lesson.title)}</h4>
                    <p class="text-[11px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">👨‍🏫 الأستاذ: ${escapeHtml(lesson.teacher || 'الإدارة')}</p>
                </div>
                ${lesson.notes ? `<div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHtml(lesson.notes)}</div>` : ''}
                <div class="flex items-center gap-2 pt-1 flex-wrap">
                    ${cardPdfBtn}
                    ${cardVideoBtn}
                    <button type="button" onclick="shareWhatsApp(${realIdx})" class="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0" title="مشاركة رابط الدرس">
                        <span class="material-symbols-outlined text-[18px]">share</span>
                    </button>
                    ${isStaff && safePdf ? `<button type="button" onclick="attachLessonPdf(${realIdx})" class="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0" title="تعديل PDF"><span class="material-symbols-outlined text-[16px]">description</span></button>` : ''}
                    ${isStaff && safeVideo ? `<button type="button" onclick="attachLessonRecording(${realIdx})" class="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0" title="تعديل الفيديو"><span class="material-symbols-outlined text-[16px]">videocam</span></button>` : ''}
                    ${delBtn}
                </div>
            </article>`;
    });

    tbody.innerHTML = tableRows;
    cardsBody.innerHTML = mobileCards;
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise();
}

function editLessonSubject(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    let availableSubjects = syrianG10Subjects.map(s => s.name);
    if (currentRole === 'teacher' && isAlaaSpecialTeacher(currentTeacherName)) {
        availableSubjects = ["اللغة العربية", "التربية الدينية"];
    }
    openInputModal({
        title: '✏️ تصحيح مادة الدرس',
        subtitle: `اختر المادة الصحيحة للدرس: "${lesson.title}"`,
        defaultValue: lesson.subject,
        options: availableSubjects,
        onConfirm: async (chosen) => {
            if (!chosen || chosen === lesson.subject) return;
            const res = await apiPost("update_lesson", { id: lesson.id || "", index, title: lesson.title, field: "subject", value: chosen.trim() });
            if (!res.ok) { showToast(res.error || 'تعذر التعديل', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم تصحيح مادة الدرس إلى (${chosen.trim()}) ✓`);
        }
    });
}

function attachLessonRecording(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    openInputModal({
        title: '🎬 رابط تسجيل الدرس',
        subtitle: `الصق رابط Google Drive أو YouTube لدرس: "${lesson.title}"`,
        defaultValue: lesson.video || "",
        placeholder: 'https://drive.google.com/file/d/... أو https://youtu.be/...',
        type: 'url',
        dir: 'ltr',
        onConfirm: async (newUrl) => {
            const val = String(newUrl || '').trim();
            if (val && !sanitizeUrl(val)) { showToast('يجب أن يبدأ الرابط بـ https://', 'warning'); return; }
            const res = await apiPost("update_lesson", { id: lesson.id || "", index, title: lesson.title, field: "video", value: val });
            if (!res.ok) { showToast(res.error || 'تعذر الحفظ', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(val ? 'تم حفظ رابط التسجيل ومزامنته ✓' : 'تمت إزالة رابط التسجيل', 'success');
        }
    });
}

function attachLessonPdf(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    openInputModal({
        title: '📄 رابط الملخص أو الوظيفة (PDF)',
        subtitle: `الصق رابط Google Drive لملف درس: "${lesson.title}"`,
        defaultValue: lesson.pdf || "",
        placeholder: 'https://drive.google.com/file/d/...',
        type: 'url',
        dir: 'ltr',
        onConfirm: async (newUrl) => {
            const val = String(newUrl || '').trim();
            if (val && !sanitizeUrl(val)) { showToast('يجب أن يبدأ الرابط بـ https://', 'warning'); return; }
            const res = await apiPost("update_lesson", { id: lesson.id || "", index, title: lesson.title, field: "pdf", value: val });
            if (!res.ok) { showToast(res.error || 'تعذر الحفظ', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(val ? 'تم حفظ رابط الملخص/الوظيفة ومزامنته ✓' : 'تمت إزالة رابط الملف', 'success');
        }
    });
}

function openVideoPlayerByIdx(idx) {
    const l = lessons[idx];
    if (!l) return;
    const safeVideo = sanitizeUrl(l.video);
    if (!safeVideo) return;
    openVideoPlayer(safeVideo, `${l.subject || ''} - ${l.title || ''}`);
}

function openVideoPlayer(videoUrl, title) {
    const safeUrl = sanitizeUrl(videoUrl);
    if (!safeUrl) return;
    const modal = document.getElementById('video-player-modal');
    const container = document.getElementById('video-iframe-container');
    document.getElementById('video-modal-title').innerText = "🎬 " + title;
    document.getElementById('video-external-link').href = safeUrl;

    let embedUrl = "";
    const ytMatch = safeUrl.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/);
    const driveMatch = safeUrl.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);

    if (ytMatch && ytMatch[1]) embedUrl = `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1&rel=0`;
    else if (driveMatch && driveMatch[1]) embedUrl = `https://drive.google.com/file/d/${driveMatch[1]}/preview`;

    if (embedUrl) {
        container.innerHTML = `<iframe src="${embedUrl}" class="w-full h-full border-0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    } else {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
    }
}

function closeVideoPlayer() {
    document.getElementById('video-iframe-container').innerHTML = '';
    document.getElementById('video-player-modal').classList.add('hidden');
    document.getElementById('video-player-modal').classList.remove('flex');
}

async function saveLesson(event) {
    event.preventDefault();
    enforceTeacherSubjectLock();
    const sub = document.getElementById('prep-subject').value;
    const branch = document.getElementById('prep-branch').value;
    const date = document.getElementById('prep-date').value;
    const title = document.getElementById('prep-title').value.trim();
    const notes = document.getElementById('prep-notes').value.trim();
    const pdf = document.getElementById('prep-pdf').value.trim();
    const video = document.getElementById('prep-video').value.trim();

    if (pdf && !sanitizeUrl(pdf)) { showToast('رابط الملخص يجب أن يبدأ بـ https://', 'warning'); return; }
    if (video && !sanitizeUrl(video)) { showToast('رابط التسجيل يجب أن يبدأ بـ https://', 'warning'); return; }

    const doSave = async () => {
        const res = await apiPost("add_lesson", { subject: sub, branch, date, title, notes, pdf, video });
        if (!res.ok) { showToast(res.error || 'تعذر حفظ الدرس', 'error'); return; }

        localStorage.removeItem(getDraftStorageKey());
        updateDraftBadgeUI(null);
        document.getElementById('prep-title').value = '';
        document.getElementById('prep-notes').value = '';
        document.getElementById('prep-pdf').value = '';
        document.getElementById('prep-video').value = '';
        document.getElementById('prep-date').value = getTodayISO(0);
        enforceTeacherSubjectLock();

        await fetchFromCloud(false, true, false, true);
        showToast(`تم حفظ تحضير الدرس بنجاح تحت مادة (${sub}) ✓`);
        openTabById('subjects-tab');
    };

    if (currentRole === 'admin' || isAlaaSpecialTeacher(currentTeacherName)) {
        openConfirmModal({
            title: 'تأكيد نشر الدرس',
            message: `المادة: ${sub}\nالفرع: ${branch}\nالعنوان: ${title}\n\nهل اسم المادة صحيح وتود النشر الآن؟`,
            confirmText: 'نعم، نشر الدرس ✓',
            onConfirm: doSave
        });
    } else {
        await doSave();
    }
}

function deleteLesson(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    openConfirmModal({
        title: 'حذف الدرس',
        message: `هل تريد بالتأكيد حذف الدرس "${lesson.title}"؟`,
        confirmText: 'حذف نهائياً',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("delete_lesson", { id: lesson.id || "", index, title: lesson.title });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم حذف الدرس ✓', 'warning');
        }
    });
}

function shareWhatsApp(index) {
    const l = lessons[index];
    if (!l) return;
    const dailyMeet = (l.branch === 'أدبي' && sanitizeUrl(dailyMeetLinks.lit)) ? sanitizeUrl(dailyMeetLinks.lit) : sanitizeUrl(dailyMeetLinks.sci);
    const deepUrl = `${window.location.origin}${window.location.pathname}?tab=subjects-tab&subject=${encodeURIComponent(l.subject || '')}&lesson=${encodeURIComponent(getLessonKey(l))}`;
    let text = `🎓 *ملخص وتفاصيل درس - الصف العاشر (${l.branch || 'علمي'})*\n📚 *المادة:* ${l.subject}\n👨‍🏫 *الأستاذ:* ${l.teacher || 'الإدارة'}\n📌 *عنوان الدرس:* ${l.title}\n📝 *الشرح والوظيفة:* ${l.notes}\n📅 *التاريخ:* ${l.date}`;
    if (sanitizeUrl(l.video)) text += `\n\n🎬 *رابط التسجيل:*\n${sanitizeUrl(l.video)}`;
    if (sanitizeUrl(l.pdf)) text += `\n\n📄 *رابط الملخص / الوظيفة:*\n${sanitizeUrl(l.pdf)}`;
    if (!l.video && !l.pdf && dailyMeet) text += `\n\n📹 *قاعة الدوام المباشرة:*\n${dailyMeet}`;
    text += `\n\n🔗 *افتح الدرس مباشرة في المنصة:*\n${deepUrl}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

// =========================================================================
// 16. لوحة المدير العام
// =========================================================================
async function addSubjectByAdmin(e) {
    e.preventDefault();
    if (currentRole !== 'admin') return;
    const name = document.getElementById('new-sub-name').value.trim();
    const icon = document.getElementById('new-sub-icon').value;
    const driveUrl = document.getElementById('new-sub-drive').value.trim();
    if (driveUrl && !sanitizeUrl(driveUrl)) { showToast('رابط Drive يجب أن يبدأ بـ https://', 'warning'); return; }

    const res = await apiPost("add_subject", {
        name, icon, driveUrl,
        color: subjectColorPalettes[syrianG10Subjects.length % subjectColorPalettes.length]
    });
    if (!res.ok) { showToast(res.error || 'تعذر إضافة المادة', 'error'); return; }
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    showToast(`تمت إضافة مادة (${name}) إلى المنهاج ✓`);
}

function editSubjectDriveUrl(idx) {
    if (currentRole !== 'admin') return;
    const sub = syrianG10Subjects[idx];
    if (!sub) return;
    openInputModal({
        title: `📁 رابط Drive لمادة ${sub.name}`,
        subtitle: 'الصق رابط مجلد Google Drive الخاص بالمادة ووظائفها:',
        defaultValue: sub.driveUrl || "",
        placeholder: 'https://drive.google.com/drive/folders/...',
        type: 'url',
        dir: 'ltr',
        onConfirm: async (newUrl) => {
            const val = String(newUrl || '').trim();
            if (val && !sanitizeUrl(val)) { showToast('الرابط يجب أن يبدأ بـ https://', 'warning'); return; }
            const res = await apiPost("edit_subject_drive", { name: sub.name, driveUrl: val });
            if (!res.ok) { showToast(res.error || 'تعذر التحديث', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم تحديث رابط Drive لمادة (${sub.name}) ✓`);
        }
    });
}

function removeSubjectByAdmin(idx) {
    if (currentRole !== 'admin') return;
    const sub = syrianG10Subjects[idx];
    if (!sub) return;
    openConfirmModal({
        title: 'حذف المادة',
        message: `هل أنت متأكد من حذف مادة (${sub.name}) من المنهاج؟`,
        confirmText: 'حذف المادة',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("remove_subject", { name: sub.name });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم حذف مادة (${sub.name})`, 'warning');
        }
    });
}

async function addBroadcastLaptop(e) {
    e.preventDefault();
    if (currentRole !== 'admin') return;
    const code = normalizeSecretText(document.getElementById('new-host-code').value);
    const name = document.getElementById('new-host-name').value.trim();
    const pin = document.getElementById('new-host-pin').value.trim();
    const res = await apiPost("add_host", { code, name, pin });
    if (!res.ok) { showToast(res.error || 'تعذر الإضافة', 'error'); return; }
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    showToast(`تم إضافة جهاز البث (${code} - ${name}) ✓`);
}

function changeHostPin(idx) {
    if (currentRole !== 'admin') return;
    const h = broadcastHosts[idx];
    if (!h) return;
    openInputModal({
        title: `🔑 تغيير كلمة سر (${h.code})`,
        subtitle: `أدخل كلمة السر الجديدة للابتوب البث (${h.name}):`,
        defaultValue: h.pin || "",
        dir: 'ltr',
        onConfirm: async (newPin) => {
            if (!String(newPin || '').trim()) return;
            const res = await apiPost("update_host", { code: h.code, pin: String(newPin).trim() });
            if (!res.ok) { showToast(res.error || 'تعذر التحديث', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم تغيير كلمة السر للابتوب البث (${h.code}) ✓`);
        }
    });
}

function changeHostName(idx) {
    if (currentRole !== 'admin') return;
    const h = broadcastHosts[idx];
    if (!h) return;
    openInputModal({
        title: `✏️ تعديل اسم (${h.code})`,
        subtitle: 'أدخل الاسم الجديد للابتوب البث:',
        defaultValue: h.name || "",
        onConfirm: async (newName) => {
            if (!String(newName || '').trim()) return;
            const res = await apiPost("update_host", { code: h.code, name: String(newName).trim() });
            if (!res.ok) { showToast(res.error || 'تعذر التحديث', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم تحديث اسم جهاز البث (${h.code}) ✓`);
        }
    });
}

function resetHostDeviceLock(idx) {
    const h = broadcastHosts[idx];
    if (!h) return;
    openConfirmModal({
        title: 'فك قفل جهاز البث',
        message: `هل تريد فك ارتباط الجهاز للابتوب البث (${h.code} - ${h.name})؟`,
        confirmText: 'فك القفل 🔓',
        onConfirm: async () => {
            const res = await apiPost("reset_host_lock", { code: h.code });
            if (!res.ok) { showToast(res.error || 'تعذر فك القفل', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم فك قفل لابتوب البث (${h.code}) ✓`);
        }
    });
}

function removeHostAccount(idx) {
    const h = broadcastHosts[idx];
    if (!h) return;
    openConfirmModal({
        title: 'حذف جهاز البث',
        message: `هل تريد حذف حساب لابتوب البث (${h.code} - ${h.name})؟`,
        confirmText: 'حذف',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("remove_host", { code: h.code });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم حذف جهاز البث', 'warning');
        }
    });
}

async function addTeacherAccount(e) {
    e.preventDefault();
    const name = document.getElementById('new-t-name').value.trim();
    const subject = document.getElementById('new-t-subject').value;
    const pin = document.getElementById('new-t-pin').value.trim();
    const res = await apiPost("add_teacher", { name, subject, pin });
    if (!res.ok) { showToast(res.error || 'تعذر إضافة الأستاذ', 'error'); return; }
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    showToast(`تم إضافة حساب الأستاذ (${name}) ✓`);
}

function changeTeacherPin(idx) {
    if (currentRole !== 'admin') return;
    const t = teachers[idx];
    if (!t) return;
    openInputModal({
        title: `🔑 الرمز السري للأستاذ ${t.name}`,
        subtitle: 'أدخل الرمز السري الجديد (PIN):',
        defaultValue: t.pin || "",
        dir: 'ltr',
        onConfirm: async (newPin) => {
            if (!String(newPin || '').trim()) return;
            const res = await apiPost("change_teacher_pin", { name: t.name, pin: String(newPin).trim() });
            if (!res.ok) { showToast(res.error || 'تعذر التحديث', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم تحديث الرمز السري للأستاذ (${t.name}) ✓`);
        }
    });
}

function resetTeacherDeviceLock(idx) {
    const t = teachers[idx];
    if (!t) return;
    openConfirmModal({
        title: 'فك قفل جهاز الأستاذ',
        message: `هل تريد فك ارتباط الجهاز للأستاذ (${t.name})؟`,
        confirmText: 'فك القفل 🔓',
        onConfirm: async () => {
            const res = await apiPost("reset_teacher_lock", { name: t.name });
            if (!res.ok) { showToast(res.error || 'تعذر فك القفل', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم فك قفل الجهاز للأستاذ (${t.name}) ✓`);
        }
    });
}

function removeTeacher(idx) {
    const t = teachers[idx];
    if (!t) return;
    openConfirmModal({
        title: 'حذف حساب أستاذ',
        message: `هل تريد حذف حساب الأستاذ (${t.name})؟`,
        confirmText: 'حذف',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("remove_teacher", { name: t.name });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم حذف حساب الأستاذ', 'warning');
        }
    });
}

function resetAdminDeviceLock() {
    openConfirmModal({
        title: 'فك ارتباط جهاز المدير',
        message: 'هل تريد فك ارتباط حساب المدير العام عن هذا الجهاز؟',
        confirmText: 'فك الارتباط 🔓',
        onConfirm: async () => {
            const res = await apiPost("reset_admin_lock", {});
            if (!res.ok) { showToast(res.error || 'تعذر فك القفل', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم فك ارتباط جهاز المدير بنجاح ✓');
        }
    });
}

async function updateAdminPin() {
    const val = document.getElementById('new-admin-pin').value.trim();
    if (!val) { showToast('يرجى إدخال الرمز الجديد أولاً', 'warning'); return; }
    const res = await apiPost("update_admin_pin", { newPin: val });
    if (!res.ok) { showToast(res.error || 'تعذر التحديث', 'error'); return; }
    document.getElementById('new-admin-pin').value = '';
    await fetchFromCloud(false, true, false, true);
    showToast('تم تحديث كلمة مرور المدير العام بنجاح 🔒');
}

function clearTeacherLogs() {
    openConfirmModal({
        title: 'تفريغ سجل النشاط',
        message: 'هل تريد مسح سجل النشاط والتنبيهات الأمنية بالكامل؟',
        confirmText: 'تفريغ السجل',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("clear_logs", {});
            if (!res.ok) { showToast(res.error || 'تعذر المسح', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم تفريغ السجل ✓', 'info');
        }
    });
}

function saveCloudUrl() {
    if (currentRole !== 'admin') { showToast('فقط المدير العام يمكنه تعديل رابط السحابة', 'error'); return; }
    const url = sanitizeUrl(document.getElementById('cloud-url').value);
    if (!url) {
        showToast('رابط السحابة غير صالح!', 'warning');
        document.getElementById('cloud-url').value = DEFAULT_CLOUD_URL;
        return;
    }
    localStorage.setItem('g10_admin_cloud_url', url);
    fetchFromCloud(true, false, false, true);
}

function resetCloudUrlToDefault() {
    if (currentRole !== 'admin') return;
    localStorage.removeItem('g10_admin_cloud_url');
    document.getElementById('cloud-url').value = DEFAULT_CLOUD_URL;
    fetchFromCloud(true, false, false, true);
}

function saveWorkerUrl() {
    if (currentRole !== 'admin') { showToast('فقط المدير العام يمكنه تعديل رابط Cloudflare Worker', 'error'); return; }
    const val = sanitizeUrl(document.getElementById('worker-url')?.value || '').replace(/\/+$/, '');
    if (!val) { showToast('يرجى إدخال رابط Cloudflare Worker صحيح يبدأ بـ https://', 'warning'); return; }
    localStorage.setItem('g10_worker_url', val);
    cachedVapidPublicKey = DEFAULT_VAPID_PUBLIC_KEY || "";
    showToast('تم حفظ رابط Cloudflare Worker — جارٍ الاختبار... ⚡', 'info');
    fetchFromCloud(true, false, false, true);
}

function clearWorkerUrl() {
    if (currentRole !== 'admin') return;
    localStorage.removeItem('g10_worker_url');
    const el = document.getElementById('worker-url');
    if (el) el.value = DEFAULT_WORKER_URL;
    showToast('تم تعطيل Worker والعودة للاتصال المباشر بـ Code.gs ✓', 'info');
    fetchFromCloud(true, false, false, true);
}

function renderAdminDashboard() {
    if (currentRole !== 'admin') return;
    const lastSchoolDay = getLastSchoolDayISO();
    const presentLastDay = students.filter(s => s.attendance && s.attendance[lastSchoolDay] && s.attendance[lastSchoolDay].present).length;

    document.getElementById('stat-subjects').innerText = syrianG10Subjects.length;
    document.getElementById('stat-teachers').innerText = teachers.length;
    document.getElementById('stat-hosts').innerText = broadcastHosts.length;
    document.getElementById('stat-lessons').innerText = lessons.length;
    document.getElementById('stat-students').innerText = `${students.length} (${presentLastDay} حاضر)`;

    const adminDevStatus = document.getElementById('admin-device-status');
    if (adminDevStatus) {
        adminDevStatus.innerText = adminHasDeviceLock
            ? `🔒 مرتبط بجهاز المدير المعتمد (${adminDevicePrefix}...)`
            : `⏳ غير مرتبط حالياً (يُربط تلقائياً عند أول دخول)`;
    }

    const subTbody = document.getElementById('admin-subjects-tbody');
    if (subTbody) {
        subTbody.innerHTML = syrianG10Subjects.map((sub, i) => {
            const lCount = lessons.filter(l => l.subject === sub.name).length;
            const safeDrive = sanitizeUrl(sub.driveUrl);
            const driveStatus = safeDrive
                ? `<a href="${escapeHtml(safeDrive)}" target="_blank" rel="noopener noreferrer" class="text-emerald-600 dark:text-emerald-300 font-bold hover:underline">📂 فتح المجلد ↗</a>`
                : `<span class="text-slate-400">غير محدد</span>`;
            return `<tr class="hover:bg-indigo-500/5">
                <td class="p-2.5 text-slate-400 font-bold">${i + 1}</td>
                <td class="p-2.5 font-extrabold">${escapeHtml(sub.icon || '📘')} ${escapeHtml(sub.name)}</td>
                <td class="p-2.5"><div class="flex items-center gap-2 flex-wrap">${driveStatus}<button type="button" onclick="editSubjectDriveUrl(${i})" class="bg-amber-500/15 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-lg text-[11px] font-bold">✏️ رابط Drive</button></div></td>
                <td class="p-2.5 text-center font-bold">${lCount}</td>
                <td class="p-2.5 text-center"><button type="button" onclick="removeSubjectByAdmin(${i})" class="bg-rose-500/15 text-rose-600 px-2.5 py-1 rounded-lg font-bold">🗑️</button></td>
            </tr>`;
        }).join('');
    }

    const hBody = document.getElementById('hosts-list-body');
    if (hBody) {
        hBody.innerHTML = broadcastHosts.map((h, i) => {
            const hDeviceHtml = h.hasDevice
                ? `<div class="flex items-center justify-center gap-1"><span class="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] px-2 py-0.5 rounded-full font-bold">🔒 مرتبط</span><button type="button" onclick="resetHostDeviceLock(${i})" class="bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] px-2 py-0.5 rounded-lg font-bold">🔓 فك</button></div>`
                : `<span class="bg-slate-500/10 text-slate-400 text-[10px] px-2 py-0.5 rounded-full">بانتظار الدخول</span>`;
            return `<tr class="hover:bg-indigo-500/5">
                <td class="p-2.5 font-mono font-extrabold text-cyan-600 dark:text-cyan-300">${escapeHtml(h.code)}</td>
                <td class="p-2.5 font-bold">${escapeHtml(h.name)} <button type="button" onclick="changeHostName(${i})" class="text-slate-400 hover:text-indigo-500 mr-1">✏️</button></td>
                <td class="p-2.5 whitespace-nowrap"><code class="bg-cyan-500/15 px-2 py-0.5 rounded-lg font-bold">${escapeHtml(h.pin || '')}</code> <button type="button" onclick="changeHostPin(${i})" class="bg-indigo-500/15 text-lms-primary dark:text-indigo-200 text-[10px] px-2 py-0.5 rounded-lg font-bold mr-1">🔑</button></td>
                <td class="p-2.5 text-center whitespace-nowrap">${hDeviceHtml}</td>
                <td class="p-2.5 text-center text-slate-500">${escapeHtml(h.lastSeen || '-')}</td>
                <td class="p-2.5 text-center"><button type="button" onclick="removeHostAccount(${i})" class="text-rose-500 font-bold">✖</button></td>
            </tr>`;
        }).join('');
    }

    document.getElementById('teachers-list-body').innerHTML = teachers.map((t, i) => {
        const count = lessons.filter(l => l.teacher === t.name).length;
        const tDeviceHtml = t.hasDevice
            ? `<div class="flex items-center justify-center gap-1"><span class="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] px-2 py-0.5 rounded-full font-bold">🔒 مقفل</span><button type="button" onclick="resetTeacherDeviceLock(${i})" class="bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] px-2 py-0.5 rounded-lg font-bold">🔓 فك</button></div>`
            : `<span class="bg-slate-500/10 text-slate-400 text-[10px] px-2 py-0.5 rounded-full">بانتظار الدخول</span>`;
        return `<tr class="hover:bg-indigo-500/5">
            <td class="p-2 font-bold">${escapeHtml(t.name)}</td>
            <td class="p-2 text-lms-primary dark:text-indigo-300 font-semibold">${escapeHtml(t.subject)}</td>
            <td class="p-2 whitespace-nowrap"><code class="bg-amber-500/15 px-1.5 py-0.5 rounded-lg font-bold">${escapeHtml(t.pin || '')}</code> <button type="button" onclick="changeTeacherPin(${i})" class="bg-slate-500/15 text-[10px] px-1.5 py-0.5 rounded-lg font-bold mr-1">🔑</button></td>
            <td class="p-2 text-center whitespace-nowrap">${tDeviceHtml}</td>
            <td class="p-2 text-center font-bold">${count}</td>
            <td class="p-2 text-center"><button type="button" onclick="removeTeacher(${i})" class="text-rose-500 font-bold">✖</button></td>
        </tr>`;
    }).join('');

    document.getElementById('teacher-logs-body').innerHTML = teacherLogs.map(log => {
        const act = String(log.action || "");
        const isDanger = act.includes('⛔') || act.includes('🚨');
        const isWarn = act.includes('⚠️');
        const rowClass = isDanger ? 'bg-rose-500/15 text-rose-800 dark:text-rose-200 font-extrabold' : (isWarn ? 'bg-amber-500/15 text-amber-900 dark:text-amber-200 font-bold' : '');
        return `<tr class="${rowClass}"><td class="p-2.5 font-bold">${escapeHtml(log.teacher)}</td><td class="p-2.5">${escapeHtml(act)}</td><td class="p-2.5 text-slate-400">${escapeHtml(log.time)}</td></tr>`;
    }).join('');
}

// =========================================================================
// 17. سجل الحضور اليومي (بطاقات موبايل + جدول) وتصدير Excel
// =========================================================================
function setAttDateOffset(offset) {
    document.getElementById('att-date-picker').value = getTodayISO(offset);
    renderStudents();
}

function setAttToLastSchoolDay() {
    document.getElementById('att-date-picker').value = getLastSchoolDayISO();
    renderStudents();
}

function renderStudents() {
    const dateInput = document.getElementById('att-date-picker');
    if (!dateInput) return;
    if (!dateInput.value) dateInput.value = getLastSchoolDayISO();
    const selectedDate = dateInput.value;
    const isWeekend = isWeekendISO(selectedDate);

    document.getElementById('att-day-name-badge').innerText = getArabicDayNameFromISO(selectedDate) + (isWeekend ? " (عطلة)" : "");
    document.getElementById('att-weekend-banner').classList.toggle('hidden', !isWeekend);

    const tbody = document.getElementById('students-table-body');
    const cardsBody = document.getElementById('students-cards-body');
    if (!tbody || !cardsBody) return;

    const searchQ = normalizeArabicName(document.getElementById('att-student-search')?.value || '').toLowerCase();
    let presentCount = 0;
    const isAdmin = (currentRole === 'admin');
    let rowsHtml = '';
    let cardsHtml = '';

    students.forEach((s, i) => {
        const att = (s.attendance && typeof s.attendance === 'object') ? s.attendance : {};
        const rec = att[selectedDate] || { present: false, time: "-", note: "" };
        if (rec.present) presentCount++;

        if (searchQ) {
            const hay = normalizeArabicName(`${s.name || ''} ${s.code || ''} ${s.branch || ''}`).toLowerCase();
            if (!hay.includes(searchQ)) return;
        }

        const bBadge = s.branch === "أدبي"
            ? `<span class="bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] px-2 py-0.5 rounded-full font-bold">أدبي</span>`
            : `<span class="bg-sky-500/15 text-sky-800 dark:text-sky-300 text-[11px] px-2 py-0.5 rounded-full font-bold">علمي</span>`;

        let secHtml = '';
        if (s.isLocked) {
            secHtml = `<div class="flex items-center justify-center gap-1 flex-wrap"><span class="bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] px-2 py-0.5 rounded-full font-extrabold">⛔ مقفل (${MAX_DEVICE_SWITCHES}/${MAX_DEVICE_SWITCHES})</span><button type="button" onclick="resetStudentDeviceLock(${i})" class="bg-amber-400 text-indigo-950 text-[10px] px-2 py-0.5 rounded-lg font-extrabold">🔓 فك</button></div>`;
        } else if (s.hasDevice) {
            const sw = s.deviceSwitchCount || 0;
            const swColor = sw >= 2 ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
            secHtml = `<div class="flex items-center justify-center gap-1 flex-wrap"><span class="${swColor} text-[10px] px-2 py-0.5 rounded-full font-bold">نشط • تبديلات ${sw}/${MAX_DEVICE_SWITCHES}</span><button type="button" onclick="resetStudentDeviceLock(${i})" class="bg-slate-500/15 text-[10px] px-2 py-0.5 rounded-lg font-bold">🔓 تصفير</button></div>`;
        } else {
            secHtml = `<span class="bg-slate-500/10 text-slate-400 text-[10px] px-2 py-0.5 rounded-full">⏳ بانتظار الدخول</span>`;
        }

        rowsHtml += `<tr class="${rec.present ? 'bg-emerald-500/5' : ''}">
            <td class="p-3 text-slate-400 font-bold">${i + 1}</td>
            <td class="p-3 font-mono font-extrabold text-lms-primary dark:text-amber-300">${escapeHtml(s.code || 'A00')}</td>
            <td class="p-3 font-bold">${escapeHtml(s.name)}</td>
            <td class="p-3">${bBadge}</td>
            <td class="p-3 text-center whitespace-nowrap">${secHtml}</td>
            <td class="p-3 text-center"><input type="checkbox" ${rec.present ? 'checked' : ''} ${isWeekend ? 'disabled' : ''} onchange="toggleAttendanceForDate(${i})" class="w-5 h-5 accent-emerald-600 rounded ${isWeekend ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}"></td>
            <td class="p-3 text-center text-xs font-bold text-lms-primary dark:text-indigo-300">${isWeekend ? 'عطلة' : escapeHtml(rec.time || '-')}</td>
            <td class="p-3"><input type="text" value="${escapeHtml(rec.note || '')}" ${isWeekend ? 'disabled placeholder="يوم عطلة"' : 'placeholder="ملاحظة..."'} onchange="updateNoteForDate(${i}, this.value)" class="border rounded-xl px-2 py-1 text-xs w-full"></td>
            <td class="p-3 text-center">${isAdmin ? `<button type="button" onclick="removeStudent(${i})" class="text-rose-500 font-bold">✖</button>` : `<span class="text-slate-300">-</span>`}</td>
        </tr>`;

        cardsHtml += `<div class="lms-card p-3.5 rounded-2xl ${s.isLocked ? 'border-r-4 border-r-rose-600' : (rec.present ? 'border-r-4 border-r-emerald-500' : '')} space-y-2">
            <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="w-9 h-9 rounded-full bg-indigo-500/15 text-lms-primary dark:text-indigo-200 flex items-center justify-center font-extrabold text-xs shrink-0">${escapeHtml((s.name || 'ط').slice(0, 1))}</div>
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <strong class="text-xs sm:text-sm truncate">${escapeHtml(s.name)}</strong>
                            <span class="font-mono text-[10px] bg-indigo-500/10 text-lms-primary dark:text-amber-300 px-1.5 py-0.5 rounded font-extrabold">${escapeHtml(s.code || '')}</span>
                        </div>
                        <div class="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                            ${bBadge}
                            <span>⏱ ${isWeekend ? 'عطلة' : escapeHtml(rec.time || '--:--')}</span>
                        </div>
                    </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <label class="flex flex-col items-center gap-0.5 cursor-pointer">
                        <input type="checkbox" ${rec.present ? 'checked' : ''} ${isWeekend ? 'disabled' : ''} onchange="toggleAttendanceForDate(${i})" class="w-5 h-5 accent-emerald-600 rounded">
                        <span class="text-[10px] font-bold ${rec.present ? 'text-emerald-600' : 'text-rose-500'}">${rec.present ? 'حاضر' : 'غائب'}</span>
                    </label>
                    ${isAdmin ? `<button type="button" onclick="removeStudent(${i})" class="p-1 text-rose-500"><span class="material-symbols-outlined text-[16px]">delete</span></button>` : ''}
                </div>
            </div>
            <div class="flex items-center justify-between gap-2 pt-1">${secHtml}</div>
            <input type="text" value="${escapeHtml(rec.note || '')}" ${isWeekend ? 'disabled placeholder="يوم عطلة"' : 'placeholder="✏️ أضف ملاحظة..."'} onchange="updateNoteForDate(${i}, this.value)" class="w-full rounded-xl border-indigo-500/15 bg-indigo-500/5 px-3 py-1.5 text-xs"/>
        </div>`;
    });

    tbody.innerHTML = rowsHtml || `<tr><td colspan="9" class="p-6 text-center text-slate-400">لا توجد نتائج.</td></tr>`;
    cardsBody.innerHTML = cardsHtml || `<div class="lms-card p-5 text-center text-xs text-slate-400 rounded-2xl">لا توجد نتائج.</div>`;

    document.getElementById('present-count').innerText = isWeekend ? "عطلة" : presentCount;
    document.getElementById('absent-count').innerText = isWeekend ? "عطلة" : (students.length - presentCount);
    document.getElementById('att-rate').innerText = (!isWeekend && students.length > 0) ? Math.round((presentCount / students.length) * 100) + "%" : "—";
}

function resetStudentDeviceLock(index) {
    const st = students[index];
    if (!st) return;
    openConfirmModal({
        title: 'فك قفل وتصفير جهاز الطالب',
        message: `هل تريد فك القفل وتصفير عدّاد التبديلات للطالب (${st.name} - ${st.code})؟`,
        confirmText: 'فك وتصفير 🔓',
        onConfirm: async () => {
            const res = await apiPost("reset_student_lock", { code: st.code });
            if (!res.ok) { showToast(res.error || 'تعذر فك القفل', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast(`تم فك القفل وتصفير التبديلات للطالب (${st.name}) ✓`);
        }
    });
}

async function toggleAttendanceForDate(i) {
    const st = students[i];
    const isoDate = document.getElementById('att-date-picker').value;
    if (!st || !isoDate) return;
    if (isWeekendISO(isoDate)) { showToast('هذا اليوم عطلة رسمية ولا يُسجّل فيه حضور', 'warning'); return; }
    const res = await apiPost("toggle_attendance", { code: st.code, date: isoDate });
    if (!res.ok) showToast(res.error || 'تعذر تحديث الحضور', 'error');
    await fetchFromCloud(false, true, false, true);
}

async function updateNoteForDate(i, val) {
    const st = students[i];
    const isoDate = document.getElementById('att-date-picker').value;
    if (!st || !isoDate || isWeekendISO(isoDate)) return;
    const res = await apiPost("update_attendance_note", { code: st.code, date: isoDate, note: val });
    if (!res.ok) showToast(res.error || 'تعذر حفظ الملاحظة', 'error');
    else showToast('تم حفظ الملاحظة ✓', 'info');
}

async function addStudentManual() {
    if (currentRole !== 'admin') { showToast('إضافة الطلاب محصورة بالمدير العام فقط!', 'error'); return; }
    const nameInput = document.getElementById('new-student-name');
    const codeInput = document.getElementById('new-student-code');
    const branchInput = document.getElementById('new-student-branch');
    const addBtn = document.getElementById('add-student-btn');

    const name = nameInput.value.trim();
    const code = normalizeSecretText(codeInput.value);
    if (!name || !code) { showToast('يرجى إدخال الاسم الثلاثي والرمز!', 'warning'); return; }
    if (!/^A\d+$/.test(code)) { showToast('يجب أن يبدأ رمز الطالب بحرف A متبوعاً برقم (مثال: A105)', 'warning'); return; }

    if (addBtn) { addBtn.disabled = true; addBtn.innerText = "⏳ جارٍ الحفظ..."; }
    const res = await apiPost("add_student", { name, code, branch: branchInput.value });
    if (addBtn) { addBtn.disabled = false; addBtn.innerText = "+ إضافة الطالب إلى السجل"; }

    if (!res.ok) { showToast(res.error || 'تعذر إضافة الطالب', 'error'); return; }
    nameInput.value = '';
    codeInput.value = '';
    await fetchFromCloud(false, true, false, true);
    showToast(`تم إضافة الطالب (${name} - ${code}) بنجاح ✓`);
}

function removeStudent(i) {
    if (currentRole !== 'admin') { showToast('حذف الطلاب محصور بالمدير العام فقط!', 'error'); return; }
    const st = students[i];
    if (!st) return;
    openConfirmModal({
        title: 'حذف طالب من السجل',
        message: `هل تريد حذف الطالب (${st.name} - ${st.code}) من السجل نهائياً؟`,
        confirmText: 'حذف الطالب',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("remove_student", { code: st.code });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم حذف الطالب من السجل', 'warning');
        }
    });
}

function downloadCSV(csvText, filename) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8;' }));
    link.download = filename;
    link.click();
    showToast(`تم تنزيل الملف: ${filename} ✓`);
}

function csvSafeCell(val) {
    const s = String(val || "").replace(/"/g, '""');
    return /^[=+\-@]/.test(s) ? `"'${s}"` : `"${s}"`;
}

function exportDailyAttendanceCSV() {
    const date = document.getElementById('att-date-picker').value || getLastSchoolDayISO();
    if (isWeekendISO(date)) { showToast('التاريخ المختار يوم عطلة رسمية! اختر يوم دوام (الأحد – الخميس)', 'warning'); return; }
    const dayName = getArabicDayNameFromISO(date);
    let csv = "\uFEFFالرقم,رمز الطالب,الاسم الثلاثي المعتمد,الفرع,اليوم,التاريخ,الحالة,وقت الدخول,ملاحظات,عدد تبديلات الجهاز\n";
    students.forEach((s, i) => {
        const r = (s.attendance && s.attendance[date]) || { present: false, time: "-", note: "" };
        csv += `${i + 1},${csvSafeCell(s.code)},${csvSafeCell(s.name)},${csvSafeCell(s.branch || 'علمي')},${csvSafeCell(dayName)},${csvSafeCell(date)},${csvSafeCell(r.present ? 'حاضر' : 'غائب')},${csvSafeCell(r.time || '-')},${csvSafeCell(r.note || '')},${csvSafeCell((s.deviceSwitchCount || 0) + '/' + MAX_DEVICE_SWITCHES)}\n`;
    });
    downloadCSV(csv, `سجل_حضور_العاشر_${date}.csv`);
}

function exportMonthlyAttendanceCSV() {
    const dateSet = new Set();
    students.forEach(s => {
        if (s.attendance && typeof s.attendance === 'object') {
            Object.keys(s.attendance).forEach(d => { if (!isWeekendISO(d)) dateSet.add(d); });
        }
    });
    const today = getTodayISO(0);
    if (!isWeekendISO(today)) dateSet.add(today);

    const schoolDates = Array.from(dateSet).sort();
    if (schoolDates.length === 0) { showToast('لا توجد أيام دوام مسجلة للتصدير حتى الآن', 'warning'); return; }

    let header = "\uFEFFالرقم,رمز الطالب,الاسم الثلاثي المعتمد,الفرع,";
    schoolDates.forEach(d => header += `${csvSafeCell(d + ' (' + getArabicDayNameFromISO(d) + ')')},`);
    header += "مجموع أيام الحضور,مجموع أيام الغياب,نسبة الحضور %\n";

    let rows = "";
    students.forEach((s, i) => {
        let pTotal = 0, aTotal = 0;
        let line = `${i + 1},${csvSafeCell(s.code)},${csvSafeCell(s.name)},${csvSafeCell(s.branch || 'علمي')},`;
        schoolDates.forEach(d => {
            const r = s.attendance && s.attendance[d];
            if (r && r.present) { pTotal++; line += `${csvSafeCell('حاضر (' + (r.time || '-') + ')')},`; }
            else { aTotal++; line += `${csvSafeCell('غائب')},`; }
        });
        const totalDays = pTotal + aTotal;
        line += `${pTotal},${aTotal},${csvSafeCell(totalDays > 0 ? Math.round((pTotal / totalDays) * 100) + '%' : '0%')}\n`;
        rows += line;
    });
    downloadCSV(header + rows, `التقرير_التراكمي_للحضور_${getLastSchoolDayISO()}.csv`);
}

// =========================================================================
// 18. سبر المعلومات المؤتمت + شريط التقدم
// =========================================================================
function updateQuizProgress() {
    const total = quizzes.length;
    let answered = 0;
    quizzes.forEach((_, qIdx) => {
        if (document.querySelector(`input[name="quiz-q-${qIdx}"]:checked`)) answered++;
    });
    const txt = document.getElementById('quiz-progress-text');
    const bar = document.getElementById('quiz-progress-bar');
    if (txt) txt.innerText = `${answered} من أصل ${total} أسئلة`;
    if (bar) bar.style.width = total > 0 ? `${Math.round((answered / total) * 100)}%` : '0%';
}

function renderQuizzes() {
    const container = document.getElementById('quiz-questions-container');
    if (!container) return;
    if (quizzes.length === 0) {
        container.innerHTML = `<div class="lms-card p-6 rounded-3xl text-center text-xs text-slate-400">لا توجد أسئلة سبر مضافة حالياً.</div>`;
        updateQuizProgress();
        return;
    }
    const canDeleteQuiz = (currentRole === 'teacher' || currentRole === 'admin');
    container.innerHTML = quizzes.map((q, qIdx) => {
        const opts = (q.options || []).map((o, oIdx) => `
            <label id="q${qIdx}-opt${oIdx}-label" class="flex items-center gap-2.5 p-3 rounded-2xl border border-indigo-500/15 bg-indigo-500/5 hover:bg-indigo-500/10 cursor-pointer text-xs sm:text-sm transition">
                <input type="radio" name="quiz-q-${qIdx}" value="${oIdx}" onchange="updateQuizProgress()" class="accent-lms-primary">
                <span>${escapeHtml(o)}</span>
            </label>`).join('');
        const delBtn = canDeleteQuiz ? `<button type="button" onclick="deleteQuizQuestion(${qIdx})" class="bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 px-2.5 py-1 rounded-xl text-xs font-bold">🗑️ حذف</button>` : '';
        return `<div class="lms-card p-4 sm:p-5 rounded-3xl space-y-3">
            <div class="flex justify-between items-center gap-2">
                <span class="bg-indigo-500/15 text-lms-primary dark:text-indigo-200 text-xs font-extrabold px-3 py-0.5 rounded-full">${escapeHtml(q.subject)} • السؤال ${qIdx + 1}</span>
                ${delBtn}
            </div>
            <h4 class="font-extrabold text-sm sm:text-base text-indigo-950 dark:text-white leading-relaxed">${escapeHtml(q.q)}</h4>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${opts}</div>
        </div>`;
    }).join('');
    updateQuizProgress();
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise();
}

async function addQuizQuestion(e) {
    e.preventDefault();
    const res = await apiPost("add_quiz", {
        subject: document.getElementById('quiz-sub').value,
        q: document.getElementById('quiz-q').value,
        options: [
            document.getElementById('quiz-opt0').value,
            document.getElementById('quiz-opt1').value,
            document.getElementById('quiz-opt2').value,
            document.getElementById('quiz-opt3').value
        ],
        correct: parseInt(document.getElementById('quiz-correct').value, 10)
    });
    if (!res.ok) { showToast(res.error || 'تعذر إضافة السؤال', 'error'); return; }
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    showToast('تم إضافة السؤال ومزامنته مع الطلاب ✓');
}

function deleteQuizQuestion(qIdx) {
    const q = quizzes[qIdx];
    if (!q) return;
    openConfirmModal({
        title: 'حذف سؤال السبر',
        message: 'هل تريد حذف هذا السؤال من سبر المعلومات؟',
        confirmText: 'حذف السؤال',
        danger: true,
        onConfirm: async () => {
            const res = await apiPost("delete_quiz", { id: q.id || "", index: qIdx, q: q.q });
            if (!res.ok) { showToast(res.error || 'تعذر الحذف', 'error'); return; }
            await fetchFromCloud(false, true, false, true);
            showToast('تم حذف السؤال', 'warning');
        }
    });
}

function submitQuiz() {
    if (!quizzes.length) return;
    let score = 0;
    quizzes.forEach((q, qIdx) => {
        const sel = document.querySelector(`input[name="quiz-q-${qIdx}"]:checked`);
        (q.options || []).forEach((_, oIdx) => {
            const lbl = document.getElementById(`q${qIdx}-opt${oIdx}-label`);
            if (lbl) {
                lbl.classList.remove('bg-emerald-500/20', 'border-emerald-500', 'bg-rose-500/20', 'border-rose-500', 'font-extrabold');
                if (oIdx === q.correct) lbl.classList.add('bg-emerald-500/20', 'border-emerald-500', 'font-extrabold');
            }
        });
        if (sel) {
            const ans = parseInt(sel.value, 10);
            if (ans === q.correct) score++;
            else {
                const wrongLbl = document.getElementById(`q${qIdx}-opt${ans}-label`);
                if (wrongLbl) wrongLbl.classList.add('bg-rose-500/20', 'border-rose-500');
            }
        }
    });
    const pct = Math.round((score / quizzes.length) * 100);
    const badge = document.getElementById('quiz-score-badge');
    if (badge) {
        badge.classList.remove('hidden');
        badge.innerText = `النتيجة: ${score} / ${quizzes.length} (${pct}%)`;
    }
    showToast(`نتيجتك في السبر: ${score} من ${quizzes.length} (${pct}%)`, pct >= 60 ? 'success' : 'warning');
}

function resetQuiz() {
    const badge = document.getElementById('quiz-score-badge');
    if (badge) badge.classList.add('hidden');
    renderQuizzes();
    showToast('تم تصفير الإجابات — بالتوفيق!', 'info');
}
