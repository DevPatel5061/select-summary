// Loaded after the bundled markdown-it 15.1.0 and KaTeX 0.19.1 browser builds.
(() => {
  if (globalThis.SelectSummaryFormat) return;

  const markdown = globalThis.markdownit({ html: false });
  const katex = globalThis.katex;
  const delimiters = [
    ['$$', '$$', true],
    ['\\[', '\\]', true],
    ['\\(', '\\)', false],
    ['$', '$', false]
  ];
  const tags = new Set([
    'p', 'em', 'strong', 's', 'a', 'blockquote', 'ul', 'ol', 'li',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'
  ]);

  function readMath(state, silent) {
    const { src, pos, posMax } = state;
    const pair = delimiters.find(([open]) => src.startsWith(open, pos));
    if (!pair) return false;

    const [open, close, displayMode] = pair;
    const start = pos + open.length;
    let end = start;
    for (; end < posMax; end++) {
      if (src.startsWith(close, end)) break;
      if (!displayMode && src[end] === '\n') return false;
      if (src[end] === '\\') end++;
    }
    const after = end + close.length;
    if (after > posMax || end === start) return false;

    const expression = src.slice(start, end);
    // Whitespace and a following digit distinguish common currency amounts from math.
    if (open === '$' && (/^\s|\s$/.test(expression) || /[\d$]/.test(src[after] ?? ''))) {
      return false;
    }

    if (!silent) {
      const token = state.push('math', '', 0);
      token.content = expression;
      token.meta = { displayMode, original: src.slice(pos, after) };
    }
    state.pos = after;
    return true;
  }

  markdown.inline.ruler.before('escape', 'summary_math', readMath);

  function renderMath(expression, displayMode, original = expression) {
    const element = document.createElement('span');
    if (displayMode) element.className = 'display-math';

    try {
      katex.render(expression, element, {
        displayMode,
        output: 'mathml',
        trust: false,
        maxExpand: 250,
        maxSize: 10
      });
    } catch {
      element.textContent = original;
    }
    return element;
  }

  function createContainer(token) {
    const href = token.tag === 'a' ? token.attrGet('href') : null;
    const isWebLink = href && /^https?:\/\//i.test(href);
    const tag = token.tag === 'a' && !isWebLink ? 'span' : token.tag;
    const element = document.createElement(tags.has(tag) ? tag : 'span');

    if (isWebLink) {
      element.href = href;
      element.target = '_blank';
      element.rel = 'noopener noreferrer';
    }
    if (tag === 'ol' && token.attrGet('start')) element.start = Number(token.attrGet('start'));
    return element;
  }

  function appendTokens(root, tokens) {
    const parents = [root];
    for (const token of tokens) {
      if (token.hidden) continue;

      const parent = parents.at(-1);
      if (token.nesting === 1) {
        const element = createContainer(token);
        parent.append(element);
        parents.push(element);
      } else if (token.nesting === -1) {
        parents.pop();
      } else {
        appendToken(parent, token);
      }
    }
  }

  function appendToken(parent, token) {
    switch (token.type) {
      case 'inline':
        appendTokens(parent, token.children);
        break;
      case 'math':
        parent.append(renderMath(token.content, token.meta.displayMode, token.meta.original));
        break;
      case 'code_inline': {
        const code = document.createElement('code');
        code.textContent = token.content;
        parent.append(code);
        break;
      }
      case 'fence':
      case 'code_block': {
        if (/^(math|latex|tex)(\s|$)/i.test(token.info)) {
          parent.append(renderMath(token.content, true));
          break;
        }
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = token.content;
        pre.append(code);
        parent.append(pre);
        break;
      }
      case 'hr':
      case 'hardbreak':
        parent.append(document.createElement(token.type === 'hr' ? 'hr' : 'br'));
        break;
      case 'softbreak':
        parent.append('\n');
        break;
      default:
        // Raw markup and image descriptions remain text content.
        parent.append(token.content);
    }
  }

  function render(root, text) {
    const fragment = document.createDocumentFragment();
    try {
      appendTokens(fragment, markdown.parse(text, {}));
      root.append(fragment);
    } catch {
      root.textContent = text;
    }
  }

  globalThis.SelectSummaryFormat = Object.freeze({ render });
})();
