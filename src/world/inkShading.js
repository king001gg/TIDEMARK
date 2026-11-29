// TIDEMARK — 关卡表面着色器的湿墨水层（墨水 VFX 流）。levelMaterial.js 将这些 GLSL 片段拼接到
// 其 MeshPhysicalMaterial 的 `${INK_*}` 标记处，并合并 inkUniforms() / 调用 inkBeforeRender()。
//
// 涂地图集（src/world/paint.js），已按覆盖率预乘 —— 除以 A 以读取通道：
//   R = 队伍占比（0 队伍 A … 1 队伍 B，“over” 合成：边界处最新的墨斑胜出）
//   G = 湿度（每个墨斑落地为 1；减法通道在约 6 s 内将其烘到 0）
//   B = 逐墨斑色调      A = 覆盖率，平滑的约 3 texel 轮廓，MAX 混合（所有墨斑的并集）
//
// 逐像素该层
//  * 近处用三次 B 样条重建图集（圆形轮廓 + C2 高度场，带所有四个通道的
//    解析梯度），远处进行 mip 过滤；
//  * 构建墨水表面：每个边缘的弯月面凸边（湿润时更高）、两队交汇处的重叠凸边
//    （更湿 = 更新的墨水覆盖在旧墨水上；两层干墨水在各自圆角边缘之间的折痕中相接）、
//    来自撞击 / 脚步 / 入水的扩散涟漪（paint.ripple）以及凝胶微表面（新鲜时光滑，
//    干燥后略有纹理）；
//  * 为其着色：队伍颜色 × 逐墨斑色调，更亮的半透明凸边、更深的墨体、湿润光泽；地面会有
//    由凸边沿背离太阳方向投下的接触阴影，墙面则有墨水渗入表面的潮湿光晕；
//  * 为其打光：清透的湿涂层（新鲜时锐利，干燥后呈缎面），并收敛掠射菲涅尔，使低机位相机仍能
//    看到队伍颜色，阴影中则呈现提亮、更浓郁的环境填充 —— 墨水绝不会变褐或发浑。
import * as THREE from 'three';

export const INK_RIPPLES = 24;

export function inkUniforms() {
  return {
    uInkClock: { value: 0 },
    // 涟漪：xyz + 出生时间（涂地时钟）· 振幅（m）、波长（m）、速度（m/s）、寿命（s）
    uRip: { value: Array.from({ length: INK_RIPPLES }, () => new THREE.Vector4(0, -999, 0, -99)) },
    uRipP: { value: Array.from({ length: INK_RIPPLES }, () => new THREE.Vector4(0, 0.2, 1, 0.01)) },
  };
}

// 每次绘制：涂地时钟 + 涟漪表（paint.rip / paint.ripP 是 INK_RIPPLES × 4 的 Float32Array）。
export function inkBeforeRender(U, P) {
  if (!U.uInkClock) return;
  U.uInkClock.value = P.clock || 0;
  const A = P.rip, B = P.ripP;
  if (!A || !B) return;
  const ra = U.uRip.value, rb = U.uRipP.value;
  for (let i = 0; i < INK_RIPPLES; i++) {
    const o = i * 4;
    ra[i].set(A[o], A[o + 1], A[o + 2], A[o + 3]);
    rb[i].set(B[o], B[o + 1], B[o + 2], B[o + 3]);
  }
}

// ---------------------------------------------------------------------------------------------------- 片元参数
// （位于 levelMaterial 自身的 uniform / varying / 噪声辅助函数之后；uPaint、uTexel、uAtlasSize、uGel … 在那里声明）
export const INK_PARS = /* glsl */`
uniform float uInkClock;
uniform vec4 uRip[${INK_RIPPLES}];
uniform vec4 uRipP[${INK_RIPPLES}];
float gInkKeep = 0.0;      // 薄（墙面）墨层下仍显现的表面起伏比例
// 涂装采样使用 textureGrad，梯度钳制在 ≤ 8 texel：三线性 + 各向异性过滤（远处
// 不闪烁），同时永不进入粗到会渗过 8 texel 面边距的 mip 层级。
vec2 gPdx = vec2(0.0), gPdy = vec2(0.0);
vec4 paintAt(vec2 uv) { return textureGrad(uPaint, uv, gPdx, gPdy); }
// 用三次 B 样条对涂装图集做近距离重建（C2：任意放大倍率下都有平滑圆润的墨水轮廓和光滑的高度
// 场）及其解析梯度——在一次 4×4 texel 足迹内做 12 次双线性采样。
void inkBspl(float t, out vec4 w, out vec4 dw) {
  float t2 = t * t, t3 = t2 * t, it = 1.0 - t;
  w = vec4(it * it * it, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) * (1.0 / 6.0);
  dw = vec4(-it * it, 3.0 * t2 - 4.0 * t, -3.0 * t2 + 2.0 * t + 1.0, t2) * 0.5;
}
vec4 inkTap(vec2 st) { return textureLod(uPaint, (st + 0.5) / uAtlasSize, 0.0); }
vec4 paintCubic(vec2 uv, out vec4 gX, out vec4 gY) {
  vec2 st = uv * uAtlasSize - 0.5;
  vec2 i = floor(st), f = st - i;
  vec4 wx, dwx, wy, dwy;
  inkBspl(f.x, wx, dwx); inkBspl(f.y, wy, dwy);
  vec2 gx = vec2(wx.x + wx.y, wx.z + wx.w), gy = vec2(wy.x + wy.y, wy.z + wy.w);
  vec2 ox = vec2(-1.0 + wx.y / gx.x, 1.0 + wx.w / gx.y), oy = vec2(-1.0 + wy.y / gy.x, 1.0 + wy.w / gy.y);
  vec2 dgx = vec2(dwx.x + dwx.y, dwx.z + dwx.w), dgy = vec2(dwy.x + dwy.y, dwy.z + dwy.w);
  vec2 dox = vec2(-1.0 + dwx.y / dgx.x, 1.0 + dwx.w / dgx.y), doy = vec2(-1.0 + dwy.y / dgy.x, 1.0 + dwy.w / dgy.y);
  vec4 v = gx.x * (gy.x * inkTap(i + vec2(ox.x, oy.x)) + gy.y * inkTap(i + vec2(ox.x, oy.y)))
         + gx.y * (gy.x * inkTap(i + vec2(ox.y, oy.x)) + gy.y * inkTap(i + vec2(ox.y, oy.y)));
  gX = dgx.x * (gy.x * inkTap(i + vec2(dox.x, oy.x)) + gy.y * inkTap(i + vec2(dox.x, oy.y)))
     + dgx.y * (gy.x * inkTap(i + vec2(dox.y, oy.x)) + gy.y * inkTap(i + vec2(dox.y, oy.y)));
  gY = dgy.x * (gx.x * inkTap(i + vec2(ox.x, doy.x)) + gx.y * inkTap(i + vec2(ox.y, doy.x)))
     + dgy.y * (gx.x * inkTap(i + vec2(ox.x, doy.y)) + gx.y * inkTap(i + vec2(ox.y, doy.y)));
  return v;
}
// 未归一化的 Mikkelsen 凹凸：dHdxy 是高度（米）的逐像素变化量，因此倾斜度等于墨水表面
// 的真实坡度，与距离/视角无关。
vec3 perturbInk(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
  vec3 vSigmaX = dFdx(surf_pos.xyz);
  vec3 vSigmaY = dFdy(surf_pos.xyz);
  vec3 R1 = cross(vSigmaY, surf_norm);
  vec3 R2 = cross(surf_norm, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDirection;
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surf_norm - vGrad);
}
`;

// ---------------------------------------------------------------------------------------------------- 颜色
// 位于 levelMaterial 的 color_fragment 块内，在表面（base、rough）构建之后；写入 gInk* 并混合 base。
export const INK_COLOR = /* glsl */`
  if (vFaceData.y > 0.5) {
    vec2 pdx = dFdx(vPaintUv), pdy = dFdy(vPaintUv);
    float texFoot = max(length(pdx), length(pdy)) / uTexel;
    float gk = min(1.0, 8.0 / max(texFoot, 1e-4));
    gPdx = pdx * gk; gPdy = pdy * gk;
    vec4 pnt = paintAt(vPaintUv);
    float near = 1.0 - smoothstep(0.9, 2.4, texFoot);
    vec4 gX = vec4(0.0), gY = vec4(0.0);                   // 四个通道的逐纹素梯度
    vec4 l2 = textureLod(uPaint, vPaintUv, 2.0);
    float seam2 = l2.r / max(l2.a, 1e-3);
    if (near > 0.0 && l2.a > 0.002 && (l2.a < 0.998 || pnt.a < 0.998 || (seam2 > 0.006 && seam2 < 0.994))) {
      vec4 cX, cY;
      vec4 cub = paintCubic(vPaintUv, cX, cY);
      pnt = mix(pnt, cub, near);
      gX = cX * near; gY = cY * near;
    }
    gInkNear = near;
    float amt = pnt.a;
    float fw = fwidth(amt);
    float w = clamp(fw * 0.8, 0.008, 0.25);
    gInk = smoothstep(0.5 - w, 0.5 + w, amt);
    float ia = 1.0 / max(amt, 0.02);
    float tRaw = clamp(pnt.r * ia, 0.0, 1.0);
    // 队伍之间清晰、按像素抗锯齿的颜色边界（无浑浊的混色边缘）
    float wT = clamp(fwidth(tRaw) * 0.75, 0.012, 0.2);
    float tm = smoothstep(0.5 - wT, 0.5 + wT, tRaw);
    float wet = clamp(pnt.g * ia, 0.0, 1.0);
    float fresh = smoothstep(0.3, 0.97, wet);               // 落地后约 4 秒内明显湿润
    gFresh = fresh * gInk;
    float tone = clamp(pnt.b * ia, 0.0, 1.0);
    bool wallF = abs(vWNorm.y) < 0.5;
    vec3 Tf = normalize(vFaceTan - vWNorm * dot(vFaceTan, vWNorm)), Bf = cross(vWNorm, Tf);
    // 世界空间中指向太阳的方向（场景中唯一的方向光）
#if NUM_DIR_LIGHTS > 0
    vec3 sunW = normalize((vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz);
#else
    vec3 sunW = normalize(vec3(-0.41, 0.83, -0.38));
#endif
    vec2 sunF = vec2(dot(sunW, Tf), dot(sunW, Bf));        // 面 (u, v) 平面内的太阳方向
    // 厚度剖面：边缘处为 0 → 平坦顶部为 1（向内约 2–3 texel）。地面会积聚（高而圆润的唇边，新鲜时
    // 更高）；墙面则附着更薄的膜，让表面起伏能略微透出。
    float s = clamp((amt - 0.5) * 1.7, 0.0, 1.0);
    float hs = 1.0 - (1.0 - s) * (1.0 - s);
    gInkS = hs;
    float thick = (wallF ? 0.6 : 1.0) * (1.0 + 0.5 * fresh);
    gInkKeep = wallF ? 0.32 * (1.0 - 0.5 * fresh) : 0.0;
    vec2 gradA = vec2(gX.a, gY.a);
    gInkD = gradA * 2.0 * (1.0 - s) * 1.7 * 1.9 * gInk * thick;
    // 两队墨水相接处：较新（更湿）的墨水在圆润唇边上骑覆于较旧墨水之上；年龄相同的
    // 两种墨水在各自圆润边缘之间形成柔和折缝相接
    vec2 gT = (vec2(gX.r, gY.r) - tRaw * gradA) * ia;       // 每纹素的队伍占比梯度 d(team share)
    float gTl = length(gT);
    float seam = 0.0, seamShadow = 0.0;
    if (gTl > 0.03 && amt > 0.6) {
      vec2 sn = gT / gTl;                                    // 横跨接缝，指向 B 队
      float x = (tRaw - 0.5) / gTl;                          // 到中线的有符号距离（纹素）
      float e1 = exp(-x * x / 1.7), e2 = exp(-x * x / 0.8);
      seam = e1 * smoothstep(0.03, 0.14, gTl) * near;
      vec2 gW = (vec2(gX.g, gY.g) - wet * gradA) * ia;
      float newer = clamp(dot(gW, sn) / gTl * 1.6, -1.0, 1.0);   // +1：B 队一侧是更新、更湿的墨水
      float dh = newer * 2.4 * e1 / 2.3 + 0.9 * 2.0 * x / 0.8 * e2 * (1.0 - 0.6 * abs(newer));
      gInkD += sn * dh * seam * gInk * thick;
      // 较低（较旧）的一侧处于边缘的阴影中；折痕本身是一条细暗线
      seamShadow = seam * (0.45 * max(0.0, -x * newer) * e1 + 0.55 * e2 * (1.0 - 0.7 * abs(newer)));
    }
    vec3 team = mix(uTeamA, uTeamB, tm);
    vec3 inkCol = team * (0.93 + 0.13 * tone);
    // 半透明的薄边缘显得更亮、饱和度略高；厚实的本体则稍深一些
    float lip = (1.0 - hs) * near;
    inkCol = mix(inkCol, inkCol * 1.16 + team * 0.05, lip * 0.35);
    inkCol *= 1.0 - 0.05 * hs;
    inkCol *= 1.0 - 0.3 * seamShadow * gInk;
    // 新鲜墨水：最初片刻更亮、更浓郁，随后稳定为其干燥后的颜色
    inkCol *= 1.0 + 0.07 * fresh * fresh;
    gInkCol = inkCol;
    float halo = smoothstep(0.06, 0.5, amt) * (1.0 - gInk) * near;
    if (!wallF) {
      // 墨水覆盖在地面上：边缘投下柔和的接触阴影，背光侧更重
      vec2 outN = -gradA / max(length(gradA), 1e-4);
      float away = clamp(0.55 - 0.9 * dot(outN, normalize(sunF + 1e-4)) * length(sunF), 0.25, 1.3);
      halo *= smoothstep(0.4, 0.85, vWNorm.y) * away;
      base *= mix(vec3(1.0), team * 0.45 + 0.3, halo * 0.5);
    } else {
      // 墙面：边缘渗入表面——形成湿润、略带色调的光晕，而非阴影
      base *= mix(vec3(1.0), team * 0.35 + 0.5, halo * 0.55);
    }
    base = mix(base, gInkCol, gInk);
  }`;

// 涂层下颜料层的粗糙度
export const INK_ROUGH = /* glsl */`
roughnessFactor = mix(gBaseRough, mix(0.26, 0.14, gFresh), gInk);`;

// ---------------------------------------------------------------------------------------------------- 法线
// 位于 levelMaterial 的法线块内、面坐标系构建之前：将凝胶微表面加到 \`slope\` 上。
export const INK_GEL = /* glsl */`
  if (gInk > 0.01) {
    // 凝胶微观表面：柔和的隆起让反射碎成湿润高光。经 mip 过滤（会自行淡出为平整表面
    // 到远处）。墙面会将其垂直拉伸。新鲜墨水更平滑（表面张力），并会非常轻微地摆动
    // 逐渐稳定；干燥墨水则显现出更多的纹理。
    vec2 gp = vFaceUv * (abs(vWNorm.y) < 0.5 ? vec2(0.9, 0.42) : vec2(0.75));
    float fr2 = gFresh * gFresh;
    gp += vec2(uTime * 0.011, -uTime * 0.007) + fr2 * 0.022 * vec2(sin(uTime * 2.3), cos(uTime * 1.9));
#ifdef USE_TEXLIB
    if (uGel >= 0.0) {
      vec2 gx = dFdx(gp), gy = dFdy(gp);
      vec3 gn = textureGrad(tNormal, vec3(gp, uGel), gx, gy).xyz * 2.0 - 1.0;
      slope += -gn.xy / max(gn.z, 0.3) * (0.95 - 0.5 * gFresh) * gInk * gInkS;
    }
#else
    {
      const float e = 0.06;
      vec2 q = gp * 2.2;
      float hx = vnoise(q + vec2(e, 0.0)) - vnoise(q - vec2(e, 0.0));
      float hy = vnoise(q + vec2(0.0, e)) - vnoise(q - vec2(0.0, e));
      float gf = 1.0 - smoothstep(0.03, 0.12, length(fwidth(vWPos)));
      slope += vec2(hx, hy) / (2.0 * e) * 0.035 * gf * gInk;
    }
#endif
  }`;

// 在游动尾迹之后（T、Bt = 该面的世界切线坐标系）：墨水表面中扩散的涟漪。
export const INK_SLOPE = /* glsl */`
  if (gInk > 0.01) {
    // 涟漪：每次冲击／脚步／入水都会向外扩散一个波包，随扩散而变细；波峰捕捉
    // 光线（更有光泽）。高度场 → 面平面内的解析梯度。
    vec3 rS = vec3(0.0); float rG = 0.0;
    for (int i = 0; i < ${INK_RIPPLES}; i++) {
      vec4 Pr = uRip[i], Qr = uRipP[i];
      float age = uInkClock - Pr.w;
      if (age <= 0.0 || age >= Qr.w) continue;
      vec3 D = vWPos - Pr.xyz;
      float off = dot(D, vWNorm);
      if (abs(off) > 0.4) continue;                          // 属于另一个表面
      D -= vWNorm * off;
      float front = Qr.z * age;
      float d = length(D);
      float x = d - front;
      float sg = Qr.y * 0.8;
      if (x > sg * 3.0 || x < -Qr.y * 4.0) continue;
      float env = exp(-x * x / (sg * sg));
      float k = 6.2831853 / Qr.y;
      float fade = 1.0 - age / Qr.w;
      fade *= fade * smoothstep(0.0, 0.03, age);
      float amp = Qr.x * fade / (1.0 + d * 1.6);
      float dh = amp * env * (-2.0 * x / (sg * sg) * cos(k * x) - k * sin(k * x));
      rS += D * (dh / max(d, 1e-4));
      rG += env * fade * min(Qr.x * 90.0, 1.0);
    }
    float rl = length(rS);
    if (rl > 0.75) rS *= 0.75 / rl;
    float rFar = 1.0 - smoothstep(0.05, 0.18, length(fwidth(vWPos)));
    slope += vec2(dot(rS, T), dot(rS, Bt)) * gInk * rFar;
    gWake = max(gWake, clamp(rG * 0.5, 0.0, 1.0) * gInk * rFar);
  }`;

// ---------------------------------------------------------------------------------------------------- 光照
// 少量自发光让墨水在阴影中和黄昏时依然鲜亮（类似次表面散射的辉光，在厚墨体中更强）
export const INK_EMISSIVE = /* glsl */`
totalEmissiveRadiance += gInkCol * gInk * uInkGlow * (0.75 + 0.35 * gInkS);`;

// 在 lights_physical_fragment 之后：湿涂层
export const INK_LIGHTS = /* glsl */`
{
  // 墨水上的光泽湿涂层（新鲜时锐利，干燥后呈缎面）；在墨水法线变化快于
  // 像素网格的区域加宽粗糙度（不产生闪烁）
  vec3 cdu = dFdx(normal), cdv = dFdy(normal);
  float kern = min(0.3 * (dot(cdu, cdu) + dot(cdv, cdv)), 0.18);
  float cr = mix(mix(0.06, 0.028, gFresh), 0.022, gWake);
  material.clearcoat = gInk;
  material.clearcoatRoughness = min(sqrt(sqrt(cr * cr * cr * cr + kern)), 1.0);
  material.roughness = mix(material.roughness, min(sqrt(sqrt(pow(material.roughness, 4.0) + kern)), 1.0), gInk);
  // 涂层承载光泽；下层的颜料层只增添柔和的光泽（保持色相纯正）
  material.specularColor *= 1.0 - 0.7 * gInk;
  material.specularColorBlended *= 1.0 - 0.7 * gInk;
  material.specularF90 = mix(material.specularF90, 0.35, gInk);
  // 涂层采用更平缓的菲涅耳：正面反射略多，掠射角反射少得多，使队伍颜色
  // 在低视角游戏相机下仍能保持，而不会冲淡成天空白
  material.clearcoatF0 = vec3(mix(0.04, 0.055 + 0.015 * gFresh, gInk));
  material.clearcoatF90 = mix(1.0, 0.3, gInk);
}`;

// 在 lights_fragment_maps 之后：环境光 / 反射处理
export const INK_LIGHT_MAPS = /* glsl */`
// 墨水在阴影中保持色相：蓝天环境光以中性色相作用于颜料
if (gInk > 0.0) {
  const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
  irradiance = mix(irradiance, vec3(dot(irradiance, LW)), 0.7 * gInk);
  #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  iblIrradiance = mix(iblIrradiance, vec3(dot(iblIrradiance, LW)), 0.7 * gInk);
  #endif
}
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && defined( USE_CLEARCOAT )
  // 风格化的湿反射：偏向中性光泽，使蓝天不会把黄色墨水变成橄榄色，再被
  // 下层颜料（厚的有色凝胶）轻微染色，使掠射视角仍保留队伍色相
  {
    float cl = dot(clearcoatRadiance, vec3(0.2126, 0.7152, 0.0722));
    vec3 tint = gInkCol / max(dot(gInkCol, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
    clearcoatRadiance = mix(clearcoatRadiance, mix(vec3(cl), cl * min(tint, vec3(2.5)), 0.3), 0.6 * gInk);
    clearcoatRadiance *= 1.0 + gInk * (0.25 + 0.3 * gFresh) + gWake * 0.7;
  }
#endif`;

// 在 lights_fragment_end 之后：阴影中的颜料透过自身墨体发光 —— 更多填充，更浓郁（绝不发褐）的色调
export const INK_SHADE = /* glsl */`
if (gInk > 0.0) {
  const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
  float dL = dot(reflectedLight.directDiffuse, LW), iL = dot(reflectedLight.indirectDiffuse, LW);
  float shade = 1.0 - smoothstep(0.1, 0.6, dL / max(dL + iL, 1e-5));
  vec3 c2 = gInkCol * gInkCol;
  vec3 rich = c2 * (dot(gInkCol, LW) / max(dot(c2, LW), 1e-4));      // 亮度相同，彩度更深
  vec3 id = reflectedLight.indirectDiffuse;
  vec3 idRich = rich * (iL / max(dot(gInkCol, LW), 1e-4));
  id = mix(id, idRich, 0.5 * shade) * (1.0 + 0.6 * shade);
  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, id, gInk);
}`;
