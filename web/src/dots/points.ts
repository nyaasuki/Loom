import type { Rgb } from "./palette";

const FLOATS = 7;
const VERTEX = `attribute vec3 a; attribute vec4 c; uniform vec3 u; varying vec4 v; varying float s;
void main() { s = a.z * 2. * u.z + 2.; gl_Position = vec4(a.x / u.x * 2. - 1., 1. - a.y / u.y * 2., 0., 1.); gl_PointSize = s; v = c; }`;
const FRAGMENT = `precision mediump float; varying vec4 v; varying float s;
void main() { float d = length(gl_PointCoord - .5) * s; float k = clamp(s * .5 - d - .5, 0., 1.) * v.a; gl_FragColor = vec4(v.rgb * k, k); }`;

/** Draws round dots on a canvas, with WebGL where there is one and a 2D canvas elsewhere. */
export class Points {
  readonly canvas: HTMLCanvasElement;
  private readonly most: number;
  private readonly buffer: Float32Array;
  private readonly gl: WebGLRenderingContext | null;
  private readonly flat: CanvasRenderingContext2D | null;
  private size: WebGLUniformLocation | null = null;
  private used = 0;
  private width = 0;
  private height = 0;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement, most: number) {
    this.canvas = canvas;
    this.most = most;
    this.buffer = new Float32Array(most * FLOATS);
    this.gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true });
    this.flat = this.gl ? null : canvas.getContext("2d");
    if (this.gl) this.prepare(this.gl);
  }

  private prepare(gl: WebGLRenderingContext) {
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) return;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, this.buffer.byteLength, gl.DYNAMIC_DRAW);
    for (const [name, size, offset] of [
      ["a", 3, 0],
      ["c", 4, 12],
    ] as const) {
      const location = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, FLOATS * 4, offset);
    }
    this.size = gl.getUniformLocation(program, "u");
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  resize(width: number, height: number) {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    if (width === this.width && height === this.height && scale === this.scale) return;
    Object.assign(this, { width, height, scale });
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.gl?.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  put(x: number, y: number, radius: number, color: Rgb, alpha = 1) {
    if (radius < 0.15 || this.used >= this.most || y < -20 || y > this.height + 20) return;
    const at = this.used++ * FLOATS;
    this.buffer[at] = x;
    this.buffer[at + 1] = y;
    this.buffer[at + 2] = radius;
    this.buffer[at + 3] = color[0];
    this.buffer[at + 4] = color[1];
    this.buffer[at + 5] = color[2];
    this.buffer[at + 6] = alpha;
  }

  flush() {
    const { gl, flat, buffer } = this;
    const end = this.used * FLOATS;
    if (gl) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (this.used > 0) {
        gl.uniform3f(this.size, this.width, this.height, this.scale);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, buffer.subarray(0, end));
        gl.drawArrays(gl.POINTS, 0, this.used);
      }
    } else if (flat) {
      flat.setTransform(this.scale, 0, 0, this.scale, 0, 0);
      flat.clearRect(0, 0, this.width, this.height);
      for (let at = 0; at < end; at += FLOATS) {
        const [x = 0, y = 0, radius = 0, red = 0, green = 0, blue = 0, alpha = 1] = buffer.subarray(at, at + FLOATS);
        flat.fillStyle = `rgb(${red * 255} ${green * 255} ${blue * 255} / ${alpha})`;
        flat.beginPath();
        flat.arc(x, y, radius, 0, 7);
        flat.fill();
      }
    }
    this.used = 0;
  }
}
