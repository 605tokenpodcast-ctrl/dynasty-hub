// Runs in the browser, for layout.mjs and theme.mjs: the text in a box that is too small, or too faint for what's behind it:
// at least 11px, and a contrast of 4.5:1, or 3:1 for large text. Signs, and the dots and thick lines of a chart, need 3:1
// too, and the lines that a chart keeps in the background 1.25:1. The edge of a field needs 2:1
export function faintText(box) {
  document.getAnimations().forEach(move => { try { move.finish(); } catch { /* one that never ends */ } }); // what fades in is there
  const bad = [], name = el => `<${el.tagName.toLowerCase()}${el.id ? ` id="${el.id}"` : ''} class="${String(el.className.baseVal ?? el.className).slice(0, 80)}">`;
  const rgba = c => { const m = c.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (color, behind) => { const a = light(over(rgba(color), behind)), b = light(behind.slice(0, 3)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const backs = new Map(), page = rgba(getComputedStyle(document.body).backgroundColor);
  const back = el => { // the color behind an element, or null where it's a picture or a gradient
    if (!el || el === document.body) return page;
    if (!backs.has(el)) {
      const s = getComputedStyle(el), under = back(el.parentElement);
      backs.set(el, s.backgroundImage !== 'none' && el.tagName !== 'SELECT' ? null : under && over(rgba(s.backgroundColor), under));
    }
    return backs.get(el);
  };
  const solid = el => { let part = 1; for (; el && el !== document.body; el = el.parentElement) part *= getComputedStyle(el).opacity; return part; }; // how much of it isn't see-through
  const faded = (color, part) => { const c = rgba(color); return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3] * part})`; };
  const seen = new Set(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.data.trim(), el = walker.currentNode.parentElement, chart = el.closest('svg');
    if (!/[\p{L}\p{N}]/u.test(text) || el.closest('script, style, option, .sr-only, :disabled') || !el.checkVisibility()) continue;
    const s = getComputedStyle(el), color = faded(chart ? s.fill : s.color, solid(el)), size = parseFloat(s.fontSize), behind = back(chart || el), key = `${color}|${size}|${s.fontWeight}|${behind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (size < 11) bad.push(`has ${size}px text: "${text.slice(0, 40)}" in ${name(el)}`);
    if (!behind) continue;
    const ratio = contrast(color, behind);
    if (ratio < (size >= 24 || (size >= 18.6 && s.fontWeight >= 700) ? 3 : 4.5)) bad.push(`has faint text (${ratio.toFixed(1)}:1): "${text.slice(0, 40)}" in ${name(el)}`);
  }
  // least: the contrast it needs with what's behind it
  const look = (el, what, color, least) => {
    const behind = back(el.closest('svg:not(.icon)') || el.parentElement), key = `${what}|${color}|${behind}`;
    if (!behind || !rgba(color)[3] || seen.has(key)) return;
    seen.add(key);
    if (contrast(color, behind) < least) bad.push(`has ${what} that is hard to see (${contrast(color, behind).toFixed(1)}:1): ${color} in ${name(el.parentElement)}`);
  };
  box.querySelectorAll('svg.icon').forEach(sign => { if (sign.checkVisibility() && !sign.closest(':disabled')) look(sign, 'a sign', faded(getComputedStyle(sign).color, solid(sign)), 3); });
  box.querySelectorAll('svg:not(.icon) :is(circle, path, polyline)').forEach(mark => {
    const { fill, stroke, strokeWidth, fillOpacity, strokeOpacity } = getComputedStyle(mark), part = solid(mark), dot = mark.tagName === 'circle';
    if (!mark.checkVisibility() || !part) return;
    if (dot && fill !== 'none') look(mark, 'a dot in a chart', faded(fill, part * fillOpacity), 3);
    if (!dot && stroke !== 'none') look(mark, 'a line in a chart', faded(stroke, part * strokeOpacity), part * strokeOpacity === 1 && parseFloat(strokeWidth) >= 2 ? 3 : 1.25);
  });
  box.querySelectorAll('.control, .seg').forEach(field => {
    if (!field.checkVisibility()) return;
    look(field, 'an edge of a field', getComputedStyle(field).borderTopColor, 2);
    if (field.placeholder) look(field, `the hint "${field.placeholder}"`, getComputedStyle(field, '::placeholder').color, 4.5);
  });
  return bad;
}
