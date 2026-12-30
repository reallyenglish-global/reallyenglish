import { courseRoutes, directoryPaths } from './course-routes.mjs';
import { legacyRoutes } from './legacy-course-routes.mjs';
import { aboutRoutes } from './about-routes.mjs';
import { solutions } from './solution-routes.mjs';
import { articles, indexes } from './resource-routes.mjs';

const origin = 'https://web.reallyenglish.com';
const locales = ['en', 'zh-cn', 'ms-my', 'vi-vn', 'pt'];
// Only reviewed routes can load the tag or supply click targets. Neither
// article/course slugs nor labels are included in the Google commands.
const groups = new Map<string, string>();
for (const prefix of ['', '/zh-cn', '/ms-my', '/vi-vn']) {
  groups.set(prefix || '/', 'home');
  groups.set(prefix + '/individual-org-direct', 'trial');
  groups.set(prefix + '/contact-reallyenglish', 'contact');
}
for (const path of ['/zh-cn/', '/pt', '/pt/']) groups.set(path, 'home');
for (const path of [...Object.values(directoryPaths), '/ms-my/courses', '/vi-vn/courses']) groups.set(path, 'courses');
for (const path of ['/practical-english-starter', '/zh-cn/practical-english-starter']) groups.set(path, 'course');
for (const [, , en, zh] of [...courseRoutes, ...legacyRoutes]) {
  groups.set(en, 'course');
  groups.set(zh, 'course');
}
for (const [, , en, zh] of [...solutions, ...aboutRoutes]) {
  groups.set(String(en), 'company');
  groups.set(String(zh), 'company');
}
for (const path of indexes) groups.set(path, 'resources');
for (const [, path] of articles) groups.set(String(path), 'resources');

function safeReferrer() {
  if (!document.referrer) return true;
  const url = new URL(document.referrer);
  return !url.search && !url.hash && (url.pathname === '/' || (url.origin === origin && groups.has(url.pathname)));
}

function clickName(link: HTMLAnchorElement, locale: string) {
  const path = link.getAttribute('href')!;
  const group = groups.get(path);
  if (!group || link.href !== origin + path || link.closest('form')) return;
  if (link.lang) return locales.includes(link.lang) && link.lang !== locale ? 'language_switch' : undefined;
  if (group === 'course' || group === 'courses') return 'course_click';
  if (group === 'trial') return 'trial_click';
  if (group === 'contact') return 'contact_click';
}

const privacySignal = () => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl
  || ['1', 'yes'].includes(navigator.doNotTrack ?? '');

const containers = new Map([
  ['https://www.reallyenglish.cn', 'GTM-KF6WF86M'],
  ['https://www.reallyenglish.com.cn', 'GTM-WLVS5JN8'],
]);

const destinations = new Map([
  ['GTM-KF6WF86M', 'G-L9TG7R2WJY'],
  ['GTM-WLVS5JN8', 'G-W8E6XL3M3E'],
]);

export function setupAnalytics(panel: HTMLElement) {
  const { reviewAnalytics, locale } = panel.dataset;
  const cn = reviewAnalytics === 'cn-gtm';
  const id = cn ? containers.get(location.origin) : reviewAnalytics;
  const path = location.pathname;
  const group = cn && path === '/en' ? 'home' : groups.get(path);
  const cleanPage = () => (cn
    ? location.href === location.origin + path && !document.referrer && group !== 'trial' && group !== 'contact'
    : location.href === origin + path && safeReferrer()) && !document.querySelector(cn ? 'form, [data-lead-form], input, textarea, [contenteditable]' : 'form, [data-lead-form]');
  if (panel.dataset.reviewScope !== 'reallyenglish:demo:demo' || !group || !cleanPage()
    || !id || (!cn && !/^G-[A-Z0-9]{10}$/.test(id))
    || !locale || !locales.includes(locale) || panel.dataset.ready) return;
  panel.dataset.ready = 'true';
  const key = `review-analytics-v1:${id}`;
  const confirmation = `__Host-review-consent-${id}=`;
  const measurement = destinations.get(id) ?? id;
  const gaCookies = ['_ga', `_ga_${measurement.slice(2)}`];
  const settings = panel.querySelector('button')!;
  const warning = panel.querySelector<HTMLElement>('[role="alert"]')!;
  const choices = panel.querySelector<HTMLElement>('#analytics-choice')!;
  const accept = panel.querySelector<HTMLButtonElement>('[data-accept]')!;
  const reject = panel.querySelector<HTMLButtonElement>('[data-reject]')!;
  const google = window as typeof window & { dataLayer?: IArguments[]; [key: `ga-disable-${string}`]: boolean };
  let script: HTMLScriptElement | undefined;
  let locked = history.state?.reviewAnalyticsOff === true;
  let channel: BroadcastChannel | undefined;
  try { channel = new BroadcastChannel(key); } catch { /* Storage events still work where available. */ }

  function lock() {
    locked = true;
    // Also protect a manual reload of this entry if both stores are read-only.
    try { history.replaceState({ ...history.state, reviewAnalyticsOff: true }, ''); } catch { /* In-memory lock remains. */ }
  }

  // A localStorage grant alone can be stale if the store became read-only.
  function cookie() {
    return document.cookie.split('; ').find(entry => entry.startsWith(confirmation))?.slice(confirmation.length);
  }
  function confirm(value: 'granted' | 'failed' | undefined) {
    document.cookie = `${confirmation}${value ?? ''}; Path=/; Secure; SameSite=Strict; Max-Age=${value ? 15552000 : 0}`;
    if (cookie() !== value) throw Error('Consent cookie unavailable');
  }
  function choice() {
    if (locked) return 'failed';
    try {
      const saved = localStorage.getItem(key);
      const proof = cookie();
      if (proof === 'failed') return 'failed';
      if (saved === 'granted' && proof === 'granted') return 'granted';
      return saved === 'denied' ? 'denied' : null;
    } catch { return 'failed'; }
  }
  function show(open: boolean) {
    settings.setAttribute('aria-expanded', String(open));
    choices.hidden = !open;
    accept.setAttribute('aria-pressed', String(choice() === 'granted'));
    reject.setAttribute('aria-pressed', String(choice() === 'denied'));
  }
  function gtag(..._command: unknown[]) {
    // gtag.js consumes arguments objects, not arrays.
    google.dataLayer!.push(arguments);
  }
  function stop() {
    google[`ga-disable-${measurement}`] = true;
    try {
      for (const name of gaCookies) document.cookie = `${name}=; Max-Age=0; Path=/; Secure; SameSite=Lax`;
    } catch { /* Blocked cookie access must not prevent teardown. */ }
    if (!script) return;
    // Don't send consent-mode pings on withdrawal. Discard pending commands
    // and unload vendor code (removing a script alone cannot do that).
    google.dataLayer!.length = 0;
    script.remove();
    script = undefined;
    // If neither store could be changed, a reload could restore the old grant.
    if (!locked) location.reload();
  }
  function start() {
    if (script || google.dataLayer || !cleanPage() || privacySignal() || choice() !== 'granted') return;
    google[`ga-disable-${measurement}`] = false;
    google.dataLayer = [];
    const denied = { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
    gtag('consent', 'default', denied);
    gtag('consent', 'update', { ...denied, analytics_storage: 'granted' });
    if (cn) {
      // GTM owns its destination. Do not create a second page view.
      gtag('set', {
        page_location: location.origin + '/' + group, page_title: group, page_referrer: '',
        cookie_domain: 'none', cookie_flags: 'SameSite=Lax;Secure',
        allow_google_signals: false, allow_ad_personalization_signals: false,
      });
      gtag('js', new Date());
      load(`https://www.googletagmanager.com/gtm.js?id=${id}`);
      return;
    }
    gtag('js', new Date());
    const params = { page_location: origin + '/review/' + group, page_title: group, page_referrer: '', language: locale };
    gtag('config', id, {
      ...params, send_page_view: false, cookie_domain: 'none', cookie_flags: 'SameSite=Lax;Secure',
      allow_google_signals: false, allow_ad_personalization_signals: false,
    });
    gtag('event', 'page_view', params);
    for (const link of document.querySelectorAll<HTMLAnchorElement>('header a[href], main a[href], footer a[href]')) {
      const event = clickName(link, locale!);
      if (!event) continue;
      const href = link.href;
      link.addEventListener('click', () => {
        if (choice() !== 'granted' || privacySignal()) return stop();
        if (script && cleanPage() && link.href === href && clickName(link, locale!) === event) gtag('event', event, params);
      });
    }
    load(`https://www.googletagmanager.com/gtag/js?id=${id}`);
  }
  function load(url: string) {
    script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.src = url;
    document.head.append(script);
  }
  function sync() {
    const saved = choice();
    panel.hidden = !!privacySignal();
    warning.hidden = saved !== 'failed';
    show(saved === null);
    if (!panel.hidden && saved === 'granted') start();
    else if (script || panel.hidden || saved !== null) stop();
  }
  function save(value: 'granted' | 'denied') {
    try {
      localStorage.setItem(key, value);
      if (localStorage.getItem(key) !== value) throw Error('Consent storage unavailable');
      confirm(value === 'granted' ? 'granted' : undefined);
      if (locked) {
        // A new, verified choice can retire the per-entry lock and old tag code.
        history.replaceState({ ...history.state, reviewAnalyticsOff: false }, '');
        location.reload();
        return;
      }
    } catch {
      try { localStorage.removeItem(key); } catch { /* Read-only or unavailable. */ }
      // Independently invalidate the grant even when both storage mutations fail.
      try { confirm('failed'); } catch { lock(); }
    }
    try { channel?.postMessage(locked ? 'lock' : 'sync'); } catch { /* Never block local withdrawal. */ }
    sync();
    settings.focus();
  }
  settings.addEventListener('click', () => show(choices.hasAttribute('hidden')));
  accept.addEventListener('click', () => save('granted'));
  reject.addEventListener('click', () => save('denied'));
  channel?.addEventListener('message', event => {
    if (event.data === 'lock') lock();
    sync();
  });
  window.addEventListener('storage', event => { if (!event.key || event.key === key) sync(); });
  window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
  sync();
}
