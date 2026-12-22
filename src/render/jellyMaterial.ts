import * as THREE from 'three';
import { SHAPES, type Kind } from '../geometry/shapes';
import type { Plane } from '../geometry/piece';

export const MAX_PLANES = 8;

/** Deforms the surface on the GPU: quadratic B-spline of the soft body's lattice. */
const DEFORM = /* glsl */ `
#define TAU 6.2831853
precision highp float; precision highp sampler2D;
uniform sampler2D uLat; uniform vec3 uO; uniform float uH; uniform ivec2 uG;
void deform(vec3 X,out vec3 P,out mat3 F){
  vec3 u=(X-uO)/uH+1.; vec3 c=floor(u+.5),f=u-c; ivec3 i=ivec3(c);
  vec3 w[3],d[3];
  w[0]=.5*(.5-f)*(.5-f); w[1]=.75-f*f; w[2]=.5*(.5+f)*(.5+f);
  d[0]=f-.5; d[1]=-2.*f; d[2]=f+.5;
  P=vec3(0.);F=mat3(0.);
  for(int z=0;z<3;z++)for(int y=0;y<3;y++)for(int x=0;x<3;x++){
    vec3 q=texelFetch(uLat,ivec2(i.x+x-1,i.y+y-1+uG.y*(i.z+z-1)),0).xyz;
    P+=q*(w[x].x*w[y].y*w[z].z);
    F[0]+=q*(d[x].x*w[y].y*w[z].z); F[1]+=q*(w[x].x*d[y].y*w[z].z); F[2]+=q*(w[x].x*w[y].y*d[z].z);
  }
  F/=uH;
}`;

const VERT = DEFORM + /* glsl */ `
out vec3 vRest,vRestN,vP,vN,vDir;
void main(){
  vec3 P;mat3 F;deform(position,P,F);
  vRest=position;vRestN=normal;vP=P;
  vN=mat3(cross(F[1],F[2]),cross(F[2],F[0]),cross(F[0],F[1]))*normal;
  vDir=inverse(F)*(P-cameraPosition);
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`;

const FRAG = (kind: Kind) => /* glsl */ `
precision highp float;
#define TAU 6.2831853
in vec3 vRest,vRestN,vP,vN,vDir; out vec4 frag;
uniform vec4 uPlanes[${MAX_PLANES}]; uniform int uNP; uniform vec4 uTint; uniform vec3 uStick; uniform float uGlow;
float tintable;
${SHAPES[kind].glsl}
float solid(vec3 p){float d=shapeSdf(p);for(int i=0;i<uNP;i++)d=max(d,dot(uPlanes[i].xyz,p)-uPlanes[i].w);return d;}
vec3 lin(vec3 c){return c*c*(.3+.7*c);} // close to sRGB decode
vec4 matter(vec3 p){
  vec4 m=medium(p);
  if(tintable>.5&&uTint.a>0.){float l=dot(m.rgb,vec3(.3,.55,.15));m.rgb=mix(m.rgb,clamp(uTint.rgb*(.30+.88*l)+.22*l*l,0.,1.),uTint.a);}
  if(uStick.z>.01&&length(p.xy-uStick.xy)<.05){m=vec4(.72,.53,.31,50.*uStick.z);}
  return m;}
/* studio: one rectangular softbox seen in reflection */
float soft(vec3 r,vec3 c,vec3 x,vec3 y,vec2 s,float e){
  float d=dot(r,c);if(d<=0.)return 0.;vec2 q=abs(vec2(dot(r,x),dot(r,y))/d)-s;
  return smoothstep(e,-e,max(q.x,q.y));}
void main(){
  vec3 N=normalize(vN),V=normalize(cameraPosition-vP);
  if(dot(N,V)<0.)N=normalize(N-1.02*dot(N,V)*V);
  /* march a short refracted path through the solid, in rest space */
  vec3 rn=normalize(vRestN),rd=normalize(vDir);
  rd=normalize(refract(rd,dot(rn,rd)<0.?rn:-rn,1./1.36)+rd*1e-3);
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float T=1.,t=.012,depth=0.; vec3 acc=vec3(0.),avg=vec3(0.);
  float step_=.034;
  for(int i=0;i<20;i++){
    vec3 p=vRest+rd*t;
    if(i>0&&solid(p)>0.)break;
    vec4 m=matter(p); vec3 c=lin(m.rgb);
    float ds=i==0?.05:step_, a=1.-exp(-m.a*ds);
    acc+=T*a*c*exp(-t*.42); avg+=c; depth+=1.; T*=1.-a;
    if(T<.02)break;
    t+=step_*(i==0?(.55+.45*j):1.); step_*=1.07;
  }
  avg/=depth;
  bool thin=solid(vRest+rd*t)>0.;
  /* what is left of the path sees the bright studio through tinted jelly */
  vec3 body=acc+T*avg*(thin?1.12:.72);
  vec3 K=normalize(vec3(-.45,.78,.62));
  float wrap=clamp((dot(N,K)+.55)/1.55,0.,1.),back=clamp(dot(N,normalize(vec3(.7,.25,-.6)))*.5+.5,0.,1.);
  vec3 lit=vec3(.50,.485,.47)+vec3(.60,.585,.55)*wrap*wrap+vec3(.12,.115,.12)*back;
  lit*=mix(.80,1.,smoothstep(-1.,.4,N.y));
  float fr=pow(1.-clamp(dot(N,V),0.,1.),4.);
  vec3 col=body*lit*1.12;
  col+=avg*fr*.35; // light scattered out at grazing angles
  /* glossy wet surface */
  vec3 R=reflect(-V,N);
  float key=soft(R,normalize(vec3(-.55,.62,.62)),normalize(vec3(.75,0.,.66)),normalize(vec3(-.4,.78,-.46)),vec2(.34,.24),.05);
  float strip=soft(R,normalize(vec3(.92,.18,.35)),vec3(-.35,0.,.92),vec3(0.,1.,0.),vec2(.09,.75),.05);
  float top=soft(R,vec3(0.,1.,0.),vec3(1.,0.,0.),vec3(0.,0.,1.),vec2(.9,.5),.35);
  float rear=soft(R,normalize(vec3(.3,.45,-.85)),normalize(vec3(.94,0.,.33)),vec3(0.,1.,0.),vec2(.5,.35),.12);
  float F0=.045+.75*fr;
  vec3 H=normalize(K+V); float glint=pow(max(dot(N,H),0.),90.);
  col+=vec3(1.,.985,.95)*((key*.95+strip*.7+rear*.5)*(.16+F0)+top*F0*.55+glint*.28);
  col=mix(col,vec3(.93,.915,.89),fr*.22);
  col+=uGlow*avg*.10;
  col=1.-exp(-col*1.75); col=mix(col,col*col*(3.-2.*col),.32);
  frag=vec4(pow(col,vec3(1./2.2)),1.);
}`;

export interface JellyUniforms { uLat: { value: THREE.DataTexture }; uTint: { value: THREE.Vector4 }; uStick: { value: THREE.Vector3 }; uGlow: { value: number }; [k: string]: THREE.IUniform }

export function jellyMaterial(kind: Kind, uniforms: JellyUniforms) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms, vertexShader: VERT, fragmentShader: FRAG(kind) });
}

export function planeUniforms(planes: Plane[]) {
  return Array.from({ length: MAX_PLANES }, (_, i) => {
    const p = planes[i];
    return p ? new THREE.Vector4(p.n[0], p.n[1], p.n[2], p.d) : new THREE.Vector4();
  });
}

/** Writes "how close to the floor" from above; the maximum is kept, then blurred. */
export function shadowMaterial(uniforms: JellyUniforms, area: THREE.IUniform, floor: number) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: { ...uniforms, uArea: area }, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    vertexShader: DEFORM + /* glsl */ `uniform vec3 uArea; out float vH;
      void main(){vec3 P;mat3 F;deform(position,P,F);vH=P.y-(${floor.toFixed(3)});gl_Position=vec4((P.xz-uArea.xy)/uArea.z,0.,1.);}`,
    fragmentShader: `precision highp float; in float vH; out vec4 frag; void main(){float a=.85*exp(-max(vH,0.)*2.3)+.20*exp(-max(vH,0.)*.5);frag=vec4(a);}`,
  });
}
