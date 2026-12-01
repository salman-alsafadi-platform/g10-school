// =========================================================================
// المنصة التعليمية الافتراضية - الصف العاشر (app.js - الإصدار v13)
// فصل العلمي والأدبي في البرنامج + تحديث تلقائي آمن + واجهة نظيفة
// =========================================================================

const APP_VERSION = "13";
const MAX_DEVICE_SWITCHES = 3;
const WEEK_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس"];
const BREAK_1_TIME = "09:30 - 09:45";
const BREAK_2_TIME = "11:15 - 11:30";
const DEFAULT_CLOUD_URL = "https://script.google.com/macros/s/AKfycbzoOp5PCZdUxl8shKoJm5oGak7bhc8wwmPr1gGItWw_UaBfZfVKNUCgtMlTX0OWJX1EYA/exec";
const CUSTOM_LOGO_URL = "";

let deferredPwaPrompt = null;
let isSyncingNow = false;
let isScheduleEditorDirty = false;
let lookupDebounceTimer = null;
const dirtyLinkInputs = new Set();

// تنظيف أي بيانات حساسة قديمة كانت مخزنة محلياً
["g10_admin_pin", "g10_admin_device_id", "g10_teachers_v9", "g10_hosts_v10", "g10_students_v9", "g10_logs_v9"].forEach(k => {
    try { localStorage.removeItem(k); } catch (e) {}
});

// =========================================================================
// 1. أدوات الحماية (XSS + URL) والتاريخ وتنسيق النصوص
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

// =========================================================================
// 2. التحديث التلقائي الآمن لكسر الكاش
// =========================================================================
function isUserActivelyEditing() {
    if (isScheduleEditorDirty || isStaffLoggingIn || dirtyLinkInputs.size > 0) return true;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return true;
    const regModal = document.getElementById('student-reg-modal');
    const loginModal = document.getElementById('login-modal');
    if (regModal && !regModal.classList.contains('hidden')) return true;
    if (loginModal && !loginModal.classList.contains('hidden')) return true;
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
    div.className = 'fixed bottom-4 left-4 right-4 md:left-auto md:right-6 md:w-96 z-50 bg-indigo-950 text-white px-4 py-3 rounded-xl shadow-xl border border-amber-400 flex items-center justify-between gap-3 text-xs font-bold';
    div.innerHTML = `<span>🔄 يتوفر تحديث جديد للمنصة</span><button type="button" onclick="applyAppUpdateNow('${escapeHtml(newVer)}')" class="bg-amber-400 hover:bg-amber-300 text-slate-950 px-3 py-1.5 rounded-lg font-extrabold whitespace-nowrap">تحديث الآن</button>`;
    document.body.appendChild(div);
}

function checkAutoUpdate(serverVersion) {
    if (!serverVersion) return;
    const sv = String(serverVersion).trim();
    if (!sv || sv === APP_VERSION) return;

    let alreadyTried = "";
    try { alreadyTried = sessionStorage.getItem('g10_auto_reloaded_v') || ""; } catch (e) {}
    if (alreadyTried === sv || isUserActivelyEditing()) {
        showUpdateAvailableBanner(sv);
        return;
    }
    applyAppUpdateNow(sv);
}

// =========================================================================
// 3. أيقونات التطبيق وتثبيت PWA
// =========================================================================
function generateRealPngIcon(size) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.5, '#312e81');
    grad.addColorStop(1, '#4338ca');
    ctx.fillStyle = grad;

    const r = size * 0.22;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(size - r, 0);
    ctx.quadraticCurveTo(size, 0, size, r);
    ctx.lineTo(size, size - r);
    ctx.quadraticCurveTo(size, size, size - r, size);
    ctx.lineTo(r, size);
    ctx.quadraticCurveTo(0, size, 0, size - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.lineWidth = size * 0.03;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.floor(size * 0.44)}px sans-serif`;
    ctx.fillText('🎓', size / 2, size * 0.40);

    ctx.fillStyle = '#fbbf24';
    ctx.font = `bold ${Math.floor(size * 0.16)}px Cairo, sans-serif`;
    ctx.fillText('منصة العاشر', size / 2, size * 0.77);

    return canvas.toDataURL('image/png');
}

function setupAppIconsAndPWA() {
    const icon192 = CUSTOM_LOGO_URL || generateRealPngIcon(192);
    const icon512 = CUSTOM_LOGO_URL || generateRealPngIcon(512);

    const ids = ['app-favicon', 'apple-touch-icon', 'header-app-logo', 'banner-app-icon', 'modal-app-icon'];
    ids.forEach((id, i) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (i < 2) el.href = icon192;
        else el.src = icon192;
    });

    const startUrl = window.location.href.split('#')[0];
    const manifest = {
        name: "المنصة التعليمية الافتراضية - الصف العاشر",
        short_name: "منصة العاشر",
        description: "المنصة التعليمية الافتراضية لطلاب الصف العاشر - المنهاج السوري",
        start_url: startUrl,
        scope: startUrl.substring(0, startUrl.lastIndexOf('/') + 1),
        display: "standalone",
        orientation: "portrait",
        background_color: "#1e1b4b",
        theme_color: "#1e1b4b",
        icons: [
            { src: icon192, sizes: "192x192", type: "image/png", purpose: "any maskable" },
            { src: icon512, sizes: "512x512", type: "image/png", purpose: "any maskable" }
        ]
    };
    const pwaEl = document.getElementById('pwa-manifest');
    if (pwaEl) pwaEl.setAttribute('href', URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' })));
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (!localStorage.getItem('g10_pwa_dismissed')) {
        const banner = document.getElementById('pwa-install-banner');
        if (banner) banner.classList.remove('hidden');
    }
});

async function triggerPwaInstall() {
    if (deferredPwaPrompt) {
        deferredPwaPrompt.prompt();
        const { outcome } = await deferredPwaPrompt.userChoice;
        if (outcome === 'accepted') document.getElementById('pwa-install-banner').classList.add('hidden');
        deferredPwaPrompt = null;
    } else {
        document.getElementById('pwa-guide-modal').classList.remove('hidden');
        document.getElementById('pwa-guide-modal').classList.add('flex');
    }
}

function dismissPwaBanner() {
    localStorage.setItem('g10_pwa_dismissed', '1');
    document.getElementById('pwa-install-banner').classList.add('hidden');
}

function closePwaGuideModal() {
    document.getElementById('pwa-guide-modal').classList.add('hidden');
    document.getElementById('pwa-guide-modal').classList.remove('flex');
}

// =========================================================================
// 4. معرّف الجهاز ومعرّف جلسة الطالب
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

// =========================================================================
// 5. الحالة العامة والبرنامج الأسبوعي (مساران مستقلان: علمي + أدبي)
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
    const base = {
        periodTimes: [...defaultPeriodTimes],
        sci: makeDays(),
        lit: makeDays()
    };
    if (!ws || typeof ws !== 'object') return base;

    if (Array.isArray(ws.periodTimes) && ws.periodTimes.length === 6) {
        base.periodTimes = ws.periodTimes.map((t, idx) => (t && String(t).trim()) ? String(t).trim() : defaultPeriodTimes[idx]);
    }

    // الصيغة الجديدة: جدولان مستقلان للعلمي والأدبي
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

    // ترحيل تلقائي من الصيغة القديمة (days) بدون فقدان أي حصة
    if (ws.days && typeof ws.days === 'object') {
        ["0", "1", "2", "3", "4"].forEach(dk => {
            if (Array.isArray(ws.days[dk])) {
                for (let p = 0; p < 6; p++) {
                    const s = ws.days[dk][p];
                    if (!s || typeof s !== 'object' || !s.subject || s.subject === "فراغ") continue;
                    const item = { subject: s.subject, teacher: s.teacher || "" };
                    if (s.branch === "علمي") {
                        base.sci[dk][p] = { ...item };
                    } else if (s.branch === "أدبي") {
                        base.lit[dk][p] = { ...item };
                    } else {
                        base.sci[dk][p] = { ...item };
                        base.lit[dk][p] = { ...item };
                    }
                }
            }
        });
    }
    return base;
}

const subjectColorPalettes = [
    "bg-blue-50 border-blue-200 text-blue-900",
    "bg-purple-50 border-purple-200 text-purple-900",
    "bg-emerald-50 border-emerald-200 text-emerald-900",
    "bg-teal-50 border-teal-200 text-teal-900",
    "bg-amber-50 border-amber-200 text-amber-900",
    "bg-indigo-50 border-indigo-200 text-indigo-900",
    "bg-pink-50 border-pink-200 text-pink-900",
    "bg-cyan-50 border-cyan-200 text-cyan-900",
    "bg-orange-50 border-orange-200 text-orange-900",
    "bg-lime-50 border-lime-200 text-lime-900"
];

const defaultSyrianSubjects = [
    { name: "الرياضيات", icon: "📐", color: "bg-blue-50 border-blue-200 text-blue-900", driveUrl: "" },
    { name: "الفيزياء", icon: "⚡", color: "bg-purple-50 border-purple-200 text-purple-900", driveUrl: "" },
    { name: "الكيمياء", icon: "🧪", color: "bg-emerald-50 border-emerald-200 text-emerald-900", driveUrl: "" },
    { name: "علم الأحياء", icon: "🧬", color: "bg-teal-50 border-teal-200 text-teal-900", driveUrl: "" },
    { name: "اللغة العربية", icon: "📖", color: "bg-amber-50 border-amber-200 text-amber-900", driveUrl: "" },
    { name: "التربية الدينية", icon: "🕌", color: "bg-emerald-50 border-emerald-200 text-emerald-900", driveUrl: "" },
    { name: "اللغة الإنكليزية", icon: "🌐", color: "bg-indigo-50 border-indigo-200 text-indigo-900", driveUrl: "" },
    { name: "اللغة الفرنسية", icon: "🗼", color: "bg-pink-50 border-pink-200 text-pink-900", driveUrl: "" },
    { name: "المعلوماتية", icon: "💻", color: "bg-cyan-50 border-cyan-200 text-cyan-900", driveUrl: "" },
    { name: "التاريخ", icon: "🏛️", color: "bg-orange-50 border-orange-200 text-orange-900", driveUrl: "" },
    { name: "الجغرافيا", icon: "🌍", color: "bg-lime-50 border-lime-200 text-lime-900", driveUrl: "" },
    { name: "الفلسفة", icon: "💡", color: "bg-fuchsia-50 border-fuchsia-200 text-fuchsia-900", driveUrl: "" },
    { name: "التربية الوطنية", icon: "🇸🇾", color: "bg-red-50 border-red-200 text-red-900", driveUrl: "" }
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
let filterOnlyMyClasses = false;
let loginMode = "teacher";
let isStaffLoggingIn = false;

const jsDayNow = new Date().getDay();
let selectedScheduleDay = (jsDayNow >= 0 && jsDayNow <= 4) ? jsDayNow : 0;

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
// 6. طبقة الاتصال الآمن بالسيرفر
// =========================================================================
function getActiveCloudUrl() {
    const saved = localStorage.getItem('g10_admin_cloud_url');
    return (saved && saved.trim() !== "") ? saved.trim() : DEFAULT_CLOUD_URL;
}

function updateSyncBadge(text, classes) {
    const el = document.getElementById('sync-status');
    if (!el) return;
    el.innerText = text;
    el.className = `text-[11px] px-2.5 py-0.5 rounded-full font-bold ${classes}`;
}

async function apiPost(action, payload = {}, silentBadge = false) {
    const url = getActiveCloudUrl();
    if (!url) return { ok: false, error: "رابط المنصة غير محدد." };

    if (!silentBadge) updateSyncBadge("⬆️ جارٍ الحفظ...", "bg-sky-500/20 text-sky-300");
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                action: action,
                payload: payload,
                token: staffAuthToken || ""
            })
        });
        const data = await res.json();
        if (data && data.unauthorized) {
            updateSyncBadge("🔒 انتهت الجلسة", "bg-amber-500/20 text-amber-300");
            alert(data.error || "⛔ انتهت جلستك، يرجى إعادة تسجيل الدخول.");
            logoutUser(true);
            return data;
        }
        if (!silentBadge) {
            updateSyncBadge(data && data.ok ? "🟢 متصل" : "⚠️ تعذر الحفظ",
                data && data.ok ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300");
        }
        return data || { ok: false, error: "تعذر إتمام الطلب، حاول مجدداً." };
    } catch (e) {
        if (!silentBadge) updateSyncBadge("🔴 غير متصل", "bg-rose-500/20 text-rose-300");
        return { ok: false, error: "تعذر الاتصال، تأكد من الإنترنت وحاول مجدداً." };
    }
}

async function fetchFromCloud(showAlert = false, silent = false, skipSessionVerify = false, forceFetch = false) {
    if (!forceFetch && isSyncingNow) return false;
    const url = getActiveCloudUrl();
    if (!url) return false;

    isSyncingNow = true;
    if (!silent) updateSyncBadge("⏳ جارٍ التحديث...", "bg-sky-500/20 text-sky-300");

    try {
        const qs = new URLSearchParams();
        qs.set("t", String(Date.now()));
        if (staffAuthToken) {
            qs.set("token", staffAuthToken);
        } else if (currentRole === "student" && currentStudentProfile && currentStudentProfile.code) {
            qs.set("studentCode", currentStudentProfile.code);
            qs.set("sessionId", MY_SESSION_ID || "");
        }

        const res = await fetch(`${url}?${qs.toString()}`, { redirect: "follow" });
        const data = await res.json();

        if (!data || !data.ok) {
            updateSyncBadge("⚠️ بانتظار البيانات", "bg-amber-500/20 text-amber-300");
            return false;
        }

        if (data.appVersion) {
            checkAutoUpdate(data.appVersion);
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
                    alert("🔄 انتهت الجلسة، يرجى إعادة تسجيل الدخول.");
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
        renderSubjects();
        renderWeeklySchedule();
        renderLessons();
        renderStudents();
        renderQuizzes();
        if (!isScheduleEditorDirty) renderAdminScheduleEditor();
        renderAdminDashboard();
        updateHeaderButtons();
        updateSyncBadge("🟢 متصل", "bg-emerald-500/20 text-emerald-300");

        if (showAlert) alert("✅ تم تحديث البيانات والبرنامج وسجل الحضور بنجاح.");
        return true;
    } catch (e) {
        if (!silent) updateSyncBadge("🔴 غير متصل", "bg-rose-500/20 text-rose-300");
        if (showAlert) alert("⚠️ تعذر الاتصال، تأكد من الإنترنت وحاول مجدداً.");
        return false;
    } finally {
        isSyncingNow = false;
    }
}

async function syncToCloud(showAlert = false) {
    const ok = await fetchFromCloud(false, false, false, true);
    if (showAlert) {
        alert(ok ? "✅ كل التعديلات محفوظة تلقائياً وتم تحديث البيانات الآن." : "⚠️ تعذر الاتصال حالياً.");
    }
    return ok;
}

// =========================================================================
// 7. مسودة تحضير الدرس وقفل المادة للأساتذة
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
        badge.classList.add('hidden');
        clearBtn.classList.add('hidden');
        return;
    }
    const draft = safeParseJSON(localStorage.getItem(getDraftStorageKey()), null);
    const hasContent = draft && (draft.title?.trim() || draft.notes?.trim() || draft.pdf?.trim() || draft.video?.trim());
    if (!hasContent) {
        badge.classList.add('hidden');
        clearBtn.classList.add('hidden');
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
    if (askConfirm && !confirm("هل تريد مسح المسودة المحفوظة حالياً؟")) return;
    localStorage.removeItem(getDraftStorageKey());
    document.getElementById('prep-title').value = '';
    document.getElementById('prep-notes').value = '';
    document.getElementById('prep-pdf').value = '';
    document.getElementById('prep-video').value = '';
    document.getElementById('prep-date').value = getTodayISO(0);
    enforceTeacherSubjectLock();
    updateDraftBadgeUI(null);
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
            prepSubSelect.className = "w-full border-2 border-amber-400 rounded-lg p-2.5 bg-amber-50 font-extrabold text-indigo-950";
            if (lockText) lockText.innerHTML = `✨ متاح لك النشر في <span class="text-amber-800 underline">اللغة العربية</span> و<span class="text-emerald-800 underline">التربية الدينية</span>.`;
        } else {
            const assignedSubject = currentTeacherSubject || (tObj && tObj.subject) || "الرياضيات";
            prepSubSelect.innerHTML = `<option value="${escapeHtml(assignedSubject)}">${escapeHtml(assignedSubject)}</option>`;
            prepSubSelect.value = assignedSubject;
            prepSubSelect.disabled = true;
            prepSubSelect.className = "w-full border-2 border-indigo-300 rounded-lg p-2.5 bg-indigo-50/80 font-extrabold text-indigo-950 cursor-not-allowed pointer-events-none";
            if (lockText) lockText.innerHTML = `🔒 المادة المثبّتة: <span class="bg-indigo-900 text-white px-2.5 py-0.5 rounded-md">${escapeHtml(assignedSubject)}</span>`;
        }
    } else if (currentRole === 'admin') {
        const prevVal = prepSubSelect.value;
        prepSubSelect.innerHTML = syrianG10Subjects.map(sub => `<option value="${escapeHtml(sub.name)}">${escapeHtml(sub.name)}</option>`).join('');
        if (prevVal && Array.from(prepSubSelect.options).some(o => o.value === prevVal)) prepSubSelect.value = prevVal;
        prepSubSelect.disabled = false;
        prepSubSelect.className = "w-full border border-slate-300 rounded-lg p-2.5 bg-slate-50 font-bold";
        if (lockText) lockText.innerHTML = `👑 يمكنك اختيار أي مادة من المنهاج.`;
    } else {
        prepSubSelect.disabled = false;
        prepSubSelect.className = "w-full border border-slate-300 rounded-lg p-2.5 bg-slate-50";
    }
}

// =========================================================================
// 8. تهيئة الصفحة وتحديث واجهة الأدوار (نظيفة بدون تكرار)
// =========================================================================
function applyRoleUI() {
    const roleBadge = document.getElementById('role-badge');
    const prepLabel = document.getElementById('prep-teacher-label');

    if (currentRole === 'teacher') {
        document.body.className = "bg-slate-100 text-slate-800 min-h-screen flex flex-col role-teacher";
        roleBadge.innerText = "أستاذ 👨‍🏫";
        roleBadge.className = "bg-amber-500/20 text-amber-300 border border-amber-400/30 text-xs px-2.5 py-0.5 rounded-full font-bold";
        if (prepLabel) prepLabel.innerText = `الأستاذ: ${currentTeacherName}`;
    } else if (currentRole === 'broadcaster') {
        document.body.className = "bg-slate-100 text-slate-800 min-h-screen flex flex-col role-broadcaster";
        roleBadge.innerText = "جهاز البث 💻";
        roleBadge.className = "bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 text-xs px-2.5 py-0.5 rounded-full font-bold";
    } else if (currentRole === 'admin') {
        document.body.className = "bg-slate-100 text-slate-800 min-h-screen flex flex-col role-admin";
        roleBadge.innerText = "المدير العام 👑";
        roleBadge.className = "bg-rose-500/20 text-rose-300 border border-rose-400/30 text-xs px-2.5 py-0.5 rounded-full font-bold";
        if (prepLabel) prepLabel.innerText = "إشراف الإدارة";
    } else {
        document.body.className = "bg-slate-100 text-slate-800 min-h-screen flex flex-col";
        roleBadge.innerText = "طالب 👨‍🎓";
        roleBadge.className = "bg-sky-500/20 text-sky-300 border border-sky-400/30 text-xs px-2.5 py-0.5 rounded-full font-bold";
    }

    enforceTeacherSubjectLock();
    restoreLessonDraftIfAny();
    updateHeaderButtons();
    updateStudentBarUI();
}

function detectInAppBrowserTip() {
    const ua = navigator.userAgent || "";
    const isInApp = /WhatsApp|FBAN|FBAV|Instagram|Telegram|wv\)/i.test(ua);
    const warnEl = document.getElementById('inapp-browser-warning');
    if (warnEl) warnEl.classList.toggle('hidden', !isInApp);
}

function initStaticUiCleanup() {
    const lockBadge = document.getElementById('device-lock-badge');
    if (lockBadge) lockBadge.innerText = "جلسة نشطة";

    const staffBtn = document.getElementById('staff-login-submit-btn');
    if (staffBtn) staffBtn.innerText = "تسجيل الدخول";

    // حماية حقول روابط Meet وDrive من الكتابة فوقها أثناء لصق المدير
    ['daily-meet-sci', 'daily-meet-lit', 'general-drive-input', 'homework-drive-input'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => dirtyLinkInputs.add(id));
    });

    // عند تغيير اليوم في محرر المدير نسمح بإعادة رسم المحرر لليوم الجديد
    const daySel = document.getElementById('admin-edit-day-select');
    if (daySel) {
        daySel.addEventListener('change', () => {
            isScheduleEditorDirty = false;
            renderAdminScheduleEditor();
        });
    }
}

document.addEventListener('DOMContentLoaded', function() {
    setupAppIconsAndPWA();
    initStaticUiCleanup();
    document.getElementById('prep-date').value = getTodayISO(0);
    document.getElementById('att-date-picker').value = getLastSchoolDayISO();
    document.getElementById('cloud-url').value = getActiveCloudUrl();
    detectInAppBrowserTip();
    updateDailyMeetInputsUI();
    renderSubjects();
    applyRoleUI();
    renderWeeklySchedule();
    renderLessons();
    renderStudents();
    renderQuizzes();
    renderAdminScheduleEditor();
    renderAdminDashboard();

    if (!localStorage.getItem('g10_pwa_dismissed')) {
        document.getElementById('pwa-install-banner').classList.remove('hidden');
    }

    if (currentRole === 'student' && !currentStudentProfile) {
        openStudentRegModal(false, false);
    }

    fetchFromCloud(false, true, false, true);

    setInterval(() => {
        if (!isStaffLoggingIn && !isSyncingNow) {
            fetchFromCloud(false, true, false, false);
        }
    }, 20000);
});

// =========================================================================
// 9. القاعة المباشرة وروابط Google Drive (محمية أثناء التعديل)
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
    if (sanitizeUrl(dailyMeetLinks.homeworkDrive)) {
        hwBtn.classList.remove('hidden');
        hwBtn.classList.add('flex');
    } else {
        hwBtn.classList.add('hidden');
        hwBtn.classList.remove('flex');
    }
}

async function openGeneralDriveFolder() {
    const url = sanitizeUrl(dailyMeetLinks.generalDrive);
    if (!url) {
        if (currentRole === 'admin' || currentRole === 'teacher') {
            const inputUrl = prompt("📂 الصق رابط مجلد Google Drive العام للمنهاج والوظائف (يبدأ بـ https://):");
            if (inputUrl && sanitizeUrl(inputUrl)) {
                const res = await apiPost("update_drive_links", {
                    generalDrive: sanitizeUrl(inputUrl),
                    homeworkDrive: sanitizeUrl(dailyMeetLinks.homeworkDrive)
                });
                if (res.ok) {
                    dirtyLinkInputs.delete('general-drive-input');
                    await fetchFromCloud(false, true, false, true);
                    window.open(sanitizeUrl(inputUrl), '_blank', 'noopener,noreferrer');
                } else {
                    alert(res.error || "تعذر الحفظ.");
                }
            }
        } else {
            alert("📂 سيقوم الأستاذ أو الإدارة برفع رابط مجلد الـ Drive العام قريباً!");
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
    if (generalDrive && !sanitizeUrl(generalDrive)) return alert("⚠️ رابط Drive العام يجب أن يبدأ بـ https://");
    if (homeworkDrive && !sanitizeUrl(homeworkDrive)) return alert("⚠️ رابط الوظائف يجب أن يبدأ بـ https://");

    const res = await apiPost("update_drive_links", { generalDrive, homeworkDrive });
    if (!res.ok) return alert(res.error || "تعذر حفظ الروابط.");
    dirtyLinkInputs.delete('general-drive-input');
    dirtyLinkInputs.delete('homework-drive-input');
    await fetchFromCloud(false, true, false, true);
    alert("✅ تم حفظ وتعميم روابط مجلد الـ Drive العام بنجاح!");
}

async function saveDailyMeetLinks() {
    if (currentRole !== 'admin' && currentRole !== 'teacher' && currentRole !== 'broadcaster') return;
    const sci = document.getElementById('daily-meet-sci').value.trim();
    const lit = document.getElementById('daily-meet-lit').value.trim();
    if (!sanitizeUrl(sci)) return alert("⚠️ يرجى وضع رابط Google Meet صحيح يبدأ بـ https://");
    if (lit && !sanitizeUrl(lit)) return alert("⚠️ رابط قاعة الأدبي يجب أن يبدأ بـ https://");

    const res = await apiPost("update_daily_meet", { sci, lit });
    if (!res.ok) return alert(res.error || "تعذر حفظ الرابط.");
    dirtyLinkInputs.delete('daily-meet-sci');
    dirtyLinkInputs.delete('daily-meet-lit');
    await fetchFromCloud(false, true, false, true);
    alert("✅ تم تثبيت رابط القاعة المباشرة لليوم الدراسي!");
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
    if (!targetUrl) return alert("لم يتم تفعيل رابط القاعة المباشرة لهذا اليوم بعد!");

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
    let text = `🎓 *رابط الدوام المدرسي الافتراضي الموحد لليوم (${today})*\n` +
               `📌 يبقى هذا الرابط مفعلاً طوال اليوم الدراسي ويتبدل الأساتذة داخل القاعة حسب برنامج الحصص:\n\n` +
               `🔬 *رابط قاعة Google Meet:*\n${sciLink}`;
    if (sanitizeUrl(dailyMeetLinks.lit)) text += `\n\n📖 *رابط قاعة الأدبي:*\n${sanitizeUrl(dailyMeetLinks.lit)}`;
    if (sanitizeUrl(dailyMeetLinks.generalDrive)) text += `\n\n📂 *مجلد المواد والوظائف (Drive):*\n${sanitizeUrl(dailyMeetLinks.generalDrive)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

// =========================================================================
// 10. دخول الطلاب ولابتوبات البث (H)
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
        alert("⚠️ يرجى إدخال رمز الطالب المعتمد من الإدارة (A...) أولاً!");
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
        if (!/^H\d+$/.test(code)) return alert("⚠️ صيغة الرمز غير صحيحة!");
        const secretPin = document.getElementById('reg-secret-host-pin').value.trim();
        if (!secretPin) return alert("⚠️ يرجى إدخال كلمة المرور الخاصة بهذا الرمز!");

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
        btn.innerText = "✅ تسجيل الدخول";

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
        await fetchFromCloud(false, true, false, true);
        return;
    }

    // 2) دخول الطالب
    if (!/^A\d+$/.test(code)) {
        return alert("⚠️ يرجى إدخال رمز طالب صحيح يبدأ بحرف A وبجانبه رقم (مثال: A101)");
    }

    btn.disabled = true;
    btn.innerText = "⏳ جارٍ تسجيل الدخول...";

    const res = await apiPost("student_login", {
        code: code,
        deviceId: THIS_DEVICE_ID,
        source: "main"
    });

    btn.disabled = false;
    btn.innerText = "✅ تسجيل الدخول";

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

    const extra = res.switchNotice ? `\n${res.switchNotice}` : "";
    alert(`✅ أهلاً بك يا (${res.profile.name})!${extra}`);
    fetchFromCloud(false, true, false, true);
}

function updateStudentBarUI() {
    const bar = document.getElementById('student-info-bar');
    const lockBadge = document.getElementById('device-lock-badge');
    if (lockBadge) lockBadge.innerText = "جلسة نشطة";

    if (currentRole === 'teacher') {
        const subPart = currentTeacherSubject ? ` • <span class="text-indigo-200">${escapeHtml(currentTeacherSubject)}</span>` : '';
        bar.innerHTML = `<b class="text-amber-300">${escapeHtml(currentTeacherName)}</b>${subPart}`;
        bar.classList.remove('hidden');
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentRole === 'broadcaster') {
        bar.innerHTML = `<b class="text-cyan-300">${escapeHtml(currentTeacherName)}</b> • <span class="font-mono text-indigo-200">${escapeHtml(currentHostCode)}</span>`;
        bar.classList.remove('hidden');
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentRole === 'admin') {
        bar.innerText = "";
        bar.classList.add('hidden');
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else if (currentStudentProfile) {
        bar.innerHTML = `<b class="text-white">${escapeHtml(currentStudentProfile.name)}</b> • <b class="text-amber-300 font-mono">${escapeHtml(currentStudentProfile.code)}</b> • <b class="text-emerald-300">${escapeHtml(currentStudentProfile.branch)}</b>`;
        bar.classList.remove('hidden');
        if (lockBadge) lockBadge.classList.remove('hidden');
    } else {
        bar.innerText = "الصف العاشر (علمي / أدبي) - المنهاج السوري";
        bar.classList.remove('hidden');
        if (lockBadge) lockBadge.classList.add('hidden');
    }
}

// =========================================================================
// 11. البرنامج التفاعلي الأسبوعي المستقل للعلمي والأدبي + محرر المدير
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
            ? 'bg-indigo-600 text-white shadow-md'
            : (isToday ? 'bg-emerald-100 text-emerald-900 border border-emerald-400' : 'bg-slate-100 text-slate-700 hover:bg-slate-200');
        return `<button onclick="selectScheduleDay(${idx})" class="${cls} px-4 py-2 rounded-xl text-xs md:text-sm font-extrabold transition flex items-center gap-1.5">
            <span>${escapeHtml(dayName)}</span>
            ${isToday ? '<span class="bg-emerald-500 text-white text-[10px] px-1.5 py-0.5 rounded-full">اليوم</span>' : ''}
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
            return `<div class="p-4 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col justify-between">
                <div class="flex justify-between items-center text-xs text-slate-500 font-bold mb-2">
                    <span>الحصة ${pIdx + 1}</span>
                    <span dir="ltr" class="font-mono bg-slate-200 px-2 py-0.5 rounded">${escapeHtml(times[pIdx] || '')}</span>
                </div>
                <div class="text-center py-2"><span class="text-lg">🌿</span><h4 class="font-extrabold text-slate-500 text-sm">حصة فراغ</h4></div>
            </div>`;
        }

        const bBadge = branchLabel === "أدبي"
            ? `<span class="bg-amber-100 text-amber-800 text-[11px] px-2 py-0.5 rounded font-bold">أدبي</span>`
            : (branchLabel === "مشترك"
                ? `<span class="bg-purple-100 text-purple-800 text-[11px] px-2 py-0.5 rounded font-bold">مشترك (علمي وأدبي)</span>`
                : `<span class="bg-sky-100 text-sky-800 text-[11px] px-2 py-0.5 rounded font-bold">علمي</span>`);

        return `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, '${branchKey}')" class="cursor-pointer p-4 rounded-xl border border-indigo-200 bg-gradient-to-br from-white to-indigo-50/60 hover:border-indigo-500 hover:shadow-md transition flex flex-col justify-between">
            <div class="flex justify-between items-center text-xs mb-2">
                <span class="font-extrabold text-indigo-700">الحصة ${pIdx + 1}</span>
                <span dir="ltr" class="font-mono bg-indigo-100 text-indigo-900 px-2 py-0.5 rounded font-bold">${escapeHtml(times[pIdx] || '')}</span>
            </div>
            <div class="mb-2">
                <h4 class="text-base font-extrabold text-indigo-950">${escapeHtml(slot.subject)}</h4>
                <p class="text-xs text-slate-600 font-semibold mt-0.5">👨‍🏫 ${escapeHtml(slot.teacher || 'أستاذ المادة')}</p>
            </div>
            <div class="flex justify-between items-center pt-2 border-t border-indigo-100 text-[11px]">
                ${bBadge}
                <span class="text-indigo-700 font-bold">عرض دروس المادة ←</span>
            </div>
        </div>`;
    }

    function buildSlotCard(pIdx) {
        const sSci = sciDay[pIdx] || { subject: "فراغ", teacher: "" };
        const sLit = litDay[pIdx] || { subject: "فراغ", teacher: "" };

        if (branchFilter === "علمي") return buildSingleBranchCard(pIdx, sSci, 'sci', 'علمي');
        if (branchFilter === "أدبي") return buildSingleBranchCard(pIdx, sLit, 'lit', 'أدبي');

        // عرض كل الفروع معاً (شعبة العلمي + شعبة الأدبي في نفس التوقيت)
        const sciFree = !sSci.subject || sSci.subject === "فراغ";
        const litFree = !sLit.subject || sLit.subject === "فراغ";

        if (sciFree && litFree) {
            return filterOnlyMyClasses && currentRole === 'teacher' ? '' : buildSingleBranchCard(pIdx, sSci, 'sci', 'علمي');
        }
        if (isSameSlotData(sSci, sLit)) {
            return buildSingleBranchCard(pIdx, sSci, 'sci', 'مشترك');
        }

        const showSci = !sciFree && matchesTeacher(sSci);
        const showLit = !litFree && matchesTeacher(sLit);
        if (filterOnlyMyClasses && currentRole === 'teacher' && !showSci && !showLit) return '';

        const sciBlock = sciFree
            ? `<div class="p-2.5 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 flex items-center justify-between"><span class="bg-sky-50 text-sky-700 px-1.5 py-0.5 rounded font-bold text-[10px]">علمي</span><span>فراغ</span></div>`
            : `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, 'sci')" class="cursor-pointer p-2.5 rounded-lg bg-sky-50/70 hover:bg-sky-100/80 border border-sky-200 transition">
                <div class="flex items-center justify-between gap-1">
                    <span class="font-extrabold text-indigo-950 text-sm">${escapeHtml(sSci.subject)}</span>
                    <span class="bg-sky-100 text-sky-800 text-[10px] px-1.5 py-0.5 rounded font-bold">🔬 علمي</span>
                </div>
                <div class="text-[11px] text-slate-600 mt-0.5">👨‍🏫 ${escapeHtml(sSci.teacher || 'أستاذ المادة')}</div>
            </div>`;

        const litBlock = litFree
            ? `<div class="p-2.5 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 flex items-center justify-between"><span class="bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded font-bold text-[10px]">أدبي</span><span>فراغ</span></div>`
            : `<div onclick="jumpToSubjectFromSlot(${selectedScheduleDay}, ${pIdx}, 'lit')" class="cursor-pointer p-2.5 rounded-lg bg-amber-50/70 hover:bg-amber-100/80 border border-amber-200 transition">
                <div class="flex items-center justify-between gap-1">
                    <span class="font-extrabold text-indigo-950 text-sm">${escapeHtml(sLit.subject)}</span>
                    <span class="bg-amber-100 text-amber-800 text-[10px] px-1.5 py-0.5 rounded font-bold">📖 أدبي</span>
                </div>
                <div class="text-[11px] text-slate-600 mt-0.5">👨‍🏫 ${escapeHtml(sLit.teacher || 'أستاذ المادة')}</div>
            </div>`;

        return `<div class="p-3.5 rounded-xl border border-indigo-200 bg-white shadow-sm flex flex-col gap-2">
            <div class="flex justify-between items-center text-xs pb-1.5 border-b border-slate-100">
                <span class="font-extrabold text-indigo-700">الحصة ${pIdx + 1}</span>
                <span dir="ltr" class="font-mono bg-indigo-100 text-indigo-900 px-2 py-0.5 rounded font-bold">${escapeHtml(times[pIdx] || '')}</span>
            </div>
            ${(!filterOnlyMyClasses || currentRole !== 'teacher' || showSci) ? sciBlock : ''}
            ${(!filterOnlyMyClasses || currentRole !== 'teacher' || showLit) ? litBlock : ''}
        </div>`;
    }

    const g1 = [buildSlotCard(0), buildSlotCard(1)].filter(Boolean).join('');
    const g2 = [buildSlotCard(2), buildSlotCard(3)].filter(Boolean).join('');
    const g3 = [buildSlotCard(4), buildSlotCard(5)].filter(Boolean).join('');

    if (!g1 && !g2 && !g3) {
        cardsWrap.innerHTML = `<div class="p-6 text-center text-slate-400 text-sm bg-slate-50 rounded-xl border">لا توجد حصص مطابقة للفلتر في هذا اليوم.</div>`;
    } else {
        cardsWrap.innerHTML = `
            ${g1 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g1}</div>` : ''}
            <div class="bg-amber-50 border border-amber-300 text-amber-900 rounded-xl px-4 py-2 text-xs font-extrabold flex flex-wrap justify-between items-center gap-2">
                <span>☕ الاستراحة الأولى (15 دقيقة)</span>
                <span dir="ltr" class="font-mono bg-amber-200/80 px-2.5 py-0.5 rounded">${BREAK_1_TIME}</span>
            </div>
            ${g2 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g2}</div>` : ''}
            <div class="bg-amber-50 border border-amber-300 text-amber-900 rounded-xl px-4 py-2 text-xs font-extrabold flex flex-wrap justify-between items-center gap-2">
                <span>☕ الاستراحة الثانية (15 دقيقة)</span>
                <span dir="ltr" class="font-mono bg-amber-200/80 px-2.5 py-0.5 rounded">${BREAK_2_TIME}</span>
            </div>
            ${g3 ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${g3}</div>` : ''}
        `;
    }

    // الجدول الأسبوعي الكامل
    const thead = document.getElementById('schedule-full-thead');
    const tbody = document.getElementById('schedule-full-tbody');

    thead.innerHTML = `<tr class="bg-indigo-950 text-white">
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
                if (isFree) return `<td class="p-2 text-slate-400 bg-slate-50/70 border-r border-slate-100">فراغ</td>`;
                return `<td onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, '${bk}')" class="p-2 border-r border-slate-100 cursor-pointer hover:bg-indigo-100/70 transition">
                    <div class="font-extrabold text-indigo-950">${escapeHtml(s.subject)}</div>
                    <div class="text-[10px] text-slate-500">${escapeHtml(s.teacher || '')}</div>
                </td>`;
            }

            const sciFree = !sSci.subject || sSci.subject === "فراغ";
            const litFree = !sLit.subject || sLit.subject === "فراغ";
            if (sciFree && litFree) return `<td class="p-2 text-slate-400 bg-slate-50/70 border-r border-slate-100">فراغ</td>`;
            if (isSameSlotData(sSci, sLit)) {
                return `<td onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'sci')" class="p-2 border-r border-slate-100 cursor-pointer hover:bg-indigo-100/70 transition">
                    <div class="font-extrabold text-indigo-950">${escapeHtml(sSci.subject)}</div>
                    <div class="text-[10px] text-slate-500">${escapeHtml(sSci.teacher || '')}</div>
                    <div class="text-[9px] font-bold text-purple-700">مشترك</div>
                </td>`;
            }
            return `<td class="p-1.5 border-r border-slate-100 align-top space-y-1">
                ${!sciFree ? `<div onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'sci')" class="cursor-pointer bg-sky-50 hover:bg-sky-100 rounded p-1"><div class="text-[9px] font-bold text-sky-700">علمي</div><div class="font-extrabold text-indigo-950 text-[11px]">${escapeHtml(sSci.subject)}</div></div>` : ''}
                ${!litFree ? `<div onclick="jumpToSubjectFromSlot(${dIdx}, ${p}, 'lit')" class="cursor-pointer bg-amber-50 hover:bg-amber-100 rounded p-1"><div class="text-[9px] font-bold text-amber-700">أدبي</div><div class="font-extrabold text-indigo-950 text-[11px]">${escapeHtml(sLit.subject)}</div></div>` : ''}
            </td>`;
        };

        return `<tr class="${isToday ? 'bg-emerald-50/70' : 'hover:bg-slate-50'}">
            <td class="p-2.5 text-right font-extrabold text-indigo-950 whitespace-nowrap">${escapeHtml(dayName)} ${isToday ? '🟢' : ''}</td>
            ${buildCell(0)}${buildCell(1)}
            <td class="p-1.5 bg-amber-50/80 text-amber-800 font-bold text-[10px] border-r border-amber-200">☕ 15 د</td>
            ${buildCell(2)}${buildCell(3)}
            <td class="p-1.5 bg-amber-50/80 text-amber-800 font-bold text-[10px] border-r border-amber-200">☕ 15 د</td>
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
        if (idx === 2) pills += `<span class="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-1 rounded-lg text-[11px] font-bold">☕ استراحة 09:30</span>`;
        if (idx === 4) pills += `<span class="bg-amber-50 text-amber-800 border border-amber-200 px-2 py-1 rounded-lg text-[11px] font-bold">☕ استراحة 11:15</span>`;
        const startT = (times[idx] || '').split('-')[0].trim();

        if (studentBranch === "علمي" || studentBranch === "أدبي") {
            const bk = studentBranch === "أدبي" ? 'lit' : 'sci';
            const s = bk === 'lit' ? litDay[idx] : sciDay[idx];
            const isFree = !s || !s.subject || s.subject === "فراغ";
            pills += isFree
                ? `<span class="bg-slate-100 text-slate-400 border border-dashed border-slate-300 px-2.5 py-1 rounded-lg text-xs">ح${idx + 1}: فراغ</span>`
                : `<button onclick="jumpToSubjectFromSlot(${displayDayIdx}, ${idx}, '${bk}')" class="bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1 rounded-lg text-xs font-bold transition"><span class="text-indigo-600">ح${idx + 1}</span> (${escapeHtml(startT)}): ${escapeHtml(s.subject)}</button>`;
        } else {
            const sSci = sciDay[idx] || { subject: "فراغ", teacher: "" };
            const sLit = litDay[idx] || { subject: "فراغ", teacher: "" };
            const sciFree = !sSci.subject || sSci.subject === "فراغ";
            const litFree = !sLit.subject || sLit.subject === "فراغ";
            if (sciFree && litFree) {
                pills += `<span class="bg-slate-100 text-slate-400 border border-dashed border-slate-300 px-2.5 py-1 rounded-lg text-xs">ح${idx + 1}: فراغ</span>`;
            } else if (isSameSlotData(sSci, sLit)) {
                pills += `<button onclick="jumpToSubjectFromSlot(${displayDayIdx}, ${idx}, 'sci')" class="bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1 rounded-lg text-xs font-bold transition"><span class="text-indigo-600">ح${idx + 1}</span> (${escapeHtml(startT)}): ${escapeHtml(sSci.subject)}</button>`;
            } else {
                const labelParts = [];
                if (!sciFree) labelParts.push(`علمي: ${escapeHtml(sSci.subject)}`);
                if (!litFree) labelParts.push(`أدبي: ${escapeHtml(sLit.subject)}`);
                pills += `<button onclick="switchTab('schedule-tab', document.getElementById('nav-btn-schedule'))" class="bg-indigo-50 hover:bg-indigo-100 text-indigo-950 border border-indigo-200 px-3 py-1 rounded-lg text-xs font-bold transition"><span class="text-indigo-600">ح${idx + 1}</span> (${escapeHtml(startT)}): ${labelParts.join(' | ')}</button>`;
            }
        }
    }

    strip.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
            <span class="text-xs font-extrabold text-indigo-950">⚡ ${isWeekend ? 'اليوم عطلة رسمية — برنامج يوم الأحد القادم:' : 'برنامج حصص اليوم (' + escapeHtml(WEEK_DAYS[displayDayIdx]) + '):'}</span>
            <button onclick="switchTab('schedule-tab', document.getElementById('nav-btn-schedule'))" class="text-xs text-indigo-700 font-bold hover:underline">عرض البرنامج الأسبوعي الكامل ↗</button>
        </div>
        <div class="flex flex-wrap gap-2">${pills}</div>
    `;
}

function selectScheduleDay(dayIdx) {
    selectedScheduleDay = dayIdx;
    renderWeeklySchedule();
}

function toggleMyClassesFilter() {
    filterOnlyMyClasses = !filterOnlyMyClasses;
    const btn = document.getElementById('schedule-my-classes-btn');
    btn.className = filterOnlyMyClasses
        ? "staff-only bg-amber-500 text-slate-950 px-3 py-2 rounded-lg font-extrabold transition shadow"
        : "staff-only bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-3 py-2 rounded-lg font-bold transition";
    renderWeeklySchedule();
}

function jumpToSubjectFromSlot(dayIdx, periodIdx, branchKey = 'sci') {
    const bk = branchKey === 'lit' ? 'lit' : 'sci';
    const slots = weeklySchedule[bk] && weeklySchedule[bk][String(dayIdx)];
    if (slots && slots[periodIdx] && slots[periodIdx].subject && slots[periodIdx].subject !== "فراغ") {
        filterLessons(slots[periodIdx].subject);
        switchTab('subjects-tab', document.getElementById('nav-btn-subjects'));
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
        if (p === 2) container.innerHTML += `<div class="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-1.5 text-xs font-extrabold text-center">☕ الاستراحة الأولى (${BREAK_1_TIME} — 15 دقيقة)</div>`;
        if (p === 4) container.innerHTML += `<div class="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-1.5 text-xs font-extrabold text-center">☕ الاستراحة الثانية (${BREAK_2_TIME} — 15 دقيقة)</div>`;
        const sSci = sciSlots[p] || { subject: "فراغ", teacher: "" };
        const sLit = litSlots[p] || { subject: "فراغ", teacher: "" };

        container.innerHTML += `
            <div class="bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-2 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                    <div class="flex items-center gap-2">
                        <span class="font-extrabold text-indigo-950 text-sm">الحصة ${p + 1}</span>
                        <input type="text" id="ed-time-${p}" dir="ltr" value="${escapeHtml(times[p] || defaultPeriodTimes[p])}" oninput="isScheduleEditorDirty=true" class="w-32 border rounded-lg px-2 py-1 bg-white text-center font-mono font-bold">
                    </div>
                    <button type="button" onclick="copySciToLitSlot(${p})" class="bg-indigo-100 hover:bg-indigo-200 text-indigo-900 px-2.5 py-1 rounded-lg font-bold transition">= نفس العلمي للأدبي</button>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-sky-50/70 p-2 rounded-lg border border-sky-200">
                    <div class="md:col-span-2 font-extrabold text-sky-900">🔬 شعبة العلمي</div>
                    <div class="md:col-span-5"><select id="ed-sci-sub-${p}" onchange="isScheduleEditorDirty=true" class="w-full border rounded-lg p-2 bg-white font-bold">${subjectOpts}</select></div>
                    <div class="md:col-span-5"><input type="text" id="ed-sci-teacher-${p}" value="${escapeHtml(sSci.teacher || '')}" oninput="isScheduleEditorDirty=true" placeholder="اسم أستاذ العلمي" class="w-full border rounded-lg p-2 bg-white"></div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center bg-amber-50/70 p-2 rounded-lg border border-amber-200">
                    <div class="md:col-span-2 font-extrabold text-amber-900">📖 شعبة الأدبي</div>
                    <div class="md:col-span-5"><select id="ed-lit-sub-${p}" onchange="isScheduleEditorDirty=true" class="w-full border rounded-lg p-2 bg-white font-bold">${subjectOpts}</select></div>
                    <div class="md:col-span-5"><input type="text" id="ed-lit-teacher-${p}" value="${escapeHtml(sLit.teacher || '')}" oninput="isScheduleEditorDirty=true" placeholder="اسم أستاذ الأدبي" class="w-full border rounded-lg p-2 bg-white"></div>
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
    const periodTimes = [];
    const sciSlots = [];
    const litSlots = [];

    for (let p = 0; p < 6; p++) {
        periodTimes.push(document.getElementById(`ed-time-${p}`).value.trim() || defaultPeriodTimes[p]);
        const sciSub = document.getElementById(`ed-sci-sub-${p}`).value;
        const litSub = document.getElementById(`ed-lit-sub-${p}`).value;
        sciSlots.push({
            subject: sciSub,
            teacher: sciSub === "فراغ" ? "" : document.getElementById(`ed-sci-teacher-${p}`).value.trim()
        });
        litSlots.push({
            subject: litSub,
            teacher: litSub === "فراغ" ? "" : document.getElementById(`ed-lit-teacher-${p}`).value.trim()
        });
    }

    if (btn) { btn.disabled = true; btn.innerText = "⬆️ جارٍ الحفظ..."; }
    const res = await apiPost("save_schedule_day", { dayKey, periodTimes, sciSlots, litSlots });
    if (btn) { btn.disabled = false; btn.innerText = "💾 حفظ وتعميم برنامج هذا اليوم في السحابة"; }

    if (!res.ok) return alert(res.error || "تعذر حفظ البرنامج.");
    isScheduleEditorDirty = false;
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم حفظ برنامج يوم (${WEEK_DAYS[Number(dayKey)]}) للشعبتين (العلمي والأدبي) بنجاح!`);
}

// =========================================================================
// 12. دخول الأساتذة والمدير والتنقل بين التبويبات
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
            return alert("يرجى اختيار اسم الأستاذ.");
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
        role: currentRole,
        name: currentTeacherName,
        subject: currentTeacherSubject,
        hostCode: currentHostCode,
        token: staffAuthToken
    }));

    applyRoleUI();
    closeLoginModalSuccess();
    await fetchFromCloud(false, true, false, true);

    if (currentRole === 'admin') {
        switchTab('admin-tab', document.getElementById('nav-btn-admin'));
    } else {
        switchTab('subjects-tab', document.getElementById('nav-btn-subjects'));
    }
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
    switchTab('subjects-tab', document.getElementById('nav-btn-subjects'));
    renderWeeklySchedule();
    renderLessons();
    renderQuizzes();
    if (!currentStudentProfile) openStudentRegModal(false, false);
    else fetchFromCloud(false, true, false, true);
}

function updateHeaderButtons() {
    const tBtn = document.getElementById('teacher-login-btn');
    const aBtn = document.getElementById('admin-login-btn');
    const outBtn = document.getElementById('logout-btn');
    const quizNote = document.getElementById('student-quiz-note');

    if (currentRole === 'student') {
        tBtn.style.display = currentStudentProfile ? 'none' : 'inline-flex';
        aBtn.style.display = currentStudentProfile ? 'none' : 'inline-flex';
        outBtn.style.display = 'none';
        quizNote.style.display = 'block';
    } else {
        tBtn.style.display = 'none';
        aBtn.style.display = 'none';
        outBtn.style.display = 'inline-flex';
        quizNote.style.display = 'none';
    }
}

function switchTab(tabId, btnElement) {
    if (tabId === 'admin-tab' && currentRole !== 'admin') return alert("⛔ هذا القسم مخصص للمدير العام فقط!");
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.remove('active'));
    document.getElementById(tabId).classList.add('active');
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('bg-indigo-600', 'text-white');
        btn.classList.add('text-indigo-200');
    });
    if (btnElement) {
        btnElement.classList.add('bg-indigo-600', 'text-white');
        btnElement.classList.remove('text-indigo-200');
    }
    if (tabId === 'prep-tab') { enforceTeacherSubjectLock(); restoreLessonDraftIfAny(); }
    if (tabId === 'schedule-tab') renderWeeklySchedule();
    if (tabId === 'attendance-tab') renderStudents();
    if (tabId === 'admin-tab') { if (!isScheduleEditorDirty) renderAdminScheduleEditor(); renderAdminDashboard(); }
}

// =========================================================================
// 13. المواد والدروس ومشغّل الفيديو
// =========================================================================
function renderSubjects() {
    const grid = document.getElementById('subjects-grid');
    const quizSelect = document.getElementById('quiz-sub');
    const newTSub = document.getElementById('new-t-subject');
    grid.innerHTML = '';
    quizSelect.innerHTML = '';
    newTSub.innerHTML = '';

    syrianG10Subjects.forEach((sub, idx) => {
        const safeDrive = sanitizeUrl(sub.driveUrl);
        const driveBtnHtml = safeDrive
            ? `<a href="${escapeHtml(safeDrive)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" class="mt-1.5 inline-flex items-center gap-1 text-[10px] bg-white/90 hover:bg-white text-indigo-900 px-2 py-0.5 rounded shadow-sm font-extrabold border border-indigo-200">📁 Drive المادة ↗</a>`
            : `<span class="text-[11px] opacity-75 block">أرشيف الدروس</span>`;

        const safeColor = subjectColorPalettes.includes(sub.color) ? sub.color : subjectColorPalettes[idx % subjectColorPalettes.length];
        grid.innerHTML += `
            <div onclick="filterLessonsByIdx(${idx})" class="cursor-pointer p-3 rounded-xl border ${safeColor} shadow-sm flex items-center gap-2.5 hover:scale-[1.02] transition text-right">
                <span class="text-2xl">${escapeHtml(sub.icon || '📘')}</span>
                <div class="truncate flex-1"><h4 class="font-bold text-xs md:text-sm truncate">${escapeHtml(sub.name)}</h4>${driveBtnHtml}</div>
            </div>`;
        const opt = `<option value="${escapeHtml(sub.name)}">${escapeHtml(sub.name)}</option>`;
        quizSelect.innerHTML += opt;
        newTSub.innerHTML += opt;
    });

    enforceTeacherSubjectLock();
}

function filterLessonsByIdx(idx) {
    if (syrianG10Subjects[idx]) filterLessons(syrianG10Subjects[idx].name);
}

function filterLessons(sub) {
    currentSubjectFilter = sub;
    document.getElementById('current-filter-badge').innerText = sub;
    renderLessons();
}

function insertMath(latex) {
    const area = document.getElementById('prep-notes');
    area.value += " " + latex + " ";
    area.focus();
    saveLessonDraft();
}

function renderLessons() {
    const tbody = document.getElementById('lessons-table-body');
    tbody.innerHTML = '';
    const filtered = currentSubjectFilter === "الكل" ? lessons : lessons.filter(l => l.subject === currentSubjectFilter);

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" class="p-6 text-center text-slate-400">لا توجد دروس محضّرة حالياً في هذا القسم.</td></tr>`;
        return;
    }

    const isStaff = (currentRole === 'admin' || currentRole === 'teacher');

    filtered.forEach((lesson) => {
        const realIdx = lessons.indexOf(lesson);
        const branchBadge = lesson.branch === "أدبي"
            ? `<span class="bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded font-bold">أدبي</span>`
            : (lesson.branch === "علمي وأدبي"
                ? `<span class="bg-purple-100 text-purple-800 text-xs px-2 py-0.5 rounded font-bold">علمي وأدبي</span>`
                : `<span class="bg-sky-100 text-sky-800 text-xs px-2 py-0.5 rounded font-bold">علمي</span>`);

        const canEditThisSubject = currentRole === 'admin' || (currentRole === 'teacher' && (isAlaaSpecialTeacher(currentTeacherName) || normalizeArabicName(lesson.teacher) === normalizeArabicName(currentTeacherName)));
        const editSubBtn = canEditThisSubject
            ? `<button onclick="editLessonSubject(${realIdx})" class="mt-1 inline-flex items-center gap-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded text-[10px] font-bold">✏️ المادة</button>`
            : '';

        const safePdf = sanitizeUrl(lesson.pdf);
        let pdfCellHtml = `<span class="text-xs text-slate-400">لا يوجد</span>`;
        if (safePdf) {
            pdfCellHtml = `<div class="flex items-center justify-center gap-1">
                <a href="${escapeHtml(safePdf)}" target="_blank" rel="noopener noreferrer" class="bg-amber-100 hover:bg-amber-200 text-amber-900 px-2.5 py-1 rounded-lg font-bold text-xs whitespace-nowrap">📄 فتح الملخص / الوظيفة</a>
                ${isStaff ? `<button onclick="attachLessonPdf(${realIdx})" class="bg-slate-200 hover:bg-slate-300 text-slate-700 px-1.5 py-1 rounded text-xs">✏️</button>` : ''}
            </div>`;
        } else if (isStaff) {
            pdfCellHtml = `<button onclick="attachLessonPdf(${realIdx})" class="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 px-2.5 py-1 rounded-lg font-bold text-xs whitespace-nowrap transition">📄 + رفع ملخص/وظيفة Drive</button>`;
        }

        const safeVideo = sanitizeUrl(lesson.video);
        let videoCellHtml = `<span class="text-xs text-slate-400">يُرفع بعد الحصة</span>`;
        if (safeVideo) {
            videoCellHtml = `<div class="flex items-center justify-center gap-1">
                <button onclick="openVideoPlayerByIdx(${realIdx})" class="bg-purple-600 hover:bg-purple-700 text-white px-3 py-1.5 rounded-lg font-bold text-xs shadow-sm whitespace-nowrap transition">▶️ مشاهدة التسجيل</button>
                ${isStaff ? `<button onclick="attachLessonRecording(${realIdx})" class="bg-slate-200 hover:bg-slate-300 text-slate-700 px-1.5 py-1 rounded text-xs font-bold">✏️</button>` : ''}
            </div>`;
        } else if (isStaff) {
            videoCellHtml = `<button onclick="attachLessonRecording(${realIdx})" class="bg-purple-100 hover:bg-purple-200 text-purple-900 border border-purple-300 px-2.5 py-1 rounded-lg font-bold text-xs whitespace-nowrap transition">🎬 + رفع رابط التسجيل (Drive)</button>`;
        }

        const delBtn = isStaff ? `<button onclick="deleteLesson(${realIdx})" class="bg-rose-100 hover:bg-rose-200 text-rose-700 px-2 py-1 rounded-lg text-xs font-bold">🗑️</button>` : '';

        tbody.innerHTML += `
            <tr class="hover:bg-slate-50">
                <td class="p-3 font-extrabold text-indigo-950"><div>${escapeHtml(lesson.subject)}</div>${editSubBtn}</td>
                <td class="p-3 whitespace-nowrap">${branchBadge}</td>
                <td class="p-3 text-xs font-bold text-amber-800">${escapeHtml(lesson.teacher || 'الإدارة')}</td>
                <td class="p-3 font-bold">${escapeHtml(lesson.title)}</td>
                <td class="p-3 text-slate-700 whitespace-pre-line">${escapeHtml(lesson.notes)}</td>
                <td class="p-3 text-slate-500 text-xs whitespace-nowrap">${escapeHtml(lesson.date)}</td>
                <td class="p-3 text-center whitespace-nowrap">${pdfCellHtml}</td>
                <td class="p-3 text-center whitespace-nowrap">${videoCellHtml}</td>
                <td class="p-3 text-center"><div class="flex items-center justify-center gap-1"><button onclick="shareWhatsApp(${realIdx})" class="bg-green-100 hover:bg-green-200 text-green-800 px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap">📲 واتساب</button>${delBtn}</div></td>
            </tr>`;
    });
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise();
}

async function editLessonSubject(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    let availableSubjects = syrianG10Subjects.map(s => s.name);
    if (currentRole === 'teacher' && isAlaaSpecialTeacher(currentTeacherName)) {
        availableSubjects = ["اللغة العربية", "التربية الدينية"];
    }
    const chosen = prompt(`✏️ تصحيح اسم المادة لدرس: "${lesson.title}"\nالمادة الحالية: ${lesson.subject}\n\n(${availableSubjects.join(' - ')})`, lesson.subject);
    if (!chosen || chosen.trim() === "") return;

    const res = await apiPost("update_lesson", {
        id: lesson.id || "", index, title: lesson.title, field: "subject", value: chosen.trim()
    });
    if (!res.ok) return alert(res.error || "تعذر التعديل.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم تصحيح مادة الدرس إلى (${chosen.trim()})!`);
}

async function attachLessonRecording(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    const newUrl = prompt("🎬 الصق رابط تسجيل الدرس من Google Drive أو YouTube:", lesson.video || "");
    if (newUrl === null) return;
    if (newUrl.trim() && !sanitizeUrl(newUrl)) return alert("⚠️ يجب أن يبدأ الرابط بـ https://");

    const res = await apiPost("update_lesson", {
        id: lesson.id || "", index, title: lesson.title, field: "video", value: newUrl.trim()
    });
    if (!res.ok) return alert(res.error || "تعذر الحفظ.");
    await fetchFromCloud(false, true, false, true);
    if (newUrl.trim()) alert("✅ تم حفظ رابط التسجيل ومزامنته!");
}

async function attachLessonPdf(index) {
    const lesson = lessons[index];
    if (!lesson) return;
    const newUrl = prompt("📄 الصق رابط ملف الملخص أو الوظيفة من Google Drive:", lesson.pdf || "");
    if (newUrl === null) return;
    if (newUrl.trim() && !sanitizeUrl(newUrl)) return alert("⚠️ يجب أن يبدأ الرابط بـ https://");

    const res = await apiPost("update_lesson", {
        id: lesson.id || "", index, title: lesson.title, field: "pdf", value: newUrl.trim()
    });
    if (!res.ok) return alert(res.error || "تعذر الحفظ.");
    await fetchFromCloud(false, true, false, true);
    if (newUrl.trim()) alert("✅ تم حفظ رابط الملخص/الوظيفة ومزامنته!");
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
    const title = document.getElementById('prep-title').value.trim();
    const notes = document.getElementById('prep-notes').value.trim();
    const pdf = document.getElementById('prep-pdf').value.trim();
    const video = document.getElementById('prep-video').value.trim();

    if (pdf && !sanitizeUrl(pdf)) return alert("⚠️ رابط الملخص يجب أن يبدأ بـ https://");
    if (video && !sanitizeUrl(video)) return alert("⚠️ رابط التسجيل يجب أن يبدأ بـ https://");

    if (currentRole === 'admin' || isAlaaSpecialTeacher(currentTeacherName)) {
        if (!confirm(`⚠️ تأكيد نشر الدرس:\nالمادة: (${sub})\nالفرع: (${branch})\nالعنوان: (${title})\n\nهل اسم المادة صحيح وتود حفظ الدرس؟`)) return;
    }

    const res = await apiPost("add_lesson", {
        subject: sub, branch, date: document.getElementById('prep-date').value,
        title, notes, pdf, video
    });
    if (!res.ok) return alert(res.error || "تعذر حفظ الدرس.");

    localStorage.removeItem(getDraftStorageKey());
    updateDraftBadgeUI(null);
    document.getElementById('prep-title').value = '';
    document.getElementById('prep-notes').value = '';
    document.getElementById('prep-pdf').value = '';
    document.getElementById('prep-video').value = '';
    document.getElementById('prep-date').value = getTodayISO(0);
    enforceTeacherSubjectLock();

    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم حفظ تحضير الدرس بنجاح تحت مادة (${sub})!`);
    switchTab('subjects-tab', document.getElementById('nav-btn-subjects'));
}

async function deleteLesson(index) {
    const lesson = lessons[index];
    if (!lesson || !confirm("هل تريد بالتأكيد حذف هذا الدرس؟")) return;
    const res = await apiPost("delete_lesson", { id: lesson.id || "", index, title: lesson.title });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

function shareWhatsApp(index) {
    const l = lessons[index];
    if (!l) return;
    const dailyMeet = (l.branch === 'أدبي' && sanitizeUrl(dailyMeetLinks.lit)) ? sanitizeUrl(dailyMeetLinks.lit) : sanitizeUrl(dailyMeetLinks.sci);
    let text = `🎓 *ملخص وتفاصيل درس - الصف العاشر (${l.branch || 'علمي'})*\n📚 *المادة:* ${l.subject}\n👨‍🏫 *الأستاذ:* ${l.teacher || 'الإدارة'}\n📌 *عنوان الدرس:* ${l.title}\n📝 *الشرح والوظيفة:* ${l.notes}\n📅 *التاريخ:* ${l.date}`;
    if (sanitizeUrl(l.video)) text += `\n\n🎬 *رابط مشاهدة تسجيل الدرس:*\n${sanitizeUrl(l.video)}`;
    if (sanitizeUrl(l.pdf)) text += `\n\n📄 *رابط الملخص / الوظيفة (Drive):*\n${sanitizeUrl(l.pdf)}`;
    if (!l.video && !l.pdf && dailyMeet) text += `\n\n📹 *رابط قاعة الدوام المباشرة:*\n${dailyMeet}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
}

// =========================================================================
// 14. لوحة المدير العام
// =========================================================================
async function addSubjectByAdmin(e) {
    e.preventDefault();
    if (currentRole !== 'admin') return;
    const name = document.getElementById('new-sub-name').value.trim();
    const icon = document.getElementById('new-sub-icon').value;
    const driveUrl = document.getElementById('new-sub-drive').value.trim();
    if (driveUrl && !sanitizeUrl(driveUrl)) return alert("⚠️ رابط Drive يجب أن يبدأ بـ https://");

    const res = await apiPost("add_subject", {
        name, icon, driveUrl,
        color: subjectColorPalettes[syrianG10Subjects.length % subjectColorPalettes.length]
    });
    if (!res.ok) return alert(res.error || "تعذر إضافة المادة.");
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم إضافة مادة (${name}) إلى المنهاج بنجاح!`);
}

async function editSubjectDriveUrl(idx) {
    if (currentRole !== 'admin') return;
    const sub = syrianG10Subjects[idx];
    if (!sub) return;
    const newUrl = prompt(`📁 الصق رابط مجلد Google Drive الخاص بمادة (${sub.name}) ووظائفها:`, sub.driveUrl || "");
    if (newUrl === null) return;
    if (newUrl.trim() && !sanitizeUrl(newUrl)) return alert("⚠️ الرابط يجب أن يبدأ بـ https://");

    const res = await apiPost("edit_subject_drive", { name: sub.name, driveUrl: newUrl.trim() });
    if (!res.ok) return alert(res.error || "تعذر التحديث.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم تحديث رابط الـ Drive لمادة (${sub.name})!`);
}

async function removeSubjectByAdmin(idx) {
    if (currentRole !== 'admin') return;
    const sub = syrianG10Subjects[idx];
    if (!sub || !confirm(`هل أنت متأكد من حذف مادة (${sub.name}) من المنهاج؟`)) return;
    const res = await apiPost("remove_subject", { name: sub.name });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

async function addBroadcastLaptop(e) {
    e.preventDefault();
    if (currentRole !== 'admin') return;
    const code = normalizeSecretText(document.getElementById('new-host-code').value);
    const name = document.getElementById('new-host-name').value.trim();
    const pin = document.getElementById('new-host-pin').value.trim();
    const res = await apiPost("add_host", { code, name, pin });
    if (!res.ok) return alert(res.error || "تعذر الإضافة.");
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم إضافة حساب لابتوب البث (${code} - ${name}) بنجاح!`);
}

async function changeHostPin(idx) {
    if (currentRole !== 'admin') return;
    const h = broadcastHosts[idx];
    if (!h) return;
    const newPin = prompt(`🔑 أدخل كلمة السر الجديدة للابتوب البث (${h.code} - ${h.name}):`, h.pin || "");
    if (!newPin || !newPin.trim()) return;
    const res = await apiPost("update_host", { code: h.code, pin: newPin.trim() });
    if (!res.ok) return alert(res.error || "تعذر التحديث.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم تغيير كلمة السر للابتوب البث (${h.code})!`);
}

async function changeHostName(idx) {
    if (currentRole !== 'admin') return;
    const h = broadcastHosts[idx];
    if (!h) return;
    const newName = prompt(`✏️ أدخل الاسم الجديد للابتوب البث (${h.code}):`, h.name || "");
    if (!newName || !newName.trim()) return;
    const res = await apiPost("update_host", { code: h.code, name: newName.trim() });
    if (!res.ok) return alert(res.error || "تعذر التحديث.");
    await fetchFromCloud(false, true, false, true);
}

async function resetHostDeviceLock(idx) {
    const h = broadcastHosts[idx];
    if (!h || !confirm(`هل تريد فك ارتباط الجهاز للابتوب البث (${h.code} - ${h.name})؟`)) return;
    const res = await apiPost("reset_host_lock", { code: h.code });
    if (!res.ok) return alert(res.error || "تعذر فك القفل.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم فك قفل لابتوب البث (${h.code})!`);
}

async function removeHostAccount(idx) {
    const h = broadcastHosts[idx];
    if (!h || !confirm("هل تريد حذف حساب لابتوب البث هذا؟")) return;
    const res = await apiPost("remove_host", { code: h.code });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

async function addTeacherAccount(e) {
    e.preventDefault();
    const name = document.getElementById('new-t-name').value.trim();
    const subject = document.getElementById('new-t-subject').value;
    const pin = document.getElementById('new-t-pin').value.trim();
    const res = await apiPost("add_teacher", { name, subject, pin });
    if (!res.ok) return alert(res.error || "تعذر إضافة الأستاذ.");
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم إضافة حساب الأستاذ (${name})!`);
}

async function changeTeacherPin(idx) {
    if (currentRole !== 'admin') return;
    const t = teachers[idx];
    if (!t) return;
    const newPin = prompt(`🔑 أدخل الرمز السري الجديد للأستاذ (${t.name}):`, t.pin || "");
    if (!newPin || !newPin.trim()) return;
    const res = await apiPost("change_teacher_pin", { name: t.name, pin: newPin.trim() });
    if (!res.ok) return alert(res.error || "تعذر التحديث.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم تحديث الرمز السري للأستاذ (${t.name})!`);
}

async function resetTeacherDeviceLock(idx) {
    const t = teachers[idx];
    if (!t || !confirm(`هل تريد فك ارتباط الجهاز للأستاذ (${t.name})؟`)) return;
    const res = await apiPost("reset_teacher_lock", { name: t.name });
    if (!res.ok) return alert(res.error || "تعذر فك القفل.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم فك قفل الجهاز للأستاذ (${t.name})!`);
}

async function removeTeacher(idx) {
    const t = teachers[idx];
    if (!t || !confirm("حذف حساب هذا الأستاذ؟")) return;
    const res = await apiPost("remove_teacher", { name: t.name });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

async function resetAdminDeviceLock() {
    if (!confirm("هل تريد فك ارتباط حساب المدير العام عن هذا الجهاز؟")) return;
    const res = await apiPost("reset_admin_lock", {});
    if (!res.ok) return alert(res.error || "تعذر فك القفل.");
    await fetchFromCloud(false, true, false, true);
    alert("✅ تم فك ارتباط جهاز المدير بنجاح!");
}

async function updateAdminPin() {
    const val = document.getElementById('new-admin-pin').value.trim();
    if (!val) return alert("يرجى إدخال الرمز الجديد أولاً");
    const res = await apiPost("update_admin_pin", { newPin: val });
    if (!res.ok) return alert(res.error || "تعذر التحديث.");
    document.getElementById('new-admin-pin').value = '';
    await fetchFromCloud(false, true, false, true);
    alert("✅ تم تحديث كلمة مرور المدير العام بنجاح!");
}

async function clearTeacherLogs() {
    if (!confirm("مسح سجل النشاط والتنبيهات؟")) return;
    const res = await apiPost("clear_logs", {});
    if (!res.ok) return alert(res.error || "تعذر المسح.");
    await fetchFromCloud(false, true, false, true);
}

function saveCloudUrl() {
    if (currentRole !== 'admin') return alert("⛔ غير مصرح! فقط المدير العام يمكنه تعديل إعدادات السحابة.");
    const url = sanitizeUrl(document.getElementById('cloud-url').value);
    if (!url) {
        alert("⚠️ رابط السحابة غير صالح!");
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
                ? `<a href="${escapeHtml(safeDrive)}" target="_blank" rel="noopener noreferrer" class="text-emerald-700 font-bold hover:underline">📂 فتح مجلد المادة ↗</a>`
                : `<span class="text-slate-400">غير محدد</span>`;
            return `<tr class="hover:bg-slate-50">
                <td class="p-2.5 text-slate-400 font-bold">${i + 1}</td>
                <td class="p-2.5 font-extrabold text-indigo-950">${escapeHtml(sub.icon || '📘')} ${escapeHtml(sub.name)}</td>
                <td class="p-2.5"><div class="flex items-center gap-2">${driveStatus}<button onclick="editSubjectDriveUrl(${i})" class="bg-amber-100 hover:bg-amber-200 text-amber-900 px-2 py-0.5 rounded text-[11px] font-bold">✏️ رابط Drive</button></div></td>
                <td class="p-2.5 text-center font-bold">${lCount}</td>
                <td class="p-2.5 text-center"><button onclick="removeSubjectByAdmin(${i})" class="bg-rose-100 hover:bg-rose-200 text-rose-700 px-2.5 py-1 rounded font-bold">🗑️ حذف المادة</button></td>
            </tr>`;
        }).join('');
    }

    const hBody = document.getElementById('hosts-list-body');
    if (hBody) {
        hBody.innerHTML = broadcastHosts.map((h, i) => {
            const hDeviceHtml = h.hasDevice
                ? `<div class="flex items-center justify-center gap-1"><span class="bg-emerald-100 text-emerald-800 text-[10px] px-2 py-0.5 rounded font-bold">🔒 مرتبط بلابتوب</span><button onclick="resetHostDeviceLock(${i})" class="bg-amber-100 hover:bg-amber-200 text-amber-900 text-[10px] px-2 py-0.5 rounded font-bold">🔓 فك القفل</button></div>`
                : `<span class="bg-slate-100 text-slate-400 text-[10px] px-2 py-0.5 rounded">بانتظار الدخول</span>`;
            return `<tr class="hover:bg-slate-50">
                <td class="p-2.5 font-mono font-extrabold text-cyan-800">${escapeHtml(h.code)}</td>
                <td class="p-2.5 font-bold">${escapeHtml(h.name)} <button onclick="changeHostName(${i})" class="text-slate-400 hover:text-indigo-700 mr-1">✏️</button></td>
                <td class="p-2.5 whitespace-nowrap"><code class="bg-cyan-100 px-2 py-0.5 rounded font-bold">${escapeHtml(h.pin || '')}</code> <button onclick="changeHostPin(${i})" class="bg-indigo-100 hover:bg-indigo-200 text-indigo-900 text-[10px] px-2 py-0.5 rounded font-bold mr-1">🔑 تغيير السر</button></td>
                <td class="p-2.5 text-center whitespace-nowrap">${hDeviceHtml}</td>
                <td class="p-2.5 text-center text-slate-500">${escapeHtml(h.lastSeen || '-')}</td>
                <td class="p-2.5 text-center"><button onclick="removeHostAccount(${i})" class="text-rose-500 font-bold">✖</button></td>
            </tr>`;
        }).join('');
    }

    document.getElementById('teachers-list-body').innerHTML = teachers.map((t, i) => {
        const count = lessons.filter(l => l.teacher === t.name).length;
        const tDeviceHtml = t.hasDevice
            ? `<div class="flex items-center justify-center gap-1"><span class="bg-emerald-100 text-emerald-800 text-[10px] px-1.5 py-0.5 rounded font-bold">🔒 مقفل</span><button onclick="resetTeacherDeviceLock(${i})" class="bg-amber-100 hover:bg-amber-200 text-amber-900 text-[10px] px-1.5 py-0.5 rounded font-bold">🔓 فك</button></div>`
            : `<span class="bg-slate-100 text-slate-400 text-[10px] px-1.5 py-0.5 rounded">بانتظار الدخول</span>`;
        return `<tr>
            <td class="p-2 font-bold">${escapeHtml(t.name)}</td>
            <td class="p-2 text-indigo-800 font-semibold">${escapeHtml(t.subject)}</td>
            <td class="p-2 whitespace-nowrap"><code class="bg-amber-100 px-1.5 py-0.5 rounded font-bold">${escapeHtml(t.pin || '')}</code> <button onclick="changeTeacherPin(${i})" class="bg-slate-200 hover:bg-slate-300 text-slate-800 text-[10px] px-1.5 py-0.5 rounded font-bold mr-1">🔑</button></td>
            <td class="p-2 text-center whitespace-nowrap">${tDeviceHtml}</td>
            <td class="p-2 text-center font-bold">${count}</td>
            <td class="p-2 text-center"><button onclick="removeTeacher(${i})" class="text-rose-500 font-bold">✖</button></td>
        </tr>`;
    }).join('');

    document.getElementById('teacher-logs-body').innerHTML = teacherLogs.map(log => {
        const act = String(log.action || "");
        const isDanger = act.includes('⛔') || act.includes('🚨');
        const isWarn = act.includes('⚠️');
        const rowClass = isDanger ? 'bg-rose-50 text-rose-900 font-extrabold' : (isWarn ? 'bg-amber-50 text-amber-900 font-bold' : '');
        return `<tr class="${rowClass}"><td class="p-2.5 font-bold text-indigo-950">${escapeHtml(log.teacher)}</td><td class="p-2.5 ${isDanger ? 'text-rose-700' : 'text-slate-700'}">${escapeHtml(act)}</td><td class="p-2.5 text-slate-400">${escapeHtml(log.time)}</td></tr>`;
    }).join('');
}

// =========================================================================
// 15. سجل الحضور اليومي وتصدير Excel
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
    let presentCount = 0;
    const isAdmin = (currentRole === 'admin');

    tbody.innerHTML = students.map((s, i) => {
        const att = (s.attendance && typeof s.attendance === 'object') ? s.attendance : {};
        const rec = att[selectedDate] || { present: false, time: "-", note: "" };
        if (rec.present) presentCount++;

        const bBadge = s.branch === "أدبي"
            ? `<span class="bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded font-bold">أدبي</span>`
            : `<span class="bg-sky-100 text-sky-800 text-xs px-2 py-0.5 rounded font-bold">علمي</span>`;

        let secHtml = '';
        if (s.isLocked) {
            secHtml = `<div class="flex items-center justify-center gap-1"><span class="bg-rose-100 text-rose-800 text-[11px] px-2 py-0.5 rounded font-extrabold">⛔ مقفل (تجاوز ${MAX_DEVICE_SWITCHES})</span><button onclick="resetStudentDeviceLock(${i})" class="bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] px-2 py-0.5 rounded font-extrabold transition">🔓 فك وتصفير</button></div>`;
        } else if (s.hasDevice) {
            const sw = s.deviceSwitchCount || 0;
            const swColor = sw >= 2 ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800';
            secHtml = `<div class="flex items-center justify-center gap-1"><span class="${swColor} text-[11px] px-2 py-0.5 rounded font-bold">نشط (تبديلات: ${sw}/${MAX_DEVICE_SWITCHES})</span><button onclick="resetStudentDeviceLock(${i})" class="bg-slate-200 hover:bg-slate-300 text-slate-800 text-[10px] px-2 py-0.5 rounded font-bold transition">🔓 تصفير</button></div>`;
        } else {
            secHtml = `<span class="bg-slate-100 text-slate-500 text-[11px] px-2 py-0.5 rounded">⏳ بانتظار الدخول</span>`;
        }

        return `<tr class="${rec.present ? 'bg-emerald-50/30' : ''}">
            <td class="p-3 text-slate-400 font-bold">${i + 1}</td>
            <td class="p-3 font-mono font-extrabold text-indigo-700">${escapeHtml(s.code || 'A00')}</td>
            <td class="p-3 font-bold">${escapeHtml(s.name)}</td>
            <td class="p-3">${bBadge}</td>
            <td class="p-3 text-center whitespace-nowrap">${secHtml}</td>
            <td class="p-3 text-center"><input type="checkbox" ${rec.present ? 'checked' : ''} ${isWeekend ? 'disabled title="يوم عطلة رسمية"' : ''} onchange="toggleAttendanceForDate(${i})" class="w-5 h-5 accent-emerald-600 ${isWeekend ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}"></td>
            <td class="p-3 text-center text-xs font-bold text-indigo-700">${isWeekend ? 'عطلة' : escapeHtml(rec.time || '-')}</td>
            <td class="p-3"><input type="text" value="${escapeHtml(rec.note || '')}" ${isWeekend ? 'disabled placeholder="يوم عطلة"' : ''} onchange="updateNoteForDate(${i}, this.value)" class="border rounded px-2 py-1 text-xs w-full ${isWeekend ? 'bg-slate-100 text-slate-400' : ''}"></td>
            <td class="p-3 text-center">${isAdmin ? `<button onclick="removeStudent(${i})" class="text-rose-500 font-bold">✖</button>` : `<span class="text-slate-300">-</span>`}</td>
        </tr>`;
    }).join('');

    document.getElementById('present-count').innerText = isWeekend ? "عطلة" : presentCount;
    document.getElementById('absent-count').innerText = isWeekend ? "عطلة" : (students.length - presentCount);
    document.getElementById('att-rate').innerText = (!isWeekend && students.length > 0) ? Math.round((presentCount / students.length) * 100) + "%" : "—";
}

async function resetStudentDeviceLock(index) {
    const st = students[index];
    if (!st || !confirm(`هل تريد فك القفل وتصفير عدّاد تبديلات الجهاز للطالب (${st.name} - ${st.code})؟`)) return;
    const res = await apiPost("reset_student_lock", { code: st.code });
    if (!res.ok) return alert(res.error || "تعذر فك القفل.");
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم فك القفل وتصفير عدّاد التبديلات للطالب (${st.name})!`);
}

async function toggleAttendanceForDate(i) {
    const st = students[i];
    const isoDate = document.getElementById('att-date-picker').value;
    if (!st || !isoDate) return;
    if (isWeekendISO(isoDate)) return alert("🏖️ هذا اليوم عطلة رسمية (الجمعة أو السبت) ولا يُسجّل فيه حضور.");
    const res = await apiPost("toggle_attendance", { code: st.code, date: isoDate });
    if (!res.ok) alert(res.error || "تعذر تحديث الحضور.");
    await fetchFromCloud(false, true, false, true);
}

async function updateNoteForDate(i, val) {
    const st = students[i];
    const isoDate = document.getElementById('att-date-picker').value;
    if (!st || !isoDate || isWeekendISO(isoDate)) return;
    const res = await apiPost("update_attendance_note", { code: st.code, date: isoDate, note: val });
    if (!res.ok) alert(res.error || "تعذر حفظ الملاحظة.");
}

async function addStudentManual() {
    if (currentRole !== 'admin') return alert("⛔ إضافة الطلاب محصورة بالمدير العام فقط!");
    const nameInput = document.getElementById('new-student-name');
    const codeInput = document.getElementById('new-student-code');
    const branchInput = document.getElementById('new-student-branch');
    const addBtn = document.getElementById('add-student-btn');

    const name = nameInput.value.trim();
    const code = normalizeSecretText(codeInput.value);
    if (!name || !code) return alert("يرجى إدخال الاسم الثلاثي والرمز!");
    if (!/^A\d+$/.test(code)) return alert("يجب أن يبدأ رمز الطالب بحرف A متبوعاً برقم (مثال: A105)");

    if (addBtn) { addBtn.disabled = true; addBtn.innerText = "⏳ جارٍ الحفظ..."; }
    const res = await apiPost("add_student", { name, code, branch: branchInput.value });
    if (addBtn) { addBtn.disabled = false; addBtn.innerText = "+ إضافة الطالب"; }

    if (!res.ok) return alert(res.error || "تعذر إضافة الطالب.");
    nameInput.value = '';
    codeInput.value = '';
    await fetchFromCloud(false, true, false, true);
    alert(`✅ تم إضافة الطالب (${name} - ${code}) بنجاح!`);
}

async function removeStudent(i) {
    if (currentRole !== 'admin') return alert("⛔ حذف الطلاب محصور بالمدير العام فقط!");
    const st = students[i];
    if (!st || !confirm(`هل تريد حذف الطالب (${st.name} - ${st.code}) من السجل؟`)) return;
    const res = await apiPost("remove_student", { code: st.code });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

function downloadCSV(csvText, filename) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8;' }));
    link.download = filename;
    link.click();
}

function csvSafeCell(val) {
    const s = String(val || "").replace(/"/g, '""');
    return /^[=+\-@]/.test(s) ? `"'${s}"` : `"${s}"`;
}

function exportDailyAttendanceCSV() {
    const date = document.getElementById('att-date-picker').value || getLastSchoolDayISO();
    if (isWeekendISO(date)) return alert("🏖️ التاريخ المختار هو يوم عطلة رسمية (الجمعة أو السبت)! اختر يوم دوام (الأحد – الخميس).");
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
    if (schoolDates.length === 0) return alert("لا توجد أيام دوام مسجلة للتصدير حتى الآن.");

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
// 16. سبر المعلومات المؤتمت
// =========================================================================
function renderQuizzes() {
    const container = document.getElementById('quiz-questions-container');
    if (quizzes.length === 0) {
        container.innerHTML = `<div class="p-6 text-center text-slate-400">لا توجد أسئلة سبر مضافة حالياً.</div>`;
        return;
    }
    const canDeleteQuiz = (currentRole === 'teacher' || currentRole === 'admin');
    container.innerHTML = quizzes.map((q, qIdx) => {
        const opts = (q.options || []).map((o, oIdx) => `<label id="q${qIdx}-opt${oIdx}-label" class="flex items-center gap-2 p-2.5 rounded-lg border bg-white hover:bg-indigo-50 cursor-pointer text-sm transition"><input type="radio" name="quiz-q-${qIdx}" value="${oIdx}" class="accent-indigo-600"> <span>${escapeHtml(o)}</span></label>`).join('');
        const delBtn = canDeleteQuiz ? `<button onclick="deleteQuizQuestion(${qIdx})" class="bg-rose-100 hover:bg-rose-200 text-rose-700 px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition">🗑️ حذف السؤال</button>` : '';
        return `<div class="p-4 rounded-xl bg-slate-50 border space-y-3"><div class="flex justify-between items-center"><span class="bg-indigo-100 text-indigo-800 text-xs font-bold px-2.5 py-0.5 rounded-full">${escapeHtml(q.subject)}</span>${delBtn}</div><h4 class="font-bold text-slate-800">${qIdx + 1}. ${escapeHtml(q.q)}</h4><div class="grid grid-cols-1 sm:grid-cols-2 gap-2">${opts}</div></div>`;
    }).join('');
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
    if (!res.ok) return alert(res.error || "تعذر إضافة السؤال.");
    e.target.reset();
    await fetchFromCloud(false, true, false, true);
    alert('✅ تم إضافة السؤال ومزامنته مع الطلاب!');
}

async function deleteQuizQuestion(qIdx) {
    const q = quizzes[qIdx];
    if (!q || !confirm("هل تريد حذف هذا السؤال من سبر المعلومات؟")) return;
    const res = await apiPost("delete_quiz", { id: q.id || "", index: qIdx, q: q.q });
    if (!res.ok) return alert(res.error || "تعذر الحذف.");
    await fetchFromCloud(false, true, false, true);
}

function submitQuiz() {
    let score = 0;
    quizzes.forEach((q, qIdx) => {
        const sel = document.querySelector(`input[name="quiz-q-${qIdx}"]:checked`);
        (q.options || []).forEach((_, oIdx) => {
            const lbl = document.getElementById(`q${qIdx}-opt${oIdx}-label`);
            if (lbl) {
                lbl.classList.remove('bg-emerald-100', 'border-emerald-500', 'bg-rose-100', 'border-rose-500');
                if (oIdx === q.correct) lbl.classList.add('bg-emerald-100', 'border-emerald-500', 'font-bold');
            }
        });
        if (sel) {
            const ans = parseInt(sel.value, 10);
            if (ans === q.correct) score++;
            else {
                const wrongLbl = document.getElementById(`q${qIdx}-opt${ans}-label`);
                if (wrongLbl) wrongLbl.classList.add('bg-rose-100', 'border-rose-500');
            }
        }
    });
    const badge = document.getElementById('quiz-score-badge');
    badge.classList.remove('hidden');
    badge.innerText = `النتيجة: ${score} / ${quizzes.length}`;
}

function resetQuiz() {
    document.getElementById('quiz-score-badge').classList.add('hidden');
    renderQuizzes();
}
