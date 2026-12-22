import * as THREE from 'three';
import type { Piece } from '../geometry/piece';
import { KINDS, type Kind } from '../geometry/shapes';
import type { SoftBody } from '../physics/SoftBody';
import { FLOOR, type Stick } from '../physics/World';
import { jellyMaterial, planeUniforms, shadowMaterial, type JellyUniforms } from './jellyMaterial';

/** One soft body on the GPU. Geometry is static; only a small lattice texture is updated. */
export class JellyView {
  readonly mesh: THREE.Mesh;
  readonly shadow: THREE.Mesh;
  readonly uniforms: JellyUniforms;
  private readonly tex: THREE.DataTexture;
  constructor(readonly body: SoftBody, area: THREE.IUniform) {
    const p: Piece = body.piece;
    this.tex = new THREE.DataTexture(body.tex as Float32Array<ArrayBuffer>, body.gx, body.gy * body.gz, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3));
    g.setIndex(new THREE.BufferAttribute(p.index, 1));
    this.uniforms = {
      uLat: { value: this.tex }, uO: { value: new THREE.Vector3(...body.lat.o) }, uH: { value: body.lat.h },
      uG: { value: new THREE.Vector2(body.gx, body.gy) }, uPlanes: { value: planeUniforms(p.planes) }, uNP: { value: p.planes.length },
      uTint: { value: new THREE.Vector4() }, uStick: { value: new THREE.Vector3(p.center[0], p.center[1], 0) }, uGlow: { value: 0 },
    };
    this.mesh = new THREE.Mesh(g, jellyMaterial(p.kind, this.uniforms));
    this.shadow = new THREE.Mesh(g, shadowMaterial(this.uniforms, area, FLOOR));
    this.mesh.frustumCulled = this.shadow.frustumCulled = false;
  }
  sync() { this.tex.needsUpdate = true; }
  tint(c: string | null) {
    const v = this.uniforms.uTint.value;
    if (!c) { v.w = 0; return; }
    const n = parseInt(c.slice(1), 16);
    v.set((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 0.92);
  }
  dispose() {
    this.mesh.removeFromParent(); this.shadow.removeFromParent();
    this.mesh.geometry.dispose(); this.tex.dispose();
    (this.mesh.material as THREE.Material).dispose(); (this.shadow.material as THREE.Material).dispose();
  }
}

const SHADOW = 384;

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private readonly shadowScene = new THREE.Scene();
  readonly area = { value: new THREE.Vector3(0, 0, 5) };
  private readonly rt: THREE.WebGLRenderTarget[];
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly floor: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly stick: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly stickShadow: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly views = new Set<JellyView>();
  /** 0..1: how far the skewer has slid in */
  stickShow = 0;
  private lastStick: Stick | null = null;

  static supported() {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ok = !!gl && gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) > 0;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return ok;
    } catch { return false; }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.gl.setClearColor(0, 0);
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders write display colour themselves
    this.rt = [0, 1].map(() => new THREE.WebGLRenderTarget(SHADOW, SHADOW, { depthBuffer: false }));
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: { uT: { value: null }, uD: { value: new THREE.Vector2() } },
      vertexShader: 'out vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `precision highp float;in vec2 u;uniform sampler2D uT;uniform vec2 uD;out vec4 f;
        void main(){vec4 s=vec4(0.);float w=0.;for(int i=-8;i<=8;i++){float g=exp(-float(i*i)/28.);s+=texture(uT,u+uD*float(i))*g;w+=g;}f=s/w;}`,
    }));
    this.quadScene.add(this.quad);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false,
      uniforms: { uT: { value: this.rt[0].texture }, uArea: this.area },
      vertexShader: `out vec2 u;uniform vec3 uArea;void main(){u=position.xy*.5+.5;vec3 p=vec3(position.x*uArea.z+uArea.x,${FLOOR.toFixed(3)},position.y*uArea.z+uArea.y);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `precision highp float;in vec2 u;uniform sampler2D uT;out vec4 f;
        void main(){float a=texture(uT,u).r;vec2 e=smoothstep(0.,.12,u)*smoothstep(0.,.12,1.-u);float d=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))-.5;
        f=vec4(.30,.215,.13,clamp(a*.62*e.x*e.y+d/255.,0.,1.));}`,
      side: THREE.DoubleSide,
    }));
    this.floor.frustumCulled = false; this.floor.renderOrder = -1;
    this.scene.add(this.floor);

    // skewer: unit length along z, pointed at the front
    const sv = (out: string) => `uniform vec3 uA,uB,uArea;uniform float uLen;out vec3 vN;out vec3 vL;
      void main(){float t=position.z+.5;vec3 c=mix(uA,uB,t);float r=.047*mix(1.,.12,smoothstep(uLen-.34,uLen,t*uLen));vec3 p=c+vec3(position.xy*r,0.);vN=normal;vL=vec3(position.xy,t*uLen);${out}}`;
    const su = { uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() }, uLen: { value: 1 }, uFade: { value: 0 }, uArea: this.area };
    const long = new THREE.CylinderGeometry(1, 1, 1, 20, 60); long.rotateX(Math.PI / 2);
    this.stick = new THREE.Mesh(long, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: su, transparent: true,
      vertexShader: sv('gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);'),
      fragmentShader: `precision highp float;in vec3 vN;in vec3 vL;uniform float uFade;out vec4 f;
        void main(){vec3 n=normalize(vN);float g=.5+.5*sin(atan(vL.y,vL.x)*9.+sin(vL.z*2.3)*1.2);
        float l=.62+.42*max(dot(n,normalize(vec3(-.45,.8,.5))),0.);f=vec4(mix(vec3(.80,.62,.40),vec3(.87,.71,.49),g)*l,uFade);}`,
    }));
    this.stickShadow = new THREE.Mesh(long, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: su, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: sv('gl_Position=vec4((p.xz-uArea.xy)/uArea.z,0.,1.);'),
      fragmentShader: 'precision highp float;uniform float uFade;out vec4 f;void main(){f=vec4(.22*uFade);}',
    }));
    this.stick.frustumCulled = this.stickShadow.frustumCulled = false;
    this.stick.visible = this.stickShadow.visible = false;
    this.scene.add(this.stick); this.shadowScene.add(this.stickShadow);
  }

  add(body: SoftBody) {
    const v = new JellyView(body, this.area);
    this.views.add(v); this.scene.add(v.mesh); this.shadowScene.add(v.shadow);
    return v;
  }
  remove(v: JellyView) { this.views.delete(v); v.dispose(); }

  /** build every fruit's shader up front so adding one never hitches */
  async warm(make: (k: Kind) => SoftBody, camera: THREE.Camera) {
    for (const k of KINDS) {
      const v = new JellyView(make(k), this.area), s = new THREE.Scene();
      s.add(v.mesh);
      try { await this.gl.compileAsync(s, camera); } catch { /* compiled on first use instead */ }
      this.warmed.push(v);
    }
  }
  private warmed: JellyView[] = []; // keeps programs referenced

  setStick(s: Stick | null, dt: number) {
    if (s) this.lastStick = s;
    const goal = s ? 1 : 0;
    this.stickShow += (goal - this.stickShow) * (1 - Math.exp(-7 * dt));
    if (Math.abs(goal - this.stickShow) < 0.004) this.stickShow = goal;
    const on = this.stickShow > 0 && !!this.lastStick;
    this.stick.visible = this.stickShadow.visible = on;
    for (const v of this.views) v.uniforms.uStick.value.z = s ? s.grip * this.stickShow : 0;
    if (!on) return false;
    const { a, b } = this.lastStick!, u = this.stick.material.uniforms, len = b[2] - a[2], off = (1 - this.stickShow) * len * 0.7;
    u.uA.value.set(a[0], a[1], a[2] - off); u.uB.value.set(b[0], b[1], b[2] - off);
    u.uLen.value = len; u.uFade.value = Math.min(1, this.stickShow * 1.4);
    return this.stickShow !== goal;
  }

  resize(w: number, h: number, dpr: number) {
    this.gl.setPixelRatio(dpr);
    this.gl.setSize(w, h, false);
  }

  render(camera: THREE.Camera) {
    const gl = this.gl;
    // contact shadow
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const v of this.views) { const b = v.body.box; x0 = Math.min(x0, b[0]); x1 = Math.max(x1, b[3]); z0 = Math.min(z0, b[2]); z1 = Math.max(z1, b[5]); }
    if (x1 < x0) { x0 = z0 = -1; x1 = z1 = 1; }
    const half = Math.ceil((Math.max(x1 - x0, z1 - z0) / 2 + 1.5) * 2) / 2;
    this.area.value.set(Math.round((x0 + x1) * 4) / 8, Math.round((z0 + z1) * 4) / 8, half);
    gl.setRenderTarget(this.rt[0]); gl.clear(); gl.render(this.shadowScene, camera);
    const q = this.quad.material.uniforms, px = 0.021 / half;
    for (const r of [1, 2.2]) for (const d of [0, 1]) {
      q.uT.value = this.rt[d].texture; q.uD.value.set(d ? 0 : px * r, d ? px * r : 0);
      gl.setRenderTarget(this.rt[1 - d]); gl.render(this.quadScene, this.quadCam);
    }
    gl.setRenderTarget(null);
    gl.render(this.scene, camera);
  }
}
