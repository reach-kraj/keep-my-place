(() => {
  const CARD = [
    'ytd-rich-item-renderer', 'yt-lockup-view-model', 'ytd-video-renderer',
    'ytd-grid-video-renderer', 'ytd-playlist-video-renderer',
  ].join(', ');
  const EDITABLE = 'input, textarea, select, [role="textbox"]';
  const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
  const NAVIGATION_TIMEOUT = 5000;
  const RESTORE_INTERVAL = 100;

  let page = new URL(location.href);
  let selection;
  let origin;
  let feedPosition;
  let backgrounded = false;
  let miniplayerUntil = 0;
  let restoration;
  let restoreTimer;

  function videoId(url) {
    return url?.pathname === '/watch' ? url.searchParams.get('v') : null;
  }

  function feedKey(url) {
    if (url.pathname === '/') return '/';
    if (url.pathname === '/results' || url.pathname === '/playlist' || url.pathname.startsWith('/feed/')) {
      return url.pathname + url.search;
    }
    return null;
  }

  function stopRestoring() {
    clearTimeout(restoreTimer);
    restoration = undefined;
  }

  function findCard(id) {
    const links = document.querySelectorAll(`a[href*="v=${CSS.escape(id)}"]`);
    for (const link of links) {
      if (videoId(URL.parse(link.href)) !== id) continue;
      const card = link.closest(CARD);
      if (card?.getBoundingClientRect().height) return card;
    }
    return null;
  }

  function restoreScroll() {
    if (!restoration || feedKey(new URL(location.href)) !== restoration.feed) {
      stopRestoring();
      return;
    }

    const root = document.scrollingElement;
    if (!root) return;
    const { id, top, offset } = restoration;
    const card = offset === undefined ? null : findCard(id);
    const target = card ? window.scrollY + card.getBoundingClientRect().top - offset : top;

    // Reaching the bottom of a short feed can trigger YouTube to load more rows.
    const available = Math.max(0, root.scrollHeight - root.clientHeight);
    const reachable = Math.max(0, Math.min(target, available));
    if (Math.abs(window.scrollY - reachable) > 1) {
      window.scrollTo({ top: reachable, behavior: 'instant' });
    }
    if (target === reachable) feedPosition.top = window.scrollY;
  }

  function retryRestoring() {
    if (!restoration) return;
    if (performance.now() > restoration.until) {
      stopRestoring();
      return;
    }
    restoreScroll();
    if (restoration) restoreTimer = setTimeout(retryRestoring, RESTORE_INTERVAL);
  }

  function isForeground() {
    return document.visibilityState === 'visible' && document.hasFocus();
  }

  function restoreFeed() {
    if (!isForeground()) {
      backgrounded = true;
      return;
    }
    stopRestoring();
    restoration = { ...feedPosition, until: performance.now() + NAVIGATION_TIMEOUT };
    restoreTimer = setTimeout(retryRestoring, RESTORE_INTERVAL);
  }

  function rememberScroll() {
    if (!feedPosition || restoration || backgrounded || !isForeground() ||
        feedKey(new URL(location.href)) !== feedPosition.feed) return;

    const top = window.scrollY;
    const { offset } = feedPosition;
    if (offset !== undefined) feedPosition.offset = offset + feedPosition.top - top;
    feedPosition.top = top;
  }

  function onForegroundChange() {
    if (!feedPosition) return;
    if (!isForeground()) {
      backgrounded = true;
      stopRestoring();
    } else if (backgrounded) {
      backgrounded = false;
      restoreFeed();
    }
  }

  function onPointerDown(event) {
    const root = document.documentElement;
    if (event.pointerType === 'touch' || event.button === 1 ||
        (root && (event.clientX >= root.clientWidth || event.clientY >= root.clientHeight))) {
      stopRestoring();
    }
  }

  function onNavigation(event) {
    const next = new URL(location.href);
    if (next.href === page.href) return;
    const previousVideo = videoId(page);
    const previousFeed = feedKey(page);
    const nextVideo = videoId(next);
    const nextFeed = feedKey(next);
    const now = performance.now();
    page = next;

    if (restoration && nextFeed !== restoration.feed) stopRestoring();
    if (nextVideo) {
      if (!previousVideo) {
        if (selection?.feed === previousFeed && selection.id === nextVideo && selection.until >= now) {
          origin = selection;
        } else {
          origin = feedPosition?.playerId === nextVideo ? feedPosition : undefined;
        }
      }
      feedPosition = undefined;
    } else if (previousVideo) {
      if (origin && nextFeed === origin.feed && (now < miniplayerUntil || event?.navigationType === 'traverse')) {
        feedPosition = { ...origin, playerId: previousVideo };
        backgrounded = false;
        restoreFeed();
      }
      origin = undefined;
    } else if (nextFeed !== previousFeed) {
      feedPosition = undefined;
    }
    selection = undefined;
    miniplayerUntil = 0;
  }

  function onClick(event) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const current = new URL(location.href);
    const elements = event.composedPath().filter((node) => node instanceof Element);
    if (videoId(current)) {
      if (elements.some((node) => node.matches('.ytp-miniplayer-button'))) {
        miniplayerUntil = performance.now() + NAVIGATION_TIMEOUT;
      }
      return;
    }

    const feed = feedKey(current);
    if (!feed) return;
    selection = undefined;
    const link = elements.find((node) => node instanceof HTMLAnchorElement && node.hasAttribute('href'));
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const destination = URL.parse(link.href);
    const id = videoId(destination);
    if (!id || destination.origin !== current.origin) return;

    const card = link.closest(CARD);
    if (!card && feedPosition?.playerId === id) return;
    selection = {
      feed,
      id,
      top: window.scrollY,
      offset: card?.getBoundingClientRect().top,
      until: performance.now() + NAVIGATION_TIMEOUT,
    };
  }

  function onKeyDown(event) {
    if (SCROLL_KEYS.has(event.key)) stopRestoring();
    if (event.key.toLowerCase() !== 'i' || event.repeat || event.isComposing || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey || !videoId(new URL(location.href))) return;
    const isEditing = event.composedPath().some((node) =>
      node instanceof Element && (node.isContentEditable || node.matches(EDITABLE)));
    if (!isEditing) miniplayerUntil = performance.now() + NAVIGATION_TIMEOUT;
  }

  window.navigation?.addEventListener('currententrychange', onNavigation);
  window.addEventListener('yt-navigate-finish', () => {
    onNavigation();
    if (restoration) restoreScroll();
  }, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', rememberScroll, { passive: true });
  window.addEventListener('blur', onForegroundChange);
  window.addEventListener('focus', onForegroundChange);
  document.addEventListener('visibilitychange', onForegroundChange);
  window.addEventListener('wheel', stopRestoring, { capture: true, passive: true });
  window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
})();
