/**
 * Every object is defined once as a solid: a signed distance function (JS, used for
 * meshing and physics) and the matching GLSL distance + interior "medium" functions,
 * used by the renderer to colour ANY point inside the solid. Because colour is a
 * function of rest-space position, a new cut face automatically shows the right interior.
 */
export type Kind = 'bear' | 'pear' | 'cucumber' | 'melon' | 'orange';

export interface Shape {
  kind: Kind;
  label: string;
  min: [number, number, number];
  max: [number, number, number];
  /** lattice cell size of the soft body */
  cell: number;
  sdf(x: number, y: number, z: number): number;
  /** GLSL: float shapeSdf(vec3 p); vec4 medium(vec3 p) -> sRGB colour, density; float tintable */
  glsl: string;
}

const { min, max, abs, hypot, cos, sin, atan2, exp } = Math;
const smin = (a: number, b: number, k: number) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
/** rounded extrusion of a 2D distance along z */
const slab = (d: number, z: number, half: number, r: number) => {
  const wx = d + r, wy = abs(z) - half + r;
  return min(max(wx, wy), 0) + hypot(max(wx, 0), max(wy, 0)) - r;
};
const capsule = (x: number, y: number, z: number, ax: number, ay: number, bx: number, by: number, r: number) => {
  const dx = bx - ax, dy = by - ay;
  const t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return hypot(x - ax - dx * t, y - ay - dy * t, z) - r;
};
const ell = (x: number, y: number, z: number, a: number, b: number, c: number) => {
  const k0 = hypot(x / a, y / b, z / c);
  const k1 = hypot(x / (a * a), y / (b * b), z / (c * c));
  return k1 < 1e-6 ? -min(a, b, c) : (k0 * (k0 - 1)) / k1;
};

const pear2 = (x: number, y: number) => {
  const base = hypot(x, y + 0.55) - 1.08;
  const top = hypot(x - 0.05, y - 0.86) - 0.5;
  const d = smin(base, top, 0.62);
  return smax(d, 0.1 - hypot(x + 0.02, y + 1.7), 0.14);
};
const PIE = 0.62; // half angle of the watermelon wedge
const pieS = sin(PIE), pieC = cos(PIE);
const melon2 = (x0: number, y0: number) => {
  // wedge with its tip up; radius measured from the tip
  const r = 2.0, rd = 0.12;
  const x = abs(x0), y = -(y0 - 0.92);
  const l = hypot(x, y) - r;
  const t = max(0, min(r, x * pieS + y * pieC));
  const m = hypot(x - pieS * t, y - pieC * t);
  return max(l, m * Math.sign(pieC * x - pieS * y)) - rd;
};

const COMMON = /* glsl */ `
float smin_(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float slab(float d,float z,float h,float r){vec2 w=vec2(d+r,abs(z)-h+r);return min(max(w.x,w.y),0.)+length(max(w,0.))-r;}
float ell(vec3 p,vec3 r){float k0=length(p/r),k1=length(p/(r*r));return k0*(k0-1.)/max(k1,1e-4);}
float hash3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float noise(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);}
/* seed: rounded drop, pointed toward +y */
float seed(vec3 p,vec3 r){p.xz*=1.+.55*smoothstep(-r.y,r.y,p.y)*1.4;return ell(p,r);}
vec2 rot(vec2 p,float a){float c=cos(a),s=sin(a);return vec2(c*p.x-s*p.y,s*p.x+c*p.y);}
`;

const pear: Shape = {
  kind: 'pear', label: 'Pear slice',
  min: [-1.14, -1.66, -0.45], max: [1.14, 1.86, 0.45], cell: 0.29,
  sdf(x, y, z) {
    const dish = 0.05 * exp(-(x * x * 7 + (y + 0.5) * (y + 0.5) * 4));
    const body = slab(pear2(x, y), z, 0.43 - dish, 0.2);
    return smin(body, capsule(x, y, z, 0.06, 1.2, 0.2, 1.74, 0.08), 0.1);
  },
  glsl: COMMON + /* glsl */ `
float pear2(vec2 p){
  float d=smin_(length(p-vec2(0.,-.55))-1.08,length(p-vec2(.05,.86))-.5,.62);
  return -smin_(-d,-(.1-length(p-vec2(-.02,-1.7))),.14);}
float stem(vec3 p){vec2 a=vec2(.06,1.2),b=vec2(.2,1.74);float t=clamp(dot(p.xy-a,b-a)/dot(b-a,b-a),0.,1.);return length(vec3(p.xy-mix(a,b,t),p.z))-.08;}
float shapeSdf(vec3 p){return smin_(slab(pear2(p.xy),p.z,.43,.2),stem(p),.1);}
vec4 medium(vec3 p){
  tintable=1.;
  float d=pear2(p.xy);
  float n=noise(p*9.),f=noise(vec3(p.xy*24.,p.z*10.));
  vec3 col=mix(vec3(.985,.965,.80),vec3(.90,.935,.60),smoothstep(-.5,-.08,d));
  col*=.965+.05*n; float den=2.6+f*.9;
  /* core: a pale heart outlined by a fine vascular line */
  vec2 q=p.xy-vec2(0.,-.52); q.x*=1.+.28*smoothstep(-.2,.6,q.y);
  float e=length(q*vec2(1./.5,1./.62));
  col=mix(col,vec3(.955,.915,.70),smoothstep(1.02,.9,e)*.8);
  float line=smoothstep(.055,.0,abs(e-1.))*(.55+.45*n);
  float fib=smoothstep(.03,.0,abs(p.x-.035*smoothstep(-.4,1.2,p.y)))*step(.1,p.y)*smoothstep(1.35,.9,p.y)
           +smoothstep(.03,.0,abs(p.x))*smoothstep(-1.1,-1.2,p.y);
  col=mix(col,vec3(.62,.62,.26),clamp(line*.85+fib*.55,0.,1.)); den+=line*9.+fib*3.;
  /* locules and seeds, one pair near each face */
  vec3 s=vec3(abs(p.x)-.185,p.y+.56,abs(p.z)-.25); s.xy=rot(s.xy,-.3);
  float loc=ell(s,vec3(.135,.29,.24));
  col=mix(col,vec3(.80,.76,.45),smoothstep(.03,-.03,loc)*.85);
  float sd=seed(s-vec3(0.,-.03,.03),vec3(.092,.205,.25));
  /* skin */
  float sk=smoothstep(-.085,-.045,d);
  vec3 skin=mix(vec3(.45,.64,.13),vec3(.60,.74,.20),noise(p*3.+4.));
  skin=mix(skin,vec3(.78,.84,.42),smoothstep(.76,.84,noise(p*17.))*.6);
  col=mix(col,skin,sk); den=mix(den,5.5,sk);
  if(sd<0.){col=mix(vec3(.13,.05,.015),vec3(.30,.13,.05),smoothstep(-.045,.0,sd)*.8);den=140.;tintable=0.;}
  float st=max(stem(p),1.28-p.y);
  if(st<.03&&d>-.1){col=mix(vec3(.36,.25,.12),vec3(.52,.40,.2),n);den=30.;tintable=0.;}
  return vec4(col,den);}
`,
};

const cucumber: Shape = {
  kind: 'cucumber', label: 'Cucumber slice',
  min: [-0.68, -0.68, -0.26], max: [0.68, 0.68, 0.26], cell: 0.17,
  sdf(x, y, z) {
    const a = atan2(y, x);
    return slab(hypot(x, y) - 0.655 - 0.004 * cos(a * 9), z, 0.24, 0.1);
  },
  glsl: COMMON + /* glsl */ `
float cuke2(vec2 p){return length(p)-0.655-.004*cos(atan(p.y,p.x)*9.);}
float shapeSdf(vec3 p){return slab(cuke2(p.xy),p.z,.24,.1);}
vec4 medium(vec3 p){
  tintable=1.;
  float d=cuke2(p.xy),r=length(p.xy),a=atan(p.y,p.x),n=noise(p*16.);
  vec3 col=mix(vec3(.86,.93,.68),vec3(.72,.86,.48),smoothstep(.36,.6,r));
  float den=3.2+n;
  /* three seed chambers */
  float lobe=.385+.045*cos(a*3.);
  float inn=smoothstep(lobe+.02,lobe-.03,r);
  col=mix(col,vec3(.80,.90,.56),inn); den=mix(den,2.3,inn);
  float y=smoothstep(.022,.0,abs(sin(a*1.5+.0))*r*.6)*smoothstep(.4,.3,r);
  float ring=smoothstep(.02,.0,abs(r-lobe));
  col=mix(col,vec3(.93,.96,.80),max(y*.9,ring*.7)); den+=3.*max(y,ring);
  /* seeds: pointed toward the centre, paired inside the chambers */
  float k=TAU/15.,id=floor(a/k+.5),b=a-id*k;
  float rr=.275+.03*sin(id*2.4);
  vec3 s=vec3(sin(b)*r,rr-cos(b)*r,abs(p.z)-.13);
  float sd=seed(s,vec3(.036,.088,.1));
  if(sd<.012){col=mix(vec3(.96,.95,.78),vec3(.62,.74,.36),smoothstep(-.006,.012,sd));den=16.;}
  float sk=smoothstep(-.05,-.028,d);
  vec3 skin=mix(vec3(.13,.32,.10),vec3(.27,.48,.15),smoothstep(.35,.7,noise(vec3(cos(a),sin(a),0.)*7.)));
  col=mix(col,vec3(.52,.74,.28),smoothstep(-.1,-.05,d)*.8);
  col=mix(col,skin,sk);den=mix(den,9.,sk);
  return vec4(col,den);}
`,
};

const orange: Shape = {
  kind: 'orange', label: 'Orange slice',
  min: [-1.09, -1.09, -0.34], max: [1.09, 1.09, 0.34], cell: 0.24,
  sdf(x, y, z) {
    return slab(hypot(x, y) - 1.06, z, 0.31, 0.14);
  },
  glsl: COMMON + /* glsl */ `
float shapeSdf(vec3 p){return slab(length(p.xy)-1.06,p.z,.31,.14);}
vec4 medium(vec3 p){
  tintable=1.;
  float r=length(p.xy),d=r-1.06,a=atan(p.y,p.x);
  const float N=10.; float k=TAU/N,id=floor(a/k),b=(fract(a/k)-.5)*k;
  float h=fract(sin(id*12.99)*43758.5);
  /* distance to the rounded segment outline */
  float side=r*sin(k*.5-abs(b));
  float corner=smin_(side-.022,.865-r,.16);
  float in_=smoothstep(.0,.022,min(corner,r-.13));
  /* juice vesicles: streaks that fan out from the centre */
  float v=noise(vec3(a*13.,r*5.5+h*9.,p.z*7.+h*4.)),v2=noise(vec3(a*30.,r*10.,p.z*10.));
  vec3 pulp=mix(vec3(.97,.50,.05),vec3(1.,.72,.20),smoothstep(.25,.8,v*.65+v2*.35));
  pulp=mix(pulp,vec3(.93,.43,.03),smoothstep(.35,.9,r)*.3);
  vec3 pith=vec3(.99,.90,.70);
  vec3 col=mix(pith,pulp,in_); float den=mix(7.,2.3+2.2*v,in_);
  float sk=smoothstep(-.095,-.06,d);
  vec3 skin=mix(vec3(.95,.47,.03),vec3(1.,.60,.10),noise(p*22.));
  col=mix(col,skin,sk);den=mix(den,8.,sk);
  /* a few pips by the core */
  float pick=step(.62,h);
  vec3 s=vec3(sin(b)*r,(.3-cos(b)*r),abs(p.z)-.22);
  float sd=seed(s,vec3(.045,.1,.16));
  if(pick>.5&&sd<0.){col=mix(vec3(.93,.84,.58),vec3(.80,.62,.32),smoothstep(-.03,0.,sd));den=30.;tintable=0.;}
  return vec4(col,den);}
`,
};

const melon: Shape = {
  kind: 'melon', label: 'Watermelon slice',
  min: [-1.36, -1.22, -0.4], max: [1.36, 1.14, 0.4], cell: 0.27,
  sdf(x, y, z) {
    return slab(melon2(x, y), z, 0.37, 0.15);
  },
  glsl: COMMON + /* glsl */ `
float melon2(vec2 p){
  const vec2 c=vec2(${pieS.toFixed(6)},${pieC.toFixed(6)});
  p=vec2(abs(p.x),.92-p.y);
  float l=length(p)-2.,m=length(p-c*clamp(dot(p,c),0.,2.));
  return max(l,m*sign(c.y*p.x-c.x*p.y))-.12;}
float shapeSdf(vec3 p){return slab(melon2(p.xy),p.z,.37,.15);}
vec4 medium(vec3 p){
  tintable=1.;
  vec2 q=vec2(p.x,.92-p.y); float r=length(q),a=atan(q.x,q.y),n=noise(p*11.),n2=noise(p*30.);
  vec3 col=mix(vec3(.93,.23,.24),vec3(.97,.36,.33),n*.7+n2*.3);
  col=mix(col,vec3(.98,.50,.44),smoothstep(1.45,1.78,r)*.75);
  float den=2.5+1.4*n;
  float w=smoothstep(1.76,1.83,r+.02*n);
  col=mix(col,vec3(.95,.96,.80),w);den=mix(den,5.,w);
  col=mix(col,vec3(.68,.83,.42),smoothstep(1.86,2.,r));
  float sk=smoothstep(2.0,2.03,r);
  float stripe=smoothstep(.42,.62,noise(vec3(a*13.,r*2.,p.z*2.5))+.18*sin(a*22.));
  col=mix(col,mix(vec3(.33,.55,.17),vec3(.09,.27,.09),stripe),sk);den=mix(den,10.,sk);
  /* two staggered rows of seeds */
  float sd=1e3;
  for(int i=0;i<2;i++){
    float R=i==0?1.42:.98, k=i==0?.27:.36, o=i==0?0.:.5;
    float id=floor(a/k+.5+o)-o, b=a-id*k;
    if(abs(id*k)<(i==0?.56:.4)) sd=min(sd,seed(vec3(sin(b)*r,(R+.05*sin(id*5.+float(i)))-cos(b)*r,abs(p.z)-.3),vec3(.062,.115,.2)));
  }
  if(sd<0.){col=mix(vec3(.10,.055,.045),vec3(.26,.14,.09),smoothstep(-.03,0.,sd));den=80.;tintable=0.;}
  return vec4(col,den);}
`,
};

const bear: Shape = {
  kind: 'bear', label: 'Gummy bear',
  min: [-0.86, -1.26, -0.6], max: [0.86, 1.32, 0.72], cell: 0.24,
  sdf(x0, y, z) {
    const x = abs(x0);
    let d = ell(x, y + 0.32, z, 0.62, 0.72, 0.5);
    d = smin(d, ell(x, y - 0.62, z - 0.02, 0.52, 0.48, 0.44), 0.14);
    d = smin(d, ell(x - 0.4, y - 1.04, z + 0.02, 0.2, 0.21, 0.15), 0.08);
    d = smax(d, -ell(x - 0.41, y - 1.06, z - 0.17, 0.1, 0.11, 0.09), 0.06);
    d = smin(d, ell(x, y - 0.5, z - 0.42, 0.23, 0.17, 0.17), 0.09);
    // arms folded on the belly, legs forward
    d = smin(d, ell(x - 0.52, y + 0.14, z - 0.28, 0.21, 0.27, 0.25), 0.09);
    d = smin(d, ell(x - 0.4, y + 0.92, z - 0.25, 0.27, 0.27, 0.36), 0.09);
    d = smin(d, ell(x, y - 0.575, z - 0.585, 0.075, 0.055, 0.05), 0.03);
    d = smax(d, -ell(x - 0.19, y - 0.72, z - 0.45, 0.055, 0.065, 0.09), 0.05);
    return d;
  },
  glsl: COMMON + /* glsl */ `
float shapeSdf(vec3 p){
  p.x=abs(p.x);
  float d=ell(p-vec3(0.,-.32,0.),vec3(.62,.72,.5));
  d=smin_(d,ell(p-vec3(0.,.62,.02),vec3(.52,.48,.44)),.14);
  d=smin_(d,ell(p-vec3(.4,1.04,-.02),vec3(.2,.21,.15)),.08);
  d=smin_(d,ell(p-vec3(0.,.5,.42),vec3(.23,.17,.17)),.09);
  d=smin_(d,ell(p-vec3(.52,-.14,.28),vec3(.21,.27,.25)),.09);
  return smin_(d,ell(p-vec3(.4,-.92,.25),vec3(.27,.27,.36)),.09);}
vec4 medium(vec3 p){
  tintable=1.;
  float n=noise(p*3.);
  vec3 col=mix(vec3(.90,.16,.17),vec3(.96,.28,.22),n);
  /* sparse trapped air bubbles */
  vec3 c=floor(p*4.),f=fract(p*4.)-.5; float h=hash3(c+3.);
  float b=length(f-(vec3(hash3(c+7.),hash3(c+11.),h)-.5)*.6)-.09*h;
  float den=1.55;
  if(h>.72&&b<0.){col=vec3(1.,.72,.62);den=5.;}
  return vec4(col,den);}
`,
};

export const SHAPES: Record<Kind, Shape> = { bear, pear, cucumber, melon, orange };
export const KINDS: Kind[] = ['bear', 'pear', 'cucumber', 'melon', 'orange'];
