// A classic script also supports side-effect imports without a separate build.
(() => {
  if (globalThis.SelectSummaryCard) {
    return;
  }

  const svgNamespace = 'http://www.w3.org/2000/svg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const enterDuration = 420;
  const exitDuration = 260;
  const copyFeedbackDuration = 1800;
  const contentFadeDuration = 200;
  const visibleTransform = 'translate3d(0, 0, 0) scale(1)';
  const hiddenTransform = 'translate3d(18px, 0, 0) scale(0.97)';
  const buttonPaths = {
    close: 'M12 12l8 8m0-8-8 8',
    copy: 'M12 12h14v14H12zM6 20V6h14',
    check: 'm7 16 6 6 12-12'
  };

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
      class: `${kind}-icon`,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': kind === 'check' ? '2.8' : '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      focusable: 'false'
    });

    svg.append(svgElement('path', { d: buttonPaths[kind] }));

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
    stylesheet.href = chrome.runtime.getURL('src/features/summary/summary.css');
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
      enterFrame: undefined, finishExit: undefined, copyFeedbackTimer: undefined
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
    state.card.classList.remove('is-clock-paused');
  }

  function pauseClock(state) {
    const [clock] = state.clockAnimations;
    if (!clock) return;

    const elapsed = clock.currentTime ?? 0;
    for (const animation of state.clockAnimations) {
      animation.pause();
      // Hold the whole ring at the event's time while the browser processes the pause.
      animation.currentTime = elapsed;
    }
  }

  function setClockHover(state, hovered) {
    if (state.closing || !state.clockAnimations.length) return;

    state.card.classList.toggle('is-clock-paused', hovered);
    if (hovered) {
      pauseClock(state);
    } else {
      for (const animation of state.clockAnimations) animation.play();
    }
  }

  /** @param {Object} state @returns {void} */
  function destroy(state) {
    clearClock(state);
    clearTimeout(state.copyFeedbackTimer);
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
    clearTimeout(state.copyFeedbackTimer);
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
    logo.src = chrome.runtime.getURL('assets/icons/onboarding.svg');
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

  function timerShape(className, tagName, attributes) {
    const svg = svgElement('svg', { viewBox: '0 0 28 28', class: className });
    svg.append(svgElement(tagName, attributes));
    return svg;
  }

  function createTimerRing() {
    const ring = document.createElement('span');
    const progress = document.createElement('span');
    const cap = { cx: '14', cy: '2' };
    ring.className = 'timer-ring';
    ring.setAttribute('aria-hidden', 'true');
    progress.className = 'timer-progress';

    for (const side of ['right', 'left']) {
      const half = document.createElement('span');
      half.className = `timer-half timer-half-${side}`;
      half.append(timerShape('timer-sweep', 'path', { d: 'M14 2a12 12 0 0 0 0 24' }));
      progress.append(half);
    }

    progress.append(
      timerShape('timer-cap', 'circle', cap),
      timerShape('timer-cap timer-tip', 'circle', cap)
    );
    ring.append(timerShape('timer-track', 'circle', { cx: '14', cy: '14', r: '12' }), progress);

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
    if (kind === 'summary' && globalThis.SelectSummaryFormat) {
      const summary = document.createElement('div');
      summary.className = 'text formatted-summary';
      globalThis.SelectSummaryFormat.render(summary, text);
      return summary;
    }

    if (kind !== 'loading') {
      const paragraph = document.createElement('p');

      paragraph.className = 'text';
      paragraph.textContent = text;

      return paragraph;
    }

    const skeleton = document.createElement('div');

    skeleton.className = 'skeleton';
    skeleton.setAttribute('aria-hidden', 'true');

    for (let index = 0; index < 4; index++) {
      skeleton.append(document.createElement('span'));
    }

    return skeleton;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  function createActions(state, text, sourceWords, summaryWords) {
    const actions = document.createElement('footer');
    const copy = document.createElement('button');
    const status = document.createElement('span');

    actions.className = 'actions';
    if (Number.isInteger(sourceWords) && sourceWords > 0 &&
        Number.isInteger(summaryWords) && summaryWords >= 0 && summaryWords <= sourceWords) {
      const stats = document.createElement('span');
      const change = Math.round((sourceWords - summaryWords) * 100 / sourceWords);
      stats.className = 'word-stats';
      stats.textContent = `${sourceWords}w → ${summaryWords}w (${change}% shorter)`;
      actions.append(stats);
    }

    status.className = 'copy-status';
    status.setAttribute('role', 'status');
    copy.type = 'button';
    copy.className = 'copy';
    copy.title = 'Copy summary';
    copy.setAttribute('aria-label', 'Copy summary');
    copy.append(buttonIcon('copy'), buttonIcon('check'));
    let copyRequest = 0;
    copy.addEventListener('click', async () => {
      const request = ++copyRequest;
      const copied = await copyText(text);
      if (request !== copyRequest || !copy.isConnected || state.closing) return;

      clearTimeout(state.copyFeedbackTimer);
      copy.classList.toggle('is-copied', copied);
      status.classList.toggle('is-error', !copied);
      status.textContent = copied ? 'Copied' : 'Select text to copy';
      state.copyFeedbackTimer = setTimeout(() => {
        copy.classList.remove('is-copied');
        status.classList.remove('is-error');
        status.textContent = '';
      }, copyFeedbackDuration);
    });
    actions.append(status, copy);

    return actions;
  }

  function createCard(state) {
    const card = document.createElement('section');

    card.addEventListener('mouseenter', () => setClockHover(state, true));
    card.addEventListener('mouseleave', () => setClockHover(state, false));
    state.shadow.append(card);

    return card;
  }

  function startClock(state, dismiss, duration) {
    const ring = dismiss.querySelector('.timer-ring');
    const [right, left] = ring.querySelectorAll('.timer-sweep');
    const tip = ring.querySelector('.timer-tip');
    const timing = { duration, easing: 'linear', fill: 'both' };
    // Rotate the strokes behind fixed clips and carry the rounded tip separately.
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
    const roundTip = tip.animate([
      { transform: 'rotate(0turn)' },
      { transform: 'rotate(1turn)' }
    ], timing);

    state.clockAnimations = [clock, secondHalf, roundTip];
    clock.onfinish = () => close(state, 'timeout');
    ring.classList.add('is-timed');
    setClockHover(state, state.card.matches(':hover'));
  }

  function crossFadeSummary(body, skeleton, skeletonHeight) {
    const transition = document.createElement('div');
    transition.className = 'content-transition';
    skeleton.classList.add('skeleton-outgoing');
    body.replaceWith(transition);
    transition.append(skeleton, body);

    const timing = { duration: contentFadeDuration, easing: 'ease-in-out' };
    const height = transition.animate([
      { height: `${skeletonHeight}px` },
      { height: getComputedStyle(body).height }
    ], timing);
    skeleton.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, fill: 'forwards' });
    body.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    void height.finished.then(() => {
      skeleton.remove();
      transition.classList.remove('content-transition');
    }, () => {});
  }

  function renderCard(state, { text, sourceWords, summaryWords }) {
    const card = state.card ??= createCard(state);
    const { kind } = state;
    const brand = createBrand();
    const duration = dismissDuration(state);
    const dismiss = createDismissButton(state);
    const skeleton = kind === 'summary' && state.revealed && !reducedMotion.matches
      ? card.querySelector('.skeleton:not(.skeleton-outgoing)')
      : null;
    const skeletonHeight = skeleton?.offsetHeight;
    const body = document.createElement('div');

    card.className = `card ${kind}`;
    card.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    card.setAttribute(
      'aria-label',
      kind === 'loading' ? 'Generating summary' : 'Select Summary'
    );
    card.setAttribute('aria-busy', String(kind === 'loading'));
    body.append(createContent(kind, text));
    if (kind === 'summary') {
      body.append(createActions(state, text, sourceWords, summaryWords));
    }
    card.replaceChildren(createHeader(brand, dismiss), body);
    if (skeletonHeight) crossFadeSummary(body, skeleton, skeletonHeight);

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
  function update(state, { kind: nextKind = 'summary', ...content }) {
    if (state.destroyed || state.closing) {
      return;
    }

    clearClock(state);
    clearTimeout(state.copyFeedbackTimer);
    state.kind = nextKind;
    renderCard(state, content);
  }

  globalThis.SelectSummaryCard = Object.freeze({ create });
})();
