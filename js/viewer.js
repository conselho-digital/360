// Visitor-facing tour player. Used by the studio and by exported tours.
import { Viewer } from '@photo-sphere-viewer/core';
import { MarkersPlugin } from '@photo-sphere-viewer/markers-plugin';
import { AutorotatePlugin } from '@photo-sphere-viewer/autorotate-plugin';
import { GyroscopePlugin } from '@photo-sphere-viewer/gyroscope-plugin';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children.filter(Boolean));
  return node;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function safeUrl(url) {
  return /^(https?:|mailto:|tel:)/i.test(url || '') ? url : '';
}

const LINK_ICONS = { arrow: '▲', door: '🚪', strip: '', button: '➜' };

/**
 * @param root     container element
 * @param tour     tour data
 * @param url      (fileKey) => image URL
 * @param editor   optional { onPlace(yaw, pitch), onMarker(kind, id), onScene(scene) }
 */
export function mountTour(root, tour, url, editor) {
  root.classList.add('tour');
  root.replaceChildren();

  const stage = el('div', { className: 'tour-stage' });
  const flat = el('img', { className: 'tour-flat', hidden: true, alt: '' });
  const title = el('div', { className: 'tour-title' });
  const tools = el('div', { className: 'tour-tools' });
  const map = el('div', { className: 'tour-map', hidden: true });
  const carousel = el('nav', { className: 'tour-carousel' });
  const card = el('div', { className: 'tour-card', hidden: true });
  const toggle = el('button', { className: 'tour-toggle', title: 'Mostrar/ocultar menus', textContent: '👁' });
  root.append(stage, flat, title, tools, map, carousel, card, toggle);
  toggle.onclick = () => root.classList.toggle('clean');

  let viewer = null;
  let markers = null;
  let current = null;
  let ticket = 0;
  let cone = null;

  const button = (label, text, onclick) => {
    const b = el('button', { title: label, textContent: text, onclick });
    b.setAttribute('aria-label', label);
    tools.append(b);
    return b;
  };
  button('Zoom menos', '−', () => viewer?.zoom(viewer.getZoomLevel() - 15));
  button('Zoom mais', '+', () => viewer?.zoom(viewer.getZoomLevel() + 15));
  button('Giro automático', '⟳', () => {
    if (compass) setCompass(false);
    viewer?.getPlugin(AutorotatePlugin).toggle();
  });
  // Compass mode: the view follows the phone as it is moved.
  let compass = false;
  const compassButton = navigator.maxTouchPoints > 0
    && button('Bússola: mover o celular para olhar', '🧭 Bússola', () => setCompass(!compass));

  async function setCompass(on) {
    const gyro = viewer?.getPlugin(GyroscopePlugin);
    if (!gyro || !compassButton) return;
    compass = on;
    compassButton.classList.toggle('active', on);
    if (!on) return gyro.stop();
    try {
      await gyro.start();
      if (!compass) gyro.stop(); // switched off while starting
    } catch {
      compass = false;
      compassButton.classList.remove('active');
      compassButton.textContent = '🧭 Sem sensor';
    }
  }
  if (root.requestFullscreen) {
    button('Tela cheia', '⛶', () =>
      (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()));
  }
  const whats = String(tour.whatsapp || '').replace(/\D/g, '');
  if (whats) {
    tools.append(el('a', {
      className: 'tour-whats', textContent: 'WhatsApp',
      href: 'https://wa.me/' + whats, target: '_blank', rel: 'noopener',
    }));
  }

  function createViewer(scene) {
    viewer = new Viewer({
      container: stage,
      panorama: url(scene.img),
      defaultYaw: scene.yaw || 0,
      defaultPitch: scene.pitch || 0,
      defaultZoomLvl: 20,
      navbar: false,
      loadingTxt: 'Carregando…',
      plugins: [
        MarkersPlugin,
        [AutorotatePlugin, { autostartDelay: null, autostartOnIdle: false, autorotatePitch: 0 }],
        GyroscopePlugin,
      ],
    });
    markers = viewer.getPlugin(MarkersPlugin);
    markers.addEventListener('select-marker', ({ marker }) => {
      const { kind, id } = marker.config.data;
      if (editor) return editor.onMarker(kind, id);
      if (kind === 'link') {
        const link = current.links.find((l) => l.id === id);
        goto(link.to, link);
      } else showCard(current.spots.find((s) => s.id === id));
    });
    viewer.addEventListener('click', ({ data }) => {
      if (editor && !data.marker && !data.rightclick) editor.onPlace(data.yaw, data.pitch);
    });
    viewer.addEventListener('position-updated', updateCone);
    viewer.addEventListener('ready', () => { drawMarkers(); updateCone(); }, { once: true });
  }

  function drawMarkers() {
    if (!markers || !current || current.type !== 'pano') return;
    const links = current.links.flatMap((l) => {
      const target = tour.scenes.find((s) => s.id === l.to);
      if (!target) return [];
      const label = esc(l.label || target.name);
      return [{
        id: l.id,
        position: { yaw: l.yaw, pitch: l.pitch },
        html: `<div class="link link-${esc(l.style)}"><i>${LINK_ICONS[l.style] || ''}</i><span>${label}</span></div>`,
        anchor: 'center center',
        data: { kind: 'link', id: l.id },
      }];
    });
    const spots = current.spots.map((s) => ({
      id: s.id,
      position: { yaw: s.yaw, pitch: s.pitch },
      html: s.img
        ? `<div class="spot spot-photo" style="background-image:url('${esc(url(s.img))}')"></div>`
        : '<div class="spot">i</div>',
      anchor: 'center center',
      tooltip: s.title ? esc(s.title) : undefined,
      data: { kind: 'spot', id: s.id },
    }));
    markers.setMarkers([...links, ...spots]);
  }

  function showCard(spot) {
    const link = safeUrl(spot.url);
    card.replaceChildren(
      el('button', { textContent: '✕', title: 'Fechar', onclick: () => { card.hidden = true; } }),
      spot.img && el('img', { src: url(spot.img), alt: spot.title || '' }),
      el('h3', { textContent: spot.title || '' }),
      el('p', { textContent: spot.text || '' }),
      link && el('a', { href: link, target: '_blank', rel: 'noopener', textContent: 'Saiba mais' }),
    );
    card.hidden = false;
  }

  function drawCarousel() {
    carousel.replaceChildren(...tour.scenes.map((s) => {
      const b = el('button', { className: s === current ? 'active' : '', onclick: () => goto(s.id) },
        el('img', { src: url(s.thumb), alt: '' }),
        el('span', { textContent: s.name }));
      return b;
    }));
    carousel.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function drawMap() {
    cone = null;
    map.hidden = !tour.plan;
    if (!tour.plan) return;
    const pins = tour.scenes.filter((s) => s.plan).map((s) => {
      const pin = el('button', {
        className: 'pin' + (s === current ? ' active' : ''),
        title: s.name,
        onclick: (e) => { e.stopPropagation(); goto(s.id); },
      });
      pin.style.left = s.plan.x * 100 + '%';
      pin.style.top = s.plan.y * 100 + '%';
      if (s === current && s.type === 'pano') {
        cone = el('span', { className: 'cone' });
        pin.append(cone);
      }
      return pin;
    });
    const inner = el('div', { className: 'tour-map-inner' }, el('img', { src: url(tour.plan), alt: 'Planta' }), ...pins);
    const grow = el('button', { className: 'tour-map-grow', textContent: '⤢', title: 'Ampliar planta',
      onclick: () => map.classList.toggle('big') });
    map.replaceChildren(inner, grow);
    updateCone();
  }

  function updateCone() {
    if (!cone || !viewer || !current?.plan) return;
    cone.style.transform = `rotate(${viewer.getPosition().yaw + (current.plan.north || 0)}rad)`;
  }

  async function goto(id, via) {
    const scene = tour.scenes.find((s) => s.id === id) || tour.scenes[0];
    card.hidden = true;
    if (!scene) return;
    const from = current;
    current = scene;
    const mine = ++ticket;
    title.textContent = [tour.title, scene.name].filter(Boolean).join(' · ');
    flat.hidden = scene.type !== 'flat';
    tools.classList.toggle('flat', !flat.hidden);
    drawCarousel();
    drawMap();
    editor?.onScene(scene);
    if (scene.type === 'flat') {
      flat.src = url(scene.img);
      return;
    }
    if (!viewer) return createViewer(scene);
    markers.clearMarkers();
    const walking = via && from?.plan?.aligned && scene.plan?.aligned;
    const position = {
      yaw: walking ? via.yaw + from.plan.north - scene.plan.north : scene.yaw ?? viewer.getPosition().yaw,
      pitch: scene.pitch || 0,
    };
    // The sensor would override the new direction, so restart it after the move.
    viewer.getPlugin(GyroscopePlugin).stop();
    await viewer.setPanorama(url(scene.img), { position, transition: true, showLoader: false });
    if (mine !== ticket) return;
    drawMarkers();
    updateCone();
    if (compass) setCompass(true);
  }

  goto(tour.start);

  return {
    goto,
    refresh() { drawMarkers(); drawCarousel(); drawMap(); title.textContent = [tour.title, current?.name].filter(Boolean).join(' · '); },
    get scene() { return current; },
    get position() { return viewer?.getPosition(); },
    destroy() { viewer?.destroy(); root.replaceChildren(); },
  };
}
