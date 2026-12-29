export const NB = 96, ND = 21;

export const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;

export const SCENE = `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
uniform vec2 uRes, uJit, uShift;
uniform float uT, uLevel, uFoc, uPour, uSeed;
float gPx, gR, gMv; /* size of a pixel at the glass; how blurred reflections must be to stay steady at that size; is this pixel moving */
uniform vec2 uCut;   /* the stream exists between these two heights: its leading edge and its tail */
uniform vec3 uRip;   /* a ring from the last drop: age, strength; z = how stirred the drink still is */
uniform vec3 uEye, uR, uU, uF;
uniform vec4 uBub[${NB}];
uniform vec4 uDrop[${ND}]; uniform float uRush; /* how fast the ice is moving */
uniform vec3 uIceP[3]; uniform mat3 uIceM[3]; uniform vec3 uIceB[3];
uniform vec3 uLimeP; uniform mat3 uLimeM;
uniform vec2 uHit; uniform vec4 uSkip; /* where the stream lands; the part left for the finer drawing */

#define AIR 0
#define GLASS 1
#define LIQ 2
#define ICE 3
#define LIME 4
#define TABLE 5
const float H = 2.12, FL = .34, RO = .98, WALL = .058;

float h11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 h23(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q += dot(q,q.yxz+33.33); return fract((q.xxy+q.yzz)*q.zyx); }
float h31(vec3 p){ p = fract(p*.1031); p += dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float n3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ return .55*n3(p)+.28*n3(p*2.1+7.)+.17*n3(p*4.3+3.); }
float box2(vec2 p, vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.))+min(max(d.x,d.y),0.); }
float smax(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return max(a,b)+h*h*k*.25; }
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }

/* ---------- geometry ---------- */
float taper(float y){ return .05*(y-1.); }
float cavity(vec2 q){ float t=H+1.; return box2(vec2(q.x-taper(q.y), q.y-(FL+t)*.5), vec2(RO-WALL-.15,(t-FL)*.5-.15))-.15; }
float dGlass(vec3 p){
  vec2 q=vec2(length(p.xz),p.y);
  float r=q.y>H*.5?.02:.085;
  float ou=box2(vec2(q.x-taper(q.y),q.y-H*.5-.004),vec2(RO-r,H*.5-r))-r;
  return smax(ou,-cavity(q),.034);
}
float wave(vec2 x){
  vec2 d=x-uHit; float r=length(d);
  float w=.0125*sin(25.*r-8.5*uT)*exp(-2.3*r)*smoothstep(.04,.22,r);
  w+=.0065*sin(14.*r-6.1*uT+2.*sin(3.*x.x+uT))*exp(-1.1*r);
  w*=uRip.z;
  if(uRip.y>0.){ float q=r-.62*uRip.x; w+=uRip.y*.020*cos(30.*q)*exp(-q*q*42.)*exp(-1.5*uRip.x); }
  w+=(.0035*sin(6.3*x.x+4.1*x.y+2.1*uT)+.003*sin(-5.2*x.x+7.7*x.y-2.7*uT))*mix(.35,1.,uRip.z);
  float R=RO-WALL+taper(uLevel);
  w+=.03*exp(-max(R-length(x),0.)*20.);
  return w;
}
float dStream(vec3 p){
  vec2 e=p.xz-uHit; float fr=dot(e,e); if(fr>.16) return sqrt(fr)-.24;
  float y=p.y-uLevel;
  vec2 c=uHit+vec2(.007*y*y+.006*sin(1.7*p.y+2.3*uT),.005*sin(1.3*p.y+1.9*uT+1.));
  vec2 d=p.xz-c; float r=length(d)+1e-4;
  vec2 u=vec2(d.x*d.x-d.y*d.y,2.*d.x*d.y)/(r*r);
  float ph=2.9*p.y+1.5*sin(.9*p.y+1.2*uT)+.7*uT;
  float el=u.x*cos(ph)-u.y*sin(ph);
  float a=.05+.0065*clamp(y,0.,4.);
  a+=.0042*sin(8.*p.y+13.*uT)+.0032*sin(13.7*p.y+19.*uT+1.3)+.002*sin(27.*p.y+31.*uT);
  a*=1.+.24*el;
  a*=uPour*smoothstep(uCut.x,uCut.x+.30,p.y)*smoothstep(uCut.y,uCut.y-.75,p.y);
  return (r-a)*.86;
}
float dLiquid(vec3 p){
  float w=p.y-uLevel;
  if(abs(w)<.16) w=(p.y-uLevel-wave(p.xz))*.88; else w-=sign(w)*.06;
  float b=max(w,cavity(vec2(length(p.xz),p.y))-.025);
  if(uPour<.02||p.y<uLevel-.35) return b;
  float on=uPour*smoothstep(uCut.x,uCut.x+.30,uLevel)*smoothstep(uCut.y,uCut.y-.75,uLevel);
  return smin(b,max(dStream(p),uLevel-.3-p.y),.006+.104*on);
}
float dIce1(vec3 p,int i){
  vec3 pc=p-uIceP[i]; float far=dot(pc,pc); if(far>.64) return sqrt(far)-.60;
  vec3 q=uIceM[i]*pc, b=uIceB[i];
  vec3 d=abs(q)-b+.085;
  float s=length(max(d,0.))+min(max(d.x,max(d.y,d.z)),0.)-.085;
  if(s<.12) s+=.011*sin(5.1*q.x+float(i)*2.)*sin(6.3*q.y+1.)*sin(5.7*q.z+2.)+.0035*sin(17.*q.x+3.*q.y)*sin(15.*q.z-4.*q.y);
  return s*.93;
}
float dIce(vec3 p){ return min(dIce1(p,0),min(dIce1(p,1),dIce1(p,2))); }
float dLime(vec3 p){
  vec3 pc=p-uLimeP; float far=dot(pc,pc); if(far>.36) return sqrt(far)-.42;
  vec3 q=uLimeM*pc;
  float r=length(q.xy);
  float th=.05+.004*sin(q.x*21.)*sin(q.y*19.);
  return box2(vec2(r,q.z),vec2(.405-.026,th-.026))-.026;
}
/* distance to the next interface, given the medium we are travelling in */
float map(vec3 p,int m,out int id){
  if(m==GLASS){ id=GLASS; return -dGlass(p); }
  if(m==ICE){ id=ICE; return -dIce(p); }
  float g=dGlass(p), i=dIce(p), l=dLiquid(p), c=dLime(p);
  if(m==LIQ) l=-l;
  id=LIQ; float d=l;
  if(g<d){d=g;id=GLASS;} if(i<d){d=i;id=ICE;} if(c<d){d=c;id=LIME;}
  return d;
}
float sd(vec3 p,int id){ return id==GLASS?dGlass(p):id==ICE?dIce(p):id==LIQ?dLiquid(p):dLime(p); }
vec3 nrm(vec3 p,int id){
  /* on glass and ice, average the surface over a whole pixel: where it curves faster than that, the reflection spreads instead of flickering */
  bool wide=id==GLASS||id==ICE; float e=wide?clamp(gPx*(id==ICE?1.3:.75),.0016,.016):.0016; vec3 n=vec3(0);
  for(int i=0;i<4;i++){ vec3 k=.5773*(2.*vec3((((i+3)>>1)&1),((i>>1)&1),(i&1))-1.); n+=k*sd(p+k*e,id); }
  float l=length(n);
  if(wide) gR=min(gR+sqrt(2.*max((id==ICE?.96:1.)-l/((id==ICE?1.24:1.3333)*e),0.)),1.1);
  return n/l;
}

/* ---------- studio ---------- */
float strip(float x,float c,float w,float s){ float k=w+.5*s; return smoothstep(w+s+gR*.7,max(w-gR*.35,0.),abs(x-c))*k/(k+gR*.30); }
vec3 env(vec3 d){
  float az=atan(d.x,-d.z), el=asin(clamp(d.y,-1.,1.));
  vec3 c=vec3(.0042,.0058,.0054);
  /* backdrop pool of light */
  float g=exp(-(az*az*4.6+(el+.02)*(el+.02)*9.));
  c+=vec3(.013,.0155,.0135)*g;
  c+=vec3(.040,.0245,.0105)*exp(-(az*az*24.+(el-.005)*(el-.005)*60.));
  /* key: tall warm strip, behind left */
  float v=smoothstep(-.12,.08,el)*smoothstep(1.25,.85,el);
  c+=vec3(1.,.90,.76)*8.5*strip(az,-1.32,.13,.10)*v;
  /* rim: narrow neutral strip, behind right */
  c+=vec3(.90,.96,1.)*9.5*strip(az,1.48,.065,.06)*v;
  /* front window softbox, camera left */
  c+=vec3(1.,.95,.88)*1.5*strip(az,-2.25,.16,.05)*smoothstep(-.02,.04,el)*smoothstep(.98,.9,el);
  /* overhead bank */
  c+=vec3(1.,.95,.87)*2.6*smoothstep(.90,1.2,el);
  return c;
}
/* far bar lights, thrown well out of focus; only looked up where a path leaves the scene */
vec3 bokeh(vec3 d){
  if(d.z>0.||d.y<0.) return vec3(0);
  vec2 a=vec2(atan(d.x,-d.z),d.y); vec3 c=vec3(0);
  for(int i=0;i<13;i++){
    vec3 h=h23(vec2(float(i)*3.7+2.,5.)); float j=float(i);
    vec2 p=vec2((j-6.)*.070+(h.x-.5)*.17,.022+.040*h.y+.030*sin(j*2.4+.6)*sin(j*1.3));
    float r=.0105+.0085*h.z, q=length((a-p)*vec2(1.+.12*abs(p.x)*4.,1.))/r;
    float disc=smoothstep(1.12,.70,q)*(.75+.25*q*q);
    c+=mix(vec3(1.,.56,.22),vec3(1.,.80,.52),h.y)*disc*(.014+.075*h.x*h.x*h.x)*exp(-p.x*p.x*5.)*(.92+.08*sin(uT*.5+j*2.));
  }
  return c*smoothstep(0.,.02,d.y);
}
/* a warm card hidden behind the glass: only light that has passed through the drink sees it */
vec3 card(vec3 d){ if(d.z>0.) return vec3(0); vec2 a=vec2(atan(d.x,-d.z),d.y);
  return vec3(.27,.185,.095)*exp(-(a.x*a.x*15.+(a.y+.02)*(a.y+.02)*34.))+vec3(.052,.060,.056)*exp(-(a.x*a.x*2.6+a.y*a.y*4.)); }
vec3 envT(vec3 d){ /* environment including a cheap table */
  if(d.y>0.) return env(d);
  float f=pow(1.+d.y,5.);
  return vec3(.012,.011,.009)+env(vec3(d.x,-d.y,d.z))*(.03+.35*f);
}

uniform sampler2D uCau;
float caustic(vec2 p){
  if(dot(p,p)>15.) return 0.;
  vec2 w=vec2(n3(vec3(p*2.6,uT*.5)),n3(vec3(p*2.6+9.,uT*.5)))-.5;
  w+=.5*(vec2(n3(vec3(p*6.,uT*.9)),n3(vec3(p*6.+5.,uT*.9)))-.5);
  float k=smoothstep(.85,1.5,length(p));
  return texture(uCau,(p+w*.11*k)/8.+.5).r*(.80+.8*(w.x+w.y));
}
vec3 table(vec3 p){
  float r=length(p.xz);
  float pool=exp(-dot(p.xz-vec2(.1,.1),p.xz-vec2(.1,.1))*.13);
  float n=n3(vec3(p.x*1.3+4.,p.z*3.4,1.)), m=n3(vec3(p.x*7.,p.z*30.,3.));
  vec3 alb=mix(vec3(.020,.017,.014),vec3(.050,.041,.031),n*.6+.4*m*n);
  float ao=1.-.86*exp(-max(r-.9,0.)*5.5);
  vec3 c=alb*pool*ao*vec3(1.,.93,.82)*1.15;
  c+=vec3(1.,.84,.60)*caustic(p.xz)*.15*(uLevel/1.55);
  return c;
}

/* ---------- lime ---------- */
vec3 limeShade(vec3 p,vec3 n,vec3 rd){
  vec3 q=uLimeM*(p-uLimeP); q.xy-=vec2(.012,-.008);
  float r=length(q.xy), a=atan(q.y,q.x);
  r*=1.062*(1.+.014*sin(3.*a+1.)+.008*sin(5.*a));
  const float N=9.;
  float s=a/6.28318*N; s+=.13*sin(a*2.+.7)+.10*sin(a*4.+2.);
  float id=mod(floor(s),N), fr=fract(s), f=abs(fr-.5)*2.;
  float hs=h11(id+3.);
  float mw=.016/max(r,.03)*(1.+.6*n3(q*30.));
  float mem=smoothstep(1.-mw*3.4,1.-mw*1.1,f);
  float edgeR=.375-.030*pow(f,4.)-.012*hs;
  float flesh=smoothstep(edgeR+.010,edgeR-.014,r)*(1.-mem)*smoothstep(.022,.06,r+.02*n3(q*40.));
  float ca=(fr-.5)*6.28318/N;
  vec2 loc=vec2(r*cos(ca),r*sin(ca));
  loc.y+=.010*sin(loc.x*30.+hs*9.);
  vec2 vq=vec2(loc.x*19.,loc.y*78./(.40+r*1.9))+id*7.3;
  float ve=n3(vec3(vq,1.)), ve2=n3(vec3(vq*2.1+3.,5.)), cell=.33+.48*smoothstep(.05,.95,ve*.6+ve2*.4);
  vec3 fl=mix(vec3(.20,.265,.060),vec3(.44,.50,.20),cell);
  fl*=.66+.55*hs; fl=mix(fl,vec3(.60,.64,.30),.25*smoothstep(.2,.02,r));
  vec3 pith=vec3(.66,.69,.44)*(.8+.3*n3(q*24.));
  vec3 rind=mix(vec3(.035,.105,.012),vec3(.10,.21,.025),n3(q*46.));
  vec3 c=mix(pith,fl,flesh);
  c=mix(c,vec3(.36,.47,.13),smoothstep(.392,.412,r)*.8);
  c=mix(c,rind,smoothstep(.408,.424,r));
  vec3 bn=normalize(n+flesh*.55*(vec3(ve,ve2,.5)-.5));
  float key=max(dot(bn,normalize(vec3(-.85,.40,-.10))),0.), top=max(bn.y,0.), front=max(dot(bn,normalize(vec3(-.75,.45,.50))),0.);
  float shade=mix(.40,1.,smoothstep(-.42,.40,q.y-q.x*.55+.06))*(.72+.28*smoothstep(uLevel-.9,uLevel,p.y));
  vec3 L=vec3(1.,.90,.74)*(.045+.50*key+.32*top+.30*front)*shade;
  vec3 cc=c*L;
  /* light carried through the flesh */
  cc+=c*c*vec3(1.10,.94,.50)*mix(.09,.85,flesh)*(.35+.9*cell)*shade;
  float sp=pow(max(dot(reflect(rd,bn),normalize(vec3(-.75,.45,.45))),0.),26.);
  cc+=vec3(1.,.95,.85)*sp*.32*(.3+flesh);
  return cc;
}

/* beads: returns a tilt for the normal in the (around, up) frame */
vec3 beads(vec2 uv,float dens,float rmin,float rmax){
  vec2 c=floor(uv), f=uv-c; vec3 h=h23(c);
  if(h.x>dens) return vec3(0);
  float r=mix(rmin,rmax,h.y*h.y); vec2 q=f-(r+.02+(1.-2.*r-.04)*vec2(h.z,fract(h.x*91.7)));
  q.x*=1.+.15*h.y; float d=length(q)/r; if(d>1.) return vec3(0);
  return vec3(q/r*smoothstep(1.,.86,d),1.);
}

float fres(float c,float eta){ /* eta = n1/n2, returns 1 on total internal reflection */
  float s2=eta*eta*(1.-c*c); if(s2>=1.) return 1.;
  float ct=sqrt(1.-s2);
  float a=(eta*c-ct)/(eta*c+ct), b=(c-eta*ct)/(c+eta*ct);   /* n1 c - n2 ct , scaled */
  a=a*a; b=b*b; return .5*(a+b);
}
float ior(int m){ return m==GLASS?1.50:m==LIQ?1.335:m==ICE?1.255:1.; }

vec2 cyl(vec3 ro,vec3 rd,vec2 c,float r,float y0,float y1){
  vec2 o2=ro.xz-c; float a=dot(rd.xz,rd.xz)+1e-9,b=dot(o2,rd.xz),k=dot(o2,o2)-r*r,d=b*b-a*k;
  if(d<0.) return vec2(1e9,-1e9); d=sqrt(d);
  vec2 t=vec2(-b-d,-b+d)/a; float iy=1./(abs(rd.y)<1e-6?1e-6:rd.y);
  float ta=(y0-ro.y)*iy,tb=(y1-ro.y)*iy;
  t=vec2(max(t.x,min(ta,tb)),min(t.y,max(ta,tb)));
  return t.y<max(t.x,0.)?vec2(1e9,-1e9):vec2(max(t.x,0.),t.y);
}

vec3 trace(vec3 ro,vec3 rd,float rnd){
  vec3 col=vec3(0),thr=vec3(1); int med=AIR; bool refl=false, wet=false, low=false; int tir=0; float calm=1.;
  for(int ev=0;ev<13;ev++){
    float t=0.,tmax=8.; int id=-1; bool hit=false; float tTab=1e9;
    if(med==AIR){
      if(rd.y<0.) tTab=-ro.y/rd.y;
      vec2 a=cyl(ro,rd,vec2(0),1.06,-.01,H+.03), b=cyl(ro,rd,uHit,.24,uLevel-.1,9.);
      t=min(a.x,b.x); tmax=max(a.y,b.y);
      tmax=min(tmax,tTab);
    }
    float eps=.0007;
    if(t<tmax){
      int lim=med==GLASS?190:84;
      for(int i=0;i<190;i++){
        if(i>=lim) break;
        float d=map(ro+rd*t,med,id);
        if(d<eps){hit=true;break;}
        t+=max(d,.0009); if(t>tmax) break;
      }
      if(!hit&&t<=tmax&&med!=AIR) hit=true;
    }
    if(!hit){ if(med!=AIR){ break; } t=min(tTab,1e8); }

    /* inside the liquid: bubbles, and the milky plume under the pour */
    if(med==LIQ){
      if(ev<7) for(int i=0;i<${NB};i++){
        vec4 b=uBub[i]; vec3 oc=b.xyz-ro; float k=dot(oc,rd);
        if(k<0.||k>t) continue;
        float d2=(dot(oc,oc)-k*k)/(b.w*b.w); if(d2>=1.) continue;
        float s=sqrt(d2), cz=sqrt(1.-d2);
        vec3 n=normalize((rd*k-oc)-rd*cz*b.w);
        float F=.025+.90*smoothstep(.52,.84,s)*smoothstep(1.,.93,s)+.25*smoothstep(.9,1.,s);
        col+=thr*F*envT(reflect(rd,n))*.62; gMv=max(gMv,.6);
        thr*=1.-F*.8;
      }
      vec2 a=cyl(ro,rd,uHit,.42,uLevel-1.15,uLevel+.05);
      a.y=min(a.y,t);
      if(a.y>a.x&&uRip.z>.02){
        float dt=(a.y-a.x)/6., acc=0.;
        for(int i=0;i<6;i++){
          vec3 p=ro+rd*(a.x+dt*(float(i)+rnd)); vec2 e=p.xz-uHit; float dep=uLevel-p.y;
          float w=.055+.20*dep; float den=exp(-dot(e,e)/(w*w))*exp(-dep*2.7);
          den*=smoothstep(.42,.74,fbm(vec3(p.x*15.,p.y*9.+uT*4.2,p.z*15.)));
          acc+=den*dt;
        }
        acc=1.-exp(-acc*17.*uRip.z);
        col+=thr*acc*vec3(.70,.66,.58); thr*=1.-acc*.8;
      }
      thr*=exp(-t*vec3(.050,.028,.044));
    } else if(med==GLASS) thr*=exp(-t*vec3(.115,.045,.085));
    else if(med==ICE){
      /* frost in the heart of the ice and a few hairline fractures */
      vec3 m=ro+rd*t*.5; int bi=0; float bd=1e9;
      for(int i=0;i<3;i++){ float q=distance(m,uIceP[i]); if(q<bd){bd=q;bi=i;} }
      vec3 a=uIceM[bi]*(ro-uIceP[bi]), d=uIceM[bi]*rd;
      float k=clamp(-dot(a,d),0.,t); vec3 c=a+d*k;
      float fr=exp(-dot(c,c)*22.)*smoothstep(.35,.8,fbm(c*vec3(9.,5.,9.)+float(bi)*5.));
      for(int j=0;j<2;j++){
        vec3 pn=normalize(vec3(h11(float(bi*7+j))-.5,h11(float(bi*5+j)+.4)-.5,h11(float(bi*3+j)+.8)-.5));
        float tp=(.06*float(j*2-1)-dot(a,pn))/dot(d,pn);
        if(tp>0.&&tp<t){ vec3 q=a+d*tp; float f=fbm(q*7.+float(j)*9.); fr+=.55*smoothstep(.60,.72,f)*smoothstep(.34,.1,length(q))*(.3+.7*n3(q*40.)); }
      }
      col+=thr*fr*vec3(.26,.28,.28); thr*=1.-.45*min(fr,1.);
    }
    else if(ev<3||med==AIR){
      for(int i=0;i<${ND};i++){
        vec4 b=uDrop[i]; if(b.w<=0.) continue; vec3 oc=b.xyz-ro; float k=dot(oc,rd); if(k<0.||k>t) continue;
        float d2=(dot(oc,oc)-k*k)/(b.w*b.w); if(d2>=1.) continue;
        vec3 n=normalize((rd*k-oc)-rd*sqrt(1.-d2)*b.w);
        float F=fres(sqrt(1.-d2),1./1.335);
        vec3 r1=refract(rd,n,1./1.335);
        col+=thr*(F*envT(reflect(rd,n))+(1.-F)*(envT(normalize(r1-n*.5))+card(rd)*(.5+.9*n.y)));
        thr=vec3(0);
      }
    }

    vec3 p=ro+rd*t;
    if(!hit){
      if(tTab<1e8&&tTab<60.){
        
        float far=smoothstep(1.5,9.,-p.z);
        col+=thr*table(p)*(1.-far)*(refl?.5:1.);
        if(refl){ break; }
        float c=-rd.y, F=mix(.035+.55*pow(1.-c,5.),1.,far*far);
        float gr=mix(n3(vec3(p.x*3.,p.z*11.,3.)),.5,far);
        thr*=F*mix(.66+.5*gr,1.,far); refl=true;
        rd=reflect(rd,normalize(vec3(((rnd-.5)*.008+(gr-.5)*.006)*(1.-far),1.,(h21(gl_FragCoord.xy+uSeed*17.)-.5)*.014*(1.-far))));
        ro=p+vec3(0,.002,0); continue;
      }
      vec3 far=thr*(env(rd)+(refl&&!wet?vec3(0):bokeh(rd))+(wet?card(rd):vec3(0)));
      /* light that has rattled around inside the thick base comes out even, not as sparks */
      col+=low?far*min(1.,.55/max(max(far.r,max(far.g,far.b)),1e-4)):far; thr=vec3(0); break;
    }
    if(id==LIQ) gMv=max(gMv,p.y>uLevel+.12?1.:uRip.z*.8);
    if(id==LIME){ col+=thr*limeShade(p,nrm(p,LIME),rd); thr=vec3(0); break; }

    vec3 n=nrm(p,id);
    int nx; vec3 no=n;                         /* n points out of solid "id" */
    if(med==AIR||med==LIQ){
      if(id==LIQ) nx=(med==LIQ)?AIR:LIQ; else nx=id;
      if(med==LIQ&&id==LIQ) n=-n;
    } else {
      vec3 q=p+n*.004;
      nx=(med==GLASS&&dIce(q)<0.)?ICE:(dLiquid(q)<0.?LIQ:AIR);
      n=-n;
    }
    if(dot(n,rd)>0.) n=normalize(n-1.02*dot(n,rd)*rd);

    /* condensation outside the glass, fizz clinging to the inside */
    if(ev<4&&id==GLASS&&p.y>FL+.02&&p.y<H-.12){
      float rr=length(p.xz), an=atan(p.x,p.z);
      vec3 T=vec3(p.z,0,-p.x)/rr; vec3 bd=vec3(0);
      bool outer=rr>RO-WALL*.5+taper(p.y);
      if(outer){
        float cold=smoothstep(uLevel+.10,uLevel-.25,p.y)*smoothstep(FL-.05,FL+.35,p.y);
        bd=beads(vec2(an*15.,p.y*15.),.26*cold,.10,.26);
        bd.xy*=.50*smoothstep(.016,.006,gPx);
      } else if((nx==LIQ||med==LIQ)&&p.y<uLevel-.03&&p.y>FL+.2){
        bd=beads(vec2(an*20.+9.,p.y*20.),.15,.10,.20);
        bd.xy*=-.55*smoothstep(.016,.006,gPx);
      }
      if(bd.z>0.){ float sg=dot(n,no)>0.?1.:-1.; n=normalize(n+sg*(T*bd.x+vec3(0,1,0)*bd.y)); if(dot(n,rd)>0.) n=normalize(n-1.05*dot(n,rd)*rd); }
    }

    /* splash clinging to the ice: a clear dome that bends the light on its way in, with a wet trail above it once it runs */
    if(id==ICE&&med==AIR){
      float sg=dot(n,no)>0.?1.:-1.;
      for(int i=0;i<${ND};i++){
        vec4 b=uDrop[i]; if(b.w>=0.) continue; vec3 e=p-b.xyz; float R=-b.w*2.7; if(e.y>0.) e.y*=.5;
        e-=no*dot(e,no); float q=length(e)/R; if(q>=1.) continue;
        n=normalize(n+sg*e/R*.95*smoothstep(1.,.6,q)); gR=min(gR+.55*smoothstep(1.,.6,q),1.1); if(dot(n,rd)>0.) n=normalize(n-1.05*dot(n,rd)*rd);
      }
    }
    if(id==GLASS&&p.y<FL+.06) low=true;
    if(id==ICE){ low=true; gMv=max(gMv,uRush); }
    if(ev==0&&id==GLASS&&(p.y<FL+.03||p.y>H-.07||-dot(n,rd)<.35)) calm=.3; /* rim, base and side edges stay steady whatever moves behind them */
    float eta=ior(med)/ior(nx), c=-dot(n,rd), F=fres(c,eta);
    vec3 g=dot(n,no)>0.?no:-no;
    if(F>=.999){ if(low&&id==GLASS) gR=min(gR+.12,1.1); rd=reflect(rd,n); ro=p+g*.0022; if(++tir>(p.y<FL+.03?1:3)){ col+=thr*mix(vec3(.030,.040,.034),vec3(.20,.21,.18),smoothstep(-.35,.5,rd.x)*.5+.5*smoothstep(.02,FL,p.y)); thr=vec3(0); break; } }
    else {
      vec3 rr=reflect(rd,n);
      if(F>.004){ vec3 e=thr*F*envT(rr)*(med==AIR?1.:.8); col+=ev<1?e:min(e,vec3(p.y<FL+.06?.32:id==ICE||med==ICE?.40:1.1)); }
      thr*=1.-F; vec3 rf=refract(rd,n,eta); rd=dot(rf,rf)>1e-6?normalize(rf):rd; ro=p-g*.0022; med=nx; if(nx==LIQ) wet=true;
    }
    if(max(thr.x,max(thr.y,thr.z))<.015) { thr=vec3(0); break; }
  }
  col+=thr*(envT(rd)+card(rd))*.6; gMv*=calm;
  return col;
}
void main(){
  if(all(greaterThan(gl_FragCoord.xy,uSkip.xy))&&all(lessThan(gl_FragCoord.xy,uSkip.zw))){ o=vec4(0); return; }
  vec2 f=gl_FragCoord.xy+uJit;
  vec2 uv=(f-.5*uRes)/uRes.y*2.-uShift;
  vec3 rd=normalize(uv.x*uR+uv.y*uU+uFoc*uF);
  float rnd=h21(gl_FragCoord.xy+uSeed*31.7);
  gPx=18.4/(uRes.y*uFoc); gR=0.; gMv=0.;
  vec3 c=trace(uEye,rd,rnd);
  c*=min(1.,4.5/max(max(c.r,max(c.g,c.b)),1e-4));
  /* a ray that grazes a surface exactly can come back as not-a-number, which would show as a black square */
  if(!(dot(c,c)<1e6)) c=vec3(.030,.025,.018);
  o=vec4(c,gMv);
}`;

export const TAA = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D uC,uH,uN; uniform float uA; uniform vec2 uJit,uOut,uNr; uniform vec4 uNb,uNc;
/* the scene is traced below output size with a moving sample position; each frame adds the detail the last one missed */
void main(){
  vec2 s=vec2(textureSize(uC,0)), u=gl_FragCoord.xy/uOut, x=u*s-uJit, y=u*uNr-uJit;
  /* the stream and the rim have their own, finer drawing */
  bool fine=(all(greaterThan(y,uNb.xy+2.))&&all(lessThan(y,uNb.zw-2.)))||(all(greaterThan(y,uNc.xy+2.))&&all(lessThan(y,uNc.zw-2.))); if(fine) x=y;
  ivec2 b=ivec2(floor(x)), m=(fine?textureSize(uN,0):ivec2(s))-1;
  vec3 a=vec3(0),m1=vec3(0),m2=vec3(0); float w=0.,best=0.,mv=0.;
  for(int j=-1;j<2;j++)for(int i=-1;i<2;i++){ ivec2 p=b+ivec2(i,j); vec2 d=vec2(p)+.5-x; float k=exp(-dot(d,d)*2.6);
    p=clamp(p,ivec2(0),m); vec4 q=fine?texelFetch(uN,p,0):texelFetch(uC,p,0); vec3 c=q.rgb; mv=max(mv,q.a); c/=1.+max(c.r,max(c.g,c.b)); a+=c*k; w+=k; best=max(best,k); m1+=c; m2+=c*c; }
  a/=w; m1/=9.; vec3 sd=sqrt(max(m2/9.-m1*m1,0.));
  vec3 h=texelFetch(uH,ivec2(gl_FragCoord.xy),0).rgb; h/=1.+max(h.r,max(h.g,h.b));
  /* still glass keeps a long memory; the stream and the bubbles a short one */
  float br=mix(2.6,1.35,mv); h=clamp(h,m1-br*sd,m1+br*sd);
  vec3 c=mix(h,a,uA>=1.?1.:clamp(uA*mix(.32,1.,mv)*mix(.45,1.35,best),0.,1.));
  o=vec4(c/max(1.-max(c.r,max(c.g,c.b)),.02),1.); }`;

export const BLUR = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D uC; uniform vec2 uD,uO; uniform float uK;
void main(){ vec2 u=gl_FragCoord.xy*uO; vec3 s=vec3(0); float w=0.;
  for(int i=-6;i<=6;i++){ float g=exp(-float(i*i)/14.); vec3 c=texture(uC,u+uD*float(i)).rgb; if(uK>0.){ c=min(c,vec3(8.)); float l=max(c.r,max(c.g,c.b)); c*=smoothstep(.45,1.6,l); } s+=c*g; w+=g; }
  o=vec4(s/w,1.); }`;

export const POST = `#version 300 es
precision highp float; out vec4 o; uniform sampler2D uC,uB1,uB2; uniform vec2 uRes; uniform float uT,uFade; uniform vec2 uGl;
vec3 tone(vec3 x){ x*=1.12; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){ vec2 u=gl_FragCoord.xy/uRes;
  vec2 px=1./vec2(textureSize(uC,0));
  /* a light sharpen that never goes past the neighbouring tones, so a highlight can't leave black grit beside it */
  vec3 c=texture(uC,u).rgb, n0=texture(uC,u+vec2(px.x,0)).rgb, n1=texture(uC,u-vec2(px.x,0)).rgb, n2=texture(uC,u+vec2(0,px.y)).rgb, n3=texture(uC,u-vec2(0,px.y)).rgb;
  vec3 b=.25*(n0+n1+n2+n3);
  c=clamp(c+(c-b)*.22,min(c,min(min(n0,n1),min(n2,n3))),max(c,max(max(n0,n1),max(n2,n3))));
  c+=texture(uB1,u).rgb*.12+texture(uB2,u).rgb*.13;
  vec2 v=(u-uGl)*vec2(uRes.x/uRes.y,1.); c*=mix(.42,1.,exp(-dot(v,v)*.95));
  c=tone(c); c=pow(c,vec3(1./2.2));
  c=mix(c,c*c*(3.-2.*c),.22);
  c+=(h(gl_FragCoord.xy+fract(uT)*61.)-.5)*.006; /* just enough to keep the dark background from banding */
  o=vec4(c*uFade,1.); }`;
