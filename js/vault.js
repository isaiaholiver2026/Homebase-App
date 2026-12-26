/* Obsidian vault: writes Today, Coming up, ICON (Canvas) and the next two weeks of the calendar to ONE file,
   Homebase.md, in a folder you pick (Settings → Obsidian vault). Uses Chrome's File System Access
   API, so there's no server and nothing runs when Home Base isn't open.
   - The folder handle lives in IndexedDB on this device only (never in sync or localStorage).
   - Writes start only after sync's first real read (HB.syncReady), then follow changes (2 s debounce).
   - Only Homebase.md is ever written. The one other thing touched is .homebase-inbox/ (see Inbox below),
     where the Mac widget leaves check-offs and new tasks; those files are read, applied and removed.
     It also writes .homebase-calendar.json (see Calendar file) for Apple Calendar, and reads
     .homebase-teamworks.json (see Teamworks). It writes .homebase-habits.json (see Habits file) for AIOS. When connecting, the folder is checked for Memory.md and
     .obsidian (existence only, nothing is read) to catch picking the wrong folder.
   Browsers without showDirectoryPicker (Safari, phones) don't show the section at all. */
(function () {
  const { $, esc } = HB;
  const sec = $('#set-vault');
  if (typeof window.showDirectoryPicker !== 'function' || !window.indexedDB) { if (sec) sec.remove(); return; }

  const FILE = 'Homebase.md', DAYS = 14, WAIT = 2000;

  /* ---------- The folder handle, kept in IndexedDB on this device ---------- */
  const DB = 'home-base-vault', STORE = 'handles', KEY = 'vault';
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(req && req.result); };
        tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }
  const loadHandle = () => idb('readonly', s => s.get(KEY));
  const saveHandle = h => idb('readwrite', s => s.put(h, KEY));
  const dropHandle = () => idb('readwrite', s => s.delete(KEY));

  let settled = false, handle = null, perm = '', status = '', warn = '', lastBody = null, timer = null, chain = Promise.resolve();

  /* ---------- The file ---------- */
  const two = n => String(n).padStart(2, '0');
  const stamp = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
  // One line each, and no em or en dashes anywhere in the file
  const clean = s => String(s == null ? '' : s).replace(/[—–]/g, '-').replace(/\s*[\r\n]+\s*/g, ' ').trim();
  const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return HB.localISO(d); };

  function lines() {
    // Today, as shown: open by priority, then done ones until they're cleared
    const today = (HB.todayList ? HB.todayList() : []).map(t =>
      `- [${t.done ? 'x' : ' '}] ${clean(t.text)}${t.level ? ` (${clean(t.level).toLowerCase()} priority)` : ''}`);

    // Coming up: what the Coming up widget shows (watched events, plus Canvas if it's set to show there)
    const up = HB.watched().map(w => ({ at: w.at, date: w.occ, text: w.ev.title, tag: w.ev.tag }))
      .concat((HB.canvasDeadlines ? HB.canvasDeadlines() : []).map(c => ({ at: HB.dueAt(c), date: c.date, text: c.title, tag: c.course })))
      .sort((a, b) => a.at - b.at)
      .map(x => `- ${x.date}: ${clean(x.text)}${x.tag && clean(x.tag) ? ` (${clean(x.tag)})` : ''}`);

    // Calendar: events from today through the next 14 days (one-off and repeating; no class schedules)
    const from = HB.localISO(), cal = [];
    for (let i = 0; i <= DAYS; i++) {
      const iso = addDays(from, i);
      HB.events().forEach(x => { if (HB.eventOccursOn(x, iso)) cal.push({ iso, start: x.start || '', text: x.title }); });
      HB.teamworksOn(iso).forEach(x => cal.push({ iso, start: x.start, text: `${x.title} (Teamworks)` }));
    }
    cal.sort((a, b) => a.iso.localeCompare(b.iso) || (a.start ? 1 : 0) - (b.start ? 1 : 0) || a.start.localeCompare(b.start));
    const calendar = cal.map(x => `- ${x.iso}${x.start ? ' ' + x.start : ''}: ${clean(x.text)}`);

    // ICON (Canvas): every item from the feed, whatever the widget shows, with done checks.
    // Assignments from 7 days back (so missed ones show), everything through the next 14 days.
    const noParens = s => clean(s).replace(/[()]/g, '');
    const icon = (HB.canvasAll ? HB.canvasAll() : []).filter(x => {
      const n = HB.daysUntil(x.date);
      return n <= DAYS && (n >= 0 || (x.kind === 'assignment' && n >= -7));
    }).sort((a, b) => a.ts - b.ts).map(x => {
      const d = new Date(x.ts), time = x.time ? ` ${two(d.getHours())}:${two(d.getMinutes())}` : '';
      return `- [${x.done ? 'x' : ' '}] ${x.date}${time}: ${clean(x.title)}${noParens(x.course || x.code) ? ` (${noParens(x.course || x.code)})` : ''}`;
    });

    const part = (h, l) => `## ${h}\n` + (l.length ? l.join('\n') + '\n' : '');
    return [part('Today', today), part('Coming up', up), part('ICON', icon), part('Calendar', calendar)].join('\n');
  }
  const fileText = body => `---\ngenerated_by: Home Base\nupdated: ${stamp(new Date())}\n---\n# Home Base\n\nWritten by Home Base. Edits here are replaced on the next save.\n\n${body}`;
  HB._vaultText = () => fileText(lines());   // for testing

  /* ---------- Writing ---------- */
  const ready = () => !!(settled && handle && perm === 'granted' && HB.syncReady);
  // force: write even if nothing changed (on load, after connecting)
  function write(force) {
    chain = chain.then(async () => {
      if (!ready()) return;
      let body;
      try { body = lines(); } catch (e) { console.warn('Vault:', e); setStatus("Couldn't build Homebase.md: " + (e.message || e)); return; }
      if (!force && body === lastBody) return;
      try {
        const fh = await handle.getFileHandle(FILE, { create: true });
        const w = await fh.createWritable();
        await w.write(fileText(body));
        await w.close();
        lastBody = body;
        setStatus('Saved to vault at ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      } catch (e) {
        console.warn('Vault:', e);
        if (e && e.name === 'NotAllowedError') { try { perm = await handle.queryPermission({ mode: 'readwrite' }); } catch (_) { perm = 'prompt'; } }
        setStatus("Couldn't save to the vault: " + (e && e.name === 'NotFoundError' ? 'the folder was moved or deleted. Click Disconnect, then connect it again.' : (e && e.message) || e));
      }
    });
    return chain;
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { write(false); writeHabits(); }, WAIT); };

  /* ---------- Habits file for AIOS ----------
     .homebase-habits.json in the vault: every habit with its goal, streak and last two weeks.
     AIOS shows it on its Today page and sends check-offs back through the inbox. */
  const HAB_FILE = '.homebase-habits.json';
  let lastHab = null;
  function writeHabits() {
    chain = chain.then(async () => {
      if (!ready() || !HB.habitsData) return;
      try {
        const body = JSON.stringify(HB.habitsData());
        if (body === lastHab) return;
        const fh = await handle.getFileHandle(HAB_FILE, { create: true });
        const w = await fh.createWritable(); await w.write(body); await w.close();
        lastHab = body;
      } catch (e) { console.warn('Vault habits:', e); }
    });
    return chain;
  }
  HB._vaultWrite = write;   // for testing

  // Every change to Today, Coming up or the calendar (lines() is compared, so other changes don't write)
  HB.onChange(later);
  // Coming back to the page, and once a minute (a new day, or Canvas changing, updates the file too)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) later(); });
  setInterval(() => { write(false); writeHabits(); }, 60 * 1000);
  // Once on load, after sync's first real read and a moment for the data to settle
  const onReady = () => setTimeout(() => { settled = true; draw(); readTeamworks().then(() => write(true)).then(writeHabits).then(readInbox).then(writeCalendar); }, 1500);
  if (HB.syncReady) onReady(); else document.addEventListener('hb:syncready', onReady, { once: true });

  /* ---------- Calendar file for Apple Calendar ----------
     .homebase-calendar.json in the vault: every calendar event and schedule block (classes,
     shifts…) from 30 days back to 180 days ahead, one entry per occurrence. The Home Base Helper
     (Mac) copies these into a "Home Base" calendar in Apple Calendar, which iCloud puts on the
     phone. Cancelled schedule days are left out. Written only when something changed. */
  const CAL_FILE = '.homebase-calendar.json', CAL_BACK = 30, CAL_AHEAD = 180;
  let lastCal = null;
  function calendarItems() {
    const from = addDays(HB.localISO(), -CAL_BACK), out = [];
    for (let i = 0; i <= CAL_BACK + CAL_AHEAD; i++) {
      const iso = addDays(from, i);
      HB.events().forEach(x => {
        if (!x || !x.title || !HB.eventOccursOn(x, iso)) return;
        const t = HB.eventType(x);
        out.push({ id: 'e|' + x.id + '|' + iso, title: clean(x.title), date: iso, start: x.start || '', end: x.end || '',
          where: clean(x.where || ''), note: clean(x.note || ''), kind: t.label });
      });
      (HB.scheduleOn ? HB.scheduleOn(iso) : []).forEach(b => {
        if (b.cancelled) return;
        out.push({ id: 's|' + b.ref, title: clean(b.title), date: iso, start: b.start || '', end: b.end || '',
          where: clean(b.where || ''), note: clean(b.note || ''), kind: clean(b.schedule || 'Schedule') });
      });
    }
    return out;
  }
  async function writeCalendar() {
    if (!ready()) return;
    let body;
    try { body = JSON.stringify({ from: addDays(HB.localISO(), -CAL_BACK), to: addDays(HB.localISO(), CAL_AHEAD), items: calendarItems() }); }
    catch (e) { console.warn('Vault calendar:', e); return; }
    if (body === lastCal) return;
    try {
      const fh = await handle.getFileHandle(CAL_FILE, { create: true });
      const w = await fh.createWritable(); await w.write(body); await w.close();
      lastCal = body;
    } catch (e) { console.warn('Vault calendar:', e); }
  }
  HB._vaultCalendar = () => (lastCal = null, writeCalendar());   // for testing
  HB.onChange(() => setTimeout(writeCalendar, WAIT + 500));
  setInterval(writeCalendar, 5 * 60 * 1000);

  /* ---------- Teamworks (view only) ----------
     Teamworks syncs into a "Teamworks" calendar in Apple Calendar. The Home Base Helper (Mac)
     writes that calendar to .homebase-teamworks.json, one entry per day, and this reads it.
     These are kept in memory only: never in HB.state (so never synced or backed up) and never in
     calendarItems() above, or every practice would show twice in Apple Calendar. */
  const TW_FILE = '.homebase-teamworks.json';
  let twText = null, twByDay = {};
  HB.teamworksOn = iso => twByDay[iso] || [];
  HB.hasTeamworks = () => Object.keys(twByDay).length > 0;
  function setTeamworks(text) {
    if (text === twText) return;
    const by = {};
    if (text) (JSON.parse(text).items || []).forEach(x => {
      if (x && typeof x.title === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date)) (by[x.date] = by[x.date] || []).push(x);
    });
    twText = text; twByDay = by;
    document.dispatchEvent(new Event('hb:teamworks'));
    later();
  }
  async function readTeamworks() {
    if (!handle || perm !== 'granted') return;
    try { setTeamworks(await (await (await handle.getFileHandle(TW_FILE)).getFile()).text()); }
    catch (e) { if (e && e.name === 'NotFoundError') setTeamworks(''); else console.warn('Teamworks:', e); }
  }
  HB._vaultTeamworks = readTeamworks;   // for testing
  setInterval(readTeamworks, 30 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) readTeamworks(); });

  /* ---------- Inbox: changes from the Mac desktop widget and AIOS ----------
     Both drop one small file per action in .homebase-inbox/ inside the vault:
     {"type":"done"|"undone"|"add","text":"…","at":"…"}, or for a habit (AIOS only)
     {"type":"habit","id":"…","date":"YYYY-MM-DD","n":amount,"text":name,"at":"…"}. Each one is applied here, Homebase.md is rewritten,
     and only then is the file removed (so the widget never flickers back to the old list).
     "done" checks off the first open Today task with the same text; "add" goes through HB.addTask,
     so "!" marks and "every …" repeats work like the add box. A check-off that waited overnight
     counts for the day it was made, so today's copy of a repeating task still shows up. */
  const INBOX = '.homebase-inbox';
  let inboxBusy = false;
  function checkOff(text, at) {
    const want = clean(text), t = (HB.state.tasks || []).find(x => !x.done && clean(x.text) === want);
    if (!t) return false;
    t.done = true;
    const when = new Date(at), day = isNaN(when) ? '' : HB.localISO(when), today = HB.localISO();
    if (day && day < today && t.rec) {
      const r = (HB.state.recurring || []).find(x => x.id === t.rec);
      // Only if today's list still holds an older day's copy (it carried over because nobody had applied this yet)
      if (r && t.from && t.from <= day) { t.day = day; r.last = day; HB.state.lastDay = day; HB.newDay(); }
    }
    return true;
  }
  async function readInbox() {
    if (inboxBusy || !ready()) return;
    inboxBusy = true;
    try {
      let dir;
      try { dir = await handle.getDirectoryHandle(INBOX); } catch (e) { return; }
      const items = [];
      for await (const [name, h] of dir.entries()) {
        if (h.kind !== 'file' || !/\.json$/i.test(name)) continue;
        let a = null;
        try { a = JSON.parse(await (await h.getFile()).text()); } catch (e) {}
        items.push({ name, a });
      }
      if (!items.length) return;
      items.sort((x, y) => String((x.a && x.a.at) || '').localeCompare(String((y.a && y.a.at) || '')) || x.name.localeCompare(y.name));
      let checked = false;
      for (const { a } of items) {
        if (!a || typeof a.text !== 'string' || !a.text.trim()) continue;
        if (a.type === 'add') HB.addTask(a.text.trim().slice(0, 500));
        else if (a.type === 'done') { if (checkOff(a.text, a.at)) checked = true; }
        else if (a.type === 'undone') {
          const t = (HB.state.tasks || []).find(x => x.done && clean(x.text) === clean(a.text));
          if (t) { t.done = false; checked = true; }
        }
        else if (a.type === 'habit' && HB.habitSet) { if (HB.habitSet(a.id, String(a.date), a.n)) checked = true; }
      }
      if (checked) HB.commit();
      await write(true);
      await writeHabits();
      for (const { name } of items) { try { await dir.removeEntry(name); } catch (e) {} }
    } catch (e) {
      console.warn('Vault inbox:', e);
    } finally {
      inboxBusy = false;
    }
  }
  HB._vaultInbox = readInbox;   // for testing
  setInterval(readInbox, 10 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) readInbox(); });

  /* ---------- Settings ---------- */
  function setStatus(s) { status = s; draw(); }
  function draw() {
    if (!sec) return;
    const on = !!handle;
    $('#vaultConnect').hidden = on;
    $('#vaultConnect').textContent = 'Connect vault folder';
    $('#vaultReconnect').hidden = !(on && perm !== 'granted');
    $('#vaultDisconnect').hidden = !on;
    $('#vaultFolder').textContent = on ? 'Folder: ' + handle.name : 'Not connected.';
    let s = status;
    if (on && perm !== 'granted') s = 'Chrome needs your OK again to save to this folder. Click Reconnect vault.';
    else if (on && !settled && !s) s = 'Connected. Waiting for sync before the first save.';
    $('#vaultStatus').textContent = s;
    $('#vaultStatus').classList.toggle('bad', /^Couldn't/.test(s));
    $('#vaultWarn').hidden = !warn; $('#vaultWarn').textContent = warn;
  }
  HB.vaultSummary = () => !handle ? 'Not connected' : perm !== 'granted' ? 'Reconnect needed' : /^Couldn't/.test(status) ? 'Save failed' : 'Connected';

  async function exists(kind, name) {
    try { await (kind === 'dir' ? handle.getDirectoryHandle(name) : handle.getFileHandle(name)); return true; } catch (e) { return false; }
  }
  async function connected(h) {
    handle = h; perm = 'granted'; lastBody = null; lastHab = null; status = ''; warn = '';
    await saveHandle(h);
    const missing = [];
    if (!(await exists('file', 'Memory.md'))) missing.push('Memory.md');
    if (!(await exists('dir', '.obsidian'))) missing.push('.obsidian folder');
    if (missing.length) warn = `"${h.name}" has no ${missing.join(' or ')}, so it may not be your vault. If it's the wrong folder, click Disconnect and pick the right one.`;
    draw();
    readTeamworks().then(() => write(true)).then(writeHabits);
  }
  $('#vaultConnect').addEventListener('click', async () => {
    try { await connected(await window.showDirectoryPicker({ id: 'home-base-vault', mode: 'readwrite' })); }
    catch (e) { if (e && e.name !== 'AbortError') setStatus("Couldn't connect the folder: " + (e.message || e)); }
  });
  $('#vaultReconnect').addEventListener('click', async () => {
    if (!handle) return;
    try { perm = await handle.requestPermission({ mode: 'readwrite' }); } catch (e) { perm = 'prompt'; }
    status = ''; draw();
    if (perm === 'granted') readTeamworks().then(() => write(true)).then(writeHabits);
  });
  $('#vaultDisconnect').addEventListener('click', async () => {
    handle = null; perm = ''; lastBody = null; lastHab = null; warn = ''; status = '';
    setTeamworks('');
    try { await dropHandle(); } catch (e) {}
    setStatus('Disconnected. Homebase.md stays in the folder but won\'t be updated.');
  });
  HB._vaultConnect = connected;   // for testing (with a stand-in folder)

  // On load: the folder from last time, if Chrome still lets us write there
  loadHandle().then(async h => {
    if (!h) { draw(); return; }
    handle = h;
    try { perm = await h.queryPermission({ mode: 'readwrite' }); } catch (e) { perm = 'prompt'; }
    draw();
    await readTeamworks();
    if (perm === 'granted' && settled) write(true).then(writeHabits).then(readInbox).then(writeCalendar);
  }).catch(e => { console.warn('Vault:', e); setStatus("Couldn't open the saved folder: " + (e.message || e)); });
  document.addEventListener('hb:syncready', draw);
})();
