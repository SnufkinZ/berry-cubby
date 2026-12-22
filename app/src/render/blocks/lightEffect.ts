// All positions and ray lengths are in page blocks. Child pictures contain
// immutable material tiles and are sampled in the destination canvas context.
const air = `
uniform shader optics;
uniform float4 lights[4];
uniform float3 colours[4], sky, haze;
uniform float bloom, daylight, shoulder;
float2 cell(float2 p) { return floor(p)+0.5; }
float code(float2 p) { return floor(optics.eval(cell(p)).r*255.+0.5); }
float fog(float2 p) {
  float plane=mod(code(p),3.);
  return plane<0.5?haze.x:plane<1.5?haze.y:haze.z;
}
float3 atmosphere(float3 c,float2 p,bool soft) {
  for(int i=0;i<4;i++){
    if(lights[i].w<=0.)continue;
    float d=distance(p,lights[i].xy);
    if(d<lights[i].w) c+=colours[i]*bloom*exp(-0.19*d)*(1.-smoothstep(0.,lights[i].w,d));
  }
  float h=fog(p);
  if(soft){
    float2 q=cell(p-0.5),f=fract(p-0.5);
    h=mix(mix(fog(q),fog(q+float2(1,0)),f.x),mix(fog(q+float2(0,1)),fog(q+1.),f.x),f.y);
  }
  return mix(c,sky*(0.65+0.4*daylight),h);
}
float3 grade(float3 c) {
  float peak=max(max(c.r,c.g),c.b), range=max(0.001,1.-shoulder);
  return peak>shoulder ? c*(shoulder+range*(1.-exp(-(peak-shoulder)/range)))/peak : c;
}
`;
const windowRadiance = `
float3 windowPool(float3 field,float3 material) {
  return sunlight * field.g * (0.18 + 0.82 * material);
}
float3 windowAir(float3 field,float3 material) {
  return sunlight * (field.r + field.b * (0.65 + 0.35 * material));
}
`;

export const lightingSource = `
uniform shader albedo, geometry, backing;
${air}
uniform float2 page;
uniform float4 lightShape[4], lightSpot[4], lightBox[4];
uniform float3 sun, sunlight, water;
uniform float4 spec;
uniform float2 shadow;
uniform float blockSize, clock, smoothNormal, levels, ambient, occlusion, cellLighting, deferredAir;
uniform shader windowField;
uniform float activeWindow;
uniform float3 windowSky;
${windowRadiance}
float heightAt(float2 p){return geometry.eval(cell(p)).r*255.;}
float2 gradient(float2 p) {
  if(smoothNormal<0.5)return float2(heightAt(p-float2(1,0))-heightAt(p+float2(1,0)),
    heightAt(p-float2(0,1))-heightAt(p+float2(0,1)));
  float2 q=cell(p-0.5), f=fract(p-0.5);
  float a=heightAt(q), b=heightAt(q+float2(1,0));
  float c=heightAt(q+float2(0,1)), d=heightAt(q+float2(1,1));
  float top=mix(a,b,f.x), bottom=mix(c,d,f.x);
  float left=mix(mix(heightAt(q-float2(1,0)),a,f.x),mix(heightAt(q+float2(-1,1)),c,f.x),f.y);
  float right=mix(mix(b,heightAt(q+float2(2,0)),f.x),mix(d,heightAt(q+float2(2,1)),f.x),f.y);
  float up=mix(mix(heightAt(q+float2(0,-1)),heightAt(q+float2(1,-1)),f.x),top,f.y);
  float down=mix(bottom,mix(heightAt(q+float2(0,2)),heightAt(q+float2(1,2)),f.x),f.y);
  return float2(left-right,up-down);
}
float solid(float2 p){return geometry.eval(cell(p)).g*255.;}
float visibility(float2 p,float h,float3 delta){
  float reach=max(length(delta.xy),0.001), v=1.;
  float2 dir=delta.xy/reach;
  // Once in every row (or column) the ray crosses, at its middle: larger steps
  // miss what is one block thick on some rows and find it on others, as stripes.
  // Of the two blocks beside it there each counts in full up to half a block
  // away, so no ray slips past a corner, and fades out by a whole one.
  bool across=abs(dir.x)>abs(dir.y);
  float along=across?dir.x:dir.y, at=fract(across?p.x:p.y);
  float2 side=across?float2(0,1):float2(1,0);
  float stride=1./max(abs(along),0.7), d=(along>0.?1.5-at:0.5+at)*stride;
  for(int j=0;j<24;++j){
    if(d>=reach)break;
    float2 q=p+dir*d-0.5*side;
    float f=fract(across?q.y:q.x);
    float wall=max(max(0.,solid(q)-h)*min(1.,2.-2.*f),max(0.,solid(q+side)-h)*min(1.,2.*f));
    float gap=0.40+delta.z*d/reach-wall;
    v=min(v,smoothstep(-shadow.y*d,0.12+shadow.y*d,gap));
    if(v<=0.) break;
    d+=stride;
  }
  return mix(1.-shadow.x,1.,v);
}

void addLight(float3 n,float3 l,float s,float3 incident,inout float3 diff,inout float3 shine){
  diff+=incident*(0.20+0.80*max(0.,dot(n,l)));
  if(s>0.5){
    float a=max(0.,dot(n,normalize(l+float3(0,0,1))));
    shine+=incident*(s>1.5?spec.z*pow(a,spec.w):spec.x*pow(a,spec.y));
  }
}
float3 materialAt(float2 p) {
  float4 o=optics.eval(cell(p));
  float kind=mod(floor(code(p)/9.),3.);
  float3 c=albedo.eval(cell(p)).rgb;
  return kind<0.5?c:mix(backing.eval(cell(p)).rgb,c,o.g);
}
float3 lit(float2 p){
  float h=heightAt(p), c=code(p), s=mod(floor(c/3.),3.);
  float3 n=normalize(float3(gradient(p),2.));
  float a=max(0.,solid(p+float2(1.5,0))-h)+max(0.,solid(p-float2(1.5,0))-h)
         +max(0.,solid(p+float2(0,1.5))-h)+max(0.,solid(p-float2(0,1.5))-h);
  float ao=1.-occlusion*min(1.,a*0.18);
  float3 diff=sky*ambient*ao, shine=float3(0.);
  addLight(n,normalize(sun),s,sunlight*daylight*visibility(p,h,sun*30.),diff,shine);
  for(int i=0;i<4;++i){
    float4 l=lights[i]; if(l.w<=0.)continue;
    // Her shape for it (block world §5.9.5); lightSpec.ts computes the same on the CPU.
    float4 sh=lightShape[i];
    float2 o=l.xy;
    if(sh.x>1.5){ float4 b=lightBox[i]; o=clamp(p,l.xy+b.xy,l.xy+b.zw); }
    float d=distance(p,o);
    if(d>=l.w)continue;
    float f=pow(1.-smoothstep(sh.y*l.w,l.w,d),sh.z);
    if(sh.x>0.5&&sh.x<1.5){
      float2 dir=p-l.xy; float len=length(dir);
      if(len>0.001){
        float4 sp=lightSpot[i];
        float off=degrees(acos(clamp(dot(dir/len,sp.xy),-1.,1.)));
        f*=1.-smoothstep(sp.z,sp.w,off);
      }
    }
    if(f<=0.)continue;
    float3 delta=float3(o-p,max(1.,l.z-h));
    addLight(n,normalize(delta),s,colours[i]*1.2*sh.w*f*visibility(p,h,delta),diff,shine);
  }
  float3 base=materialAt(p);
  float gain=1.;
  if(levels>=3.){
    float v=max(0.0001,dot(diff+shine,float3(0.2126,0.7152,0.0722)));
    float band=floor(clamp((log2(v)+2.)/3.,0.,1.)*(levels-1.)+0.5)/(levels-1.);
    gain=exp2(-2.+3.*band)/v;
  }
  float3 result=(base*diff+(s>1.5?base*0.75+0.25:float3(1))*shine)*gain+(c>=108.?base*0.68:float3(0));
  if(mod(floor(c/27.),4.)==3.)result=mix(result,sky*(0.65+0.4*daylight),haze.x*(1.-optics.eval(cell(p)).g));
  if (mod(floor(c / 27.), 4.) == 2.) {
    float cover = optics.eval(cell(p)).g;
    float3 outdoors = windowSky * (1. + 0.12 * smoothstep(0., 0.65, p.y / page.y));
    result = albedo.eval(cell(p)).rgb * diff * gain * cover + shine * gain + outdoors * (1. - cover);
  }
  // Warm, transmissive emission, strongest at the sun-facing edge. The blue
  // field is the already blurred window glow, so even a one-cell mullion has
  // a soft grazing highlight and the shape need not be known to the shader.
  if (daylight > 0. && mod(floor(c / 27.), 4.) >= 2.) {
    float cover = optics.eval(cell(p)).g;
    float2 towardSun = 4.0 * normalize(float2(sun.x, -0.45));
    float edge = clamp(0.5 + 2.4 * (windowField.eval(p-towardSun).b-windowField.eval(p+towardSun).b), 0., 1.);
    float3 view = mod(floor(c / 27.), 4.) == 2. ? windowSky : backing.eval(cell(p)).rgb;
    float3 sunWhite = mix(sunlight, float3(1.), 0.54);
    float3 transmitted = sunWhite * ((1.20 + 0.12*edge)*view + 0.14 + 0.48*edge);
    // At the bright rim the sensor saturates to cream. A neutral core within
    // warm halation keeps dusk orange without turning the entire view orange.
    float core = smoothstep(0.50, 0.93, edge);
    transmitted += 11.0 * core * core * mix(float3(1.), sunlight, 0.008);
    result = mix(result, transmitted, min(1., 1.28 * min(1.,1.85*daylight) * (1.-cover)));
  }
  return result;
}
half4 main(float2 pixel){
  float2 p=pixel/blockSize;
  float4 mat=albedo.eval(cell(p));
  if(mat.a<0.5)return half4(0);
  float3 c=lit(p);
  if(mod(floor(code(p)/27.),4.)==1.){
    float rows=floor(optics.eval(cell(p)).b*255.+0.5);
    float depth=rows+fract(p.y);
    // A saturated byte points 255 rows towards the next part of the same column.
    for(int j=0;j<64;++j){
      if(rows<255.)break;
      rows=floor(optics.eval(cell(float2(p.x,p.y-depth))).b*255.+0.5);
      depth+=rows;
    }
    float2 mirror=float2(p.x+water.z*sin(depth*1.65+clock*3.+p.x*0.15)*(1.+0.13*depth),p.y-2.*depth-0.15);
    if(smoothNormal<0.5)mirror=cell(mirror);
    if(mirror.y>=0. && albedo.eval(cell(mirror)).a>0.5)c=mix(c,atmosphere(lit(mirror),mirror,false),water.x*exp(-water.y*depth));
  }
  if(activeWindow>0.5) {
    float3 field=windowField.eval(p).rgb, material=materialAt(p);
    c+=windowPool(field,material);
    if(cellLighting<0.5)c+=windowAir(field,material);
  }
  if(deferredAir>0.5)return half4(c/(1.+c),1);
  float3 colour=grade(atmosphere(c,p,false));
  return half4(colour,1.);
}`;

export const displaySource = `
uniform shader cells, albedo, geometry, backing;
${air}
uniform float blockSize, softAir;
uniform shader windowField;
uniform float activeWindow;
uniform float3 sunlight;
${windowRadiance}
half4 main(float2 pixel){
  float2 p=pixel/blockSize, q=cell(p);
  half4 sampleColor=cells.eval(q);
  if(sampleColor.a<0.5)return sampleColor;
  float3 scattered=activeWindow>0.5 ? windowAir(windowField.eval(p).rgb,albedo.eval(q).rgb) : float3(0.);
  if(softAir<0.5)return half4(sampleColor.rgb + (1.-sampleColor.rgb)*(1.-exp(-scattered)),1.);

  float3 c=sampleColor.rgb/max(float3(1./255.),1.-sampleColor.rgb);
  return half4(grade(atmosphere(c,p,true) + scattered),1.);
}`;
