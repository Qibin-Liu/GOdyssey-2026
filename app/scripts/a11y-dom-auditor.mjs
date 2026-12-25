/**
 * Zero-Dependency DOM Accessibility & WCAG 2.2 AA Contrast Auditor
 */

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function parseRgbChannelValue(token) {
  const t = token.trim();
  if (!t) return NaN;
  if (t === 'none') return 0;
  if (t.endsWith('%')) {
    const raw = t.slice(0, -1).trim();
    if (!raw) return NaN;
    const pct = Number(raw);
    return Number.isFinite(pct) ? clampValue((pct / 100) * 255, 0, 255) : NaN;
  }
  const num = Number(t);
  return Number.isFinite(num) ? clampValue(num, 0, 255) : NaN;
}

function parseUnitChannelValue(token) {
  const t = token.trim();
  if (!t) return NaN;
  if (t === 'none') return 0;
  if (t.endsWith('%')) {
    const raw = t.slice(0, -1).trim();
    if (!raw) return NaN;
    const pct = Number(raw);
    return Number.isFinite(pct) ? clampValue((pct / 100) * 255, 0, 255) : NaN;
  }
  const num = Number(t);
  return Number.isFinite(num) ? clampValue(num * 255, 0, 255) : NaN;
}

function parseAlphaValue(token) {
  const t = token.trim();
  if (!t) return NaN;
  if (t === 'none') return 0;
  if (t.endsWith('%')) {
    const raw = t.slice(0, -1).trim();
    if (!raw) return NaN;
    const pct = Number(raw);
    return Number.isFinite(pct) ? clampValue(pct / 100, 0, 1) : NaN;
  }
  const num = Number(t);
  return Number.isFinite(num) ? clampValue(num, 0, 1) : NaN;
}

/**
 * Parses CSS color strings (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(),
 * modern space-separated rgb(r g b / a), color(srgb r g b / a), transparent)
 * into { r, g, b, a } with r,g,b in 0..255 and a in 0..1.
 */
export function parseCssColor(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim().toLowerCase();
  if (!s) return null;

  if (s === 'transparent') {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  if (s === 'black') {
    return { r: 0, g: 0, b: 0, a: 1 };
  }
  if (s === 'white') {
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }

  const rgbMatch = /^rgba?\(\s*(.+?)\s*\)$/.exec(s);
  if (rgbMatch) {
    const inner = rgbMatch[1];
    if (inner.includes(',')) {
      if (inner.includes('/')) return null;
      const parts = inner.split(',');
      if (parts.length !== 3 && parts.length !== 4) return null;
      const r = parseRgbChannelValue(parts[0]);
      const g = parseRgbChannelValue(parts[1]);
      const b = parseRgbChannelValue(parts[2]);
      const a = parts.length === 4 ? parseAlphaValue(parts[3]) : 1;
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }
    const slashParts = inner.split('/');
    if (slashParts.length > 2) return null;
    const channels = slashParts[0].trim().split(/\s+/);
    if (channels.length !== 3) return null;
    const r = parseRgbChannelValue(channels[0]);
    const g = parseRgbChannelValue(channels[1]);
    const b = parseRgbChannelValue(channels[2]);
    let a = 1;
    if (slashParts.length === 2) {
      const alphaToken = slashParts[1].trim();
      if (!alphaToken || /\s/.test(alphaToken)) return null;
      a = parseAlphaValue(alphaToken);
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
    return { r, g, b, a };
  }

  const srgbMatch = /^color\(\s*srgb\s+(.+?)\s*\)$/.exec(s);
  if (srgbMatch) {
    const inner = srgbMatch[1];
    if (inner.includes(',')) return null;
    const slashParts = inner.split('/');
    if (slashParts.length > 2) return null;
    const channels = slashParts[0].trim().split(/\s+/);
    if (channels.length !== 3) return null;
    const r = parseUnitChannelValue(channels[0]);
    const g = parseUnitChannelValue(channels[1]);
    const b = parseUnitChannelValue(channels[2]);
    let a = 1;
    if (slashParts.length === 2) {
      const alphaToken = slashParts[1].trim();
      if (!alphaToken || /\s/.test(alphaToken)) return null;
      a = parseAlphaValue(alphaToken);
    }
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
    return { r, g, b, a };
  }

  return null;
}

function normalizeColorInput(color) {
  if (typeof color === 'string') {
    const parsed = parseCssColor(color);
    if (!parsed) throw new TypeError(`Invalid CSS color: "${color}"`);
    return parsed;
  }
  if (
    color &&
    typeof color === 'object' &&
    typeof color.r === 'number' &&
    typeof color.g === 'number' &&
    typeof color.b === 'number'
  ) {
    return {
      r: color.r,
      g: color.g,
      b: color.b,
      a: typeof color.a === 'number' ? clampValue(color.a, 0, 1) : 1,
    };
  }
  throw new TypeError('Expected CSS color string or { r, g, b, a } color object');
}

/**
 * Alpha-composites fg over opaque or translucent bg (Porter-Duff source-over).
 */
export function compositeOver(fg, bg) {
  const f = normalizeColorInput(fg);
  const b = normalizeColorInput(bg);
  const outA = f.a + b.a * (1 - f.a);
  if (outA === 0) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  return {
    r: (f.r * f.a + b.r * b.a * (1 - f.a)) / outA,
    g: (f.g * f.a + b.g * b.a * (1 - f.a)) / outA,
    b: (f.b * f.a + b.b * b.a * (1 - f.a)) / outA,
    a: outA,
  };
}

/**
 * Exact WCAG 2.x relative luminance with sRGB linearization cutoff 0.04045.
 */
export function relativeLuminance(color) {
  const { r, g, b } = normalizeColorInput(color);
  const linearize = (channel) => {
    const c = clampValue(channel / 255, 0, 1);
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/**
 * WCAG 2.x contrast ratio (L1 + 0.05) / (L2 + 0.05), ranging from 1.0 to 21.0.
 */
export function wcagContrastRatio(fg, bg) {
  const f = normalizeColorInput(fg);
  const b = normalizeColorInput(bg);
  const effectiveFg = f.a < 1 ? compositeOver(f, b) : f;
  const lum1 = relativeLuminance(effectiveFg);
  const lum2 = relativeLuminance(b);
  const l1 = Math.max(lum1, lum2);
  const l2 = Math.min(lum1, lum2);
  return (l1 + 0.05) / (l2 + 0.05);
}

/**
 * WCAG 2.2 large-scale text check: >= 24px OR (>= 18.66px AND weight >= 700).
 */
export function isLargeText(fontSizePx, fontWeightNum = 400) {
  const size = typeof fontSizePx === 'string' ? parseFloat(fontSizePx) : Number(fontSizePx);
  if (!Number.isFinite(size)) return false;

  let weight = 400;
  if (fontWeightNum === 'bold') {
    weight = 700;
  } else if (fontWeightNum === 'normal' || fontWeightNum === undefined || fontWeightNum === null) {
    weight = 400;
  } else {
    const parsed = typeof fontWeightNum === 'string' ? parseFloat(fontWeightNum) : Number(fontWeightNum);
    if (Number.isFinite(parsed)) weight = parsed;
  }

  return size >= 24 || (size >= 18.66 && weight >= 700);
}

/**
 * Self-contained DOM accessibility & effective WCAG contrast auditor.
 * Safe to serialize via .toString() and pass directly to Playwright page.evaluate().
 * ZERO outer closure dependencies!
 */
export function auditDocumentAccessibility(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const doc = opts.document || (typeof document !== 'undefined' ? document : null);
  if (!doc) {
    return {
      ok: true,
      checkedControls: 0,
      checkedTextNodes: 0,
      minContrastRatio: null,
      issues: [],
    };
  }
  const win =
    opts.window ||
    doc.defaultView ||
    (typeof window !== 'undefined' ? window : null);
  const rawGetComputedStyle =
    opts.getComputedStyle ||
    (win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle.bind(win) : null) ||
    (typeof getComputedStyle === 'function' ? getComputedStyle : null);

  // --- Inlined Color & Contrast Helpers (zero outer closure references) ---
  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function parseRgbChan(tok) {
    const t = tok.trim();
    if (!t) return NaN;
    if (t === 'none') return 0;
    if (t.endsWith('%')) {
      const raw = t.slice(0, -1).trim();
      if (!raw) return NaN;
      const pct = Number(raw);
      return Number.isFinite(pct) ? clamp((pct / 100) * 255, 0, 255) : NaN;
    }
    const n = Number(t);
    return Number.isFinite(n) ? clamp(n, 0, 255) : NaN;
  }

  function parseUnitChan(tok) {
    const t = tok.trim();
    if (!t) return NaN;
    if (t === 'none') return 0;
    if (t.endsWith('%')) {
      const raw = t.slice(0, -1).trim();
      if (!raw) return NaN;
      const pct = Number(raw);
      return Number.isFinite(pct) ? clamp((pct / 100) * 255, 0, 255) : NaN;
    }
    const n = Number(t);
    return Number.isFinite(n) ? clamp(n * 255, 0, 255) : NaN;
  }

  function parseAlpha(tok) {
    const t = tok.trim();
    if (!t) return NaN;
    if (t === 'none') return 0;
    if (t.endsWith('%')) {
      const raw = t.slice(0, -1).trim();
      if (!raw) return NaN;
      const pct = Number(raw);
      return Number.isFinite(pct) ? clamp(pct / 100, 0, 1) : NaN;
    }
    const n = Number(t);
    return Number.isFinite(n) ? clamp(n, 0, 1) : NaN;
  }

  function parseColor(str) {
    if (typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (!s) return null;
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
    if (s === 'white') return { r: 255, g: 255, b: 255, a: 1 };

    const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
    if (hex) {
      const h = hex[1];
      if (h.length === 3 || h.length === 4) {
        return {
          r: parseInt(h[0] + h[0], 16),
          g: parseInt(h[1] + h[1], 16),
          b: parseInt(h[2] + h[2], 16),
          a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1,
        };
      }
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
      };
    }

    const rgb = /^rgba?\(\s*(.+?)\s*\)$/.exec(s);
    if (rgb) {
      const inner = rgb[1];
      if (inner.includes(',')) {
        if (inner.includes('/')) return null;
        const parts = inner.split(',');
        if (parts.length !== 3 && parts.length !== 4) return null;
        const r = parseRgbChan(parts[0]);
        const g = parseRgbChan(parts[1]);
        const b = parseRgbChan(parts[2]);
        const a = parts.length === 4 ? parseAlpha(parts[3]) : 1;
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
        return { r, g, b, a };
      }
      const slash = inner.split('/');
      if (slash.length > 2) return null;
      const chans = slash[0].trim().split(/\s+/);
      if (chans.length !== 3) return null;
      const r = parseRgbChan(chans[0]);
      const g = parseRgbChan(chans[1]);
      const b = parseRgbChan(chans[2]);
      let a = 1;
      if (slash.length === 2) {
        const at = slash[1].trim();
        if (!at || /\s/.test(at)) return null;
        a = parseAlpha(at);
      }
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }

    const srgb = /^color\(\s*srgb\s+(.+?)\s*\)$/.exec(s);
    if (srgb) {
      const inner = srgb[1];
      if (inner.includes(',')) return null;
      const slash = inner.split('/');
      if (slash.length > 2) return null;
      const chans = slash[0].trim().split(/\s+/);
      if (chans.length !== 3) return null;
      const r = parseUnitChan(chans[0]);
      const g = parseUnitChan(chans[1]);
      const b = parseUnitChan(chans[2]);
      let a = 1;
      if (slash.length === 2) {
        const at = slash[1].trim();
        if (!at || /\s/.test(at)) return null;
        a = parseAlpha(at);
      }
      if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
      return { r, g, b, a };
    }

    return null;
  }

  function composite(fg, bg) {
    const fa = clamp(typeof fg.a === 'number' ? fg.a : 1, 0, 1);
    const ba = clamp(typeof bg.a === 'number' ? bg.a : 1, 0, 1);
    const outA = fa + ba * (1 - fa);
    if (outA === 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fa + bg.r * ba * (1 - fa)) / outA,
      g: (fg.g * fa + bg.g * ba * (1 - fa)) / outA,
      b: (fg.b * fa + bg.b * ba * (1 - fa)) / outA,
      a: outA,
    };
  }

  function luminance(c) {
    const lin = (ch) => {
      const v = clamp(ch / 255, 0, 1);
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  function contrastRatio(fg, bg) {
    const effFg = fg.a < 1 ? composite(fg, bg) : fg;
    const l1 = luminance(effFg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function formatRgb(c) {
    return `rgb(${Math.round(clamp(c.r, 0, 255))}, ${Math.round(clamp(c.g, 0, 255))}, ${Math.round(clamp(c.b, 0, 255))})`;
  }

  // --- DOM Inspection Helpers ---
  function isElement(node) {
    return Boolean(node && typeof node === 'object' && (node.nodeType === 1 || typeof node.tagName === 'string'));
  }

  function getTag(el) {
    return el && el.tagName ? String(el.tagName).toLowerCase() : '';
  }

  function getAttr(el, name) {
    if (!el || typeof el !== 'object') return null;
    if (typeof el.getAttribute === 'function') {
      const v = el.getAttribute(name);
      if (v !== undefined) return v === null ? null : String(v);
    }
    if (el.attributes && typeof el.attributes === 'object') {
      if (Object.prototype.hasOwnProperty.call(el.attributes, name)) {
        const raw = el.attributes[name];
        if (raw && typeof raw === 'object' && 'value' in raw) {
          return String(raw.value);
        }
        return raw === null || raw === undefined ? null : String(raw);
      }
    }
    return null;
  }

  function hasAttr(el, name) {
    if (!el || typeof el !== 'object') return false;
    if (typeof el.hasAttribute === 'function') {
      return Boolean(el.hasAttribute(name));
    }
    return getAttr(el, name) !== null;
  }

  function getId(el) {
    const attrId = getAttr(el, 'id');
    if (attrId !== null && attrId !== '') return attrId;
    if (el && typeof el.id === 'string' && el.id !== '') return el.id;
    return null;
  }

  function getClasses(el) {
    if (!el) return [];
    if (el.classList && typeof el.classList[Symbol.iterator] === 'function') {
      return Array.from(el.classList);
    }
    const raw = getAttr(el, 'class') ?? (typeof el.className === 'string' ? el.className : '');
    return raw.trim() ? raw.trim().split(/\s+/) : [];
  }

  function describeElement(el) {
    const tag = getTag(el) || 'element';
    const id = getId(el);
    const cls = getClasses(el)
      .slice(0, 3)
      .map((c) => `.${c}`)
      .join('');
    return `${tag}${id ? `#${id}` : ''}${cls}`;
  }

  function getStyle(el) {
    if (!el || typeof el !== 'object') return {};
    if (rawGetComputedStyle) {
      try {
        const cs = rawGetComputedStyle(el);
        if (cs) return cs;
      } catch (_) {
        // Fallback to inline/mock style properties
      }
    }
    return el.computedStyle || el.style || {};
  }

  function getCssProp(style, prop) {
    if (!style) return '';
    if (typeof style.getPropertyValue === 'function') {
      const val = style.getPropertyValue(prop);
      if (typeof val === 'string' && val.trim() !== '') return val.trim();
    }
    if (typeof style[prop] === 'string' && style[prop].trim() !== '') {
      return style[prop].trim();
    }
    return '';
  }

  function getChildren(node) {
    if (!node || typeof node !== 'object') return [];
    if (node.children && typeof node.children.length === 'number') {
      return Array.from(node.children).filter(isElement);
    }
    if (node.childNodes && typeof node.childNodes.length === 'number') {
      return Array.from(node.childNodes).filter(isElement);
    }
    if (node === doc) {
      if (doc.documentElement) return [doc.documentElement];
      if (doc.body) return [doc.body];
    }
    return [];
  }

  function collectElements(root, includeRoot = false) {
    const out = [];
    const seen = new Set();
    function visit(node, isRootNode) {
      if (!node || seen.has(node)) return;
      seen.add(node);
      if ((!isRootNode || includeRoot) && isElement(node)) {
        out.push(node);
      }
      const kids = getChildren(node);
      for (let i = 0; i < kids.length; i++) {
        visit(kids[i], false);
      }
    }
    visit(root, true);
    return out;
  }

  function isDescendantOf(node, ancestor) {
    let cur = node ? node.parentElement || node.parentNode : null;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  // --- Lightweight CSS Selector Fallback Matcher (used when matches/querySelectorAll unavailable) ---
  function splitTopLevel(str, delimiter) {
    const parts = [];
    let depthBracket = 0;
    let depthParen = 0;
    let quote = null;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === quote && str[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '[') {
        depthBracket++;
      } else if (ch === ']') {
        depthBracket = Math.max(0, depthBracket - 1);
      } else if (ch === '(') {
        depthParen++;
      } else if (ch === ')') {
        depthParen = Math.max(0, depthParen - 1);
      } else if (ch === delimiter && depthBracket === 0 && depthParen === 0) {
        parts.push(str.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(str.slice(start));
    return parts;
  }

  function tokenizeCombinators(sel) {
    const tokens = [];
    let depthBracket = 0;
    let depthParen = 0;
    let quote = null;
    let buf = '';
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        buf += ch;
        if (ch === quote && sel[i - 1] !== '\\') quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        buf += ch;
      } else if (ch === '[') {
        depthBracket++;
        buf += ch;
      } else if (ch === ']') {
        depthBracket = Math.max(0, depthBracket - 1);
        buf += ch;
      } else if (ch === '(') {
        depthParen++;
        buf += ch;
      } else if (ch === ')') {
        depthParen = Math.max(0, depthParen - 1);
        buf += ch;
      } else if (depthBracket === 0 && depthParen === 0 && (ch === '>' || /\s/.test(ch))) {
        if (buf) {
          tokens.push(buf);
          buf = '';
        }
        let comb = ch === '>' ? '>' : ' ';
        while (i + 1 < sel.length && (sel[i + 1] === '>' || /\s/.test(sel[i + 1]))) {
          if (sel[i + 1] === '>') comb = '>';
          i++;
        }
        if (tokens.length > 0 && i + 1 < sel.length) {
          tokens.push(comb);
        }
      } else {
        buf += ch;
      }
    }
    if (buf) tokens.push(buf);
    return tokens;
  }

  function matchCompound(el, compound) {
    if (!isElement(el)) return false;
    let rest = compound.trim();
    if (!rest) return false;

    // Extract :not(...) clauses
    while (rest.includes(':not(')) {
      const idx = rest.indexOf(':not(');
      let depth = 1;
      let end = idx + 5;
      let quote = null;
      while (end < rest.length && depth > 0) {
        const ch = rest[end];
        if (quote) {
          if (ch === quote && rest[end - 1] !== '\\') quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '(') {
          depth++;
        } else if (ch === ')') {
          depth--;
        }
        end++;
      }
      if (depth !== 0) return false;
      const inner = rest.slice(idx + 5, end - 1);
      if (fallbackMatches(el, inner)) return false;
      rest = rest.slice(0, idx) + rest.slice(end);
    }

    // Extract [attr...] clauses
    while (rest.includes('[')) {
      const idx = rest.indexOf('[');
      let end = idx + 1;
      let quote = null;
      while (end < rest.length) {
        const ch = rest[end];
        if (quote) {
          if (ch === quote && rest[end - 1] !== '\\') quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ']') {
          break;
        }
        end++;
      }
      if (end >= rest.length) return false;
      const attrExpr = rest.slice(idx + 1, end).trim();
      const eqIdx = attrExpr.indexOf('=');
      if (eqIdx === -1) {
        if (!hasAttr(el, attrExpr)) return false;
      } else {
        const attrName = attrExpr.slice(0, eqIdx).trim();
        let rawVal = attrExpr.slice(eqIdx + 1).trim();
        let caseInsensitive = false;
        if (/\s+i$/i.test(rawVal) && !/^['"][^'"]*$/.test(rawVal)) {
          rawVal = rawVal.replace(/\s+i$/i, '').trim();
          caseInsensitive = true;
        }
        if (
          (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
          (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ) {
          rawVal = rawVal.slice(1, -1);
        }
        const actual = getAttr(el, attrName);
        if (actual === null) return false;
        if (caseInsensitive || attrName.toLowerCase() === 'type') {
          if (actual.toLowerCase() !== rawVal.toLowerCase()) return false;
        } else if (actual !== rawVal) {
          return false;
        }
      }
      rest = rest.slice(0, idx) + rest.slice(end + 1);
    }

    if (!rest || rest === '*') return true;

    const tagMatch = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(rest);
    if (tagMatch) {
      if (getTag(el) !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    } else if (rest.startsWith('*')) {
      rest = rest.slice(1);
    }

    const tokens = rest.match(/[#.][^#.]+/g) || [];
    const consumed = tokens.join('');
    if (consumed !== rest) return false;

    const classes = getClasses(el);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok[0] === '#') {
        if (getId(el) !== tok.slice(1)) return false;
      } else if (tok[0] === '.') {
        if (!classes.includes(tok.slice(1))) return false;
      }
    }
    return true;
  }

  function matchTokensFromRight(el, tokens, idx) {
    if (!matchCompound(el, tokens[idx])) return false;
    if (idx === 0) return true;
    const comb = tokens[idx - 1];
    const targetIdx = idx - 2;
    if (comb === '>') {
      const p = el.parentElement || el.parentNode;
      return isElement(p) ? matchTokensFromRight(p, tokens, targetIdx) : false;
    }
    let anc = el.parentElement || el.parentNode;
    while (anc) {
      if (isElement(anc) && matchTokensFromRight(anc, tokens, targetIdx)) return true;
      anc = anc.parentElement || anc.parentNode || null;
    }
    return false;
  }

  function fallbackMatches(el, selector) {
    if (!isElement(el) || typeof selector !== 'string') return false;
    const branches = splitTopLevel(selector, ',');
    for (let i = 0; i < branches.length; i++) {
      const branch = branches[i].trim();
      if (!branch) continue;
      const tokens = tokenizeCombinators(branch);
      if (tokens.length > 0 && matchTokensFromRight(el, tokens, tokens.length - 1)) {
        return true;
      }
    }
    return false;
  }

  function elementMatches(el, selector) {
    if (!isElement(el)) return false;
    if (typeof el.matches === 'function') {
      try {
        return el.matches(selector);
      } catch (_) {
        // Fall through to internal matcher
      }
    }
    return fallbackMatches(el, selector);
  }

  function queryInScope(root, selector, includeRoot = false) {
    const results = [];
    const seen = new Set();
    if (includeRoot && isElement(root) && elementMatches(root, selector)) {
      results.push(root);
      seen.add(root);
    }
    if (root && typeof root.querySelectorAll === 'function') {
      try {
        const list = root.querySelectorAll(selector);
        for (let i = 0; i < list.length; i++) {
          if (!seen.has(list[i])) {
            seen.add(list[i]);
            results.push(list[i]);
          }
        }
        return results;
      } catch (_) {
        // Fall through to tree scan + fallback matcher
      }
    }
    const all = collectElements(root, false);
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (!seen.has(el) && fallbackMatches(el, selector)) {
        seen.add(el);
        results.push(el);
      }
    }
    return results;
  }

  function findElementById(id) {
    if (!id) return null;
    if (typeof doc.getElementById === 'function') {
      const found = doc.getElementById(id);
      if (found) return found;
    }
    const all = collectElements(doc, false);
    for (let i = 0; i < all.length; i++) {
      if (getId(all[i]) === id) return all[i];
    }
    return null;
  }

  // --- Visibility, Inertness & Disabled State ---
  function isInert(el) {
    let cur = el;
    while (cur && cur !== doc) {
      if (cur.inert === true || hasAttr(cur, 'inert')) return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function isDialogOpen(dialogEl) {
    return dialogEl.open === true || hasAttr(dialogEl, 'open');
  }

  function isVisible(el) {
    if (!isElement(el)) return false;
    let cur = el;
    while (cur && cur !== doc) {
      if (!isElement(cur)) break;
      if (cur.hidden === true || hasAttr(cur, 'hidden')) return false;
      if (getTag(cur) === 'dialog' && !isDialogOpen(cur)) return false;
      const style = getStyle(cur);
      const display = (getCssProp(style, 'display') || style.display || '').toLowerCase();
      if (display === 'none') return false;
      const visibility = (getCssProp(style, 'visibility') || style.visibility || '').toLowerCase();
      if (visibility === 'hidden' || visibility === 'collapse') return false;

      // Closed <details> hides children other than its first <summary>
      const parent = cur.parentElement || cur.parentNode;
      if (parent && isElement(parent) && getTag(parent) === 'details') {
        const detailsOpen = parent.open === true || hasAttr(parent, 'open');
        if (!detailsOpen) {
          const kids = getChildren(parent);
          const firstSummary = kids.find((k) => getTag(k) === 'summary');
          if (cur !== firstSummary) return false;
        }
      }
      cur = parent || null;
    }
    return true;
  }

  function hasAriaHiddenAncestorOrSelf(el) {
    let cur = el;
    while (cur && cur !== doc) {
      if (isElement(cur) && getAttr(cur, 'aria-hidden') === 'true') return true;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return false;
  }

  function isDisabled(el) {
    if (!isElement(el)) return false;
    if (el.disabled === true || hasAttr(el, 'disabled')) return true;
    if (getAttr(el, 'aria-disabled') === 'true') return true;

    const tag = getTag(el);
    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') {
      let cur = el.parentElement || el.parentNode;
      let prev = el;
      while (cur && isElement(cur)) {
        if (getTag(cur) === 'fieldset' && (cur.disabled === true || hasAttr(cur, 'disabled'))) {
          const firstLegend = getChildren(cur).find((k) => getTag(k) === 'legend');
          if (!firstLegend || (prev !== firstLegend && !isDescendantOf(el, firstLegend))) {
            return true;
          }
        }
        prev = cur;
        cur = cur.parentElement || cur.parentNode;
      }
    }
    return false;
  }

  function isNaturallyFocusable(el) {
    const tag = getTag(el);
    return (
      tag === 'button' ||
      tag === 'input' ||
      tag === 'select' ||
      tag === 'textarea' ||
      (tag === 'a' && (hasAttr(el, 'href') || (typeof el.href === 'string' && el.href.length > 0)))
    );
  }

  function getTabIndexValue(el) {
    const raw = getAttr(el, 'tabindex');
    if (raw !== null && raw.trim() !== '') {
      const parsed = parseInt(raw, 10);
      if (!Number.isNaN(parsed)) return parsed;
    }
    if (typeof el.tabIndex === 'number') {
      if (el.tabIndex > 0) return el.tabIndex;
      if (el.tabIndex === 0 && !isNaturallyFocusable(el)) return 0;
    }
    return null;
  }

  function isExplicitNegativeTabIndex(el) {
    const raw = getAttr(el, 'tabindex');
    if (raw !== null && raw.trim() !== '') {
      const parsed = parseInt(raw, 10);
      if (!Number.isNaN(parsed) && parsed < 0) return true;
    }
    if (isNaturallyFocusable(el) && typeof el.tabIndex === 'number' && el.tabIndex < 0) {
      return true;
    }
    return false;
  }

  function isKeyboardFocusable(el) {
    if (!isElement(el)) return false;
    if (!isVisible(el) || isInert(el)) return false;
    if (isExplicitNegativeTabIndex(el)) return false;

    const tag = getTag(el);
    if (tag === 'input') {
      const type = (getAttr(el, 'type') || el.type || '').toLowerCase();
      if (type === 'hidden') return false;
      if (!isDisabled(el)) return true;
    } else if (tag === 'button' || tag === 'select' || tag === 'textarea') {
      if (!isDisabled(el)) return true;
    } else if (tag === 'a') {
      if (hasAttr(el, 'href') || (typeof el.href === 'string' && el.href.length > 0)) {
        return true;
      }
    }

    const explicitTab = getTabIndexValue(el);
    if (explicitTab !== null && explicitTab >= 0 && !isDisabled(el)) {
      return true;
    }
    return false;
  }

  // --- Accessible Text & Name Computation ---
  function extractVisibleText(node, optionsObj = {}) {
    const { excludeNode = null, allowHiddenRoot = false, isRoot = true } = optionsObj;
    if (!node || node === excludeNode) return '';
    if (typeof node === 'string') return node;
    if (node.nodeType === 3) {
      return typeof node.nodeValue === 'string'
        ? node.nodeValue
        : typeof node.textContent === 'string'
          ? node.textContent
          : '';
    }
    if (node.nodeType && node.nodeType !== 1) return '';

    if (!allowHiddenRoot || !isRoot) {
      if (getAttr(node, 'aria-hidden') === 'true') return '';
      if (!isVisible(node)) return '';
    }

    const tag = getTag(node);
    if (tag === 'img') {
      return getAttr(node, 'alt') || getAttr(node, 'aria-label') || '';
    }

    if (node.childNodes && typeof node.childNodes.length === 'number' && node.childNodes.length > 0) {
      let acc = '';
      for (let i = 0; i < node.childNodes.length; i++) {
        acc += extractVisibleText(node.childNodes[i], {
          excludeNode,
          allowHiddenRoot: false,
          isRoot: false,
        });
      }
      return acc;
    }

    const elemKids = getChildren(node);
    if (elemKids.length > 0) {
      let acc = '';
      for (let i = 0; i < elemKids.length; i++) {
        if (i > 0) acc += ' ';
        acc += extractVisibleText(elemKids[i], {
          excludeNode,
          allowHiddenRoot: false,
          isRoot: false,
        });
      }
      return acc;
    }

    if (typeof node.textContent === 'string') return node.textContent;
    if (typeof node.innerText === 'string') return node.innerText;
    return '';
  }

  function findAssociatedLabels(el) {
    const labels = [];
    const seen = new Set();

    if (el.labels && typeof el.labels.length === 'number') {
      for (let i = 0; i < el.labels.length; i++) {
        const lbl = el.labels[i];
        if (lbl && !seen.has(lbl)) {
          seen.add(lbl);
          labels.push(lbl);
        }
      }
    }

    const id = getId(el);
    if (id) {
      const allLabels = queryInScope(doc, 'label', false);
      for (let i = 0; i < allLabels.length; i++) {
        const lbl = allLabels[i];
        const htmlFor = getAttr(lbl, 'for') ?? (typeof lbl.htmlFor === 'string' ? lbl.htmlFor : null);
        if (htmlFor === id && !seen.has(lbl)) {
          seen.add(lbl);
          labels.push(lbl);
        }
      }
    }

    let anc = el.parentElement || el.parentNode;
    while (anc && isElement(anc)) {
      if (getTag(anc) === 'label' && !seen.has(anc)) {
        seen.add(anc);
        labels.push(anc);
      }
      anc = anc.parentElement || anc.parentNode;
    }

    return labels;
  }

  function computeAccessibleName(el) {
    // 1. aria-label
    const ariaLabel = (getAttr(el, 'aria-label') || '').trim();
    if (ariaLabel) return ariaLabel;

    // 2. aria-labelledby referenced text
    const labelledBy = (getAttr(el, 'aria-labelledby') || '').trim();
    if (labelledBy) {
      const ids = labelledBy.split(/\s+/);
      const parts = [];
      for (let i = 0; i < ids.length; i++) {
        const refEl = findElementById(ids[i]);
        if (refEl) {
          const refAria = (getAttr(refEl, 'aria-label') || '').trim();
          const refText =
            refAria ||
            extractVisibleText(refEl, { allowHiddenRoot: true, isRoot: true })
              .replace(/\s+/g, ' ')
              .trim();
          if (refText) parts.push(refText);
        }
      }
      const joined = parts.join(' ').trim();
      if (joined) return joined;
    }

    // 3. Associated <label for="..."> or wrapping <label>
    const labels = findAssociatedLabels(el);
    if (labels.length > 0) {
      const labelParts = [];
      for (let i = 0; i < labels.length; i++) {
        const txt = extractVisibleText(labels[i], {
          excludeNode: el,
          allowHiddenRoot: false,
          isRoot: true,
        })
          .replace(/\s+/g, ' ')
          .trim();
        if (txt) labelParts.push(txt);
      }
      const joinedLabels = labelParts.join(' ').trim();
      if (joinedLabels) return joinedLabels;
    }

    // 4. Visible textContent (excluding aria-hidden="true" descendants)
    const tag = getTag(el);
    const role = (getAttr(el, 'role') || '').trim().toLowerCase();
    if (tag === 'input') {
      const inputType = (getAttr(el, 'type') || el.type || 'text').toLowerCase();
      if (inputType === 'submit' || inputType === 'reset' || inputType === 'button') {
        const val = (getAttr(el, 'value') ?? (typeof el.value === 'string' ? el.value : '')).trim();
        if (val) return val;
        if (inputType === 'submit') return 'Submit';
        if (inputType === 'reset') return 'Reset';
      }
    } else if (tag !== 'select' && tag !== 'textarea' || role === 'button') {
      const contentText = extractVisibleText(el, { allowHiddenRoot: false, isRoot: true })
        .replace(/\s+/g, ' ')
        .trim();
      if (contentText) return contentText;
    }

    // 5. title
    const title = (getAttr(el, 'title') || '').trim();
    if (title) return title;

    // 6. placeholder
    const placeholder = (getAttr(el, 'placeholder') || '').trim();
    if (placeholder) return placeholder;

    return '';
  }

  // --- Step 1: Modal & Inert Scoping ---
  const openDialogs = queryInScope(doc, 'dialog', false).filter(
    (dlg) => isDialogOpen(dlg) && isVisible(dlg) && !isInert(dlg)
  );

  let scopeRoot = doc.documentElement || doc.body || doc;
  if (openDialogs.length > 0) {
    let topmost = openDialogs[0];
    let topmostZ = parseInt(getCssProp(getStyle(topmost), 'z-index') || getStyle(topmost).zIndex || '0', 10);
    if (Number.isNaN(topmostZ)) topmostZ = 0;

    for (let i = 1; i < openDialogs.length; i++) {
      const candidate = openDialogs[i];
      let candZ = parseInt(getCssProp(getStyle(candidate), 'z-index') || getStyle(candidate).zIndex || '0', 10);
      if (Number.isNaN(candZ)) candZ = 0;
      if (isDescendantOf(candidate, topmost) || candZ >= topmostZ) {
        topmost = candidate;
        topmostZ = candZ;
      }
    }
    scopeRoot = topmost;
  }
  const includeScopeRoot = isElement(scopeRoot);

  const issues = [];

  // --- Step 2: Interactive Accessible Names ---
  const interactiveSelector =
    'button, select, input:not([type="hidden"]), textarea, a[href], [role="button"]';
  const candidateControls = queryInScope(scopeRoot, interactiveSelector, includeScopeRoot);
  let checkedControls = 0;

  for (let i = 0; i < candidateControls.length; i++) {
    const ctrl = candidateControls[i];
    if (getTag(ctrl) === 'input') {
      const t = (getAttr(ctrl, 'type') || ctrl.type || '').toLowerCase();
      if (t === 'hidden') continue;
    }
    if (!isVisible(ctrl) || isInert(ctrl) || isDisabled(ctrl)) continue;
    if (hasAriaHiddenAncestorOrSelf(ctrl) && !isKeyboardFocusable(ctrl)) continue;

    checkedControls++;
    const accName = computeAccessibleName(ctrl);
    if (!accName) {
      const sel = describeElement(ctrl);
      issues.push({
        code: 'MISSING_ACCESSIBLE_NAME',
        type: 'MISSING_ACCESSIBLE_NAME',
        selector: sel,
        message: `Interactive control <${sel}> is missing an accessible name.`,
      });
    }
  }

  // --- Step 3: aria-hidden="true" Focus Trap Guard ---
  const ariaHiddenContainers = queryInScope(scopeRoot, '[aria-hidden="true"]', includeScopeRoot);
  const flaggedFocusTraps = new Set();

  for (let i = 0; i < ariaHiddenContainers.length; i++) {
    const container = ariaHiddenContainers[i];
    if (isInert(container)) continue;

    const subtree = collectElements(container, true);
    for (let j = 0; j < subtree.length; j++) {
      const el = subtree[j];
      if (flaggedFocusTraps.has(el)) continue;
      if (isKeyboardFocusable(el)) {
        flaggedFocusTraps.add(el);
        const sel = describeElement(el);
        issues.push({
          code: 'FOCUSABLE_INSIDE_ARIA_HIDDEN',
          type: 'FOCUSABLE_INSIDE_ARIA_HIDDEN',
          selector: sel,
          container: describeElement(container),
          message: `Keyboard-focusable element <${sel}> is inside [aria-hidden="true"].`,
        });
      }
    }
  }

  // --- Step 4: ARIA State & Tabindex Hygiene ---
  const allScopedElements = collectElements(scopeRoot, includeScopeRoot);

  for (let i = 0; i < allScopedElements.length; i++) {
    const el = allScopedElements[i];
    if (isInert(el)) continue;

    const tabVal = getTabIndexValue(el);
    if (tabVal !== null && tabVal > 0 && isVisible(el)) {
      const sel = describeElement(el);
      issues.push({
        code: 'POSITIVE_TABINDEX',
        type: 'POSITIVE_TABINDEX',
        selector: sel,
        tabIndex: tabVal,
        message: `Element <${sel}> has positive tabindex="${tabVal}".`,
      });
    }

    if (hasAttr(el, 'aria-pressed')) {
      const pressedVal = getAttr(el, 'aria-pressed');
      if (pressedVal !== 'true' && pressedVal !== 'false') {
        const sel = describeElement(el);
        issues.push({
          code: 'INVALID_ARIA_PRESSED',
          type: 'INVALID_ARIA_PRESSED',
          selector: sel,
          value: pressedVal,
          message: `Element <${sel}> has invalid aria-pressed="${pressedVal}" (must be "true" or "false").`,
        });
      }
    }
  }

  const navGroups = queryInScope(scopeRoot, 'nav, .frames', includeScopeRoot);
  for (let i = 0; i < navGroups.length; i++) {
    const grp = navGroups[i];
    if (isInert(grp) || !isVisible(grp)) continue;

    const currentEls = queryInScope(grp, '[aria-current]', false).filter((item) => {
      if (isInert(item) || !isVisible(item)) return false;
      // Scope to innermost nav/.frames group if nested
      let anc = item.parentElement || item.parentNode;
      while (anc && anc !== grp) {
        if (isElement(anc) && elementMatches(anc, 'nav, .frames')) return false;
        anc = anc.parentElement || anc.parentNode;
      }
      const val = (getAttr(item, 'aria-current') || '').trim();
      return val !== '' && val !== 'false';
    });

    if (currentEls.length > 1) {
      const sel = describeElement(grp);
      issues.push({
        code: 'DUPLICATE_ARIA_CURRENT',
        type: 'DUPLICATE_ARIA_CURRENT',
        selector: sel,
        count: currentEls.length,
        message: `Group <${sel}> has ${currentEls.length} active [aria-current] elements (expected at most 1).`,
      });
    }
  }

  // --- Step 5: Effective WCAG Contrast Audit ---
  const defaultContrastSelectors = [
    'h1',
    'h2',
    '.eyebrow',
    '.story',
    '.return',
    '.badge',
    '.stage-caption [role="status"]',
    '.topic-reset button',
    '.switcher [aria-pressed="true"]',
  ];
  const rawSelectors = opts.contrastSelectors ?? defaultContrastSelectors;
  const contrastSelectors = Array.isArray(rawSelectors)
    ? rawSelectors
    : typeof rawSelectors === 'string'
      ? [rawSelectors]
      : defaultContrastSelectors;
  const minNormalContrast = typeof opts.minNormalContrast === 'number' ? opts.minNormalContrast : 4.2;
  const minLargeContrast = typeof opts.minLargeContrast === 'number' ? opts.minLargeContrast : 3.0;

  const fallbackDarkPaper = { r: 9, g: 19, b: 24, a: 1 }; // #091318

  function resolveRootBaseColor(el) {
    if (typeof opts.baseBackground === 'string') {
      const parsedOpt = parseColor(opts.baseBackground);
      if (parsedOpt) return parsedOpt.a < 1 ? composite(parsedOpt, fallbackDarkPaper) : parsedOpt;
    }
    const candidates = [el, doc.documentElement, doc.body].filter(Boolean);
    for (let i = 0; i < candidates.length; i++) {
      const paperRaw = getCssProp(getStyle(candidates[i]), '--paper');
      if (paperRaw) {
        const parsedPaper = parseColor(paperRaw);
        if (parsedPaper) {
          return parsedPaper.a < 1 ? composite(parsedPaper, fallbackDarkPaper) : parsedPaper;
        }
      }
    }
    return fallbackDarkPaper;
  }

  function resolveInheritedProp(el, propNames) {
    let cur = el;
    while (cur && cur !== doc) {
      if (isElement(cur)) {
        const st = getStyle(cur);
        for (let i = 0; i < propNames.length; i++) {
          const v = getCssProp(st, propNames[i]) || st[propNames[i]];
          if (v !== undefined && v !== null && String(v).trim() !== '') {
            return String(v).trim();
          }
        }
      }
      cur = cur.parentElement || cur.parentNode || null;
    }
    return '';
  }

  function parseFontWeight(raw) {
    if (!raw) return 400;
    const s = raw.toLowerCase();
    if (s === 'bold' || s === 'bolder') return 700;
    if (s === 'normal' || s === 'lighter') return 400;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : 400;
  }

  let checkedTextNodes = 0;
  let minObservedRatio = Infinity;
  const auditedTextElements = new Set();

  for (let sIdx = 0; sIdx < contrastSelectors.length; sIdx++) {
    const sel = contrastSelectors[sIdx];
    const matched = queryInScope(scopeRoot, sel, includeScopeRoot);

    for (let mIdx = 0; mIdx < matched.length; mIdx++) {
      const el = matched[mIdx];
      if (auditedTextElements.has(el)) continue;
      if (!isVisible(el) || isInert(el)) continue;

      const text = extractVisibleText(el, { allowHiddenRoot: false, isRoot: true })
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) continue;

      auditedTextElements.add(el);
      checkedTextNodes++;

      const baseColor = resolveRootBaseColor(el);
      const rawFgStr = resolveInheritedProp(el, ['color']) || '#ffffff';
      const parsedFg = parseColor(rawFgStr) || { r: 255, g: 255, b: 255, a: 1 };

      // Walk from element up to document.documentElement, compositing backgroundColor & effective opacity
      let fgPixel = { r: parsedFg.r, g: parsedFg.g, b: parsedFg.b, a: parsedFg.a };
      let bgPixel = { r: 0, g: 0, b: 0, a: 0 };

      let cur = el;
      while (cur && cur !== doc) {
        if (isElement(cur)) {
          const st = getStyle(cur);
          const bgRaw = getCssProp(st, 'background-color') || getCssProp(st, 'backgroundColor') || st.backgroundColor || '';
          if (bgRaw) {
            const layerBg = parseColor(bgRaw);
            if (layerBg && layerBg.a > 0) {
              fgPixel = composite(fgPixel, layerBg);
              bgPixel = composite(bgPixel, layerBg);
            }
          }
          const opRaw = getCssProp(st, 'opacity') || st.opacity;
          if (opRaw !== undefined && opRaw !== null && String(opRaw).trim() !== '') {
            const opNum = parseFloat(String(opRaw));
            if (Number.isFinite(opNum)) {
              const op = clamp(opNum, 0, 1);
              if (op < 1) {
                fgPixel = { r: fgPixel.r, g: fgPixel.g, b: fgPixel.b, a: fgPixel.a * op };
                bgPixel = { r: bgPixel.r, g: bgPixel.g, b: bgPixel.b, a: bgPixel.a * op };
              }
            }
          }
        }
        if (cur === doc.documentElement) break;
        cur = cur.parentElement || cur.parentNode || null;
      }

      const effectiveBg = composite(bgPixel, baseColor);
      const effectiveFg = composite(fgPixel, baseColor);
      const ratio = contrastRatio(effectiveFg, effectiveBg);

      if (ratio < minObservedRatio) {
        minObservedRatio = ratio;
      }

      const fontSizeRaw = resolveInheritedProp(el, ['font-size', 'fontSize']);
      const fontSizePx = Number.isFinite(parseFloat(fontSizeRaw)) ? parseFloat(fontSizeRaw) : 16;
      const fontWeightRaw = resolveInheritedProp(el, ['font-weight', 'fontWeight']);
      const fontWeightNum = parseFontWeight(fontWeightRaw);

      const large = fontSizePx >= 24 || (fontSizePx >= 18.66 && fontWeightNum >= 600);
      const required = large ? minLargeContrast : minNormalContrast;

      if (ratio < required) {
        const fgFormatted = formatRgb(effectiveFg);
        const bgFormatted = formatRgb(effectiveBg);
        issues.push({
          code: 'LOW_CONTRAST',
          type: 'LOW_CONTRAST',
          selector: sel,
          text,
          ratio,
          required,
          fg: fgFormatted,
          bg: bgFormatted,
          message: `Low contrast ${ratio.toFixed(2)}:1 (required >= ${required}:1) on "${sel}" ("${text.slice(0, 60)}").`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    checkedControls,
    checkedTextNodes,
    minContrastRatio: checkedTextNodes > 0 ? minObservedRatio : null,
    issues,
  };
}
