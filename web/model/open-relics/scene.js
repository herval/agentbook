// Draws a 3D model's scene: the .glb, and what model.json says about it. three.js reads the file and draws a frame; what's
// here is what model.json adds, and light that adds up. While the view moves, each light shines from its middle and the surroundings
// light everything alike. Once the view rests, frame after frame is averaged, each with every light at another spot of
// itself, one direction of the surroundings and one spot of the lens: soft shadows, dark corners and blur come of that.
import * as T from "./three.js";

const RAD = Math.PI / 180, RESTS = 192, SHADOWS = 4, BOUNCE = 0.45, FLAT = 8, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error("This three.js has other shaders than the viewer was written for."); return s.replace(a, b); };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const v3 = (p) => new T.Vector3(...p), light = (hex) => new T.Color(hex ?? "#ffffff");
// Of the surroundings' light, BOUNCE arrives everywhere: what's kept from the sky is lit by what's in the way.
// Points that fill a square evenly, however many are taken (Roberts's R2 sequence). Each use starts somewhere else.
const spread = (n, k) => [(0.5 + n * 0.7548776662466927 + k * 0.381966) % 1, (0.5 + n * 0.5698402909980532 + k * 0.7236068) % 1];
const disk = ([a, b]) => { const r = Math.sqrt(a), t = b * 2 * Math.PI; return [r * Math.cos(t), r * Math.sin(t)]; };

/* ---------- pictures ---------- */
const bitmap = (bytes, up) => createImageBitmap(new Blob([bytes]), { imageOrientation: up ? "flipY" : "none", premultiplyAlpha: "none", colorSpaceConversion: "none" });
const base64 = (url) => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));
// The file's own pictures, straight from its bytes: a sandbox lets a page fetch neither a blob: nor a data: address.
const inFile = { isKTX2Loader: true, parse: (bytes, done, failed) => { bitmap(bytes).then((b) => { const t = new T.Texture(b); t.needsUpdate = true; done(t); }, failed); }, load(url, done, _, failed) { if (/^data:/.test(url)) this.parse(base64(url), done, failed); else failed(new Error("A picture outside the file.")); } };

/* ---------- what's all round ---------- */
/** The surroundings as a picture for three.js, and as a table to pick directions from: the brighter, the more often. */
async function surround(env, read) {
  const W = 64, H = 32, rgb = new Float32Array(W * H * 3);
  let map;
  if (env.file && /\.hdr$/.test(env.file)) {
    const d = new T.HDRLoader().setDataType(T.FloatType).parse(await read(env.file));
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) { const at = (Math.floor((y * H) / d.height) * W + Math.floor((x * W) / d.width)) * 3; for (let c = 0; c < 3; c++) rgb[at + c] += (d.data[(y * d.width + x) * 4 + c] * W * H) / (d.width * d.height); }
    map = new T.DataTexture(Uint16Array.from(d.data, (x) => T.DataUtils.toHalfFloat(Math.min(x, 65000))), d.width, d.height, T.RGBAFormat, T.HalfFloatType);
    map.flipY = true;
  } else if (env.file) {
    const bytes = await read(env.file), b = await bitmap(bytes, true), c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high"; g.setTransform(1, 0, 0, -1, 0, H); g.drawImage(b, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data, col = new T.Color();
    for (let i = 0; i < W * H; i++) { col.setRGB(px[i * 4] / 255, px[i * 4 + 1] / 255, px[i * 4 + 2] / 255, T.SRGBColorSpace); col.toArray(rgb, i * 3); }
    map = new T.Texture(b); map.colorSpace = T.SRGBColorSpace;
  } else {
    const top = light(env.top), bottom = light(env.bottom), side = env.side ? light(env.side) : top.clone().lerp(bottom, 0.5), h = 128, col = new T.Color();
    const of = (v) => { const y = Math.sin((v - 0.5) * Math.PI); return col.copy(side).lerp(y > 0 ? top : bottom, Math.abs(y)); };
    for (let y = 0; y < H; y++) { of(1 - (y + 0.5) / H); for (let x = 0; x < W; x++) col.toArray(rgb, (y * W + x) * 3); }
    const data = new Uint16Array(4 * h * 4);
    for (let y = 0; y < h; y++) { of((y + 0.5) / h); for (let x = 0; x < 4; x++) data.set([col.r, col.g, col.b, 1].map((c) => T.DataUtils.toHalfFloat(c)), (y * 4 + x) * 4); }
    map = new T.DataTexture(data, 4, h, T.RGBAFormat, T.HalfFloatType);
  }
  Object.assign(map, { mapping: T.EquirectangularReflectionMapping, minFilter: T.LinearFilter, magFilter: T.LinearFilter, wrapS: T.RepeatWrapping, generateMipmaps: false, needsUpdate: true });
  const sums = new Float64Array(W * H + 1), solid = (y) => (Math.sin((0.5 - y / H) * Math.PI) - Math.sin((0.5 - (y + 1) / H) * Math.PI)) * ((2 * Math.PI) / W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; sums[i + 1] = sums[i] + (rgb[i * 3] * 0.2126 + rgb[i * 3 + 1] * 0.7152 + rgb[i * 3 + 2] * 0.0722 + 1e-6) * solid(y); }
  const all = sums[W * H];
  /** A direction, and the light arriving from there divided by how likely the pick was. */
  const pick = (n, dir, col) => {
    const [a, b] = spread(n, 5), want = a * all;
    let lo = 0, hi = W * H - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sums[m + 1] < want) lo = m + 1; else hi = m; }
    const x = lo % W, y = Math.floor(lo / W), lon = ((x + (want - sums[lo]) / (sums[lo + 1] - sums[lo])) / W - 0.5) * 2 * Math.PI, s1 = Math.sin((0.5 - y / H) * Math.PI), s2 = Math.sin((0.5 - (y + 1) / H) * Math.PI), up = s1 + (s2 - s1) * b, r = Math.sqrt(1 - up * up);
    dir.set(Math.cos(lon) * r, up, Math.sin(lon) * r);
    col.fromArray(rgb, lo * 3).multiplyScalar((all * solid(y)) / (sums[lo + 1] - sums[lo]));
  };
  return { map, pick };
}

/* ---------- materials ---------- */
const MAPS = { colorMap: ["map"], metallicRoughnessMap: ["metalnessMap", "roughnessMap"], normalMap: ["normalMap"], occlusionMap: ["aoMap"], emissiveMap: ["emissiveMap"] };
const PLAIN = { metallic: "metalness", roughness: "roughness", occlusionStrength: "aoMapIntensity", emissiveStrength: "emissiveIntensity", opacity: "opacity" };
const MORE = { specular: "specularIntensity", ior: "ior", clearcoat: "clearcoat", clearcoatRoughness: "clearcoatRoughness", sheenRoughness: "sheenRoughness", transmission: "transmission", thickness: "thickness", attenuationDistance: "attenuationDistance", iridescence: "iridescence", anisotropyStrength: "anisotropy" };
const COLORS = { color: "color", emissive: "emissive" }, MORE_COLORS = { specularColor: "specularColor", sheenColor: "sheenColor", attenuationColor: "attenuationColor" };
const WRAPS = { repeat: T.RepeatWrapping, mirror: T.MirroredRepeatWrapping, clamp: T.ClampToEdgeWrapping };

/** A material of the file with the changes the scene makes. The names are glTF's. */
function dressed(base, changes, textures) {
  let m;
  const more = changes.some((c) => Object.keys(c).some((k) => k in MORE || k in MORE_COLORS || k === "anisotropyRotation"));
  if (more && !base.isMeshPhysicalMaterial) { m = new T.MeshPhysicalMaterial(); T.MeshStandardMaterial.prototype.copy.call(m, base); m.defines = { STANDARD: "", PHYSICAL: "" }; } else m = base.clone();
  for (const c of changes) {
    for (const [k, x] of Object.entries(c)) {
      if (MAPS[k]) for (const at of MAPS[k]) m[at] = textures.get(JSON.stringify([k, x]));
      else if (PLAIN[k] || MORE[k]) m[PLAIN[k] || MORE[k]] = x;
      else if (COLORS[k] || MORE_COLORS[k]) m[COLORS[k] || MORE_COLORS[k]].set(x);
    }
    if (c.sheenColor) m.sheen = 1;
    if (c.anisotropyRotation !== undefined) m.anisotropyRotation = c.anisotropyRotation * RAD;
    if (c.normalScale !== undefined) m.normalScale.set(c.normalScale, Math.sign(m.normalScale.y || 1) * c.normalScale);
    if (c.doubleSided !== undefined) m.side = c.doubleSided ? T.DoubleSide : T.FrontSide;
    if (c.alphaMode) { m.transparent = c.alphaMode === "BLEND"; m.depthWrite = !m.transparent; m.alphaTest = c.alphaMode === "MASK" ? (c.alphaCutoff ?? 0.5) : 0; } else if (c.alphaCutoff !== undefined && m.alphaTest) m.alphaTest = c.alphaCutoff;
  }
  return m;
}

const around = { value: 1 };
/** Two things three.js has no switch for: a light with a flat face, and surroundings that light only what they reach. */
function shade(shader) {
  shader.uniforms.uAround = around;
  const C = T.ShaderChunk, begin = C.lights_fragment_begin.split("#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )");
  // A spot as wide as a half circle stands for a piece of an area light, which shines less to the side.
  const pars = swap(C.lights_pars_begin, "float spotAttenuation = getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos );", "float spotAttenuation = spotLight.coneCos < 1e-4 ? max( angleCos, 0.0 ) : getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos );");
  // The first sun is one direction of the surroundings. What shines is reflected from the whole picture already.
  const dirs = swap(begin[1], "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );", "{ vec3 shine = reflectedLight.directSpecular; RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );\n#if UNROLLED_LOOP_INDEX == 0\nreflectedLight.directSpecular = shine;\n#ifdef USE_CLEARCOAT\nclearcoatSpecularDirect = vec3( 0.0 );\n#endif\n#ifdef USE_SHEEN\nsheenSpecularDirect = vec3( 0.0 );\n#endif\n#endif\n}");
  shader.fragmentShader = `uniform float uAround;\n${shader.fragmentShader}`
    .replace("#include <lights_pars_begin>", pars)
    .replace("#include <lights_fragment_begin>", `${begin[0]}#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )${dirs}`)
    .replace("#include <lights_fragment_maps>", swap(C.lights_fragment_maps, "irradiance += getIBLIrradiance( geometryNormal );", "irradiance += getIBLIrradiance( geometryNormal ) * uAround;"));
}

/* ---------- the last pass ---------- */
const SCREEN = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }";
const pass = (uniforms, fragmentShader, defines = {}) => new T.ShaderMaterial({ uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])), vertexShader: SCREEN, fragmentShader, defines, blending: T.NoBlending, depthTest: false, depthWrite: false, toneMapped: false });
const ADD = "varying vec2 vUv; uniform sampler2D was, now; uniform float keep; void main() { ivec2 p = ivec2( gl_FragCoord.xy ); vec4 c = texelFetch( now, p, 0 ); gl_FragColor = texelFetch( was, p, 0 ) * keep + ( any( isnan( c ) ) || any( isinf( c ) ) ? vec4( 0.0, 0.0, 0.0, 1.0 ) : c ); }";
const MEAN = "varying vec2 vUv; uniform sampler2D sum, first; uniform float count, take; void main() { ivec2 p = ivec2( gl_FragCoord.xy ); gl_FragColor = mix( texelFetch( first, p, 0 ), texelFetch( sum, p, 0 ) / max( count, 1.0 ), take ); }";
const SHOW = `varying vec2 vUv; uniform sampler2D light; uniform float bloom, ground, contrast; uniform vec3 behind; uniform vec2 size;
${swap(T.ShaderChunk.tonemapping_pars_fragment, "color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );", "color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv ); color = ( color - 0.606061 ) * contrast + 0.606061;")}
vec4 soft( float lod ) { vec2 s = max( floor( size / exp2( lod ) ), vec2( 1.0 ) ), p = vUv * s - 0.5, f = fract( p ); p -= f; vec2 w0 = ( 1.0 - f ) * ( 1.0 - f ) * ( 1.0 - f ) / 6.0, w1 = ( 4.0 - 6.0 * f * f + 3.0 * f * f * f ) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3, g0 = w0 + w1, g1 = w2 + w3, a = ( p + 0.5 - 1.0 + w1 / g0 ) / s, b = ( p + 0.5 + 1.0 + w3 / g1 ) / s; return g0.y * ( g0.x * textureLod( light, a, lod ) + g1.x * textureLod( light, vec2( b.x, a.y ), lod ) ) + g1.y * ( g0.x * textureLod( light, vec2( a.x, b.y ), lod ) + g1.x * textureLod( light, b, lod ) ); }
vec3 screen( vec3 c ) { return mix( 1.055 * pow( max( c, vec3( 0.0 ) ), vec3( 1.0 / 2.4 ) ) - 0.055, c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) ); }
void main() {
  vec4 c = texelFetch( light, ivec2( gl_FragCoord.xy ), 0 );
  if ( bloom > 0.0 ) c = mix( c, ( soft( 2.0 ) + soft( 3.0 ) + soft( 4.0 ) + soft( 5.0 ) + soft( 6.0 ) ) / 5.0, bloom );
  float a = clamp( c.a, 0.0, 1.0 );
  vec3 x = c.rgb / max( a, 1e-4 );
  // Contrast is how far from middle grey a stop takes the light. AgX has that in its own logarithm.
  if ( AGX == 0 && contrast != 1.0 ) x = pow( max( x, 0.0 ) * toneMappingExposure / 0.18, vec3( contrast ) ) * 0.18 / toneMappingExposure;
  vec3 s = screen( clamp( TONE( x ), 0.0, 1.0 ) ) + ( fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) - 0.5 ) / 255.0;
  gl_FragColor = ground > 0.5 ? vec4( mix( behind, s, a ), 1.0 ) : vec4( s * a, a );
}`;
const TONES = { neutral: "NeutralToneMapping", agx: "AgXToneMapping", aces: "ACESFilmicToneMapping", none: "LinearToneMapping" };

/* ---------- the viewer ---------- */
/** Draws model.json's `scene` into `root`. `read(path)` gives a file of the package as an ArrayBuffer. `bare` leaves the
 *  title out, for a page that has it. `at` is the camera of an earlier one. */
export async function mountScene(root, { scene: said, title, poster, read, at = null, bare = false }) {
  const list = (k) => said[k] || [], looks = list("looks"), views = list("views"), variants = list("variants"), plays = list("play"), notes = list("notes"), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const seg = (name, of) => (of.length > 1 ? `<div class="sv-seg" role="group" aria-label="${name}" data-k="${name}">${of.map((x) => `<button type="button" data-id="${esc(x.id)}">${esc(x.title)}</button>`).join("")}</div>` : "");
  const box = document.createElement("div"); box.className = "sv";
  box.innerHTML = `<canvas tabindex="0" role="img" aria-label="${esc(title)}, a 3D scene. Arrow keys turn the view, + and − zoom."></canvas><div class="sv-pins">${notes.map((n, i) => `<button type="button" data-id="${esc(n.id)}" aria-label="${esc(n.title)}" aria-expanded="false">${i + 1}</button>`).join("")}</div>${bare ? "" : `<h1>${esc(title)}</h1>`}
  <div class="sv-bar">${seg("Views", views)}${seg("Light", looks)}${seg("Versions", variants)}${plays.length ? `<div class="sv-seg" role="group" aria-label="Animations" data-k="Play">${plays.map((p, i) => `<button type="button" data-id="${i}" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5v11l9-5.5z"/></svg>${esc(p.title || p.clip)}</button>`).join("")}</div>` : ""}</div><div class="sv-note" role="status" hidden></div>`;
  root.replaceChildren(box);
  const $ = (s) => box.querySelector(s), canvas = $("canvas"), pins = [...box.querySelectorAll(".sv-pins button")], card = $(".sv-note");
  const showPoster = () => { if (!poster) return; read(poster).then((b) => { const r = new FileReader(); r.onload = () => { if (!ready) box.style.backgroundImage = `url(${r.result})`; }; r.readAsDataURL(new Blob([b])); }, () => {}); };
  let ready = false; showPoster();
  const failed = (text) => { canvas.hidden = true; box.classList.add("off"); throw new Error(text); };
  let gl; try { gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "high-performance" }); } catch { failed("This browser can't draw 3D: WebGL 2 is off."); }
  gl.setClearColor(0, 0); gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFShadowMap;
  const float = gl.extensions.has("EXT_color_buffer_float") ? T.FloatType : T.HalfFloatType, wide = gl.capabilities.maxTextureSize >= 8192 ? 2048 : 1024;

  // The file.
  const loader = new T.GLTFLoader().register((parser) => { parser.textureLoader = inFile; return { name: "in-file" }; });
  const bytes = await read(said.file), about = new TextDecoder().decode(new Uint8Array(bytes, 20, Math.min(new DataView(bytes).getUint32(12, true), bytes.byteLength - 20)));
  if (/_meshopt_compression"/.test(about)) loader.setMeshoptDecoder(await T.meshopt());
  const file = await new Promise((ok, no) => loader.parse(bytes, "", ok, no)), json = file.parser.json;
  const stage = new T.Scene(), lamps = new T.Group(), model = file.scene, nodes = new Map();
  await Promise.all((json.nodes || []).map(async (n, i) => { const o = await file.parser.getDependency("node", i); if (n.name && !nodes.has(n.name)) nodes.set(n.name, o); }));
  stage.add(lamps, model); model.updateMatrixWorld(true);

  // Every picture the scene's materials name, once each.
  const textures = new Map(), sets = [said.materials, ...looks.map((l) => l.materials), ...variants.map((v) => v.materials)].filter(Boolean), named = new Map();
  for (const c of sets.flatMap((s) => Object.values(s))) for (const k of Object.keys(MAPS)) if (c[k]) named.set(JSON.stringify([k, c[k]]), [k, c[k]]);
  await Promise.all([...named].map(async ([key, [k, x]]) => {
    const o = typeof x === "string" ? { file: x } : x, t = new T.Texture(await bitmap(await read(o.file)));
    Object.assign(t, { flipY: false, channel: o.uv || 0, wrapS: WRAPS[o.wrap || "repeat"], wrapT: WRAPS[o.wrap || "repeat"], colorSpace: k === "colorMap" || k === "emissiveMap" ? T.SRGBColorSpace : T.NoColorSpace, needsUpdate: true });
    t.repeat.set(...(o.repeat || [1, 1])); t.offset.set(...(o.offset || [0, 0])); t.rotation = (o.turn || 0) * RAD;
    textures.set(key, t);
  }));

  // Meshes, with the material each has in the file and in each of the file's variants.
  const meshes = [], names = (json.extensions?.KHR_materials_variants?.variants || []).map((v) => v.name);
  model.traverse((o) => { if (o.isMesh) meshes.push(o); else if (o.isLight) o.visible = false; });
  for (const m of meshes) {
    m.userData.is = [m.material]; m.receiveShadow = true;
    for (const x of m.userData.gltfExtensions?.KHR_materials_variants?.mappings || []) for (const v of x.variants) { m.material = await file.parser.getDependency("material", x.material); file.parser.assignFinalMaterial(m); m.userData.is[v + 1] = m.material; }
  }
  const worn = new Map();
  const wear = (variant, look) => {
    const v = names.indexOf(variant?.variant), over = [said.materials, variant?.materials, look?.materials];
    for (const m of meshes) {
      const base = m.userData.is[v + 1] || m.userData.is[0], changes = over.map((s) => s && Object.hasOwn(s, base.name) && s[base.name]).filter(Boolean), key = `${base.uuid} ${JSON.stringify(changes)}`;
      if (!worn.has(key)) { const x = dressed(base, changes, textures); x.onBeforeCompile = shade; for (const t of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"]) if (x[t]) x[t].anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy()); worn.set(key, x); }
      m.material = worn.get(key);
      m.castShadow = !(m.material.transparent || m.material.transmission > 0);
    }
  };

  // How large it all is, and where the middle is.
  // A figure that's off stage as the scene opens, scaled to nothing, has no size to measure; and one that walks isn't where it began.
  const bounds = new T.Box3(), part = new T.Box3();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) o.frustumCulled = false;
    const own = o.computeBoundingBox ? o : o.geometry; own.computeBoundingBox(); part.copy(own.boundingBox).applyMatrix4(o.matrixWorld);
    if ([...part.min, ...part.max].every(Number.isFinite)) bounds.union(part);
  });
  if (bounds.isEmpty()) bounds.set(v3([-1, -1, -1]), v3([1, 1, 1]));
  const middle = bounds.getCenter(new T.Vector3()), reach = Math.max(bounds.getSize(new T.Vector3()).length() / 2, 1e-4);

  // Lights: the file's and the scene's own, each as one light of three.js that moves about its own size.
  const dome = new T.DirectionalLight(0xffffff, 0), all = [];
  // A sun's shadows cover what the view is about. Stretched over all of a wide scene, their map has no room for a pot on the ground.
  const ground = { at: middle.clone(), half: 0 }, suns = [];
  const fit = () => {
    const near = Math.min(reach, cam.dist * Math.tan((cam.fov / 2) * RAD) * 10), half = near < reach / 2 ? near : reach, at = half < reach ? cam.to : middle;
    if (half === ground.half ? at.distanceTo(ground.at) < half / 5 : half / ground.half > 0.7 && half / ground.half < 1.4 && at.distanceTo(ground.at) < half / 5) return;
    ground.at.copy(at); ground.half = half;
    for (const l of suns) { const c = l.shadow.camera; Object.assign(c, { left: -half, right: half, top: half, bottom: -half, near: 0, far: reach * 6 }); c.updateProjectionMatrix(); l.shadow.bias = (-0.00013 * half) / reach; l.shadow.normalBias = (half * 2.5) / wide; }
  };
  const cast = (l) => { l.castShadow = true; l.shadow.mapSize.set(l.isPointLight ? wide / 2 : wide, l.isPointLight ? wide / 2 : wide); l.shadow.autoUpdate = false; l.shadow.bias = -0.0002; if (l.isDirectionalLight) suns.push(l); else { Object.assign(l.shadow.camera, { near: reach / 200, far: reach * 4 }); l.shadow.normalBias = reach / 500; } };
  const add = (x) => { all.push(x); lamps.add(x.gl); if (x.gl.target) lamps.add(x.gl.target); };
  cast(dome); dome.shadow.radius = 10; lamps.add(dome, dome.target);
  const KINDS = { sun: T.DirectionalLight, point: T.PointLight, spot: T.SpotLight, area: T.SpotLight }, spoken = new Set(list("lights").map((l) => l.node).filter(Boolean));
  const own = []; model.traverse((o) => { if (o.isLight) own.push(o); });
  const holds = (n) => { let r = null; nodes.get(n)?.traverse((o) => { if (!r && o.isLight) r = o; }); return r; }, told = new Map([...spoken].map((n) => [holds(n), list("lights").find((l) => l.node === n)]));
  for (const o of own) { const s = told.get(o) || {}, kind = o.isDirectionalLight ? "sun" : o.isSpotLight ? "spot" : "point"; add({ id: s.id, kind, from: o, soft: s.soft || 0, shadow: s.shadow !== false, strength: s.strength ?? o.intensity, color: s.color ? light(s.color) : o.color.clone(), gl: new KINDS[kind](), reach: s.reach || o.distance || 0, cone: kind === "spot" && (s.cone || [(o.angle * (1 - o.penumbra)) / RAD, o.angle / RAD]) }); }
  for (const s of list("lights")) if (s.kind && KINDS[s.kind]) add({ ...s, soft: s.soft || 0, shadow: s.shadow !== false, color: light(s.color), gl: new KINDS[s.kind](), reach: s.reach || 0 });
  // The strongest few cast shadows: each takes one of the 16 pictures a graphics card lets a material read.
  all.filter((l) => l.shadow).sort((a, b) => (b.kind === "sun") - (a.kind === "sun")).slice(0, SHADOWS).forEach((l) => cast(l.gl));
  const O = new T.Vector3(), D = new T.Vector3(), X = new T.Vector3(), Y = new T.Vector3(), Q = new T.Quaternion(), S = new T.Vector3();
  /** Puts a light at the n-th spot of itself; at the 0th, in its middle. */
  const aim = (l, k, n) => {
    const now = l.now;
    if (l.from) { l.from.updateWorldMatrix(true, false); l.from.matrixWorld.decompose(O, Q, S); D.set(0, 0, -1).applyQuaternion(Q); X.set(1, 0, 0).applyQuaternion(Q); Y.set(0, 1, 0).applyQuaternion(Q); } else {
      O.fromArray(now.at); D.set(0, -1, 0); if (now.to) D.fromArray(now.to).sub(O).normalize();
      X.set(0, 1, 0).cross(D); if (X.lengthSq() < 1e-8) X.set(1, 0, 0); X.normalize(); Y.crossVectors(D, X); if (l.turn) { X.applyAxisAngle(D, l.turn * RAD); Y.applyAxisAngle(D, l.turn * RAD); }
    }
    const p = n ? spread(n, 11 + k * 3) : [0.5, 0.5], [a, b] = n ? disk(p) : [0, 0];
    if (l.kind === "sun") { const r = Math.tan((l.soft / 2) * RAD); D.addScaledVector(X, a * r).addScaledVector(Y, b * r).normalize(); l.gl.position.copy(ground.at).addScaledVector(D, -reach * 3); l.gl.target.position.copy(ground.at); return; }
    if (l.kind === "area") O.addScaledVector(X, (p[0] - 0.5) * l.size[0]).addScaledVector(Y, (p[1] - 0.5) * l.size[1]);
    else if (l.kind === "point" && n) { const z = 1 - 2 * spread(n, 23 + k)[0], r = Math.sqrt(1 - z * z), t = p[1] * 2 * Math.PI; O.add(S.set(r * Math.cos(t), z, r * Math.sin(t)).multiplyScalar(l.soft)); } else O.addScaledVector(X, a * l.soft).addScaledVector(Y, b * l.soft);
    l.gl.position.copy(O); l.gl.target?.position.copy(O).add(D);
  };

  // A look: the scene's own fields, with what the look says differs.
  const pmrem = new T.PMREMGenerator(gl), skies = new Map(), behind = new T.Color();
  let look = null, variant = null, sky = null, now = {}, turnSky = new T.Matrix4();
  const setLook = async (l) => {
    const next = { exposure: 0, tone: "neutral", bloom: 0, fog: "none", ...said, ...l };
    if (!next.environment && !all.some((x) => (l?.lights?.[x.id]?.strength ?? x.strength) > 0)) next.environment = { top: "#ffffff", bottom: "#ffffff" };
    const env = next.environment, key = env && JSON.stringify([env.file, env.top, env.side, env.bottom]);
    if (env && !skies.has(key)) { const s = await surround(env, read); skies.set(key, { ...s, shine: pmrem.fromEquirectangular(s.map).texture }); }
    look = l; now = next; sky = env ? skies.get(key) : null;
    const strength = env?.strength ?? 1, turn = (env?.turn || 0) * RAD, bg = next.background ?? "none", gain = 2 ** next.exposure;
    turnSky.makeRotationY(turn);
    stage.environment = sky?.shine || null; stage.environmentIntensity = strength; stage.environmentRotation.set(0, turn, 0);
    stage.fog = next.fog === "none" ? null : new T.FogExp2(light(next.fog.color).multiplyScalar(1 / gain), next.fog.density);
    stage.background = stage.fog ? stage.fog.color : (bg === "environment" || bg.blur !== undefined) && sky ? sky.map : null;
    stage.backgroundBlurriness = bg.blur || 0; stage.backgroundIntensity = strength; stage.backgroundRotation.set(0, turn, 0);
    show.uniforms.ground.value = /^#/.test(bg) ? 1 : 0; if (/^#/.test(bg)) show.uniforms.behind.value.copy(behind.set(bg).convertLinearToSRGB());
    show.uniforms.bloom.value = next.bloom; show.uniforms.contrast.value = next.contrast ?? 1; show.uniforms.toneMappingExposure.value = gl.toneMappingExposure = gain;
    if (show.defines.TONE !== TONES[next.tone]) { show.defines.TONE = TONES[next.tone] || TONES.neutral; show.defines.AGX = +(next.tone === "agx"); show.needsUpdate = true; }
    for (const x of all) {
      const over = l?.lights?.[x.id] || {}, s = over.strength ?? x.strength;
      x.now = { at: over.at || x.at, to: over.to || x.to }; x.gl.color.copy(over.color ? light(over.color) : x.color); x.gl.intensity = x.kind === "area" ? s * x.size[0] * x.size[1] : s; x.gl.visible = s > 0;
      if (x.gl.isSpotLight || x.gl.isPointLight) x.gl.distance = x.reach;
      if (x.kind === "area") { x.gl.angle = Math.PI / 2; x.gl.shadow.focus = 152 / 180; } else if (x.kind === "spot") { x.gl.angle = clamp(x.cone[1], 0.1, 89) * RAD; x.gl.penumbra = 1 - clamp(x.cone[0] / Math.max(x.cone[1], 0.1), 0, 1); }
    }
    level = levels.get(l?.id) ?? level; wear(variant, look); press("Light", l?.id); fresh();
  };

  // Two sums to add frames up in, and the passes.
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(new T.PlaneGeometry(2, 2)), target = (o) => new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: false, ...o });
  const shot = target({ depthBuffer: true, samples: 4 }), first = target({}), sums = [target({ type: float }), target({ type: float })], mean = target({ minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter, generateMipmaps: true });
  const add2 = pass({ was: null, now: null, keep: 1 }, ADD), blend = pass({ sum: null, first: null, count: 1, take: 0 }, MEAN), small = pass({ light: null }, "varying vec2 vUv; uniform sampler2D light; void main() { gl_FragColor = textureLod( light, vec2( 0.5 ), 20.0 ); }"), show = pass({ light: null, bloom: 0, ground: 0, behind: new T.Color(), size: new T.Vector2(), toneMappingExposure: 1, contrast: 1 }, SHOW, { TONE: TONES.neutral, AGX: 0 });
  const run = (m, to) => { quad.material = m; quad.frustumCulled = false; gl.setRenderTarget(to); gl.render(quad, flat); };

  // The camera: a point in the middle, two angles and a distance. The window has all of a frame of `aspect` in it, `fov` high.
  const cam = { to: middle.clone(), round: 30, up: 15, dist: reach * 3, fov: 40, aspect: 1, focus: 0, aperture: 0 }, lens = new T.PerspectiveCamera(), limit = said.orbit || {};
  const placed = (from, to) => { const d = from.clone().sub(to), dist = d.length(); return { to, dist, up: Math.asin(clamp(d.y / dist, -1, 1)) / RAD, round: Math.atan2(d.x, d.z) / RAD }; };
  const cameraOf = (name) => { let c = null; nodes.get(name)?.traverse((o) => { if (!c && o.isCamera) c = o; }); return c; };
  const viewOf = (v) => {
    if (!v.camera) return { ...placed(v3(v.from), v3(v.to)), fov: v.fov || 40, aspect: 1, focus: v.focus || 0, aperture: v.aperture || 0 };
    const c = cameraOf(v.camera); if (!c) return null;
    c.updateWorldMatrix(true, false);
    const from = new T.Vector3().setFromMatrixPosition(c.matrixWorld), ahead = new T.Vector3(0, 0, -1).transformDirection(c.matrixWorld), far = v.focus || Math.max(middle.clone().sub(from).dot(ahead), reach * 0.1);
    const to = from.clone().addScaledVector(ahead, far);
    if (!c.isPerspectiveCamera) return { ...placed(to.clone().addScaledVector(ahead, -c.top / Math.tan(FLAT * RAD / 2)), to), fov: FLAT, aspect: c.right / c.top, focus: 0, aperture: 0 };
    return { ...placed(from, to), fov: v.fov || c.fov, aspect: v.fov ? 1 : c.aspect, focus: v.focus || 0, aperture: v.aperture || 0 };
  };
  let most = reach * 8;
  const within = () => {
    const [a, b] = limit.round || [-Infinity, Infinity], [c, d] = limit.up || [-89, 89];
    if (limit.round) cam.round = clamp(cam.round > b + 180 ? cam.round - 360 : cam.round < a - 180 ? cam.round + 360 : cam.round, a, b);
    cam.up = clamp(cam.up, Math.max(c, -89), Math.min(d, 89)); cam.dist = clamp(cam.dist, limit.near || reach / 50, limit.far || most);
  };
  let W = 1, H = 1, ratio = 1;
  /** The camera for one frame: a hair to the side within the pixel, and through the n-th spot of the lens. */
  const point = (n) => {
    const c = Math.cos(cam.up * RAD), tan = Math.tan((cam.fov * RAD) / 2);
    lens.position.set(c * Math.sin(cam.round * RAD), Math.sin(cam.up * RAD), c * Math.cos(cam.round * RAD)).multiplyScalar(cam.dist).add(cam.to); lens.up.set(0, 1, 0); lens.lookAt(cam.to);
    lens.aspect = W / H; lens.fov = (2 * Math.atan(tan * Math.max(1, cam.aspect / lens.aspect))) / RAD; lens.near = Math.max(cam.dist / 500, reach / 5000); lens.far = cam.dist + reach * 10; lens.updateProjectionMatrix(); lens.updateMatrixWorld(true);
    if (!n) return;
    const e = lens.projectionMatrix.elements, [jx, jy] = spread(n, 1); e[8] += ((jx - 0.5) * 2) / W; e[9] += ((jy - 0.5) * 2) / H;
    if (cam.aperture && cam.focus) { const [a, b] = disk(spread(n, 2)), sx = (a * cam.aperture) / 2, sy = (b * cam.aperture) / 2; X.setFromMatrixColumn(lens.matrixWorld, 0); Y.setFromMatrixColumn(lens.matrixWorld, 1); lens.position.addScaledVector(X, sx).addScaledVector(Y, sy); lens.updateMatrixWorld(true); e[8] -= (e[0] * sx) / cam.focus; e[9] -= (e[5] * sy) / cam.focus; }
    lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert();
  };

  // Clips: each at a second of its own, so that one can be stopped, turned back or set by a view.
  const mixer = new T.AnimationMixer(model), clips = new Map();
  for (const c of file.animations) if (!clips.has(c.name)) clips.set(c.name, { clip: c, moves: new Set(c.tracks.map((t) => t.name)), action: mixer.clipAction(c), t: 0, go: 0, until: null, on: false });
  // What a clip scales to nothing is off stage, and isn't worth a draw. A view of a camera that a clip moves goes along with it.
  const tracks = new Set(file.animations.flatMap((c) => c.tracks.map((t) => t.name))), keyed = (o, what) => tracks.has(`${o.name}.${what}`) || tracks.has(`${o.uuid}.${what}`), scaled = [];
  model.traverse((o) => { if (keyed(o, "scale")) scaled.push(o); });
  const travels = (v) => { for (let o = v.camera && cameraOf(v.camera); o; o = o.parent) if (keyed(o, "position") || keyed(o, "quaternion")) return true; return false; };
  let along = null;
  // Views of cameras at seconds of one clip are the shots of a film, and playing the clip cuts from one to the next.
  const cut = () => {
    for (const [name, at] of Object.entries(along.at || {})) { const c = clips.get(name); if (!c?.go) continue; const next = views.filter((v) => v.camera && v.at?.[name] <= c.t).reduce((a, v) => (!a || v.at[name] > a.at[name] ? v : a), null); if (next && next.at[name] !== at) { along = next; press("Views", next.id); } }
  };
  // Two clips that move the same thing would draw something between the two, so one goes off as the other comes on.
  const same = (c) => [...clips.values()].filter((o) => o !== c && o.on && [...o.moves].some((m) => c.moves.has(m)));
  const on = (c) => { for (const o of same(c)) { o.action.stop(); Object.assign(o, { t: 0, go: 0, until: null, on: false }); } c.on = true; plays.forEach((_, i) => mark(i)); };
  const pose = () => { for (const c of clips.values()) if (c.on) { if (!c.action.isRunning()) c.action.play(); c.action.paused = false; c.action.time = c.t; c.action.timeScale = 0; } mixer.update(0); for (const o of scaled) o.visible = !!(o.scale.x || o.scale.y || o.scale.z); model.updateMatrixWorld(true); };
  const tick = (dt) => {
    let moved = false;
    plays.forEach((p, i) => {
      const c = clips.get(p.clip); if (!c?.go) return;
      const end = c.clip.duration, was = c.t, loop = c.until === null && (p.loop || "repeat") === "repeat"; c.t += dt * c.go * (p.speed || 1);
      if (loop) c.t %= end || 1; else { const stop = c.until ?? (c.go > 0 ? end : 0); if ((c.go > 0) === (c.t >= stop) || c.t === stop) { c.t = stop; c.go = 0; c.until = null; } }
      moved ||= c.t !== was || c.go !== 0; mark(i);
    });
    return moved;
  };
  const mark = (i) => { const c = clips.get(plays[i].clip), b = box.querySelector(`[data-k=Play] [data-id="${i}"]`); b?.setAttribute("aria-pressed", String(!!c && (plays[i].loop === "back" ? c.go > 0 || (!c.go && c.t > 0) : c.go !== 0))); };
  const play = (i) => {
    const p = plays[i], c = clips.get(p.clip), end = c?.clip.duration; if (!c) return;
    on(c); c.until = null;
    if (p.loop === "back") c.go = c.go > 0 || (!c.go && c.t >= end / 2) ? -1 : 1; else if (c.go) c.go = 0; else { if (p.loop === "once" && c.t >= end) c.t = 0; c.go = 1; }
    if (still && p.loop === "back") { c.t = c.go > 0 ? end : 0; c.go = 0; }
    mark(i); fresh();
  };

  // Drawing.
  // The surroundings light a corner less than an open floor, which a moving view can't work out. Once one has rested, the next
  // moves with as much of their light as the resting one had on the whole, so that it doesn't jump.
  const dot = target({}), levels = new Map(), half = new Uint16Array(4);
  dot.setSize(1, 1);
  const mass = () => { small.uniforms.light.value = mean.texture; run(small, dot); gl.readRenderTargetPixels(dot, 0, 0, 1, 1, half); return half[0] === undefined ? 0 : T.DataUtils.fromHalfFloat(half[0]) * 0.2126 + T.DataUtils.fromHalfFloat(half[1]) * 0.7152 + T.DataUtils.fromHalfFloat(half[2]) * 0.0722; };
  const put = (from) => { blend.uniforms.first.value = from.texture; blend.uniforms.take.value = 0; run(blend, mean); return mass(); };
  const weigh = () => {
    const due = mass(), was = level, turns = [0, 1].map((k) => { level = k; one(0); return put(shot); });
    level = turns[1] - turns[0] > 1e-5 ? clamp((due - turns[0]) / (turns[1] - turns[0]), 0.05, 1) : was; levels.set(look?.id, level); wantShadows = true;
  };
  let level = 0.6, count = 0, moving = true, rested = 0, wantShadows = true, dead = false, raf = 0, seen = true, last = 0, way = null, cost = 8;
  const fresh = () => { moving = true; count = 0; rested = performance.now(); wantShadows = true; if (!raf && !dead && seen) raf = requestAnimationFrame(frame); };
  const one = (n) => {
    if (!n) fit();
    all.forEach((l, k) => { if (l.gl.visible) { aim(l, k, n); if (l.gl.castShadow) { l.gl.shadow.needsUpdate = n > 0 || wantShadows; l.gl.shadow.radius = n ? 1 : l.soft || l.size ? 3 : 1.5; } } });
    around.value = n ? (sky ? BOUNCE : 0) : level; dome.intensity = 0;
    if (n && sky) { sky.pick(n, D, dome.color); D.applyMatrix4(turnSky); dome.position.copy(ground.at).addScaledVector(D, reach * 3); dome.target.position.copy(ground.at); dome.intensity = (now.environment.strength ?? 1) * (1 - BOUNCE); }
    dome.shadow.needsUpdate = n > 0 && !!sky; wantShadows = false;
    point(n); gl.setRenderTarget(shot); gl.clear(); gl.render(stage, lens);
  };
  const paint = () => { gl.setRenderTarget(null); show.uniforms.light.value = mean.texture; show.uniforms.size.value.set(W, H); run(show, null); };
  function frame(t) {
    raf = 0; if (dead) return;
    const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
    if (way) { const k = still ? 1 : Math.min(1, (t - way.t0) / 700), e = k * k * (3 - 2 * k); for (const p of ["round", "up", "dist", "fov", "aspect", "focus", "aperture"]) cam[p] = way.a[p] + (way.b[p] - way.a[p]) * e; cam.to.lerpVectors(way.a.to, way.b.to, e); if (k === 1) way = null; moving = true; rested = t; }
    if (tick(dt)) { pose(); if (along && !way) { cut(); Object.assign(cam, viewOf(along)); } moving = true; rested = t; wantShadows = true; }
    if (moving) {
      count = 0; one(0); add2.uniforms.was.value = sums[0].texture; add2.uniforms.now.value = shot.texture; add2.uniforms.keep.value = 0; run(add2, first);
      blend.uniforms.first.value = first.texture; blend.uniforms.sum.value = sums[0].texture; blend.uniforms.take.value = 0; run(blend, mean); paint(); pinned(); moving = false;
      if (!ready) { ready = true; box.style.backgroundImage = ""; }
    } else if (t - rested > 90) {
      const begun = performance.now();
      do {
        count++; one(count); add2.uniforms.was.value = sums[0].texture; add2.uniforms.now.value = shot.texture; add2.uniforms.keep.value = count > 1 ? 1 : 0; run(add2, sums[1]); sums.reverse();
      } while (count < RESTS && performance.now() - begun < cost);
      const k = clamp((count - 6) / 26, 0, 1);
      blend.uniforms.first.value = first.texture; blend.uniforms.sum.value = sums[0].texture; blend.uniforms.count.value = count; blend.uniforms.take.value = k * k * (3 - 2 * k); run(blend, mean); paint();
      if (count === RESTS) { if (sky && !levels.has(look?.id)) weigh(); hidden(); box.dispatchEvent(new CustomEvent("scene-rest", { bubbles: true })); }
    }
    if ((count < RESTS || moving || way || [...clips.values()].some((c) => c.go)) && seen) raf = requestAnimationFrame(frame);
  }

  // Notes: a number at the spot, dimmed once the view rests with something in front.
  const spots = notes.map((n) => { const p = v3(n.at); return () => (n.on && nodes.get(n.on) ? p.clone().applyMatrix4(nodes.get(n.on).matrixWorld) : p.clone()); }), ray = new T.Raycaster();
  const pinned = () => pins.forEach((b, i) => { const p = spots[i]().project(lens), out = p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1; b.hidden = out; b.classList.remove("back"); b.style.transform = `translate(-50%,-50%) translate(${((p.x + 1) / 2) * box.clientWidth}px,${((1 - p.y) / 2) * box.clientHeight}px)`; });
  const hidden = () => { if (gl.info.render.triangles > 3e6) return; point(0); pins.forEach((b, i) => { if (b.hidden) return; const p = spots[i](), d = p.clone().sub(lens.position), far = d.length(); ray.set(lens.position, d.normalize()); ray.far = far - reach * 0.01; b.classList.toggle("back", ray.intersectObjects(meshes, false).some((h) => h.object.castShadow)); }); };
  const note = (i) => { const open = i >= 0 && pins[i].getAttribute("aria-expanded") !== "true"; pins.forEach((b, k) => b.setAttribute("aria-expanded", String(open && k === i))); card.hidden = !open; if (open) card.innerHTML = `<b>${esc(notes[i].title)}</b>${notes[i].text ? `<p>${esc(notes[i].text)}</p>` : ""}`; };

  // What's pressed, turned and zoomed.
  function press(k, id) { box.querySelectorAll(`[data-k="${k}"] button`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.id === String(id)))); }
  const go = (v, soon) => {
    // A clip goes to the view's second by itself where that's near, and at once where that's half a film away.
    for (const [name, s] of Object.entries(v.at || {})) { const c = clips.get(name), to = Math.min(s, c?.clip.duration ?? 0); if (!c || (c.on && c.t === to && !c.go)) continue; on(c); if (soon || still || Math.abs(to - c.t) > 4 || !plays.some((p) => p.clip === name)) { c.t = to; c.go = 0; c.until = null; pose(); } else { c.until = to; c.go = to > c.t ? 1 : -1; } plays.forEach((_, i) => mark(i)); }
    const b = viewOf(v); if (!b) return;
    along = v.camera && (v.at || travels(v)) ? v : null; most = Math.max(reach * 8, b.dist);
    while (b.round - cam.round > 180) b.round -= 360; while (b.round - cam.round < -180) b.round += 360;
    if (soon || still) { Object.assign(cam, b); way = null; } else way = { t0: performance.now(), a: { ...cam, to: cam.to.clone() }, b };
    if (v.look && v.look !== look?.id) setLook(looks.find((l) => l.id === v.look));
    press("Views", v.id); fresh();
  };
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const k = b.parentElement.dataset.k, id = b.dataset.id, of = (l) => l.find((x) => x.id === id);
    if (k === "Views") go(of(views)); else if (k === "Light") setLook(of(looks)); else if (k === "Versions") { variant = of(variants); wear(variant, look); press(k, id); fresh(); } else if (k === "Play") play(+id); else note(pins.indexOf(b));
  });
  const free = () => { way = along = null; press("Views", null); within(); fresh(); }, held = new Map();
  let wide2 = 0, moved = 0;
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); held.set(e.pointerId, [e.clientX, e.clientY]); wide2 = 0; moved = 0; });
  canvas.addEventListener("pointermove", (e) => {
    const p = held.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1], k = Math.min(box.clientHeight, box.clientWidth / cam.aspect); moved += Math.abs(dx) + Math.abs(dy);
    const slide = (x, y) => { if (said.orbit) return; const s = (2 * cam.dist * Math.tan((cam.fov * RAD) / 2)) / k; X.setFromMatrixColumn(lens.matrixWorld, 0); Y.setFromMatrixColumn(lens.matrixWorld, 1); cam.to.addScaledVector(X, -x * s).addScaledVector(Y, y * s).clamp(bounds.min, bounds.max); };
    held.set(e.pointerId, [e.clientX, e.clientY]);
    if (held.size === 2) { const [a, b] = [...held.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (wide2) cam.dist *= wide2 / Math.max(d, 1); wide2 = d; slide(dx / 2, dy / 2); } else if (e.shiftKey || e.buttons === 2) slide(dx, dy); else { cam.round -= (dx / k) * 160; cam.up += (dy / k) * 160; }
    free();
  });
  for (const t of ["pointerup", "pointercancel"]) canvas.addEventListener(t, (e) => { held.delete(e.pointerId); wide2 = 0; if (t === "pointerup" && moved < 6) note(-1); });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); cam.dist *= Math.exp(clamp(e.deltaY, -80, 80) * (e.ctrlKey ? 0.01 : 0.0022)); free(); }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const k = { ArrowLeft: ["round", -8], ArrowRight: ["round", 8], ArrowUp: ["up", 6], ArrowDown: ["up", -6] }[e.key];
    if (k) cam[k[0]] += k[1]; else if (e.key === "+" || e.key === "=") cam.dist *= 0.9; else if (e.key === "-") cam.dist /= 0.9; else return;
    e.preventDefault(); free();
  });
  const size = () => {
    const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
    ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.2e6 / (w * h))); W = Math.round(w * ratio); H = Math.round(h * ratio);
    gl.setPixelRatio(1); gl.setSize(W, H, false); for (const x of [shot, first, ...sums, mean]) x.setSize(W, H); fresh();
  };
  const sized = new ResizeObserver(size), near = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && (moving || count < RESTS) && !raf && !dead) raf = requestAnimationFrame(frame); });
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; });
  canvas.addEventListener("webglcontextrestored", fresh);

  // As it opens.
  variant = variants[0] || null; press("Versions", variant?.id);
  await setLook(looks[0] || null);
  plays.forEach((p, i) => { const c = clips.get(p.clip); if (p.start && c && !same(c).length) { c.on = true; if (!still) c.go = 1; mark(i); } });
  pose();
  if (at) Object.assign(cam, at, { to: v3(at.to) }); else if (views[0]) go(views[0], true); else { const c = [...nodes].find(([n]) => cameraOf(n)); if (c) Object.assign(cam, viewOf({ camera: c[0] })); within(); }
  size(); sized.observe(box); near.observe(box);
  return {
    camera: () => ({ ...cam, to: cam.to.toArray() }), go: (id) => go(views.find((v) => v.id === id)), light: (id) => setLook(looks.find((l) => l.id === id)), info: () => ({ count, triangles: gl.info.render.triangles, W, H, lights: all.map((l) => l.kind) }),
    destroy() { dead = true; cancelAnimationFrame(raf); sized.disconnect(); near.disconnect(); stage.traverse((o) => { o.geometry?.dispose(); }); for (const m of worn.values()) m.dispose(); for (const s of skies.values()) s.map.dispose(); for (const x of [shot, first, ...sums, mean]) x.dispose(); pmrem.dispose(); gl.dispose(); gl.forceContextLoss(); box.remove(); },
  };
}
