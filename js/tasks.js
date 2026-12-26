/* Today (to-do list), Coming up (the events you're watching, see js/events.js) and the one-line summary under the greeting. */
(function () {
  const { $, esc, uid, parseD, daysUntil, localISO } = HB;

  /* Repeating tasks: type "every Mon/Wed", "every weekday", "daily"… at the end of a task */
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const FULL = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dayIndex = w => {
    for (const x of [w, w.replace(/s$/, '')]) {
      const i = FULL.findIndex(f => x.length >= 2 && f.startsWith(x) && (x.length >= 3 || ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'].includes(x)));
      if (i >= 0) return i;
    }
    return -1;
  };
  function parseDays(str) {
    const s = str.toLowerCase().trim().replace(/[.!]$/, '');
    if (/^(day|days|daily)$/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
    if (/^(weekday|weekdays)$/.test(s)) return [1, 2, 3, 4, 5];
    if (/^(weekend|weekends)$/.test(s)) return [0, 6];
    const parts = s.split(/\s*(?:\/|,|&|\+|\band\b|\s)\s*/).filter(Boolean), out = new Set();
    for (const w of parts) { const i = dayIndex(w); if (i < 0) return null; out.add(i); }
    return out.size ? [...out].sort() : null;
  }
  // "Pay rent every month on the 1st", "Budget monthly", "Bills every 15th" → day of the month
  function parseMonthly(str) {
    const s = str.toLowerCase().trim().replace(/[.!]$/, '');
    let m = /^month(?:ly)?(?:\s+on)?(?:\s+the)?(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?$/.exec(s) || /^(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)(?:\s+of\s+(?:the|each|every)\s+month)?$/.exec(s);
    if (!m) return null;
    const d = m[1] ? +m[1] : new Date().getDate();
    return d >= 1 && d <= 31 ? d : null;
  }
  // "Gym every Mon/Wed" → { text: 'Gym', days: [1, 3] }; "Rent every month on the 1st" → { text: 'Rent', monthly: 1 }.
  // Returns null for an ordinary task.
  HB.parseRepeat = v => {
    const m = /^(.+?)\s+(?:every|each)\s+(.+)$/i.exec(v) || /^(.+?)\s+(daily|weekdays|weekends|monthly(?:\s+on\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?)?)$/i.exec(v);
    if (!m) return null;
    const mo = parseMonthly(m[2]); if (mo) return { text: m[1].trim(), monthly: mo };
    // "every 2 weeks", "every other day", "every week", "every 3 months"
    const iv = /^(other|\d{1,2})?\s*(day|week|month)s?$/i.exec(m[2].trim().replace(/[.!]$/, ''));
    if (iv && (iv[1] || iv[2].toLowerCase() !== 'day')) {
      const n = !iv[1] ? 1 : iv[1].toLowerCase() === 'other' ? 2 : +iv[1];
      if (n >= 1) return { text: m[1].trim(), every: n, unit: iv[2].toLowerCase(), start: localISO() };
    }
    const days = parseDays(m[2]);
    return days ? { text: m[1].trim(), days } : null;
  };
  const ord = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  const daysText = days => days.length === 7 ? 'every day' : days.join() === '1,2,3,4,5' ? 'every weekday' : days.join() === '0,6' ? 'every weekend' : 'every ' + days.map(d => DAY_NAMES[d]).join(', ');
  // A rule is weekly ({ days: [0-6] }), monthly ({ monthly: 1-31 }),
  // or a custom gap ({ every: 2, unit: 'day' | 'week' | 'month', start: 'YYYY-MM-DD' })
  function intervalText(r) {
    const s = parseD(r.start), n = r.every;
    let t = n === 1 ? `every ${r.unit}` : n === 2 ? `every other ${r.unit}` : `every ${n} ${r.unit}s`;
    if (r.unit === 'week') t += ` on ${s.toLocaleDateString(undefined, { weekday: 'short' })}`;
    if (r.unit === 'month') t += ` on the ${ord(s.getDate())}`;
    return t;
  }
  const ruleText = r => r.every ? intervalText(r) : r.monthly ? `every month on the ${ord(r.monthly)}` : daysText(r.days || []);
  HB.repeatText = ruleText;
  // Does the rule land on this date? (A monthly "31st" lands on the last day of shorter months.)
  function occursOn(r, d) {
    if (r.every) {
      const s = parseD(r.start), d0 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      if (d0 < s) return false;
      const diff = Math.round((d0 - s) / 864e5);
      if (r.unit === 'day') return diff % r.every === 0;
      if (r.unit === 'week') return diff % (7 * r.every) === 0;
      const months = (d0.getFullYear() - s.getFullYear()) * 12 + d0.getMonth() - s.getMonth(), last = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate();
      return months % r.every === 0 && d0.getDate() === Math.min(s.getDate(), last);
    }
    if (r.monthly) { const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return d.getDate() === Math.min(r.monthly, last); }
    return (r.days || []).includes(d.getDay());
  }
  HB.repeatOccursOn = occursOn;   // used by the Calendar widget
  function nextDate(r) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    for (let i = 1; i <= 800; i++) { d.setDate(d.getDate() + 1); if (occursOn(r, d)) return i < 7 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
    return '';
  }
  // Put today's copy on the list if the rule lands today and it isn't there yet
  function addTodayIfDue(r, top) {
    const today = localISO();
    if (!occursOn(r, new Date()) || r.last === today) return false;
    r.last = today;
    // Same id on every device, so a phone and a computer that both add today's copy end up with one
    const id = `rep-${r.id}-${today}`;
    if (HB.state.tasks.some(t => t.id === id || (t.rec === r.id && !t.done))) return false;
    const t = { id, text: r.text, done: false, day: today, rec: r.id };
    if (r.note) t.note = r.note.replace(/\[(x|X)\]/g, '[ ]');   // notes come along, checklist unticked
    if (lvlOf(r)) { t.pri = pid(r.pri); placeByPri(t); }
    else if (top) HB.state.tasks.unshift(t); else addOpenAtEnd(t);
    return true;
  }

  /* A new day: finished tasks from earlier days are cleared, unfinished ones carry over
     (tagged "from yesterday"), and today's repeating tasks are added. Returns true if anything changed.
     Safe to run again: sync runs it after bringing in a copy that was saved on an earlier day. */
  function newDay() {
    const st = HB.state, today = localISO(), n = st.tasks.length;
    const fresh = st.lastDay !== today;
    let moved = false;
    if (!Array.isArray(st.recurring)) st.recurring = [];
    if (fresh) { const first = !st.lastDay; st.tasks.forEach(t => { if (!t.day) t.day = first ? today : st.lastDay; }); }
    st.tasks = st.tasks.filter(t => !(t.done && t.day && t.day < today));
    st.tasks.forEach(t => { if (!t.done && t.day && t.day < today) { t.from = t.from || t.day; t.day = today; moved = true; } });
    if (fresh) { st.recurring.forEach(r => addTodayIfDue(r, false)); st.lastDay = today; }
    return fresh || moved || st.tasks.length !== n;
  }
  function addOpenAtEnd(t) { const i = HB.state.tasks.findIndex(x => x.done); if (i < 0) HB.state.tasks.push(t); else HB.state.tasks.splice(i, 0, t); }
  /* Priority levels are set in Settings -> Today: settings.tasks.levels = [{ id, name, color }],
     most important first. A task's pri is a level id (old copies used 3/2/1 = p3/p2/p1).
     Shown as the color of the check box. Open tasks always sit in level order; dragging reorders within a level. */
  const DEFAULT_LEVELS = [{ id: 'p3', name: 'High', color: 'Red' }, { id: 'p2', name: 'Medium', color: 'Orange' }, { id: 'p1', name: 'Low', color: 'Sky' }];
  const levels = () => { const l = (HB.settings().tasks || {}).levels; return Array.isArray(l) ? l : DEFAULT_LEVELS; };
  const pid = v => typeof v === 'number' ? 'p' + v : v;
  const lvlOf = t => t && t.pri != null ? levels().find(l => l.id === pid(t.pri)) || null : null;
  // Rank for sorting: the top level is highest. No priority goes below every level, or above them
  // if Settings -> Today says so (settings.tasks.nonePos 'top').
  const noneTop = () => (HB.settings().tasks || {}).nonePos === 'top';
  const priOf = t => { const L = levels(), i = L.indexOf(lvlOf(t)); return i < 0 ? (noneTop() ? L.length + 1 : 0) : L.length - i; };
  const lvlColor = l => (HB.paletteColor && HB.paletteColor(l.color)) || 'var(--muted)';
  HB.priorityLevels = levels;
  // Today's list as shown: open tasks by priority (then your order), done ones last
  HB.todayList = () => {
    const t = HB.state.tasks || [];
    const open = t.filter(x => !x.done).map((x, i) => [x, i]).sort((a, b) => priOf(b[0]) - priOf(a[0]) || a[1] - b[1]).map(a => a[0]);
    return [...open, ...t.filter(x => x.done)].map(x => ({ text: x.text, done: !!x.done, level: lvlOf(x) ? lvlOf(x).name : '' }));
  };
  function placeByPri(t) {
    const L = HB.state.tasks, i = L.indexOf(t); if (i >= 0) L.splice(i, 1);
    if (t.done) { L.push(t); return; }
    const j = L.findIndex(x => x.done || priOf(x) <= priOf(t));
    if (j < 0) L.push(t); else L.splice(j, 0, t);
  }
  // "Call mom !!!" -> priority by number of marks: one ! = the lowest level, more = higher. Needs a space before.
  function splitPri(v) {
    const m = /\s(!{1,9})$/.exec(v), L = levels();
    if (!m || !L.length) return { text: v, pri: null };
    return { text: v.slice(0, m.index).trim(), pri: L[Math.max(0, L.length - m[1].length)].id };
  }
  HB.newDay = newDay;
  newDay(); HB.saveQuietly();
  setInterval(() => { if (newDay()) HB.commit(); }, 60 * 1000);   // catches midnight if the page stays open
  // Phones freeze a page in the background, so the timer above can miss the morning. When the page comes back,
  // move to today right away and redraw (so "Today", "Tomorrow" and "In 3 days" are right too).
  let shownDay = localISO();
  const resume = () => {
    if (document.hidden) return;
    const changed = newDay();
    if (changed || shownDay !== localISO()) { shownDay = localISO(); HB.commit(); }
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
  window.addEventListener('focus', resume);

  // Add a task (used by the Today box). Handles "every …" repeats.
  HB.addTask = (v, pick) => {
    v = v.trim(); if (!v) return null;
    const sp = splitPri(v); if (sp.pri && sp.text) v = sp.text; else sp.pri = pick && levels().some(l => l.id === pick) ? pick : null;
    const rep = HB.parseRepeat(v), today = localISO();
    if (!rep) {
      const t = { id: uid(), text: v, done: false, day: today };
      if (sp.pri) t.pri = sp.pri;
      placeByPri(t);
      HB.commit(); return sp.pri ? `Added to Today (${lvlOf(t).name})` : 'Added to Today';
    }
    const r = Object.assign({ id: uid() }, rep);
    if (sp.pri) r.pri = sp.pri;
    if (!Array.isArray(HB.state.recurring)) HB.state.recurring = [];
    HB.state.recurring.push(r);
    const added = addTodayIfDue(r, true);
    HB.commit();
    return `"${r.text}" repeats ${ruleText(r)}` + (added ? ' (added for today)' : `. First one: ${nextDate(r)}`);
  };
  const fromText = iso => { const n = -daysUntil(iso); return n === 1 ? 'from yesterday' : n < 7 ? 'from ' + parseD(iso).toLocaleDateString(undefined, { weekday: 'short' }) : 'from ' + parseD(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
  const repeatIcon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';

  /* Today */
  const checkSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17 19 7"/></svg>';
  const pencil = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
  const grip = '<svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true"><circle cx="2.5" cy="2.5" r="1.4"/><circle cx="7.5" cy="2.5" r="1.4"/><circle cx="2.5" cy="7" r="1.4"/><circle cx="7.5" cy="7" r="1.4"/><circle cx="2.5" cy="11.5" r="1.4"/><circle cx="7.5" cy="11.5" r="1.4"/></svg>';
  let editingTask = null, tdrag = null;
  /* Settings -> Today: show "from yesterday" / "from Wed" on carried-over tasks (on by default) */
  const fromOn = () => (HB.settings().tasks || {}).showFrom !== false;
  const fromBtns = () => document.querySelectorAll('#setFromSeg button');
  const drawFromSeg = () => fromBtns().forEach(b => b.setAttribute('aria-pressed', String((b.dataset.from === 'on') === fromOn())));
  fromBtns().forEach(b => b.onclick = () => {
    const on = b.dataset.from === 'on'; if (on === fromOn()) return;
    const s = HB.settings(); s.tasks = Object.assign({}, s.tasks, { showFrom: on }); HB.commit();
    HB.toast(on ? 'Carried-over tasks show where they came from' : 'Carried-over labels hidden');
  });
  HB.onChange(drawFromSeg); drawFromSeg();
  const drawNoneSeg = () => {
    document.querySelectorAll('#setNoneSeg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.none === 'top') === noneTop())));
    const row = document.querySelector('#setNoneRow'); if (row) row.hidden = !levels().length;
  };
  document.querySelectorAll('#setNoneSeg button').forEach(b => b.onclick = () => {
    const top = b.dataset.none === 'top'; if (top === noneTop()) return;
    const s = HB.settings(); s.tasks = Object.assign({}, s.tasks, { nonePos: top ? 'top' : 'bottom' }); HB.commit();
    HB.toast(top ? 'Tasks with no priority now go first' : 'Tasks with no priority now go last');
  });
  HB.onChange(drawNoneSeg); drawNoneSeg();

  /* Settings -> Today: priority levels (name, color, order, add, remove) */
  const LCOLORS = ['Red', 'Coral', 'Orange', 'Amber', 'Lime', 'Green', 'Teal', 'Cyan', 'Sky', 'Indigo', 'Purple', 'Magenta', 'Pink', 'Brown', 'Slate', 'Charcoal'];
  let colorOpen = null;
  const saveLevels = L => { const s = HB.settings(); s.tasks = Object.assign({}, s.tasks, { levels: L }); HB.commit(); };
  const copyLevels = () => levels().map(l => Object.assign({}, l));
  function drawLevels(force) {
    const box = document.querySelector('#priLevels'); if (!box) return;
    if (!force && box.contains(document.activeElement) && document.activeElement.matches('input')) return;
    const L = levels();
    box.innerHTML = (L.length ? L.map((l, i) => `<div class="pl-row" data-lid="${esc(l.id)}" style="--pc:${lvlColor(l)}">
        <button type="button" class="pl-dot" data-plcolor aria-expanded="${colorOpen === l.id}" title="Change color" aria-label="Color for ${esc(l.name)}"></button>
        <input class="set-in" data-plname value="${esc(l.name)}" maxlength="24" aria-label="Level name">
        <button type="button" class="del" data-plmove="-1" ${i ? '' : 'disabled'} title="Move up" aria-label="Move ${esc(l.name)} up">&uarr;</button>
        <button type="button" class="del" data-plmove="1" ${i < L.length - 1 ? '' : 'disabled'} title="Move down" aria-label="Move ${esc(l.name)} down">&darr;</button>
        <button type="button" class="del" data-pldel title="Remove level" aria-label="Remove ${esc(l.name)}">&times;</button>
        ${colorOpen === l.id ? `<div class="pl-colors hb-colors" role="radiogroup" aria-label="Color">${LCOLORS.map(c => `<button type="button" role="radio" data-plpick="${c}" style="--hc:${HB.paletteColor(c)}" aria-checked="${l.color === c}" title="${c}" aria-label="${c}"></button>`).join('')}</div>` : ''}
      </div>`).join('') : '<p class="pl-empty">No priority levels. Tasks won\'t show a priority.</p>')
      + `<div class="pl-foot"><button type="button" class="btn sec" data-pladd ${L.length >= 6 ? 'disabled' : ''}>+ Add level</button>${JSON.stringify(L) !== JSON.stringify(DEFAULT_LEVELS) ? '<button type="button" class="pl-reset" data-plreset>Reset to High / Medium / Low</button>' : ''}</div>`;
  }
  HB.onChange(() => drawLevels()); drawLevels();
  const plBox = document.querySelector('#priLevels');
  if (plBox) {
    plBox.addEventListener('click', e => {
      const row = e.target.closest('.pl-row'), L = copyLevels(), i = row ? L.findIndex(l => l.id === row.dataset.lid) : -1;
      if (e.target.closest('[data-plcolor]')) { colorOpen = colorOpen === row.dataset.lid ? null : row.dataset.lid; drawLevels(true); return; }
      const pick = e.target.closest('[data-plpick]');
      if (pick && i >= 0) { L[i].color = pick.dataset.plpick; colorOpen = null; saveLevels(L); drawLevels(true); return; }
      const mv = e.target.closest('[data-plmove]');
      if (mv && i >= 0) { const j = i + +mv.dataset.plmove; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; saveLevels(L); drawLevels(true); const b = plBox.querySelector(`[data-lid="${row.dataset.lid}"] [data-plmove="${mv.dataset.plmove}"]`); b && !b.disabled && b.focus(); return; }
      if (e.target.closest('[data-pldel]') && i >= 0) {
        const before = copyLevels(), gone = L[i], used = [...HB.state.tasks, ...(HB.state.recurring || [])].filter(x => x.pri != null && pid(x.pri) === gone.id);
        used.forEach(x => { delete x.pri; });
        L.splice(i, 1); saveLevels(L); drawLevels(true);
        HB.undoable(`Removed "${gone.name}"${used.length ? ` (${used.length} task${used.length === 1 ? '' : 's'} now have no priority)` : ''}`, () => { used.forEach(x => { x.pri = gone.id; }); saveLevels(before); drawLevels(true); });
        return;
      }
      if (e.target.closest('[data-pladd]')) {
        if (L.length >= 6) return;
        const used = new Set(L.map(l => l.color)), id = 'l' + uid();
        L.push({ id, name: 'New level', color: LCOLORS.find(c => !used.has(c)) || 'Slate' }); saveLevels(L); drawLevels(true);
        const inp = plBox.querySelector(`[data-lid="${id}"] [data-plname]`); if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (e.target.closest('[data-plreset]')) {
        const before = copyLevels(); saveLevels(DEFAULT_LEVELS.map(l => Object.assign({}, l))); drawLevels(true);
        HB.undoable('Priority levels reset', () => { saveLevels(before); drawLevels(true); });
      }
    });
    plBox.addEventListener('change', e => {
      const inp = e.target.closest('[data-plname]'); if (!inp) return;
      const L = copyLevels(), l = L.find(x => x.id === inp.closest('.pl-row').dataset.lid), v = inp.value.trim();
      if (!l) return; if (!v) { inp.value = l.name; return; }
      if (v !== l.name) { l.name = v; saveLevels(L); }
    });
    plBox.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-plname]')) e.target.blur(); });
  }
  function tagsHtml(x) {
    const r = x.rec && (HB.state.recurring || []).find(r => r.id === x.rec);
    let h = '';
    if (r) h += ` <button type="button" class="ttag rp-open" data-rpopen="${r.id}" title="Repeats ${esc(ruleText(r))}. Click to change." aria-label="Repeats ${esc(ruleText(r))}. Change how often">${repeatIcon}</button>`;
    if (x.note) {
      const cc = checklistCount(x.note), open = !!x.showNotes;
      h += ` <button type="button" class="ttag tnt" data-tnotes="${x.id}" aria-expanded="${open}" title="${open ? 'Hide notes' : 'Show notes'}">${noteIcon}${cc ? `${cc.done}/${cc.total}` : 'Notes'}<svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>`;
    }
    if (x.from && !x.done && fromOn()) h += ` <span class="ttag${-daysUntil(x.from) >= 3 ? ' old' : ''}" title="Carried over from ${esc(parseD(x.from).toDateString())}">${esc(fromText(x.from))}</span>`;
    return h;
  }
  /* Repeats panel: list of repeating tasks, each can be edited (name + how often) or stopped */
  let editingRule = null;
  /* The "how often" picker, used when editing a task and in the Repeats panel */
  const freqOf = r => !r ? 'daily' : r.every ? 'custom' : r.monthly ? 'monthly' : (r.days || []).length === 7 ? 'daily' : (r.days || []).join() === '1,2,3,4,5' ? 'weekdays' : 'days';
  const FREQS = [['daily', 'Every day'], ['weekdays', 'Weekdays'], ['days', 'Certain days'], ['monthly', 'Monthly'], ['custom', 'Custom']];
  function schedHtml(r) {
    const f = freqOf(r), now = new Date();
    const days = r && r.days && r.days.length < 7 ? r.days : [now.getDay()], dom = (r && r.monthly) || now.getDate();
    const every = (r && r.every) || 2, unit = (r && r.unit) || 'week', start = (r && r.start) || localISO();
    return `<div class="sched" data-freq="${f}">
      <div class="rp-freq" role="group" aria-label="How often">${FREQS.map(([k, t]) => `<button type="button" data-f="${k}" aria-pressed="${k === f}">${t}</button>`).join('')}</div>
      <div class="rp-days" role="group" aria-label="Days of the week">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button type="button" data-day="${d}" aria-pressed="${days.includes(d)}" title="${FULL[d][0].toUpperCase() + FULL[d].slice(1)}">${DAY_NAMES[d].slice(0, 2)}</button>`).join('')}</div>
      <label class="rp-month">On the <select class="dl-in" name="dom">${[...Array(31)].map((_, i) => `<option value="${i + 1}"${i + 1 === dom ? ' selected' : ''}>${ord(i + 1)}</option>`).join('')}</select> of every month</label>
      <div class="rp-custom"><span>Every</span><input class="dl-in" name="every" type="number" min="1" max="99" value="${every}" aria-label="How many"><select class="dl-in" name="unit" aria-label="Days, weeks or months">${['day', 'week', 'month'].map(u => `<option value="${u}"${u === unit ? ' selected' : ''}>${u}s</option>`).join('')}</select><span>starting</span><input class="dl-in" name="start" type="date" value="${start}" aria-label="Starting"></div>
      <small class="rp-note" data-note></small>
    </div>`;
  }
  function syncSched(el) {
    const f = el.dataset.freq;
    el.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === f)));
    el.querySelector('.rp-days').hidden = f !== 'days';
    el.querySelector('.rp-month').hidden = f !== 'monthly';
    el.querySelector('.rp-custom').hidden = f !== 'custom';
    const n = +el.querySelector('[name=every]').value || 0;
    el.querySelectorAll('[name=unit] option').forEach(o => { o.textContent = n === 1 ? o.value : o.value + 's'; });
    const dom = +el.querySelector('[name=dom]').value, sd = el.querySelector('[name=start]').value;
    let note = '';
    if (f === 'monthly' && dom > 28) note = `In months without a ${ord(dom)}, it shows up on the last day of the month.`;
    if (f === 'custom' && n >= 1 && sd) note = 'Repeats ' + intervalText({ every: n, unit: el.querySelector('[name=unit]').value, start: sd }) + '.';
    el.querySelector('[data-note]').textContent = note;
  }
  // Read the picker: returns the schedule fields, or { error }
  function readSched(el) {
    const f = el.dataset.freq;
    if (f === 'daily') return { days: [0, 1, 2, 3, 4, 5, 6] };
    if (f === 'weekdays') return { days: [1, 2, 3, 4, 5] };
    if (f === 'monthly') return { monthly: +el.querySelector('[name=dom]').value };
    if (f === 'custom') {
      const n = Math.round(+el.querySelector('[name=every]').value), start = el.querySelector('[name=start]').value;
      if (!(n >= 1 && n <= 99)) return { error: 'Enter a number from 1 to 99.' };
      if (!start) return { error: 'Pick a start date.' };
      return { every: n, unit: el.querySelector('[name=unit]').value, start };
    }
    const days = [...el.querySelectorAll('[data-day][aria-pressed="true"]')].map(b => +b.dataset.day).sort();
    return days.length ? { days } : { error: 'Pick at least one day.' };
  }
  function setSchedule(r, sc) { delete r.days; delete r.monthly; delete r.every; delete r.unit; delete r.start; Object.assign(r, sc); }
  // Clicks and changes inside any picker (task editor or Repeats panel)
  document.addEventListener('click', e => {
    const el = e.target.closest('.sched'); if (!el) return;
    const fb = e.target.closest('[data-f]'), db = e.target.closest('[data-day]');
    if (fb) { el.dataset.freq = fb.dataset.f; syncSched(el); }
    if (db) db.setAttribute('aria-pressed', String(db.getAttribute('aria-pressed') !== 'true'));
  });
  ['change', 'input'].forEach(ev => document.addEventListener(ev, e => { const el = e.target.closest && e.target.closest('.sched'); if (el) syncSched(el); }));
  function ruleEditor(r) {
    return `<form class="rp-edit" data-rpedit="${r.id}">
      <input class="dl-in" name="text" value="${esc(r.text)}" aria-label="Task" required>
      ${schedHtml(r)}
      <div class="dl-edit-btns"><button class="btn sec" type="button" data-rpcancel>Cancel</button><button class="btn" type="submit">Save</button></div>
    </form>`;
  }
  function renderRepeats() {
    const rs = HB.state.recurring || [], b = $('#repeatsBtn'), p = $('#repeatsPanel');
    // Don't redraw over an edit in progress
    if (editingRule && p.contains(document.activeElement) && document.activeElement.closest('.rp-edit')) return;
    b.hidden = !rs.length; b.textContent = rs.length ? `Repeats (${rs.length})` : 'Repeats';
    if (!rs.length) { p.hidden = true; b.setAttribute('aria-expanded', 'false'); }
    p.innerHTML = `<div class="rp-h">Repeating tasks <small>Added to Today on their days. Click the pencil to change how often.</small></div>` + rs.map(r => r.id === editingRule ? ruleEditor(r)
      : `<div class="rp-row"><span>${repeatIcon} ${esc(r.text)}</span><small>${esc(ruleText(r))}</small><button class="del edit" data-rpedit-btn="${r.id}" aria-label="Edit ${esc(r.text)}" title="Edit">${pencil}</button><button class="del" data-unrep="${r.id}" aria-label="Stop repeating ${esc(r.text)}" title="Stop repeating">&times;</button></div>`).join('');
    const sc = p.querySelector('.sched'); if (sc) syncSched(sc);
  }
  function openRuleEditor(id) {
    editingRule = id; const p = $('#repeatsPanel'); p.hidden = false; $('#repeatsBtn').setAttribute('aria-expanded', 'true');
    renderRepeats(); const i = p.querySelector('.rp-edit [name=text]'); if (i) { i.focus(); i.select(); }
  }
  HB.editRepeat = openRuleEditor;
  $('#repeatsBtn').onclick = () => { const p = $('#repeatsPanel'); p.hidden = !p.hidden; if (p.hidden) { editingRule = null; renderRepeats(); } $('#repeatsBtn').setAttribute('aria-expanded', String(!p.hidden)); };
  $('#repeatsPanel').addEventListener('click', e => {
    if (e.target.closest('.rp-edit')) { if (e.target.closest('[data-rpcancel]')) { editingRule = null; renderRepeats(); } return; }
    const ed = e.target.closest('[data-rpedit-btn]'); if (ed) { openRuleEditor(ed.dataset.rpeditBtn); return; }
    const b = e.target.closest('[data-unrep]'); if (!b) return;
    const r = (HB.state.recurring || []).find(x => x.id === b.dataset.unrep);
    const ri = HB.state.recurring.indexOf(r), linked = HB.state.tasks.filter(t => t.rec === b.dataset.unrep);
    HB.state.recurring = HB.state.recurring.filter(x => x.id !== b.dataset.unrep);
    linked.forEach(t => { delete t.rec; });
    HB.commit();
    if (r) HB.undoable(`Stopped repeating "${r.text}"`, () => { HB.state.recurring.splice(Math.max(0, ri), 0, r); linked.forEach(t => { t.rec = r.id; }); HB.commit(); });
  });
  $('#repeatsPanel').addEventListener('keydown', e => { if (e.key === 'Escape' && editingRule) { editingRule = null; renderRepeats(); } });
  $('#repeatsPanel').addEventListener('submit', e => {
    const f = e.target.closest('.rp-edit'); if (!f) return;
    e.preventDefault();
    const r = (HB.state.recurring || []).find(x => x.id === f.dataset.rpedit); if (!r) return;
    const text = f.querySelector('[name=text]').value.trim(), sc = readSched(f.querySelector('.sched'));
    if (!text) return;
    if (sc.error) { f.querySelector('[data-note]').textContent = sc.error; return; }
    const oldText = r.text;
    r.text = text;
    setSchedule(r, sc);
    // Rename the open copy on today's list too
    HB.state.tasks.forEach(t => { if (t.rec === r.id && !t.done && t.text === oldText) t.text = text; });
    if (r.last !== localISO()) addTodayIfDue(r, false);
    editingRule = null; HB.commit(); renderRepeats();
    HB.toast(`"${r.text}" now repeats ${ruleText(r)}`);
  });
  // The repeat icon on a task opens that task's editor
  $('#tasks').addEventListener('click', e => { const b = e.target.closest('[data-rpopen]'); if (b) { e.stopPropagation(); const li = b.closest('.task'); li && startEdit(li.dataset.id); } });
  // Editing a task: its name, and whether it repeats (and how often)
  const ruleFor = x => x.rec && (HB.state.recurring || []).find(r => r.id === x.rec);
  function taskEditor(x) {
    const r = ruleFor(x), on = !!r;
    return `<li class="task task-edit" data-id="${x.id}"><form class="task-form" data-tedit="${x.id}" data-rep="${on ? 'yes' : 'no'}">
      <input class="dl-in" name="text" value="${esc(x.text)}" aria-label="Task" required>
      ${priSegHtml(lvlOf(x) ? lvlOf(x).id : '')}
      <div class="te-rep"><span>Is this a repeating task?</span><div class="seg" role="group" aria-label="Repeating task"><button type="button" data-rep="no" aria-pressed="${!on}">No</button><button type="button" data-rep="yes" aria-pressed="${on}">Yes</button></div></div>
      <div class="te-sched"${on ? '' : ' hidden'}><span class="te-lbl">How often?</span>${schedHtml(r)}</div>
      <textarea class="dl-notes-in" name="note" rows="3" aria-label="Notes" placeholder="Notes (optional). Start a line with - [ ] for a checklist.">${esc(x.note || '')}</textarea>
      <div class="dl-edit-btns"><button class="btn sec" type="button" data-tcancel>Cancel</button><button class="btn" type="submit">Save</button></div>
    </form></li>`;
  }
  // The Priority row: used in the task editor and under the "Add a task" box
  function priSegHtml(cur, extra = '') {
    if (!levels().length) return '';
    return `<div class="te-rep te-pri${extra}" data-pri="${esc(cur)}"><span>Priority</span><div class="seg" role="group" aria-label="Priority"><button type="button" data-pri="" aria-pressed="${!cur}">None</button>${levels().map(l => `<button type="button" data-pri="${esc(l.id)}" aria-pressed="${l.id === cur}"><i class="pri-dot" style="--pc:${lvlColor(l)}"></i>${esc(l.name)}</button>`).join('')}</div></div>`;
  }
  function startEdit(id) {
    editingTask = id; renderTasks(true);
    const sc = $('#tasks .task-edit .sched'); if (sc) syncSched(sc);
    const i = $('#tasks [name=text]'); if (i) { i.focus(); i.select(); }
  }
  function renderTasks(force) {
    if (tdrag && tdrag.active) return;
    // Don't wipe out an edit in progress when something else on the page updates
    if (!force && editingTask && document.activeElement && document.activeElement.closest && document.activeElement.closest('.task-edit')) return;
    const t = HB.state.tasks, done = t.filter(x => x.done).length;
    const pct = t.length ? done / t.length : 0, C = 2 * Math.PI * 8;
    $('#progress').innerHTML = t.length ? `<svg class="ring" viewBox="0 0 22 22"><circle cx="11" cy="11" r="8" style="stroke:var(--surface-2)"/><circle cx="11" cy="11" r="8" style="stroke:var(--good);stroke-dasharray:${C};stroke-dashoffset:${C * (1 - pct)};transform:rotate(-90deg);transform-origin:center;transition:stroke-dashoffset .4s" stroke-linecap="round"/></svg><span class="mono">${done}/${t.length}</span>` : '';
    const open = t.filter(x => !x.done).map((x, i) => [x, i]).sort((a, b) => priOf(b[0]) - priOf(a[0]) || a[1] - b[1]).map(a => a[0]);
    const sorted = [...open, ...t.filter(x => x.done)];
    $('#tasks').innerHTML = sorted.length ? sorted.map(x => x.id === editingTask
      ? taskEditor(x)
      : `<li class="task${x.done ? ' done' : ''}" data-id="${x.id}" data-pri="${lvlOf(x) ? esc(lvlOf(x).id) : ''}">
        ${x.done ? '<span class="grip off"></span>' : `<span class="grip" title="Drag to reorder" aria-hidden="true">${grip}</span>`}
        ${(l => `<button class="check${l ? ' pc' : ''}" data-toggle="${x.id}" aria-label="${x.done ? 'Mark not done' : 'Mark done'}${l ? ` (priority: ${esc(l.name)})` : ''}"${l ? ` title="Priority: ${esc(l.name)}" style="--pc:${lvlColor(l)}"` : ''}>${checkSvg}</button>`)(lvlOf(x))}
        <span class="txt">${esc(x.text)}${tagsHtml(x)}</span>
        <button class="del edit" data-tedit-btn="${x.id}" aria-label="Edit task" title="Edit">${pencil}</button>
        <button class="del" data-del="${x.id}" aria-label="Delete task">&times;</button>${x.note && x.showNotes ? `<div class="dl-notes t-notes">${notesHtml({ id: x.id, notes: x.note }, 'data-tck')}</div>` : ''}</li>`).join('')
      : `<li class="empty">Nothing on your list. Add the first thing you want to get done today.</li>`;
    $('#clearDone').hidden = !done;
  }
  /* Priority for a new task: the same Priority row as the editor shows under the "Add a task" box
     while there's text in it. The pick applies to the task being added, then resets to None. */
  let newPri = '';
  function drawNewPri() {
    const row = $('#taskPriRow'); if (!row) return;
    if (newPri && !levels().some(l => l.id === newPri)) newPri = '';
    const show = !!levels().length && !!$('#taskInput').value.trim();
    if (row.hidden === show) row.hidden = !show;
    const html = show ? priSegHtml(newPri, ' new-pri') : '';
    if (row.innerHTML !== html) row.innerHTML = html;
  }
  HB.setNewPri = id => { newPri = id || ''; drawNewPri(); };
  HB.onChange(drawNewPri); drawNewPri();
  $('#taskInput').addEventListener('input', drawNewPri);
  $('#taskPriRow').addEventListener('mousedown', e => e.preventDefault());   // keep typing focus in the box
  $('#taskPriRow').addEventListener('click', e => {
    const b = e.target.closest('button[data-pri]'); if (!b) return;
    newPri = b.dataset.pri; drawNewPri(); $('#taskInput').focus();
  });
  $('#taskForm').addEventListener('submit', e => {
    e.preventDefault(); const v = $('#taskInput').value.trim(); if (!v) return;
    $('#taskInput').value = '';
    const msg = HB.addTask(v, newPri);
    newPri = ''; drawNewPri();
    if (HB.parseRepeat(v)) HB.toast(msg, 4000);
    const first = document.querySelector('.task'); first && first.classList.add('pop');
  });
  $('#tasks').addEventListener('click', e => {
    const tg = e.target.closest('[data-toggle]'), dl = e.target.closest('[data-del]'), ed = e.target.closest('[data-tedit-btn]');
    if (tg) {
      const t = HB.state.tasks.find(x => x.id === tg.dataset.toggle); t.done = !t.done;
      tg.closest('.task').classList.toggle('done', t.done);
      HB.saveQuietly();             // saved right away, in case you close the app or a sync comes in
      setTimeout(HB.commit, 380);   // let the check animation play before the list re-sorts
    }
    if (dl) {
      const i = HB.state.tasks.findIndex(x => x.id === dl.dataset.del);
      if (i >= 0) { const [t] = HB.state.tasks.splice(i, 1); HB.commit(); HB.undoable(`Deleted "${t.text}"`, () => { HB.state.tasks.splice(Math.min(i, HB.state.tasks.length), 0, t); HB.commit(); }); }
    }
    if (ed) startEdit(ed.dataset.teditBtn);
    const tn = e.target.closest('[data-tnotes]');
    if (tn) { const t = HB.state.tasks.find(x => x.id === tn.dataset.tnotes); if (t) { t.showNotes = !t.showNotes; HB.commit(); } }
    const pb = e.target.closest('.te-pri [data-pri]');
    if (pb) {
      const g = pb.closest('.te-pri'); g.dataset.pri = pb.dataset.pri;
      g.querySelectorAll('[data-pri]').forEach(b => b.setAttribute('aria-pressed', String(b === pb)));
    }
    const rb = e.target.closest('.te-rep [data-rep]');
    if (rb) {
      const f = rb.closest('form'); f.dataset.rep = rb.dataset.rep;
      f.querySelectorAll('.te-rep [data-rep]').forEach(b => b.setAttribute('aria-pressed', String(b === rb)));
      f.querySelector('.te-sched').hidden = rb.dataset.rep !== 'yes';
    }
    if (e.target.closest('[data-tcancel]')) { editingTask = null; renderTasks(true); }
  });
  // Tick checklist items in a task's notes
  $('#tasks').addEventListener('change', e => {
    const c = e.target.closest('[data-tck]'); if (!c) return;
    const [id, i] = c.dataset.tck.split(':'), t = HB.state.tasks.find(x => x.id === id); if (!t || !t.note) return;
    const lines = t.note.split('\n'); if (lines[+i] == null) return;
    lines[+i] = lines[+i].replace(/\[( |x|X)\]/, c.checked ? '[x]' : '[ ]');
    t.note = lines.join('\n'); HB.commit();
  });
  // Double-click a task's words to edit it
  $('#tasks').addEventListener('dblclick', e => { const li = e.target.closest('.task:not(.task-edit)'); if (li && e.target.closest('.txt')) { const b = li.querySelector('[data-tedit-btn]'); b && b.click(); } });
  $('#tasks').addEventListener('submit', e => {
    const f = e.target.closest('[data-tedit]'); if (!f) return;
    e.preventDefault();
    const v = f.querySelector('[name=text]').value.trim(), t = HB.state.tasks.find(x => x.id === f.dataset.tedit);
    if (!t || !v) return;
    const r = ruleFor(t); let msg = '';
    if (f.dataset.rep === 'yes') {
      const sc = readSched(f.querySelector('.sched'));
      if (sc.error) { f.querySelector('[data-note]').textContent = sc.error; return; }
      if (r) {
        const before = ruleText(r); r.text = v; setSchedule(r, sc);
        if (ruleText(r) !== before) msg = `"${v}" now repeats ${ruleText(r)}`;
      } else {
        // This task becomes today's copy of a new repeating task
        const nr = Object.assign({ id: uid(), text: v, last: localISO() }, sc);
        if (!Array.isArray(HB.state.recurring)) HB.state.recurring = [];
        HB.state.recurring.push(nr); t.rec = nr.id;
        msg = `"${v}" repeats ${ruleText(nr)}`;
      }
    } else if (r) {
      HB.state.recurring = HB.state.recurring.filter(x => x.id !== r.id);
      HB.state.tasks.forEach(x => { if (x.rec === r.id) delete x.rec; });
      msg = `"${v}" won't repeat anymore`;
    }
    t.text = v;
    // Notes (a repeating task keeps them for every day's copy)
    const nt = (f.querySelector('[name=note]') || {}).value || '', nv = nt.replace(/\s+$/, '');
    if (nv) { if (nv !== t.note) t.showNotes = true; t.note = nv; } else { delete t.note; delete t.showNotes; }
    const pg = f.querySelector('.te-pri'), cur = lvlOf(t) ? lvlOf(t).id : '', np = pg ? pg.dataset.pri : cur;
    if (np !== cur) { if (np) t.pri = np; else delete t.pri; placeByPri(t); }
    const rr = ruleFor(t); if (rr) { if (np) rr.pri = np; else delete rr.pri; if (nv) rr.note = nv; else delete rr.note; }
    editingTask = null; HB.commit(); renderTasks(true);
    if (msg) HB.toast(msg);
  });
  $('#tasks').addEventListener('keydown', e => {
    if (e.key === 'Escape' && editingTask) { editingTask = null; renderTasks(true); return; }
    // Keyboard reorder: focus a task's checkbox and press Alt + ↑ / ↓
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const li = e.target.closest('.task:not(.done):not(.task-edit)'); if (!li) return;
      e.preventDefault();
      const lis = openLis(), ids = lis.map(o => o.dataset.id), i = ids.indexOf(li.dataset.id), j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j < 0 || j >= ids.length || lis[j].dataset.pri !== li.dataset.pri) return;
      [ids[i], ids[j]] = [ids[j], ids[i]]; applyOrder(ids); HB.commit();
      const b = document.querySelector(`#tasks [data-toggle="${li.dataset.id}"]`); b && b.focus();
    }
  });
  $('#clearDone').onclick = () => {
    const before = HB.state.tasks.slice(), n = before.filter(x => x.done).length;
    HB.state.tasks = HB.state.tasks.filter(x => !x.done); HB.commit();
    HB.undoable(`Cleared ${n} completed task${n === 1 ? '' : 's'}`, () => { const ids = new Set(HB.state.tasks.map(x => x.id)); HB.state.tasks = [...HB.state.tasks, ...before.filter(x => x.done && !ids.has(x.id))]; HB.commit(); });
  };

  /* Drag the dotted handle to reorder unfinished tasks. Finished tasks stay at the bottom. */
  function applyOrder(ids) {
    const byId = new Map(HB.state.tasks.map(x => [x.id, x]));
    HB.state.tasks = [...ids.map(id => byId.get(id)), ...HB.state.tasks.filter(x => x.done)];
  }
  const openLis = () => [...document.querySelectorAll('#tasks .task:not(.done):not(.task-edit)')];
  function flipList(mutate, skip) {
    const before = new Map(openLis().map(li => [li, li.getBoundingClientRect().top]));
    mutate();
    openLis().forEach(li => {
      if (li === skip) return;
      const dy = before.get(li) - li.getBoundingClientRect().top; if (!dy) return;
      li.style.transition = 'none'; li.style.transform = `translateY(${dy}px)`;
      li.offsetWidth; li.style.transition = 'transform .2s cubic-bezier(.2,.8,.2,1)'; li.style.transform = '';
    });
  }
  $('#tasks').addEventListener('pointerdown', e => {
    const g = e.target.closest('.grip:not(.off)'); if (!g || e.button > 0) return;
    const li = g.closest('.task'); e.preventDefault();
    tdrag = { li, sy: e.clientY, gy: e.clientY - li.getBoundingClientRect().top, active: false };
    li.setPointerCapture(e.pointerId);
  });
  $('#tasks').addEventListener('pointermove', e => {
    if (!tdrag) return;
    if (!tdrag.active) { if (Math.abs(e.clientY - tdrag.sy) < 4) return; tdrag.active = true; tdrag.li.classList.add('tdragging'); }
    const li = tdrag.li, list = $('#tasks'), top = list.getBoundingClientRect().top, py = e.clientY - top;
    // Compare against each task's resting spot so items never swap back and forth
    const over = openLis().find(o => o !== li && o.dataset.pri === li.dataset.pri && py >= o.offsetTop && py <= o.offsetTop + o.offsetHeight);
    if (over) { const all = openLis(), from = all.indexOf(li), to = all.indexOf(over); flipList(() => list.insertBefore(li, from < to ? over.nextSibling : over), li); }
    li.style.transform = `translateY(${py - tdrag.gy - li.offsetTop}px)`;
  });
  function endTaskDrag() {
    if (!tdrag) return;
    const d = tdrag; tdrag = null; if (!d.active) return;
    d.li.classList.remove('tdragging'); d.li.style.transition = 'transform .2s cubic-bezier(.2,.8,.2,1)'; d.li.style.transform = '';
    setTimeout(() => { d.li.style.transition = ''; }, 220);
    applyOrder(openLis().map(li => li.dataset.id)); HB.saveQuietly();
  }
  $('#tasks').addEventListener('pointerup', endTaskDrag);
  $('#tasks').addEventListener('pointercancel', endTaskDrag);

  /* Coming up */
  // When something is due, for sorting: its time if it has one, otherwise the end of that day
  HB.dueAt = x => {
    if (x.ts) return x.ts;
    const d = parseD(x.date), m = /^(\d{1,2}):(\d{2})/.exec(x.time || '');
    if (m) d.setHours(+m[1], +m[2]); else d.setHours(23, 59, 59);
    return d.getTime();
  };
  function dueLabel(n) {
    if (n < 0) return ['Overdue', 'bad'];
    if (n === 0) return ['Today', 'bad'];
    if (n === 1) return ['Tomorrow', 'warn'];
    if (n <= 3) return [`In ${n} days`, 'warn'];
    if (n <= 14) return [`In ${n} days`, ''];
    return [`In ${Math.round(n / 7)} weeks`, 'good'];
  }
  const noteIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>';
  const CHECK = /^\s*[-*]\s*\[( |x|X)\]\s?(.*)$/, BULLET = /^\s*[-*•]\s+(.*)$/;
  function checklistCount(notes) {
    const items = (notes || '').split('\n').map(l => CHECK.exec(l)).filter(Boolean);
    return items.length ? { done: items.filter(m => m[1] !== ' ').length, total: items.length } : null;
  }
  // Notes: plain lines, "- " bullets, and "- [ ]" checklist items you can tick right here
  function notesHtml(x, attr = 'data-ck') {
    let html = '', list = '';
    const flush = () => { if (list) { html += `<ul>${list}</ul>`; list = ''; } };
    (x.notes || '').split('\n').forEach((line, i) => {
      const c = CHECK.exec(line), b = !c && BULLET.exec(line);
      if (c) list += `<li class="ck${c[1] !== ' ' ? ' done' : ''}"><label><input type="checkbox" ${attr}="${x.id}:${i}"${c[1] !== ' ' ? ' checked' : ''}> <span>${esc(c[2])}</span></label></li>`;
      else if (b) list += `<li>${esc(b[1])}</li>`;
      else { flush(); html += line.trim() ? `<p>${esc(line)}</p>` : '<p class="gap"></p>'; }
    });
    flush();
    return html;
  }
  // The Calendar shows the same notes for its events and deadlines
  HB.notesHtml = notesHtml; HB.checklistCount = checklistCount; HB.noteIcon = noteIcon;
  /* Coming up: the events you've switched on with "Show in Coming up" (see js/events.js),
     plus Canvas assignments when Settings → Canvas says to show them here. */
  const eyeOff = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5 0 9 5 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6C4.3 8.1 2.7 10.4 2 12c1 2 5 7 10 7 1.8 0 3.4-.6 4.8-1.4"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  const checkBtn = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4.5 4.5L19 7"/></svg>';
  const pen13 = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
  // Things that just happen (not deadlines) never say "Overdue"
  function soonLabel(n, due) {
    if (due) return dueLabel(n);
    if (n <= 0) return ['Today', 'warn'];
    if (n === 1) return ['Tomorrow', 'warn'];
    if (n <= 14) return [`In ${n} days`, ''];
    if (n < 60) return [`In ${Math.round(n / 7)} weeks`, 'good'];
    return [`In ${Math.round(n / 30.4)} months`, 'good'];
  }
  const tile = iso => { const dt = parseD(iso); return `<div class="date-tile"><i>${dt.toLocaleDateString(undefined, { month: 'short' })}</i><b>${dt.getDate()}</b></div>`; };
  function evRow({ ev: x, occ }) {
    const due = HB.isDue(x), [lab, cls] = soonLabel(daysUntil(occ), due), dt = parseD(occ);
    const notes = x.note || '', cc = checklistCount(notes), open = !!(x.showNotes && notes);
    const noteTag = notes ? ` · <button type="button" class="nt" data-notes="${x.id}" aria-expanded="${open}" title="${open ? 'Hide notes' : 'Show notes'}">${noteIcon}${cc ? `${cc.done}/${cc.total}` : 'Notes'}<svg class="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>` : '';
    // A colored label for every type except plain "Event"
    const t = HB.eventType(x), type = t.id === 'event' ? '' : `<span class="ev-type" style="--th:${t.hue == null ? 222 : t.hue}">${esc(t.label)}</span>`;
    const when = dt.toLocaleDateString(undefined, { weekday: 'long' }) + (x.start ? ' · ' + HB.fmtTime(x.start) + (x.end ? '–' + HB.fmtTime(x.end) : '') : '');
    const bits = [x.tag, x.where].filter(Boolean).map(esc).join(' · ');
    return `<div class="dl-item${open ? ' open' : ''}${due ? '' : ' ev'}"><div class="row" data-row="${x.id}" data-occ="${occ}">${tile(occ)}
        <div class="meta"><div>${esc(x.title)}</div><small>${type}${bits ? bits + ' · ' : ''}${esc(when)}${x.repeat ? ` · <span title="${esc(HB.eventRepText(x))}">${repeatIcon}</span>` : ''}${noteTag}</small></div>
        <span class="pill ${cls}">${lab}</span>
        ${due ? `<button class="del cvdone" data-evdone="${x.id}|${occ}" aria-label="Mark ${esc(x.title)} done" title="Mark done">${checkBtn}</button>` : ''}
        <button class="del edit" data-evedit="${x.id}" data-occ="${occ}" aria-label="Edit ${esc(x.title)}" title="Edit">${pen13}</button>
        <button class="del unwatch" data-unwatch="${x.id}" aria-label="Remove ${esc(x.title)} from Coming up" title="Remove from Coming up (stays on your calendar)">${eyeOff}</button></div>
        ${open ? `<div class="dl-notes">${notesHtml({ id: x.id, notes })}</div>` : ''}</div>`;
  }
  function cvRow(x) {
    const [lab, cls] = dueLabel(daysUntil(x.date)), dt = parseD(x.date);
    return `<div class="dl-item cv"><div class="row">${tile(x.date)}
      <div class="meta"><div><a class="cv-link" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a></div><small><span class="cv-tag">Canvas</span>${x.course ? esc(x.course) + ' · ' : ''}${dt.toLocaleDateString(undefined, { weekday: 'long' })}${x.time ? ' · ' + esc(x.time) : ''}</small></div>
      <span class="pill ${cls}">${lab}</span>
      <button class="del cvdone" data-cvdone="${esc(x.uid)}" aria-label="Mark ${esc(x.title)} done" title="Mark done">${checkBtn}</button></div></div>`;
  }
  function renderDeadlines() {
    const cv = HB.canvasDeadlines ? HB.canvasDeadlines() : [];
    const items = HB.watched().map(w => ({ w, at: w.at })).concat(cv.map(c => ({ c, at: HB.dueAt(c) }))).sort((a, b) => a.at - b.at);
    $('#deadlines').innerHTML = items.length ? items.map(i => i.c ? cvRow(i.c) : evRow(i.w)).join('')
      : `<div class="empty">Nothing here yet. Use <b>+ Add</b> for a deadline, exam or event, or <b>Watch</b> to pick something from your calendar.</div>`;
    if (picking) renderPick();
  }

  /* "Watch": pick events from your calendar to show here */
  let picking = false;
  function renderPick() {
    const q = ($('#dlPickQ') && $('#dlPickQ').value || '').trim().toLowerCase();
    const all = HB.unwatched(), list = all.filter(i => !q || (i.ev.title + ' ' + (i.ev.tag || '') + ' ' + HB.eventType(i.ev).label).toLowerCase().includes(q)).slice(0, 40);
    $('#dlPickList').innerHTML = list.length ? list.map(({ ev: x, occ }) => {
      const dt = parseD(occ), n = daysUntil(occ);
      return `<li><span class="dp-t"><b>${esc(x.title)}</b><small>${esc(HB.eventType(x).label)} · ${dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: dt.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined })}${n > 1 ? ` · in ${n} days` : n === 1 ? ' · tomorrow' : n === 0 ? ' · today' : ''}</small></span><button type="button" class="btn sec" data-watch="${x.id}">Watch</button></li>`;
    }).join('') : `<li class="dp-none">${all.length ? 'Nothing matches.' : 'Everything on your calendar is already here. Add new things with + Add, or with + Event on the Calendar.'}</li>`;
  }
  function setPicking(on) {
    picking = on; $('#dlPick').hidden = !on; $('#watchDl').setAttribute('aria-expanded', String(on)); $('#watchDl').textContent = on ? 'Done' : 'Watch';
    if (on) { $('#dlPickQ').value = ''; renderPick(); $('#dlPickQ').focus(); }
  }
  $('#watchDl').onclick = () => setPicking(!picking);
  $('#dlPickQ').addEventListener('input', renderPick);
  $('#dlPickQ').addEventListener('keydown', e => { if (e.key === 'Escape') setPicking(false); });
  $('#dlPickList').addEventListener('click', e => { const b = e.target.closest('[data-watch]'); if (b) HB.eventWatch(b.dataset.watch, true); });

  // + Add: a new event (pick Deadline, Exam… in the window) that shows here
  $('#toggleDl').onclick = () => HB.openEventEditor({ type: 'event', date: '', watch: true });
  const editFrom = el => { const x = HB.events().find(y => y.id === el.dataset.evedit); if (x) HB.openEventEditor(Object.assign({}, x, { occ: el.dataset.occ || '' })); };
  $('#deadlines').addEventListener('click', e => {
    const cvd = e.target.closest('[data-cvdone]'); if (cvd) { HB.canvasMarkDone(cvd.dataset.cvdone); return; }
    const dd = e.target.closest('[data-evdone]'); if (dd) { const [id, occ] = dd.dataset.evdone.split('|'); HB.eventDone(id, occ, true); return; }
    const ed = e.target.closest('[data-evedit]'); if (ed) { editFrom(ed); return; }
    const uw = e.target.closest('[data-unwatch]'); if (uw) { HB.eventWatch(uw.dataset.unwatch, false); return; }
    // The notes button under an item shows or hides its notes (remembered for each item)
    const nb = e.target.closest('[data-notes]');
    if (nb) { const x = HB.events().find(d => d.id === nb.dataset.notes); if (x) { x.showNotes = !x.showNotes; HB.commit(); } }
  });
  // Tick checklist items right from the list
  $('#deadlines').addEventListener('change', e => {
    const c = e.target.closest('[data-ck]'); if (!c) return;
    const [id, i] = c.dataset.ck.split(':'), x = HB.events().find(d => d.id === id); if (!x || !x.note) return;
    const lines = x.note.split('\n'); if (lines[+i] == null) return;
    lines[+i] = lines[+i].replace(/\[( |x|X)\]/, c.checked ? '[x]' : '[ ]');
    x.note = lines.join('\n'); HB.commit();
  });
  // Double-click an item to edit it too
  $('#deadlines').addEventListener('dblclick', e => {
    if (e.target.closest('.dl-notes, [data-notes], button, a')) return;
    const r = e.target.closest('.row'), b = r && r.querySelector('[data-evedit]'); if (b) editFrom(b);
  });

  /* Summary line */
  function renderSummary() {
    const left = HB.state.tasks.filter(t => !t.done).length;
    const cv = HB.canvasSoon ? HB.canvasSoon() : { week: 0, over: 0 };   // Canvas assignments count too
    // Deadlines you're watching in Coming up
    const w = HB.watched ? HB.watched().filter(i => HB.isDue(i.ev)) : [];
    const week = w.filter(i => { const n = daysUntil(i.occ); return n >= 0 && n <= 7; }).length + cv.week;
    const over = w.filter(i => daysUntil(i.occ) < 0).length + cv.over;
    const bits = [left ? `${left} task${left > 1 ? 's' : ''} left today` : (HB.state.tasks.length ? 'Every task is done' : 'A clear list today')];
    if (week) bits.push(`${week} deadline${week > 1 ? 's' : ''} this week`);
    if (over) bits.push(`${over} overdue`);
    $('#summary').textContent = bits.join(' · ') + '.';
  }

  HB.onChange(() => { renderTasks(); renderRepeats(); renderDeadlines(); renderSummary(); });
  setInterval(() => { renderDeadlines(); renderSummary(); }, 10 * 60 * 1000);   // keep "Tomorrow"/"Today" labels current
})();
