/**
 * Minimal WebGL2 textured triangle-mesh renderer for the desktop longcat scrollbar.
 * Independently implemented under this repository's MIT License; single-mesh rendering
 * approach inspired by Hajimi0721owo/HachiPet (MIT-licensed `web/gl.js`).
 *
 * Returns `null` when WebGL2 is unavailable or pipeline setup fails so the host cleanly
 * falls back to the browser's native scrollbar.
 */

import type { LongcatMesh, LongcatPose, MeshGrid } from "./longcatScrollbarMath";

export interface LongcatRenderer {
  setImage(pose: LongcatPose, image: HTMLImageElement): void;
  render(cssWidth: number, cssHeight: number, dpr: number, pose: LongcatPose, mesh: LongcatMesh): void;
  clear(): void;
  dispose(): void;
}

export interface LongcatRendererOptions {
  onContextChange?: (available: boolean) => void;
}

const VERTEX_SHADER_SOURCE = `#version 300 es
in vec2 p;
in vec2 t;
uniform vec2 view;
out vec2 uv;
void main() {
  uv = t;
  vec2 q = p / view * 2.0 - 1.0;
  gl_Position = vec4(q.x, -q.y, 0.0, 1.0);
}`;

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision mediump float;
in vec2 uv;
uniform sampler2D s;
out vec4 o;
void main() {
  o = texture(s, uv, -0.35);
}`;

function countMeshFloats(mesh: LongcatMesh): number {
  const gridFloats = (grid: MeshGrid) => {
    const firstRow = grid[0];
    if (grid.length < 2 || !firstRow || firstRow.length < 2) return 0;
    return (grid.length - 1) * (firstRow.length - 1) * 24;
  };
  return gridFloats(mesh.upper) + (mesh.mid ? gridFloats(mesh.mid) : 0) + (mesh.lower ? gridFloats(mesh.lower) : 0);
}

function appendGridTriangles(out: Float32Array, offset: number, grid: MeshGrid): number {
  let k = offset;
  const pushVertex = (v: readonly [number, number, number, number]) => {
    out[k++] = v[0];
    out[k++] = v[1];
    out[k++] = v[2];
    out[k++] = v[3];
  };
  for (let i = 0; i + 1 < grid.length; i++) {
    const rowA = grid[i];
    const rowB = grid[i + 1];
    if (!rowA || !rowB) continue;
    const cols = Math.min(rowA.length, rowB.length) - 1;
    for (let j = 0; j < cols; j++) {
      const a0 = rowA[j];
      const a1 = rowA[j + 1];
      const b0 = rowB[j];
      const b1 = rowB[j + 1];
      if (!a0 || !a1 || !b0 || !b1) continue;
      pushVertex(a0);
      pushVertex(a1);
      pushVertex(b0);
      pushVertex(b0);
      pushVertex(a1);
      pushVertex(b1);
    }
  }
  return k;
}

function createShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createLongcatRenderer(
  canvas: HTMLCanvasElement,
  options?: LongcatRendererOptions,
): LongcatRenderer | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
  });
  if (!gl || gl.isContextLost()) return null;

  let program: WebGLProgram | null = null;
  let buffer: WebGLBuffer | null = null;
  let viewLoc: WebGLUniformLocation | null = null;
  const textures: Record<LongcatPose, WebGLTexture | null> = { sit: null, noodle: null };
  const images: Record<LongcatPose, HTMLImageElement | null> = { sit: null, noodle: null };
  let contextLost = false;
  let vertexBuf = new Float32Array(0);
  let lastWidth = -1;
  let lastHeight = -1;
  let lastDpr = -1;

  const uploadTexture = (pose: LongcatPose, img: HTMLImageElement) => {
    if (contextLost) return;
    let texture = textures[pose];
    if (!texture) {
      texture = gl.createTexture();
      textures[pose] = texture;
    }
    if (!texture) return;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };

  const initPipeline = (): boolean => {
    const vs = createShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
    const fs = createShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return false;
    }

    const nextProgram = gl.createProgram();
    if (!nextProgram) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return false;
    }

    gl.attachShader(nextProgram, vs);
    gl.attachShader(nextProgram, fs);
    gl.linkProgram(nextProgram);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
      gl.deleteProgram(nextProgram);
      return false;
    }

    const nextBuffer = gl.createBuffer();
    if (!nextBuffer) {
      gl.deleteProgram(nextProgram);
      return false;
    }

    const posLoc = gl.getAttribLocation(nextProgram, "p");
    const uvLoc = gl.getAttribLocation(nextProgram, "t");
    if (posLoc < 0 || uvLoc < 0) {
      gl.deleteBuffer(nextBuffer);
      gl.deleteProgram(nextProgram);
      return false;
    }

    program = nextProgram;
    buffer = nextBuffer;
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook.
    gl.useProgram(program);
    viewLoc = gl.getUniformLocation(program, "view");
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (images.sit) uploadTexture("sit", images.sit);
    if (images.noodle) uploadTexture("noodle", images.noodle);
    return true;
  };

  if (!initPipeline()) return null;

  const ensureSize = (cssWidth: number, cssHeight: number, dpr: number) => {
    const pixelW = Math.max(1, Math.round(cssWidth * dpr));
    const pixelH = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH || lastDpr !== dpr) {
      canvas.width = pixelW;
      canvas.height = pixelH;
      lastDpr = dpr;
    }
    if (lastWidth !== cssWidth || lastHeight !== cssHeight) {
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      lastWidth = cssWidth;
      lastHeight = cssHeight;
    }
    gl.viewport(0, 0, pixelW, pixelH);
  };

  const onContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    textures.sit = null;
    textures.noodle = null;
    buffer = null;
    program = null;
    options?.onContextChange?.(false);
  };

  const onContextRestored = () => {
    if (initPipeline()) {
      contextLost = false;
      if (images.sit) uploadTexture("sit", images.sit);
      if (images.noodle) uploadTexture("noodle", images.noodle);
      options?.onContextChange?.(true);
    } else {
      contextLost = true;
      options?.onContextChange?.(false);
    }
  };

  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  return {
    setImage(pose: LongcatPose, nextImage: HTMLImageElement) {
      images[pose] = nextImage;
      uploadTexture(pose, nextImage);
    },
    render(cssWidth: number, cssHeight: number, dpr: number, pose: LongcatPose, mesh: LongcatMesh) {
      const texture = textures[pose];
      if (contextLost || !program || !buffer || !texture || cssWidth <= 0 || cssHeight <= 0) return;
      ensureSize(cssWidth, cssHeight, dpr);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2 API method, not a React hook.
      gl.useProgram(program);
      gl.uniform2f(viewLoc, cssWidth, cssHeight);
      gl.bindTexture(gl.TEXTURE_2D, texture);

      const needed = countMeshFloats(mesh);
      if (vertexBuf.length < needed) {
        vertexBuf = new Float32Array(needed);
      }

      let offset = 0;
      offset = appendGridTriangles(vertexBuf, offset, mesh.upper);
      if (mesh.mid) offset = appendGridTriangles(vertexBuf, offset, mesh.mid);
      if (mesh.lower) offset = appendGridTriangles(vertexBuf, offset, mesh.lower);

      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, vertexBuf.subarray(0, offset), gl.STREAM_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, offset / 4);
    },
    clear() {
      if (contextLost) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (!contextLost) {
        if (textures.sit) gl.deleteTexture(textures.sit);
        if (textures.noodle) gl.deleteTexture(textures.noodle);
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
      }
      textures.sit = null;
      textures.noodle = null;
      buffer = null;
      program = null;
      images.sit = null;
      images.noodle = null;
    },
  };
}
