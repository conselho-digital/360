// Synthetic three-room tour, so the platform can be shown without photos.
const ROOMS = [
  { name: 'Sala', color: '#8a6d52', x: 0.3, y: 0.35 },
  { name: 'Cozinha', color: '#4f7a6a', x: 0.75, y: 0.35 },
  { name: 'Varanda', color: '#566f96', x: 0.3, y: 0.8 },
];

function canvas(w, h) {
  return Object.assign(document.createElement('canvas'), { width: w, height: h });
}

function panorama({ name, color }) {
  const c = canvas(2048, 1024);
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 2048, 1024);
  g.fillStyle = '#d9d5cc'; g.fillRect(0, 0, 2048, 260);
  g.fillStyle = '#5b4636'; g.fillRect(0, 730, 2048, 294);
  g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 3;
  for (let x = 0; x <= 2048; x += 128) {
    g.beginPath(); g.moveTo(x, 730); g.lineTo(x, 1024); g.stroke();
    if (x % 512 === 0) { g.beginPath(); g.moveTo(x, 260); g.lineTo(x, 730); g.stroke(); }
  }
  g.fillStyle = '#fff'; g.font = 'bold 72px system-ui'; g.textAlign = 'center';
  g.fillText(name, 1024, 450);
  return c;
}

function plan() {
  const c = canvas(600, 500);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 500);
  g.strokeStyle = '#222'; g.lineWidth = 6;
  g.strokeRect(20, 20, 360, 300); g.strokeRect(380, 20, 200, 300); g.strokeRect(20, 320, 360, 160);
  g.fillStyle = '#444'; g.font = '30px system-ui'; g.textAlign = 'center';
  g.fillText('Sala', 180, 90); g.fillText('Cozinha', 450, 90); g.fillText('Varanda', 180, 455);
  return c;
}

export async function buildDemo(tour, saveImage) {
  tour.title = 'Casa demonstração';
  for (const room of ROOMS) {
    const c = panorama(room);
    tour.scenes.push({
      id: crypto.randomUUID(), name: room.name, type: 'pano', yaw: 0, pitch: 0,
      img: await saveImage(c, 2048), thumb: await saveImage(c, 320),
      plan: { x: room.x, y: room.y, north: 0 }, links: [], spots: [],
    });
  }
  const [sala, cozinha, varanda] = tour.scenes;
  const link = (from, to, style, yaw) =>
    from.links.push({ id: crypto.randomUUID(), to: to.id, style, yaw, pitch: -0.3, label: '' });
  link(sala, cozinha, 'arrow', 0.55);
  link(cozinha, sala, 'arrow', -0.55);
  link(sala, varanda, 'strip', -0.55);
  link(varanda, sala, 'strip', 0);
  sala.spots.push({ id: crypto.randomUUID(), yaw: 1.0, pitch: 0, title: 'Sala de estar',
    text: '25 m², piso de madeira e luz natural.', url: '', img: '' });
  tour.plan = await saveImage(plan(), 600);
  tour.start = sala.id;
}
