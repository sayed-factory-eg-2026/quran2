/* القرآن الكريم - مشاري راشد العفاسي
   Offline-first PWA: text bundled locally, audio cached per sura. */
'use strict';

const APP_VERSION = '8';
const AUDIO_BASE = 'https://cdn.mp3quran.net/audio/mishary-alafasy/r1/';
const AUDIO_CACHE = 'quran-audio-v1';
const LS_KEY = 'quran.state.v1';
const DL_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 4v10m0 0l-4-4m4 4l4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const BISMILLAH = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';

const $ = (s) => document.querySelector(s);
const el = {};
let SURAS = [];
let audio = null;
let state = {
  sura: 0,
  pos: 0,
  repeat: false,
  font: 30,
  lastPlayed: 0,
  lastPos: 0,
};
let downloadJob = { running: false, cancelled: false };
let seekDragging = false;
let statusLocked = false;
let lastSave = 0;
const rowMap = new Map();

/* ---------------- helpers ---------------- */
function audioUrl(n) {
  return AUDIO_BASE + String(n).padStart(3, '0') + '.mp3';
}
function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
}
function fmtSize(b) {
  if (!b) return '';
  if (b >= 1048576) return (b / 1048576).toFixed(b >= 10485760 ? 0 : 1) + ' م.ب';
  return Math.round(b / 1024) + ' ك.ب';
}
function toArabicDigits(v) {
  return String(v).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[+d]);
}
function showNode(node, on) {
  if (!node) return;
  if (on) node.removeAttribute('hidden');
  else node.setAttribute('hidden', '');
}
function ayaLabel(n) {
  if (n === 1) return 'آية واحدة';
  if (n === 2) return 'آيتين';
  if (n >= 3 && n <= 10) return n + ' آيات';
  return n + ' آية';
}
function toast(msg, ms) {
  const t = el.toast;
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.hidden = true; }, ms || 3200);
}
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
}
function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) Object.assign(state, JSON.parse(raw));
  } catch (e) { /* ignore */ }
}
async function cacheHas(url) {
  if (!('caches' in window)) return false;
  const c = await caches.open(AUDIO_CACHE);
  const r = await c.match(url);
  return !!r;
}

/* ---------------- init ---------------- */
document.addEventListener('DOMContentLoaded', init);

async function init() {
  el.backBtn = $('#backBtn');
  el.headTitle = $('#headTitle');
  el.headSub = $('#headSub');
  el.listView = $('#listView');
  el.readView = $('#readView');
  el.suraList = $('#suraList');
  el.suraText = $('#suraText');
  el.player = $('#player');
  el.audio = $('#audio');
  el.playBtn = $('#playBtn');
  el.playIcon = $('#playIcon');
  el.pauseIcon = $('#pauseIcon');
  el.seek = $('#seek');
  el.tCur = $('#tCur');
  el.tDur = $('#tDur');
  el.pTitle = $('#pTitle');
  el.pStatus = $('#pStatus');
  el.repeatBtn = $('#repeatBtn');
  el.toast = $('#toast');
  el.offlineNote = $('#offlineNote');
  el.resumeBtn = $('#resumeBtn');
  el.resumeDetail = $('#resumeDetail');
  el.dlAllBtn = $('#dlAllBtn');
  el.dlAllPanel = $('#dlAllPanel');
  el.dlAllText = $('#dlAllText');
  el.dlAllBar = $('#dlAllBar');
  el.dlAllStart = $('#dlAllStart');
  el.dlAllCancel = $('#dlAllCancel');
  el.installRow = $('#installRow');
  el.installBtn = $('#installBtn');
  el.installText = $('#installText');

  audio = el.audio;
  load();
  applyFont();

  setupInstall();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }

  try {
    const res = await fetch('quran.json', { cache: 'no-cache' });
    SURAS = await res.json();
  } catch (e) {
    el.suraList.innerHTML = '<div class="note">مش قادر أحمّل نص القرآن. اقفل التطبيق وافتحه تاني.</div>';
    return;
  }

  renderList();
  const ver = $('#verNote');
  if (ver) ver.textContent = 'الإصدار ' + APP_VERSION;
  bindEvents();
  updateOffline();
  markDownloaded();
  showResume();
  restoreLast();

  if (!navigator.onLine) {
    el.offlineNote.hidden = false;
  }
  window.addEventListener('online', updateOffline);
  window.addEventListener('offline', updateOffline);
  setInterval(updateOffline, 5000);
}

let deferredPrompt = null;

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function showInstallHint() {
  el.installText.textContent = 'مفيش نافذة تثبيت جاهزة من المتصفح. افتح اللينك في كروم نفسه (مش من جوه واتساب)، وبعدين من القائمة ⋮ اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».';
  el.installRow.hidden = false;
}

function setupInstall() {
  if (isStandalone()) {
    el.installRow.hidden = true;
    return;
  }
  // Always show the box, so there is something to tap even if Chrome withholds its prompt.
  el.installRow.hidden = false;
  el.installBtn.hidden = false;
  el.installText.textContent = 'ثبّت التطبيق على شاشتك عشان تفتحه بضغطة من غير ما تدور على اللينك.';

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    el.installText.textContent = 'ثبّت التطبيق على شاشتك عشان تفتحه بضغطة من غير ما تدور على اللينك.';
    el.installBtn.hidden = false;
    el.installRow.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    el.installRow.hidden = true;
    toast('تم تثبيت التطبيق على شاشتك');
  });
  el.installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) { showInstallHint(); return; }
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') el.installRow.hidden = true;
    } catch (e) { showInstallHint(); }
    deferredPrompt = null;
  });
}

function updateOffline() {
  const off = !navigator.onLine;
  el.offlineNote.hidden = !off;
}

function applyFont() {
  document.documentElement.style.setProperty('--text-size', state.font + 'px');
}

/* ---------------- list ---------------- */
function renderList() {
  const frag = document.createDocumentFragment();
  SURAS.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'sura-row';
    row.dataset.n = String(s.n);
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.innerHTML =
      '<span class="num">' + s.n + '</span>' +
      '<span class="names">' +
        '<span class="ar">' + s.name + '</span>' +
        '<span class="meta">' + (s.type === 'Meccan' ? 'مكية' : 'مدنية') + ' · ' + ayaLabel(s.ayas) +
          (s.bytes ? ' · ' + fmtSize(s.bytes) : '') + '</span>' +
      '</span>' +
      '<span class="acts">' +
        '<button class="dl-btn" data-n="' + s.n + '" aria-label="تحميل السورة">' + DL_ICON + '</button>' +
      '</span>';
    frag.appendChild(row);
    rowMap.set(s.n, row);
  });
  el.suraList.appendChild(frag);
}

async function markDownloaded() {
  for (const s of SURAS) {
    const has = await cacheHas(audioUrl(s.n));
    setRowDownloaded(s.n, has);
  }
}

function setRowDownloaded(n, has) {
  const row = rowMap.get(n);
  if (!row) return;
  row.classList.toggle('downloaded', has);
  const btn = row.querySelector('.dl-btn');
  if (btn && !btn.dataset.busy) {
    btn.dataset.state = has ? 'done' : '';
    btn.disabled = has;
    btn.innerHTML = has ? CHECK_ICON : DL_ICON;
    btn.setAttribute('aria-label', has ? 'السورة محمّلة على الجهاز' : 'تحميل السورة');
  }
}

/* ---------------- events ---------------- */
function bindEvents() {
  el.suraList.addEventListener('click', (ev) => {
    const dl = ev.target.closest('.dl-btn');
    if (dl) {
      ev.stopPropagation();
      const n = +dl.dataset.n;
      downloadSuraWithUi(n);
      return;
    }
    const row = ev.target.closest('.sura-row');
    if (row) openSura(+row.dataset.n, true);
  });

  el.backBtn.addEventListener('click', showList);
  $('#pOpen').addEventListener('click', () => {
    if (state.sura) openSura(state.sura, false);
  });

  el.playBtn.addEventListener('click', togglePlay);
  $('#prevBtn').addEventListener('click', () => stepSura(-1));
  $('#nextBtn').addEventListener('click', () => stepSura(1));
  el.repeatBtn.addEventListener('click', () => {
    state.repeat = !state.repeat;
    el.repeatBtn.setAttribute('aria-pressed', String(state.repeat));
    toast(state.repeat ? 'تكرار السورة: شغال' : 'تكرار السورة: مقفول');
    save();
  });
  $('#pDownload').addEventListener('click', () => {
    if (state.sura) downloadSuraWithUi(state.sura);
  });

  $('#fontPlus').addEventListener('click', () => setFont(state.font + 2));
  $('#fontMinus').addEventListener('click', () => setFont(state.font - 2));

  el.seek.addEventListener('input', () => {
    seekDragging = true;
    const d = audio.duration || 0;
    el.tCur.textContent = fmtTime((el.seek.value / 1000) * d);
  });
  el.seek.addEventListener('change', () => {
    const d = audio.duration || 0;
    if (d) audio.currentTime = (el.seek.value / 1000) * d;
    seekDragging = false;
  });

  audio.addEventListener('loadedmetadata', () => {
    el.tDur.textContent = fmtTime(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    const d = audio.duration || 0;
    if (!seekDragging && d) {
      el.seek.value = String(Math.round((audio.currentTime / d) * 1000));
      el.tCur.textContent = fmtTime(audio.currentTime);
    }
    const now = Date.now();
    if (now - lastSave > 3000) {
      lastSave = now;
      state.pos = audio.currentTime;
      state.lastPlayed = state.sura;
      state.lastPos = audio.currentTime;
      save();
    }
  });
  audio.addEventListener('play', () => {
    showNode(el.playIcon, false);
    showNode(el.pauseIcon, true);
    el.playBtn.setAttribute('aria-label', 'إيقاف مؤقت');
    el.pStatus.textContent = 'بيشتغل';
    document.querySelectorAll('.sura-row.playing').forEach((r) => r.classList.remove('playing'));
    const row = rowMap.get(state.sura);
    if (row) row.classList.add('playing');
  });
  audio.addEventListener('pause', () => {
    showNode(el.playIcon, true);
    showNode(el.pauseIcon, false);
    el.playBtn.setAttribute('aria-label', 'تشغيل');
    if (!statusLocked) el.pStatus.textContent = 'متوقف';
    state.pos = audio.currentTime;
    state.lastPlayed = state.sura;
    state.lastPos = audio.currentTime;
    save();
  });
  audio.addEventListener('ended', () => {
    if (state.repeat) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      stepSura(1, true);
    }
  });
  audio.addEventListener('error', onAudioError);
  audio.addEventListener('waiting', () => { el.pStatus.textContent = 'بيحمّل...'; });
  audio.addEventListener('playing', () => { el.pStatus.textContent = 'بيشتغل'; });

  el.resumeBtn.addEventListener('click', () => {
    const s = state.lastPlayed || state.sura;
    const p = state.lastPos || 0;
    openSura(s, true).then(() => {
      if (p > 3 && isFinite(audio.duration)) audio.currentTime = p;
      else if (p > 3) audio.addEventListener('loadedmetadata', () => { audio.currentTime = p; }, { once: true });
    });
  });

  el.dlAllBtn.addEventListener('click', prepareDownloadAll);
  el.dlAllStart.addEventListener('click', startDownloadAll);
  el.dlAllCancel.addEventListener('click', () => {
    downloadJob.cancelled = true;
    el.dlAllPanel.hidden = true;
  });
  $('#storageBtn').addEventListener('click', showStorage);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && audio && audio.currentTime) {
      state.pos = audio.currentTime;
      state.lastPlayed = state.sura;
      state.lastPos = audio.currentTime;
      save();
    }
  });
  window.addEventListener('beforeunload', () => {
    if (audio && audio.currentTime) {
      state.pos = audio.currentTime;
      state.lastPlayed = state.sura;
      state.lastPos = audio.currentTime;
      save();
    }
  });
}

function setFont(v) {
  state.font = Math.min(44, Math.max(22, v));
  applyFont();
  save();
}

/* ---------------- views ---------------- */
function showList() {
  el.listView.hidden = false;
  el.readView.hidden = true;
  el.backBtn.hidden = true;
  el.headTitle.textContent = 'القرآن الكريم';
  el.headSub.textContent = 'بصوت الشيخ مشاري راشد العفاسي';
  el.player.hidden = !state.sura;
  window.scrollTo({ top: 0 });
}

async function openSura(n, autoplay) {
  const s = SURAS.find((x) => x.n === n);
  if (!s) return;
  el.listView.hidden = true;
  el.readView.hidden = false;
  el.backBtn.hidden = false;
  el.headTitle.textContent = s.name;
  el.headSub.textContent = 'سورة ' + s.n + ' · ' + ayaLabel(s.ayas);
  renderReader(s);
  window.scrollTo({ top: 0 });
  await playSura(n, autoplay);
}

function renderReader(s) {
  let html = '';
  if (s.n !== 1 && s.n !== 9) {
    html += '<p class="bismillah">' + BISMILLAH + '</p>';
  }
  html += '<div class="sura-text">';
  s.ayahs.forEach((a, i) => {
    html += '<span class="aya">' + a + '</span><span class="aya-num">' + toArabicDigits(i + 1) + '</span> ';
  });
  html += '</div>';
  el.suraText.innerHTML = html;
}

/* ---------------- playback ---------------- */
async function playSura(n, autoplay) {
  if (!n || n < 1 || n > 114) return;
  const s = SURAS.find((x) => x.n === n);
  state.sura = n;
  state.pos = 0;
  save();

  const url = audioUrl(n);
  const cached = await cacheHas(url);
  if (!navigator.onLine && !cached) {
    el.player.hidden = false;
    el.pTitle.textContent = 'سورة ' + s.name;
    audio.pause();
    audio.removeAttribute('src');
    delete audio.dataset.src;
    statusLocked = true;
    el.pStatus.textContent = 'مش محمّلة';
    el.seek.value = '0';
    el.tCur.textContent = '0:00';
    el.tDur.textContent = '0:00';
    toast('سورة ' + s.name + ' مش محمّلة على الجهاز، ومفيش نت دلوقتي. حمّلها وأنت متصل.', 5000);
    return;
  }

  statusLocked = false;
  el.player.hidden = false;
  el.pTitle.textContent = 'سورة ' + s.name;
  el.pStatus.textContent = cached ? 'من الجهاز' : 'من الإنترنت';
  el.seek.value = '0';
  el.tCur.textContent = '0:00';
  el.tDur.textContent = '0:00';

  if (audio.dataset.src !== url) {
    audio.dataset.src = url;
    audio.src = url;
    audio.load();
  }
  setMediaSession(s);
  if (autoplay) {
    try {
      await audio.play();
    } catch (e) {
      el.pStatus.textContent = 'اضغط تشغيل';
    }
  }
}

function togglePlay() {
  if (!state.sura) { toast('اختار سورة الأول'); return; }
  if (audio.paused) audio.play().catch(() => toast('مش قادر يشغل الصوت'));
  else audio.pause();
}

function stepSura(delta, autoplay) {
  let n = (state.sura || 1) + delta;
  if (n > 114) n = 114;
  if (n < 1) n = 1;
  if (n === state.sura && delta > 0) { toast('دي آخر سورة'); return; }
  openSura(n, autoplay !== false);
}

function onAudioError() {
  const s = SURAS.find((x) => x.n === state.sura);
  el.pStatus.textContent = 'مش قادر يشغل';
  if (!navigator.onLine) toast('الصوت محتاج نت، أو حمّل السورة الأول من علامة التحميل.');
  else toast('حصلت مشكلة في تشغيل صوت سورة ' + (s ? s.name : '') + '. جرّب تاني.');
}

function setMediaSession(s) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: 'سورة ' + s.name,
      artist: 'مشاري راشد العفاسي',
      album: 'القرآن الكريم',
      artwork: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => stepSura(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => stepSura(1));
    navigator.mediaSession.setActionHandler('seekbackward', (d) => {
      audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10));
    });
    navigator.mediaSession.setActionHandler('seekforward', (d) => {
      audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10));
    });
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime != null) audio.currentTime = d.seekTime;
    });
  } catch (e) { /* ignore */ }
}

/* ---------------- downloads ---------------- */
async function downloadSura(n) {
  const url = audioUrl(n);
  const cache = await caches.open(AUDIO_CACHE);
  const existing = await cache.match(url);
  if (existing) return 'exists';

  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = Number(res.headers.get('content-length') || 0);

  let blob;
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onSuraProgress(n, got, total);
      if (downloadJob.cancelled) {
        try { await reader.cancel(); } catch (e) { /* ignore */ }
        throw new Error('cancelled');
      }
    }
    blob = new Blob(chunks, { type: 'audio/mpeg' });
  } else {
    blob = await res.blob();
  }

  await cache.put(url, new Response(blob, {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Length': String(blob.size),
    },
  }));
  return 'ok';
}

function onSuraProgress(n, got, total) {
  const row = rowMap.get(n);
  if (!row) return;
  const btn = row.querySelector('.dl-btn');
  const meta = row.querySelector('.meta');
  const pct = total ? Math.round((got / total) * 100) : null;
  if (btn) {
    btn.dataset.busy = '1';
    btn.dataset.state = 'busy';
    btn.disabled = true;
  }
  if (meta) {
    meta.dataset.orig = meta.dataset.orig || meta.textContent;
    meta.textContent = 'جاري التحميل ' + (pct != null ? pct + '%' : fmtSize(got));
  }
}

function clearSuraProgress(n) {
  const row = rowMap.get(n);
  if (!row) return;
  const btn = row.querySelector('.dl-btn');
  const meta = row.querySelector('.meta');
  if (btn) {
    delete btn.dataset.busy;
    btn.disabled = false;
  }
  if (meta && meta.dataset.orig) {
    meta.textContent = meta.dataset.orig;
    delete meta.dataset.orig;
  }
}

async function downloadSuraWithUi(n) {
  const s = SURAS.find((x) => x.n === n);
  if (!s) return;
  if (await cacheHas(audioUrl(n))) {
    toast('سورة ' + s.name + ' محمّلة عندك بالفعل');
    setRowDownloaded(n, true);
    return;
  }
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    const r = await downloadSura(n);
    clearSuraProgress(n);
    setRowDownloaded(n, true);
    toast(r === 'exists' ? 'السورة محمّلة بالفعل' : 'تم تحميل سورة ' + s.name + ' (' + fmtSize(s.bytes) + ')');
  } catch (e) {
    clearSuraProgress(n);
    const row = rowMap.get(n);
    if (row) {
      const b = row.querySelector('.dl-btn');
      b.dataset.state = 'error';
      b.innerHTML = DL_ICON;
    }
    if (String(e.message) === 'cancelled') return;
    if (e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e.message)))) {
      toast('مساحة الموبايل مش كافية. امسح صور أو تطبيقات وارجع حمّل.', 5000);
    } else {
      toast('التحميل ماحصلش. اتأكد من النت وجرّب تاني.', 4000);
    }
  }
}

async function remainingBytes() {
  let total = 0;
  let count = 0;
  const cache = await caches.open(AUDIO_CACHE);
  for (const s of SURAS) {
    const has = await cache.match(audioUrl(s.n));
    if (!has) { total += s.bytes || 0; count++; }
  }
  return { total, count };
}

async function prepareDownloadAll() {
  const { total, count } = await remainingBytes();
  if (count === 0) {
    toast('كل السور محمّلة عندك بالفعل');
    return;
  }
  let free = '';
  try {
    const est = await navigator.storage.estimate();
    if (est && est.quota) {
      const avail = est.quota - (est.usage || 0);
      free = ' المساحة المتاحة للتطبيق: ' + fmtSize(avail) + '.';
    }
  } catch (e) { /* ignore */ }
  el.dlAllText.textContent =
    'هيتم تحميل ' + count + ' سورة، بحجم حوالي ' + fmtSize(total) + '.' + free +
    ' الأفضل تكون على واي فاي. تقدر توقف في أي وقت.';
  el.dlAllPanel.hidden = false;
  el.dlAllBar.style.width = '0%';
  el.dlAllStart.disabled = false;
  el.dlAllStart.textContent = 'ابدأ التحميل';
}

async function startDownloadAll() {
  if (downloadJob.running) return;
  downloadJob = { running: true, cancelled: false };
  el.dlAllStart.disabled = true;
  el.dlAllStart.textContent = 'جاري التحميل...';
  el.dlAllCancel.textContent = 'إيقاف';
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch (e) { /* ignore */ }

  const todo = [];
  const cache = await caches.open(AUDIO_CACHE);
  for (const s of SURAS) {
    if (!(await cache.match(audioUrl(s.n)))) todo.push(s);
  }
  const totalBytes = todo.reduce((a, s) => a + (s.bytes || 0), 0);
  let doneBytes = 0;
  let doneCount = 0;
  let failed = 0;

  for (const s of todo) {
    if (downloadJob.cancelled) break;
    el.dlAllText.textContent = 'بينزل سورة ' + s.name + ' — ' +
      '\u2066' + (doneCount + 1) + ' / ' + todo.length + '\u2069' + ' · ' +
      '\u2066' + fmtSize(doneBytes) + ' / ' + fmtSize(totalBytes) + '\u2069';
    try {
      await downloadSura(s.n);
      clearSuraProgress(s.n);
      setRowDownloaded(s.n, true);
    } catch (e) {
      clearSuraProgress(s.n);
      if (String(e.message) === 'cancelled') break;
      if (e && (e.name === 'QuotaExceededError' || /quota/i.test(String(e.message)))) {
        el.dlAllText.textContent = 'المساحة خلصت بعد ' + doneCount + ' سورة. امسح حاجة من الموبايل وارجع كمّل.';
        downloadJob.running = false;
        el.dlAllStart.disabled = false;
        el.dlAllStart.textContent = 'كمّل التحميل';
        return;
      }
      failed++;
    }
    doneCount++;
    doneBytes += s.bytes || 0;
    const pct = totalBytes ? Math.min(100, Math.round((doneBytes / totalBytes) * 100)) : 0;
    el.dlAllBar.style.width = pct + '%';
  }

  downloadJob.running = false;
  el.dlAllStart.disabled = false;
  el.dlAllStart.textContent = 'كمّل التحميل';
  if (downloadJob.cancelled) {
    el.dlAllText.textContent = 'اتوقف التحميل. اللي اتحمل محفوظ، وتقدر تكمّل بعدين.';
    el.dlAllCancel.textContent = 'إلغاء';
    toast('اتوقف التحميل');
  } else {
    el.dlAllBar.style.width = '100%';
    el.dlAllText.textContent = failed
      ? 'خلص مع ' + failed + ' سورة ماحملتش. دوس «كمّل التحميل» تاني.'
      : 'كل السور اتحملت. التطبيق هيشتغل بدون نت.';
    toast('تم تحميل القرآن كامل');
  }
}

async function showStorage() {
  let txt = '';
  try {
    const est = await navigator.storage.estimate();
    const { total, count } = await remainingBytes();
    txt = 'المستخدم: ' + fmtSize(est.usage || 0) + ' من ' + fmtSize(est.quota || 0) + '. ';
    txt += count ? 'باقي ' + count + ' سورة (' + fmtSize(total) + ') مش محمّلة.' : 'كل السور محمّلة.';
    if (navigator.storage.persisted) {
      const p = await navigator.storage.persisted();
      txt += p ? ' التخزين محفوظ ومش هيتمسح.' : ' التخزين مش مضمون 100%، النظام ممكن يمسحه لو المساحة قلّت.';
    }
  } catch (e) {
    txt = 'مش قادر أقرأ بيانات المساحة على الجهاز ده.';
  }
  toast(txt, 6000);
}

/* ---------------- resume ---------------- */
function showResume() {
  const s = state.lastPlayed || 0;
  const p = state.lastPos || 0;
  if (!s || p < 5) return;
  const sura = SURAS.find((x) => x.n === s);
  if (!sura) return;
  el.resumeDetail.textContent = 'سورة ' + sura.name + ' من ' + fmtTime(p);
  el.resumeBtn.hidden = false;
}

function restoreLast() {
  el.repeatBtn.setAttribute('aria-pressed', String(!!state.repeat));
  if (state.sura) {
    const s = SURAS.find((x) => x.n === state.sura);
    if (s) {
      el.pTitle.textContent = 'سورة ' + s.name;
      el.player.hidden = false;
      el.pStatus.textContent = 'اضغط تشغيل';
      const url = audioUrl(state.sura);
      audio.dataset.src = url;
      audio.src = url;
      audio.addEventListener('loadedmetadata', () => {
        if (state.pos > 3 && state.pos < audio.duration) {
          audio.currentTime = state.pos;
        }
      }, { once: true });
    }
  }
}
