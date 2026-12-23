// ==UserScript==
// @name         원신 맵스 - 키보드 조작 (WASD 핀 이동 + 스페이스바 찾음)
// @namespace    genshin-map-space-found
// @version      2.3
// @description  WASD로 흐리지 않은 핀 사이를 이동하고, 스페이스바로 '찾음 표시' 버튼을 누릅니다.
// @match        https://gamedot.org/*
// @updateURL    https://raw.githubusercontent.com/WOOJU1461/genshin-map-keyboard/main/genshin-map-keyboard.user.js
// @downloadURL  https://raw.githubusercontent.com/WOOJU1461/genshin-map-keyboard/main/genshin-map-keyboard.user.js
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const DIRS = { KeyW: [0, -1], KeyA: [-1, 0], KeyS: [0, 1], KeyD: [1, 0] };
  const onMapPage = () => location.pathname.startsWith('/genshin/map');
  // 댓글이나 검색창에 입력 중일 때는 평소처럼 글자가 써진다.
  const isTyping = (t) =>
    t instanceof Element && (t.closest('input,textarea,select') || t.isContentEditable);
  const findBtn = () =>
    [...document.querySelectorAll('button[data-tour="maps-found"]')].find(
      (b) => b.offsetParent && !b.disabled
    );

  // 사이트가 쓰는 Leaflet 지도 객체를 얻는다.
  let map = null;
  const getMap = () => {
    if (map && map._container && map._container.isConnected) return map;
    map = null;
    const box = document.querySelector('.leaflet-container');
    const proto = window.L && window.L.Map && window.L.Map.prototype;
    if (!box || !proto) return null;
    const original = proto._fireDOMEvent;
    proto._fireDOMEvent = function (...args) {
      map = this;
      return original.apply(this, args);
    };
    try {
      box.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 1, clientY: 1 }));
    } finally {
      proto._fireDOMEvent = original;
    }
    return map;
  };

  // 찾은 핀은 별도 레이어(completedMarker)에 있고, 다른 층의 흐린 핀은 data-gdug="off"다.
  const activePins = () =>
    [...document.querySelectorAll('.leaflet-marker-pane > .leaflet-marker-icon[role="button"]')].filter(
      (el) =>
        el._leaflet_pos &&
        el.dataset.gdug !== 'off' &&
        getComputedStyle(el).pointerEvents !== 'none'
    );
  const pointOf = (m, el) => m.layerPointToContainerPoint(el._leaflet_pos);

  // 찾음 표시로 핀이 사라져도 그 자리에서 이어 갈 수 있게 좌표를 기억한다.
  let current = null;
  const remember = (m, el) => {
    current = {
      label: el.getAttribute('aria-label'),
      latlng: m.layerPointToLatLng(el._leaflet_pos),
    };
  };

  // 누른 방향의 50도 안쪽에서, 가깝고 방향이 잘 맞는 핀을 고른다.
  const pick = (m, from, [ux, uy]) => {
    let best = null;
    let bestScore = Infinity;
    for (const el of activePins()) {
      if (current && el.getAttribute('aria-label') === current.label) continue;
      const p = pointOf(m, el);
      const dx = p.x - from.x;
      const dy = p.y - from.y;
      const along = dx * ux + dy * uy;
      const across = Math.abs(dx * uy - dy * ux);
      if (along <= 0.5 || across > along * 1.2) continue;
      const score = Math.hypot(dx, dy) * (1 + (across / along) ** 2);
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  };

  // 고른 핀이 화면 가장자리나 패널 뒤에 있으면 가운데로 옮긴다.
  let viewTimer = 0;
  const keepInView = (m) => {
    clearTimeout(viewTimer);
    viewTimer = setTimeout(() => {
      if (!current || !m._container.isConnected) return;
      const p = m.latLngToContainerPoint(current.latlng);
      const size = m.getSize();
      const pad = 90;
      const box = m._container.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + p.x, box.top + p.y);
      const outside = p.x < pad || p.y < pad || p.x > size.x - pad || p.y > size.y - pad;
      if (outside || !top || !m._container.contains(top)) m.panTo(current.latlng);
    }, 350);
  };

  const select = (m, el) => {
    remember(m, el);
    // 마우스로 지도를 끈 뒤에는 Leaflet이 다음 클릭을 '끌기의 끝'으로 보고 무시하므로 그 표시를 지운다.
    const drag = m.dragging && m.dragging._draggable;
    if (drag) drag._moved = false;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
      })
    );
    keepInView(m);
  };

  // 지나온 핀 기록. 반대 방향 키를 누르면 직전 핀으로 돌아간다.
  let trail = [];
  let busy = false;
  const byLabel = (label) => activePins().find((el) => el.getAttribute('aria-label') === label);
  const isFound = (label) =>
    [...document.querySelectorAll('.leaflet-completedMarker-pane > .leaflet-marker-icon')].some(
      (el) => el.getAttribute('aria-label') === label
    );

  const goBack = (m, prev) => {
    const el = byLabel(prev.label);
    if (el) {
      select(m, el);
      return;
    }
    // 다른 구역으로 넘어와 흐려진 핀이면, 지도를 되돌려 선명해진 뒤 선택한다.
    busy = true;
    m.panTo(prev.latlng);
    setTimeout(() => {
      busy = false;
      const again = byLabel(prev.label);
      if (again) select(m, again);
    }, 700);
  };

  const move = (dir) => {
    const m = getMap();
    if (!m || busy) return;
    const size = m.getSize();

    // 기준 핀이 없으면 화면 중앙에서 가장 가까운 핀부터 시작한다.
    if (!current) {
      const c = size.divideBy(2);
      const near = activePins()
        .map((el) => [el, pointOf(m, el).distanceTo(c)])
        .sort((a, b) => a[1] - b[1])[0];
      if (near) select(m, near[0]);
      return;
    }

    // 기준 핀이 화면 밖이면 첫 입력은 그 핀으로 화면만 되돌린다.
    const start = m.latLngToContainerPoint(current.latlng);
    if (start.x < 0 || start.y < 0 || start.x > size.x || start.y > size.y) {
      m.panTo(current.latlng);
      return;
    }

    const last = trail[trail.length - 1];
    if (last && last.dir[0] === -dir[0] && last.dir[1] === -dir[1]) {
      trail.pop();
      if (!isFound(last.pin.label)) {
        goBack(m, last.pin);
        return;
      }
    }

    // 그 방향에 핀이 없으면 제자리에 있는다.
    const el = pick(m, start, dir);
    if (!el) return;
    trail.push({ dir, pin: current });
    if (trail.length > 50) trail.shift();
    select(m, el);
  };

  let handled = false;
  const onKeyDown = (e) => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (!onMapPage() || isTyping(e.target)) return;
    const dir = DIRS[e.code]; // 한글 입력 상태에서도 자판 위치로 인식한다.
    if (dir) {
      if (!getMap()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) move(dir);
      return;
    }
    if (e.code !== 'Space') return;
    const btn = findBtn();
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    handled = true;
    if (!e.repeat) btn.click();
  };

  const onKeyUp = (e) => {
    if (e.code !== 'Space' || !handled) return;
    handled = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  // 마우스로 직접 누른 핀도 다음 이동의 기준이 된다.
  const onClick = (e) => {
    const el =
      e.isTrusted &&
      e.target instanceof Element &&
      e.target.closest('.leaflet-marker-icon[role="button"]');
    const m = el && el._leaflet_pos && getMap();
    if (m) {
      remember(m, el);
      trail = [];
    }
  };

  // 이전 버전이 켜져 있으면 끄고 교체한다.
  if (window.__spaceFoundOff) window.__spaceFoundOff();
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('click', onClick, true);
  window.__spaceFoundOff = () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
    window.removeEventListener('click', onClick, true);
  };
})();
