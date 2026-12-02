const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(join(__dirname, '..', 'keep-my-place.js'), 'utf8');
const home = 'https://www.youtube.com/';
const watch = home + 'watch?v=example';

function setup() {
  const location = { href: home };
  const navigation = new EventTarget();
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { clientWidth: 1000, clientHeight: 800 },
    scrollingElement: { scrollHeight: 8000, clientHeight: 800 },
  });
  const timers = new Map();
  let clock = 0;
  let timerId = 0;
  let focused = true;
  let cardTop = 2500;
  let cardAvailable = true;
  document.hasFocus = () => focused;
  window.navigation = navigation;
  window.scrollY = 0;
  window.scrollTo = ({ top }) => {
    window.scrollY = top;
    window.dispatchEvent(new Event('scroll'));
  };

  class Element {
    matches() { return false; }
  }

  class HTMLAnchorElement extends Element {
    constructor(card) {
      super();
      this.href = watch;
      this.card = card;
    }

    hasAttribute(name) { return name === 'href'; }
    closest() { return this.card; }
  }

  const card = {
    getBoundingClientRect: () => ({ height: 200, top: cardTop - window.scrollY }),
  };
  const link = new HTMLAnchorElement(card);
  document.querySelectorAll = () => cardAvailable ? [link] : [];

  runInNewContext(script, {
    URL, location, window, document, Element, HTMLAnchorElement,
    CSS: { escape: (value) => value },
    performance: { now: () => clock },
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, time: clock + delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });

  function emit(target, type, properties) {
    target.dispatchEvent(Object.assign(new Event(type), properties));
  }

  function click(element) {
    emit(window, 'click', { button: 0, composedPath: () => [element] });
  }

  function navigate(href, navigationType = 'push') {
    location.href = href;
    emit(navigation, 'currententrychange', { navigationType });
    window.scrollTo({ top: 0 });
  }

  function advance(ms) {
    const end = clock + ms;
    for (const [id, timer] of timers) {
      if (timer.time > end) break;
      timers.delete(id);
      clock = timer.time;
      timer.callback();
    }
    clock = end;
  }

  function toggle() {
    emit(window, 'keydown', { key: 'i', composedPath: () => [] });
    navigate(location.href === watch ? home : watch);
  }

  function open() {
    window.scrollTo({ top: 2400 });
    click(link);
    navigate(watch);
  }

  return {
    advance, navigate, open, toggle, window, document,
    expandByClick() {
      click(new HTMLAnchorElement(null));
      navigate(watch);
    },
    minimizeByClick() {
      const button = new Element();
      button.matches = (selector) => selector === '.ytp-miniplayer-button';
      click(button);
      navigate(home);
    },
    focus(value) {
      focused = value;
      emit(window, value ? 'focus' : 'blur');
    },
    visibility(state) {
      document.visibilityState = state;
      emit(document, 'visibilitychange');
    },
    moveCard(top) { cardTop = top; },
    setCardAvailable(available) { cardAvailable = available; },
  };
}

test('keeps the latest feed position across keyboard and click toggles and browser Back', () => {
  const page = setup();
  page.open();
  page.toggle();
  page.advance(100);
  assert.equal(page.window.scrollY, 2400);

  for (let cycle = 0; cycle < 2; cycle++) {
    page.toggle();
    page.toggle();
    page.advance(100);
    assert.equal(page.window.scrollY, 2400);
  }

  page.window.dispatchEvent(new Event('wheel'));
  page.window.scrollTo({ top: 2750 });
  page.expandByClick();
  page.minimizeByClick();
  page.advance(100);
  assert.equal(page.window.scrollY, 2750);

  page.toggle();
  page.navigate(home, 'traverse');
  page.advance(100);
  assert.equal(page.window.scrollY, 2750);
});

test('restores after repeated app switches and a long stay in another tab', () => {
  const page = setup();
  page.open();
  page.toggle();
  page.advance(6000);

  page.focus(false);
  page.window.scrollTo({ top: 0 });
  page.focus(true);
  page.advance(100);
  assert.equal(page.window.scrollY, 2400);

  page.visibility('hidden');
  page.focus(false);
  page.window.scrollTo({ top: 0 });
  page.advance(20000);
  page.visibility('visible');
  page.advance(100);
  assert.equal(page.window.scrollY, 0);

  page.focus(true);
  page.advance(100);
  assert.equal(page.window.scrollY, 2400);
});

test('keeps the saved position while the feed is still loading, even across another toggle', () => {
  const page = setup();
  page.open();
  page.setCardAvailable(false);
  page.document.scrollingElement.scrollHeight = 1200;
  page.toggle();
  page.advance(100);
  assert.equal(page.window.scrollY, 400);

  page.expandByClick();
  page.minimizeByClick();
  page.advance(100);
  assert.equal(page.window.scrollY, 400);

  page.document.scrollingElement.scrollHeight = 8000;
  page.setCardAvailable(true);
  page.moveCard(2700);
  page.advance(100);
  assert.equal(page.window.scrollY, 2600);

  page.window.dispatchEvent(new Event('wheel'));
  page.window.scrollTo({ top: 2800 });
  page.focus(false);
  page.window.scrollTo({ top: 0 });
  page.focus(true);
  page.advance(100);
  assert.equal(page.window.scrollY, 2800);
});

test('a different feed does not inherit the previous feed position', () => {
  const page = setup();
  page.open();
  page.toggle();
  page.advance(100);
  page.navigate(home + 'results?search_query=other');
  page.focus(false);
  page.focus(true);
  page.advance(6000);
  assert.equal(page.window.scrollY, 0);
});
