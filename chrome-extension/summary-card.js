// A classic script also supports side-effect imports without a separate build.
(() => {
  if (globalThis.SelectSummaryCard) {
    return;
  }

  const svgNamespace = 'http://www.w3.org/2000/svg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const enterDuration = 420;
  const exitDuration = 260;
  const visibleTransform = 'translate3d(0, 0, 0) scale(1)';
  const hiddenTransform = 'translate3d(18px, 0, 0) scale(0.97)';

  /** @param {string} tagName @param {Object} attributes @returns {SVGElement} */
  function svgElement(tagName, attributes) {
    const element = document.createElementNS(svgNamespace, tagName);

    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }

    return element;
  }

  // Original button artwork is dedicated under CC0 1.0.
  /** @param {string} kind @returns {SVGElement} */
  function buttonIcon(kind) {
    const svg = svgElement('svg', {
      viewBox: '0 0 32 32',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      focusable: 'false'
    });

    const path = svgElement('path', {
      d: kind === 'close' ? 'M12 12l8 8m0-8-8 8' : 'M12 12h14v14H12zM6 20V6h14'
    });

    svg.append(path);

    return svg;
  }

  function styleHost(host, placement) {
    const styles = {
      all: 'initial',
      'font-family':
        '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif',
      position: placement === 'floating' ? 'fixed' : 'absolute',
      bottom: '20px',
      right: '20px',
      width: 'min(350px, calc(100% - 40px))',
      'z-index': placement === 'floating' ? '2147483647' : '4',
      opacity: '0',
      transform: hiddenTransform,
      'transform-origin': 'right center',
      'transition-property': 'transform, opacity',
      'transition-duration': `${enterDuration}ms`,
      'transition-timing-function': 'cubic-bezier(0.16, 1, 0.3, 1)'
    };

    // Host-page CSS must not override the card's placement or inherited font.
    for (const [name, value] of Object.entries(styles)) {
      host.style.setProperty(name, value, 'important');
    }

    host.dataset.placement = placement;
  }

  function createShadow(host) {
    const shadow = host.attachShadow({ mode: 'closed' });
    const stylesheet = document.createElement('link');

    stylesheet.rel = 'stylesheet';
    stylesheet.href = chrome.runtime.getURL('summary.css');
    const stylesReady = new Promise((resolve) => {
      stylesheet.addEventListener('load', resolve, { once: true });
      stylesheet.addEventListener('error', resolve, { once: true });
    });
    shadow.append(stylesheet);

    return { shadow, stylesReady };
  }

  /** @param {Object} [options] @returns {{host: HTMLElement, update: Function, close: Function, destroy: Function}} */
  function create({
    container = document.documentElement,
    placement = 'floating',
    autoDismiss = true,
    onClose = () => {}
  } = {}) {
    const host = document.createElement('select-summary-card');

    styleHost(host, placement);

    const state = {
      host, ...createShadow(host), container, autoDismiss, onClose,
      clockAnimations: [], kind: 'summary', card: null,
      destroyed: false, closing: false, revealed: false,
      enterFrame: undefined, finishExit: undefined
    };

    return {
      host,
      update: (options) => update(state, options),
      close: (reason = 'manual') => close(state, reason),
      destroy: () => destroy(state)
    };
  }

  /** @param {Object} state @returns {void} */
  function clearClock(state) {
    const [clock] = state.clockAnimations;
    if (!clock) return;

    clock.onfinish = null;
    for (const animation of state.clockAnimations) animation.cancel();
    state.clockAnimations = [];
  }

  function pauseClock(state) {
    const [clock] = state.clockAnimations;
    if (!clock) return;

    const elapsed = clock.currentTime ?? 0;
    for (const animation of state.clockAnimations) {
      animation.pause();
      // Hold both halves at the event's time while the browser processes the pause.
      animation.currentTime = elapsed;
    }
  }

  /** @param {Object} state @returns {void} */
  function destroy(state) {
    clearClock(state);
    state.destroyed = true;
    cancelAnimationFrame(state.enterFrame);
    state.finishExit?.();
    state.host.remove();
  }

  async function open(state) {
    await state.stylesReady;
    const { host } = state;
    if (state.destroyed || state.closing || !host.isConnected) return;

    const enableHover = () => { host.dataset.entered = ''; };
    const reveal = () => {
      state.enterFrame = undefined;
      state.revealed = true;
      host.style.setProperty('transform', visibleTransform, 'important');
      host.style.setProperty('opacity', '1', 'important');

      const slide = host.getAnimations().find(
        (animation) => animation.transitionProperty === 'transform'
      );
      if (slide) {
        void slide.finished.then(enableHover, () => {});
      } else {
        enableHover();
      }
    };

    if (reducedMotion.matches) {
      host.style.setProperty('transition-duration', '0ms', 'important');
      reveal();
      return;
    }

    state.enterFrame = requestAnimationFrame(() => {
      state.enterFrame = requestAnimationFrame(reveal);
    });
  }

  function animateClose(state) {
    const { host } = state;
    const currentStyle = getComputedStyle(host);
    const { transform, opacity } = currentStyle;

    // Commit the current pose so an interrupted entrance gets the full exit timing.
    host.style.setProperty('transition-duration', '0ms', 'important');
    host.style.setProperty('transform', transform, 'important');
    host.style.setProperty('opacity', opacity, 'important');
    // Reading the pose flushes the transition reset before applying the exit.
    getComputedStyle(host).getPropertyValue('transform');

    return new Promise((resolve) => {
      function finish() {
        clearTimeout(fallback);
        host.removeEventListener('transitionend', onTransitionEnd);
        state.finishExit = undefined;
        resolve();
      }

      function onTransitionEnd(event) {
        if (event.target === host && event.propertyName === 'transform' &&
            event.elapsedTime === exitDuration / 1000) {
          finish();
        }
      }

      const fallback = setTimeout(finish, exitDuration + 50);
      state.finishExit = finish;
      host.addEventListener('transitionend', onTransitionEnd);
      host.style.setProperty('transition-duration', `${exitDuration}ms`, 'important');
      host.style.setProperty('transition-timing-function', 'cubic-bezier(0.32, 0.72, 0, 1)', 'important');
      host.style.setProperty('transform', hiddenTransform, 'important');
      host.style.setProperty('opacity', '0', 'important');
    });
  }

  /** @param {Object} state @param {string} [reason] @returns {Promise<void>} */
  async function close(state, reason = 'manual') {
    if (state.destroyed || state.closing) return;

    const { host, onClose } = state;
    state.closing = true;
    host.dataset.closing = 'true';
    host.inert = true;
    pauseClock(state);
    onClose({ kind: state.kind, reason });
    if (state.destroyed) return;

    if (host.isConnected && state.revealed && !reducedMotion.matches) {
      await animateClose(state);
    }

    if (!state.destroyed) destroy(state);
  }

  function createBrand() {
    const brand = document.createElement('span');
    const logo = document.createElement('img');
    const brandLabel = document.createElement('span');

    brand.className = 'brand';
    logo.src = chrome.runtime.getURL('icon/onboarding.svg');
    logo.alt = '';
    logo.width = logo.height = 22;
    brandLabel.textContent = 'Select Summary';
    brand.append(logo, brandLabel);

    return brand;
  }

  function dismissDuration(state) {
    if (!state.autoDismiss) return 0;
    if (state.kind === 'summary') return 25_000;
    if (state.kind === 'error') return 10_000;

    return 0;
  }

  function createTimerRing() {
    const ring = document.createElement('span');
    ring.className = 'timer-ring';
    ring.setAttribute('aria-hidden', 'true');

    for (const side of ['right', 'left']) {
      const half = document.createElement('span');
      const sweep = document.createElement('span');

      half.className = `timer-half timer-half-${side}`;
      sweep.className = 'timer-sweep';
      half.append(sweep);
      ring.append(half);
    }

    return ring;
  }

  function createDismissButton(state) {
    const dismiss = document.createElement('button');

    dismiss.type = 'button';
    dismiss.className = 'close';
    dismiss.style.backgroundColor = 'var(--close-background, transparent)';
    dismiss.setAttribute('aria-label', 'Close summary card');
    dismiss.append(createTimerRing(), buttonIcon('close'));
    dismiss.addEventListener('click', () => close(state));

    return dismiss;
  }

  function createHeader(brand, dismiss) {
    const header = document.createElement('div');

    header.className = 'header';
    header.append(brand, dismiss);

    return header;
  }

  function createContent(kind, text) {
    if (kind !== 'loading') {
      const paragraph = document.createElement('p');

      paragraph.className = 'text';
      // Provider output stays literal, including any HTML-like source text.
      paragraph.textContent = text;

      return paragraph;
    }

    const skeleton = document.createElement('div');

    skeleton.className = 'skeleton';
    skeleton.setAttribute('aria-hidden', 'true');

    for (let index = 0; index < 3; index++) {
      skeleton.append(document.createElement('span'));
    }

    return skeleton;
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      label.textContent = 'Copied';
    } catch {
      label.textContent = 'Select text to copy';
    }
  }

  function createActions(text) {
    const actions = document.createElement('div');
    const copy = document.createElement('button');
    const label = document.createElement('span');

    actions.className = 'actions';
    copy.type = 'button';
    copy.className = 'copy';
    label.textContent = 'Copy';
    copy.append(buttonIcon('copy'), label);
    copy.addEventListener('click', () => copyText(text, label));
    actions.append(copy);

    return actions;
  }

  function createCard(state) {
    const card = document.createElement('section');

    card.addEventListener('mouseenter', () => {
      if (!state.closing) pauseClock(state);
    });
    card.addEventListener('mouseleave', () => {
      if (state.closing) return;

      for (const animation of state.clockAnimations) animation.play();
    });
    state.shadow.append(card);

    return card;
  }

  function startClock(state, dismiss, duration) {
    if (!duration) return;

    const [right, left] = dismiss.querySelectorAll('.timer-sweep');
    const timing = { duration, easing: 'linear', fill: 'both' };
    // Rotate behind fixed clips so the ring edge stays sharp throughout the sweep.
    const clock = right.animate([
      { transform: 'rotate(0turn)' },
      { transform: 'rotate(0.5turn)', offset: 0.5 },
      { transform: 'rotate(0.5turn)' }
    ], timing);
    const secondHalf = left.animate([
      { transform: 'rotate(0.5turn)' },
      { transform: 'rotate(0.5turn)', offset: 0.5 },
      { transform: 'rotate(1turn)' }
    ], timing);

    state.clockAnimations = [clock, secondHalf];
    clock.onfinish = () => close(state, 'timeout');
    if (state.card.matches(':hover')) pauseClock(state);
  }

  function renderCard(state, text) {
    const card = state.card ??= createCard(state);
    const { kind } = state;
    const brand = createBrand();
    const duration = dismissDuration(state);
    const dismiss = createDismissButton(state);

    card.className = `card ${kind}`;
    card.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    card.setAttribute(
      'aria-label',
      kind === 'loading' ? 'Generating summary' : 'Select Summary'
    );
    card.setAttribute('aria-busy', String(kind === 'loading'));
    card.replaceChildren(createHeader(brand, dismiss), createContent(kind, text));

    if (kind === 'summary') {
      card.append(createActions(text));
    }

    if (!state.host.isConnected) {
      state.container.append(state.host);
      void open(state);
    }

    if (duration) {
      void state.stylesReady.then(() => {
        if (!state.destroyed && !state.closing && card.contains(dismiss)) {
          startClock(state, dismiss, duration);
        }
      });
    }
  }

  /** @param {Object} state @param {Object} options @returns {void} */
  function update(state, { kind: nextKind = 'summary', text }) {
    if (state.destroyed || state.closing) {
      return;
    }

    clearClock(state);
    state.kind = nextKind;
    renderCard(state, text);
  }

  globalThis.SelectSummaryCard = Object.freeze({ create });
})();
