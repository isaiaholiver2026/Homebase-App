/* The website as an app: works offline (sw.js) and keeps itself up to date.
   A Home Screen app on a phone can stay open for days without ever reloading, so when you come
   back to it, it checks for a newer version of Home Base and switches to it. Every device should
   run the same version, because an old copy could send old data through sync.
   None of this runs in the Chrome extension or when index.html is opened as a file. */
(function () {
  const { $ } = HB;
  const test = location.hostname === 'localhost' && /[?&]sw\b/.test(location.search);   // http://localhost…/?sw to try it locally
  if (HB.isExt || !(location.protocol === 'https:' || test)) return;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => console.warn('Offline copy:', e));

  const app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  // Ask the phone not to clear Home Base's storage when space runs low
  if (app && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // Phones and Home Screen apps only: on a computer you reload the tab yourself
  if (!app && !matchMedia('(hover:none)').matches) return;
  const stampOf = html => (/js\/boot\.js\?v=(\d+)/.exec(html) || [])[1] || '';
  const mine = stampOf(document.documentElement.innerHTML), TRIED = 'home-base-updated-to';
  // Never in the middle of something: typing, an open window, a running timer, unsaved form
  const idle = () => {
    const a = document.activeElement;
    return !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) && !document.querySelector('.evm.on,.drawer.on,.gallery.on,#acctPop:not([hidden]),.hb-form,.task-form,.dl-edit,.rp-edit')
      && !($('#taskInput') || {}).value && !($('#tMini') || {}).textContent;
  };
  let last = Date.now();
  async function check() {
    if (document.hidden || Date.now() - last < 60000) return;
    last = Date.now();
    try {
      const r = await fetch('./', { cache: 'no-cache' }); if (!r.ok) return;
      const now = stampOf(await r.text());
      // Once per version, so a slow server can't cause a reload loop
      if (!now || now <= mine || sessionStorage.getItem(TRIED) === now || !idle()) return;
      sessionStorage.setItem(TRIED, now);
      location.reload();
    } catch (e) {}   // offline: try again next time
  }
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  setInterval(check, 15 * 60 * 1000);
})();
