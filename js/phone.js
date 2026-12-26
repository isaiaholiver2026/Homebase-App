/* Touch-screen details that styles alone can't fix. Nothing here runs on a computer with a mouse.
   - The keyboard covers the bottom of the screen without resizing the page, so windows that sit
     at the bottom (add/edit event, Settings) are lifted above it and the box you're typing in is
     scrolled into view.
   - iPhones draw an empty date or time box with nothing in it, so those get a short hint. */
(function () {
  if (!matchMedia('(hover:none)').matches) return;
  const root = document.documentElement, vv = window.visualViewport;

  if (vv) {
    // The full height that fixed windows are placed in (the keyboard doesn't change this one)
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
    const fit = () => {
      const hidden = Math.round(probe.getBoundingClientRect().height - vv.height - vv.offsetTop), up = vv.scale < 1.05 && probe.getBoundingClientRect().height - vv.height > 120;
      root.classList.toggle('kb', up);
      if (!up) return;
      root.style.setProperty('--kb', Math.max(0, hidden) + 'px');
      root.style.setProperty('--vvh', Math.round(vv.height) + 'px');
      root.style.setProperty('--vvt', Math.round(vv.offsetTop) + 'px');
      show();
    };
    const show = () => { const a = document.activeElement; if (a && a.closest('.evm-b,.drawer-b') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) a.scrollIntoView({ block: 'center' }); };
    vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit);
    document.addEventListener('focusin', () => { if (root.classList.contains('kb')) setTimeout(show, 50); });
  }

  const HINT = { date: 'Pick a date', time: 'Time' };
  const mark = i => { if (!i.dataset.hint) i.dataset.hint = HINT[i.type]; i.classList.toggle('no-val', !i.value); };
  const markAll = n => { if (n.querySelectorAll) n.querySelectorAll('input[type=date],input[type=time]').forEach(mark); };
  markAll(document);
  new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(markAll))).observe(document.body, { childList: true, subtree: true });
  ['input', 'change'].forEach(ev => document.addEventListener(ev, e => { if (/^(date|time)$/.test(e.target.type)) mark(e.target); }));
})();
