import type { ColorPreset } from "../types/editor";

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
}

export interface TransitionShaderParams {
  id: string;
  progress: number;
}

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

uniform vec2 u_canvasRes;
uniform vec2 u_srcResA;
uniform vec2 u_srcResB;
uniform int u_hasA;
uniform int u_hasB;
uniform int u_scaleMode;

uniform float u_zoomA;
uniform vec2 u_panA;
uniform float u_flipA;
uniform float u_rotA;
uniform int u_presetA;

uniform float u_zoomB;
uniform vec2 u_panB;
uniform float u_flipB;
uniform float u_rotB;
uniform int u_presetB;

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

vec3 applyColorPreset(vec3 col, int preset) {
  if (preset == 0) return col;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (preset == 1) {
    col = mix(vec3(luma), col, 1.28);
    col = (col - 0.5) * 1.06 + 0.5;
    col *= 1.02;
  } else if (preset == 2) {
    col = mix(vec3(luma), col, 1.18);
    col = (col - 0.5) * 1.05 + 0.5;
    vec3 sepia = vec3(
      dot(col, vec3(0.393, 0.769, 0.189)),
      dot(col, vec3(0.349, 0.686, 0.168)),
      dot(col, vec3(0.272, 0.534, 0.131))
    );
    col = mix(col, sepia, 0.14);
  } else if (preset == 3) {
    col = (col - 0.5) * 1.15 + 0.5;
    col *= 1.01;
    col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.10);
  } else if (preset == 4) {
    col = mix(vec3(luma), col, 0.95);
    col = (col - 0.5) * 1.06 + 0.5;
    col *= vec3(0.95, 1.0, 1.06);
  }
  return clamp(col, 0.0, 1.0);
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

  if (u_transMode == 6 && u_hasB == 1 && p > 0.001) {
    shiftA = vec2(p, 0.0);
    shiftB = vec2(p - 1.0, 0.0);
  } else if (u_transMode == 7 && u_hasB == 1 && p > 0.001) {
    extraZoomA = 1.0 + p * 0.35;
    extraZoomB = 1.35 - p * 0.35;
  }

  vec2 uvA = computeMediaUv(uv, u_srcResA, u_zoomA * extraZoomA, u_panA, u_flipA, u_rotA, shiftA);
  vec3 colA = applyColorPreset(sampleYuv(u_yA, u_uA, u_vA, uvA), u_presetA);

  if (u_hasB == 0 || p <= 0.001 || u_transMode == 0) {
    outColor = vec4(colA, 1.0);
    return;
  }

  vec2 uvB = computeMediaUv(uv, u_srcResB, u_zoomB * extraZoomB, u_panB, u_flipB, u_rotB, shiftB);
  vec3 colB = applyColorPreset(sampleYuv(u_yB, u_uB, u_vB, uvB), u_presetB);

  vec3 finalCol = colA;
  if (u_transMode == 1 || u_transMode == 7) {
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
    finalCol = uv.x < p ? colB : colA;
  } else if (u_transMode == 6) {
    finalCol = uv.x < (1.0 - p) ? colA : colB;
  } else {
    finalCol = mix(colA, colB, p);
  }

  outColor = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
}`;

function presetToIndex(p: ColorPreset): number {
  switch (p) {
    case "vibrant":
      return 1;
    case "warm":
      return 2;
    case "crisp":
      return 3;
    case "cool":
      return 4;
    default:
      return 0;
  }
}

function transitionToIndex(id: string): number {
  switch (id) {
    case "cut":
      return 0;
    case "fade_black":
    case "dip_black":
      return 2;
    case "flash_white":
    case "white_flash":
      return 3;
    case "bw_fade":
      return 4;
    case "wipe_left":
    case "wipe_right":
      return 5;
    case "slide_left":
    case "slide_right":
      return 6;
    case "zoom_in":
    case "zoom_out":
      return 7;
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
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private resA: [number, number] = [0, 0];
  private resB: [number, number] = [0, 0];
  private hasA = false;
  private hasB = false;
  private fallback2dPacketA: DecodedPreviewPacket | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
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
    if (!tA0 || !tA1 || !tA2 || !tB0 || !tB1 || !tB2) return;

    this.gl = gl;
    this.program = prog;
    this.vao = vao;
    this.texA = [tA0, tA1, tA2];
    this.texB = [tB0, tB1, tB2];
    const names = [
      "u_yA",
      "u_uA",
      "u_vA",
      "u_yB",
      "u_uB",
      "u_vB",
      "u_canvasRes",
      "u_srcResA",
      "u_srcResB",
      "u_hasA",
      "u_hasB",
      "u_scaleMode",
      "u_zoomA",
      "u_panA",
      "u_flipA",
      "u_rotA",
      "u_presetA",
      "u_zoomB",
      "u_panB",
      "u_flipB",
      "u_rotB",
      "u_presetB",
      "u_transMode",
      "u_transProgress",
    ];
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }
  }

  public isWebGL2(): boolean {
    return this.gl !== null && this.program !== null;
  }

  public uploadFrame(slot: "A" | "B", pkt: DecodedPreviewPacket): void {
    if (slot === "A") {
      this.fallback2dPacketA = pkt;
    }
    const gl = this.gl;
    if (!gl) return;
    const textures = slot === "A" ? this.texA : this.texB;
    if (!textures) return;

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const halfW = pkt.width >> 1;
    const halfH = pkt.height >> 1;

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
      this.resA = [pkt.width, pkt.height];
      this.hasA = true;
    } else {
      this.resB = [pkt.width, pkt.height];
      this.hasB = true;
    }
  }

  public clearSlot(slot: "A" | "B"): void {
    if (slot === "A") {
      this.hasA = false;
      this.fallback2dPacketA = null;
    } else {
      this.hasB = false;
    }
  }

  public render(
    scaleMode: "crop" | "fit",
    layerA: LayerShaderParams,
    layerB: LayerShaderParams | null,
    transition: TransitionShaderParams
  ): void {
    const gl = this.gl;
    const prog = this.program;
    if (!gl || !prog || !this.vao || !this.texA || !this.texB) {
      this.renderFallback2d();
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

    const units = [this.texA[0], this.texA[1], this.texA[2], this.texB[0], this.texB[1], this.texB[2]];
    const uniformNames = ["u_yA", "u_uA", "u_vA", "u_yB", "u_uB", "u_vB"];
    for (let i = 0; i < 6; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, units[i]);
      gl.uniform1i(this.uniforms[uniformNames[i]], i);
    }

    gl.uniform2f(this.uniforms.u_canvasRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.u_srcResA, this.resA[0], this.resA[1]);
    gl.uniform2f(this.uniforms.u_srcResB, this.resB[0], this.resB[1]);
    gl.uniform1i(this.uniforms.u_hasA, this.hasA ? 1 : 0);
    gl.uniform1i(this.uniforms.u_hasB, this.hasB && layerB ? 1 : 0);
    gl.uniform1i(this.uniforms.u_scaleMode, scaleMode === "fit" ? 1 : 0);

    gl.uniform1f(this.uniforms.u_zoomA, layerA.zoom);
    gl.uniform2f(this.uniforms.u_panA, layerA.panX, layerA.panY);
    gl.uniform1f(this.uniforms.u_flipA, layerA.flipH ? -1 : 1);
    gl.uniform1f(this.uniforms.u_rotA, layerA.rotationDeg);
    gl.uniform1i(this.uniforms.u_presetA, presetToIndex(layerA.colorPreset));

    const b = layerB ?? layerA;
    gl.uniform1f(this.uniforms.u_zoomB, b.zoom);
    gl.uniform2f(this.uniforms.u_panB, b.panX, b.panY);
    gl.uniform1f(this.uniforms.u_flipB, b.flipH ? -1 : 1);
    gl.uniform1f(this.uniforms.u_rotB, b.rotationDeg);
    gl.uniform1i(this.uniforms.u_presetB, presetToIndex(b.colorPreset));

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
    const gl = this.gl;
    if (!gl) return;
    for (const tex of [...(this.texA ?? []), ...(this.texB ?? [])]) {
      gl.deleteTexture(tex);
    }
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = null;
  }
}
