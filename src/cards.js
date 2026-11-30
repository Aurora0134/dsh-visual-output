/**
 * dsh-ui component-card fence parsing and normalization for dsh-visualizer.
 *
 * Pure JavaScript: no DOM, no React, no network. The client build inlines this
 * source after the chart source, and imports from './chart.js' are stripped at
 * build time (see scripts/build-client.mjs); direct test imports keep the
 * module syntax. A fence becomes a component card when its body parses to a
 * JSON object whose type is a known component (a top-level chart object stays
 * with the chart layer, which this layer wraps) or to an array, which wraps
 * into a stack. Damaged fields degrade to gray skip rows inside the card; a
 * body that cannot parse at all renders as the raw source with a resend
 * button in the client.
 */

import { relaxJson, CHART_LIMITS } from './chart.js';

export const CARD_LIMITS = Object.freeze({
  hardBytes: CHART_LIMITS.hardBytes,
  points: 60,
  series: 6,
});

/** Component type words this engine claims at the fence root. */
const CARD_COMPONENTS = new Set([
  'stack', 'row', 'text', 'metric', 'steps', 'callout', 'compare', 'options', 'confirm',
]);

/** Matches a fence that names a component object, whatever else is wrong with it. */
const CARD_MARKER = /"type"\s*:\s*"(?:stack|row|text|metric|steps|callout|compare|options|confirm)"/;

/** Model-facing tone words mapped onto the five display tones. */
const TONES = new Map([
  ['good', 'good'],
  ['success', 'good'],
  ['positive', 'good'],
  ['warn', 'warn'],
  ['warning', 'warn'],
  ['caution', 'warn'],
  ['bad', 'bad'],
  ['danger', 'bad'],
  ['error', 'bad'],
  ['negative', 'bad'],
  ['info', 'info'],
  ['note', 'info'],
  ['muted', 'muted'],
  ['secondary', 'muted'],
]);

/** Chart kind words mapped onto the four drawable kinds (chart.js keeps its own private map). */
const CARD_CHART_KINDS = new Map([
  ['bar', 'bar'],
  ['column', 'bar'],
  ['columns', 'bar'],
  ['hbar', 'hbar'],
  ['barh', 'hbar'],
  ['horizontal', 'hbar'],
  ['horizontalbar', 'hbar'],
  ['line', 'line'],
  ['area', 'line'],
  ['spline', 'line'],
  ['donut', 'donut'],
  ['pie', 'donut'],
  ['doughnut', 'donut'],
  ['ring', 'donut'],
]);

/**
 * Whether a fence body names a component object at all.
 * @param {string} code the fence body
 * @returns {boolean} true when the body names a component type
 */
export function looksLikeCard(code) {
  return typeof code === 'string' && CARD_MARKER.test(code);
}

function toneOf(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return null;
  return TONES.get(raw.toLowerCase()) || null;
}

function cardUtf8Bytes(value) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);
    if (code > 0xffff) index += 1;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function clip(text, max) {
  const value = typeof text === 'string' ? text : String(text);
  return value.length > max ? value.slice(0, Math.max(0, max - 1)) + '…' : value;
}

/** One display value without newline noise, for reply lines and summaries. */
function oneLine(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[\r\n]+/g, ' ').trim();
}

/** A finite number with thousands grouping and at most two decimals. */
function formatMetricNumber(value) {
  const rounded = Math.round(value * 100) / 100;
  const sign = rounded < 0 ? '-' : '';
  const absolute = String(Math.abs(rounded));
  if (absolute.includes('e') || absolute.includes('E')) return sign + absolute;
  const split = absolute.split('.');
  const grouped = split[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return sign + grouped + (split.length > 1 ? '.' + split[1] : '');
}

/**
 * The metric display value: a finite number gains thousands grouping, a
 * string is cut to 40 characters, a boolean maps to 是/否, and null maps to —.
 * @param {unknown} value the raw metric value
 * @returns {string|null} the display text, or null when the field is damaged
 */
export function formatMetricValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return formatMetricNumber(value);
  if (typeof value === 'string') return clip(value, 40);
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null || value === undefined) return '—';
  return null;
}

/**
 * Parse one dsh-ui fence body into a component-card tree.
 * @param {string} source the fence body
 * @param {{streaming?: boolean}} [options] whether the document still streams
 * @returns {{status: 'ok', node: object, notes: object[]} | {status: 'incomplete'} | {status: 'pass'}}
 *   pass returns the fence to the next inner layer; a body that cannot parse
 *   yields status ok with a broken-json node carrying the raw source.
 */
export function parseDshUiCards(source, options = {}) {
  if (typeof source !== 'string' || source.trim() === '') return { status: 'pass' };
  if (!looksLikeCard(source)) return { status: 'pass' };
  if (cardUtf8Bytes(source) > CARD_LIMITS.hardBytes) return { status: 'pass' };
  const trimmed = source.trim();
  let json;
  try {
    json = JSON.parse(trimmed);
  } catch (error) {
    const relaxed = relaxJson(trimmed);
    let repaired = false;
    if (relaxed !== trimmed) {
      try {
        json = JSON.parse(relaxed);
        repaired = true;
      } catch (retryError) {
        // The original failure decides the outcome.
      }
    }
    if (!repaired) {
      return options.streaming
        ? { status: 'incomplete' }
        : { status: 'ok', node: { type: 'broken-json', source: trimmed }, notes: [] };
    }
  }
  if (json === null || typeof json !== 'object') return { status: 'pass' };
  if (Array.isArray(json)) {
    const children = json.map((item) => itemNode(item));
    if (children.length === 0) return { status: 'pass' };
    return { status: 'ok', node: { type: 'stack', title: null, children }, notes: collectNotes(children) };
  }
  const type = json.type;
  if (type === 'chart') return { status: 'pass' };
  if (typeof type !== 'string' || !CARD_COMPONENTS.has(type)) return { status: 'pass' };
  const title = typeof json.title === 'string' && json.title.trim() !== '' ? json.title : null;
  const children = type === 'stack' || type === 'row' ? containerChildren(json) : [itemNode(json)];
  if (children.length === 0 && title === null) return { status: 'pass' };
  return { status: 'ok', node: { type: 'stack', title, children }, notes: collectNotes(children) };
}

/** Gather every embedded-chart truncation note from the tree, depth first. */
function collectNotes(children) {
  const notes = [];
  const walk = (nodes) => {
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'chart') {
        for (const note of node.notes) notes.push(note);
      } else if (node.type === 'stack' || node.type === 'row') {
        walk(node.children);
      }
    }
  };
  walk(children);
  return notes;
}

/** The children of a stack or row: only an array field counts; damage degrades to empty. */
function containerChildren(raw) {
  if (!Array.isArray(raw.children)) return [];
  return raw.children.map((item) => itemNode(item));
}

/**
 * Normalize one node inside the tree. Unknown components and non-object
 * entries become gray skip rows; damaged required fields become gray rows
 * naming the component.
 * @param {unknown} raw one child value from the source JSON
 * @returns {object} the normalized node
 */
function itemNode(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'unknown', name: null };
  }
  const type = raw.type;
  if (typeof type !== 'string') return { type: 'unknown', name: null };
  switch (type) {
    case 'stack':
    case 'row':
      return { type, children: containerChildren(raw) };
    case 'text':
      return {
        type: 'text',
        text: String(raw.text === null || raw.text === undefined ? '' : raw.text),
        tone: toneOf(raw.tone),
      };
    case 'metric':
      return metricNode(raw);
    case 'chart':
      return chartNode(raw);
    case 'steps':
      return stepsNode(raw);
    case 'callout':
      return calloutNode(raw);
    case 'compare':
      return compareNode(raw);
    case 'options':
      return optionsNode(raw);
    case 'confirm':
      return confirmNode(raw);
    default:
      return { type: 'unknown', name: type };
  }
}

function metricNode(raw) {
  if (raw.label === null || raw.label === undefined) return { type: 'broken', name: 'metric' };
  const value = formatMetricValue(raw.value);
  if (value === null) return { type: 'broken', name: 'metric' };
  return {
    type: 'metric',
    label: clip(String(raw.label), 40),
    value,
    tone: toneOf(raw.tone),
    caption: raw.caption === null || raw.caption === undefined ? null : clip(String(raw.caption), 40),
  };
}

/** A chart value: finite numbers pass, numeric strings are coerced, the rest is null. */
function toChartNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = parseFloat(value.replace(/[,_]/g, '').replace(/%$/, '').trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * One chart embedded in a card, normalized onto the chart.js shape so the
 * client's ChartView renders it directly. Over-limit data is truncated with a
 * note instead of rejecting the card (the fence-level chart keeps its
 * whole-block pass-back behavior; this is the dsh-go card semantics).
 * @param {object} raw the chart component object
 * @returns {object} the chart node, or a broken row when the data does not hold
 */
function chartNode(raw) {
  let kind = 'bar';
  if (raw.kind !== null && raw.kind !== undefined) {
    const alias = typeof raw.kind === 'string' ? CARD_CHART_KINDS.get(raw.kind.toLowerCase()) : undefined;
    if (alias !== undefined) kind = alias;
  }
  const rawCategories = raw.categories;
  if (!Array.isArray(rawCategories) || rawCategories.length === 0) return { type: 'broken', name: 'chart' };
  const notes = [];
  const totalPoints = rawCategories.length;
  let categories = rawCategories.map((category) =>
    category === null || category === undefined ? '' : clip(String(category), 40));
  if (categories.length > CARD_LIMITS.points) {
    categories = categories.slice(0, CARD_LIMITS.points);
    notes.push({ kind: 'points', kept: CARD_LIMITS.points, total: totalPoints });
  }
  let rawSeries = raw.series;
  if (!Array.isArray(rawSeries) && rawSeries !== null && typeof rawSeries === 'object') rawSeries = [rawSeries];
  if (Array.isArray(rawSeries) && rawSeries.length > 0
    && rawSeries.every((entry) => entry === null || typeof entry === 'number' || typeof entry === 'string')) {
    rawSeries = [{ values: rawSeries }];
  }
  if ((rawSeries === null || rawSeries === undefined) && Array.isArray(raw.values)) rawSeries = [{ values: raw.values }];
  if (!Array.isArray(rawSeries) || rawSeries.length === 0) return { type: 'broken', name: 'chart' };
  let series = [];
  for (const item of rawSeries) {
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      if (!Array.isArray(item.values)) continue;
      series.push({
        name: item.name === null || item.name === undefined ? undefined : clip(String(item.name), 40),
        values: item.values,
      });
    } else if (Array.isArray(item)) {
      series.push({ name: undefined, values: item });
    }
  }
  if (series.length === 0) return { type: 'broken', name: 'chart' };
  const totalSeries = series.length;
  if (kind === 'donut' && totalSeries > 1) {
    series = series.slice(0, 1);
    notes.push({ kind: 'series', kept: 1, total: totalSeries });
  } else if (totalSeries > CARD_LIMITS.series) {
    series = series.slice(0, CARD_LIMITS.series);
    notes.push({ kind: 'series', kept: CARD_LIMITS.series, total: totalSeries });
  }
  series = series.map((entry) => {
    const values = [];
    for (let index = 0; index < categories.length; index += 1) {
      values.push(toChartNumber(entry.values[index]));
    }
    return { name: entry.name, values };
  });
  if (kind === 'donut') {
    const first = series[0];
    let positive = 0;
    const cleaned = first.values.map((value) => {
      if (typeof value === 'number' && value > 0) {
        positive += 1;
        return value;
      }
      return null;
    });
    if (positive === 0) return { type: 'broken', name: 'chart' };
    series[0] = { name: first.name, values: cleaned };
  }
  const unit = raw.unit === null || raw.unit === undefined ? undefined : clip(String(raw.unit), 12);
  return {
    type: 'chart',
    chart: { kind, title: undefined, unit, categories, series },
    notes,
  };
}

function stepsNode(raw) {
  if (!Array.isArray(raw.items) || raw.items.length === 0) return { type: 'broken', name: 'steps' };
  const items = [];
  for (const item of raw.items) {
    const source = item !== null && typeof item === 'object' ? item : {};
    const status = ['done', 'current', 'todo', 'failed'].includes(source.status) ? source.status : 'todo';
    items.push({
      label: clip(String(source.label === null || source.label === undefined ? (source.title === null || source.title === undefined ? '' : source.title) : source.label), 60),
      status,
      detail: source.detail === null || source.detail === undefined
        ? (source.desc === null || source.desc === undefined ? null : clip(String(source.desc), 80))
        : clip(String(source.detail), 80),
    });
  }
  if (items.length === 0) return { type: 'broken', name: 'steps' };
  return { type: 'steps', items };
}

function calloutNode(raw) {
  let tone = toneOf(raw.tone);
  if (tone !== 'good' && tone !== 'warn' && tone !== 'bad' && tone !== 'info') tone = 'info';
  const text = raw.text !== null && raw.text !== undefined
    ? String(raw.text)
    : (raw.content !== null && raw.content !== undefined ? String(raw.content) : '');
  return {
    type: 'callout',
    tone,
    title: raw.title === null || raw.title === undefined ? null : String(raw.title),
    text,
  };
}

function compareNode(raw) {
  if (!Array.isArray(raw.items) || raw.items.length === 0) return { type: 'broken', name: 'compare' };
  const items = [];
  for (const item of raw.items) {
    const source = item !== null && typeof item === 'object' ? item : {};
    const rows = [];
    if (Array.isArray(source.rows)) {
      for (const row of source.rows) {
        if (Array.isArray(row)) rows.push([String(row[0]), String(row[1])]);
        else if (row !== null && typeof row === 'object') {
          rows.push([String(row.label === null || row.label === undefined ? '' : row.label), String(row.value === null || row.value === undefined ? '' : row.value)]);
        }
      }
    }
    items.push({
      title: clip(String(source.title === null || source.title === undefined ? '' : source.title), 30),
      badge: source.badge === null || source.badge === undefined ? null : clip(String(source.badge), 16),
      rows,
    });
  }
  if (items.length === 0) return { type: 'broken', name: 'compare' };
  return { type: 'compare', items };
}

function optionsNode(raw) {
  if (raw.id === null || raw.id === undefined || String(raw.id) === '') return { type: 'broken', name: 'options' };
  if (!Array.isArray(raw.options) || raw.options.length === 0) return { type: 'broken', name: 'options' };
  const options = [];
  for (const option of raw.options) {
    const source = option !== null && typeof option === 'object' ? option : {};
    options.push({
      label: clip(String(source.label === null || source.label === undefined ? '' : source.label), 60),
      description: source.description === null || source.description === undefined ? null : clip(String(source.description), 80),
    });
  }
  return {
    type: 'options',
    id: String(raw.id),
    options,
    multi: raw.multi === true,
    freetext: raw.freetext === true || typeof raw.freetext === 'string',
    freetextHint: typeof raw.freetext === 'string' ? raw.freetext : null,
  };
}

function confirmNode(raw) {
  if (raw.id === null || raw.id === undefined || String(raw.id) === '') return { type: 'broken', name: 'confirm' };
  return {
    type: 'confirm',
    id: String(raw.id),
    confirmLabel: raw.confirmLabel === null || raw.confirmLabel === undefined ? '确认' : clip(String(raw.confirmLabel), 20),
    cancelLabel: raw.cancelLabel === null || raw.cancelLabel === undefined ? '取消' : clip(String(raw.cancelLabel), 20),
  };
}

/**
 * Split dsh-ui text into paragraphs of inline tokens: images and links reduce
 * to their text, **bold**, `code`, and ==mark== become their token kinds, and
 * single newlines stay inside the text runs for the renderer to break.
 * @param {string} text the component text
 * @returns {{tokens: {kind: 'text'|'bold'|'code'|'mark', text: string}[]}[]} paragraphs
 */
export function textParagraphs(text) {
  const value = String(text === null || text === undefined ? '' : text).replace(/\r\n/g, '\n');
  return value.split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
    .map((paragraph) => ({ tokens: textInlineTokens(paragraph) }));
}

const INLINE_STARTERS = new Set(['!', '[', '*', '`', '=']);

function textInlineTokens(text) {
  const tokens = [];
  let plain = '';
  let i = 0;
  const n = text.length;
  const flush = () => {
    if (plain !== '') {
      tokens.push({ kind: 'text', text: plain });
      plain = '';
    }
  };
  while (i < n) {
    const character = text[i];
    if (INLINE_STARTERS.has(character)) {
      const rest = text.slice(i);
      let match = rest.match(/^!\[([^\]\n]*)\]\([^)\n]*\)/) || rest.match(/^\[([^\]\n]+)\]\([^)\n]*\)/);
      if (match) {
        flush();
        tokens.push({ kind: 'text', text: match[1] });
        i += match[0].length;
        continue;
      }
      match = rest.match(/^\*\*([^\n]+?)\*\*/);
      if (match) {
        flush();
        tokens.push({ kind: 'bold', text: match[1] });
        i += match[0].length;
        continue;
      }
      match = rest.match(/^`([^`\n]+)`/);
      if (match) {
        flush();
        tokens.push({ kind: 'code', text: match[1] });
        i += match[0].length;
        continue;
      }
      match = rest.match(/^==([^\n]+?)==/);
      if (match) {
        flush();
        tokens.push({ kind: 'mark', text: match[1] });
        i += match[0].length;
        continue;
      }
    }
    plain += character;
    i += 1;
  }
  flush();
  return tokens;
}

/**
 * Build the dsh-ui reply message a card click sends back: a title line, one
 * 选择： line per pick, one 其他： line for free text, and one 确认： line.
 * @param {{title?: string, picks?: string[], other?: string|null, confirm?: string|null}} parts the answer
 * @returns {string|null} the reply text, or null when there is nothing to send
 */
export function cardReplyText(parts) {
  const lines = [];
  for (const pick of parts.picks || []) lines.push('选择：' + oneLine(pick));
  if (parts.other !== null && parts.other !== undefined && String(parts.other) !== '') {
    lines.push('其他：' + oneLine(parts.other));
  }
  if (parts.confirm !== null && parts.confirm !== undefined && String(parts.confirm) !== '') {
    lines.push('确认：' + oneLine(parts.confirm));
  }
  if (lines.length === 0) return null;
  return '[dsh-ui reply] ' + oneLine(parts.title || '') + '\n' + lines.join('\n');
}
