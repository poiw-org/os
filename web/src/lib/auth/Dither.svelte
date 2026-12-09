<script>
	// @ts-nocheck -- ported from a React/JS component; untyped on purpose.
	import { onMount } from 'svelte';

	// An animated ordered-dither wave field in WebGL2: a noise field rendered at cell resolution,
	// then quantised through a Bayer (or halftone, lines, ...) threshold. Colours are CSS colours, or
	// `var(--token)`. `avoid` is an element on top of the field: the vapor flows around it like a
	// liquid. Each frame a flow map (how far the vapor has been carried off its free drift) is advected
	// along a velocity field that turns aside at the element, so when the element moves or resizes the
	// vapor drifts into or out of the space over time instead of being remapped at once.
	let {
		waveSpeed = 0.05,
		waveFrequency = 3,
		waveAmplitude = 0.3,
		waveColor = /** @type {string | number[]} */ ([0.5, 0.5, 0.5]),
		backgroundColor = /** @type {string | number[]} */ ([0, 0, 0]),
		colorNum = 4,
		pixelSize = 2,
		disableAnimation = false,
		ditherMode = 'bayer',
		palette = undefined,
		scale = 1,
		contrast = 1,
		brightness = 0,
		intro = true,
		dpr = undefined,
		avoid = /** @type {HTMLElement | undefined} */ (undefined)
	} = $props();

	const MODES = {
		bayer: 0,
		bayer4: 1,
		bayer2: 2,
		halftone: 3,
		lines: 4,
		crosshatch: 5,
		noise: 6,
		none: 7
	};
	const MAX_PALETTE = 8;
	// How much faster than the vapor's own drift the flow around `avoid` runs: it sets how quickly the
	// vapor fills in or gives way when the element changes (about a box-width every 1 / (this × speed) s).
	const FLOW_STRENGTH = 2;
	// How far (in screen heights) each outlet's vapor has already spread when the page opens.
	const INTRO_HEAD_START = 0.45;

	const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

	const WAVE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uResolution;
uniform float uCell;
uniform float uTime;
uniform float uWaveSpeed;
uniform float uWaveFrequency;
uniform float uWaveAmplitude;
uniform float uScale;
uniform float uContrast;
uniform float uBrightness;
uniform float uIntro;
uniform float uReach;
uniform sampler2D uFlow;
uniform bool uHasFlow;
out vec4 outColor;

vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
vec2 fade(vec2 t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

float cnoise(vec2 P) {
  vec4 Pi = floor(P.xyxy) + vec4(0.0, 0.0, 1.0, 1.0);
  vec4 Pf = fract(P.xyxy) - vec4(0.0, 0.0, 1.0, 1.0);
  Pi = mod289(Pi);
  vec4 ix = Pi.xzxz;
  vec4 iy = Pi.yyww;
  vec4 fx = Pf.xzxz;
  vec4 fy = Pf.yyww;
  vec4 i = permute(permute(ix) + iy);
  vec4 gx = fract(i * (1.0 / 41.0)) * 2.0 - 1.0;
  vec4 gy = abs(gx) - 0.5;
  vec4 tx = floor(gx + 0.5);
  gx = gx - tx;
  vec2 g00 = vec2(gx.x, gy.x);
  vec2 g10 = vec2(gx.y, gy.y);
  vec2 g01 = vec2(gx.z, gy.z);
  vec2 g11 = vec2(gx.w, gy.w);
  vec4 norm = taylorInvSqrt(vec4(dot(g00, g00), dot(g01, g01), dot(g10, g10), dot(g11, g11)));
  g00 *= norm.x;
  g01 *= norm.y;
  g10 *= norm.z;
  g11 *= norm.w;
  float n00 = dot(g00, vec2(fx.x, fy.x));
  float n10 = dot(g10, vec2(fx.y, fy.y));
  float n01 = dot(g01, vec2(fx.z, fy.z));
  float n11 = dot(g11, vec2(fx.w, fy.w));
  vec2 fadeXY = fade(Pf.xy);
  vec2 nx = mix(vec2(n00, n01), vec2(n10, n11), fadeXY.x);
  return 2.3 * mix(nx.x, nx.y, fadeXY.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 1.0;
  for (int i = 0; i < 4; i++) {
    value += amp * abs(cnoise(p));
    p *= uWaveFrequency;
    amp *= uWaveAmplitude;
  }
  return value;
}

float pattern(vec2 p) {
  vec2 p2 = p - uTime * uWaveSpeed;
  return fbm(p + fbm(p2));
}

void main() {
  vec2 corner = (gl_FragCoord.xy - 0.5) * uCell;
  vec2 uv = corner / uResolution - 0.5;
  uv.x *= uResolution.x / uResolution.y;

  // The flow map says how far the vapor here has been carried off its free drift; where the flow
  // squeezes it (it piles against the element) it is denser.
  vec2 shift = vec2(0.0);
  float squeeze = 0.0;
  if (uHasFlow) {
    ivec2 at = ivec2(gl_FragCoord.xy);
    ivec2 last = textureSize(uFlow, 0) - 1;
    shift = texelFetch(uFlow, at, 0).xy;
    vec2 dx = texelFetch(uFlow, min(at + ivec2(1, 0), last), 0).xy - texelFetch(uFlow, max(at - ivec2(1, 0), ivec2(0)), 0).xy;
    vec2 dy = texelFetch(uFlow, min(at + ivec2(0, 1), last), 0).xy - texelFetch(uFlow, max(at - ivec2(0, 1), ivec2(0)), 0).xy;
    float step2 = 2.0 * uCell / uResolution.y;
    squeeze = clamp(-(dx.x + dy.y) / step2, -0.4, 0.6);
  }

  float f = pattern((uv - shift) / uScale) + squeeze * 0.6;
  f = (f - 0.5) * uContrast + 0.5 + uBrightness;
  // The intro rolls the vapor in from the bottom-left corner; its own puffs run ahead of the front.
  // Outlets around the corner and one halfway up the left edge, staggered (offset from the corner,
  // and how far behind the first its front starts).
  vec2 origin = vec2(-0.5 * uResolution.x / uResolution.y, -0.5);
  const vec3 OUTLETS[6] = vec3[6](
    vec3(0.0, 0.0, 0.0),
    vec3(-0.02, 0.5, 0.08),
    vec3(0.32, -0.02, 0.1),
    vec3(-0.02, 0.28, 0.16),
    vec3(0.66, -0.02, 0.3),
    vec3(-0.02, 0.58, 0.36)
  );
  float reached = -1e3;
  for (int i = 0; i < 6; i++)
    reached = max(reached, uIntro * uReach - OUTLETS[i].z - length(uv - origin - OUTLETS[i].xy));
  float front = reached + 0.35 * (f - 0.5);
  float show = clamp(front / 0.45, 0.0, 1.0);
  float v = clamp(f, 0.0, 1.0) * show * show * (3.0 - 2.0 * show);
  // A thin mist hangs everywhere, slowly shifting, so the gaps between the vapor are never pitch black.
  float mist = 0.22 + 0.08 * cnoise(uv * 1.3 + uTime * uWaveSpeed * 0.5);
  v = max(v, mist);
  outColor = vec4(floor(v * 255.0) / 255.0, fract(v * 255.0), 0.0, 1.0);
}`;

	// One step of the flow map: semi-Lagrangian advection along the velocity field, plus how far that
	// velocity strays from the free drift. It eases back to nothing over a few seconds.
	const FLOW_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uFlow;
uniform vec2 uResolution;
uniform float uCell;
uniform vec2 uWind;
uniform vec4 uAvoid;
uniform float uDt;
out vec4 outColor;

vec2 velocity(vec2 uv) {
  if (uAvoid.z <= 0.0) return uWind;
  vec2 p = uv - uAvoid.xy;
  vec2 q = abs(p) - uAvoid.zw;
  vec2 m = max(q, 0.0);
  float d = length(m) + min(max(q.x, q.y), 0.0);
  vec2 n = sign(p) * (length(m) > 0.0 ? m / length(m) : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)));
  // The steering fades out a little way under the element too, so the streams either side of its
  // edge don't part along a seam.
  float near = exp(-max(d, 0.0) / 0.15) * smoothstep(-0.12, 0.0, d);
  // Only the part heading into the surface turns, to run along it; flow leaving it is left alone.
  float into = min(dot(uWind, n), 0.0);
  vec2 along = uWind - dot(uWind, n) * n;
  // Where the flow meets a face head-on (along ~ 0) it slows and splits gradually, not along a seam.
  vec2 tangent = along / (length(along) + 0.5 * length(uWind));
  return uWind + (-into * n + tangent * -into) * near;
}

void main() {
  float aspect = uResolution.x / uResolution.y;
  vec2 corner = (gl_FragCoord.xy - 0.5) * uCell;
  vec2 uv = corner / uResolution - 0.5;
  uv.x *= aspect;
  vec2 v = velocity(uv);
  vec2 from = uv - v * uDt;
  vec2 tex = ((vec2(from.x / aspect, from.y) + 0.5) * uResolution / uCell + 0.5) / vec2(textureSize(uFlow, 0));
  // A little viscosity: each step blends with the neighbours, so shear between streams spreads out.
  vec2 texel = 1.0 / vec2(textureSize(uFlow, 0));
  vec2 around = texture(uFlow, tex + vec2(texel.x, 0.0)).xy + texture(uFlow, tex - vec2(texel.x, 0.0)).xy
    + texture(uFlow, tex + vec2(0.0, texel.y)).xy + texture(uFlow, tex - vec2(0.0, texel.y)).xy;
  vec2 here = texture(uFlow, tex).xy;
  vec2 before = here + min(0.2, 8.0 * uDt) * (around - 4.0 * here);
  outColor = vec4(before * exp(-uDt / 6.0) + (v - uWind) * uDt, 0.0, 1.0);
}`;

	const DITHER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uField;
uniform ivec2 uFieldSize;
uniform float uCellDevice;
uniform int uMode;
uniform float uColorNum;
uniform vec3 uWave;
uniform vec3 uBackground;
uniform vec3 uPalette[${MAX_PALETTE}];
uniform int uPaletteCount;
uniform float uTransparent;
out vec4 outColor;

const float bayer8[64] = float[64](
  0.0 / 64.0, 48.0 / 64.0, 12.0 / 64.0, 60.0 / 64.0, 3.0 / 64.0, 51.0 / 64.0, 15.0 / 64.0, 63.0 / 64.0,
  32.0 / 64.0, 16.0 / 64.0, 44.0 / 64.0, 28.0 / 64.0, 35.0 / 64.0, 19.0 / 64.0, 47.0 / 64.0, 31.0 / 64.0,
  8.0 / 64.0, 56.0 / 64.0, 4.0 / 64.0, 52.0 / 64.0, 11.0 / 64.0, 59.0 / 64.0, 7.0 / 64.0, 55.0 / 64.0,
  40.0 / 64.0, 24.0 / 64.0, 36.0 / 64.0, 20.0 / 64.0, 43.0 / 64.0, 27.0 / 64.0, 39.0 / 64.0, 23.0 / 64.0,
  2.0 / 64.0, 50.0 / 64.0, 14.0 / 64.0, 62.0 / 64.0, 1.0 / 64.0, 49.0 / 64.0, 13.0 / 64.0, 61.0 / 64.0,
  34.0 / 64.0, 18.0 / 64.0, 46.0 / 64.0, 30.0 / 64.0, 33.0 / 64.0, 17.0 / 64.0, 45.0 / 64.0, 29.0 / 64.0,
  10.0 / 64.0, 58.0 / 64.0, 6.0 / 64.0, 54.0 / 64.0, 9.0 / 64.0, 57.0 / 64.0, 5.0 / 64.0, 53.0 / 64.0,
  42.0 / 64.0, 26.0 / 64.0, 38.0 / 64.0, 22.0 / 64.0, 41.0 / 64.0, 25.0 / 64.0, 37.0 / 64.0, 21.0 / 64.0
);

const float bayer4[16] = float[16](
  0.0 / 16.0, 8.0 / 16.0, 2.0 / 16.0, 10.0 / 16.0,
  12.0 / 16.0, 4.0 / 16.0, 14.0 / 16.0, 6.0 / 16.0,
  3.0 / 16.0, 11.0 / 16.0, 1.0 / 16.0, 9.0 / 16.0,
  15.0 / 16.0, 7.0 / 16.0, 13.0 / 16.0, 5.0 / 16.0
);

const float bayer2[4] = float[4](0.0 / 4.0, 2.0 / 4.0, 3.0 / 4.0, 1.0 / 4.0);

float threshold(vec2 cell) {
  if (uMode == 1) {
    ivec2 c = ivec2(mod(cell, 4.0));
    return bayer4[c.y * 4 + c.x];
  }
  if (uMode == 2) {
    ivec2 c = ivec2(mod(cell, 2.0));
    return bayer2[c.y * 2 + c.x];
  }
  if (uMode == 3) {
    vec2 r = vec2(cell.x + cell.y, cell.x - cell.y) * 0.70710678 / 4.0;
    return clamp(length(fract(r) - 0.5) * 1.41421356, 0.0, 0.999);
  }
  if (uMode == 4) {
    return abs(fract(cell.y / 4.0) - 0.5) * 2.0 * 0.999;
  }
  if (uMode == 5) {
    float a = abs(fract((cell.x + cell.y) / 6.0) - 0.5) * 2.0;
    float b = abs(fract((cell.x - cell.y) / 6.0) - 0.5) * 2.0;
    return min(a, b) * 0.999;
  }
  if (uMode == 6) {
    return fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))));
  }
  if (uMode == 7) {
    return 0.25;
  }
  ivec2 c = ivec2(mod(cell, 8.0));
  return bayer8[c.y * 8 + c.x];
}

vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void shade(vec2 cell, vec4 sampleValue) {
  float f = sampleValue.r + sampleValue.g / 255.0;
  float t = threshold(cell) - 0.25;

  if (uPaletteCount > 1) {
    float n = float(uPaletteCount);
    float v = f + t / (n - 1.0);
    v = clamp(v - mix(0.2, 0.0, smoothstep(0.45, 0.8, v)), 0.0, 1.0);
    int index = int(floor(v * (n - 1.0) + 0.5));
    outColor = vec4(toSrgb(uPalette[index]), 1.0);
    return;
  }

  float levels = max(uColorNum, 1.01) - 1.0;
  if (uTransparent > 0.5) {
    float v = f + t / levels;
    v = clamp(v - mix(0.2, 0.0, smoothstep(0.45, 0.8, v)), 0.0, 1.0);
    float a = floor(v * levels + 0.5) / levels;
    outColor = vec4(toSrgb(uWave) * a, a);
    return;
  }

  float base = dot(uBackground, vec3(0.2126, 0.7152, 0.0722));
  vec3 offset = (uWave - vec3(base)) * f + t / levels;
  float luminance = dot(uBackground + offset, vec3(0.2126, 0.7152, 0.0722));
  offset -= mix(0.2, 0.0, smoothstep(0.45, 0.8, luminance));
  bool rising = dot(uWave, vec3(0.2126, 0.7152, 0.0722)) >= base;
  float lower = rising ? 0.0 : -max(uBackground.r, max(uBackground.g, uBackground.b));
  float upper = rising ? 1.0 - min(uBackground.r, min(uBackground.g, uBackground.b)) : 0.0;
  offset = floor(clamp(offset, lower, upper) * levels + 0.5) / levels;
  outColor = vec4(toSrgb(uBackground + offset), 1.0);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy / uCellDevice);
  vec4 sampleValue = texelFetch(uField, clamp(ivec2(cell), ivec2(0), uFieldSize - 1), 0);
  shade(cell, sampleValue);
}`;

	const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
	const toLinear = (value) =>
		value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);

	const compile = (gl, type, source) => {
		const shader = gl.createShader(type);
		if (!shader) return null;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
		gl.deleteShader(shader);
		return null;
	};

	const link = (gl, fragmentSource) => {
		const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
		const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
		const program = gl.createProgram();
		if (!vertex || !fragment || !program) return null;
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.bindAttribLocation(program, 0, 'aPosition');
		gl.linkProgram(program);
		gl.deleteShader(vertex);
		gl.deleteShader(fragment);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			gl.deleteProgram(program);
			return null;
		}
		const uniforms = {};
		const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
		for (let i = 0; i < count; i++) {
			const info = gl.getActiveUniform(program, i);
			if (info) uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name);
		}
		return { program, uniforms };
	};

	let container;
	let canvas;
	let wake;

	/** The current props, normalised. Read inside the effect so a prop change redraws. */
	const read = () => ({
		waveSpeed,
		waveFrequency,
		waveAmplitude,
		waveColor,
		backgroundColor,
		colorNum: Math.max(2, colorNum),
		pixelSize: Math.max(1, pixelSize),
		disableAnimation,
		mode: MODES[ditherMode] ?? 0,
		palette: Array.isArray(palette) ? palette.filter(Boolean).slice(0, MAX_PALETTE) : [],
		scale: Math.max(0.05, scale),
		contrast,
		brightness,
		intro,
		dpr
	});

	onMount(() => {
		const gl = canvas.getContext('webgl2', {
			alpha: true,
			premultipliedAlpha: true,
			antialias: false,
			depth: false,
			stencil: false
		});
		if (!gl) return;

		const wave = link(gl, WAVE_FRAGMENT);
		const dither = link(gl, DITHER_FRAGMENT);
		if (!wave || !dither) return;
		// The flow map needs float render targets; without them the vapor just ignores `avoid`.
		const flowProgram = gl.getExtension('EXT_color_buffer_float') ? link(gl, FLOW_FRAGMENT) : null;
		const flowMaps = flowProgram
			? [0, 1].map(() => ({ texture: gl.createTexture(), buffer: gl.createFramebuffer() }))
			: [];
		let flowRead = 0;
		let flowWarm = false;

		const buffer = gl.createBuffer();
		const vao = gl.createVertexArray();
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

		const field = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, field);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		const framebuffer = gl.createFramebuffer();

		const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
		const cache = new Map();
		const toColor = (value) => {
			if (Array.isArray(value)) return [0, 1, 2].map((i) => clamp(Number(value[i]) || 0, 0, 1));
			let key = String(value).trim();
			// `var(--token)` resolves against the container, so the page's theme drives the colours.
			const token = key.match(/^var\((--[\w-]+)\)$/);
			if (token) key = getComputedStyle(container).getPropertyValue(token[1]).trim() || '#000';
			if (cache.has(key)) return cache.get(key);
			let rgb = [0, 0, 0];
			if (probe) {
				probe.clearRect(0, 0, 1, 1);
				probe.fillStyle = '#000000';
				probe.fillStyle = key;
				probe.fillRect(0, 0, 1, 1);
				const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
				rgb = [r, g, b].map((channel) => toLinear(channel / 255));
			}
			cache.set(key, rgb);
			return rgb;
		};

		const view = { width: 1, height: 1, ratio: 1, cell: 1, cellCss: 1, cols: 1, rows: 1 };
		const paletteData = new Float32Array(MAX_PALETTE * 3);
		// The outlets open already puffing, so there is vapor from the first frame.
		const state = { time: 0, reveal: read().intro && !reduce ? -1 : 1 };
		let raf = 0;
		let last = 0;
		let visible = true;

		const allocate = () => {
			const s = read();
			view.cell = Math.max(1, Math.round(s.pixelSize * view.ratio));
			view.cellCss = view.cell / view.ratio;
			view.cols = Math.max(1, Math.ceil(canvas.width / view.cell));
			view.rows = Math.max(1, Math.ceil(canvas.height / view.cell));
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, field);
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA8,
				view.cols,
				view.rows,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				null
			);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, field, 0);
			// New, empty flow maps: warm them up again on the next frame.
			flowWarm = false;
			for (const map of flowMaps) {
				gl.bindTexture(gl.TEXTURE_2D, map.texture);
				gl.texImage2D(
					gl.TEXTURE_2D,
					0,
					gl.RG16F,
					view.cols,
					view.rows,
					0,
					gl.RG,
					gl.HALF_FLOAT,
					null
				);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				gl.bindFramebuffer(gl.FRAMEBUFFER, map.buffer);
				gl.framebufferTexture2D(
					gl.FRAMEBUFFER,
					gl.COLOR_ATTACHMENT0,
					gl.TEXTURE_2D,
					map.texture,
					0
				);
			}
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		};

		/** The avoided element as centre and half size, in the wave shader's units (height = 1, y up). */
		const avoidBox = () => {
			if (!avoid) return [0, 0, 0, 0];
			const box = avoid.getBoundingClientRect();
			const at = container.getBoundingClientRect();
			const h = view.height;
			const cx = box.left - at.left + box.width / 2;
			const cy = h - (box.top - at.top + box.height / 2);
			return [(cx - view.width / 2) / h, cy / h - 0.5, box.width / 2 / h, box.height / 2 / h];
		};

		// How far the intro front travels to cover the screen from the bottom-left corner.
		const reach = () => Math.hypot(view.width / view.height, 1) + 0.65;

		/** Advances the flow map by `dt` seconds. */
		const advect = (dt) => {
			if (!flowProgram) return;
			const s = read();
			const [from, to] = [flowMaps[flowRead], flowMaps[1 - flowRead]];
			gl.bindVertexArray(vao);
			gl.bindFramebuffer(gl.FRAMEBUFFER, to.buffer);
			gl.viewport(0, 0, view.cols, view.rows);
			gl.useProgram(flowProgram.program);
			const u = flowProgram.uniforms;
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, from.texture);
			gl.uniform1i(u.uFlow, 1);
			gl.uniform2f(u.uResolution, canvas.width / view.ratio, canvas.height / view.ratio);
			gl.uniform1f(u.uCell, view.cellCss);
			// The drift the flow turns aside: up and to the right, like the vapor's own.
			const wind = s.waveSpeed * FLOW_STRENGTH;
			gl.uniform2f(u.uWind, wind, wind);
			gl.uniform4fv(u.uAvoid, avoidBox());
			gl.uniform1f(u.uDt, dt);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			gl.activeTexture(gl.TEXTURE0);
			flowRead = 1 - flowRead;
		};

		const render = () => {
			const s = read();
			const expected = Math.max(1, Math.round(s.pixelSize * view.ratio));
			if (expected !== view.cell) allocate();

			const progress = s.intro && !reduce ? state.reveal : 1;

			gl.bindVertexArray(vao);
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.viewport(0, 0, view.cols, view.rows);
			gl.useProgram(wave.program);
			const w = wave.uniforms;
			gl.uniform2f(w.uResolution, canvas.width / view.ratio, canvas.height / view.ratio);
			gl.uniform1f(w.uCell, view.cellCss);
			gl.uniform1f(w.uTime, state.time);
			gl.uniform1f(w.uWaveSpeed, s.waveSpeed);
			gl.uniform1f(w.uWaveFrequency, s.waveFrequency);
			gl.uniform1f(w.uWaveAmplitude, s.waveAmplitude);
			gl.uniform1f(w.uScale, s.scale);
			gl.uniform1f(w.uContrast, s.contrast);
			gl.uniform1f(w.uBrightness, s.brightness);
			gl.uniform1f(w.uIntro, progress);
			gl.uniform1f(w.uReach, reach());
			gl.uniform1i(w.uHasFlow, flowProgram ? 1 : 0);
			if (flowProgram) {
				gl.activeTexture(gl.TEXTURE1);
				gl.bindTexture(gl.TEXTURE_2D, flowMaps[flowRead].texture);
				gl.uniform1i(w.uFlow, 1);
				gl.activeTexture(gl.TEXTURE0);
			}
			gl.drawArrays(gl.TRIANGLES, 0, 3);

			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.useProgram(dither.program);
			const d = dither.uniforms;
			gl.activeTexture(gl.TEXTURE0);
			gl.bindTexture(gl.TEXTURE_2D, field);
			gl.uniform1i(d.uField, 0);
			gl.uniform2i(d.uFieldSize, view.cols, view.rows);
			gl.uniform1f(d.uCellDevice, view.cell);
			gl.uniform1i(d.uMode, s.mode);
			gl.uniform1f(d.uColorNum, s.colorNum);
			gl.uniform3fv(d.uWave, toColor(s.waveColor));
			const transparent = s.backgroundColor === 'transparent';
			gl.uniform3fv(d.uBackground, transparent ? [0, 0, 0] : toColor(s.backgroundColor));
			gl.uniform1f(d.uTransparent, transparent ? 1 : 0);
			s.palette.forEach((value, index) => paletteData.set(toColor(value), index * 3));
			gl.uniform3fv(d.uPalette, paletteData);
			gl.uniform1i(d.uPaletteCount, s.palette.length);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		};

		const frame = (now) => {
			raf = 0;
			if (!visible || document.hidden) return;
			const s = read();
			const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
			last = now;
			if (!reduce) {
				// On the first frame the flow catches up on a few seconds, so the vapor already bends around
				// the element when it gets there.
				if (!flowWarm && avoid) {
					for (let i = 0; i < 60; i++) advect(1 / 20);
					flowWarm = true;
				}
				advect(dt);
			}
			if (!s.disableAnimation && !reduce) state.time += dt;

			if (!s.intro || reduce) state.reveal = 1;
			else if (state.reveal < 0) state.reveal = INTRO_HEAD_START / reach();
			// The front moves as fast as the vapor drifts: waveSpeed along each axis, so √2 diagonally.
			else if (state.reveal < 1)
				state.reveal = Math.min(1, state.reveal + (dt * s.waveSpeed * Math.SQRT2) / reach());

			render();
			const busy = !s.disableAnimation || state.reveal < 1;
			if (busy && !reduce) raf = requestAnimationFrame(frame);
			else last = 0;
		};

		const start = () => {
			if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
		};

		let sized = false;
		const resize = () => {
			const s = read();
			const width = Math.max(1, container.clientWidth);
			const height = Math.max(1, container.clientHeight);
			const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
			const pixelsWide = Math.max(1, Math.round(width * ratio));
			const pixelsHigh = Math.max(1, Math.round(height * ratio));
			// Resizing clears the canvas and restarts the flow: only when the size really changed.
			if (sized && pixelsWide === canvas.width && pixelsHigh === canvas.height) return;
			sized = true;
			view.width = width;
			view.height = height;
			canvas.width = pixelsWide;
			canvas.height = pixelsHigh;
			view.ratio = canvas.width / width;
			allocate();
			render();
			start();
		};

		const onVisibility = () => {
			last = 0;
			start();
		};

		const resizeObserver = new ResizeObserver(resize);
		resizeObserver.observe(container);
		const intersection = new IntersectionObserver((entries) => {
			visible = entries.some((entry) => entry.isIntersecting);
			if (visible) {
				last = 0;
				start();
			}
		});
		intersection.observe(container);
		document.addEventListener('visibilitychange', onVisibility);
		resize();

		let lastDpr = read().dpr;
		wake = () => {
			const s = read();
			if (s.dpr !== lastDpr) {
				lastDpr = s.dpr;
				resize();
				return;
			}
			if (!raf) render();
			start();
		};

		return () => {
			cancelAnimationFrame(raf);
			wake = undefined;
			resizeObserver.disconnect();
			intersection.disconnect();
			document.removeEventListener('visibilitychange', onVisibility);
			gl.deleteProgram(wave.program);
			gl.deleteProgram(dither.program);
			gl.deleteBuffer(buffer);
			gl.deleteVertexArray(vao);
			gl.deleteTexture(field);
			gl.deleteFramebuffer(framebuffer);
			if (flowProgram) gl.deleteProgram(flowProgram.program);
			for (const map of flowMaps) {
				gl.deleteTexture(map.texture);
				gl.deleteFramebuffer(map.buffer);
			}
			gl.getExtension('WEBGL_lose_context')?.loseContext();
		};
	});

	// A prop change redraws (and wakes the loop if it had gone to sleep).
	$effect(() => {
		read();
		wake?.();
	});
</script>

<div bind:this={container} class="dither" aria-hidden="true">
	<canvas bind:this={canvas}></canvas>
</div>

<style>
	.dither {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
	}
	canvas {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
