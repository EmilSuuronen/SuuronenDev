import { Fragment, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { useLocale } from "../i18n/locale";
import { createTiltTracker } from "../utils/phoneTilt";
import type { ControlName, CrtScene } from "./crtScene";

const MAX_YAW = 0.08;
const MAX_PITCH = 0.052;
// Stronger when tilting a phone: on a small screen the same angle barely shows.
const PHONE_MAX_YAW = 0.1;
const PHONE_MAX_PITCH = 0.07;
const DRAG_PX = 140; // drag distance that turns a wheel from one end to the other
const OSD_MS = 1400;
const OSD_STEPS = 16;

type Wheel = "brightness" | "contrast";
const WHEELS: { label: string; name: Wheel }[] = [
  { label: "Brightness", name: "brightness" },
  { label: "Contrast", name: "contrast" },
];

// Displacement map for the curved glass: straight lines bow outwards, corners move in, edge midpoints stay put.
// Red moves sideways, green up and down. Clicks are not moved, so keep the curve to about half a line of text.
function makeCurveMap() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(size, size);

  for (let i = 0; i < size * size; i += 1) {
    const u = ((i % size) + 0.5) / (size / 2) - 1;
    const v = (Math.floor(i / size) + 0.5) / (size / 2) - 1;
    image.data.set([127.5 + 127.5 * u * v * v, 127.5 + 127.5 * v * u * u, 0, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

// Safari, and every browser on iPhones, cuts off part of the page when it is bent, so there it stays flat.
const CAN_BEND = navigator.vendor !== "Apple Computer, Inc.";

// Bending only moves whole pixels, which breaks up letters. Averaging several bends, spread evenly within a pixel in both
// directions, smooths it. High-density screens hide more by themselves and have more to draw, so they get fewer.
const LENS_SAMPLES =
  window.devicePixelRatio < 1.5
    ? [
        [-7, -1],
        [1, 7],
        [-3, -7],
        [5, 1],
        [-5, 5],
        [3, -5],
        [-1, 3],
        [7, -3],
      ]
    : [
        [-6, 2],
        [2, -6],
        [-2, 6],
        [6, -2],
      ];

// Averages the bends in pairs, then the pairs, down to one picture.
function mixPairs(names: string[]): { a: string; b: string; result: string }[] {
  if (names.length < 2) {
    return [];
  }
  const mixes = Array.from({ length: names.length / 2 }, (_, i) => ({
    a: names[i * 2],
    b: names[i * 2 + 1],
    result: `mix${names.length}-${i}`,
  }));
  return [...mixes, ...mixPairs(mixes.map(({ result }) => result))];
}
const LENS_MIXES = mixPairs(LENS_SAMPLES.map((_, index) => `bent${index}`));

type CrtMonitorProps = {
  children: ReactNode;
  onFail: () => void;
  onPowerOn: () => void;
  phoneTilt: boolean;
  scanlines: boolean;
};

// The loader is in index.html, so that it shows before any script has loaded.
function removeLoader() {
  const loader = document.getElementById("crt-loading");
  if (loader) {
    loader.style.pointerEvents = "none";
    loader.animate({ opacity: [1, 0] }, { duration: 300, fill: "forwards" }).onfinish = () => loader.remove();
  }
}

// Shows the page inside a 3D monitor. The page stays real HTML, tilted with CSS to match the
// WebGL camera, and the monitor is drawn over it with a hole where the picture is. The knobs and the power switch are
// invisible HTML controls placed over the 3D ones.
function CrtMonitor({ children, onFail, onPowerOn, phoneTilt, scanlines }: CrtMonitorProps) {
  const { t } = useLocale();
  const stageRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const controlRefs = useRef<Partial<Record<ControlName, HTMLElement | null>>>({});
  const requestDrawRef = useRef<() => void>(() => {});
  const targetRef = useRef({ pitch: 0, yaw: 0 });
  const dragRef = useRef<{ value: number; x: number } | null>(null);
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [settings, setSettings] = useState({ brightness: 0.5, contrast: 0.5, on: true });
  const settingsRef = useRef({ ...settings, scanlines });
  const [osd, setOsd] = useState<Wheel | null>(null);
  const [lens, setLens] = useState({ curve: 0, height: 0, map: "", width: 0 });
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    settingsRef.current = { ...settings, scanlines };
    requestDrawRef.current();
  }, [scanlines, settings]);

  useEffect(() => {
    if (dragging) {
      return;
    }
    const timer = window.setTimeout(() => setOsd(null), OSD_MS);
    return () => window.clearTimeout(timer);
  }, [dragging, osd, settings]);

  useEffect(() => {
    const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    const target = targetRef.current;
    const shown = { glow: 0, pitch: 0, switched: 1, yaw: 0 };
    // One canvas per mount: StrictMode mounts twice, and two renderers can't share a canvas.
    const canvas = document.createElement("canvas");
    canvas.className = "crt-canvas";
    canvas.ariaHidden = "true";
    stageRef.current!.append(canvas);
    let scene: CrtScene | null = null;
    let disposed = false;
    let frame = 0;
    let previous = 0;
    let resizeHandler: (() => void) | null = null;

    // Draws only while something moves.
    const draw = (now: number) => {
      frame = 0;
      if (!scene || !planeRef.current) {
        return;
      }
      const { brightness, contrast, on } = settingsRef.current;
      const goal = { glow: on ? 0.4 + brightness * 1.2 : 0, pitch: target.pitch, switched: on ? 1 : 0, yaw: target.yaw };
      const speed = { glow: 260, pitch: 130, switched: 35, yaw: 130 };
      const elapsed = Math.min(now - previous, 50);
      let moving = false;

      previous = now;
      for (const key of ["glow", "pitch", "switched", "yaw"] as const) {
        const rest = goal[key] - shown[key];
        const settled = reducedMotion || Math.abs(rest) < 0.0002;
        shown[key] = settled ? goal[key] : shown[key] + rest * (1 - Math.exp(-elapsed / speed[key]));
        moving ||= !settled;
      }

      scene.setControls({ brightness, contrast, glow: shown.glow, scanlines: settingsRef.current.scanlines, switched: shown.switched });
      scene.render(shown.yaw, shown.pitch);
      planeRef.current.style.transform = `rotateX(${shown.pitch}rad) rotateY(${-shown.yaw}rad)`;
      if (moving) {
        frame = requestAnimationFrame(draw);
      }
    };
    const requestDraw = () => {
      if (!frame && !disposed) {
        previous = performance.now();
        frame = requestAnimationFrame(draw);
      }
    };
    requestDrawRef.current = requestDraw;

    const handleMove = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && !reducedMotion) {
        // The side nearest the cursor comes towards the viewer.
        target.yaw = (event.clientX / window.innerWidth - 0.5) * 2 * MAX_YAW;
        target.pitch = (event.clientY / window.innerHeight - 0.5) * 2 * MAX_PITCH;
        requestDraw();
      }
    };

    void (async () => {
      try {
        const { createCrtScene, layoutMonitor } = await import("./crtScene");
        if (disposed) {
          return;
        }
        const created = await createCrtScene(canvas);
        if (disposed) {
          created.dispose();
          return;
        }
        scene = created;
        const place = (element: HTMLElement, box: { height: number; left: number; top: number; width: number }) => {
          for (const side of ["height", "left", "top", "width"] as const) {
            element.style[side] = `${box[side]}px`;
          }
        };
        const map = makeCurveMap();
        const resize = () => {
          const { controls, curve, inset, pageRadius, perspective, picture } = layoutMonitor(window.innerWidth, window.innerHeight);
          created.resize(window.innerWidth, window.innerHeight);
          stageRef.current!.style.perspective = `${perspective}px`;
          pictureRef.current!.style.setProperty("--crt-inset", `${inset}px`);
          pictureRef.current!.style.setProperty("--crt-radius", `${pageRadius}px`);
          place(pictureRef.current!, picture);
          setLens({ curve, height: picture.height, map, width: picture.width });
          for (const name of ["brightness", "contrast", "power"] as const) {
            const element = controlRefs.current[name]!;
            place(element, controls[name]);
            element.style.transform = `translateZ(${controls[name].lift}px)`;
          }
          requestDraw();
        };
        resizeHandler = resize;
        window.addEventListener("resize", resize);
        window.addEventListener("pointermove", handleMove);
        resize();
        setStatus("ready");
      } catch (error) {
        console.error("CRT monitor unavailable, showing the plain page", error);
        if (!disposed) {
          removeLoader();
          onFail();
        }
      }
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", handleMove);
      if (resizeHandler) {
        window.removeEventListener("resize", resizeHandler);
      }
      scene?.dispose();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    if (!phoneTilt) {
      return;
    }
    const target = targetRef.current;
    const track = createTiltTracker();
    const aim = (yaw: number, pitch: number) => {
      // A hand is never quite still: skipping tiny changes lets the drawing rest.
      if (Math.abs(yaw - target.yaw) + Math.abs(pitch - target.pitch) > 0.001) {
        Object.assign(target, { pitch, yaw });
        requestDrawRef.current();
      }
    };
    const handleTilt = ({ beta, gamma, timeStamp }: DeviceOrientationEvent) => {
      if (beta !== null && gamma !== null) {
        const { pitch, yaw } = track(beta, gamma, window.screen.orientation?.angle ?? 0, timeStamp);
        aim(yaw * PHONE_MAX_YAW, pitch * PHONE_MAX_PITCH);
      }
    };
    window.addEventListener("deviceorientation", handleTilt);
    return () => {
      window.removeEventListener("deviceorientation", handleTilt);
      aim(0, 0);
    };
  }, [phoneTilt]);

  useEffect(() => {
    if (status === "ready") {
      requestAnimationFrame(removeLoader); // the monitor is drawn underneath by then
    }
  }, [status]);

  const turn = (name: Wheel, value: number) => {
    setSettings((current) => ({ ...current, [name]: Math.min(1, Math.max(0, value)) }));
    setOsd(name);
  };

  const startDrag = (name: Wheel) => (event: ReactPointerEvent<HTMLInputElement>) => {
    // Turned by dragging, like a real wheel, instead of jumping to where it was clicked.
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { value: settings[name], x: event.clientX };
    setDragging(true);
    setOsd(name);
  };

  const togglePower = () => {
    if (!settings.on) {
      onPowerOn();
    }
    setOsd(null);
    setSettings({ ...settings, on: !settings.on });
  };

  const lensScale = Math.max(lens.curve * 2, 1); // 1 until the size is known
  const lensSixteenths = lensScale * window.devicePixelRatio * 16;
  const { brightness, contrast } = settings;
  const adjusted = brightness !== 0.5 || contrast !== 0.5;
  const filter = adjusted ? `brightness(${0.35 + brightness * 1.3}) contrast(${0.5 + contrast})` : undefined;

  return (
    <div ref={stageRef} className="crt-stage">
      <svg aria-hidden="true" height={0} style={{ position: "absolute" }} width={0}>
        <filter
          colorInterpolationFilters="sRGB"
          filterUnits="userSpaceOnUse"
          height={lens.height}
          id="crt-curve"
          width={lens.width}
          x={0}
          y={0}
        >
          <feImage height={lens.height} href={lens.map || undefined} preserveAspectRatio="none" result="map" width={lens.width} x={0} y={0} />
          {LENS_SAMPLES.map(([x, y], index) => (
            <Fragment key={index}>
              <feColorMatrix
                in="map"
                result={`map${index}`}
                type="matrix"
                values={`1 0 0 0 ${x / lensSixteenths} 0 1 0 0 ${y / lensSixteenths} 0 0 1 0 0 0 0 0 1 0`}
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2={`map${index}`}
                result={`bent${index}`}
                scale={lensScale}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </Fragment>
          ))}
          {LENS_MIXES.map(({ a, b, result }) => (
            <feComposite key={result} in={a} in2={b} k2={0.5} k3={0.5} operator="arithmetic" result={result} />
          ))}
        </filter>
      </svg>
      <div ref={planeRef} className="crt-plane">
        <div ref={pictureRef} className="crt-picture">
          <div
            className={`crt-tube ${settings.on ? "" : "crt-tube--off"}`}
            inert={!settings.on}
            style={{ "--crt-filter": filter ?? "brightness(1)", filter } as CSSProperties}
          >
            {/* Mounted once the monitor is there, so the boot animation plays as it switches on. */}
            <div className="crt-lens" style={CAN_BEND ? undefined : { filter: "none" }}>
              <div className="crt-raster">{status === "ready" ? children : null}</div>
            </div>
          </div>
          {osd && settings.on ? (
            <div aria-hidden="true" className="crt-osd">
              <span>{t(osd === "brightness" ? "Brightness" : "Contrast")}</span>
              <span className="crt-osd-bar">
                {Array.from({ length: OSD_STEPS }, (_, step) => (
                  <i key={step} className={step < Math.round(settings[osd] * OSD_STEPS) ? "is-lit" : ""} />
                ))}
              </span>
            </div>
          ) : null}
        </div>
        {WHEELS.map(({ label, name }) => (
          <input
            key={name}
            ref={(element) => {
              controlRefs.current[name] = element;
            }}
            aria-label={t(label)}
            className="crt-control crt-control--wheel"
            max={1}
            min={0}
            onChange={(event) => turn(name, event.currentTarget.valueAsNumber)}
            onLostPointerCapture={() => {
              dragRef.current = null;
              setDragging(false);
            }}
            onPointerDown={startDrag(name)}
            onPointerMove={(event) =>
              dragRef.current && turn(name, dragRef.current.value + (event.clientX - dragRef.current.x) / DRAG_PX)
            }
            onWheel={(event) => turn(name, settings[name] - Math.sign(event.deltaY) * 0.05)}
            step={0.02}
            title={t(label)}
            type="range"
            value={settings[name]}
          />
        ))}
        <button
          ref={(element) => {
            controlRefs.current.power = element;
          }}
          aria-label={t("Monitor power")}
          aria-pressed={settings.on}
          className="crt-control"
          onClick={togglePower}
          title={t(settings.on ? "Turn the monitor off" : "Turn the monitor on")}
          type="button"
        />
      </div>
    </div>
  );
}

export default CrtMonitor;
