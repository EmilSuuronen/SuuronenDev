import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

// Units and positions match scripts/build-crt-monitor.py, which models the monitor and bakes its lighting.
const HX = 1.12;
const HY = 0.7;
const BULGE = 0.018;
const RIGID_X = 0.75; // details sit outside these, so only the plain middle stretches
const RIGID_Y = 0.5;
const PICTURE_Z = -0.128;
const CURVE = 0.026; // how far the corners of the picture are pulled in by the curved glass
const CASE = 0.152 + 0.018; // shell beyond the opening: left, right and top
const CHIN = 0.29;
const MARGIN = 0.02;
const CONTROL_Y = -HY - 0.248;
const FACE_LIFT = 0.083; // how far the controls sit in front of the picture
// Parts that turn, and the spot each one turns around.
const MOVING = {
  brightness: { height: 0.075, pivot: [-1, -0.0955], width: 0.13 },
  contrast: { height: 0.075, pivot: [-0.84, -0.0955], width: 0.13 },
  power: { height: 0.085, pivot: [0.99, -0.06], width: 0.16 },
} as const;
const RIB = (2 * Math.PI) / 36;
const WHEEL_TRAVEL = 2.4; // radians from one end to the other
const ROCKER_SWING = 2 * Math.atan(0.16);
const DISTANCE = 5;
const MIN_HX = 0.82;
const MAX_HX = 1.95 * HY;
const MAX_HY = 2.4;
const MIN_TOUCH = 44; // CSS pixels
const INSET = 0.026; // black glass between the tube's edge and the page
const PAGE_RADIUS = 0.085 - INSET; // the opening's radius in build-crt-monitor.py minus the inset, so both curves run parallel
const NEAR_SCALE = DISTANCE / (DISTANCE + PICTURE_Z); // the case is closer than the picture, so it looks bigger

export type ControlName = keyof typeof MOVING;

// Fits the monitor to the window by making it wider, or taller on phones. Lengths in `picture` are CSS pixels.
export function layoutMonitor(width: number, height: number) {
  const tall = (2 * HY + CASE + CHIN) * NEAR_SCALE + 2 * MARGIN;
  const sides = CASE * NEAR_SCALE + MARGIN;
  let scale = height / tall;
  let hx = (width / (2 * scale) - sides) / NEAR_SCALE;

  if (hx < MIN_HX) {
    hx = MIN_HX;
    scale = width / (2 * (hx * NEAR_SCALE + sides));
  }
  hx = Math.min(hx, MAX_HX);
  const hy = Math.min(Math.max(((height / scale - 2 * MARGIN) / NEAR_SCALE - CASE - CHIN) / 2, HY), MAX_HY);

  const centerY = (CASE - CHIN) / 2;
  const control = ({ height: tallness, pivot: [x], width: wideness }: (typeof MOVING)[ControlName]) => {
    const boxHeight = Math.max(tallness * scale, MIN_TOUCH);
    return {
      height: boxHeight,
      left: width / 2 + (x + Math.sign(x) * (hx - HX) - wideness / 2) * scale,
      lift: FACE_LIFT * scale,
      top: height / 2 - (CONTROL_Y - (hy - HY) - centerY) * scale - boxHeight / 2,
      width: wideness * scale,
    };
  };
  return {
    centerY,
    curve: CURVE * scale,
    controls: { brightness: control(MOVING.brightness), contrast: control(MOVING.contrast), power: control(MOVING.power) },
    hx,
    hy,
    inset: (INSET - 0.003) * scale, // reaches just under the drawn edge
    pageRadius: PAGE_RADIUS * scale,
    perspective: DISTANCE * scale,
    picture: {
      height: 2 * hy * scale,
      left: width / 2 - hx * scale,
      top: height / 2 - (hy - centerY) * scale,
      width: 2 * hx * scale,
    },
  };
}

// Same places and colours as the baked lights, so the highlights line up with the shading.
function makeReflections(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  const light = (position: [number, number, number], size: [number, number], color: number, strength: number) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(...size),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side: THREE.DoubleSide }),
    );
    panel.position.set(...position);
    panel.lookAt(0, 0, 0);
    room.add(panel);
  };
  light([-2.6, 3, 2.6], [2.4, 1.6], 0xffeedc, 15);
  light([3.4, 1, 0.5], [0.8, 2.6], 0xb8d4ff, 9);
  light([0.4, -2.2, 3.6], [3, 1.2], 0xdde2ff, 0.9);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(room);
  pmrem.dispose();
  return texture;
}

// Fine moulded-plastic grain.
function makeGrain() {
  const size = 256;
  const heights = Float32Array.from({ length: size * size }, Math.random);
  const at = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  const soft = (x: number, y: number) => (at(x, y) * 2 + at(x + 1, y) + at(x - 1, y) + at(x, y + 1) + at(x, y - 1)) / 6;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = soft(x - 1, y) - soft(x + 1, y);
      const dy = soft(x, y - 1) - soft(x, y + 1);
      data.set([128 + dx * 127, 128 + dy * 127, 255, 255], (y * size + x) * 4);
    }
  }

  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.repeat.set(5, 5);
  texture.channel = 1;
  texture.needsUpdate = true;
  return texture;
}

const glassVertex = /* glsl */ `
  varying vec2 vXY;
  varying vec3 vWorld;
  void main() {
    vXY = position.xy;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Drawn over the page: a black tube edge around the picture, plus the room reflected in the curved glass.
const glassFragment = /* glsl */ `
  uniform vec2 uHalf;
  uniform float uLines; // scanlines per unit, 0 when switched off
  varying vec2 vXY;
  varying vec3 vWorld;

  float panel(vec3 origin, vec3 dir, vec3 center, vec2 size, float soft) {
    vec3 n = normalize(-center);
    vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), n));
    vec3 v = cross(n, u);
    float t = dot(center - origin, n) / dot(dir, n);
    if (t < 0.0) return 0.0;
    vec3 hit = origin + dir * t - center;
    vec2 d = abs(vec2(dot(hit, u), dot(hit, v))) - size * 0.5;
    return smoothstep(soft, -soft, d.x) * smoothstep(soft, -soft, d.y);
  }

  void main() {
    vec2 q = vXY / uHalf;
    // The page's round corners, drawn here because clipping the live page to them is slow.
    vec2 bowed = uHalf - ${INSET} - ${CURVE} * q.yx * q.yx;
    float radius = ${PAGE_RADIUS};
    vec2 d = abs(vXY) - bowed + radius;
    float edge = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - radius;
    float border = smoothstep(-0.002, 0.002, edge);
    float falloff = 0.30 * smoothstep(-0.078, 0.022, edge);

    vec3 normal = normalize(vec3(q.x * 0.30, q.y * 0.24, 1.0));
    vec3 view = normalize(vWorld - cameraPosition);
    vec3 dir = reflect(view, normal);
    float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(-view, normal), 0.0), 5.0);
    vec3 light = vec3(1.0, 0.94, 0.87) * panel(vWorld, dir, vec3(-1.9, 1.75, 2.6), vec2(1.5, 1.15), 0.28) * 1.15;
    light += vec3(0.62, 0.76, 1.0) * panel(vWorld, dir, vec3(3.0, 0.4, 2.0), vec2(0.7, 3.0), 0.5) * 0.9;
    light += vec3(0.5, 0.56, 0.62) * 0.05;

    float noise = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    vec3 reflection = pow(light * fresnel, vec3(1.0 / 2.2)) * 0.42;
    // Same curve as the picture behind. Drawn here because these can be smooth where bent pixels can't.
    float line = 0.5 + 0.5 * cos(6.2831853 * uLines * (vXY.y + ${CURVE} * q.y * q.x * q.x));
    float scan = uLines > 0.0 ? 0.26 * line * line : 0.0;
    float shade = 1.0 - (1.0 - max(border, falloff)) * (1.0 - scan);
    gl_FragColor = vec4(max(reflection + noise / 255.0, 0.0), shade);
  }
`;

export type CrtScene = {
  dispose: () => void;
  render: (yaw: number, pitch: number) => void;
  resize: (width: number, height: number) => void;
  // Wheels go from 0 to 1. `switched` follows the red switch, `glow` is how bright the screen is.
  setControls: (state: { brightness: number; contrast: number; glow: number; scanlines: boolean; switched: number }) => void;
};

export async function createCrtScene(canvas: HTMLCanvasElement): Promise<CrtScene> {
  const textures = new THREE.TextureLoader();
  const loadMap = async (name: string) => {
    const map = await textures.loadAsync(`/crt/${name}.webp`);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = false;
    map.anisotropy = 8;
    return map;
  };

  // Starting WebGL and preparing the reflections can take a second or two, so the files download meanwhile.
  const files = Promise.all([
    new GLTFLoader().loadAsync("/crt/monitor.glb"),
    ...["case", "details"].flatMap((name) => [loadMap(`${name}-room`), loadMap(`${name}-glow`)]),
  ]);
  files.catch(() => {}); // handled below, unless WebGL fails first
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, canvas });

  try {
    const scene = new THREE.Scene();
    scene.environment = makeReflections(renderer);
    const meshes = ["case", "details", "brightness", "contrast", "power"] as const;
    const [model, ...maps] = await files;
    const grain = makeGrain();
    const power = { value: 0 };
    const lamp = { value: 0 };
    const moving = {} as Record<ControlName, THREE.Mesh>;
    const stretched: { base: Float32Array; bowed: boolean; position: THREE.BufferAttribute }[] = [];

    for (const name of meshes) {
      const mesh = model.scene.getObjectByName(name) as THREE.Mesh;
      const [roomMap, glowMap] = name === "case" ? maps : maps.slice(2);
      const material = new THREE.MeshStandardMaterial({
        color: 0x000000, // the baked map already holds the lit colour; only highlights are live
        dithering: true,
        emissive: 0xffffff,
        emissiveMap: roomMap,
        normalMap: grain,
        normalScale: new THREE.Vector2(0.22, 0.22),
        roughness: 0.46,
      });
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uGlowMap = { value: glowMap };
        shader.uniforms.uPower = power;
        // The switch is red translucent plastic with a lamp behind it.
        shader.uniforms.uLamp = name === "power" ? lamp : { value: 0 };
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nuniform sampler2D uGlowMap;\nuniform float uPower;\nuniform float uLamp;")
          .replace(
            "vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;",
            /* glsl */ `
              // Corners the room light can't reach don't get its highlights either.
              totalSpecular *= smoothstep(0.0, 0.10, dot(totalEmissiveRadiance, vec3(0.333)));
              vec3 glow = texture2D(uGlowMap, vEmissiveMapUv).rgb * uPower;
              vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance * (1.0 + uLamp) + glow;
            `,
          );
      };
      mesh.material = material;
      const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      if (name === "case" || name === "details") {
        stretched.push({ base: Float32Array.from(position.array), bowed: name === "case", position });
      } else {
        const [x, z] = MOVING[name].pivot;
        mesh.geometry.translate(-x, -CONTROL_Y, -z);
        moving[name] = mesh;
      }
      mesh.frustumCulled = false;
      scene.add(mesh);
    }

    const uHalf = { value: new THREE.Vector2(HX, HY) };
    const uLines = { value: 0 };
    let linesPerUnit = 0;
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2, 40, 28),
      new THREE.ShaderMaterial({
        blending: THREE.CustomBlending,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrc: THREE.OneFactor,
        depthWrite: false,
        fragmentShader: glassFragment,
        transparent: true,
        uniforms: { uHalf, uLines },
        vertexShader: glassVertex,
      }),
    );
    glass.frustumCulled = false;
    scene.add(glass);

    const led = new THREE.Group();
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.0085), new THREE.MeshBasicMaterial({ color: 0x7dff9a }));
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.17, 0.13),
      new THREE.ShaderMaterial({
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        fragmentShader: `varying vec2 vUv;
          void main() { float d = 1.0 - min(length(vUv - 0.5) * 2.0, 1.0); gl_FragColor = vec4(vec3(0.16, 0.9, 0.36) * d * d * d * 0.5, 0.0); }`,
        transparent: true,
        vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      }),
    );
    lens.position.z = 0.0042;
    halo.position.z = 0.006;
    led.add(lens, halo);
    scene.add(led);

    const camera = new THREE.PerspectiveCamera(30, 1, 1, 12);
    const pivot = new THREE.Vector3();
    await renderer.compileAsync(scene, camera); // the first draw would freeze the page for this

    return {
      dispose: () => {
        scene.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.geometry.dispose();
            object.material.dispose();
          }
        });
        maps.forEach((map) => map.dispose());
        grain.dispose();
        scene.environment?.dispose();
        renderer.dispose();
      },
      render: (yaw, pitch) => {
        camera.rotation.set(pitch, yaw, 0, "YXZ");
        camera.position.set(0, 0, DISTANCE).applyEuler(camera.rotation).add(pivot);
        renderer.render(scene, camera);
      },
      resize: (width, height) => {
        const { centerY, hx, hy, perspective } = layoutMonitor(width, height);
        // One line per 3 pixels, never finer than the screen can show.
        linesPerUnit = perspective / DISTANCE / Math.max(3, 3 / window.devicePixelRatio);
        const grow = hx - HX;
        const growY = hy - HY;

        for (const { base, bowed, position } of stretched) {
          for (let i = 0; i < base.length; i += 3) {
            let x = base[i] + grow * THREE.MathUtils.clamp(base[i] / RIGID_X, -1, 1);
            let y = base[i + 1] + growY * THREE.MathUtils.clamp(base[i + 1] / RIGID_Y, -1, 1);
            if (bowed) {
              // Spread the bow of each edge evenly over its new length.
              const bowX = (base[i] / (HX + 0.1)) ** 2 - (x / (hx + 0.1)) ** 2;
              const bowY = (base[i + 1] / (HY + 0.1)) ** 2 - (y / (hy + 0.1)) ** 2;
              y += Math.abs(base[i + 1]) > 0.6 ? Math.sign(y) * BULGE * bowX : 0;
              x += Math.abs(base[i]) > 1 ? Math.sign(x) * BULGE * bowY : 0;
            }
            position.array[i] = x;
            position.array[i + 1] = y;
          }
          position.needsUpdate = true;
        }

        const surface = glass.geometry.getAttribute("position");
        const uv = glass.geometry.getAttribute("uv");
        for (let i = 0; i < surface.count; i += 1) {
          const u = uv.getX(i) * 2 - 1;
          const v = uv.getY(i) * 2 - 1;
          surface.setXYZ(i, u * (hx + 0.03), v * (hy + 0.03), -0.137 + 0.06 * (1 - u * u) * (1 - v * v));
        }
        surface.needsUpdate = true;
        uHalf.value.set(hx, hy);
        for (const [name, mesh] of Object.entries(moving) as [ControlName, THREE.Mesh][]) {
          const [x, z] = MOVING[name].pivot;
          mesh.position.set(x + Math.sign(x) * grow, CONTROL_Y - growY, z);
        }
        led.position.set(1.05 + grow, -hy - 0.08, 0);

        pivot.set(0, centerY, PICTURE_Z);
        camera.aspect = width / height;
        camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / 2 / perspective));
        camera.updateProjectionMatrix();
        // Extra pixels when the browser is zoomed out; no more than 1.5 on dense screens, where only speed would change.
        renderer.setPixelRatio(THREE.MathUtils.clamp(window.devicePixelRatio, 1, 1.5));
        renderer.setSize(width, height, false);
      },
      setControls: ({ brightness, contrast, glow, scanlines, switched }) => {
        uLines.value = scanlines && switched > 0.5 ? linesPerUnit : 0;
        power.value = glow * 0.2;
        lamp.value = switched * 1.6;
        led.visible = switched > 0.5;
        // Every rib looks the same, so turning by less than one keeps the baked light in place.
        moving.brightness.rotation.y = ((brightness - 0.5) * WHEEL_TRAVEL) % RIB;
        moving.contrast.rotation.y = ((contrast - 0.5) * WHEEL_TRAVEL) % RIB;
        moving.power.rotation.y = (1 - switched) * ROCKER_SWING;
      },
    };
  } catch (error) {
    renderer.dispose();
    throw error;
  }
}
