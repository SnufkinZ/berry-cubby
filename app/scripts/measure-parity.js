// Measure-parity acceptance on web (docs/design_her_view.md §7): paste into the
// browser console on http://localhost:8081/room/today in a development build.
// It compares every text frame the trial render lays out offscreen with the
// same frame on screen, in blocks.
(async () => {
  const { renderHead, roomHistory } = globalThis.__herView;
  const room = 'today';
  const { version, document: doc } = roomHistory.head(room);
  const r = await renderHead({ room, page: 'main', version, document: doc });
  const dpr = window.devicePixelRatio;
  const B = Math.max(1, Math.floor(3 * dpr + 1e-9)) / dpr;
  const page = document.querySelector('[data-testid="block-page"]').getBoundingClientRect();
  const rows = [];
  for (const t of r.texts) {
    if (t.photo) continue;
    const text = r.labels.get(t.node)?.text;
    // The fill text sits directly in the frame view (TextOverlay); measure labels are aria-hidden.
    const el = [...document.querySelectorAll('[data-testid="block-page"] div[dir], [data-testid="block-page"] div')]
      .find(e => e.childElementCount === 0 && e.textContent === text && !e.closest('[aria-hidden="true"]'));
    const frame = el?.parentElement?.getBoundingClientRect();
    const screen = frame && {
      x: Math.round((frame.left - page.left) / B), y: Math.round((frame.top - page.top) / B),
      w: Math.round(frame.width / B), h: Math.round(frame.height / B),
    };
    const trial = { x: t.x, y: t.y, w: t.w, h: t.h };
    rows.push({ node: t.node, text: text?.slice(0, 30), trial: JSON.stringify(trial), screen: JSON.stringify(screen ?? 'not found'),
      match: !!screen && ['x', 'y', 'w', 'h'].every(k => screen[k] === trial[k]) });
  }
  console.table(rows);
  const ok = rows.filter(r => r.match).length;
  console.log(`measure parity: ${ok}/${rows.length} text frames match; variant`, r.variant, 'problems', r.problems);
  return { ok, total: rows.length };
})();
