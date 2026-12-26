import type { ColorPreset } from "../types/editor";
import { getFilterSpec } from "./filters";

export interface DecodedPreviewPacket {
  width: number;
  height: number;
  ptsMs: number;
  format: number;
  y: Uint8Array;
  u: Uint8Array;
  v: Uint8Array;
}

export interface LayerShaderParams {
  zoom: number;
  panX: number;
  panY: number;
  flipH: boolean;
  rotationDeg: number;
  colorPreset: ColorPreset;
  filterIntensity: number;
}

export interface TransitionShaderParams {
  id: string;
  progress: number;
}

export type VideoUploadResult = "ok" | "pending" | "error";

export function parsePreviewFramePacket(buf: ArrayBuffer): DecodedPreviewPacket | null {
  if (buf.byteLength < 16) return null;
  const view = new DataView(buf);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  const ptsMs = view.getUint32(8, true);
  const format = view.getUint32(12, true);
  if (width < 2 || height < 2) return null;
  const yLen = width * height;
  const uvLen = (width >> 1) * (height >> 1);
  if (buf.byteLength < 16 + yLen + uvLen * 2) return null;
  return {
    width,
    height,
    ptsMs,
    format,
    y: new Uint8Array(buf, 16, yLen),
    u: new Uint8Array(buf, 16 + yLen, uvLen),
    v: new Uint8Array(buf, 16 + yLen + uvLen, uvLen),
  };
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_yA;
uniform sampler2D u_uA;
uniform sampler2D u_vA;
uniform sampler2D u_yB;
uniform sampler2D u_uB;
uniform sampler2D u_vB;
uniform sampler2D u_rgbaA;
uniform sampler2D u_rgbaB;

uniform vec2 u_canvasRes;
uniform vec2 u_srcResA;
uniform vec2 u_srcResB;
uniform int u_hasA;
uniform int u_hasB;
uniform int u_modeA;
uniform int u_modeB;
uniform int u_scaleMode;

uniform float u_zoomA;
uniform vec2 u_panA;
uniform float u_flipA;
uniform float u_rotA;
uniform int u_presetA;
uniform float u_intensityA;

uniform float u_zoomB;
uniform vec2 u_panB;
uniform float u_flipB;
uniform float u_rotB;
uniform int u_presetB;
uniform float u_intensityB;

uniform int u_transMode;
uniform float u_transProgress;

vec2 computeMediaUv(vec2 screenUv, vec2 srcRes, float zoom, vec2 pan, float flipH, float rotDeg, vec2 extraShift) {
  float canvasAr = u_canvasRes.x / max(1.0, u_canvasRes.y);
  vec2 centered = screenUv - 0.5;
  vec2 aspectPt = vec2(centered.x * canvasAr, centered.y);
  float c = cos(radians(rotDeg));
  float s = sin(radians(rotDeg));
  vec2 rotatedAspect = vec2(aspectPt.x * c + aspectPt.y * s, -aspectPt.x * s + aspectPt.y * c);
  vec2 rotated = vec2(rotatedAspect.x / max(0.001, canvasAr), rotatedAspect.y);
  vec2 shifted = rotated + extraShift;
  vec2 transformed = (shifted - vec2(-pan.x * 0.18, -pan.y * 0.18)) / max(0.05, zoom);
  transformed.x *= flipH;

  float srcAr = srcRes.x / max(1.0, srcRes.y);
  vec2 fitted = transformed;
  if (u_scaleMode == 0) {
    if (srcAr > canvasAr) {
      fitted.x *= canvasAr / srcAr;
    } else {
      fitted.y *= srcAr / canvasAr;
    }
  } else {
    if (srcAr > canvasAr) {
      fitted.y *= srcAr / canvasAr;
    } else {
      fitted.x *= canvasAr / srcAr;
    }
  }
  return fitted + 0.5;
}

vec3 sampleYuv(sampler2D tY, sampler2D tU, sampler2D tV, vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec3(0.0);
  }
  float y = (texture(tY, uv).r - 0.062745) * 1.164384;
  float u = texture(tU, uv).r - 0.5;
  float v = texture(tV, uv).r - 0.5;
  vec3 rgb = vec3(
    y + 1.792741 * v,
    y - 0.213249 * u - 0.532909 * v,
    y + 2.112402 * u
  );
  return clamp(rgb, 0.0, 1.0);
}

vec3 sampleSlot(int mode, sampler2D tRgba, sampler2D tY, sampler2D tU, sampler2D tV, vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec3(0.0);
  }
  if (mode == 1) {
    return texture(tRgba, uv).rgb;
  }
  return sampleYuv(tY, tU, tV, uv);
}

vec3 applyColorPreset(vec3 orig, int preset, float intensity) {
  if (preset == 0 || intensity <= 0.005) return orig;
  vec3 col = orig;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (preset == 1) {
    col = mix(vec3(luma), col, 1.32);
    col = (col - 0.5) * 1.07 + 0.5;
    col *= 1.02;
  } else if (preset == 2) {
    col = mix(vec3(luma), col, 1.18);
    col = (col - 0.5) * 1.05 + 0.5;
    col *= vec3(1.06, 1.02, 0.94);
  } else if (preset == 3) {
    col = (col - 0.5) * 1.16 + 0.5;
    col *= 1.02;
    col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.12);
  } else if (preset == 4) {
    col = mix(vec3(luma), col, 0.94);
    col = (col - 0.5) * 1.06 + 0.5;
    col *= vec3(0.94, 1.0, 1.07);
  } else if (preset == 5) {
    col = mix(vec3(luma), col, 0.76);
    col = (col - 0.5) * 0.92 + 0.5 + 0.04;
    col *= vec3(1.09, 1.02, 0.86);
  } else if (preset == 6) {
    col = mix(vec3(luma), col, 1.12);
    col = (col - 0.5) * 1.10 + 0.5;
    col *= vec3(1.06, 1.02, 0.92);
  } else if (preset == 7) {
    col = mix(vec3(luma), col, 0.82);
    col = (col - 0.5) * 0.90 + 0.5 + 0.045;
    col *= vec3(1.05, 0.95, 1.07);
  } else if (preset == 8) {
    col = (col - 0.5) * 1.05 + 0.5;
    col = vec3(
      dot(col, vec3(0.393, 0.769, 0.189)),
      dot(col, vec3(0.349, 0.686, 0.168)),
      dot(col, vec3(0.272, 0.534, 0.131))
    );
  } else if (preset == 9) {
    col = mix(vec3(luma), col, 1.08);
    col = (col - 0.5) * 1.14 + 0.5;
    vec3 shadowTeal = vec3(-0.08, 0.02, 0.10) * (1.0 - luma);
    vec3 highOrange = vec3(0.10, 0.03, -0.08) * luma;
    col += shadowTeal + highOrange;
  } else if (preset == 10) {
    col = mix(vec3(luma), col, 0.68);
    col = (col - 0.5) * 1.18 + 0.5;
    col = col * 0.92 + vec3(-0.02, 0.0, 0.03) * (1.0 - luma);
  } else if (preset == 11) {
    float bw = (luma - 0.5) * 1.26 + 0.5 - 0.02;
    col = vec3(bw);
  } else if (preset == 12) {
    col = mix(vec3(luma), col, 1.22);
    col = (col - 0.5) * 1.04 + 0.5 + 0.02;
    col *= vec3(1.12, 1.04, 0.88);
  } else if (preset == 13) {
    col = mix(vec3(luma), col, 0.88);
    col = (col - 0.5) * 0.88 + 0.5 + 0.06;
    col *= vec3(1.03, 1.01, 1.04);
  } else if (preset == 14) {
    col = mix(vec3(luma), col, 1.26);
    col = (col - 0.5) * 1.16 + 0.5;
    col *= vec3(1.05, 0.94, 1.14);
  }
  return clamp(mix(orig, clamp(col, 0.0, 1.0), clamp(intensity, 0.0, 1.0)), 0.0, 1.0);
}

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  if (u_hasA == 0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  float p = clamp(u_transProgress, 0.0, 1.0);
  vec2 shiftA = vec2(0.0);
  vec2 shiftB = vec2(0.0);
  float extraZoomA = 1.0;
  float extraZoomB = 1.0;

  if (u_transMode == 9 && u_hasB == 1 && p > 0.001) {
    shiftA = vec2(p, 0.0);
    shiftB = vec2(p - 1.0, 0.0);
  } else if (u_transMode == 10 && u_hasB == 1 && p > 0.001) {
    shiftA = vec2(-p, 0.0);
    shiftB = vec2(1.0 - p, 0.0);
  } else if (u_transMode == 11 && u_hasB == 1 && p > 0.001) {
    shiftA = vec2(0.0, p);
    shiftB = vec2(0.0, p - 1.0);
  } else if (u_transMode == 12 && u_hasB == 1 && p > 0.001) {
    shiftA = vec2(0.0, -p);
    shiftB = vec2(0.0, 1.0 - p);
  } else if (u_transMode == 13 && u_hasB == 1 && p > 0.001) {
    extraZoomA = 1.0 + p * 0.38;
    extraZoomB = 1.38 - p * 0.38;
  }

  vec2 uvSample = uv;
  if (u_transMode == 17 && u_hasB == 1 && p > 0.001) {
    float blocks = max(6.0, 48.0 * (1.0 - sin(p * 3.14159265) * 0.85));
    uvSample = floor(uv * blocks) / blocks;
  }

  vec2 uvA = computeMediaUv(uvSample, u_srcResA, u_zoomA * extraZoomA, u_panA, u_flipA, u_rotA, shiftA);
  vec3 colA = applyColorPreset(sampleSlot(u_modeA, u_rgbaA, u_yA, u_uA, u_vA, uvA), u_presetA, u_intensityA);

  if (u_hasB == 0 || p <= 0.001 || u_transMode == 0) {
    outColor = vec4(colA, 1.0);
    return;
  }

  vec2 uvB = computeMediaUv(uvSample, u_srcResB, u_zoomB * extraZoomB, u_panB, u_flipB, u_rotB, shiftB);
  vec3 colB = applyColorPreset(sampleSlot(u_modeB, u_rgbaB, u_yB, u_uB, u_vB, uvB), u_presetB, u_intensityB);

  vec3 finalCol = colA;
  if (u_transMode == 1 || u_transMode == 13 || u_transMode == 17) {
    finalCol = mix(colA, colB, p);
  } else if (u_transMode == 2) {
    if (p < 0.5) {
      finalCol = colA * (1.0 - p * 2.0);
    } else {
      finalCol = colB * ((p - 0.5) * 2.0);
    }
  } else if (u_transMode == 3) {
    float flash = 1.0 - abs(p - 0.5) * 2.0;
    vec3 baseMix = p < 0.5 ? colA : colB;
    finalCol = mix(baseMix, vec3(1.0), clamp(flash, 0.0, 1.0));
  } else if (u_transMode == 4) {
    vec3 mixed = mix(colA, colB, p);
    float g = dot(mixed, vec3(0.299, 0.587, 0.114));
    float bwAmt = sin(p * 3.14159265);
    finalCol = mix(mixed, vec3(g), bwAmt * 0.9);
  } else if (u_transMode == 5) {
    finalCol = uv.x > (1.0 - p) ? colB : colA;
  } else if (u_transMode == 6) {
    finalCol = uv.x < p ? colB : colA;
  } else if (u_transMode == 7) {
    finalCol = uv.y > (1.0 - p) ? colB : colA;
  } else if (u_transMode == 8) {
    finalCol = uv.y < p ? colB : colA;
  } else if (u_transMode == 9) {
    finalCol = uv.x < (1.0 - p) ? colA : colB;
  } else if (u_transMode == 10) {
    finalCol = uv.x > p ? colA : colB;
  } else if (u_transMode == 11) {
    finalCol = uv.y < (1.0 - p) ? colA : colB;
  } else if (u_transMode == 12) {
    finalCol = uv.y > p ? colA : colB;
  } else if (u_transMode == 14) {
    float d = length(uv - vec2(0.5)) * 1.4142;
    finalCol = d < p ? colB : colA;
  } else if (u_transMode == 15) {
    float d = length(uv - vec2(0.5)) * 1.4142;
    finalCol = d < (1.0 - p) ? colA : colB;
  } else if (u_transMode == 16) {
    float diag = (uv.x + uv.y) * 0.5;
    finalCol = diag < p ? colB : colA;
  } else {
    finalCol = mix(colA, colB, p);
  }

  outColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}`;

function presetToIndex(p: ColorPreset): number {
  return getFilterSpec(p).shaderIndex;
}

function transitionToIndex(id: string): number {
  switch (id.trim().toLowerCase()) {
    case "cut":
      return 0;
    case "fadeblack":
    case "fade_black":
    case "dip_black":
      return 2;
    case "fadewhite":
    case "flash_white":
    case "white_flash":
      return 3;
    case "fadegrays":
    case "bw_fade":
      return 4;
    case "wipeleft":
    case "wipe_left":
    case "hlslice":
    case "hlwind":
      return 5;
    case "wiperight":
    case "wipe_right":
      return 6;
    case "wipeup":
    case "vuslice":
      return 7;
    case "wipedown":
      return 8;
    case "slide":
    case "slideleft":
    case "slide_left":
    case "smoothleft":
    case "coverleft":
    case "revealleft":
    case "squeezeh":
      return 9;
    case "slideright":
    case "slide_right":
    case "smoothright":
    case "coverright":
    case "revealright":
      return 10;
    case "slideup":
    case "smoothup":
    case "squeezev":
      return 11;
    case "slidedown":
    case "smoothdown":
      return 12;
    case "zoom":
    case "zoomin":
    case "zoom_in":
    case "zoom_out":
    case "hblur":
      return 13;
    case "circleopen":
    case "circlecrop":
    case "horzopen":
    case "vertopen":
      return 14;
    case "circleclose":
    case "radial":
      return 15;
    case "diagtl":
    case "diagbr":
      return 16;
    case "pixelize":
      return 17;
    default:
      return 1;
  }
}

export class WebglPreviewRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private texA: [WebGLTexture, WebGLTexture, WebGLTexture] | null = null;
  private texB: [WebGLTexture, WebGLTexture, WebGLTexture] | null = null;
  private texRgbaA: WebGLTexture | null = null;
  private texRgbaB: WebGLTexture | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private resA: [number, number] = [0, 0];
  private resB: [number, number] = [0, 0];
  private texAllocA: [number, number] = [0, 0];
  private texAllocB: [number, number] = [0, 0];
  private modeA = 0;
  private modeB = 0;
  private hasA = false;
  private hasB = false;
  private fallback2dPacketA: DecodedPreviewPacket | null = null;
  private fallback2dPacketB: DecodedPreviewPacket | null = null;
  private contextLost = false;
  private onContextLostCb: (() => void) | null = null;
  private onContextRestoredCb: (() => void) | null = null;
  private handleLostBound: (e: Event) => void;
  private handleRestoredBound: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks?: {
      onContextLost?: () => void;
      onContextRestored?: () => void;
    }
  ) {
    this.canvas = canvas;
    this.onContextLostCb = callbacks?.onContextLost ?? null;
    this.onContextRestoredCb = callbacks?.onContextRestored ?? null;
    this.handleLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.hasA = false;
      this.hasB = false;
      this.texAllocA = [0, 0];
      this.texAllocB = [0, 0];
      this.onContextLostCb?.();
    };
    this.handleRestoredBound = () => {
      this.contextLost = false;
      this.gl = null;
      this.program = null;
      this.vao = null;
      this.texA = null;
      this.texB = null;
      this.texRgbaA = null;
      this.texRgbaB = null;
      this.texAllocA = [0, 0];
      this.texAllocB = [0, 0];
      this.hasA = false;
      this.hasB = false;
      this.initGl();
      this.onContextRestoredCb?.();
    };
    this.canvas.addEventListener("webglcontextlost", this.handleLostBound);
    this.canvas.addEventListener("webglcontextrestored", this.handleRestoredBound);
    this.initGl();
  }

  private createPlaneTexture(gl: WebGL2RenderingContext): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255])
    );
    return tex;
  }

  private compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  private initGl(): void {
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    if (!gl) return;

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) return;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    const quad = new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
      -1,  1, 0, 1,
       1, -1, 1, 0,
       1,  1, 1, 1,
    ]);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, "a_pos");
    const uvLoc = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);
    gl.bindVertexArray(null);

    const tA0 = this.createPlaneTexture(gl);
    const tA1 = this.createPlaneTexture(gl);
    const tA2 = this.createPlaneTexture(gl);
    const tB0 = this.createPlaneTexture(gl);
    const tB1 = this.createPlaneTexture(gl);
    const tB2 = this.createPlaneTexture(gl);
    const tRgbaA = this.createPlaneTexture(gl);
    const tRgbaB = this.createPlaneTexture(gl);
    if (!tA0 || !tA1 || !tA2 || !tB0 || !tB1 || !tB2 || !tRgbaA || !tRgbaB) return;

    this.gl = gl;
    this.program = prog;
    this.vao = vao;
    this.texA = [tA0, tA1, tA2];
    this.texB = [tB0, tB1, tB2];
    this.texRgbaA = tRgbaA;
    this.texRgbaB = tRgbaB;
    const names = [
      "u_yA",
      "u_uA",
      "u_vA",
      "u_yB",
      "u_uB",
      "u_vB",
      "u_rgbaA",
      "u_rgbaB",
      "u_canvasRes",
      "u_srcResA",
      "u_srcResB",
      "u_hasA",
      "u_hasB",
      "u_modeA",
      "u_modeB",
      "u_scaleMode",
      "u_zoomA",
      "u_panA",
      "u_flipA",
      "u_rotA",
      "u_presetA",
      "u_intensityA",
      "u_zoomB",
      "u_panB",
      "u_flipB",
      "u_rotB",
      "u_presetB",
      "u_intensityB",
      "u_transMode",
      "u_transProgress",
    ];
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
  }

  public isWebGL2(): boolean {
    return !this.contextLost && this.gl !== null && !this.gl.isContextLost() && this.program !== null;
  }

  public isContextLost(): boolean {
    return this.contextLost || (this.gl !== null && this.gl.isContextLost());
  }

  public hasActiveFrame(): boolean {
    return this.hasA;
  }

  public isUsingYuvSlotA(): boolean {
    return this.hasA && this.modeA === 0;
  }

  public uploadFrame(slot: "A" | "B", pkt: DecodedPreviewPacket): void {
    if (slot === "A") {
      this.fallback2dPacketA = pkt;
    } else {
      this.fallback2dPacketB = pkt;
    }
    const gl = this.gl;
    if (!gl || this.contextLost || gl.isContextLost()) {
      this.contextLost = true;
      return;
    }
    const textures = slot === "A" ? this.texA : this.texB;
    if (!textures) return;

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const halfW = pkt.width >> 1;
    const halfH = pkt.height >> 1;
    const alloc = slot === "A" ? this.texAllocA : this.texAllocB;
    const sameDims = alloc[0] === pkt.width && alloc[1] === pkt.height;

    if (sameDims) {
      gl.bindTexture(gl.TEXTURE_2D, textures[0]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, pkt.width, pkt.height, gl.RED, gl.UNSIGNED_BYTE, pkt.y);
      gl.bindTexture(gl.TEXTURE_2D, textures[1]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, halfW, halfH, gl.RED, gl.UNSIGNED_BYTE, pkt.u);
      gl.bindTexture(gl.TEXTURE_2D, textures[2]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, halfW, halfH, gl.RED, gl.UNSIGNED_BYTE, pkt.v);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, textures[0]);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        pkt.width,
        pkt.height,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        pkt.y
      );
      gl.bindTexture(gl.TEXTURE_2D, textures[1]);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        halfW,
        halfH,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        pkt.u
      );
      gl.bindTexture(gl.TEXTURE_2D, textures[2]);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.R8,
        halfW,
        halfH,
        0,
        gl.RED,
        gl.UNSIGNED_BYTE,
        pkt.v
      );
      if (slot === "A") {
        this.texAllocA = [pkt.width, pkt.height];
      } else {
        this.texAllocB = [pkt.width, pkt.height];
      }
    }

    if (slot === "A") {
      this.resA = [pkt.width, pkt.height];
      this.modeA = 0;
      this.hasA = true;
    } else {
      this.resB = [pkt.width, pkt.height];
      this.modeB = 0;
      this.hasB = true;
    }
  }

  public uploadVideoElement(slot: "A" | "B", video: HTMLVideoElement): VideoUploadResult {
    if (video.readyState < 2 || video.videoWidth < 2 || video.videoHeight < 2) {
      return "pending";
    }
    const gl = this.gl;
    if (!gl || this.contextLost || gl.isContextLost()) {
      this.contextLost = true;
      return "error";
    }
    const tex = slot === "A" ? this.texRgbaA : this.texRgbaB;
    if (!tex) return "error";

    try {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        video
      );
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        if (gl.isContextLost()) {
          this.contextLost = true;
        }
        return "error";
      }
    } catch {
      return "error";
    }

    if (slot === "A") {
      this.resA = [video.videoWidth, video.videoHeight];
      this.modeA = 1;
      this.hasA = true;
    } else {
      this.resB = [video.videoWidth, video.videoHeight];
      this.modeB = 1;
      this.hasB = true;
    }
    return "ok";
  }

  public clearSlot(slot: "A" | "B"): void {
    if (slot === "A") {
      this.hasA = false;
      this.fallback2dPacketA = null;
    } else {
      this.hasB = false;
      this.fallback2dPacketB = null;
    }
  }

  public promoteBToA(): boolean {
    if (!this.hasB) return false;
    if (this.texA && this.texB) {
      const tmp = this.texA;
      this.texA = this.texB;
      this.texB = tmp;
    }
    if (this.texRgbaA && this.texRgbaB) {
      const tmpRgba = this.texRgbaA;
      this.texRgbaA = this.texRgbaB;
      this.texRgbaB = tmpRgba;
    }
    const tmpAlloc = this.texAllocA;
    this.texAllocA = this.texAllocB;
    this.texAllocB = tmpAlloc;
    this.resA = [this.resB[0], this.resB[1]];
    this.modeA = this.modeB;
    this.hasA = true;
    this.hasB = false;
    this.fallback2dPacketA = this.fallback2dPacketB;
    this.fallback2dPacketB = null;
    return true;
  }

  public render(
    scaleMode: "crop" | "fit",
    layerA: LayerShaderParams,
    layerB: LayerShaderParams | null,
    transition: TransitionShaderParams
  ): void {
    const gl = this.gl;
    const prog = this.program;
    if (
      !gl ||
      this.contextLost ||
      gl.isContextLost() ||
      !prog ||
      !this.vao ||
      !this.texA ||
      !this.texB ||
      !this.texRgbaA ||
      !this.texRgbaB
    ) {
      if (gl && gl.isContextLost()) {
        this.contextLost = true;
      }
      if (!this.gl) {
        this.renderFallback2d();
      }
      return;
    }

    if (this.canvas.clientWidth < 2 || this.canvas.clientHeight < 2) {
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(2, Math.round(this.canvas.clientWidth * dpr));
    const targetH = Math.max(2, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(prog);
    gl.bindVertexArray(this.vao);

    const units = [
      this.texA[0],
      this.texA[1],
      this.texA[2],
      this.texB[0],
      this.texB[1],
      this.texB[2],
      this.texRgbaA,
      this.texRgbaB,
    ];
    const uniformNames = ["u_yA", "u_uA", "u_vA", "u_yB", "u_uB", "u_vB", "u_rgbaA", "u_rgbaB"];
    for (let i = 0; i < 8; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, units[i]);
      gl.uniform1i(this.uniforms[uniformNames[i]], i);
    }

    gl.uniform2f(this.uniforms.u_canvasRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.u_srcResA, this.resA[0], this.resA[1]);
    gl.uniform2f(this.uniforms.u_srcResB, this.resB[0], this.resB[1]);
    gl.uniform1i(this.uniforms.u_hasA, this.hasA ? 1 : 0);
    gl.uniform1i(this.uniforms.u_hasB, this.hasB && layerB ? 1 : 0);
    gl.uniform1i(this.uniforms.u_modeA, this.modeA);
    gl.uniform1i(this.uniforms.u_modeB, this.modeB);
    gl.uniform1i(this.uniforms.u_scaleMode, scaleMode === "fit" ? 1 : 0);

    gl.uniform1f(this.uniforms.u_zoomA, layerA.zoom);
    gl.uniform2f(this.uniforms.u_panA, layerA.panX, layerA.panY);
    gl.uniform1f(this.uniforms.u_flipA, layerA.flipH ? -1 : 1);
    gl.uniform1f(this.uniforms.u_rotA, layerA.rotationDeg);
    gl.uniform1i(this.uniforms.u_presetA, presetToIndex(layerA.colorPreset));
    gl.uniform1f(this.uniforms.u_intensityA, layerA.filterIntensity);

    const b = layerB ?? layerA;
    gl.uniform1f(this.uniforms.u_zoomB, b.zoom);
    gl.uniform2f(this.uniforms.u_panB, b.panX, b.panY);
    gl.uniform1f(this.uniforms.u_flipB, b.flipH ? -1 : 1);
    gl.uniform1f(this.uniforms.u_rotB, b.rotationDeg);
    gl.uniform1i(this.uniforms.u_presetB, presetToIndex(b.colorPreset));
    gl.uniform1f(this.uniforms.u_intensityB, b.filterIntensity);

    gl.uniform1i(this.uniforms.u_transMode, transitionToIndex(transition.id));
    gl.uniform1f(this.uniforms.u_transProgress, transition.progress);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  private renderFallback2d(): void {
    const pkt = this.fallback2dPacketA;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    if (!pkt) {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      return;
    }
    if (this.canvas.width !== pkt.width || this.canvas.height !== pkt.height) {
      this.canvas.width = pkt.width;
      this.canvas.height = pkt.height;
    }
    const imgData = ctx.createImageData(pkt.width, pkt.height);
    const out = imgData.data;
    const halfW = pkt.width >> 1;
    for (let y = 0; y < pkt.height; y++) {
      for (let x = 0; x < pkt.width; x++) {
        const yVal = (pkt.y[y * pkt.width + x] - 16) * 1.164384;
        const uvIdx = (y >> 1) * halfW + (x >> 1);
        const uVal = pkt.u[uvIdx] - 128;
        const vVal = pkt.v[uvIdx] - 128;
        const off = (y * pkt.width + x) * 4;
        out[off] = Math.max(0, Math.min(255, yVal + 1.792741 * vVal));
        out[off + 1] = Math.max(0, Math.min(255, yVal - 0.213249 * uVal - 0.532909 * vVal));
        out[off + 2] = Math.max(0, Math.min(255, yVal + 2.112402 * uVal));
        out[off + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  public dispose(): void {
    this.canvas.removeEventListener("webglcontextlost", this.handleLostBound);
    this.canvas.removeEventListener("webglcontextrestored", this.handleRestoredBound);
    const gl = this.gl;
    if (!gl) return;
    if (!gl.isContextLost()) {
      for (const tex of [
        ...(this.texA ?? []),
        ...(this.texB ?? []),
        ...(this.texRgbaA ? [this.texRgbaA] : []),
        ...(this.texRgbaB ? [this.texRgbaB] : []),
      ]) {
        gl.deleteTexture(tex);
      }
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.program = null;
    this.vao = null;
  }
}
