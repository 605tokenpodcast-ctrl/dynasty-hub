// Runs in the browser, for layout.mjs and theme.mjs: the text in a box that is too small, or too faint for what's behind it:
// at least 11px, and a contrast of 4.5:1, or 3:1 for large text. In a chart, dots need 3:1 too
export function faintText(box) {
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
  const seen = new Set(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode.data.trim(), el = walker.currentNode.parentElement, chart = el.closest('svg');
    if (!/[\p{L}\p{N}]/u.test(text) || el.closest('script, style, option, .sr-only, :disabled') || !el.checkVisibility()) continue;
    const s = getComputedStyle(el), color = chart ? s.fill : s.color, size = parseFloat(s.fontSize), key = `${color}|${size}|${s.fontWeight}|${el.className.baseVal ?? el.className}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (size < 11) bad.push(`has ${size}px text: "${text.slice(0, 40)}" in ${name(el)}`);
    const behind = back(chart || el);
    if (!behind) continue;
    const ratio = contrast(color, behind);
    if (ratio < (size >= 24 || (size >= 18.6 && s.fontWeight >= 700) ? 3 : 4.5)) bad.push(`has faint text (${ratio.toFixed(1)}:1): "${text.slice(0, 40)}" in ${name(el)}`);
  }
  box.querySelectorAll('svg:not(.icon) circle').forEach(dot => {
    const { fill } = getComputedStyle(dot), behind = dot.checkVisibility() && fill !== 'none' && back(dot.closest('svg'));
    if (!behind || seen.has(`dot ${fill}`)) return;
    seen.add(`dot ${fill}`);
    if (contrast(fill, behind) < 3) bad.push(`has a faint dot in a chart (${contrast(fill, behind).toFixed(1)}:1): ${fill}`);
  });
  return bad;
}
