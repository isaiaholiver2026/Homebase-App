/* Sync: keeps your dashboard the same on every browser and device where you sign in.
   Uses your free Firebase project ("home-base-4ace0") through Firebase's web APIs, so no
   outside scripts are needed (Chrome extensions don't allow them).
   - Sign in with the account button (top right, next to the gear) using the email and password you made in Firebase.
   - Your tasks, deadlines, launchpad, notes and settings are stored at users/<you>/data/main.
   - Canvas assignments load in the Chrome extension and are shared to your other devices
     through users/<you>/data/canvas.
   - Light/dark mode, the weather, stock prices and scores stay per device (they refresh by themselves).
   Changes made on two devices at once are combined: section by section, and inside lists
   (tasks, events, links…) item by item, so a task added on your phone is kept even if an
   older open tab on your computer changed its own list. If the same item changed on both,
   this device's edit wins.
   Open tabs stay current: a tab checks for changes every 30 seconds (every minute while it's
   in the background), right away when you come back to it, and other Home Base tabs in the
   same browser update the moment one of them saves. */
(function () {
  const { $, esc, lsGet, lsSet, lsDel } = HB;

  const FB = {
    apiKey: 'AIzaSyCvjp4ANbD8TjIn6q_Z2853nRS4l_43mVY',
    projectId: 'home-base-4ace0'
  };
  const AUTH_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + FB.apiKey;
  const TOKEN_URL = 'https://securetoken.googleapis.com/v1/token?key=' + FB.apiKey;
  const SIGNUP_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=' + FB.apiKey;
  const RESET_URL = 'https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=' + FB.apiKey;
  const DOCS = `https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents`;

  const DATA_KEY = 'home-base-data';
  const K = {
    session: 'home-base-sync-session',  // { uid, email, idToken, refreshToken, exp }
    meta: 'home-base-sync-meta',        // { updateTime, base, dirty, at, canvasTime, canvasSent }
    presync: 'home-base-presync-backup', // this browser's data from just before it first synced
    presyncRemote: 'home-base-presync-online', // the online copy it was compared with, same moment
    edited: 'home-base-edited-at'       // ms: when this browser's data last changed
  };
  const POLL = 30 * 1000, POLL_HIDDEN = 60 * 1000, PUSH_DELAY = 700, NET_TIMEOUT = 20000;
  const device = lsGet('home-base-device') || (() => { const d = HB.uid(); lsSet('home-base-device', d); return d; })();

  let session = lsGet(K.session);
  let meta = Object.assign({ updateTime: '', base: '', dirty: false, at: 0, canvasTime: '', canvasSent: '' }, lsGet(K.meta) || {});
  let applying = false, busy = false, again = false, fails = 0, pushT = null, pollT = null, retryT = null, status = '', problem = '';
  const saveMeta = () => lsSet(K.meta, meta);
  const hadDataBefore = HB.lsGet(DATA_KEY) != null;   // read before anything below saves

  // On other devices Canvas comes from sync instead of loading directly
  HB.canvasFromSync = () => !!session && !HB.isExt;

  /* ---------- Watching for changes made in this browser ---------- */
  const origCommit = HB.commit, origQuiet = HB.saveQuietly;
  HB.commit = () => { origCommit(); if (!applying) changed(); };
  HB.saveQuietly = () => { origQuiet(); if (!applying) changed(); };
  function changed() {
    if (localText() === meta.base && !meta.dirty) return;   // redrawn, but nothing actually changed
    lsSet(K.edited, Date.now());                          // when this browser's data last changed
    // Sign-in expired: keep marking edits so they're merged in (not replaced) after signing back in
    if (!session) { if (meta.expiredUid) { meta.dirty = true; saveMeta(); } return; }
    meta.dirty = true; saveMeta();
    clearTimeout(pushT); pushT = setTimeout(() => sync('push'), PUSH_DELAY);
  }

  /* ---------- Firebase sign-in ---------- */
  const AUTH_ERRORS = {
    INVALID_LOGIN_CREDENTIALS: "That email and password don't match an account. Check them, or create an account.",
    INVALID_PASSWORD: "That email and password don't match an account. Check them, or create an account.",
    EMAIL_NOT_FOUND: "That email and password don't match an account. Check them, or create an account.",
    INVALID_EMAIL: 'Check the email address and try again.',
    MISSING_PASSWORD: 'Enter your password.',
    USER_DISABLED: 'This login has been turned off in Firebase.',
    OPERATION_NOT_ALLOWED: 'Email sign-in is turned off. In Firebase, open Authentication → Sign-in method and enable Email/Password.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes, then try again.',
    EMAIL_EXISTS: 'There\'s already an account with that email. Sign in instead.',
    WEAK_PASSWORD: 'Use a password with at least 6 characters.',
    ADMIN_ONLY_OPERATION: 'New accounts are turned off for this dashboard. In Firebase, open Authentication → Settings → User actions and turn on "Enable create (sign-up)".',
    MISSING_EMAIL: 'Enter your email.'
  };
  const authMessage = code => AUTH_ERRORS[String(code || '').split(' ')[0]] || "Couldn't sign in. Check your internet connection and try again.";

  /* Every request gives up after a while, and the ones made during a sync can be stopped early.
     A phone that slept in the middle of a request can otherwise leave it hanging, and nothing
     new would load until it finally failed. */
  const live = new Set();
  async function net(url, opts) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), NET_TIMEOUT);
    if (busy) live.add(c);
    try {
      const r = await fetch(url, Object.assign({}, opts, { signal: c.signal })), text = await r.text();
      return { ok: r.ok, status: r.status, json: async () => JSON.parse(text) };
    } finally { clearTimeout(t); live.delete(c); }
  }
  async function postJson(url, body, form) {
    const r = await net(url, form
      ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) }
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error('auth'), { code: (j.error && j.error.message) || 'HTTP_' + r.status, status: r.status });
    return j;
  }
  async function signIn(email, password, create) {
    const j = await postJson(create ? SIGNUP_URL : AUTH_URL, { email, password, returnSecureToken: true });
    session = { uid: j.localId, email: j.email || email, idToken: j.idToken, refreshToken: j.refreshToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000 };
    lsSet(K.session, session);
  }
  async function token() {
    if (!session) throw Object.assign(new Error('signed out'), { kind: 'signedout' });
    if (Date.now() < session.exp - 60000) return session.idToken;
    try {
      const j = await postJson(TOKEN_URL, { grant_type: 'refresh_token', refresh_token: session.refreshToken }, true);
      session = Object.assign({}, session, { idToken: j.id_token, refreshToken: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 });
      lsSet(K.session, session);
      return session.idToken;
    } catch (e) {
      if (e.status === 400) { signOut(true); throw Object.assign(new Error('signed out'), { kind: 'signedout' }); }
      throw e;
    }
  }
  function signOut(expired) {
    const uid = session && session.uid;
    session = null; lsDel(K.session);
    if (expired && uid) {
      // Keep what we know about the online copy. Signing back in as the same account then
      // merges like a normal sync: changes made here meanwhile win, changes made elsewhere come in.
      meta.expiredUid = uid; saveMeta();
    } else {
      meta = { updateTime: '', base: '', dirty: false, at: 0, canvasTime: '', canvasSent: '' }; saveMeta();
    }
    problem = expired ? 'Your sign-in expired, so this browser stopped syncing. Your changes are kept here. Sign in again and they\'ll be combined with your other devices.' : '';
    draw();
  }

  /* ---------- Firestore (the online copy) ---------- */
  const docUrl = name => `${DOCS}/users/${session.uid}/data/${name}`;
  async function fsGet(name) {
    const r = await net(docUrl(name), { headers: { Authorization: 'Bearer ' + await token() }, cache: 'no-store' });
    if (r.status === 404) {
      const j = await r.json().catch(() => ({}));
      // "The database (default) does not exist…" means no Firestore database; any other 404 is just a document that isn't saved yet
      if (/database \S+ does not exist/i.test((j.error && j.error.message) || '')) throw Object.assign(new Error('nodb'), { kind: 'nodb' });
      return null;
    }
    if (!r.ok) throw Object.assign(new Error('fs'), { status: r.status });
    const j = await r.json(), f = j.fields || {};
    return { text: (f.state && f.state.stringValue) || '', device: (f.device && f.device.stringValue) || '', updateTime: j.updateTime };
  }
  async function fsSet(name, text, prevTime) {
    const pre = prevTime ? 'currentDocument.updateTime=' + encodeURIComponent(prevTime) : 'currentDocument.exists=false';
    const body = { fields: { state: { stringValue: text }, device: { stringValue: device }, savedAt: { integerValue: String(Date.now()) } } };
    const r = await net(`${docUrl(name)}?${pre}`, {
      method: 'PATCH', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (r.status === 400 || r.status === 409 || r.status === 412) {
      const j = await r.json().catch(() => ({}));
      const st = (j.error && j.error.status) || '';
      if (/FAILED_PRECONDITION|ALREADY_EXISTS|NOT_FOUND/.test(st) || r.status !== 400) throw Object.assign(new Error('conflict'), { kind: 'conflict' });
      throw Object.assign(new Error('fs'), { status: r.status });
    }
    if (r.status === 404) {
      const j = await r.json().catch(() => ({}));
      throw /database \S+ does not exist/i.test((j.error && j.error.message) || '') ? Object.assign(new Error('nodb'), { kind: 'nodb' }) : Object.assign(new Error('fs'), { status: 404 });
    }
    if (!r.ok) throw Object.assign(new Error('fs'), { status: r.status });
    return (await r.json()).updateTime;
  }

  /* ---------- Combining and applying ---------- */
  const localText = () => JSON.stringify(HB.state);
  // Combine two versions that both changed since the last sync. Each section (tasks, notes…)
  // is compared on its own, and inside Settings each setting is compared on its own too
  // (layout, weather, sports, search…). So a device that only touched one setting can't
  // send back its whole, older copy of Settings (that's how an old phone copy once
  // overwrote the widget layout).
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  // Lists whose items all have an id (tasks, events, links, counters…) are combined item by item
  const idOf = x => isObj(x) && (typeof x.id === 'string' || typeof x.id === 'number') ? String(x.id) : null;
  const isIdList = v => Array.isArray(v) && v.every(x => idOf(x) !== null);
  // Fields every device rewrites by itself when a new day starts (open tasks move to today, repeats
  // note the day they were added). They don't count as edits: otherwise a phone that wakes up on a
  // new day would think it edited every task and bring back the ones you deleted elsewhere.
  const AUTO = { tasks: ['day', 'from'], recurring: ['last'] };
  function mergeList(base, local, remote, auto) {
    const map = a => new Map(a.map(x => [idOf(x), x])), str = x => JSON.stringify(x);
    const strip = x => { const c = Object.assign({}, x); (auto || []).forEach(k => delete c[k]); return str(c); };
    const same = (x, b) => str(x) === str(b) || (!!auto && strip(x) === strip(b));
    const B = map(base), L = map(local), R = map(remote);
    // Keep the order from whichever side rearranged the list (dragging tasks), else the online one
    const orderOf = (a, other) => a.map(idOf).filter(id => other.has(id)).join('\n');
    const moved = (side, S) => orderOf(side, B) !== orderOf(base, S);
    const [main, other] = moved(local, L) && !moved(remote, R) ? [local, remote] : [remote, local];
    const order = main.map(idOf);
    other.forEach((x, i) => {   // items only the other side has go right after their neighbor there
      const id = idOf(x); if (order.includes(id)) return;
      let at = 0;
      for (let j = i - 1; j >= 0; j--) { const k = order.indexOf(idOf(other[j])); if (k >= 0) { at = k + 1; break; } }
      order.splice(at, 0, id);
    });
    const out = [];
    order.forEach(id => {
      const b = B.get(id), l = L.get(id), r = R.get(id);
      if (l && r) out.push(b && same(l, b) ? r : l);   // edited here wins; otherwise take the online copy
      else if (l) { if (!b || !same(l, b)) out.push(l); }   // new here (or deleted elsewhere but edited here)
      else if (r) { if (!b || !same(r, b)) out.push(r); }   // new elsewhere (or deleted here but edited elsewhere)
    });
    return out;
  }
  function mergeObj(base, local, remote, depth) {
    const out = {}, keys = new Set([...Object.keys(remote || {}), ...Object.keys(local || {})]);
    keys.forEach(k => {
      const b = base ? base[k] : undefined, l = local[k], r = remote[k];
      if (JSON.stringify(l) === JSON.stringify(b)) { if (k in remote) out[k] = r; else if (l !== undefined) out[k] = l; return; }   // not changed here
      if (depth < 1 && isObj(l) && isObj(r) && isObj(b)) { out[k] = mergeObj(b, l, r, depth + 1); return; }                  // look inside (Settings)
      if (depth < 1 && isIdList(l) && isIdList(r) && (b === undefined || isIdList(b))) { out[k] = mergeList(b || [], l, r, depth === 0 ? AUTO[k] : null); return; }   // item by item (tasks…)
      if (l !== undefined) out[k] = l;                                                                                       // changed here: keep
    });
    return out;
  }
  function merge(baseText, localObj, remoteObj) {
    let base = {}; try { base = JSON.parse(baseText) || {}; } catch (e) {}
    const out = mergeObj(base, localObj, remoteObj, 0);
    // Today's copy of a repeating task that another device already added and then deleted stays
    // deleted (both devices give that copy the same id, see addTodayIfDue in tasks.js)
    const rules = new Map((remoteObj.recurring || []).map(r => [r.id, r]));
    const has = (o, id) => Array.isArray(o.tasks) && o.tasks.some(x => x.id === id);
    if (Array.isArray(out.tasks)) out.tasks = out.tasks.filter(t => {
      const r = t.rec && rules.get(t.rec);
      return !(r && !t.done && t.id === `rep-${r.id}-${r.last}` && !has(remoteObj, t.id) && !has(base, t.id));
    });
    return out;
  }
  HB._syncMerge = merge;   // for testing
  // Hold incoming changes only while you're in the middle of typing something
  let lastKey = 0;
  document.addEventListener('keydown', () => { lastKey = Date.now(); }, true);
  const typing = () => {
    const a = document.activeElement;
    if (!a || a.closest('#acctPop') || document.hidden) return false;
    if (Date.now() - lastKey > 20000) return false;   // a box left focused while you're away doesn't count
    if (a.tagName === 'TEXTAREA') return true;
    return a.tagName === 'INPUT' && !/checkbox|radio|button|submit/.test(a.type) && a.value.trim() !== '';
  };
  function apply(obj) {
    applying = true; let moved = false;
    try { HB.state = HB.withDefaults(obj); moved = !!(HB.newDay && HB.newDay()); origCommit(); HB.fillSettings && HB.fillSettings(); }
    finally { applying = false; }
    if (moved) changed();   // the copy that came in was from an earlier day: send it back moved forward to today
  }

  /* ---------- Ready: this copy's data can be trusted ----------
     True after the first sync that reached the online copy, or right away when not signed in.
     Other parts (js/vault.js) wait for it so they never act on empty or stale data. */
  HB.syncReady = false;
  /* Signing in on a browser that already has different data: compare when each copy last changed.
     The newer one is the default (OK); the older one needs a second, explicit OK. Without a
     "last changed" time for this browser (data from before Dec 21, 2026) it asks plainly. */
  function pickCopy(remote) {
    const fmt = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const localAt = +(lsGet(K.edited) || 0), remoteAt = Date.parse(remote.updateTime) || 0;
    const count = t => { try { const o = typeof t === 'string' ? JSON.parse(t) : t; return ((o.tasks || []).filter(x => !x.done).length) + ' open tasks, ' + ((o.events || []).length) + ' events'; } catch (e) { return ''; } };
    const here = `This browser: ${localAt ? 'last changed ' + fmt(localAt) : 'last change time unknown'} (${count(HB.state)})`;
    const there = `Synced copy: last saved ${remoteAt ? fmt(remoteAt) : 'at an unknown time'} (${count(remote.text)})`;
    if (!localAt || !remoteAt) {
      return !confirm(`Your synced Home Base has different data than this browser.\n\n${here}\n${there}\n\nOK: keep THIS BROWSER's version and send it to your other devices.\nCancel: replace this browser with the synced copy.`);
    }
    const localNewer = localAt > remoteAt;
    const newer = localNewer ? 'this browser' : 'the synced copy', older = localNewer ? 'the synced copy' : 'this browser';
    const keepNewer = confirm(`Your synced Home Base has different data than this browser.\n\n${here}\n${there}\n\n${newer[0].toUpperCase() + newer.slice(1)} is newer.\nOK: use the newer one (recommended).\nCancel: choose the older one instead.`);
    const useOlder = !keepNewer && confirm(`Use ${older}, the OLDER copy?\n\nThis replaces ${newer} with it. A safety copy is kept in this browser either way.\n\nOK: use the older copy.\nCancel: use the newer one.`);
    const useLocal = localNewer ? !useOlder : useOlder;
    return !useLocal;
  }

  /* A copy nobody has put anything in yet: just the starter Launchpad and default settings.
     It's never offered as a choice against a copy with real data (a new Home Screen app on a phone
     once looked "newer" than the online copy, and picking it would have emptied every device). */
  function isBlank(o) {
    const empty = v => !v || (typeof v === 'object' && !Object.keys(v).length);
    return !o || (!(o.settings && o.settings.name) && Object.keys(o).every(k => k === 'settings' || k === 'lastDay'
      || (k === 'links' ? empty(o.links) || JSON.stringify(o.links) === JSON.stringify(HB.DEFAULTS.links) : empty(o[k]))));
  }
  HB._syncIsBlank = isBlank;   // for testing

  function markReady() { if (HB.syncReady) return; HB.syncReady = true; document.dispatchEvent(new Event('hb:syncready')); }

  /* ---------- The sync itself ---------- */
  // mode: 'push' after a change here, 'pull' to check for changes elsewhere, 'first' right after signing in,
  // 'leave' when the page is going away: send right now, without checking first (a conflict still merges)
  async function sync(mode) {
    if (!session) return;
    if (busy) { if (mode === 'push') { clearTimeout(pushT); pushT = setTimeout(() => sync('push'), PUSH_DELAY); } return; }
    busy = true; status = 'syncing'; clearTimeout(retryT); draw();
    let waiting = false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const quick = mode === 'leave' && attempt === 0 && !!meta.updateTime;
        const remote = quick ? { updateTime: meta.updateTime } : await fsGet('main');
        if (mode === 'first') {
          mode = 'pull';
          if (!remote) { meta.dirty = true; }              // first device: this browser becomes the synced copy
          else if (meta.base === '' && hadDataBefore && remote.text !== localText()) {
            lsSet(K.presync, HB.state);                    // safety copies either way
            try { localStorage.setItem(K.presyncRemote, remote.text); } catch (e) {}
            let online = null; try { online = JSON.parse(remote.text); } catch (e) {}
            const useRemote = isBlank(HB.state) ? true : isBlank(online) ? false : pickCopy(remote);
            if (useRemote) { meta.updateTime = remote.updateTime; meta.base = remote.text; meta.dirty = false; apply(JSON.parse(remote.text)); saveMeta(); }
            else { meta.updateTime = remote.updateTime; meta.base = remote.text; meta.dirty = true; }
          }
        }
        // Somebody else saved since our last sync: bring it in
        if (remote && remote.updateTime !== meta.updateTime) {
          if (typing()) { status = ''; waiting = true; break; }           // wait until you're done typing
          const remoteObj = JSON.parse(remote.text || '{}');
          if (meta.dirty) apply(merge(meta.base, JSON.parse(localText()), remoteObj));
          else apply(remoteObj);
          meta.updateTime = remote.updateTime; meta.base = remote.text;
          if (!meta.dirty) { meta.at = Date.now(); saveMeta(); }
        }
        if (!meta.dirty) break;
        // Send this browser's changes
        const text = localText();
        if (text.length > 900000) { problem = 'Your dashboard is too big to sync (probably large custom logos). Try smaller logo images.'; break; }
        try {
          meta.updateTime = await fsSet('main', text, remote ? meta.updateTime : '');
          // Something you changed while this was being sent still has to go out (changed() has set a timer for it)
          meta.base = text; meta.dirty = localText() !== text; meta.at = Date.now(); saveMeta();
          break;
        } catch (e) { if (e.kind !== 'conflict') throw e; }   // changed elsewhere a moment ago: combine and try again
      }
      if (mode !== 'leave') await syncCanvas();
      if (!meta.dirty && !waiting) { meta.at = Date.now(); saveMeta(); }   // "Synced just now" = checked and up to date
      problem = ''; status = ''; fails = 0;
      if (!waiting) markReady();
    } catch (e) {
      status = '';
      if (e.kind === 'signedout' || again) {}
      else if (e.kind === 'nodb') problem = "Firebase says there's no Firestore database yet. Create one in the Firebase console (Firestore Database → Create database).";
      else if (e.status === 403 || e.status === 401) problem = "Firebase blocked access. Check that the Firestore rules from setup are published.";
      else if (navigator.onLine === false) problem = "You're offline. Changes are saved here and will sync when you're back online.";
      else problem = "Couldn't reach Firebase just now. Changes are saved here and will sync on the next try.";
      console.warn('Sync:', e);
    }
    busy = false; saveMeta(); draw();
    if (again) { again = false; sync(meta.dirty ? 'push' : 'pull'); }
    // Phones often drop the first request after waking up: try again shortly instead of waiting for the next check
    else if (problem && session && !document.hidden && navigator.onLine !== false && ++fails <= 3) retryT = setTimeout(() => sync(meta.dirty ? 'push' : 'pull'), 2000 * fails);
  }

  // Canvas assignments: the extension shares them, other devices read them
  async function syncCanvas() {
    if (HB.isExt) {
      const c = localStorage.getItem('home-base-canvas') || '';
      if (!c || c === meta.canvasSent) return;
      let prev = meta.canvasTime;
      for (let i = 0; i < 2; i++) {
        try { meta.canvasTime = await fsSet('canvas', c, prev); meta.canvasSent = c; return; }
        catch (e) { if (e.kind !== 'conflict') throw e; const r = await fsGet('canvas'); prev = r ? r.updateTime : ''; }
      }
    } else {
      const r = await fsGet('canvas');
      if (r && r.updateTime !== meta.canvasTime && r.text) {
        meta.canvasTime = r.updateTime;
        try { HB.canvasSetCache && HB.canvasSetCache(JSON.parse(r.text)); } catch (e) {}
      }
    }
  }

  // After signing out: start this browser over with a blank dashboard (light/dark mode stays)
  function clearThisBrowser() {
    ['home-base-data', 'home-base-canvas', 'home-base-weather', 'home-base-quotes', 'home-base-scores', 'home-base-sessions', K.presync].forEach(lsDel);
    meta.canvasTime = meta.canvasSent = ''; saveMeta();
    apply(HB.withDefaults(null));
    setTimeout(() => location.reload(), 900);   // so every widget redraws from scratch
  }

  /* ---------- The sync pop-up and the footer ---------- */
  function ago(t) {
    if (!t) return '';
    const s = Math.round((Date.now() - t) / 1000);
    return s < 45 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} hr ago` : `${Math.round(s / 86400)} d ago`;
  }
  function drawButton() {
    const btn = $('#acctBtn'); if (!btn) return;
    const who = (HB.settings().name || (session && session.email) || '').trim();
    btn.classList.toggle('on', !!session);
    btn.classList.toggle('warn', (!!session && !!problem) || (!session && !!meta.expiredUid));
    $('#acctInit').textContent = who ? who[0].toUpperCase() : '';
    const label = !session ? (meta.expiredUid ? 'Sign-in expired: sign in again to sync' : 'Sign in or create an account') : problem ? 'Sync paused' : `Signed in as ${session.email}`;
    btn.title = label; btn.setAttribute('aria-label', label);
  }
  function draw() {
    drawButton();
    drawExpired();
    const hint = $('#signHint'); if (hint) hint.hidden = !!session || !!meta.expiredUid || !isBlank(HB.state);
    const box = $('#syncBox'), foot = $('#footSave');
    if (foot) foot.textContent = !session ? (meta.expiredUid ? 'Sign-in expired · not syncing' : 'Saved in this browser')
      : problem ? 'Sync paused · saved in this browser'
      : status === 'syncing' ? 'Syncing…'
      : meta.at ? `Synced ${ago(meta.at)}` : 'Sync on';
    if (!box) return;
    const title = $('#acctTitle');
    if (!session) {
      if (title) title.textContent = authMode === 'create' ? 'Create account' : authMode === 'reset' ? 'Reset password' : 'Sign in';
      if (box.dataset.mode !== authMode) drawAuthForm(box);
      $('#syncMsg').textContent = problem;
      return;
    }
    if (title) title.textContent = 'Your account';
    box.dataset.mode = '';
    box.innerHTML = `<small>Signed in as <b>${esc(session.email)}</b>. Your tasks, deadlines, launchpad, notes and settings sync to every device where you sign in${HB.isExt ? ', and this browser shares your Canvas assignments with them' : ''}.</small>
      <small>${problem ? esc(problem) : status === 'syncing' ? 'Syncing…' : meta.at ? 'Last synced ' + ago(meta.at) + '.' : ''}</small>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sec" type="button" id="syncNow">Sync now</button><button class="btn sec" type="button" id="syncOut">Sign out</button></div>`;
    $('#syncNow').onclick = () => sync('pull');
    $('#syncOut').onclick = () => {
      if (!confirm('Sign out on this browser?\n\nYour dashboard will be removed from this browser (it stays safe in your synced copy). Sign in again anytime to bring it back.')) return;
      closePop(); signOut(false); clearThisBrowser(); HB.toast('Signed out. Your dashboard was removed from this browser.');
    };
  }
  // A bar across the top while the sign-in is expired, so it can't go unnoticed for days
  function drawExpired() {
    let bar = $('#syncExpired');
    const show = !session && !!meta.expiredUid;
    if (!show) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'syncExpired'; bar.setAttribute('role', 'alert');
      bar.style.cssText = 'position:sticky;top:0;z-index:50;display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;padding:9px 16px;background:#B4532A;color:#fff;font-size:13.5px;line-height:1.4';
      bar.innerHTML = '<span>Your sign-in expired, so this browser isn\'t syncing. Your changes are safe here.</span><button type="button" style="background:#fff;color:#7A3418;border:0;border-radius:999px;padding:4px 12px;font:inherit;font-weight:600;cursor:pointer">Sign in again</button>';
      bar.querySelector('button').onclick = e => { e.stopPropagation(); openPop(); };
      document.body.prepend(bar);
    }
  }
  let authMode = 'signin';   // 'signin' | 'create' | 'reset'
  function drawAuthForm(box) {
    box.dataset.mode = authMode;
    const email = ($('#syncEmail') && $('#syncEmail').value) || '';
    const tabs = authMode === 'reset' ? '' : `<div class="seg acct-seg" role="tablist" aria-label="Sign in or create an account">
        <button type="button" role="tab" data-m="signin" aria-pressed="${authMode === 'signin'}">Sign in</button>
        <button type="button" role="tab" data-m="create" aria-pressed="${authMode === 'create'}">Create account</button></div>`;
    const intro = authMode === 'create' ? 'Make a free account so your dashboard is saved and stays the same on every browser and device where you sign in.'
      : authMode === 'reset' ? 'Enter your email and we\'ll send you a link to choose a new password.'
      : 'Sign in to keep your dashboard the same on every browser and device where you sign in.';
    box.innerHTML = `${tabs}<small>${intro}</small>
      <form class="field" id="syncForm" style="flex-direction:column;align-items:stretch;gap:8px">
        <input class="set-in" id="syncEmail" type="email" autocomplete="${authMode === 'create' ? 'email' : 'username'}" placeholder="Email" required value="${esc(email)}">
        ${authMode === 'reset' ? '' : `<input class="set-in" id="syncPass" type="password" autocomplete="${authMode === 'create' ? 'new-password' : 'current-password'}" placeholder="${authMode === 'create' ? 'Password (at least 6 characters)' : 'Password'}" required>`}
        ${authMode === 'create' ? '<input class="set-in" id="syncPass2" type="password" autocomplete="new-password" placeholder="Confirm password" required>' : ''}
        <button class="btn" type="submit">${authMode === 'create' ? 'Create account' : authMode === 'reset' ? 'Send reset link' : 'Sign in'}</button>
      </form>
      <small id="syncMsg"></small>
      ${authMode === 'signin' ? '<button type="button" class="ghost acct-link" data-m="reset">Forgot password?</button>' : authMode === 'reset' ? '<button type="button" class="ghost acct-link" data-m="signin">Back to sign in</button>' : ''}`;
    box.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { authMode = b.dataset.m; problem = ''; drawAuthForm(box); draw(); const f = $('#syncEmail'); if (f) f.focus(); });
    $('#syncForm').addEventListener('submit', authMode === 'reset' ? onReset : onSignIn);
  }
  async function onReset(e) {
    e.preventDefault();
    const email = $('#syncEmail').value.trim(), btn = e.target.querySelector('button');
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      await postJson(RESET_URL, { requestType: 'PASSWORD_RESET', email });
      $('#syncMsg').textContent = 'If there\'s an account with that email, a reset link is on its way. Check your inbox (and spam).';
    } catch (err) { $('#syncMsg').textContent = authMessage(err.code); }
    btn.disabled = false; btn.textContent = 'Send reset link';
  }
  async function onSignIn(e) {
    e.preventDefault();
    const create = authMode === 'create';
    const email = $('#syncEmail').value.trim(), pass = $('#syncPass').value, btn = e.target.querySelector('button');
    if (create && pass !== $('#syncPass2').value) { $('#syncMsg').textContent = 'The passwords don\'t match.'; return; }
    btn.disabled = true; btn.textContent = create ? 'Creating account…' : 'Signing in…'; $('#syncMsg').textContent = '';
    try {
      await signIn(email, pass, create);
      const resume = !create && meta.expiredUid && meta.expiredUid === session.uid && meta.base;
      if (resume) { delete meta.expiredUid; saveMeta(); }
      else { meta = { updateTime: '', base: '', dirty: false, at: 0, canvasTime: '', canvasSent: '' }; saveMeta(); }
      problem = ''; draw();
      await sync(resume ? 'pull' : 'first');
      if (!problem) { HB.toast(create ? 'Account created. Your dashboard is saved.' : 'Signed in. Sync is on.'); authMode = 'signin'; setTimeout(closePop, 1200); }
      startPolling();
    } catch (err) {
      $('#syncMsg').textContent = authMessage(err.code);
      btn.disabled = false; btn.textContent = create ? 'Create account' : 'Sign in';
    }
  }

  /* ---------- The pop-up under the account button ---------- */
  const pop = $('#acctPop'), abtn = $('#acctBtn');
  function openPop() {
    draw(); pop.hidden = false; abtn.setAttribute('aria-expanded', 'true');
    const f = pop.querySelector('#syncEmail') || pop.querySelector('#syncNow');
    if (f) setTimeout(() => f.focus(), 30);
  }
  function closePop() { if (pop.hidden) return; pop.hidden = true; abtn.setAttribute('aria-expanded', 'false'); }
  if (pop && abtn) {
    abtn.addEventListener('click', e => { e.stopPropagation(); pop.hidden ? openPop() : closePop(); });
    const hb = $('#signHintBtn'); if (hb) hb.addEventListener('click', e => { e.stopPropagation(); openPop(); });
    $('#acctClose').addEventListener('click', () => { closePop(); abtn.focus(); });
    // Close on clicks outside (a button that redrew itself inside the pop-up doesn't count)
    document.addEventListener('click', e => { if (!pop.hidden && e.target.isConnected && !pop.contains(e.target) && !abtn.contains(e.target)) closePop(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { closePop(); abtn.focus(); } });
  }

  /* ---------- Staying up to date ---------- */
  function startPolling() {
    clearInterval(pollT);
    let last = 0;
    pollT = setInterval(() => {
      // Keep checking in the background too (a bit less often), so a tab you left open stays current
      if (session && Date.now() - last >= (document.hidden ? POLL_HIDDEN : POLL) - 1000) { last = Date.now(); sync(meta.dirty ? 'push' : 'pull'); }
      draw();
    }, POLL);
  }
  // Coming back: check right away. A request left over from before the phone slept is dropped and redone.
  let leftAt = 0;
  function back() {
    if (document.hidden || !session) return;
    const away = leftAt ? Date.now() - leftAt : 0; leftAt = 0;
    if (busy && away > 3000) { again = true; live.forEach(c => c.abort()); return; }
    fails = 0; sync(meta.dirty ? 'push' : 'pull');
  }
  // Leaving (switching apps, locking the phone, closing the tab): send unsent changes now, because
  // phones stop timers in the background
  function leave() {
    if (!leftAt) leftAt = Date.now();
    if (session && meta.dirty && !busy) { clearTimeout(pushT); sync('leave'); }
  }
  document.addEventListener('visibilitychange', () => { document.hidden ? leave() : back(); });
  window.addEventListener('pagehide', leave);
  window.addEventListener('focus', back);
  window.addEventListener('online', () => { if (session) sync('push'); });
  window.addEventListener('pageshow', e => { if (e.persisted) back(); });

  /* Other Home Base tabs in this browser: they share this browser's saved copy, so when one
     of them saves, show the same thing here right away (and never save an older copy over it). */
  let otherTabT = null;
  function fromOtherTab() {
    clearTimeout(otherTabT);
    if (typing()) { otherTabT = setTimeout(fromOtherTab, 3000); return; }   // finish typing first
    const saved = lsGet(DATA_KEY); if (!saved) return;
    if (JSON.stringify(saved) === localText()) return;
    applying = true;
    try { HB.state = HB.withDefaults(saved); origCommit(); HB.fillSettings && HB.fillSettings(); }
    finally { applying = false; }
  }
  window.addEventListener('storage', e => {
    if (e.storageArea !== localStorage) return;
    if (e.key === DATA_KEY && e.newValue) fromOtherTab();
    else if (e.key === K.meta && e.newValue) { try { meta = Object.assign(meta, JSON.parse(e.newValue)); } catch (err) {} draw(); }
    else if (e.key === K.session) {
      const was = !!session; session = lsGet(K.session);
      if (session && !was) startPolling(); else if (!session) clearInterval(pollT);
      draw();
    }
  });

  HB.onChange(draw);
  if (session) { startPolling(); setTimeout(() => sync(meta.dirty ? 'push' : 'pull'), 300); }
  else markReady();   // nothing to wait for: this browser's own data is the real copy
  draw();
})();
