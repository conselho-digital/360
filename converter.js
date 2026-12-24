'use strict';

// ─── State ────────────────────────────────────────────────────────────────────

let gl = null;
let program = null;
let texture = null;
let currentImage = null;
let imageLoaded = false;

const uniforms = {};

const sliderValues = loadCalibration();

// ─── Init ─────────────────────────────────────────────────────────────────────

function initWebGL(canvas) {
  gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
  if (!gl) return false;

  program = createProgramForContext(gl);
  gl.useProgram(program);
  setupQuad(gl, program);
  gl.clearColor(0, 0, 0, 1);
  cacheUniforms(gl, program);

  texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  return true;
}

// ─── Render ───────────────────────────────────────────────────────────────────

function render() {
  if (!gl || !imageLoaded) return;

  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  gl.clear(gl.COLOR_BUFFER_BIT);

  gl.uniform1i(uniforms['u_texture'], 0);
  gl.uniform1f(uniforms['u_yaw'],        sliderValues.yaw        * Math.PI / 180);
  gl.uniform1f(uniforms['u_pitch'],      sliderValues.pitch      * Math.PI / 180);
  gl.uniform1f(uniforms['u_roll'],       sliderValues.roll       * Math.PI / 180);
  gl.uniform1f(uniforms['u_fov'],        sliderValues.fov        * Math.PI / 180);
  gl.uniform1f(uniforms['u_cx'],         sliderValues.cx);
  gl.uniform1f(uniforms['u_cy'],         sliderValues.cy);
  gl.uniform1f(uniforms['u_brightness'], sliderValues.brightness);
  gl.uniform1f(uniforms['u_exposure'],   sliderValues.exposure);
  gl.uniform1f(uniforms['u_k1'],         sliderValues.k1);
  gl.uniform1f(uniforms['u_k2'],         sliderValues.k2);
  gl.uniform1f(uniforms['u_yaw_back'],   sliderValues.yaw_back   * Math.PI / 180);
  gl.uniform1f(uniforms['u_seam_blend'], sliderValues.seam_blend);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

// ─── Toast ────────────────────────────────────────────────────────────────────

let toastTimer = null;

function showToast(msg, isError) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = isError ? 'error' : '';
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ─── Texture ─────────────────────────────────────────────────────────────────

function uploadTexture(img) {
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  if (img.naturalWidth > maxSize || img.naturalHeight > maxSize) {
    showToast('Image too large for GPU. Max: ' + maxSize + 'px', true);
    return false;
  }
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
  imageLoaded = true;
  return true;
}

function loadImageFile(file) {
  if (!file || file.type !== 'image/jpeg') {
    showToast('Drop a JPG image file.', true);
    return;
  }

  const reader = new FileReader();
  reader.onerror = () => showToast('Failed to read file.', true);
  reader.onload = (e) => {
    const img = new Image();
    img.onerror = () => showToast('Failed to decode image.', true);
    img.onload = () => {
      const canvas = document.getElementById('preview-canvas');
      const w = canvas.parentElement.clientWidth || window.innerWidth;
      canvas.width  = w;
      canvas.height = Math.round(w / 2);

      currentImage = img;
      if (!uploadTexture(img)) return;

      document.getElementById('preview-wrap').hidden = false;
      document.getElementById('drop-zone').hidden    = true;
      document.getElementById('controls').hidden     = false;

      render();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

// ─── Full-Resolution Download ─────────────────────────────────────────────────

function downloadFullRes() {
  if (!currentImage) return;

  const btn = document.getElementById('download-btn');
  btn.disabled = true;
  btn.textContent = 'Rendering…';

  // Defer so browser repaints the button before the blocking render
  setTimeout(() => {
    const offscreen = document.createElement('canvas');

    const offGL = offscreen.getContext('webgl', { preserveDrawingBuffer: true }) ||
                  offscreen.getContext('experimental-webgl', { preserveDrawingBuffer: true });
    if (!offGL) {
      showToast('Offscreen WebGL unavailable.', true);
      btn.disabled = false;
      btn.textContent = '↓ Download Full-Res JPG';
      return;
    }

    const maxSize   = offGL.getParameter(offGL.MAX_TEXTURE_SIZE);
    const targetW   = Math.min(7776, maxSize);
    const targetH   = Math.round(targetW / 2);
    offscreen.width  = targetW;
    offscreen.height = targetH;

    const offProg = createProgramForContext(offGL);
    offGL.useProgram(offProg);
    setupQuad(offGL, offProg);
    offGL.clearColor(0, 0, 0, 1);

    const offTex = offGL.createTexture();
    offGL.bindTexture(offGL.TEXTURE_2D, offTex);
    offGL.texParameteri(offGL.TEXTURE_2D, offGL.TEXTURE_WRAP_S, offGL.CLAMP_TO_EDGE);
    offGL.texParameteri(offGL.TEXTURE_2D, offGL.TEXTURE_WRAP_T, offGL.CLAMP_TO_EDGE);
    offGL.texParameteri(offGL.TEXTURE_2D, offGL.TEXTURE_MIN_FILTER, offGL.LINEAR);
    offGL.texParameteri(offGL.TEXTURE_2D, offGL.TEXTURE_MAG_FILTER, offGL.LINEAR);
    offGL.pixelStorei(offGL.UNPACK_FLIP_Y_WEBGL, true);
    offGL.texImage2D(offGL.TEXTURE_2D, 0, offGL.RGB, offGL.RGB,
                     offGL.UNSIGNED_BYTE, currentImage);

    const uLoc = (name) => offGL.getUniformLocation(offProg, name);
    offGL.uniform1i(uLoc('u_texture'), 0);
    offGL.uniform1f(uLoc('u_yaw'),        sliderValues.yaw        * Math.PI / 180);
    offGL.uniform1f(uLoc('u_pitch'),      sliderValues.pitch      * Math.PI / 180);
    offGL.uniform1f(uLoc('u_roll'),       sliderValues.roll       * Math.PI / 180);
    offGL.uniform1f(uLoc('u_fov'),        sliderValues.fov        * Math.PI / 180);
    offGL.uniform1f(uLoc('u_cx'),         sliderValues.cx);
    offGL.uniform1f(uLoc('u_cy'),         sliderValues.cy);
    offGL.uniform1f(uLoc('u_brightness'), sliderValues.brightness);
    offGL.uniform1f(uLoc('u_exposure'),   sliderValues.exposure);
    offGL.uniform1f(uLoc('u_k1'),         sliderValues.k1);
    offGL.uniform1f(uLoc('u_k2'),         sliderValues.k2);
    offGL.uniform1f(uLoc('u_yaw_back'),   sliderValues.yaw_back   * Math.PI / 180);
    offGL.uniform1f(uLoc('u_seam_blend'), sliderValues.seam_blend);

    offGL.viewport(0, 0, targetW, targetH);
    offGL.clear(offGL.COLOR_BUFFER_BIT);
    offGL.drawArrays(offGL.TRIANGLE_STRIP, 0, 4);

    offscreen.toBlob((blob) => {
      if (!blob) {
        showToast('Failed to encode image.', true);
        btn.disabled = false;
        btn.textContent = '↓ Download Full-Res JPG';
        offGL.getExtension('WEBGL_lose_context')?.loseContext();
        return;
      }
      const url = URL.createObjectURL(blob);
      const a   = document.createElement('a');
      a.href     = url;
      a.download = 'equirectangular.jpg';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 100);
      btn.disabled = false;
      btn.textContent = '↓ Download Full-Res JPG';
      offGL.getExtension('WEBGL_lose_context')?.loseContext();
    }, 'image/jpeg', 0.95);
  }, 16);
}

// ─── UI Init ─────────────────────────────────────────────────────────────────

(function init() {
  const canvas = document.getElementById('preview-canvas');

  let webglOk;
  try {
    webglOk = initWebGL(canvas);
  } catch (err) {
    webglOk = false;
  }
  if (!webglOk) {
    document.getElementById('drop-zone').innerHTML =
      '<p style="color:var(--danger)">WebGL not supported.<br>Try Chrome or Firefox.</p>';
    return;
  }

  // Drag and drop
  const dropZone = document.getElementById('drop-zone');
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', (e) => {
    if (!dropZone.contains(e.relatedTarget)) {
      dropZone.classList.remove('drag-over');
    }
  });
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    loadImageFile(e.dataTransfer.files[0]);
  });

  // Keyboard: Enter/Space on drop zone opens file picker (accessibility)
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      document.getElementById('file-input').click();
    }
  });

  // File picker
  document.getElementById('file-input').addEventListener('change', (e) => {
    loadImageFile(e.target.files[0]);
    e.target.value = '';
  });

  // Sliders — each input event updates sliderValues and re-renders
  const sliderDefs = [
    { id: 'yaw',        key: 'yaw',        valId: 'yaw-val',        fmt: (v) => v + '°' },
    { id: 'pitch',      key: 'pitch',      valId: 'pitch-val',      fmt: (v) => v + '°' },
    { id: 'roll',       key: 'roll',       valId: 'roll-val',       fmt: (v) => v + '°' },
    { id: 'fov',        key: 'fov',        valId: 'fov-val',        fmt: (v) => v + '°' },
    { id: 'cx',         key: 'cx',         valId: 'cx-val',         fmt: (v) => parseFloat(v).toFixed(3) },
    { id: 'cy',         key: 'cy',         valId: 'cy-val',         fmt: (v) => parseFloat(v).toFixed(3) },
    { id: 'brightness', key: 'brightness', valId: 'brightness-val', fmt: (v) => parseFloat(v).toFixed(2) },
    { id: 'exposure',   key: 'exposure',   valId: 'exposure-val',   fmt: (v) => parseFloat(v).toFixed(1) },
    { id: 'k1',         key: 'k1',         valId: 'k1-val',         fmt: (v) => parseFloat(v).toFixed(3) },
    { id: 'k2',         key: 'k2',         valId: 'k2-val',         fmt: (v) => parseFloat(v).toFixed(3) },
    { id: 'yaw_back',   key: 'yaw_back',   valId: 'yaw-back-val',  fmt: (v) => v + '°' },
    { id: 'seam_blend', key: 'seam_blend', valId: 'seam-blend-val', fmt: (v) => parseFloat(v).toFixed(3) },
  ];

  sliderDefs.forEach(({ id, key, valId, fmt }) => {
    const input   = document.getElementById(id);
    const display = document.getElementById(valId);
    input.addEventListener('input', () => {
      sliderValues[key] = parseFloat(input.value);
      display.textContent = fmt(input.value);
      render();
      localStorage.setItem(CALIB_KEY, JSON.stringify(sliderValues));
    });
    input.value = sliderValues[key];
    display.textContent = fmt(String(sliderValues[key]));
  });

  document.getElementById('download-btn').addEventListener('click', downloadFullRes);

  document.getElementById('reset-btn').addEventListener('click', () => {
    Object.assign(sliderValues, DEFAULTS);
    localStorage.removeItem(CALIB_KEY);
    sliderDefs.forEach(({ id, key, valId, fmt }) => {
      document.getElementById(id).value = DEFAULTS[key];
      document.getElementById(valId).textContent = fmt(String(DEFAULTS[key]));
    });
    render();
  });

  document.getElementById('change-photo-btn').addEventListener('click', () => {
    document.getElementById('file-input').click();
  });
})();

// ─── PWA ─────────────────────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js');
  });
}
