export const effects = ['Normals', 'Point lights', 'Shadows', 'Occlusion', 'Specular', 'Water', 'Glass', 'Shafts', 'Bloom', 'Haze', 'Grade', 'Time of day'] as const;
export type Effect = typeof effects[number];

export const lightModes = ['Continuous', 'Per block', 'Per block, stepped'] as const;
export type LightMode = typeof lightModes[number];

const atmosphere = `
uniform shader optics;
uniform float cellSize, daylight;
uniform float4 lights[4], flagsC;
uniform float3 colours[4], sky;

float2 center(float2 p) { return floor(p) + 0.5; }
float hazeAt(float2 p) {
  float plane = mod(floor(float(optics.eval(center(p)).r)*255.+0.5),4.);
  return plane<0.5 ? 0.26 : plane<1.5 ? 0.045 : 0.;
}
float3 air(float3 c, float2 p, bool softHaze) {
  if (flagsC.x>0.5) {
    for (int i=0;i<4;++i) {
      float d=length(lights[i].xy-p);
      if (d<lights[i].w) c+=mix(float3(1),colours[i],flagsC.z)*(0.43*exp(-0.38*d)+0.14*exp(-0.13*d));
    }
  }
  if (flagsC.y>0.5) {
    float h=hazeAt(p);
    if (softHaze) {
      float2 q=center(p-0.5), f=fract(p-0.5);
      h=mix(mix(hazeAt(q),hazeAt(q+float2(1,0)),f.x),
            mix(hazeAt(q+float2(0,1)),hazeAt(q+float2(1,1)),f.x),f.y);
    }
    c=mix(c,sky*(0.65+0.4*daylight),h);
  }
  return c;
}
half4 displayColour(float3 c) {
  float peak=max(max(c.r,c.g),c.b);
  if (peak>0.72) c*=(0.72+0.28*(1.-exp(-(peak-0.72)/0.28)))/peak;
  return half4(clamp(c,0.,1.),1.);
}`;

export const blockDisplay = `
uniform shader cells;
${atmosphere}
uniform float softGlow;
half4 main(float2 pixel) {
  float2 p=pixel/cellSize;
  float3 c=cells.eval(center(p)).rgb;
  if (softGlow<0.5) return half4(c,1.);
  // In soft mode the cell pass stores reversible bounded radiance in RGBA8.
  c=c/max(float3(1./255.),1.-c);
  return displayColour(air(c,p,true));
}`;

export const lighting = `
uniform shader albedo;
uniform shader geometry;
uniform shader backing;
// Child order is albedo, geometry, backing, optics.
${atmosphere}
uniform float clock, smoothNormals, levels, blockMode, softGlow;
uniform float3 sun, sunlight;
uniform float4 flagsA, flagsB;

float relief(float2 p) { return geometry.eval(p).r * 255.; }
float blocker(float2 p) { return geometry.eval(center(p)).g * 255.; }
float3 normalAt(float2 p) {
  if (flagsA.x < 0.5) return float3(0,0,1);
  float2 q = smoothNormals > 0.5 ? p : center(p);
  float d = smoothNormals > 0.5 ? 0.85 : 1.;
  float2 dx = float2(d,0), dy = dx.yx;
  return normalize(float3(relief(q-dx)-relief(q+dx), relief(q-dy)-relief(q+dy), 2.*d));
}
float visibility(float2 p, float h, float3 delta) {
  if (flagsA.z < 0.5) return 1.;
  float reach = max(length(delta.xy), 0.01);
  float2 dir = delta.xy / reach;
  float slope = delta.z / reach;
  float visible = 1.;
  for (int j=0; j<10; ++j) {
    float d = 0.85 + float(j) * (0.9 + float(j)*0.12);
    if (d >= reach) break;
    float clearance = h + 0.40 + slope*d - blocker(p + dir*d);
    visible = min(visible, smoothstep(-0.12*d, 0.12*d+0.12, clearance));
  }
  return mix(0.17, 1., visible);
}
float ambientOcclusion(float2 p, float h) {
  if (flagsA.w < 0.5) return 1.;
  float a = max(0.,blocker(p+float2(1.5,0))-h) + max(0.,blocker(p-float2(1.5,0))-h)
          + max(0.,blocker(p+float2(0,1.5))-h) + max(0.,blocker(p-float2(0,1.5))-h);
  return 1. - min(0.42, a*0.074);
}
void illuminate(float3 n, float3 l, float surface, float3 incident,
                inout float3 diffuse, inout float3 specular) {
  diffuse+=incident*(0.20+0.80*max(0.,dot(l,n)));
  if (flagsB.x>0.5 && surface>0.5) {
    float alignment=max(0.,dot(n,normalize(l+float3(0,0,1))));
    specular+=incident*(surface>1.5 ? 1.45*pow(alignment,18.) : 0.55*pow(alignment,32.));
  }
}
// Equal exposure intervals between quarter light and double light.
// The same multiplier applies to all incident RGB components before material response.
float bandGain(float3 incident) {
  if (levels<3.) return 1.;
  float intensity=max(0.0001,dot(incident,float3(0.2126,0.7152,0.0722)));
  float exposure=clamp((log2(intensity)+2.)/3.,0.,1.);
  float band=floor(exposure*(levels-1.)+0.5)/(levels-1.);
  return exp2(-2.+3.*band)/intensity;
}
float aperture(float2 p) {
  if (any(lessThan(p,float2(0))) || p.x>=106. || p.y>=96.) return 0.;
  half4 o = optics.eval(center(p));
  return step(31.5,float(o.r)*255.)*float(o.b);
}
float3 lit(float2 p, bool withAir) {
  float2 q = center(p);
  float3 base = albedo.eval(q).rgb;
  float4 g = floor(float4(geometry.eval(q))*255.+0.5);
  float4 o = floor(float4(optics.eval(q))*255.+0.5);
  float plane = mod(o.r,4.), kind = mod(floor(o.r/4.),4.);
  float surface = mod(g.b,4.);
  if (kind > 0.5 && (flagsB.z > 0.5 || (mod(floor(o.r/16.),2.)>0.5 && flagsB.y>0.5)))
    base = mix(float3(backing.eval(q).rgb),base,o.g/255.);
  float3 n = normalAt(p);
  float ao = ambientOcclusion(p,g.r);
  float3 tint = mix(float3(0.57),sky,flagsC.z);
  float3 diffuse=tint*ao, specular=float3(0), shaft=float3(0);
  float3 sunlightTint = mix(float3(1),sunlight,flagsC.z);
  illuminate(n,normalize(sun),surface,sunlightTint*daylight*visibility(p,g.r,sun*30.),diffuse,specular);
  for (int i=0;i<4;++i) {
    float4 light = lights[i];
    if (light.w <= 0.) continue;
    float3 delta = float3(light.xy-p, max(1.,light.z-g.r));
    float d = length(delta.xy);
    if (d > light.w) continue;
    float3 lampTint = mix(float3(1),colours[i],flagsC.z);
    float falloff = 1.-smoothstep(0.,light.w,d);
    if (flagsA.y>0.5) illuminate(n,normalize(delta),surface,lampTint*
      (1.20*falloff*falloff)*visibility(p,g.r,delta),diffuse,specular);
  }
  if (flagsB.w>0.5 && daylight>0.01 && plane>0.5) {
    float beam=0.;
    float2 dir=normalize(sun.xy);
    for(int j=1;j<=9;++j) {
      float d=float(j)*3.0;
      beam+=aperture(p+dir*d)*(1.-d/32.);
    }
    shaft=sunlightTint*beam*0.074*daylight*ao;
  }
  float gain=bandGain(diffuse+specular+shaft);
  float3 result=base*(diffuse*gain)+(surface>1.5 ? base*0.75+0.25 : float3(1))*(specular*gain)+shaft*gain;
  if (g.b>=4.) result+=base*0.51;
  return withAir ? air(result,p,false) : result;
}
half4 main(float2 pixel) {
  float2 p=pixel/cellSize;
  if (blockMode>0.5) p=center(p);
  float3 c=lit(p,blockMode<0.5);
  float4 o=floor(float4(optics.eval(center(p)))*255.+0.5);
  if (flagsB.y>0.5 && mod(floor(o.r/16.),2.)>0.5) {
    float depth=p.y-o.b;
    float2 mirror=float2(p.x+sin(depth*1.65+clock*3.0+p.x*0.15)*(0.45+0.13*depth), o.b-depth-0.15);
    c=mix(c,lit(blockMode>0.5 ? center(mirror) : mirror,true),0.54*exp(-0.10*depth));
  }
  if (blockMode>0.5) {
    if (softGlow>0.5) return half4(c/(1.+c),1.);
    c=air(c,p,false);
  }
  return displayColour(c);
}`;

// Slider sweeps afternoon through sunset into moonlight.
export function skyAt(time: number) {
  const day = (1 + Math.cos(time * Math.PI)) / 2;
  const dusk = Math.sin(time * Math.PI);
  return {
    daylight: day * 0.86 + 0.035,
    sun: [-0.85 + 1.55 * time, -0.63, 0.25 + day * 0.53],
    sky: [0.19 + day * 0.42, 0.23 + day * 0.40, 0.37 + day * 0.32],
    sunlight: [0.63 + 0.37 * day + 0.23 * dusk, 0.70 + 0.26 * day - 0.26 * dusk, 0.96 - 0.59 * dusk],
  };
}
