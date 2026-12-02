/**
 * Browser half of dsh-visual-output: the inline card shown where a show_visual
 * call appears, the chart drawn from a dsh-ui Markdown fence, and the
 * mermaid diagram rendered by the networked engine.
 *
 * Host contract this file depends on:
 *  - window.__ModuleLoader__.load({ id, factory }); id equals the package name.
 *  - ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(...))
 *    with key: 'show_visual' replaces the generic row for that wire tool name;
 *    the tool is retired, but this row still renders conversations recorded
 *    before the dsh-visual fence existed.
 *  - ctx.slots.inject('conversation.chat.markdown.fence', ...) with key
 *    'dsh-ui' receives { code, streaming, children }; a body that is not
 *    exactly one chart object returns children untouched.
 *  - The same fence slot with key 'dsh-visual' receives { code, streaming,
 *    meta, children }; a body that is one complete SVG document renders as a
 *    VisualCard at the fence position, an unparsed streaming body shows the
 *    preparing skeleton, and a settled invalid body returns children
 *    untouched. The fence's title is the first body line when that line does
 *    not open the SVG itself, else the info-string meta, else the untitled
 *    entry; splitFenceTitle lifts the title off the body before any parse.
 *  - The same fence slot with key 'mermaid' receives { code, streaming, meta,
 *    children }; a settled non-empty body loads the mermaid engine from a CDN
 *    chain (npmmirror, jsdelivr, unpkg; one shared script per page),
 *    initializes it strict, and injects the engine-produced SVG inline with a
 *    source toggle and a fullscreen stage; a streaming body shows the
 *    preparing skeleton; a body whose engine never arrives degrades to the
 *    source with the offline notice and a preview retry. A leading title
 *    line is lifted off the body through the same splitFenceTitle core,
 *    guarded so a first line that names a mermaid diagram type stays part
 *    of the code the engine parses.
 *  - The dsh-ui fence has two layers: this card layer (order -100, outermost)
 *    and the chart layer (order 0, inner). A body that parses to component
 *    objects renders as a component card here; a top-level chart object, an
 *    unidentified body, and every over-limit body fall through to the inner
 *    layers by rendering props.children. The same fence key also carries the
 *    genui dialect (typeless roots, items arrays, stat/card/list/table/...),
 *    which this layer maps onto the card node vocabulary; interactive
 *    widgets aggregate into one interactive tag and undrawable figures show
 *    their source. A body that names a component but
 *    cannot parse renders the raw source with a resend button; the resend
 *    click and the options/confirm answers are sent as user messages through
 *    ctx.sessions.binding(sessionId).session.prompt, the same face the shipped
 *    conversation service uses; a host without that binding degrades to
 *    copying the reply text to the clipboard.
 *  - Owner props: phase, block.time, block.isError, block.args.text(key),
 *    block.args.value(key), block.args.complete(key), block.args.stringLength(key).
 *  - ctx.locale.register / bind, ctx.effect.
 *
 * The SVG is parsed and re-validated here, not trusted from the Host: the tool
 * arguments are persisted with the conversation, so a Host bug or an old
 * payload must not be able to reach innerHTML. Every node becomes a React
 * element; no DOMParser anywhere in this file. The mermaid layer is the one
 * markup-injection site: it injects the SVG string the mermaid engine itself
 * produced under securityLevel 'strict', never model-authored markup, so the
 * engine's sanitizer is that path's trust boundary.
 */
window.__ModuleLoader__.load({
  id: 'dsh-visual-output',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /**
     * Strict SVG subset parser and whitelist normalizer for dsh-visual-output.
     *
     * Pure JavaScript: no DOM, no React, no network. The Host imports it to reject
     * a bad payload before it reaches a conversation; the Client build inlines the
     * same source before it turns the tree into React elements. Keeping one source
     * of truth matters because the Client must not trust the Host's verdict alone.
     */
    
    const LIMITS = Object.freeze({
      maxBytes: 24 * 1024,
      maxNodes: 1500,
      maxDepth: 32,
      maxText: 200,
      maxPath: 8192,
      maxPoints: 4096,
      maxAttr: 2048,
    });
    
    /** Style attributes shared by the drawable shapes. */
    const PAINT = [
      'fill',
      'fill-opacity',
      'fill-rule',
      'stroke',
      'stroke-width',
      'stroke-opacity',
      'stroke-linecap',
      'stroke-linejoin',
      'opacity',
      'transform',
    ];
    
    /** Every element that may appear in a card, with its complete attribute set. */
    const ELEMENTS = {
      svg: ['viewBox', 'width', 'height', 'xmlns'],
      g: PAINT,
      path: ['d', ...PAINT],
      rect: ['x', 'y', 'width', 'height', 'rx', 'ry', ...PAINT],
      circle: ['cx', 'cy', 'r', ...PAINT],
      ellipse: ['cx', 'cy', 'rx', 'ry', ...PAINT],
      line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap'],
      polyline: ['points', ...PAINT],
      polygon: ['points', ...PAINT],
      text: [
        'x',
        'y',
        'dx',
        'dy',
        'font-size',
        'font-weight',
        'text-anchor',
        'dominant-baseline',
        'fill',
        'fill-opacity',
        'opacity',
        'transform',
      ],
      tspan: ['x', 'y', 'dx', 'dy', 'font-size', 'font-weight', 'fill', 'fill-opacity'],
      defs: [],
      linearGradient: ['x1', 'y1', 'x2', 'y2', 'gradientUnits'],
      radialGradient: ['cx', 'cy', 'r', 'fx', 'fy', 'gradientUnits'],
      stop: ['offset', 'stop-color', 'stop-opacity'],
    };
    
    const ALLOWED = new Map(Object.entries(ELEMENTS).map(([name, attrs]) => [name, new Set(attrs)]));
    
    const FORBIDDEN_ATTRIBUTES = new Set(['href', 'xlink:href', 'style', 'class']);
    
    const TEXT_PARENTS = new Set(['text', 'tspan']);
    const WHITESPACE_PARENTS = new Set(['svg', 'g', 'defs', 'linearGradient', 'radialGradient']);
    
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
    const UUID_LIKE = /[^A-Za-z0-9_-]/g;
    
    const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
    const LENGTH = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:px|%)?$/;
    const NUMBER_LIST = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:px|%)?(?:[\s,]+[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:px|%)?)*$/;
    const TRANSFORM = /^\s*(?:(?:matrix|translate|scale|rotate|skewX|skewY)\s*\([^()]*\)\s*)+$/;
    const PATH_DATA = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\-\s]+$/;
    const POINT_DATA = /^[0-9eE.,+\-\s]+$/;
    const COLOR_FUNCTION = /^(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.%\s,/]+\s*\)$/i;
    const COLOR_HEX = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
    const COLOR_NAME = /^[a-zA-Z]{3,24}$/;
    const URL_PAINT = /^url\(\s*#([a-zA-Z][a-zA-Z0-9_-]{0,31})\s*\)$/;
    
    class SvgError extends Error {
      constructor(message) {
        super(message);
        this.name = 'SvgError';
      }
    }
    
    /**
     * Validate and canonicalize an SVG string.
     * @param {unknown} source raw SVG text supplied by the model
     * @param {string} [prefix] per-render id namespace (the Client passes React's useId)
     * @returns {{ root: object, nodeCount: number, elementCount: number }}
     * @throws {SvgError} on any malformed, unsupported, or unsafe construct
     */
    function normalizeSvg(source, prefix = 'v') {
      if (typeof source !== 'string') throw new SvgError('svg must be a string');
      const bytes = utf8Bytes(source);
      if (bytes > LIMITS.maxBytes) {
        throw new SvgError(
          'svg is ' + bytes + ' bytes; the limit is ' + LIMITS.maxBytes + ' bytes (24 KB). Remove nodes or shorten path data.',
        );
      }
      const namespace = sanitizePrefix(prefix);
      const parsed = parseDocument(source);
      validateRoot(parsed);
      validateTree(parsed);
      const ids = collectIds(parsed);
      const root = rewriteTree(parsed, namespace, ids);
      return { root, nodeCount: parsed.nodeCount, elementCount: parsed.elementCount };
    }
    
    function utf8Bytes(value) {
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
    
    function sanitizePrefix(value) {
      const cleaned = String(value === undefined || value === null ? '' : value)
        .replace(UUID_LIKE, '')
        .slice(0, 32);
      return cleaned === '' ? 'v' : cleaned;
    }
    
    function fail(message) {
      throw new SvgError(message);
    }
    
    function parseDocument(source) {
      let cursor = 0;
      const length = source.length;
      const root = { type: 'root', name: '#root', children: [], depth: 0 };
      const stack = [root];
      let nodeCount = 0;
      let elementCount = 0;
    
      const top = () => stack[stack.length - 1];
    
      const addNode = (node) => {
        const parent = top();
        if (parent === root) {
          if (root.children.length > 0) fail('svg must contain exactly one root element');
          if (node.type !== 'element' || node.name !== 'svg') fail('the root element must be <svg>');
          node.depth = 1;
        } else {
          node.depth = parent.depth + 1;
          if (node.depth > LIMITS.maxDepth) fail('svg nesting exceeds ' + LIMITS.maxDepth + ' levels');
          if (node.type === 'element' && !allowedParent(node.name, parent.name)) {
            fail('<' + node.name + '> is not allowed inside <' + parent.name + '>');
          }
        }
        nodeCount += 1;
        if (nodeCount > LIMITS.maxNodes) fail('svg has more than ' + LIMITS.maxNodes + ' nodes');
        if (node.type === 'element') elementCount += 1;
        parent.children.push(node);
        return node;
      };
    
      const addText = (raw) => {
        const parent = top();
        if (parent === root || parent.name === 'svg') {
          if (raw.trim() !== '') fail('text is not allowed directly inside <svg>');
          return;
        }
        if (!TEXT_PARENTS.has(parent.name)) {
          if (raw.trim() !== '') fail('text is not allowed inside <' + parent.name + '>');
          if (!WHITESPACE_PARENTS.has(parent.name)) fail('whitespace text is not allowed inside <' + parent.name + '>');
          return;
        }
        if (raw === '') return;
        if (raw.length > LIMITS.maxText) fail('a text node exceeds ' + LIMITS.maxText + ' characters');
        addNode({ type: 'text', value: raw });
      };
    
      while (cursor < length) {
        const nextTag = source.indexOf('<', cursor);
        const textEnd = nextTag === -1 ? length : nextTag;
        if (textEnd > cursor) {
          const raw = decodeEntities(source.slice(cursor, textEnd), 'text');
          checkCharacters(raw, 'text');
          addText(raw);
        }
        if (nextTag === -1) break;
        cursor = nextTag;
    
        if (source.startsWith('<!--', cursor)) fail('XML comments are not allowed');
        if (source.startsWith('<![CDATA[', cursor)) fail('CDATA sections are not allowed');
        if (source.startsWith('<!', cursor)) fail('DOCTYPE and entity declarations are not allowed');
        if (source.startsWith('<?', cursor)) fail('processing instructions are not allowed');
    
        if (source.startsWith('</', cursor)) {
          cursor += 2;
          const name = readName(source, cursor);
          if (name === '') fail('a closing tag has no element name');
          cursor = skipWhitespace(source, cursor + name.length);
          if (source[cursor] !== '>') fail('malformed closing tag </' + name + '>');
          cursor += 1;
          if (stack.length === 1) fail('unexpected closing tag </' + name + '>');
          const open = stack.pop();
          if (open.name !== name) fail('closing tag </' + name + '> does not match <' + open.name + '>');
          continue;
        }
    
        cursor += 1;
        const name = readName(source, cursor);
        if (name === '') fail('a start tag has no element name');
        cursor += name.length;
        if (!ALLOWED.has(name)) fail('unsupported element <' + name + '>');
        if (stack.length === 1 && root.children.length > 0) fail('svg must contain exactly one root element');
    
        const attrs = Object.create(null);
        let selfClosing = false;
        for (;;) {
          cursor = skipWhitespace(source, cursor);
          if (cursor >= length) fail('unclosed start tag <' + name + '>');
          const char = source[cursor];
          if (char === '>') {
            cursor += 1;
            break;
          }
          if (char === '/' && source[cursor + 1] === '>') {
            cursor += 2;
            selfClosing = true;
            break;
          }
          const start = cursor;
          while (cursor < length && !/[\s=/>]/.test(source[cursor])) cursor += 1;
          const attribute = source.slice(start, cursor);
          if (attribute === '') fail('malformed attribute in <' + name + '>');
          if (!/^[A-Za-z_:][A-Za-z0-9_.:-]*$/.test(attribute)) {
            fail('invalid attribute name "' + attribute + '" in <' + name + '>');
          }
          if (Object.prototype.hasOwnProperty.call(attrs, attribute)) {
            fail('duplicate attribute "' + attribute + '" in <' + name + '>');
          }
          cursor = skipWhitespace(source, cursor);
          if (source[cursor] !== '=') fail('attribute "' + attribute + '" in <' + name + '> has no value');
          cursor += 1;
          cursor = skipWhitespace(source, cursor);
          const quote = source[cursor];
          if (quote !== '"' && quote !== "'") fail('attribute "' + attribute + '" in <' + name + '> must be quoted');
          cursor += 1;
          const end = source.indexOf(quote, cursor);
          if (end === -1) fail('unterminated attribute "' + attribute + '" in <' + name + '>');
          const raw = source.slice(cursor, end);
          cursor = end + 1;
          if (raw.includes('<') || raw.includes('>')) fail('attribute "' + attribute + '" contains an angle bracket');
          const value = decodeEntities(raw, 'attribute ' + attribute);
          if (value.includes('<') || value.includes('>')) fail('attribute "' + attribute + '" contains an angle bracket');
          checkCharacters(value, 'attribute ' + attribute);
          if (value.length > LIMITS.maxAttr && attribute !== 'd' && attribute !== 'points') {
            fail('attribute "' + attribute + '" is longer than ' + LIMITS.maxAttr + ' characters');
          }
          attrs[attribute] = value;
        }
    
        const node = addNode({ type: 'element', name, attrs, children: [] });
        if (!selfClosing) stack.push(node);
      }
    
      if (stack.length !== 1) fail('unclosed element <' + top().name + '>');
      if (root.children.length !== 1) fail('svg must contain exactly one root element');
      const documentRoot = root.children[0];
      documentRoot.nodeCount = nodeCount;
      documentRoot.elementCount = elementCount;
      return documentRoot;
    }
    
    function readName(source, start) {
      let cursor = start;
      if (cursor >= source.length || !/[A-Za-z_]/.test(source[cursor])) return '';
      while (cursor < source.length && /[A-Za-z0-9_.:-]/.test(source[cursor])) cursor += 1;
      return source.slice(start, cursor);
    }
    
    function skipWhitespace(source, start) {
      let cursor = start;
      while (cursor < source.length && /\s/.test(source[cursor])) cursor += 1;
      return cursor;
    }
    
    function decodeEntities(value, where) {
      let result = '';
      for (let index = 0; index < value.length; index += 1) {
        const char = value[index];
        if (char !== '&') {
          result += char;
          continue;
        }
        const semicolon = value.indexOf(';', index + 1);
        if (semicolon === -1) fail('unterminated entity in ' + where);
        const body = value.slice(index + 1, semicolon);
        if (body === '') fail('empty entity in ' + where);
        if (body.length > 12) fail('unknown entity &' + body + '; in ' + where);
        if (body[0] === '#') {
          const hex = body[1] === 'x' || body[1] === 'X';
          const digits = body.slice(hex ? 2 : 1);
          if (digits === '' || !(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) {
            fail('invalid numeric entity &' + body + '; in ' + where);
          }
          const codePoint = Number.parseInt(digits, hex ? 16 : 10);
          if (codePoint === 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
            fail('invalid code point in entity &' + body + '; in ' + where);
          }
          result += String.fromCodePoint(codePoint);
        } else if (body === 'amp') result += '&';
        else if (body === 'lt') result += '<';
        else if (body === 'gt') result += '>';
        else if (body === 'quot') result += '"';
        else if (body === 'apos') result += "'";
        else fail('unknown entity &' + body + '; in ' + where);
        index = semicolon;
      }
      return result;
    }
    
    function checkCharacters(value, where) {
      for (const char of value) {
        const code = char.codePointAt(0);
        if (code === 0 || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
          fail('control character in ' + where);
        }
      }
    }
    
    function allowedParent(name, parent) {
      if (parent === 'svg') {
        return ['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'defs'].includes(name);
      }
      if (parent === 'g') {
        return ['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text'].includes(name);
      }
      if (parent === 'text') return name === 'tspan';
      if (parent === 'tspan') return name === 'tspan';
      if (parent === 'defs') return name === 'linearGradient' || name === 'radialGradient';
      if (parent === 'linearGradient' || parent === 'radialGradient') return name === 'stop';
      return false;
    }
    
    function validateRoot(node) {
      if (node.name !== 'svg') fail('the root element must be <svg>');
      if (!Object.prototype.hasOwnProperty.call(node.attrs, 'viewBox')) {
        fail('<svg> must have a viewBox attribute, for example viewBox="0 0 720 320"');
      }
    }
    
    function validateTree(node) {
      if (node.type === 'text') return;
      const allowed = ALLOWED.get(node.name);
      for (const key of Object.keys(node.attrs)) {
        if (/^on/i.test(key)) fail('event handler attribute "' + key + '" is not allowed');
        if (FORBIDDEN_ATTRIBUTES.has(key)) fail('attribute "' + key + '" is not allowed');
        if (key === 'id') {
          validateAttribute(node.name, key, node.attrs[key], node);
          continue;
        }
        if (!allowed.has(key)) {
          delete node.attrs[key];
          continue;
        }
        if (key === 'xmlns' && node.name !== 'svg') {
          delete node.attrs[key];
          continue;
        }
        const value = node.attrs[key];
        validateAttribute(node.name, key, value, node);
      }
      for (const child of node.children) validateTree(child);
    }
    
    function validateAttribute(element, key, value, node) {
      const trimmed = value.trim();
      if (trimmed === '') fail('attribute "' + key + '" on <' + element + '> is empty');
      if (key === 'id') {
        if (!ID_PATTERN.test(trimmed)) {
          fail('id "' + trimmed + '" must match [a-zA-Z][a-zA-Z0-9_-]{0,31}');
        }
        return;
      }
      if (key === 'viewBox') {
        const parts = trimmed.split(/[\s,]+/);
        if (parts.length !== 4 || !parts.every((part) => NUMBER.test(part))) {
          fail('viewBox must contain four numbers');
        }
        const values = parts.map(Number);
        if (!values.every(Number.isFinite) || Math.abs(values[0]) > 1e6 || Math.abs(values[1]) > 1e6) {
          fail('viewBox numbers are out of range');
        }
        if (values[2] <= 0 || values[3] <= 0) fail('viewBox width and height must be positive');
        return;
      }
      if (key === 'xmlns') {
        if (trimmed !== SVG_NS) fail('xmlns must be ' + SVG_NS);
        return;
      }
      if (key === 'd') {
        if (trimmed.length > LIMITS.maxPath) fail('path data exceeds ' + LIMITS.maxPath + ' characters');
        if (!PATH_DATA.test(trimmed)) fail('path data contains unsupported characters');
        return;
      }
      if (key === 'points') {
        if (trimmed.length > LIMITS.maxPoints) fail('points exceed ' + LIMITS.maxPoints + ' characters');
        if (!POINT_DATA.test(trimmed)) fail('points contain unsupported characters');
        if (trimmed.split(/[\s,]+/).filter(Boolean).length < 2) fail('points must contain at least one coordinate pair');
        return;
      }
      if (key === 'transform') {
        if (trimmed.length > 512 || !TRANSFORM.test(trimmed)) fail('transform contains an unsupported function');
        return;
      }
      if (key === 'fill' || key === 'stroke' || key === 'stop-color') {
        validatePaint(element, key, trimmed);
        return;
      }
      if (key === 'fill-opacity' || key === 'stroke-opacity' || key === 'opacity' || key === 'stop-opacity') {
        const percentage = /^([0-9]+(?:\.[0-9]+)?)%$/.exec(trimmed);
        const numeric = NUMBER.test(trimmed) ? Number(trimmed) : undefined;
        const valueNumber = percentage ? Number(percentage[1]) / 100 : numeric;
        if (valueNumber === undefined || !Number.isFinite(valueNumber) || valueNumber < 0 || valueNumber > 1) {
          fail('attribute "' + key + '" on <' + element + '> must be between 0 and 1');
        }
        return;
      }
      if (key === 'font-size') {
        const match = /^([0-9]+(?:\.[0-9]+)?)(?:px)?$/.exec(trimmed);
        if (!match || Number(match[1]) < 6 || Number(match[1]) > 200) {
          fail('font-size on <' + element + '> must be a number between 6 and 200');
        }
        return;
      }
      if (key === 'font-weight') {
        if (!/^(?:normal|bold|[1-9]00)$/.test(trimmed)) fail('font-weight on <' + element + '> must be normal, bold, or 100-900');
        return;
      }
      if (key === 'text-anchor') {
        if (!/^(?:start|middle|end)$/.test(trimmed)) fail('text-anchor must be start, middle, or end');
        return;
      }
      if (key === 'dominant-baseline') {
        if (!/^(?:auto|middle|central|hanging|text-before-edge|alphabetic|ideographic|mathematical)$/.test(trimmed)) {
          fail('dominant-baseline has an unsupported value');
        }
        return;
      }
      if (key === 'stroke-linecap') {
        if (!/^(?:butt|round|square)$/.test(trimmed)) fail('stroke-linecap must be butt, round, or square');
        return;
      }
      if (key === 'stroke-linejoin') {
        if (!/^(?:miter|round|bevel)$/.test(trimmed)) fail('stroke-linejoin must be miter, round, or bevel');
        return;
      }
      if (key === 'fill-rule') {
        if (!/^(?:nonzero|evenodd)$/.test(trimmed)) fail('fill-rule must be nonzero or evenodd');
        return;
      }
      if (key === 'gradientUnits') {
        if (!/^(?:objectBoundingBox|userSpaceOnUse)$/.test(trimmed)) fail('gradientUnits has an unsupported value');
        return;
      }
      if (key === 'offset') {
        if (/^[0-9]+(?:\.[0-9]+)?%$/.test(trimmed)) {
          if (Number(trimmed.slice(0, -1)) > 100) fail('gradient stop offset must be between 0% and 100%');
          return;
        }
        if (NUMBER.test(trimmed) && Number(trimmed) >= 0 && Number(trimmed) <= 1) return;
        fail('gradient stop offset must be between 0 and 1 or 0% and 100%');
      }
      if (key === 'width' || key === 'height' || key === 'rx' || key === 'ry' || key === 'r') {
        if (!LENGTH.test(trimmed)) fail('attribute "' + key + '" on <' + element + '> must be a length');
        return;
      }
      if (key === 'x' || key === 'y' || key === 'x1' || key === 'y1' || key === 'x2' || key === 'y2' || key === 'cx' || key === 'cy' || key === 'fx' || key === 'fy' || key === 'dx' || key === 'dy') {
        if (!NUMBER_LIST.test(trimmed) || trimmed.length > 128) {
          fail('attribute "' + key + '" on <' + element + '> must be a coordinate or coordinate list');
        }
        return;
      }
      if (key === 'stroke-width') {
        if (!LENGTH.test(trimmed)) fail('stroke-width must be a length');
        return;
      }
      fail('attribute "' + key + '" is not supported');
    }
    
    function validatePaint(element, key, value) {
      const reference = URL_PAINT.exec(value);
      if (reference !== null) {
        // Existence is checked after every id has been collected.
        return;
      }
      if (/^url\(/i.test(value)) fail('paint url() on <' + element + '> must be a local fragment: url(#id)');
      if (COLOR_HEX.test(value) || COLOR_FUNCTION.test(value)) return;
      if (COLOR_NAME.test(value)) {
        if (/^(?:url|expression|javascript)$/i.test(value)) fail('paint value "' + value + '" is not allowed');
        return;
      }
      fail('paint value "' + value + '" on <' + element + '> is not a color or url(#id)');
    }
    
    function collectIds(node) {
      const ids = new Set();
      if (node.type === 'text') return ids;
      if (Object.prototype.hasOwnProperty.call(node.attrs, 'id')) {
        const id = node.attrs.id.trim();
        if (ids.has(id)) fail('duplicate id "' + id + '"');
        ids.add(id);
      }
      for (const child of node.children) {
        for (const id of collectIds(child)) {
          if (ids.has(id)) fail('duplicate id "' + id + '"');
          ids.add(id);
        }
      }
      return ids;
    }
    
    function rewriteTree(node, prefix, ids) {
      if (node.type === 'text') return { type: 'text', value: node.value };
      const attrs = Object.create(null);
      for (const key of Object.keys(node.attrs)) {
        const value = node.attrs[key];
        if (key === 'id') attrs.id = prefix + '-' + value.trim();
        else if (key === 'fill' || key === 'stroke' || key === 'stop-color') attrs[key] = rewritePaint(value, prefix, ids, node.name);
        else attrs[key] = value;
      }
      const children = node.children.map((child) => rewriteTree(child, prefix, ids));
      return { type: 'element', name: node.name, attrs, children };
    }
    
    function rewritePaint(value, prefix, ids, element) {
      const reference = URL_PAINT.exec(value);
      if (reference === null) return value;
      const id = reference[1];
      if (!ids.has(id)) fail('<' + element + '> references undefined id #' + id);
      return 'url(#' + prefix + '-' + id + ')';
    }


    /**
     * dsh-ui chart fence parsing and geometry for dsh-visual-output.
     *
     * Pure JavaScript: no DOM, no React, no network. The client build inlines this
     * source beside the SVG normalizer; tests import it directly. A fence renders
     * as a chart only when its body parses to exactly one chart object; every
     * other body, broken or not, stays with the original code-block renderer.
     */
    
    const CHART_LIMITS = Object.freeze({
      hardBytes: 16 * 1024,
      series: 6,
      points: 60,
    });
    
    /** Matches a fence that mentions a chart object, whatever else is wrong with it. */
    const CHART_MARKER = /"type"\s*:\s*"chart"/;
    
    /** Model-facing kind words mapped onto the four drawable kinds. */
    const CHART_KINDS = new Map([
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
     * Whether a fence body mentions a chart object at all.
     * @param {string} code the fence body
     * @returns {boolean} true when the body names a chart type
     */
    function looksLikeChart(code) {
      return typeof code === 'string' && CHART_MARKER.test(code);
    }
    
    function chartUtf8Bytes(value) {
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
    
    /**
     * Remove line and block comments and trailing commas outside string literals.
     * Only repairs that cannot change a value are applied.
     * @param {string} text JSON text
     * @returns {string} the repaired text, or the original when nothing changed
     */
    function relaxJson(text) {
      let out = '';
      let i = 0;
      let changed = false;
      const n = text.length;
      while (i < n) {
        const c = text[i];
        if (c === '"') {
          out += c;
          i += 1;
          while (i < n) {
            const d = text[i];
            out += d;
            i += 1;
            if (d === '\\') {
              if (i < n) {
                out += text[i];
                i += 1;
              }
              continue;
            }
            if (d === '"') break;
          }
          continue;
        }
        if (c === '/' && text[i + 1] === '/') {
          changed = true;
          while (i < n && text[i] !== '\n') i += 1;
          out += ' ';
          continue;
        }
        if (c === '/' && text[i + 1] === '*') {
          changed = true;
          const end = text.indexOf('*/', i + 2);
          i = end === -1 ? n : end + 2;
          out += ' ';
          continue;
        }
        if (c === ',') {
          let j = i + 1;
          while (j < n && /\s/.test(text[j])) j += 1;
          if (text[j] === ']' || text[j] === '}') {
            changed = true;
            out += ' ';
            i = j;
            continue;
          }
        }
        out += c;
        i += 1;
      }
      return changed ? out : text;
    }
    
    /**
     * Parse one dsh-ui fence body into a chart.
     * @param {string} source the fence body
     * @param {{streaming?: boolean}} [options] whether the document still streams
     * @returns {{status: 'ok', chart: object} | {status: 'incomplete'} | {status: 'pass'}}
     *   pass returns the fence to the original code-block renderer.
     */
    function parseDshUiChart(source, options = {}) {
      if (typeof source !== 'string' || source.trim() === '') return { status: 'pass' };
      if (!looksLikeChart(source)) return { status: 'pass' };
      if (chartUtf8Bytes(source) > CHART_LIMITS.hardBytes) return { status: 'pass' };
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
        if (!repaired) return options.streaming ? { status: 'incomplete' } : { status: 'pass' };
      }
      if (json === null || typeof json !== 'object' || Array.isArray(json)) return { status: 'pass' };
      if (json.type !== 'chart') return { status: 'pass' };
      const chart = chartFromJson(json);
      return chart === null ? { status: 'pass' } : { status: 'ok', chart };
    }
    
    /** Validate one decoded chart object, or null when the data does not hold. */
    function chartFromJson(json) {
      const rawKind = json.kind;
      let kind = 'bar';
      if (rawKind !== undefined && rawKind !== null) {
        if (typeof rawKind !== 'string') return null;
        const alias = CHART_KINDS.get(rawKind.toLowerCase());
        if (alias === undefined) return null;
        kind = alias;
      }
      const title = json.title;
      if (title !== undefined && title !== null && typeof title !== 'string') return null;
      const unit = json.unit;
      if (unit !== undefined && unit !== null && typeof unit !== 'string') return null;
      const rawCategories = json.categories;
      if (!Array.isArray(rawCategories) || rawCategories.length === 0 || rawCategories.length > CHART_LIMITS.points) return null;
      const categories = [];
      for (const category of rawCategories) {
        if (typeof category === 'string') categories.push(category);
        else if (typeof category === 'number' && Number.isFinite(category)) categories.push(String(category));
        else return null;
      }
      const rawSeries = json.series;
      if (!Array.isArray(rawSeries) || rawSeries.length === 0 || rawSeries.length > CHART_LIMITS.series) return null;
      if (kind === 'donut' && rawSeries.length > 1) return null;
      const series = [];
      for (const item of rawSeries) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) return null;
        const name = item.name;
        if (name !== undefined && name !== null && typeof name !== 'string') return null;
        const rawValues = item.values;
        if (!Array.isArray(rawValues) || rawValues.length !== categories.length) return null;
        const values = [];
        for (const value of rawValues) {
          if (value === null) {
            values.push(null);
            continue;
          }
          if (typeof value !== 'number' || !Number.isFinite(value)) return null;
          values.push(value);
        }
        series.push({ name: name === undefined || name === null ? undefined : name, values });
      }
      if (kind === 'donut') {
        let total = 0;
        for (const value of series[0].values) {
          if (value === null || value < 0) return null;
          total += value;
        }
        if (!(total > 0)) return null;
      }
      return { kind, title, unit, categories, series };
    }
    
    /** A tick or tooltip number: no separators, at most two decimals. */
    function formatChartNumber(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
      return String(Math.round(value * 100) / 100);
    }
    
    /**
     * A value with its unit; a percent unit stays attached to the number.
     * @param {number|null} value the data value
     * @param {string} [unit] the chart unit
     * @returns {string} the display text
     */
    function withUnit(value, unit) {
      if (value === null || value === undefined) return '—';
      const number = formatChartNumber(value);
      if (unit === undefined || unit === null || unit === '') return number;
      return unit === '%' ? number + '%' : number + ' ' + unit;
    }
    
    /** One display label, cut with an ellipsis when it is too long. */
    function clipLabel(text, max) {
      const value = typeof text === 'string' ? text : '';
      return value.length > max ? value.slice(0, Math.max(0, max - 1)) + '…' : value;
    }
    
    /**
     * About four tidy ticks covering low..high with 1, 2, 2.5, and 5 times a power
     * of ten. Non-finite input, zero span, and extreme magnitude never loop or throw.
     * @param {number} low the lower bound
     * @param {number} high the upper bound
     * @returns {number[]} tick values, ascending
     */
    function niceTicks(low, high) {
      if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1];
      let lo = low;
      let hi = high;
      if (lo === hi) {
        lo = Math.min(0, lo);
        hi = hi === 0 ? 1 : Math.max(0, hi);
      }
      if (lo === hi) hi = lo + 1;
      if (lo > hi) {
        const swap = lo;
        lo = hi;
        hi = swap;
      }
      const raw = (hi - lo) / 4;
      if (!Number.isFinite(raw) || raw <= 0) return [lo, hi];
      const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
      if (!Number.isFinite(magnitude) || magnitude <= 0) return [lo, hi];
      let step = 10 * magnitude;
      for (const scale of [1, 2, 2.5, 5, 10]) {
        if (scale * magnitude >= raw * (1 - 1e-12)) {
          step = scale * magnitude;
          break;
        }
      }
      const start = Math.floor(lo / step + 1e-9) * step;
      const end = Math.ceil(hi / step - 1e-9) * step;
      if (!Number.isFinite(start) || !Number.isFinite(end)) return [lo, hi];
      const ticks = [];
      for (let i = 0; i < 24; i++) {
        const value = start + step * i;
        if (value > end + step / 2) break;
        ticks.push(Number(value.toPrecision(12)));
      }
      return ticks.length < 2 ? [lo, hi] : ticks;
    }
    
    /**
     * The value axis for one chart: bars and rows include zero; lines pad ten percent.
     * @param {number[]} values the finite data values
     * @param {boolean} zero whether zero must be on the axis
     * @returns {number[]} tick values, ascending
     */
    function chartValueAxis(values, zero) {
      const finite = [];
      for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) finite.push(value);
      }
      if (finite.length === 0) return niceTicks(0, 1);
      let low = Infinity;
      let high = -Infinity;
      for (const value of finite) {
        if (value < low) low = value;
        if (value > high) high = value;
      }
      if (zero) return niceTicks(Math.min(0, low), Math.max(0, high));
      let pad = (high - low) * 0.1;
      if (pad === 0 || !Number.isFinite(pad)) pad = Math.abs(high) * 0.1;
      if (pad === 0 || !Number.isFinite(pad)) pad = 1;
      return niceTicks(low - pad, high + pad);
    }
    
    const chartRound1 = (value) => Math.round(value * 10) / 10;
    
    const XY_FRAME = { width: 640, height: 312, x0: 44, x1: 624, y0: 16, y1: 272, labelY: 292 };
    const HBAR_FRAME = { width: 640, x0: 116, x1: 624, y0: 14, rowMax: 26, rowMin: 14, rowBudget: 560 };
    const DONUT_FRAME = { size: 200, outer: 82, inner: 54 };
    
    function chartPoint(cx, cy, r, angle) {
      return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
    }
    
    function chartCoord(value) {
      return String(Math.round(value * 100) / 100);
    }
    
    /** One donut ring segment as a path, from a0 over sweep radians. */
    function donutSlicePath(a0, sweep) {
      const frame = DONUT_FRAME;
      const c = frame.size / 2;
      const a1 = a0 + sweep;
      const large = sweep > Math.PI ? 1 : 0;
      const [x0o, y0o] = chartPoint(c, c, frame.outer, a0);
      const [x1o, y1o] = chartPoint(c, c, frame.outer, a1);
      const [x1i, y1i] = chartPoint(c, c, frame.inner, a1);
      const [x0i, y0i] = chartPoint(c, c, frame.inner, a0);
      return 'M' + chartCoord(x0o) + ' ' + chartCoord(y0o) +
        'A' + frame.outer + ' ' + frame.outer + ' 0 ' + large + ' 1 ' + chartCoord(x1o) + ' ' + chartCoord(y1o) +
        'L' + chartCoord(x1i) + ' ' + chartCoord(y1i) +
        'A' + frame.inner + ' ' + frame.inner + ' 0 ' + large + ' 0 ' + chartCoord(x0i) + ' ' + chartCoord(y0i) +
        'Z';
    }
    
    function xyLayout(chart) {
      const frame = XY_FRAME;
      const values = [];
      for (const series of chart.series) {
        for (const value of series.values) if (value !== null) values.push(value);
      }
      const ticks = chartValueAxis(values, chart.kind !== 'line');
      const yMin = ticks[0];
      const yMax = ticks[ticks.length - 1];
      const span = yMax - yMin !== 0 ? yMax - yMin : 1;
      const yOf = (value) => chartRound1(frame.y1 - ((value - yMin) / span) * (frame.y1 - frame.y0));
      const n = chart.categories.length;
      const bandW = (frame.x1 - frame.x0) / n;
      const centers = [];
      for (let i = 0; i < n; i++) centers.push(chartRound1(frame.x0 + bandW * (i + 0.5)));
      const count = chart.series.length;
      const inner = Math.min(bandW * 0.7, 48);
      const slot = inner / count;
      const gap = count > 1 && slot > 4 ? 1 : 0;
      const barW = Math.max(1, chartRound1(slot - gap));
      const bars = [];
      if (chart.kind === 'bar') {
        const zeroY = yOf(Math.min(Math.max(0, yMin), yMax));
        for (let i = 0; i < n; i++) {
          for (let s = 0; s < count; s++) {
            const value = chart.series[s].values[i];
            if (value === null) continue;
            const y = yOf(value);
            const top = Math.min(y, zeroY);
            const height = Math.abs(zeroY - y);
            if (!(height > 0)) continue;
            bars.push({
              series: s,
              index: i,
              x: chartRound1(centers[i] - inner / 2 + s * slot + gap / 2),
              y: chartRound1(top),
              width: barW,
              height: chartRound1(height),
            });
          }
        }
      }
      const lines = [];
      if (chart.kind === 'line') {
        for (let s = 0; s < count; s++) {
          const segments = [];
          const dots = [];
          let current = [];
          for (let i = 0; i < n; i++) {
            const value = chart.series[s].values[i];
            if (value === null) {
              if (current.length > 0) segments.push(current);
              current = [];
              continue;
            }
            const point = [centers[i], yOf(value)];
            current.push(point);
            dots.push({ series: s, index: i, cx: point[0], cy: point[1] });
          }
          if (current.length > 0) segments.push(current);
          lines.push({ series: s, segments, dots });
        }
      }
      const step = bandW < 34 ? Math.ceil(34 / bandW) : 1;
      const labels = [];
      for (let i = 0; i < n; i++) {
        labels.push({ index: i, x: centers[i], text: clipLabel(chart.categories[i], 10), show: i % step === 0 });
      }
      const hotspots = [];
      for (let i = 0; i < n; i++) {
        hotspots.push({ index: i, x: chartRound1(frame.x0 + bandW * i), y: frame.y0, width: chartRound1(bandW), height: frame.y1 - frame.y0 });
      }
      return {
        kind: chart.kind,
        width: frame.width,
        height: frame.height,
        x0: frame.x0,
        y0: frame.y0,
        x1: frame.x1,
        y1: frame.y1,
        labelY: frame.labelY,
        ticks: ticks.map((value) => ({ value, y: yOf(value), label: formatChartNumber(value) })),
        zeroY: yMin <= 0 && yMax >= 0 && chart.kind === 'bar' ? yOf(0) : null,
        labels,
        bars,
        lines,
        hotspots,
      };
    }
    
    function hbarLayout(chart) {
      const frame = HBAR_FRAME;
      const n = chart.categories.length;
      const count = chart.series.length;
      const values = [];
      for (const series of chart.series) {
        for (const value of series.values) if (value !== null) values.push(value);
      }
      const ticks = chartValueAxis(values, true);
      const xMin = ticks[0];
      const xMax = ticks[ticks.length - 1];
      const span = xMax - xMin !== 0 ? xMax - xMin : 1;
      const xOf = (value) => chartRound1(frame.x0 + ((value - xMin) / span) * (frame.x1 - frame.x0));
      const rowH = Math.max(frame.rowMin, Math.min(frame.rowMax, frame.rowBudget / n));
      const slotH = (rowH - 4) / count;
      const barH = Math.max(2, Math.min(18, slotH - (slotH > 5 ? 1 : 0)));
      const zeroX = xOf(Math.min(Math.max(0, xMin), xMax));
      const rows = [];
      for (let i = 0; i < n; i++) {
        const rowY = chartRound1(frame.y0 + i * rowH);
        const bars = [];
        for (let s = 0; s < count; s++) {
          const value = chart.series[s].values[i];
          if (value === null) continue;
          const xValue = xOf(value);
          bars.push({
            series: s,
            index: i,
            value,
            x: chartRound1(Math.min(xValue, zeroX)),
            y: chartRound1(rowY + 2 + s * slotH + (slotH - barH) / 2),
            width: chartRound1(Math.abs(zeroX - xValue)),
            height: chartRound1(barH),
            end: xValue,
          });
        }
        rows.push({ index: i, y: rowY, height: chartRound1(rowH), label: clipLabel(chart.categories[i], 9), bars });
      }
      const axisY = chartRound1(frame.y0 + n * rowH + 6);
      const tickStep = Math.max(1, Math.ceil(ticks.length / ((frame.x1 - frame.x0) / 40)));
      return {
        kind: 'hbar',
        width: frame.width,
        height: chartRound1(axisY + 30),
        x0: frame.x0,
        x1: frame.x1,
        top: frame.y0,
        bottom: chartRound1(axisY - 6),
        axisY,
        zeroX,
        single: count === 1,
        ticks: ticks.map((value, i) => ({ value, x: xOf(value), label: formatChartNumber(value), show: i % tickStep === 0 })),
        rows,
        hotspots: rows.map((row) => ({ index: row.index, x: frame.x0, y: row.y, width: frame.x1 - frame.x0, height: chartRound1(rowH) })),
      };
    }
    
    function donutLayout(chart) {
      const values = chart.series[0].values;
      let total = 0;
      for (const value of values) total += value === null ? 0 : value;
      let angle = -Math.PI / 2;
      const slices = [];
      for (let i = 0; i < values.length; i++) {
        const value = values[i];
        const share = value === null || total <= 0 ? 0 : value / total;
        const sweep = share <= 0 ? 0 : Math.min(share * Math.PI * 2, Math.PI * 2 - 1e-6);
        slices.push({
          index: i,
          value,
          percent: share * 100,
          path: sweep > 0 ? donutSlicePath(angle, sweep) : null,
        });
        angle += sweep;
      }
      return { kind: 'donut', size: DONUT_FRAME.size, total, slices };
    }
    
    /**
     * Compute the drawing geometry for one parsed chart.
     * @param {object} chart a chart from parseDshUiChart
     * @returns {object} kind-specific geometry for the client renderer
     */
    function chartLayout(chart) {
      if (chart.kind === 'donut') return donutLayout(chart);
      if (chart.kind === 'hbar') return hbarLayout(chart);
      return xyLayout(chart);
    }


    /**
     * dsh-ui component-card fence parsing and normalization for dsh-visual-output.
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
     *
     * The same fence key also carries the genui dialect (@changfenhuang/
     * dsh-genui): a typeless root with an items array, a root naming a
     * genui-only component, a shared component name in the dialect's field shape
     * (text/callout content, row items, steps, chart data), or an array holding a
     * genui-only entry. The three shapes route by content: a dsh-ui card, a
     * genuine chart object (categories, no data field), and a dialect body never
     * claim one another. Dialect components map onto the dsh-ui node vocabulary
     * where one exists (stat to metric, card to a titled group, chart data to an
     * embedded chart) and onto dedicated node types otherwise (list, kv, table,
     * timeline, progress, codeBlock, badge, tag, avatar, tabs, accordion,
     * carousel, gallery, image); interactive widgets aggregate into one
     * interactive tag and undrawable figures fall back to their source.
     */
    
    
    const CARD_LIMITS = Object.freeze({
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
    
    /** Component words that only the genui dialect uses (shared names route by shape). */
    const GENUI_ONLY = new Set([
      'stat', 'badge', 'progress', 'list', 'table', 'keyvalue', 'avatar', 'image', 'json',
      'code', 'icon', 'blocks', 'plot', 'echart', 'button', 'input', 'select', 'checkbox',
      'radio', 'switch', 'slider', 'textarea', 'submit', 'quiz', 'hero', 'card', 'col',
      'grid', 'carousel', 'timeline', 'image-group', 'copy', 'link', 'breadcrumb', 'divider',
      'spacer', 'arrow', 'tabs', 'accordion', 'diff', 'mermaid', 'diagram', 'svg', 'scene3d',
      'file-tree', 'map', 'audio', 'video',
    ]);
    
    /** Matches a fence that names a genui-only component, whatever else is wrong with it. */
    const GENUI_TYPE_MARKER = new RegExp('"type"\\s*:\\s*"(?:' + Array.from(GENUI_ONLY).join('|') + ')"');
    
    /** A fence naming a chart with a data field: the dialect's chart shape, not a plain chart. */
    const CHART_TYPE_MARKER = /"type"\s*:\s*"chart"/;
    const GENUI_DATA_MARKER = /"data"\s*:/;
    const GENUI_ITEMS_MARKER = /"items"\s*:/;
    
    /** Interactive widgets that aggregate into one interactive tag. */
    const GENUI_INTERACTIVE = new Set([
      'button', 'input', 'select', 'checkbox', 'radio', 'switch', 'slider', 'textarea', 'submit', 'quiz',
    ]);
    
    /** Figure components the desktop build cannot draw; they try the chart mapping first. */
    const GENUI_FIGURE = new Set([
      'echart', 'plot', 'svg', 'diagram', 'blocks', 'mermaid', 'scene3d', 'file-tree', 'map', 'audio', 'video',
    ]);
    
    /** Badge tone words of the dialect mapped onto the display tones. */
    const GENUI_BADGE_TONES = new Map([
      ['success', 'good'],
      ['warn', 'warn'],
      ['danger', 'bad'],
    ]);
    
    /** Avatar colors must be plain hex; anything else falls back to the theme color. */
    const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
    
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
     * Whether a fence body names a card this layer might claim: a dsh-ui
     * component, a genui-only component, a body with an items field, or a chart
     * in the dialect's data shape. The exact routing happens after the parse;
     * this gate only decides whether parsing is worth the attempt.
     * @param {string} code the fence body
     * @returns {boolean} true when the body names a claimable shape
     */
    function looksLikeCard(code) {
      if (typeof code !== 'string') return false;
      if (CARD_MARKER.test(code) || GENUI_TYPE_MARKER.test(code) || GENUI_ITEMS_MARKER.test(code)) {
        return true;
      }
      return CHART_TYPE_MARKER.test(code) && GENUI_DATA_MARKER.test(code);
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
    function formatMetricValue(value) {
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
    function parseDshUiCards(source, options = {}) {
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
      if (isGenuiJson(json)) {
        const node = genuiToView(json);
        if (node === null) return { status: 'pass' };
        return { status: 'ok', node, notes: collectNotes(node.children) };
      }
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
          } else if (node.type === 'stack' || node.type === 'row' || node.type === 'group') {
            walk(node.children);
          } else if (node.type === 'tabs') {
            for (const tab of node.tabs) walk(tab.children);
          } else if (node.type === 'accordion') {
            for (const item of node.items) walk(item.children);
          } else if (node.type === 'carousel') {
            walk(node.items);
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
    function textParagraphs(text) {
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
    function cardReplyText(parts) {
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
    
    /* ------------------------------------------------------------------ *
     * genui dialect mapping
     * ------------------------------------------------------------------ */
    
    /**
     * Whether a parsed fence body is the genui dialect: an array holding a
     * genui-only entry, a typeless root with an items array, a root naming a
     * genui-only component, or a shared component name in the dialect's field
     * shape.
     * @param {unknown} json the parsed fence body
     * @returns {boolean} true when the body is dialect input
     */
    function isGenuiJson(json) {
      if (Array.isArray(json)) {
        return json.some((entry) => entry !== null && typeof entry === 'object' && GENUI_ONLY.has(entry.type));
      }
      if (json === null || typeof json !== 'object' || Array.isArray(json)) return false;
      const type = json.type;
      if (type === null || type === undefined) return Array.isArray(json.items);
      if (typeof type !== 'string') return false;
      if (GENUI_ONLY.has(type)) return true;
      if ((type === 'text' || type === 'callout') && typeof json.content === 'string'
        && (json.text === null || json.text === undefined)) return true;
      if (type === 'row' && Array.isArray(json.items)
        && (json.children === null || json.children === undefined)) return true;
      if (type === 'steps' && Array.isArray(json.steps)
        && (json.items === null || json.items === undefined)) return true;
      if (type === 'chart' && Array.isArray(json.data)
        && (json.categories === null || json.categories === undefined)) return true;
      return false;
    }
    
    /** The children of a dialect container; damage degrades to empty. */
    function genuiChildren(items) {
      if (!Array.isArray(items)) return [];
      const children = [];
      for (const item of items) {
        const node = genuiNode(item);
        if (node !== null) children.push(node);
      }
      return children;
    }
    
    /** One inline data: URI image src, or null when the src is not an inline image. */
    function inlineImageSrc(value) {
      return typeof value === 'string' && value.slice(0, 11) === 'data:image/' ? value : null;
    }
    
    /**
     * The source fallback for a component the desktop build cannot draw: the
     * component's own code field when it has one, the whole node as JSON
     * otherwise.
     * @param {object} raw the dialect component object
     * @param {string} type the component word, for the language chip
     * @returns {object} a codeBlock node
     */
    function genuiSourceNode(raw, type) {
      if (typeof raw.code === 'string' && raw.code !== '') {
        const lang = typeof raw.lang === 'string' && raw.lang !== '' ? clip(raw.lang, 12) : type;
        return { type: 'codeBlock', lang, code: raw.code };
      }
      return { type: 'codeBlock', lang: 'json', code: JSON.stringify(raw, null, 2) };
    }
    
    /**
     * The chart mapping shared by the dialect's chart and figure components:
     * data entries become one single series, an explicit series array wins, and
     * missing categories fall back to the series index. Returns null when the
     * component holds no chart data at all, and a broken row when the shape is
     * present but does not hold.
     * @param {object} raw the dialect component object
     * @returns {object|null} the chart node, or null
     */
    function genuiChartNode(raw) {
      const categories = [];
      const values = [];
      if (Array.isArray(raw.data)) {
        for (const entry of raw.data) {
          if (entry !== null && typeof entry === 'object') {
            categories.push(String(entry.label === null || entry.label === undefined
              ? (entry.name === null || entry.name === undefined ? '' : entry.name) : entry.label));
            values.push(entry.value);
          } else {
            categories.push('');
            values.push(entry);
          }
        }
      }
      let series = null;
      if (Array.isArray(raw.series) && raw.series.length > 0) {
        series = [];
        for (const item of raw.series) {
          const source = item !== null && typeof item === 'object' && !Array.isArray(item) ? item : {};
          const data = Array.isArray(source.data) ? source.data
            : (Array.isArray(source.values) ? source.values : []);
          const name = source.name === null || source.name === undefined
            ? (source.label === null || source.label === undefined ? null : clip(String(source.label), 40))
            : clip(String(source.name), 40);
          series.push({
            name,
            values: data.map((entry) => (entry !== null && typeof entry === 'object' ? entry.value : entry)),
          });
        }
        if (categories.length === 0 && series.length > 0) {
          for (let index = 0; index < series[0].values.length; index += 1) {
            categories.push(String(index + 1));
          }
        }
      } else if (values.length > 0 || Array.isArray(raw.data)) {
        series = [{ name: null, values }];
      }
      if (series === null) return null;
      return chartNode({
        kind: raw.kind === 'bars' ? 'bar' : raw.kind,
        categories,
        series,
        unit: raw.unit,
      });
    }
    
    /** One display text for a table cell: objects give their text/value/label. */
    function tableCellText(cell) {
      if (cell === null || cell === undefined) return '';
      if (typeof cell === 'object') {
        return String(cell.text === null || cell.text === undefined
          ? (cell.value === null || cell.value === undefined
            ? (cell.label === null || cell.label === undefined ? '' : cell.label)
            : cell.value) : cell.text);
      }
      return String(cell);
    }
    
    /** The unified-diff text of a diff component, from code or record entries. */
    function genuiDiffText(raw) {
      if (typeof raw.code === 'string') return raw.code;
      if (!Array.isArray(raw.diffs)) return '';
      const lines = [];
      for (const entry of raw.diffs) {
        const source = entry !== null && typeof entry === 'object' ? entry : {};
        const path = String(source.path === null || source.path === undefined ? '' : source.path);
        lines.push('--- ' + path);
        lines.push('+++ ' + path);
        lines.push('-' + String(source.oldText === null || source.oldText === undefined ? '' : source.oldText));
        lines.push('+' + String(source.newText === null || source.newText === undefined ? '' : source.newText));
      }
      return lines.join('\n');
    }
    
    /** The metric approximation of a stat or hero: delta becomes caption and tone. */
    function genuiStatNode(raw, name) {
      const labelMissing = (raw.label === null || raw.label === undefined)
        && (raw.title === null || raw.title === undefined);
      if (labelMissing) return { type: 'broken', name };
      const value = formatMetricValue(raw.value);
      if (value === null) return { type: 'broken', name };
      const label = clip(String(raw.label === null || raw.label === undefined ? raw.title : raw.label), 40);
      const delta = raw.delta === null || raw.delta === undefined ? null : String(raw.delta);
      return {
        type: 'metric',
        label,
        value,
        tone: delta === null ? null : (delta.charAt(0) === '-' ? 'bad' : 'good'),
        caption: delta === null ? null : clip(delta, 40),
      };
    }
    
    /** The steps of the dialect: statuses derive from the current index. */
    function genuiStepsNode(raw) {
      const steps = Array.isArray(raw.steps) ? raw.steps : null;
      if (steps === null || steps.length === 0) return { type: 'broken', name: 'steps' };
      const current = typeof raw.current === 'number' && Number.isFinite(raw.current) ? raw.current : -1;
      const items = steps.map((step, index) => {
        const source = step !== null && typeof step === 'object' ? step : {};
        return {
          label: clip(String(source.title === null || source.title === undefined ? '' : source.title), 60),
          status: index < current ? 'done' : index === current ? 'current' : 'todo',
          detail: source.desc === null || source.desc === undefined ? null : clip(String(source.desc), 80),
        };
      });
      return { type: 'steps', items };
    }
    
    /**
     * Normalize one dialect component onto the view vocabulary. Unknown
     * components become gray skip rows, damaged required fields become broken
     * rows naming the component, and an entry without a component word
     * contributes nothing at all.
     * @param {unknown} raw one child value from the dialect JSON
     * @returns {object|null} the normalized node, or null when it skips
     */
    function genuiNode(raw) {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return null;
      }
      const type = raw.type;
      if (typeof type !== 'string') return null;
      switch (type) {
        case 'text':
          return {
            type: 'text',
            text: String(raw.content === null || raw.content === undefined ? '' : raw.content),
            tone: toneOf(raw.tone),
          };
        case 'row':
        case 'col':
        case 'grid':
          return { type: 'row', children: genuiChildren(raw.items) };
        case 'card':
          return {
            type: 'group',
            title: typeof raw.title === 'string' && raw.title.trim() !== '' ? raw.title : null,
            children: genuiChildren(raw.items),
          };
        case 'hero':
        case 'stat':
          return genuiStatNode(raw, type);
        case 'callout': {
          let tone = toneOf(raw.tone);
          if (tone !== 'good' && tone !== 'warn' && tone !== 'bad' && tone !== 'info') tone = 'info';
          return {
            type: 'callout',
            tone,
            title: raw.title === null || raw.title === undefined ? null : String(raw.title),
            text: raw.content === null || raw.content === undefined ? '' : String(raw.content),
          };
        }
        case 'steps':
          return genuiStepsNode(raw);
        case 'chart': {
          const node = genuiChartNode(raw);
          return node === null ? { type: 'broken', name: 'chart' } : node;
        }
        case 'list': {
          const entries = Array.isArray(raw.items) ? raw.items : null;
          if (entries === null || entries.length === 0) return { type: 'broken', name: 'list' };
          const items = entries.map((entry) => {
            const source = entry !== null && typeof entry === 'object' ? entry : {};
            const title = source.title === null || source.title === undefined
              ? (source.label === null || source.label === undefined
                ? (source.name === null || source.name === undefined ? '' : source.name)
                : source.label)
              : source.title;
            return {
              title: clip(String(title), 60),
              desc: source.desc === null || source.desc === undefined
                ? (source.description === null || source.description === undefined ? null : clip(String(source.description), 160))
                : clip(String(source.desc), 160),
              trailing: source.trailing === null || source.trailing === undefined ? null : clip(String(source.trailing), 40),
              icon: source.icon === null || source.icon === undefined ? null : clip(String(source.icon), 24),
            };
          });
          return { type: 'list', items };
        }
        case 'keyvalue': {
          const holder = raw.pairs !== null && raw.pairs !== undefined ? raw.pairs
            : (raw.items !== null && raw.items !== undefined ? raw.items
              : (raw.rows !== null && raw.rows !== undefined ? raw.rows
                : (raw.entries !== null && raw.entries !== undefined ? raw.entries : null)));
          const entries = Array.isArray(holder) ? holder : null;
          if (entries === null || entries.length === 0) return { type: 'broken', name: 'keyvalue' };
          const pairs = entries.map((entry) => {
            const source = entry !== null && typeof entry === 'object' ? entry : {};
            return {
              k: clip(String(source.key === null || source.key === undefined
                ? (source.label === null || source.label === undefined ? '' : source.label) : source.key), 60),
              v: clip(String(source.value === null || source.value === undefined ? '' : source.value), 120),
            };
          });
          return { type: 'kv', pairs };
        }
        case 'table': {
          const rawColumns = raw.columns !== null && raw.columns !== undefined ? raw.columns : raw.headers;
          const rawRows = raw.rows !== null && raw.rows !== undefined ? raw.rows
            : (raw.data !== null && raw.data !== undefined ? raw.data : raw.items);
          if (!Array.isArray(rawColumns) || rawColumns.length === 0
            || !Array.isArray(rawRows) || rawRows.length === 0) return { type: 'broken', name: 'table' };
          const columns = rawColumns.map((column) => clip(String(column === null || column === undefined ? '' : column), 40));
          const rows = rawRows.map((row) => {
            const cells = Array.isArray(row) ? row : [row];
            return cells.map((cell) => clip(tableCellText(cell), 200));
          });
          return { type: 'table', columns, rows };
        }
        case 'timeline': {
          const entries = Array.isArray(raw.items) ? raw.items : null;
          if (entries === null || entries.length === 0) return { type: 'broken', name: 'timeline' };
          const items = entries.map((entry) => {
            const source = entry !== null && typeof entry === 'object' ? entry : {};
            return {
              time: source.time === null || source.time === undefined ? null : clip(String(source.time), 24),
              title: clip(String(source.title === null || source.title === undefined ? '' : source.title), 60),
              desc: source.desc === null || source.desc === undefined ? null : clip(String(source.desc), 160),
            };
          });
          return { type: 'timeline', items };
        }
        case 'progress': {
          const candidate = raw.percent !== null && raw.percent !== undefined ? raw.percent : raw.value;
          const parsed = typeof candidate === 'number' ? candidate : parseFloat(String(candidate));
          const percent = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 0;
          return {
            type: 'progress',
            percent,
            label: raw.label === null || raw.label === undefined ? null : clip(String(raw.label), 60),
            valueLabel: raw.valueLabel === null || raw.valueLabel === undefined ? null : clip(String(raw.valueLabel), 40),
            shape: raw.variant === 'ring' ? 'ring' : 'bar',
          };
        }
        case 'code':
          return {
            type: 'codeBlock',
            lang: typeof raw.lang === 'string' && raw.lang !== '' ? clip(raw.lang, 12) : 'text',
            code: String(raw.code !== null && raw.code !== undefined ? raw.code
              : (raw.content !== null && raw.content !== undefined ? raw.content
                : (raw.text !== null && raw.text !== undefined ? raw.text : ''))),
          };
        case 'copy':
          return {
            type: 'codeBlock',
            lang: typeof raw.lang === 'string' && raw.lang !== '' ? clip(raw.lang, 12) : 'text',
            code: String(raw.text !== null && raw.text !== undefined ? raw.text
              : (raw.code !== null && raw.code !== undefined ? raw.code
                : (raw.content !== null && raw.content !== undefined ? raw.content : ''))),
          };
        case 'json': {
          const value = raw.value !== null && raw.value !== undefined ? raw.value : raw.data;
          return { type: 'codeBlock', lang: 'json', code: JSON.stringify(value, null, 2) };
        }
        case 'diff':
          return { type: 'codeBlock', lang: 'diff', code: genuiDiffText(raw), diff: true };
        case 'badge':
          return {
            type: 'badge',
            text: clip(String(raw.label === null || raw.label === undefined ? '' : raw.label), 24),
            tone: typeof raw.tone === 'string' ? (GENUI_BADGE_TONES.get(raw.tone.toLowerCase()) || null) : null,
          };
        case 'arrow': {
          const label = raw.label === null || raw.label === undefined ? null : String(raw.label);
          return { type: 'tag', text: label !== null ? label : (raw.dir === 'down' ? '↓' : '→') };
        }
        case 'icon': {
          const label = raw.label === null || raw.label === undefined ? null : String(raw.label);
          return { type: 'tag', text: label !== null ? label : '◆' };
        }
        case 'avatar':
          return {
            type: 'avatar',
            name: clip(String(raw.name === null || raw.name === undefined ? '' : raw.name), 40),
            color: typeof raw.color === 'string' && HEX_COLOR.test(raw.color) ? raw.color : null,
          };
        case 'link':
          return {
            type: 'text',
            text: String(raw.label === null || raw.label === undefined
              ? (raw.text === null || raw.text === undefined ? '' : raw.text) : raw.label),
            tone: null,
          };
        case 'breadcrumb': {
          const entries = Array.isArray(raw.items) ? raw.items : [];
          const parts = [];
          for (const entry of entries) {
            if (entry === null || entry === undefined) continue;
            const label = typeof entry === 'object'
              ? String(entry.label === null || entry.label === undefined ? '' : entry.label)
              : String(entry);
            if (label !== '') parts.push(label);
          }
          return { type: 'text', text: parts.join(' / '), tone: null };
        }
        case 'divider':
          return { type: 'divider' };
        case 'spacer':
          return { type: 'spacer', h: 8 };
        case 'tabs': {
          const holders = Array.isArray(raw.tabs) ? raw.tabs : (Array.isArray(raw.items) ? raw.items : null);
          if (holders === null || holders.length === 0) return { type: 'broken', name: 'tabs' };
          const tabs = holders.map((holder) => {
            const source = holder !== null && typeof holder === 'object' ? holder : {};
            const label = source.label === null || source.label === undefined
              ? (source.title === null || source.title === undefined ? '' : source.title)
              : source.label;
            const items = source.items !== null && source.items !== undefined ? source.items : source.content;
            return { label: clip(String(label), 24), children: genuiChildren(items) };
          });
          return { type: 'tabs', tabs };
        }
        case 'accordion': {
          const holders = Array.isArray(raw.items) ? raw.items : null;
          if (holders === null || holders.length === 0) return { type: 'broken', name: 'accordion' };
          const items = holders.map((holder) => {
            const source = holder !== null && typeof holder === 'object' ? holder : {};
            const title = source.title === null || source.title === undefined
              ? (source.desc === null || source.desc === undefined ? '' : source.desc)
              : source.title;
            return { title: clip(String(title), 60), children: genuiChildren(source.items) };
          });
          return { type: 'accordion', items };
        }
        case 'carousel': {
          const entries = Array.isArray(raw.items) ? raw.items : null;
          if (entries === null || entries.length === 0) return { type: 'broken', name: 'carousel' };
          const items = [];
          for (const entry of entries) {
            const node = genuiNode(entry);
            if (node !== null) items.push(node);
          }
          return { type: 'carousel', items };
        }
        case 'image': {
          const src = inlineImageSrc(raw.src);
          if (src === null) return genuiSourceNode(raw, 'image');
          return {
            type: 'image',
            src,
            alt: raw.alt === null || raw.alt === undefined ? '' : clip(String(raw.alt), 80),
          };
        }
        case 'image-group': {
          const entries = Array.isArray(raw.items) ? raw.items : [];
          const images = [];
          for (const entry of entries) {
            const candidate = entry !== null && typeof entry === 'object' ? entry.src : entry;
            const src = inlineImageSrc(candidate);
            if (src !== null) images.push(src);
          }
          if (images.length === 0) return genuiSourceNode(raw, 'image-group');
          return { type: 'gallery', items: images };
        }
        default:
          break;
      }
      if (GENUI_INTERACTIVE.has(type)) return { type: 'interactiveTag' };
      if (GENUI_FIGURE.has(type)) {
        const node = genuiChartNode(raw);
        if (node !== null && node.type !== 'broken') return node;
        return genuiSourceNode(raw, type);
      }
      return { type: 'unknown', name: type };
    }
    
    /**
     * Assemble the dialect root into a view stack: an array is its item list, a
     * typeless root contributes title and items, a typed root is one component.
     * Runs of interactive widgets aggregate into single interactive tags. A
     * view with neither content nor a title hands the fence back.
     * @param {object} json the parsed dialect body
     * @returns {object|null} the stack node, or null when nothing is drawable
     */
    function genuiToView(json) {
      let title = null;
      let items;
      if (Array.isArray(json)) {
        items = json;
      } else if (json.type === null || json.type === undefined) {
        items = Array.isArray(json.items) ? json.items : [];
        title = typeof json.title === 'string' && json.title.trim() !== '' ? json.title : null;
      } else {
        items = [json];
      }
      const children = [];
      let pendingInteractive = false;
      for (const raw of items) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const node = genuiNode(raw);
        if (node === null) continue;
        if (node.type === 'interactiveTag') {
          pendingInteractive = true;
          continue;
        }
        if (pendingInteractive) {
          children.push({ type: 'interactiveTag' });
          pendingInteractive = false;
        }
        children.push(node);
      }
      if (pendingInteractive) children.push({ type: 'interactiveTag' });
      if (children.length === 0 && title === null) return null;
      return { type: 'stack', title, children };
    }


    const NS = 'dsh-visual-output';
    const SLOT = 'tool.call.toolview';
    const TOOL = 'show_visual';
    const FENCE = 'conversation.chat.markdown.fence';
    const FENCE_KEY = 'dsh-ui';
    const VISUAL_FENCE_KEY = 'dsh-visual';
    const MERMAID_FENCE_KEY = 'mermaid';

    /** The one mermaid version every CDN source in the chain serves. */
    const MERMAID_VERSION = '11.4.1';

    /** The CDN chain, in fallback order. */
    const MERMAID_URLS = [
      'https://registry.npmmirror.com/mermaid/' + MERMAID_VERSION + '/files/dist/mermaid.min.js',
      'https://cdn.jsdelivr.net/npm/mermaid@' + MERMAID_VERSION + '/dist/mermaid.min.js',
      'https://unpkg.com/mermaid@' + MERMAID_VERSION + '/dist/mermaid.min.js',
    ];
    const CHART_COLORS = ['#4f83f2', '#23b5a5', '#e0a63f', '#dd5c5c', '#8f7ce6', '#38a8e0'];
    const TAGS = {
      svg: 'svg',
      g: 'g',
      path: 'path',
      rect: 'rect',
      circle: 'circle',
      ellipse: 'ellipse',
      line: 'line',
      polyline: 'polyline',
      polygon: 'polygon',
      text: 'text',
      tspan: 'tspan',
      defs: 'defs',
      linearGradient: 'linearGradient',
      radialGradient: 'radialGradient',
      stop: 'stop',
    };

    const zh = {
      untitled: '可视化',
      badge: 'SVG',
      drawing: '正在绘图…',
      progress: '已接收',
      failed: '这张图没有渲染',
      failedHint: '模型可以修改 SVG 后重试。',
      noPayload: '没有收到 SVG 内容。',
      notRendered: '这张图未被接受，因此没有显示。',
      boundary: '这张图无法显示。',
      cardAnswered: '已回答',
      cardExpired: '已过期',
      cardWaiting: '等待回答',
      cardSingle: '单选',
      cardMulti: '多选',
      cardSubmit: '提交选择',
      cardResend: '让它重发',
      cardInteractive: '可交互内容',
      mermaidOffline: '图表渲染需要联网，当前显示源码',
      mermaidPreview: '预览',
      mermaidFullscreen: '全屏',
      mermaidSource: '源码',
      mermaidClose: '退出全屏',
    };
    const en = {
      untitled: 'Visual',
      badge: 'SVG',
      drawing: 'Drawing…',
      progress: 'Received',
      failed: 'This visual did not render',
      failedHint: 'The model can fix the SVG and try again.',
      noPayload: 'No SVG payload was received.',
      notRendered: 'This visual was rejected, so it was not shown.',
      boundary: 'This visual could not be displayed.',
      cardAnswered: 'Answered',
      cardExpired: 'Expired',
      cardWaiting: 'Awaiting answer',
      cardSingle: 'Single choice',
      cardMulti: 'Multi-select',
      cardSubmit: 'Submit choices',
      cardResend: 'Ask it to resend',
      cardInteractive: 'Interactive content',
      mermaidOffline: 'Rendering this diagram requires a network connection; the source is shown',
      mermaidPreview: 'Preview',
      mermaidFullscreen: 'Fullscreen',
      mermaidSource: 'Source',
      mermaidClose: 'Exit fullscreen',
    };

    const CSS = [
      '.dsv-card{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-head{display:flex;align-items:center;gap:8px;padding:10px 12px 0;color:var(--dsw-alias-label-primary);',
      'font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px}',
      '.dsv-mark{flex:none;display:inline-flex;color:var(--dsw-alias-label-caption)}',
      '.dsv-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.dsv-kind{flex:none;margin-left:auto;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px;',
      'letter-spacing:.02em}',
      '.dsv-canvas{margin:8px 12px 0;padding:8px;background:#fff;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);overflow:hidden}',
      '.dsv-svg{display:block;width:100%;height:auto;font-family:inherit}',
      '.dsv-caption{padding:8px 12px 10px;color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px;',
      'overflow-wrap:anywhere}',
      '.dsv-skeleton{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;',
      'min-height:180px;padding:16px;background:#fff;border-radius:inherit;overflow:hidden}',
      '.dsv-skeleton::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 20%,',
      'rgba(31,35,40,.055) 45%,transparent 70%);animation:dsv-sweep 1.5s ease-in-out infinite}',
      '.dsv-skel-line{height:10px;border-radius:5px;background:#eef1f4}',
      '.dsv-skel-line[data-w="80"]{width:80%}.dsv-skel-line[data-w="55"]{width:55%}.dsv-skel-line[data-w="35"]{width:35%}',
      '.dsv-loading{position:relative;color:#57606a;font-size:12px;line-height:18px}',
      '.dsv-progress{position:relative;color:#8b949e;font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}',
      '@keyframes dsv-sweep{0%{transform:translateX(-100%)}100%{transform:translateX(100%)}}',
      '@media (prefers-reduced-motion:reduce){.dsv-skeleton::before{animation:none}}',
      '.dsv-error{display:flex;flex-direction:column;gap:2px;margin:8px 12px 10px;padding:10px 12px;',
      'border:.5px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-md,8px);',
      'background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 7%,transparent)}',
      '.dsv-error-title{color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-weight:600}',
      '.dsv-error-body{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.dsv-error-hint{color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}',
      '.dsv-chart{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-chart-title{padding:10px 12px 0;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsv-chart-head{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;padding:8px 12px 0}',
      '.dsv-ct-key{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsv-ct-swatch{flex:none;width:10px;height:10px;border-radius:3px}',
      '.dsv-ct-swatch-line{width:12px;height:3px;border-radius:2px}',
      '.dsv-ct-unit{margin-left:auto;color:var(--dsw-alias-label-caption);font-size:11px;line-height:16px}',
      '.dsv-chart-body{margin:8px 12px 0;padding:8px}',
      '.dsv-chart-plot{position:relative}',
      '.dsv-chart-svg{display:block;width:100%;height:auto;font-family:inherit}',
      '.dsv-ct-grid{stroke:var(--dsw-alias-border-l1)}',
      '.dsv-ct-axis{stroke:var(--dsw-alias-border-l2)}',
      '.dsv-ct-tick{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-cat{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-val{font-size:11px;fill:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-hot{position:absolute;appearance:none;background:transparent;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:default;border-radius:4px}',
      '.dsv-ct-hot:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsv-ct-tip{position:absolute;left:50%;bottom:calc(100% + 6px);transform:translateX(-50%);display:none;flex-direction:column;gap:1px;padding:6px 10px;background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md,8px);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;white-space:nowrap;pointer-events:none;box-shadow:0 4px 16px rgba(9,12,20,.14)}',
      '.dsv-ct-hot:hover .dsv-ct-tip,.dsv-ct-hot:focus-visible .dsv-ct-tip{display:flex}',
      '.dsv-ct-hot[data-side="start"] .dsv-ct-tip{left:0;transform:none}',
      '.dsv-ct-hot[data-side="end"] .dsv-ct-tip{left:auto;right:0;transform:none}',
      '.dsv-ct-tip-cat{font-weight:600}',
      '.dsv-ct-tip-line{color:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-slice{stroke:var(--dsw-alias-bg-layer-1);stroke-width:1;outline:none}',
      '.dsv-ct-slice:hover{opacity:.85}',
      '.dsv-ct-slice:focus-visible{stroke:var(--dsw-alias-label-primary);stroke-width:2}',
      '.dsv-ct-donut{display:flex;align-items:center;gap:16px}',
      '.dsv-ct-donut-svg{flex:none;width:180px;max-width:44%;height:auto}',
      '.dsv-ct-donut-legend{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1}',
      '.dsv-ct-drow{display:flex;align-items:center;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dsv-ct-dname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsv-ct-dval{margin-left:auto;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.dsv-chart-skeleton{min-height:220px;background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px)}',
      '.dsv-cards{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsv-cards-title{padding:10px 12px 0;color:var(--dsw-alias-label-primary);font-size:var(--dsh-content-font-size-secondary,13px);',
      'line-height:20px;font-weight:600;overflow-wrap:anywhere}',
      '.dsv-cards-body{padding:8px 12px 10px;display:flex;flex-direction:column;min-width:0}',
      '.dsv-cards-skeleton{min-height:140px;margin:6px 0;background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px)}',
      '.dsv-cards-source{margin:8px 12px;padding:10px 12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);font-family:ui-monospace,Consolas,monospace;font-size:12px;line-height:1.55;',
      'color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-all;max-height:220px;overflow:auto}',
      '.dsv-cards-resend{align-self:flex-start;margin:0 12px 12px;border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 55%,transparent);',
      'color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:var(--dsw-radius-md,8px);',
      'padding:6px 16px;font:inherit;font-size:13px;cursor:pointer}',
      '.dsv-cards-resend:disabled{opacity:.55;cursor:default}',
      '.dsv-cards-resend:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-tone-good{--dsvc-c:var(--dsw-alias-state-success-primary)}',
      '.dsvc-tone-warn{--dsvc-c:var(--dsw-alias-state-warn-primary)}',
      '.dsvc-tone-bad{--dsvc-c:var(--dsw-alias-state-error-primary)}',
      '.dsvc-tone-info{--dsvc-c:var(--dsw-alias-state-business-primary)}',
      '.dsvc-tone-muted{--dsvc-c:var(--dsw-alias-label-secondary)}',
      '.dsvc-stack{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.dsvc-row{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}',
      '.dsvc-row-cell{flex:1 1 var(--dsvc-minw,160px);min-width:0}',
      '.dsvc-text{font-size:var(--dsh-content-font-size-secondary,14px);color:var(--dsw-alias-label-primary);line-height:22px;overflow-wrap:anywhere}',
      '.dsvc-text p{margin:0 0 6px}.dsvc-text p:last-child{margin-bottom:0}',
      '.dsvc-text b{font-weight:600}',
      '.dsvc-text code{font-family:ui-monospace,Consolas,monospace;font-size:.86em;background:var(--dsw-alias-markdown-inline-code);padding:1px 5px;border-radius:5px}',
      '.dsvc-text mark{background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 25%,transparent);color:inherit;padding:0 3px;border-radius:3px}',
      '.dsvc-text.dsvc-tone-good{color:var(--dsw-alias-state-success-primary)}',
      '.dsvc-text.dsvc-tone-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.dsvc-text.dsvc-tone-bad{color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-text.dsvc-tone-info{color:var(--dsw-alias-state-business-primary)}',
      '.dsvc-text.dsvc-tone-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsvc-metric{padding:2px 0}',
      '.dsvc-metric-lbl{display:flex;align-items:center;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
      'white-space:nowrap;overflow:hidden}',
      '.dsvc-metric-lbl-t{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.dsvc-metric-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsvc-c,var(--dsw-alias-label-primary))}',
      '.dsvc-metric-val{margin-top:4px;font-size:26px;font-weight:600;letter-spacing:-.01em;line-height:1.15;',
      'color:var(--dsvc-c,var(--dsw-alias-label-primary));font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
      '.dsvc-metric-unit{font-size:14px;font-weight:400;color:var(--dsw-alias-label-secondary);margin-left:2px}',
      '.dsvc-metric-cap{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);',
      'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.dsvc-chart{min-width:0}',
      '.dsvc-chart-note{margin-top:6px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l1);font-size:11px;',
      'color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}',
      '.dsvc-steps{display:flex;flex-direction:column}',
      '.dsvc-step{display:flex;gap:12px}',
      '.dsvc-step-rail{display:flex;flex-direction:column;align-items:center}',
      '.dsvc-step-g{width:22px;height:22px;border-radius:50%;flex:none;display:grid;place-items:center;',
      'border:2px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary-inverted);background:var(--dsw-alias-bg-layer-2)}',
      '.dsvc-step-g-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-g.done{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-g.current{border-color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 10%,transparent)}',
      '.dsvc-step-g.failed{background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-step-ln{width:2px;flex:1;background:var(--dsw-alias-border-l1);min-height:14px;margin:2px 0}',
      '.dsvc-step-ln.done{background:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-bd{flex:1;padding-bottom:12px;min-width:0}',
      '.dsvc-steps .dsvc-step:last-child .dsvc-step-bd{padding-bottom:2px}',
      '.dsvc-step-l{font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dsvc-step-l.current{color:var(--dsw-alias-brand-primary)}',
      '.dsvc-step-l.failed{color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-step-d{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px}',
      '.dsvc-callout{display:flex;gap:10px;padding:11px 13px;border-radius:var(--dsw-radius-md,8px);font-size:13px;line-height:20px;',
      'align-items:flex-start;color:var(--dsw-alias-label-primary);',
      'background:color-mix(in oklab,var(--dsvc-c,var(--dsw-alias-state-business-primary)) 8%,transparent);',
      'border:.5px solid color-mix(in oklab,var(--dsvc-c,var(--dsw-alias-state-business-primary)) 22%,transparent)}',
      '.dsvc-callout-ic{flex:none;display:inline-flex;color:var(--dsvc-c,var(--dsw-alias-state-business-primary));margin-top:2px}',
      '.dsvc-callout-tt{font-weight:600;margin-bottom:2px}',
      '.dsvc-callout-ct{color:var(--dsw-alias-label-secondary)}',
      '.dsvc-callout-ct p{margin:0 0 4px}.dsvc-callout-ct p:last-child{margin:0}',
      '.dsvc-compare{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}',
      '.dsvc-compare-col{background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-md,8px);padding:12px;border:1px solid transparent;min-width:0}',
      '.dsvc-compare-col.rec{border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-compare-hd{display:flex;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap}',
      '.dsvc-compare-t{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}',
      '.dsvc-compare-badge{font-size:10.5px;border-radius:99px;padding:1px 8px;color:var(--dsw-alias-brand-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-brand-primary) 12%,transparent);',
      'border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 40%,transparent)}',
      '.dsvc-compare-rw{display:flex;justify-content:space-between;gap:8px;padding:5px 0;font-size:12px;line-height:18px;',
      'border-top:1px solid var(--dsw-alias-border-l2)}',
      '.dsvc-compare-col .dsvc-compare-rw:first-of-type{border-top:none}',
      '.dsvc-compare-k{color:var(--dsw-alias-label-caption);min-width:0}',
      '.dsvc-compare-v{font-weight:600;font-variant-numeric:tabular-nums;text-align:right;overflow-wrap:anywhere}',
      '.dsvc-optcard{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);padding:6px;min-width:0}',
      '.dsvc-opt-st{display:flex;align-items:center;gap:8px;padding:6px 10px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dsvc-opt-chip{flex:none;font-size:11px;border-radius:99px;padding:2px 10px;border:1px solid var(--dsw-alias-border-l1);',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}',
      '.dsvc-opt-st.answered .dsvc-opt-chip{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary) 45%,transparent)}',
      '.dsvc-opt-st.waiting .dsvc-opt-chip{color:var(--dsw-alias-state-business-primary)}',
      '.dsvc-opt-st.expired .dsvc-opt-chip{color:var(--dsw-alias-label-caption)}',
      '.dsvc-opt-sum{color:var(--dsw-alias-label-primary);font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsvc-optrow{display:flex;align-items:flex-start;gap:10px;width:100%;text-align:left;margin:4px 0;padding:11px 13px;min-width:0;',
      'background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);',
      'color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer}',
      '.dsvc-optrow:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}',
      '.dsvc-optrow:disabled{opacity:.55;cursor:default}',
      '.dsvc-optrow:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-optrow.sel{border-color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 8%,transparent)}',
      '.dsvc-opt-mk{width:18px;height:18px;border-radius:50%;border:2px solid var(--dsw-alias-border-l2);flex:none;margin-top:1px;',
      'display:grid;place-items:center;color:var(--dsw-alias-label-primary-inverted)}',
      '.dsvc-optrow.multi .dsvc-opt-mk{border-radius:6px}',
      '.dsvc-optrow.sel .dsvc-opt-mk{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary)}',
      '.dsvc-opt-tx{flex:1;min-width:0}',
      '.dsvc-opt-l{font-size:14px;line-height:20px}',
      '.dsvc-opt-d{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px}',
      '.dsvc-opt-submit{display:block;width:calc(100% - 4px);margin:6px 2px;border:none;cursor:pointer;',
      'background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);border-radius:var(--dsw-radius-md,8px);',
      'padding:9px;font:inherit;font-size:13px;font-weight:600}',
      '.dsvc-opt-submit:disabled{opacity:.5;cursor:default}',
      '.dsvc-opt-submit:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-freetxt{display:flex;gap:8px;margin:6px 0;padding:0 2px}',
      '.dsvc-freetxt-input{flex:1;min-width:0;background:var(--dsw-alias-bg-layer-1,#fff);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);padding:9px 12px;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px}',
      '.dsvc-freetxt-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}',
      '.dsvc-freetxt-btn{border:none;cursor:pointer;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);',
      'border-radius:var(--dsw-radius-md,8px);padding:0 16px;font:inherit;font-size:13px;font-weight:600}',
      '.dsvc-freetxt-btn:disabled{opacity:.5;cursor:default}',
      '.dsvc-freetxt-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-confirm{display:flex;gap:10px;align-items:center}',
      '.dsvc-confirm-cf{flex:1;border:none;cursor:pointer;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-color);',
      'border-radius:var(--dsw-radius-md,8px);padding:11px;font:inherit;font-weight:600;font-size:14px}',
      '.dsvc-confirm-cc{border:1px solid var(--dsw-alias-border-l1);cursor:pointer;background:var(--dsw-alias-bg-layer-1,#fff);',
      'border-radius:var(--dsw-radius-md,8px);padding:11px 16px;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px}',
      '.dsvc-confirm-cf:disabled,.dsvc-confirm-cc:disabled{opacity:.5;cursor:default}',
      '.dsvc-confirm-cf:focus-visible,.dsvc-confirm-cc:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-confirm-done{display:flex;align-items:center;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
      '.dsvc-confirm-chip{font-size:11px;color:var(--dsw-alias-state-success-primary);border-radius:99px;padding:2px 10px;',
      'border:1px solid color-mix(in oklab,var(--dsw-alias-state-success-primary) 45%,transparent)}',
      '.dsvc-confirm-done.waiting .dsvc-confirm-chip{color:var(--dsw-alias-label-caption);border-color:var(--dsw-alias-border-l1)}',
      '.dsvc-skip{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:var(--dsw-radius-sm,6px);',
      'background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px}',
      '.dsvc-skip-broken{border-left:2px solid var(--dsw-alias-state-warn-primary)}',
      '.dsvc-skip-name{font-family:ui-monospace,Consolas,monospace;font-size:11px;border:1px dashed var(--dsw-alias-border-l2);border-radius:5px;padding:1px 6px}',
      // genui dialect: mapped components reuse the card frame and token palette.
      '.dsvc-group{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);padding:12px;display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.dsvc-group-tt{font-size:13px;line-height:20px;font-weight:600;color:var(--dsw-alias-label-primary);',
      'overflow-wrap:anywhere}',
      '.dsvc-list{display:flex;flex-direction:column;min-width:0}',
      '.dsvc-list-li{display:flex;align-items:flex-start;gap:10px;padding:8px 2px;border-bottom:1px solid var(--dsw-alias-border-l2)}',
      '.dsvc-list .dsvc-list-li:last-child{border-bottom:none}',
      '.dsvc-list-ic{flex:none;width:18px;text-align:center;color:var(--dsw-alias-label-caption)}',
      '.dsvc-list-bd{flex:1;min-width:0}',
      '.dsvc-list-tt{font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
      '.dsvc-list-ds{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px;overflow-wrap:anywhere}',
      '.dsvc-list-tr{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
      'font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}',
      '.dsvc-kv{display:flex;flex-direction:column;min-width:0}',
      '.dsvc-kv-row{display:flex;gap:12px;padding:6px 0;border-bottom:1px solid var(--dsw-alias-border-l2);font-size:13px;line-height:20px}',
      '.dsvc-kv .dsvc-kv-row:last-child{border-bottom:none}',
      '.dsvc-kv-k{flex:none;max-width:45%;color:var(--dsw-alias-label-caption);overflow-wrap:anywhere}',
      '.dsvc-kv-v{flex:1;min-width:0;color:var(--dsw-alias-label-primary);font-weight:500;overflow-wrap:anywhere}',
      '.dsvc-table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:19px}',
      '.dsvc-table th{text-align:left;padding:7px 10px;color:var(--dsw-alias-label-secondary);font-weight:600;',
      'background:var(--dsw-alias-bg-layer-2);border-bottom:1px solid var(--dsw-alias-border-l2);white-space:nowrap;',
      'overflow:hidden;text-overflow:ellipsis;max-width:160px}',
      '.dsvc-table td{padding:7px 10px;color:var(--dsw-alias-label-primary);border-bottom:1px solid var(--dsw-alias-border-l2);',
      'overflow-wrap:anywhere;vertical-align:top}',
      '.dsvc-table tr:last-child td{border-bottom:none}',
      '.dsvc-tl{display:flex;flex-direction:column}',
      '.dsvc-tl-ti{display:flex;gap:12px}',
      '.dsvc-tl-rail{display:flex;flex-direction:column;align-items:center}',
      '.dsvc-tl-dot{flex:none;width:9px;height:9px;border-radius:50%;border:2px solid var(--dsw-alias-brand-primary);',
      'background:var(--dsw-alias-bg-layer-1,#fff);margin-top:5px}',
      '.dsvc-tl-ln{width:2px;flex:1;background:var(--dsw-alias-border-l1);min-height:14px;margin:2px 0}',
      '.dsvc-tl-bd{flex:1;padding-bottom:12px;min-width:0}',
      '.dsvc-tl .dsvc-tl-ti:last-child .dsvc-tl-bd{padding-bottom:2px}',
      '.dsvc-tl-tm{font-size:11px;line-height:16px;color:var(--dsw-alias-label-caption);font-variant-numeric:tabular-nums}',
      '.dsvc-tl-tt{font-size:14px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary);margin-top:1px}',
      '.dsvc-tl-ds{font-size:12px;line-height:18px;color:var(--dsw-alias-label-caption);margin-top:1px;overflow-wrap:anywhere}',
      '.dsvc-progress{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.dsvc-progress-ring{flex-direction:row;align-items:center;gap:16px}',
      '.dsvc-progress-hd{display:flex;justify-content:space-between;gap:12px;font-size:12px;line-height:18px}',
      '.dsvc-progress-lb{color:var(--dsw-alias-label-secondary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsvc-progress-val{color:var(--dsw-alias-label-primary);font-weight:600;font-variant-numeric:tabular-nums}',
      '.dsvc-progress-bar{position:relative;height:8px;border-radius:4px;background:var(--dsw-alias-bg-layer-2);',
      'border:1px solid var(--dsw-alias-border-l1);overflow:hidden}',
      '.dsvc-progress-bar i{display:block;height:100%;background:var(--dsw-alias-brand-primary);border-radius:inherit}',
      '.dsvc-code{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);overflow:hidden;min-width:0}',
      '.dsvc-code-hd{display:flex;align-items:center;padding:6px 12px;border-bottom:1px solid var(--dsw-alias-border-l2)}',
      '.dsvc-code-lg{color:var(--dsw-alias-label-caption);font-size:11px;letter-spacing:.02em;',
      'font-family:ui-monospace,Consolas,monospace}',
      '.dsvc-code-pre{margin:0;padding:10px 12px;max-height:260px;overflow:auto;font-family:ui-monospace,Consolas,monospace;',
      'font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-all}',
      '.dsvc-code-line{display:block}',
      '.dsvc-code-line.add{color:var(--dsw-alias-state-success-primary)}',
      '.dsvc-code-line.del{color:var(--dsw-alias-state-error-primary)}',
      '.dsvc-code-line.hunk{color:var(--dsw-alias-label-caption)}',
      '.dsvc-badge{display:inline-flex;align-self:flex-start;font-size:11px;line-height:16px;border-radius:99px;padding:2px 10px;',
      'color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 12%,transparent);',
      'border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 40%,transparent)}',
      '.dsvc-badge.dsvc-badge-good{color:var(--dsw-alias-state-success-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-state-success-primary) 10%,transparent);',
      'border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary) 40%,transparent)}',
      '.dsvc-badge.dsvc-badge-warn{color:var(--dsw-alias-state-warn-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 10%,transparent);',
      'border-color:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 40%,transparent)}',
      '.dsvc-badge.dsvc-badge-bad{color:var(--dsw-alias-state-error-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-state-error-primary) 10%,transparent);',
      'border-color:color-mix(in oklab,var(--dsw-alias-state-error-primary) 40%,transparent)}',
      '.dsvc-tag{display:inline-flex;align-self:flex-start;font-size:12px;line-height:18px;border-radius:6px;padding:2px 10px;',
      'color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}',
      '.dsvc-avatar{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:50%;flex:none;',
      'color:var(--dsw-alias-label-primary-inverted);font-size:13px;font-weight:600}',
      '.dsvc-tabs{display:flex;flex-direction:column;gap:10px;min-width:0}',
      '.dsvc-tabbar{display:flex;gap:6px;overflow-x:auto;border-bottom:1px solid var(--dsw-alias-border-l2);padding-bottom:6px}',
      '.dsvc-tab{border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);',
      'border-radius:var(--dsw-radius-md,8px);padding:5px 12px;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}',
      '.dsvc-tab:hover{color:var(--dsw-alias-label-primary)}',
      '.dsvc-tab.on{color:var(--dsw-alias-brand-primary);background:color-mix(in oklab,var(--dsw-alias-brand-primary) 10%,transparent);',
      'border-color:color-mix(in oklab,var(--dsw-alias-brand-primary) 35%,transparent)}',
      '.dsvc-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsvc-tab-pane{display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.dsvc-acc{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-md,8px);overflow:hidden}',
      '.dsvc-acc-item{border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.dsvc-acc-item:last-child{border-bottom:none}',
      '.dsvc-acc-h{display:flex;width:100%;align-items:center;gap:8px;text-align:left;background:var(--dsw-alias-bg-layer-2);',
      'border:none;padding:10px 12px;font:inherit;font-size:13px;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.dsvc-acc-h:hover{color:var(--dsw-alias-brand-primary)}',
      '.dsvc-acc-h:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsvc-acc-ar{margin-left:auto;color:var(--dsw-alias-label-caption)}',
      '.dsvc-acc-item.open .dsvc-acc-ar{transform:rotate(90deg)}',
      '.dsvc-acc-b{padding:10px 12px;display:flex;flex-direction:column;gap:12px;min-width:0}',
      '.dsvc-carousel{display:flex;gap:10px;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity}',
      '.dsvc-carousel-item{flex:0 0 min(260px,80%);min-width:0;scroll-snap-align:start}',
      '.dsvc-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}',
      '.dsvc-gallery-img{display:block;width:100%;height:auto;border-radius:var(--dsw-radius-md,8px);',
      'border:1px solid var(--dsw-alias-border-l1)}',
      '.dsvc-image{display:block;max-width:100%;height:auto;border-radius:var(--dsw-radius-md,8px);',
      'border:1px solid var(--dsw-alias-border-l1)}',
      '.dsvc-inttag{display:inline-flex;align-self:flex-start;align-items:center;gap:8px;padding:6px 12px;',
      'border-radius:var(--dsw-radius-md,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);',
      'background:var(--dsw-alias-bg-layer-2);border:1px dashed var(--dsw-alias-border-l2)}',
      '.dsvc-divider{border:none;border-top:1px solid var(--dsw-alias-border-l1);height:0;margin:2px 0}',
      '.dsvc-spacer{flex:none}',
      // dsh-mermaid fence: card frame, degrade view, skeleton, fullscreen stage.
      // The stage sits at 1050: above page content, below the 1100 modal layer.
      '.dsm-card{display:flex;flex-direction:column;margin:6px 0;border:.5px solid var(--dsw-alias-border-l1);',
      'border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-layer-1,#fff);overflow:hidden}',
      '.dsm-head{display:flex;align-items:center;gap:8px;padding:10px 12px 0;color:var(--dsw-alias-label-primary);',
      'font-size:var(--dsh-content-font-size-secondary,13px);line-height:20px}',
      '.dsm-mark{flex:none;display:inline-flex;color:var(--dsw-alias-label-caption)}',
      '.dsm-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.dsm-tools{display:flex;gap:8px;padding:8px 12px 0}',
      '.dsm-tool{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);',
      'color:var(--dsw-alias-label-secondary);border-radius:var(--dsw-radius-md,8px);padding:4px 12px;font:inherit;',
      'font-size:12px;cursor:pointer}',
      '.dsm-tool:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
      '.dsm-tool[aria-pressed="true"]{color:var(--dsw-alias-brand-primary);',
      'border-color:color-mix(in oklab,var(--dsw-alias-brand-primary) 45%,transparent)}',
      '.dsm-retry{align-self:flex-start;border:1px solid color-mix(in oklab,var(--dsw-alias-brand-primary) 55%,transparent);',
      'color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:var(--dsw-radius-md,8px);',
      'padding:6px 16px;font:inherit;font-size:13px;cursor:pointer}',
      '.dsm-tool:focus-visible,.dsm-retry:focus-visible,.dsm-overlay-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      '.dsm-body{margin:8px 12px 10px;padding:10px;background:var(--dsw-alias-bg-layer-2);',
      'border:.5px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md,8px);overflow:auto}',
      '.dsm-diagram{display:flex;justify-content:center;min-height:40px}',
      '.dsm-diagram svg{height:auto}',
      '.dsm-overlay-stage svg{max-width:100%!important;height:auto!important}',
      '.dsm-source{margin:0;max-height:260px;overflow:auto;font-family:ui-monospace,Consolas,monospace;',
      'font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-all}',
      '.dsm-degrade{display:flex;flex-direction:column;gap:8px}',
      '.dsm-notice{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:var(--dsw-radius-md,8px);',
      'font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);',
      'background:color-mix(in oklab,var(--dsw-alias-state-warn-primary) 10%,transparent);',
      'border:.5px solid color-mix(in oklab,var(--dsw-alias-state-warn-primary) 30%,transparent)}',
      '.dsm-skeleton{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:8px;',
      'min-height:180px;padding:16px;border-radius:inherit;overflow:hidden}',
      '.dsm-skeleton::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 20%,',
      'rgba(127,134,143,.07) 45%,transparent 70%);animation:dsv-sweep 1.5s ease-in-out infinite}',
      '.dsm-skel-line{height:10px;border-radius:5px;background:color-mix(in oklab,var(--dsw-alias-label-primary) 10%,transparent)}',
      '.dsm-skel-line[data-w="80"]{width:80%}.dsm-skel-line[data-w="55"]{width:55%}.dsm-skel-line[data-w="35"]{width:35%}',
      '.dsm-loading{position:relative;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '@media (prefers-reduced-motion:reduce){.dsm-skeleton::before{animation:none}}',
      '.dsm-overlay{position:fixed;inset:0;z-index:1050;display:flex;flex-direction:column;',
      'background:color-mix(in oklab,var(--dsw-alias-bg-layer-1,#fff) 97%,transparent)}',
      '.dsm-overlay-bar{display:flex;align-items:center;gap:12px;padding:10px 16px;',
      'border-bottom:.5px solid var(--dsw-alias-border-l2)}',
      '.dsm-overlay-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;',
      'font-size:var(--dsh-content-font-size-secondary,14px);color:var(--dsw-alias-label-primary)}',
      '.dsm-overlay-close{flex:none;margin-left:auto;display:inline-flex;align-items:center;justify-content:center;',
      'width:30px;height:30px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);',
      'color:var(--dsw-alias-label-secondary);border-radius:var(--dsw-radius-md,8px);cursor:pointer}',
      '.dsm-overlay-close:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
      '.dsm-overlay-stage{flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;padding:24px}',
      '@media (max-width:560px){.dsvc-compare{grid-template-columns:1fr 1fr}.dsvc-metric-val{font-size:22px}}',
    ].join('');

    /** Read one string argument; a streaming view answers a prefix and never throws. */
    function readText(args, key) {
      try {
        const value = args && typeof args.text === 'function' ? args.text(key) : undefined;
        return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
      } catch (error) {
        return null;
      }
    }

    /** Read a closed array argument; open arguments are not available by contract. */
    function readArray(args, key) {
      try {
        if (args && typeof args.complete === 'function' && !args.complete(key)) return null;
        const value = args && typeof args.value === 'function' ? args.value(key) : undefined;
        return Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim() !== '') : null;
      } catch (error) {
        return null;
      }
    }

    /** Report the lazy-reader surface once per page, and expose it for a DOM probe. */
    let probed = false;
    let probeInfo = '';
    function probeArgs(args) {
      if (probed) return probeInfo;
      probed = true;
      try {
        const keys = args ? Object.keys(args).join(',') : '';
        probeInfo = 'keys:' + keys + ' text:' + typeof (args && args.text) +
          ' value:' + typeof (args && args.value) + ' complete:' + typeof (args && args.complete) +
          ' stringLength:' + typeof (args && args.stringLength);
        console.info('[dsh-visual-output] toolview args', probeInfo);
      } catch (error) {
        probeInfo = 'keys:unreadable';
      }
      return probeInfo;
    }

    /** Byte progress in the preparing phase, when the reader exposes a length. */
    function readProgress(args) {
      try {
        const length = args && typeof args.stringLength === 'function' ? args.stringLength('svg') : undefined;
        return typeof length === 'number' && length > 0 ? Math.ceil(length / 1024) : null;
      } catch (error) {
        return null;
      }
    }

    let fallbackIds = 0;
    function useFallbackId() {
      return React.useMemo(function () {
        fallbackIds += 1;
        return 'v' + fallbackIds;
      }, []);
    }
    const useId = typeof React.useId === 'function' ? React.useId : useFallbackId;

    function renderNode(node, key) {
      if (node.type === 'text') return node.value;
      const props = { key: key };
      for (const name of Object.keys(node.attrs)) props[name] = node.attrs[name];
      const children = node.children.map((child, index) => renderNode(child, key + '-' + index));
      return children.length === 0 ? h(TAGS[node.name], props) : h(TAGS[node.name], props, children);
    }

    function renderSvg(root, title, ratio) {
      const props = {
        viewBox: root.attrs.viewBox,
        role: 'img',
        'aria-label': title,
        preserveAspectRatio: 'xMidYMid meet',
        className: 'dsv-svg',
        style: { display: 'block', width: '100%', height: 'auto', aspectRatio: ratio },
      };
      for (const name of Object.keys(root.attrs)) {
        if (name === 'viewBox' || name === 'width' || name === 'height' || name === 'xmlns') continue;
        props[name] = root.attrs[name];
      }
      const children = root.children.map((child, index) => renderNode(child, 'r' + index));
      return children.length === 0 ? h('svg', props) : h('svg', props, children);
    }

    function viewBoxRatio(viewBox) {
      const parts = String(viewBox).trim().split(/[\s,]+/).map(Number);
      if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) return '16 / 9';
      return parts[2] + ' / ' + parts[3];
    }

    function VisualCard(props) {
      const t = props.fallbackT;
      const args = props.block && props.block.args;
      const phase = props.phase;
      const title = (readText(args, 'title') || t('untitled')).slice(0, 80);
      const caption = readText(args, 'caption');
      const namespace = String(useId()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'v';
      const probe = probeArgs(args);
      const failed = phase === 'result' && Boolean(props.block && props.block.isError);

      let body;
      let state;
      if (phase !== 'result') {
        state = 'loading';
        const lines = readArray(args, 'loading');
        const loading = lines && lines.length > 0 ? lines[0].slice(0, 80) : t('drawing');
        const progress = readProgress(args);
        body = h(
          'div',
          { className: 'dsv-skeleton', 'aria-busy': 'true' },
          h('div', { className: 'dsv-skel-line', 'data-w': '80' }),
          h('div', { className: 'dsv-skel-line', 'data-w': '55' }),
          h('div', { className: 'dsv-skel-line', 'data-w': '35' }),
          h('div', { className: 'dsv-loading' }, loading),
          progress === null ? null : h('div', { className: 'dsv-progress' }, t('progress') + ' ' + progress + ' KB'),
        );
      } else if (failed) {
        state = 'error';
        const svg = readText(args, 'svg');
        let reason = t('notRendered');
        if (svg !== null) {
          try {
            normalizeSvg(svg, namespace);
          } catch (error) {
            reason = error && error.message ? error.message : String(error);
          }
        }
        body = errorBlock(t, reason);
      } else {
        const svg = readText(args, 'svg');
        if (svg === null) {
          state = 'error';
          body = errorBlock(t, t('noPayload'));
        } else {
          try {
            const normalized = normalizeSvg(svg, namespace);
            state = 'ready';
            body = renderSvg(normalized.root, title, viewBoxRatio(normalized.root.attrs.viewBox));
          } catch (error) {
            state = 'error';
            body = errorBlock(t, error && error.message ? error.message : String(error));
          }
        }
      }

      return h(
        'figure',
        {
          className: 'dsv-card',
          'data-tool': TOOL,
          'data-state': state,
          'data-phase': phase,
          'data-dsv-args': probe,
          style: { margin: '6px 0' },
        },
        h(
          'div',
          { className: 'dsv-head' },
          h(
            'span',
            { className: 'dsv-mark', 'aria-hidden': true },
            h(
              'svg',
              { viewBox: '0 0 16 16', width: 14, height: 14, focusable: 'false' },
              h('rect', { x: 1.5, y: 1.5, width: 13, height: 13, rx: 3, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 }),
              h('path', { d: 'M4.5 9.5 7 6.8l2.1 1.9L11.8 5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
            ),
          ),
          h('span', { className: 'dsv-title', title: title }, title),
          h('span', { className: 'dsv-kind' }, t('badge')),
        ),
        h('div', { className: 'dsv-canvas' }, body),
        caption === null ? null : h('figcaption', { className: 'dsv-caption' }, caption.slice(0, 200)),
      );
    }

    function errorBlock(t, reason) {
      return h(
        'div',
        { className: 'dsv-error', role: 'alert' },
        h('div', { className: 'dsv-error-title' }, t('failed')),
        h('div', { className: 'dsv-error-body' }, String(reason).slice(0, 300)),
        h('div', { className: 'dsv-error-hint' }, t('failedHint')),
      );
    }

    /** Keeps one broken card from blanking the whole slot entry. */
    class VisualBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
      }

      static getDerivedStateFromError() {
        return { failed: true };
      }

      componentDidCatch(error) {
        console.error('[dsh-visual-output] visual card failed:', error);
      }

      render() {
        if (this.state.failed) {
          return h('div', { className: 'dsv-card', 'data-tool': TOOL, 'data-state': 'error' },
            h('div', { className: 'dsv-error', role: 'alert' },
              h('div', { className: 'dsv-error-title' }, this.props.fallback),
              h('div', { className: 'dsv-error-body' }, this.props.fallbackHint)));
        }
        return this.props.children;
      }
    }

    /** A percentage number, one decimal at most. */
    function chartPercent(value) {
      return formatChartNumber(Math.round(value * 10) / 10) + '%';
    }

    /** The tooltip and aria text for one category column: data words only. */
    function chartTooltip(chart, index) {
      const rows = [chart.categories[index]];
      for (const series of chart.series) {
        const value = series.values[index];
        rows.push((series.name === undefined ? '' : series.name + ' ') + withUnit(value, chart.unit));
      }
      return rows;
    }

    /** One column-sized button that carries the values and shows them on hover or focus. */
    function chartHotspot(chart, spot, totalW, totalH) {
      const pct = (a, b) => (a / b) * 100;
      const center = ((spot.x + spot.width / 2) / totalW) * 100;
      const side = center < 15 ? 'start' : center > 85 ? 'end' : null;
      const rows = chartTooltip(chart, spot.index);
      return h(
        'button',
        {
          key: 'h' + spot.index,
          type: 'button',
          className: 'dsv-ct-hot',
          tabIndex: 0,
          'aria-label': rows.join(', '),
          'data-side': side,
          style: {
            left: pct(spot.x, totalW) + '%',
            top: pct(spot.y, totalH) + '%',
            width: pct(spot.width, totalW) + '%',
            height: pct(spot.height, totalH) + '%',
          },
        },
        h(
          'span',
          { className: 'dsv-ct-tip' },
          h('span', { className: 'dsv-ct-tip-cat' }, rows[0]),
          rows.slice(1).map((line, index) => h('span', { key: 'l' + index, className: 'dsv-ct-tip-line' }, line)),
        ),
      );
    }

    /** A vertical-bars or line chart body, from xyLayout geometry. */
    function xyChartBody(chart, layout) {
      const children = [];
      for (const tick of layout.ticks) {
        children.push(h('line', { key: 'g' + tick.value, x1: layout.x0, y1: tick.y, x2: layout.x1, y2: tick.y, className: 'dsv-ct-grid' }));
        children.push(h('text', { key: 't' + tick.value, x: layout.x0 - 6, y: tick.y + 3.5, 'text-anchor': 'end', className: 'dsv-ct-tick' }, tick.label));
      }
      if (layout.zeroY !== null) {
        children.push(h('line', { key: 'zero', x1: layout.x0, y1: layout.zeroY, x2: layout.x1, y2: layout.zeroY, className: 'dsv-ct-axis' }));
      }
      for (const label of layout.labels) {
        if (!label.show) continue;
        children.push(h('text', { key: 'c' + label.index, x: label.x, y: layout.labelY, 'text-anchor': 'middle', className: 'dsv-ct-cat' }, label.text));
      }
      if (chart.kind === 'bar') {
        for (const bar of layout.bars) {
          children.push(h('rect', { key: 'b' + bar.series + '-' + bar.index, x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: CHART_COLORS[bar.series % CHART_COLORS.length], className: 'dsv-ct-bar' }));
        }
      } else {
        for (const line of layout.lines) {
          const color = CHART_COLORS[line.series % CHART_COLORS.length];
          for (let i = 0; i < line.segments.length; i++) {
            children.push(h('polyline', { key: 'p' + line.series + '-' + i, points: line.segments[i].map((p) => p[0] + ',' + p[1]).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', className: 'dsv-ct-line' }));
          }
          for (const dot of line.dots) {
            children.push(h('circle', { key: 'd' + line.series + '-' + dot.index, cx: dot.cx, cy: dot.cy, r: 3, fill: color, className: 'dsv-ct-dot' }));
          }
        }
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, className: 'dsv-chart-svg', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': true, focusable: 'false' }, children);
      const hotspots = layout.hotspots.map((spot) => chartHotspot(chart, spot, layout.width, layout.height));
      return h('div', { className: 'dsv-chart-plot' }, svg, hotspots);
    }

    /** A horizontal-bars body, from hbarLayout geometry. */
    function hbarChartBody(chart, layout) {
      const children = [];
      for (const tick of layout.ticks) {
        if (!tick.show) continue;
        children.push(h('line', { key: 'g' + tick.value, x1: tick.x, y1: layout.top, x2: tick.x, y2: layout.bottom, className: 'dsv-ct-grid' }));
        children.push(h('text', { key: 't' + tick.value, x: tick.x, y: layout.axisY + 14, 'text-anchor': 'middle', className: 'dsv-ct-tick' }, tick.label));
      }
      children.push(h('line', { key: 'zero', x1: layout.zeroX, y1: layout.top, x2: layout.zeroX, y2: layout.bottom, className: 'dsv-ct-axis' }));
      for (const row of layout.rows) {
        children.push(h('text', { key: 'c' + row.index, x: layout.x0 - 8, y: row.y + row.height / 2 + 3.5, 'text-anchor': 'end', className: 'dsv-ct-cat' }, row.label));
        for (const bar of row.bars) {
          children.push(h('rect', { key: 'b' + bar.series + '-' + row.index, x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: CHART_COLORS[bar.series % CHART_COLORS.length], className: 'dsv-ct-bar' }));
        }
        if (layout.single && row.bars.length === 1) {
          const bar = row.bars[0];
          const after = bar.end < layout.x1 - 48;
          children.push(h('text', {
            key: 'v' + row.index,
            x: after ? bar.end + 6 : bar.end - 6,
            y: row.y + row.height / 2 + 3.5,
            'text-anchor': after ? 'start' : 'end',
            className: 'dsv-ct-val',
          }, withUnit(bar.value, chart.unit)));
        }
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, className: 'dsv-chart-svg', preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': true, focusable: 'false' }, children);
      const hotspots = layout.hotspots.map((spot) => chartHotspot(chart, spot, layout.width, layout.height));
      return h('div', { className: 'dsv-chart-plot' }, svg, hotspots);
    }

    /** A donut body: ring slices plus the legend with every value. */
    function donutChartBody(chart, layout) {
      const slices = [];
      for (const slice of layout.slices) {
        if (slice.path === null) continue;
        slices.push(h('path', {
          key: 's' + slice.index,
          d: slice.path,
          fill: CHART_COLORS[slice.index % CHART_COLORS.length],
          className: 'dsv-ct-slice',
          tabIndex: 0,
          'aria-label': chart.categories[slice.index] + ': ' + withUnit(slice.value, chart.unit) + ' (' + chartPercent(slice.percent) + ')',
        }));
      }
      const svg = h('svg', { viewBox: '0 0 ' + layout.size + ' ' + layout.size, className: 'dsv-ct-donut-svg' }, slices);
      const legend = layout.slices.map((slice) => h('div', { key: 'r' + slice.index, className: 'dsv-ct-drow' },
        h('span', { className: 'dsv-ct-swatch', style: { background: CHART_COLORS[slice.index % CHART_COLORS.length] } }),
        h('span', { className: 'dsv-ct-dname' }, chart.categories[slice.index]),
        h('span', { className: 'dsv-ct-dval' }, withUnit(slice.value, chart.unit))));
      return h('div', { className: 'dsv-ct-donut' }, svg, h('div', { className: 'dsv-ct-donut-legend' }, legend));
    }

    /** The chart figure: title, legend, and one body per kind. */
    function ChartView(props) {
      const chart = props.chart;
      const layout = chartLayout(chart);
      const title = typeof chart.title === 'string' && chart.title.trim() !== '' ? chart.title.slice(0, 80) : null;
      const multi = chart.series.length > 1;
      const head = [];
      if (layout.kind !== 'donut' && multi) {
        for (let s = 0; s < chart.series.length; s++) {
          head.push(h(
            'span',
            { key: 'k' + s, className: 'dsv-ct-key' },
            h('span', {
              className: layout.kind === 'line' ? 'dsv-ct-swatch dsv-ct-swatch-line' : 'dsv-ct-swatch',
              style: { background: CHART_COLORS[s % CHART_COLORS.length] },
            }),
            chart.series[s].name === undefined ? null : h('span', null, chart.series[s].name),
          ));
        }
      }
      if (typeof chart.unit === 'string' && chart.unit !== '' && layout.kind !== 'donut' && !(layout.kind === 'hbar' && !multi)) {
        head.push(h('span', { key: 'unit', className: 'dsv-ct-unit' }, chart.unit));
      }
      return h(
        'figure',
        { className: 'dsv-chart', 'data-kind': layout.kind },
        title === null ? null : h('div', { className: 'dsv-chart-title' }, title),
        head.length === 0 ? null : h('div', { className: 'dsv-chart-head' }, head),
        h('div', { className: 'dsv-chart-body' },
          layout.kind === 'donut' ? donutChartBody(chart, layout)
            : layout.kind === 'hbar' ? hbarChartBody(chart, layout)
              : xyChartBody(chart, layout)),
      );
    }

    /**
     * One dsh-ui Markdown fence: a chart when the body parses to exactly one
     * chart object, a text-free placeholder while that chart still streams,
     * and the original code block for everything else.
     */
    function ChartFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      try {
        const parsed = parseDshUiChart(props.code, { streaming: Boolean(props.streaming) });
        if (parsed.status === 'ok') {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(ChartView, { chart: parsed.chart }),
          );
        }
        if (parsed.status === 'incomplete') {
          return h('div', { className: 'dsv-chart-skeleton', 'aria-busy': true });
        }
      } catch (error) {
        console.error('[dsh-visual-output] chart fence failed:', error);
      }
      return props.children;
    }


    /** The fixed message the resend button injects as a user message. */
    const RESEND_MESSAGE = '这块 dsh-ui 卡片无法解析，请修正 JSON 后重发';

    /**
     * Copy one reply receipt to the clipboard when the session channel is
     * unavailable, so the user can still paste the answer as a message.
     * @param {string} text the reply text
     * @returns {boolean} whether the clipboard write was dispatched
     */
    function copyReceipt(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard
          && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text);
          return true;
        }
      } catch (error) {
        // Clipboard access is best-effort; the card stays actionable.
      }
      return false;
    }

    /**
     * The session channel for card answers: prompt() on the bound session,
     * the same face the shipped conversation service uses for sends. The
     * browser is the owning peer, so no further permission gate applies.
     * @param {object} ctx the client plugin context with the sessions service
     * @returns {function(string, string, string): boolean} sendReply(sessionId, text, placement)
     */
    function makeCardSender(ctx) {
      return function sendCardReply(sessionId, text, placement) {
        try {
          const binding = ctx.sessions && typeof ctx.sessions.binding === 'function'
            ? ctx.sessions.binding(sessionId)
            : undefined;
          const session = binding && binding.session;
          if (session && typeof session.prompt === 'function') {
            const outcome = session.prompt(
              [{ type: 'text', text: text }],
              placement === 'steer' ? 'steer' : 'queue',
            );
            if (outcome && typeof outcome.then === 'function') {
              outcome.then(function (result) {
                if (!result || result.ok !== true) {
                  console.error('[dsh-visual-output] card reply was not accepted');
                }
              }, function (error) {
                console.error('[dsh-visual-output] card reply failed:', error);
              });
            }
            return true;
          }
        } catch (error) {
          console.error('[dsh-visual-output] card reply failed:', error);
        }
        return false;
      };
    }

    function toneClass(tone) {
      return tone ? ' dsvc-tone-' + tone : '';
    }

    /** A small check glyph for selected options and finished steps. */
    function svgCheck() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 11, height: 11, focusable: 'false', 'aria-hidden': true },
        h('path', {
          d: 'M3.5 8.5 6.5 11.5 12.5 4.5',
          fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        }),
      );
    }

    /** A small cross glyph for failed steps. */
    function svgCross() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 11, height: 11, focusable: 'false', 'aria-hidden': true },
        h('path', {
          d: 'M4.5 4.5 11.5 11.5 M11.5 4.5 4.5 11.5',
          fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round',
        }),
      );
    }

    /** The callout icon for one tone: information, check, warning, or cross. */
    function calloutIcon(tone) {
      if (tone === 'good') return svgCheck();
      if (tone === 'bad') return svgCross();
      if (tone === 'warn') {
        return h(
          'svg',
          { viewBox: '0 0 16 16', width: 15, height: 15, focusable: 'false', 'aria-hidden': true },
          h('path', {
            d: 'M8 2.2 14.6 13.4 H1.4 Z',
            fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round',
          }),
          h('line', { x1: 8, y1: 6.2, x2: 8, y2: 9.6, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
          h('circle', { cx: 8, cy: 11.4, r: 0.9, fill: 'currentColor' }),
        );
      }
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 15, height: 15, focusable: 'false', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 6.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 }),
        h('circle', { cx: 8, cy: 5.2, r: 1, fill: 'currentColor' }),
        h('line', { x1: 8, y1: 7.6, x2: 8, y2: 11.4, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
      );
    }

    /** The numeric truncation note under an embedded chart: kept/total pairs. */
    function noteTexts(notes) {
      return notes.map(function (note) {
        return note.kept + '/' + note.total;
      });
    }

    function noteAria(notes) {
      return notes.map(function (note) {
        return (note.kind === 'points' ? '数据点' : '序列') + ' ' + note.kept + '/' + note.total;
      }).join('，');
    }

    /** One metric value split into prefix, number, and unit for styling. */
    function splitMetricValue(value) {
      const match = String(value).match(/^\s*([^\d\s]{0,2})\s*([-+−]?\d[\d,]*(?:\.\d+)?)\s*(%|‰|[A-Za-z]{1,3}|[一-鿿]{1,2})?\s*$/);
      if (!match) return null;
      return { pre: match[1] || '', num: match[2], unit: match[3] || '' };
    }

    /** Inline tokens of one paragraph as React children, breaking lines. */
    function renderTokens(tokens) {
      const out = [];
      tokens.forEach(function (token, index) {
        if (token.kind === 'text') {
          const parts = token.text.split('\n');
          parts.forEach(function (part, partIndex) {
            if (partIndex > 0) out.push(h('br', { key: 'br' + index + '-' + partIndex }));
            if (part !== '') out.push(part);
          });
          return;
        }
        const tag = token.kind === 'bold' ? 'b' : token.kind === 'code' ? 'code' : 'mark';
        out.push(h(tag, { key: 't' + index }, token.text));
      });
      return out;
    }

    /** dsh-ui text as paragraphs with inline markup. */
    function renderParagraphs(text) {
      return textParagraphs(text).map(function (paragraph, index) {
        return h('p', { key: 'p' + index }, renderTokens(paragraph.tokens));
      });
    }

    function CardText(props) {
      const node = props.node;
      return h('div', { className: 'dsvc-text' + toneClass(node.tone) }, renderParagraphs(node.text));
    }

    function CardMetric(props) {
      const node = props.node;
      const split = splitMetricValue(node.value);
      const valueChildren = [];
      if (split !== null) {
        if (split.pre !== '') valueChildren.push(split.pre);
        valueChildren.push(split.num);
        if (split.unit !== '') {
          valueChildren.push(h('span', { key: 'u', className: 'dsvc-metric-unit' }, split.unit));
        }
      } else {
        valueChildren.push(node.value);
      }
      return h(
        'div',
        { className: 'dsvc-metric' + toneClass(node.tone) },
        h(
          'div',
          { className: 'dsvc-metric-lbl' },
          node.tone === null ? null : h('span', { className: 'dsvc-metric-dot', 'aria-hidden': true }),
          h('span', { className: 'dsvc-metric-lbl-t' }, node.label),
        ),
        h.apply(null, ['div', { className: 'dsvc-metric-val' }].concat(valueChildren)),
        node.caption === null ? null : h('div', { className: 'dsvc-metric-cap' }, node.caption),
      );
    }

    /** One chart embedded in a card, reusing the chart renderer. */
    function CardChart(props) {
      const node = props.node;
      const notes = noteTexts(node.notes);
      return h(
        'div',
        { className: 'dsvc-chart' },
        h(ChartView, { chart: node.chart }),
        notes.length === 0 ? null : h(
          'div',
          { className: 'dsvc-chart-note', 'aria-label': noteAria(node.notes) },
          notes.join('，'),
        ),
      );
    }

    function stepGlyph(status) {
      const glyph = status === 'done' ? svgCheck() : status === 'failed' ? svgCross()
        : status === 'current' ? h('span', { className: 'dsvc-step-g-dot' }) : null;
      return h('span', { className: 'dsvc-step-g ' + status, 'aria-hidden': true }, glyph);
    }

    function CardSteps(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-steps' },
        node.items.map(function (item, index) {
          const last = index === node.items.length - 1;
          return h(
            'div',
            { key: 's' + index, className: 'dsvc-step' },
            h(
              'div',
              { className: 'dsvc-step-rail' },
              stepGlyph(item.status),
              last ? null : h('div', { className: 'dsvc-step-ln' + (item.status === 'done' ? ' done' : '') }),
            ),
            h(
              'div',
              { className: 'dsvc-step-bd' },
              h('div', { className: 'dsvc-step-l ' + item.status }, item.label),
              item.detail === null ? null : h('div', { className: 'dsvc-step-d' }, item.detail),
            ),
          );
        }),
      );
    }

    function CardCallout(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-callout' + toneClass(node.tone), role: 'note' },
        h('span', { className: 'dsvc-callout-ic' }, calloutIcon(node.tone)),
        h(
          'div',
          { className: 'dsvc-callout-bd' },
          node.title === null ? null : h('div', { className: 'dsvc-callout-tt' }, node.title),
          h('div', { className: 'dsvc-callout-ct' }, renderParagraphs(node.text)),
        ),
      );
    }

    function CardCompare(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-compare' },
        node.items.map(function (item, index) {
          const recommended = item.badge === '推荐' || item.badge === '热门';
          return h(
            'div',
            { key: 'col' + index, className: 'dsvc-compare-col' + (recommended ? ' rec' : '') },
            h(
              'div',
              { className: 'dsvc-compare-hd' },
              h('span', { className: 'dsvc-compare-t' }, item.title),
              item.badge === null ? null : h('span', { className: 'dsvc-compare-badge' }, item.badge),
            ),
            item.rows.map(function (row, rowIndex) {
              return h(
                'div',
                { key: 'r' + rowIndex, className: 'dsvc-compare-rw' },
                h('span', { className: 'dsvc-compare-k' }, row[0]),
                h('span', { className: 'dsvc-compare-v' }, row[1]),
              );
            }),
          );
        }),
      );
    }

    /**
     * Whether the session the card lives in is generating right now. Call this
     * only while rendering: it forwards to the owner's useSession hook, which
     * is invalid outside React's render phase.
     */
    function useRunning(props) {
      const useSession = typeof props.useSession === 'function' ? props.useSession : null;
      if (useSession === null) return false;
      return Boolean(useSession(function (snapshot) {
        return snapshot !== null && typeof snapshot === 'object' && snapshot.running === true;
      }));
    }

    /**
     * Send one answer through the session channel, with the clipboard as the
     * fallback, and report whether the user will see it delivered. The running
     * flag is captured during render, never read through a hook here: this
     * runs inside click handlers, outside React's render phase.
     */
    function deliverAnswer(props, text) {
      let delivered = typeof props.sendReply === 'function'
        ? props.sendReply(props.sessionId, text, props.running === true ? 'steer' : 'queue')
        : false;
      if (!delivered) delivered = copyReceipt(text);
      return delivered;
    }

    function CardOptions(props) {
      const node = props.node;
      const t = props.t;
      const selection = React.useState([]);
      const selected = selection[0];
      const setSelection = selection[1];
      const freetext = React.useState('');
      const freetextValue = freetext[0];
      const setFreetext = freetext[1];
      const answered = React.useState(null);
      const answer = answered[0];
      const setAnswered = answered[1];
      const interactive = props.streaming !== true && answer === null && props.expired !== true;
      const mode = props.expired === true ? 'expired' : props.streaming === true ? 'waiting'
        : answer !== null ? 'answered' : 'live';
      const chip = mode === 'waiting' ? t('cardWaiting')
        : mode === 'answered' ? t('cardAnswered')
          : mode === 'expired' ? t('cardExpired')
            : node.multi ? t('cardMulti') : t('cardSingle');

      function submitAnswer(picks, other) {
        const reply = cardReplyText({ title: props.replyTitle, picks: picks, other: other });
        if (reply === null) return;
        if (deliverAnswer(props, reply)) setAnswered({ picks: picks, other: other || null });
      }

      function toggle(option) {
        if (!interactive) return;
        if (node.multi) {
          setSelection(selected.indexOf(option.label) === -1
            ? selected.concat([option.label])
            : selected.filter(function (label) { return label !== option.label; }));
          return;
        }
        setSelection([option.label]);
        if (!node.freetext) submitAnswer([option.label], null);
      }

      const summary = answer === null ? null
        : answer.picks.concat(answer.other === null ? [] : [answer.other]).join('、');

      return h(
        'div',
        { className: 'dsvc-optcard', 'data-state': mode },
        h(
          'div',
          { className: 'dsvc-opt-st ' + mode },
          h('span', { className: 'dsvc-opt-chip' }, chip),
          summary === null ? null : h('span', { className: 'dsvc-opt-sum' }, summary),
        ),
        node.options.map(function (option, index) {
          const isSelected = (answer !== null ? answer.picks : selected).indexOf(option.label) !== -1;
          return h(
            'button',
            {
              key: 'o' + index,
              type: 'button',
              className: 'dsvc-optrow' + (node.multi ? ' multi' : '') + (isSelected ? ' sel' : ''),
              disabled: !interactive,
              onClick: function () { toggle(option); },
              'aria-pressed': isSelected,
            },
            h('span', { className: 'dsvc-opt-mk', 'aria-hidden': true }, isSelected ? svgCheck() : null),
            h(
              'span',
              { className: 'dsvc-opt-tx' },
              h('span', { className: 'dsvc-opt-l' }, option.label),
              option.description === null ? null : h('span', { className: 'dsvc-opt-d' }, option.description),
            ),
          );
        }),
        node.multi && !node.freetext ? h(
          'button',
          {
            type: 'button',
            className: 'dsvc-opt-submit',
            disabled: !interactive,
            onClick: function () { submitAnswer(selected, null); },
          },
          t('cardSubmit'),
        ) : null,
        node.freetext ? h(
          'div',
          { className: 'dsvc-freetxt' },
          h('input', {
            className: 'dsvc-freetxt-input',
            value: interactive ? freetextValue : (answer !== null && answer.other !== null ? answer.other : ''),
            disabled: !interactive,
            placeholder: node.freetextHint === null ? undefined : node.freetextHint,
            onChange: function (event) {
              setFreetext(typeof event.target === 'object' && event.target !== null ? event.target.value : '');
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'dsvc-freetxt-btn',
              disabled: !interactive,
              onClick: function () { submitAnswer(selected, freetextValue.trim()); },
            },
            t('cardSubmit'),
          ),
        ) : null,
      );
    }

    function CardConfirm(props) {
      const node = props.node;
      const t = props.t;
      const answered = React.useState(null);
      const answer = answered[0];
      const setAnswered = answered[1];
      const interactive = props.streaming !== true && answer === null;

      function choose(label) {
        if (!interactive) return;
        const reply = cardReplyText({ title: props.replyTitle, confirm: label });
        if (reply === null) return;
        if (deliverAnswer(props, reply)) setAnswered(label);
      }

      if (answer !== null) {
        return h(
          'div',
          { className: 'dsvc-confirm-done answered' },
          h('span', { className: 'dsvc-confirm-chip' }, t('cardAnswered')),
          h('span', null, answer),
        );
      }
      if (!interactive) {
        return h(
          'div',
          { className: 'dsvc-confirm-done waiting' },
          h('span', { className: 'dsvc-confirm-chip' }, t('cardWaiting')),
        );
      }
      return h(
        'div',
        { className: 'dsvc-confirm' },
        h(
          'button',
          { type: 'button', className: 'dsvc-confirm-cc', onClick: function () { choose(node.cancelLabel); } },
          node.cancelLabel,
        ),
        h(
          'button',
          { type: 'button', className: 'dsvc-confirm-cf', onClick: function () { choose(node.confirmLabel); } },
          node.confirmLabel,
        ),
      );
    }

    /** A dialect card: a titled inset group of child nodes. */
    function CardGroup(props) {
      const node = props.node;
      const shared = cardNodeProps(props);
      return h(
        'div',
        { className: 'dsvc-group' },
        node.title === null ? null : h('div', { className: 'dsvc-group-tt' }, node.title),
        node.children.map(function (child, index) {
          return h(CardNode, Object.assign({ key: 'g' + index, node: child }, shared));
        }),
      );
    }

    /** The list glyph for one icon word, defaulting to a plain bullet. */
    function listIconGlyph(name) {
      const glyphs = { check: '✓', warn: '⚠', info: 'ℹ', file: '▤', folder: '◫', code: '⌨', chart: '▚' };
      return Object.prototype.hasOwnProperty.call(glyphs, name) ? glyphs[name] : '•';
    }

    /** A dialect list: title rows with icon, description, and trailing text. */
    function CardList(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-list' },
        node.items.map(function (item, index) {
          return h(
            'div',
            { key: 'li' + index, className: 'dsvc-list-li' },
            item.icon === null ? null : h('span', { className: 'dsvc-list-ic', 'aria-hidden': true }, listIconGlyph(item.icon)),
            h(
              'div',
              { className: 'dsvc-list-bd' },
              h('div', { className: 'dsvc-list-tt' }, item.title),
              item.desc === null ? null : h('div', { className: 'dsvc-list-ds' }, item.desc),
            ),
            item.trailing === null ? null : h('span', { className: 'dsvc-list-tr' }, item.trailing),
          );
        }),
      );
    }

    /** A dialect keyvalue: one key/value row per pair. */
    function CardKeyValue(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-kv' },
        node.pairs.map(function (pair, index) {
          return h(
            'div',
            { key: 'p' + index, className: 'dsvc-kv-row' },
            h('span', { className: 'dsvc-kv-k' }, pair.k),
            h('span', { className: 'dsvc-kv-v' }, pair.v),
          );
        }),
      );
    }

    /** A dialect table: a header row plus one row per entry. */
    function CardTable(props) {
      const node = props.node;
      return h(
        'table',
        { className: 'dsvc-table' },
        h(
          'thead',
          null,
          h(
            'tr',
            null,
            node.columns.map(function (column, index) {
              return h('th', { key: 'h' + index }, column);
            }),
          ),
        ),
        h(
          'tbody',
          null,
          node.rows.map(function (row, rowIndex) {
            return h(
              'tr',
              { key: 'r' + rowIndex },
              row.map(function (cell, cellIndex) {
                return h('td', { key: 'c' + cellIndex }, cell);
              }),
            );
          }),
        ),
      );
    }

    /** A dialect timeline: a dotted rail with time, title, and description. */
    function CardTimeline(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-tl' },
        node.items.map(function (item, index) {
          const last = index === node.items.length - 1;
          return h(
            'div',
            { key: 't' + index, className: 'dsvc-tl-ti' },
            h(
              'div',
              { className: 'dsvc-tl-rail' },
              h('span', { className: 'dsvc-tl-dot', 'aria-hidden': true }),
              last ? null : h('div', { className: 'dsvc-tl-ln' }),
            ),
            h(
              'div',
              { className: 'dsvc-tl-bd' },
              item.time === null ? null : h('div', { className: 'dsvc-tl-tm' }, item.time),
              h('div', { className: 'dsvc-tl-tt' }, item.title),
              item.desc === null ? null : h('div', { className: 'dsvc-tl-ds' }, item.desc),
            ),
          );
        }),
      );
    }

    /** The spoken progress line for one progress node. */
    function progressAria(node) {
      return (node.label === null ? '' : node.label + ' ') + Math.round(node.percent) + '%';
    }

    /** A dialect progress: a track or a ring, with label and value text. */
    function CardProgress(props) {
      const node = props.node;
      const right = node.valueLabel !== null ? node.valueLabel : Math.round(node.percent) + '%';
      if (node.shape === 'ring') {
        const radius = 22;
        const circumference = 2 * Math.PI * radius;
        return h(
          'div',
          { className: 'dsvc-progress dsvc-progress-ring' },
          h(
            'svg',
            { viewBox: '0 0 56 56', width: 56, height: 56, role: 'img', 'aria-label': progressAria(node) },
            h('circle', {
              cx: 28, cy: 28, r: radius, fill: 'none',
              stroke: 'var(--dsw-alias-border-l1)', 'stroke-width': 6,
            }),
            h('circle', {
              cx: 28, cy: 28, r: radius, fill: 'none',
              stroke: 'var(--dsw-alias-brand-primary)', 'stroke-width': 6,
              'stroke-linecap': 'round',
              'stroke-dasharray': (node.percent / 100 * circumference) + ' ' + circumference,
              transform: 'rotate(-90 28 28)',
            }),
          ),
          h(
            'div',
            { className: 'dsvc-progress-hd' },
            node.label === null ? null : h('span', { className: 'dsvc-progress-lb' }, node.label),
            h('span', { className: 'dsvc-progress-val' }, right),
          ),
        );
      }
      return h(
        'div',
        { className: 'dsvc-progress' },
        h(
          'div',
          { className: 'dsvc-progress-hd' },
          node.label === null ? null : h('span', { className: 'dsvc-progress-lb' }, node.label),
          h('span', { className: 'dsvc-progress-val' }, right),
        ),
        h(
          'div',
          {
            className: 'dsvc-progress-bar',
            role: 'progressbar',
            'aria-valuenow': Math.round(node.percent),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-label': progressAria(node),
          },
          h('i', { style: { width: node.percent + '%' } }),
        ),
      );
    }

    /** The tone class of one diff source line, or an empty string. */
    function diffLineClass(line) {
      if (line.indexOf('+') === 0) return 'add';
      if (line.indexOf('-') === 0) return 'del';
      if (line.indexOf('@@') === 0) return 'hunk';
      return '';
    }

    /** A dialect code block: a language chip above the source. */
    function CardCodeBlock(props) {
      const node = props.node;
      const children = node.diff
        ? node.code.split('\n').map(function (line, index) {
          return h('div', { key: 'l' + index, className: 'dsvc-code-line ' + diffLineClass(line) },
            line === '' ? '\u00a0' : line);
        })
        : [node.code];
      return h(
        'div',
        { className: 'dsvc-code' },
        h(
          'div',
          { className: 'dsvc-code-hd' },
          h('span', { className: 'dsvc-code-lg' }, node.lang),
        ),
        h.apply(null, ['pre', { className: 'dsvc-code-pre' }].concat(children)),
      );
    }

    /** A dialect badge: a small tone pill. */
    function CardBadge(props) {
      const node = props.node;
      return h('span', { className: 'dsvc-badge' + (node.tone === null ? '' : ' dsvc-badge-' + node.tone) }, node.text);
    }

    /** A dialect tag: a neutral chip for arrows and icons. */
    function CardTag(props) {
      const node = props.node;
      return h('span', { className: 'dsvc-tag' }, node.text);
    }

    /** A dialect avatar: a circle with the initial of the name. */
    function CardAvatar(props) {
      const node = props.node;
      const letters = Array.from(node.name);
      const letter = letters.length > 0 ? letters[0] : '·';
      const style = { background: node.color === null ? 'var(--dsw-alias-brand-primary)' : node.color };
      return h('span', { className: 'dsvc-avatar', style: style, 'aria-label': node.name }, letter);
    }

    /** Dialect tabs: one active pane behind a tab bar. */
    function CardTabs(props) {
      const node = props.node;
      const active = React.useState(0);
      const index = active[0];
      const setIndex = active[1];
      const shared = cardNodeProps(props);
      return h(
        'div',
        { className: 'dsvc-tabs' },
        h(
          'div',
          { className: 'dsvc-tabbar', role: 'tablist' },
          node.tabs.map(function (tab, tabIndex) {
            return h(
              'button',
              {
                key: 'b' + tabIndex,
                type: 'button',
                role: 'tab',
                className: 'dsvc-tab' + (tabIndex === index ? ' on' : ''),
                'aria-selected': tabIndex === index,
                onClick: function () { setIndex(tabIndex); },
              },
              tab.label,
            );
          }),
        ),
        node.tabs.map(function (tab, tabIndex) {
          if (tabIndex !== index) return null;
          return h(
            'div',
            { key: 'p' + tabIndex, className: 'dsvc-tab-pane', role: 'tabpanel' },
            tab.children.map(function (child, childIndex) {
              return h(CardNode, Object.assign({ key: 'c' + childIndex, node: child }, shared));
            }),
          );
        }),
      );
    }

    /** A dialect accordion: sections that expand one at a time, first open. */
    function CardAccordion(props) {
      const node = props.node;
      const opened = React.useState(0);
      const openIndex = opened[0];
      const setOpenIndex = opened[1];
      const shared = cardNodeProps(props);
      return h(
        'div',
        { className: 'dsvc-acc' },
        node.items.map(function (item, index) {
          const isOpen = index === openIndex;
          return h(
            'div',
            { key: 'a' + index, className: 'dsvc-acc-item' + (isOpen ? ' open' : '') },
            h(
              'button',
              {
                type: 'button',
                className: 'dsvc-acc-h',
                'aria-expanded': isOpen,
                onClick: function () { setOpenIndex(isOpen ? -1 : index); },
              },
              item.title,
              h('span', { className: 'dsvc-acc-ar', 'aria-hidden': true }, '▸'),
            ),
            isOpen ? h(
              'div',
              { className: 'dsvc-acc-b' },
              item.children.map(function (child, childIndex) {
                return h(CardNode, Object.assign({ key: 'c' + childIndex, node: child }, shared));
              }),
            ) : null,
          );
        }),
      );
    }

    /** A dialect carousel: a horizontally scrolling strip of child cards. */
    function CardCarousel(props) {
      const node = props.node;
      const shared = cardNodeProps(props);
      return h(
        'div',
        { className: 'dsvc-carousel' },
        node.items.map(function (child, index) {
          return h(
            'div',
            { key: 'ci' + index, className: 'dsvc-carousel-item' },
            h(CardNode, Object.assign({ node: child }, shared)),
          );
        }),
      );
    }

    /** A dialect gallery of inline data: URI images. */
    function CardGallery(props) {
      const node = props.node;
      return h(
        'div',
        { className: 'dsvc-gallery' },
        node.items.map(function (src, index) {
          return h('img', { key: 'g' + index, src: src, alt: '', className: 'dsvc-gallery-img' });
        }),
      );
    }

    /** One inline data: URI image. */
    function CardImage(props) {
      const node = props.node;
      return h('img', { src: node.src, alt: node.alt, className: 'dsvc-image' });
    }

    /** The aggregated tag standing in for the dialect's interactive widgets. */
    function CardInteractive(props) {
      const t = props.t;
      return h('div', { className: 'dsvc-inttag', role: 'note' }, t('cardInteractive'));
    }

    /** A dialect divider: one hairline rule. */
    function CardDivider() {
      return h('div', { className: 'dsvc-divider', role: 'separator' });
    }

    /** A dialect spacer: a fixed-height gap. */
    function CardSpacer(props) {
      const node = props.node;
      return h('div', { className: 'dsvc-spacer', style: { height: node.h + 'px' }, 'aria-hidden': true });
    }

    /** One skipped or damaged child: a gray row naming the component. */
    function CardSkip(props) {
      const node = props.node;
      return h(
        'div',
        {
          className: 'dsvc-skip' + (node.type === 'broken' ? ' dsvc-skip-broken' : ''),
          role: 'note',
          'aria-label': node.type === 'broken'
            ? '损坏的 ' + (node.name || '组件') + '，已跳过'
            : '不支持的组件 ' + (node.name || '值') + '，已跳过',
        },
        node.name === null ? null : h('span', { className: 'dsvc-skip-name' }, node.name),
      );
    }

    const CARD_MIN_WIDTHS = {
      metric: '96px', chart: '260px', compare: '280px', options: '220px', confirm: '220px',
      table: '280px', timeline: '220px', list: '240px', kv: '220px', progress: '220px',
      codeBlock: '260px', tabs: '280px', accordion: '240px', carousel: '280px', gallery: '260px',
      image: '200px', group: '240px',
    };

    function cardNodeProps(props) {
      const copy = {};
      for (const name of Object.keys(props)) {
        if (name !== 'node') copy[name] = props[name];
      }
      return copy;
    }

    /** One normalized card node as React content. */
    function CardNode(props) {
      const node = props.node;
      const shared = cardNodeProps(props);
      switch (node.type) {
        case 'stack':
          return h(
            'div',
            { className: 'dsvc-stack' },
            node.children.map(function (child, index) {
              return h(CardNode, Object.assign({ key: 'c' + index, node: child }, shared));
            }),
          );
        case 'row':
          return h(
            'div',
            { className: 'dsvc-row' },
            node.children.map(function (child, index) {
              return h(
                'div',
                { key: 'w' + index, className: 'dsvc-row-cell', style: { '--dsvc-minw': CARD_MIN_WIDTHS[child.type] || '160px' } },
                h(CardNode, Object.assign({ node: child }, shared)),
              );
            }),
          );
        case 'text':
          return h(CardText, props);
        case 'metric':
          return h(CardMetric, props);
        case 'chart':
          return h(CardChart, props);
        case 'steps':
          return h(CardSteps, props);
        case 'callout':
          return h(CardCallout, props);
        case 'compare':
          return h(CardCompare, props);
        case 'options':
          return h(CardOptions, props);
        case 'confirm':
          return h(CardConfirm, props);
        case 'group':
          return h(CardGroup, props);
        case 'list':
          return h(CardList, props);
        case 'kv':
          return h(CardKeyValue, props);
        case 'table':
          return h(CardTable, props);
        case 'timeline':
          return h(CardTimeline, props);
        case 'progress':
          return h(CardProgress, props);
        case 'codeBlock':
          return h(CardCodeBlock, props);
        case 'badge':
          return h(CardBadge, props);
        case 'tag':
          return h(CardTag, props);
        case 'avatar':
          return h(CardAvatar, props);
        case 'tabs':
          return h(CardTabs, props);
        case 'accordion':
          return h(CardAccordion, props);
        case 'carousel':
          return h(CardCarousel, props);
        case 'gallery':
          return h(CardGallery, props);
        case 'image':
          return h(CardImage, props);
        case 'interactiveTag':
          return h(CardInteractive, props);
        case 'divider':
          return h(CardDivider, props);
        case 'spacer':
          return h(CardSpacer, props);
        default:
          return h(CardSkip, props);
      }
    }

    /** The raw source of a body that named a component but cannot parse. */
    function BrokenJsonCard(props) {
      const t = props.t;
      const sent = React.useState(false);
      const isSent = sent[0];
      const setSent = sent[1];
      return h(
        'figure',
        { className: 'dsv-cards', 'data-state': 'broken' },
        h('div', { className: 'dsv-cards-source' }, props.node.source),
        h(
          'button',
          {
            type: 'button',
            className: 'dsv-cards-resend',
            disabled: isSent,
            'aria-label': isSent ? '已请求重发' : '请求模型修正 JSON 后重发这块卡片',
            onClick: function () {
              if (isSent) return;
              if (deliverAnswer(props, RESEND_MESSAGE)) setSent(true);
            },
          },
          t('cardResend'),
        ),
      );
    }

    /**
     * The whole component-card figure: a title row and the normalized node
     * tree, with the interactive props threaded to the answer surfaces.
     */
    function CardView(props) {
      const node = props.node;
      if (node.type === 'broken-json') return h(BrokenJsonCard, props);
      const shared = {
        streaming: props.streaming === true,
        expired: props.expired === true,
        running: props.running === true,
        sendReply: props.sendReply,
        sessionId: props.sessionId,
        t: props.t,
        replyTitle: typeof node.title === 'string' ? node.title : '',
      };
      return h(
        'figure',
        { className: 'dsv-cards', 'data-state': 'ok' },
        node.title === null ? null : h('div', { className: 'dsv-cards-title' }, node.title),
        h(
          'div',
          { className: 'dsv-cards-body' },
          h(CardNode, Object.assign({ node: node }, shared)),
        ),
      );
    }

    /**
     * The outer dsh-ui fence layer: a body that parses to component objects
     * renders as a card here; a top-level chart, an unidentified body, or an
     * over-limit body falls through to the inner layers via props.children.
     */
    function CardFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      const running = useRunning(props);
      try {
        const parsed = parseDshUiCards(props.code, { streaming: Boolean(props.streaming) });
        if (parsed.status === 'ok') {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(CardView, Object.assign({}, props, { node: parsed.node, t: t, running: running })),
          );
        }
        if (parsed.status === 'incomplete') {
          return h('div', { className: 'dsv-cards-skeleton', 'aria-busy': true });
        }
      } catch (error) {
        console.error('[dsh-visual-output] card fence failed:', error);
      }
      return props.children;
    }

    /** Lazy args view over one dsh-visual fence: the code block body is the payload. */
    function fenceArgs(code, title) {
      return {
        text(key) {
          if (key === 'svg') return code.trim() === '' ? null : code;
          if (key === 'title') return title;
          return null;
        },
        stringLength(key) {
          return key === 'svg' ? code.length : undefined;
        },
      };
    }

    /** A fence first line that opens the SVG document: the <svg tag. */
    const SVG_OPEN = /^<svg\b/i;

    /**
     * Mermaid's own leading diagram type words, from the 11.4.1 engine
     * detectors this plugin loads (graph, flowchart, sequenceDiagram,
     * classDiagram, stateDiagram, erDiagram, journey, gantt, pie,
     * quadrantChart, xychart-beta, requirement(Diagram), gitGraph, the five
     * C4 words, mindmap, timeline, kanban, sankey-beta, packet-beta,
     * block-beta, architecture, info, error), plus its %% comment/directive
     * lines and --- frontmatter. A first line matching this never leaves the
     * mermaid code as a title.
     */
    const MERMAID_TYPE = /^(?:graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline|gitGraph|journey|quadrantChart|xychart|requirement|C4(?:Context|Container|Component|Dynamic|Deployment)|block-beta|architecture|sankey-beta|packet-beta|kanban|info|error|---|%%)/i;

    /**
     * Split one fence body into its optional leading title line and the
     * diagram source, before normalize or the streaming decision touches
     * the body. The host's fence contract keeps the title inside code, the
     * body without its closing newline, when the model writes the title as
     * the line after the language word, and passes meta, the info string
     * after the language word, only when the title travels in the fence
     * head; both shapes must reach the renderer as one title plus one clean
     * source.
     *
     * A non-blank first line is the title when it does not begin the diagram
     * itself; isSourceLine decides what beginning the diagram means, because
     * the two fences differ: the <svg open tag for dsh-visual, a diagram
     * type keyword for mermaid, whose body legitimately opens with its type
     * declaration. Title priority: the body line, then the info-string meta,
     * then the caller's untitled fallback; the title is capped at 80
     * characters, and the source keeps the body verbatim from its second
     * line on.
     *
     * @param {string|undefined} code the fence body
     * @param {string|undefined} meta the info string after the language word
     * @param {function(string): boolean} isSourceLine tests one trimmed first line
     * @returns {{ title: string | null, source: string }} the title and the body
     */
    function splitFenceTitle(code, meta, isSourceLine) {
      const text = typeof code === 'string' ? code : '';
      const metaTitle = typeof meta === 'string' ? meta.trim() : '';
      const lineEnd = text.indexOf('\n');
      const firstLine = (lineEnd === -1 ? text : text.slice(0, lineEnd)).trim();
      if (firstLine !== '' && !isSourceLine(firstLine)) {
        return {
          title: firstLine.slice(0, 80),
          source: lineEnd === -1 ? '' : text.slice(lineEnd + 1),
        };
      }
      return {
        title: metaTitle === '' ? null : metaTitle.slice(0, 80),
        source: text,
      };
    }

    /** A trimmed first line that opens the SVG document itself. */
    function isSvgSourceLine(line) {
      return SVG_OPEN.test(line);
    }

    /**
     * A trimmed first line that opens mermaid code: one of the engine's own
     * diagram type words, or a leading %% comment/directive or ---
     * frontmatter line. Matching is case-insensitive, which only widens the
     * guard, so a line the engine could claim never leaves the code as a
     * title.
     */
    function isMermaidSourceLine(line) {
      return MERMAID_TYPE.test(line);
    }

    /**
     * One dsh-visual Markdown fence: a body that is one complete SVG document
     * renders as a card at the fence position, whether the title line sits
     * in the body or arrives as the info-string meta. While the reply
     * streams, an unparsed body shows the preparing skeleton; a settled body
     * that fails validation keeps the original code block.
     */
    function VisualFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      const streaming = props.streaming === true;
      const split = splitFenceTitle(props.code, props.meta, isSvgSourceLine);
      const source = split.source;
      if (source.trim() !== '') {
        try {
          normalizeSvg(source, 'f');
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(VisualCard, { block: { args: fenceArgs(source, split.title), isError: false }, phase: 'result', fallbackT: t }),
          );
        } catch (error) {
          if (!streaming) return props.children;
        }
      }
      if (streaming) {
        return h(
          VisualBoundary,
          { fallback: t('boundary'), fallbackHint: t('failedHint') },
          h(VisualCard, { block: { args: fenceArgs(source, split.title), isError: false }, phase: 'preparing', fallbackT: t }),
        );
      }
      return props.children;
    }

    /**
     * Inject one classic script tag and settle on the browser's own load or
     * error event. Nothing is read from the response: the UMD bundle either
     * installs window.mermaid or it does not.
     * @param {string} url the CDN URL to try
     * @returns {Promise<string>} the URL, once the tag has loaded
     */
    function injectMermaidScript(url) {
      return new Promise(function (resolve, reject) {
        if (typeof document === 'undefined' || document === null
          || typeof document.createElement !== 'function'
          || document.head === null || document.head === undefined
          || typeof document.head.appendChild !== 'function') {
          reject(new Error('no document head to receive ' + url));
          return;
        }
        const tag = document.createElement('script');
        tag.src = url;
        tag.onload = function () { resolve(url); };
        tag.onerror = function () { reject(new Error('failed to load ' + url)); };
        document.head.appendChild(tag);
      });
    }

    let mermaidEngine = null;
    let mermaidLoading = null;

    /**
     * The mermaid engine for this page: one shared script load that walks the
     * CDN chain in order. A chain that fails everywhere clears the in-flight
     * slot so a later attempt starts the chain over, and its rejection
     * carries dshMermaidLoad so the card can tell a missing engine apart from
     * a diagram the engine refused to draw.
     * @returns {Promise<object>} the window.mermaid engine
     */
    function ensureMermaid() {
      if (mermaidEngine !== null) return Promise.resolve(mermaidEngine);
      if (mermaidLoading !== null) return mermaidLoading;
      let index = 0;
      const attempt = function () {
        if (index >= MERMAID_URLS.length) {
          const failure = new Error('mermaid ' + MERMAID_VERSION + ': every CDN source failed');
          failure.dshMermaidLoad = true;
          return Promise.reject(failure);
        }
        const url = MERMAID_URLS[index];
        index += 1;
        return injectMermaidScript(url).then(function () {
          const engine = typeof window === 'undefined' ? undefined : window.mermaid;
          if (engine === null || engine === undefined) {
            throw new Error('window.mermaid is still missing after loading ' + url);
          }
          return engine;
        }).catch(function () {
          return attempt();
        });
      };
      mermaidLoading = attempt().then(function (engine) {
        mermaidEngine = engine;
        mermaidLoading = null;
        return engine;
      }, function (error) {
        mermaidLoading = null;
        throw error;
      });
      return mermaidLoading;
    }

    let mermaidRenderIds = 0;

    /**
     * A fresh DOM id for one mermaid render. The engine keys temporary
     * elements and generated CSS by it, so ids must never repeat.
     * @returns {string} the render id
     */
    function nextMermaidId() {
      mermaidRenderIds += 1;
      return 'dsh-mermaid-' + mermaidRenderIds;
    }

    /**
     * The desktop's resolved scheme as a mermaid theme name. The theme
     * presenter flips the boolean body attribute data-ds-dark-theme; the boot
     * style also declares :root{color-scheme}; the system scheme is the last
     * resort. Every step is best-effort and falls through on failure.
     * @returns {string} 'dark' or 'default'
     */
    function mermaidTheme() {
      try {
        if (typeof document !== 'undefined' && document !== null && document.body !== null
          && document.body !== undefined && typeof document.body.hasAttribute === 'function'
          && document.body.hasAttribute('data-ds-dark-theme')) {
          return 'dark';
        }
      } catch (error) {
        // The next probe decides.
      }
      try {
        if (typeof getComputedStyle === 'function' && typeof document !== 'undefined'
          && document !== null && document.documentElement !== null
          && document.documentElement !== undefined) {
          const scheme = getComputedStyle(document.documentElement).colorScheme;
          if (typeof scheme === 'string' && scheme.indexOf('dark') >= 0) return 'dark';
        }
      } catch (error) {
        // The last probe decides.
      }
      try {
        if (typeof matchMedia === 'function'
          && matchMedia('(prefers-color-scheme: dark)').matches === true) {
          return 'dark';
        }
      } catch (error) {
        // Light is the safe default.
      }
      return 'default';
    }

    /**
     * The current theme plus a live subscription to its flips: the body
     * attribute the presenter toggles, and the system scheme behind a
     * 'system' preference. Returns the mermaid theme name.
     * @returns {string} 'dark' or 'default'
     */
    function useMermaidTheme() {
      const state = React.useState(mermaidTheme);
      const value = state[0];
      const setTheme = state[1];
      React.useEffect(function () {
        let observer = null;
        let media = null;
        let mediaHandler = null;
        try {
          if (typeof MutationObserver === 'function' && typeof document !== 'undefined'
            && document !== null && document.body !== null && document.body !== undefined) {
            observer = new MutationObserver(function () {
              setTheme(mermaidTheme());
            });
            observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
          }
          if (typeof matchMedia === 'function') {
            media = matchMedia('(prefers-color-scheme: dark)');
            if (media !== null && media !== undefined && typeof media.addEventListener === 'function') {
              mediaHandler = function () { setTheme(mermaidTheme()); };
              media.addEventListener('change', mediaHandler);
            }
          }
        } catch (error) {
          // Subscriptions are best-effort; the current value still applies.
        }
        return function () {
          try {
            if (observer !== null && typeof observer.disconnect === 'function') observer.disconnect();
            if (media !== null && media !== undefined && mediaHandler !== null
              && typeof media.removeEventListener === 'function') {
              media.removeEventListener('change', mediaHandler);
            }
          } catch (error) {
            // Teardown is best-effort too.
          }
        };
      }, []);
      return value;
    }

    /**
     * The preparing view while a fence streams or the engine works: the same
     * skeleton shape the other fences show. While a fence streams it also
     * prefetches the engine, so the settled body can render without paying
     * the CDN latency after the text is final.
     */
    function MermaidPreparing(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      React.useEffect(function () {
        if (props.prefetch !== true) return undefined;
        ensureMermaid().catch(function () {
          // The settle path reports load failures; the skeleton stays quiet.
        });
        return undefined;
      }, []);
      return h(
        'div',
        { className: 'dsm-skeleton', 'aria-busy': true },
        h('div', { className: 'dsm-skel-line', 'data-w': '80' }),
        h('div', { className: 'dsm-skel-line', 'data-w': '55' }),
        h('div', { className: 'dsm-skel-line', 'data-w': '35' }),
        h('div', { className: 'dsm-loading' }, t('drawing')),
      );
    }

    /** The header glyph: one box flowing into another. */
    function mermaidMark() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 14, height: 14, focusable: 'false' },
        h('rect', { x: 1.5, y: 2.5, width: 5.5, height: 4, rx: 1.2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 }),
        h('rect', { x: 9, y: 9.5, width: 5.5, height: 4, rx: 1.2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2 }),
        h('path', { d: 'M4.25 6.5V9.75H7.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        h('path', { d: 'M6.5 8.35 7.6 9.75 6.5 11.15', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      );
    }

    /**
     * One mermaid fence body: the engine's diagram, the source behind a
     * toggle, the preparing skeleton while the engine works, and the offline
     * degrade with a retry. An engine that never arrives shows the source and
     * the notice; a diagram the engine refuses throws during render so the
     * boundary card takes over, the same failure surface the dsh-visual path
     * already owns. The injected markup is the engine's own output under
     * securityLevel 'strict': the engine's sanitizer, not a client whitelist,
     * is this path's trust boundary.
     */
    function MermaidCard(props) {
      const t = props.t;
      const code = props.code;
      const title = typeof props.title === 'string' && props.title !== '' ? props.title : t('untitled');
      const theme = useMermaidTheme();
      const renderState = React.useState({ status: 'loading', svg: null, error: null });
      const state = renderState[0];
      const setRenderState = renderState[1];
      const viewState = React.useState('diagram');
      const view = viewState[0];
      const setView = viewState[1];
      const fullscreenState = React.useState(false);
      const fullscreen = fullscreenState[0];
      const setFullscreen = fullscreenState[1];
      const attemptState = React.useState(0);
      const attempts = attemptState[0];
      const setAttempts = attemptState[1];

      React.useEffect(function () {
        let cancelled = false;
        setRenderState({ status: 'loading', svg: null, error: null });
        ensureMermaid().then(function (engine) {
          if (cancelled) return undefined;
          engine.initialize({ startOnLoad: false, securityLevel: 'strict', theme: theme });
          return Promise.resolve(engine.render(nextMermaidId(), code)).then(function (result) {
            if (cancelled) return undefined;
            setRenderState({
              status: 'ready',
              svg: result !== null && result !== undefined && typeof result.svg === 'string' ? result.svg : '',
              error: null,
            });
            return undefined;
          });
        }).catch(function (error) {
          if (cancelled) return;
          const failure = error !== null && error !== undefined && error instanceof Error
            ? error : new Error(String(error));
          if (failure.dshMermaidLoad === true) {
            setRenderState({ status: 'offline', svg: null, error: null });
          } else {
            setRenderState({ status: 'error', svg: null, error: failure });
          }
        });
        return function () { cancelled = true; };
      }, [code, theme, attempts]);

      if (state.status === 'error') throw state.error;

      let body;
      if (state.status === 'ready') {
        body = view === 'source'
          ? h('pre', { className: 'dsm-source' }, code)
          : h('div', { className: 'dsm-diagram', dangerouslySetInnerHTML: { __html: state.svg } });
      } else if (state.status === 'offline') {
        body = h(
          'div',
          { className: 'dsm-degrade' },
          h('div', { className: 'dsm-notice', role: 'note' }, t('mermaidOffline')),
          h('pre', { className: 'dsm-source' }, code),
          h('button', {
            type: 'button',
            className: 'dsm-retry',
            onClick: function () {
              setView('diagram');
              setAttempts(attempts + 1);
            },
          }, t('mermaidPreview')),
        );
      } else {
        body = h(MermaidPreparing, { t: t });
      }

      return h(
        'figure',
        { className: 'dsm-card', 'data-state': state.status },
        h(
          'div',
          { className: 'dsm-head' },
          h('span', { className: 'dsm-mark', 'aria-hidden': true }, mermaidMark()),
          h('span', { className: 'dsm-title', title: title }, title),
        ),
        state.status === 'ready' ? h(
          'div',
          { className: 'dsm-tools' },
          h('button', {
            type: 'button',
            className: 'dsm-tool',
            'aria-pressed': view === 'source',
            onClick: function () { setView(view === 'source' ? 'diagram' : 'source'); },
          }, t('mermaidSource')),
          h('button', {
            type: 'button',
            className: 'dsm-tool',
            onClick: function () { setFullscreen(true); },
          }, t('mermaidFullscreen')),
        ) : null,
        h('div', { className: 'dsm-body' }, body),
        fullscreen === true && state.status === 'ready' ? h(MermaidFullscreen, {
          svg: state.svg,
          title: title,
          t: t,
          onClose: function () { setFullscreen(false); },
        }) : null,
      );
    }

    /**
     * The fullscreen stage: the same engine SVG enlarged, the fence title,
     * and Escape or the close glyph to leave. The page scroll locks while it
     * is open and unlocks when the layer unmounts.
     */
    function MermaidFullscreen(props) {
      React.useEffect(function () {
        if (typeof document === 'undefined' || document === null) return undefined;
        const onKey = function (event) {
          if (event !== null && event !== undefined && event.key === 'Escape') props.onClose();
        };
        const body = document.body;
        const hasBody = body !== null && body !== undefined && body.style !== null && body.style !== undefined;
        const previousOverflow = hasBody ? body.style.overflow : undefined;
        if (typeof document.addEventListener === 'function') document.addEventListener('keydown', onKey);
        if (hasBody) body.style.overflow = 'hidden';
        return function () {
          if (typeof document.removeEventListener === 'function') document.removeEventListener('keydown', onKey);
          if (hasBody) body.style.overflow = previousOverflow;
        };
      }, []);
      return h(
        'div',
        { className: 'dsm-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': props.title },
        h(
          'div',
          { className: 'dsm-overlay-bar' },
          h('span', { className: 'dsm-overlay-title' }, props.title),
          h('button', {
            type: 'button',
            className: 'dsm-overlay-close',
            'aria-label': props.t('mermaidClose'),
            onClick: props.onClose,
          }, svgCross()),
        ),
        h('div', { className: 'dsm-overlay-stage', dangerouslySetInnerHTML: { __html: props.svg } }),
      );
    }

    /**
     * One mermaid Markdown fence: a settled non-empty body renders the card;
     * a streaming body shows the preparing skeleton, because the engine
     * cannot parse a partial diagram, so rendering waits for the final text —
     * the same stream/settle split the dsh-visual layer uses; an empty
     * settled body keeps the original code block. A leading title line is
     * lifted off the body the same way, guarded so a first line that names
     * a diagram type stays in the code the engine parses.
     */
    function MermaidFenceLayer(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return key; };
      const streaming = props.streaming === true;
      const split = splitFenceTitle(props.code, props.meta, isMermaidSourceLine);
      if (streaming) {
        return h(MermaidPreparing, { t: t, prefetch: true });
      }
      if (split.source.trim() === '') {
        return props.children;
      }
      return h(
        VisualBoundary,
        { fallback: t('boundary'), fallbackHint: t('failedHint') },
        h(MermaidCard, { code: split.source, title: split.title, t: t }),
      );
    }

    /** Install the card stylesheet once and drop it again on teardown. */
    function installStyles() {
      const tagId = 'dsh-visual-output/card';
      if (typeof document === 'undefined' || document.querySelector('style[data-plugin-css="' + tagId + '"]')) {
        return function () {};
      }
      const tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-visual-output';
      tag.dataset.pluginCss = tagId;
      tag.textContent = CSS;
      document.head.append(tag);
      return function () {
        tag.remove();
      };
    }

    return {
      name: 'visualizer',
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        ctx.effect(function () {
          return ctx.locale.register(NS, { zh: zh, en: en });
        }, 'dsh-visual-output: dictionaries');
        const t = ctx.locale.bind(NS);
        ctx.effect(installStyles, 'dsh-visual-output: card styles');

        const VisualRow = function VisualRow(props) {
          return h(
            VisualBoundary,
            { fallback: t('boundary'), fallbackHint: t('failedHint') },
            h(VisualCard, Object.assign({}, props, { fallbackT: t })),
          );
        };

        ctx.effect(function () {
          return ctx.slots.inject(SLOT, function () {
            return ctx.slots.register(
              { name: SLOT, key: TOOL, locale: NS },
              VisualRow,
            );
          });
        }, 'dsh-visual-output: visual row');

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              { name: FENCE, key: FENCE_KEY, id: 'dsh-visual-output/fence/dsh-ui', locale: NS, order: 0 },
              ChartFenceLayer,
            );
          });
        }, 'dsh-visual-output: chart fence');

        const sendCardReply = makeCardSender(ctx);
        const CardFenceRow = function CardFenceRow(props) {
          return h(CardFenceLayer, Object.assign({}, props, { sendReply: sendCardReply }));
        };

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              // Nested outside the chart layer: hoc layers nest by ascending
              // order, lowest outermost, and the chart layer sits at 0.
              { name: FENCE, key: FENCE_KEY, id: 'dsh-visual-output/fence/dsh-ui-cards', locale: NS, order: -100 },
              CardFenceRow,
            );
          });
        }, 'dsh-visual-output: card fence');

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              { name: FENCE, key: VISUAL_FENCE_KEY, id: 'dsh-visual-output/fence/dsh-visual', locale: NS },
              VisualFenceLayer,
            );
          });
        }, 'dsh-visual-output: visual fence');

        ctx.effect(function () {
          return ctx.slots.inject(FENCE, function () {
            return ctx.slots.register(
              { name: FENCE, key: MERMAID_FENCE_KEY, id: 'dsh-visual-output/fence/mermaid', locale: NS },
              MermaidFenceLayer,
            );
          });
        }, 'dsh-visual-output: mermaid fence');
      },
    };
  },
});
