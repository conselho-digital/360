'use strict';

// Gear 360 dual-fisheye → equirectangular, shared by converter and studio.

// ─── Shader Sources ───────────────────────────────────────────────────────────

const VERT_SRC = `
attribute vec2 a_position;
varying vec2 v_texcoord;
void main() {
  v_texcoord = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

uniform sampler2D u_texture;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_roll;
uniform float u_fov;
uniform float u_cx;
uniform float u_cy;
uniform float u_brightness;
uniform float u_exposure;
uniform float u_k1;
uniform float u_k2;
uniform float u_yaw_back;
uniform float u_seam_blend;

varying vec2 v_texcoord;

#define PI 3.14159265358979323846

mat3 rotY(float a) {
  float c = cos(a), s = sin(a);
  return mat3(c, 0.0, -s,  0.0, 1.0, 0.0,  s, 0.0, c);
}

mat3 rotX(float a) {
  float c = cos(a), s = sin(a);
  return mat3(1.0, 0.0, 0.0,  0.0, c, s,  0.0, -s, c);
}

mat3 rotZ(float a) {
  float c = cos(a), s = sin(a);
  return mat3(c, s, 0.0,  -s, c, 0.0,  0.0, 0.0, 1.0);
}

// Project direction d onto one fisheye lens. Returns UV, or vec2(-1) if outside coverage.
// halfBase: 0.0 = front (left half), 0.5 = back (right half)
vec2 projectLens(vec3 d, float halfBase) {
  float theta = acos(clamp(d.z, -1.0, 1.0));
  float phi   = atan(d.y, d.x);
  float r     = theta / (u_fov * 0.5);
  float r2    = r * r;
  r = r * (1.0 + u_k1 * r2 + u_k2 * r2 * r2);
  if (r > 1.0) return vec2(-1.0);
  float fx = r * cos(phi) * 0.5 + 0.5 + u_cx;
  float fy = r * sin(phi) * 0.5 + 0.5 + u_cy;
  float u_c = clamp(fx * 0.5 + halfBase, halfBase, halfBase + 0.5);
  return vec2(u_c, fy);
}

void main() {
  float lon = (v_texcoord.x - 0.5) * 2.0 * PI;
  float lat = (v_texcoord.y - 0.5) * PI;

  vec3 dir = vec3(
    cos(lat) * sin(lon),
    sin(lat),
    cos(lat) * cos(lon)
  );

  dir = rotY(u_yaw) * rotX(u_pitch) * rotZ(u_roll) * dir;

  // Front lens: looking in +Z direction
  vec2 uv_f = projectLens(dir, 0.0);

  // Back lens: flip hemisphere + independent yaw for seam alignment
  vec3 d_back = rotY(u_yaw_back) * vec3(-dir.x, dir.y, -dir.z);
  vec2 uv_b   = projectLens(d_back, 0.5);

  bool valid_f = uv_f.x >= 0.0;
  bool valid_b = uv_b.x >= 0.0;

  if (!valid_f && !valid_b) {
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec4 color;
  if (!valid_f) {
    color = texture2D(u_texture, uv_b);
  } else if (!valid_b) {
    color = texture2D(u_texture, uv_f);
  } else {
    // Blend both lenses near the seam (dir.z ≈ 0)
    float hw = max(u_seam_blend, 0.001);
    float t  = smoothstep(-hw, hw, dir.z);
    color = mix(texture2D(u_texture, uv_b), texture2D(u_texture, uv_f), t);
  }

  color.rgb *= pow(2.0, u_exposure);
  color.rgb  = clamp(color.rgb + u_brightness, 0.0, 1.0);

  gl_FragColor = color;
}
`;

const DEFAULTS = {
  yaw: 0, pitch: 0, roll: 0,
  fov: 195,
  cx: 0, cy: 0,
  brightness: 0, exposure: 0,
  k1: 0, k2: 0,
  yaw_back: 0, seam_blend: 0,
};

// ─── WebGL Helpers ────────────────────────────────────────────────────────────

function compileShader(ctx, type, src) {
  const shader = ctx.createShader(type);
  ctx.shaderSource(shader, src);
  ctx.compileShader(shader);
  if (!ctx.getShaderParameter(shader, ctx.COMPILE_STATUS)) {
    const err = ctx.getShaderInfoLog(shader);
    ctx.deleteShader(shader);
    throw new Error('Shader compile error: ' + err);
  }
  return shader;
}

function createProgramForContext(ctx) {
  const vert = compileShader(ctx, ctx.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(ctx, ctx.FRAGMENT_SHADER, FRAG_SRC);
  const prog = ctx.createProgram();
  ctx.attachShader(prog, vert);
  ctx.attachShader(prog, frag);
  ctx.linkProgram(prog);
  if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) {
    throw new Error('Program link error: ' + ctx.getProgramInfoLog(prog));
  }
  ctx.detachShader(prog, vert);
  ctx.deleteShader(vert);
  ctx.detachShader(prog, frag);
  ctx.deleteShader(frag);
  return prog;
}

function setupQuad(ctx, prog) {
  const verts = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  const buf = ctx.createBuffer();
  ctx.bindBuffer(ctx.ARRAY_BUFFER, buf);
  ctx.bufferData(ctx.ARRAY_BUFFER, verts, ctx.STATIC_DRAW);
  const loc = ctx.getAttribLocation(prog, 'a_position');
  if (loc < 0) throw new Error('a_position attribute not found in shader');
  ctx.enableVertexAttribArray(loc);
  ctx.vertexAttribPointer(loc, 2, ctx.FLOAT, false, 0, 0);
}

function cacheUniforms(ctx, prog) {
  [
    'u_texture',
    'u_yaw', 'u_pitch', 'u_roll',
    'u_fov', 'u_cx', 'u_cy',
    'u_brightness', 'u_exposure',
    'u_k1', 'u_k2',
    'u_yaw_back', 'u_seam_blend',
  ].forEach((n) => { uniforms[n] = ctx.getUniformLocation(prog, n); });
}

// ─── Conversion (used by the tour studio) ─────────────────────────────────────

const CALIB_KEY = 'gear360-calib';

function loadCalibration() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(CALIB_KEY)) };
  } catch (err) {
    return { ...DEFAULTS };
  }
}

function convertDualFisheye(img, width) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('webgl', { preserveDrawingBuffer: true });
  if (!ctx) throw new Error('WebGL indisponível');
  const max = ctx.getParameter(ctx.MAX_TEXTURE_SIZE);
  canvas.width = Math.min(width, max);
  canvas.height = canvas.width / 2;

  let source = img;
  if (img.width > max) {
    source = document.createElement('canvas');
    source.width = max;
    source.height = Math.round(img.height * max / img.width);
    source.getContext('2d').drawImage(img, 0, 0, source.width, source.height);
  }

  const prog = createProgramForContext(ctx);
  ctx.useProgram(prog);
  setupQuad(ctx, prog);
  ctx.bindTexture(ctx.TEXTURE_2D, ctx.createTexture());
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE);
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE);
  ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.LINEAR);
  ctx.pixelStorei(ctx.UNPACK_FLIP_Y_WEBGL, true);
  ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGB, ctx.RGB, ctx.UNSIGNED_BYTE, source);

  const v = loadCalibration();
  const rad = Math.PI / 180;
  const set = (name, value) => ctx.uniform1f(ctx.getUniformLocation(prog, 'u_' + name), value);
  ['yaw', 'pitch', 'roll', 'fov', 'yaw_back'].forEach((k) => set(k, v[k] * rad));
  ['cx', 'cy', 'brightness', 'exposure', 'k1', 'k2', 'seam_blend'].forEach((k) => set(k, v[k]));

  ctx.viewport(0, 0, canvas.width, canvas.height);
  ctx.drawArrays(ctx.TRIANGLE_STRIP, 0, 4);

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  out.getContext('2d').drawImage(canvas, 0, 0);
  ctx.getExtension('WEBGL_lose_context')?.loseContext();
  return out;
}
