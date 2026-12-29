const FULL_TILT = 0.35; // radians (20 degrees) of phone movement for the full effect
const RECENTER_MS = 4000;

const clamp = (value: number) => Math.min(1, Math.max(-1, value));
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

// Turns phone orientation (degrees, as in DeviceOrientationEvent) into yaw and pitch from -1 to 1. They are measured
// from how the phone is being held: a new position slowly becomes the new middle.
export function createTiltTracker() {
  let middle: { across: number; upright: number } | null = null;
  let last = { across: 0, screenAngle: 0, time: 0, upright: 0 };

  return (beta: number, gamma: number, screenAngle: number, time: number) => {
    const b = (beta * Math.PI) / 180;
    const g = (gamma * Math.PI) / 180;
    const s = (screenAngle * Math.PI) / 180;
    // Which way is up, seen from the phone. Unlike the raw angles, this doesn't jump when the phone is held upright.
    const x = -Math.cos(b) * Math.sin(g);
    const y = Math.sin(b);
    const z = Math.cos(b) * Math.cos(g);
    const across = -(x * Math.cos(s) - y * Math.sin(s));
    const upright = Math.atan2(x * Math.sin(s) + y * Math.cos(s), z);

    if (!middle || last.screenAngle !== screenAngle) {
      middle = { across, upright };
    } else {
      // Towards the previous reading: that is where the phone was until now, however long ago it was reported.
      const follow = 1 - Math.exp(-(time - last.time) / RECENTER_MS);
      middle.across += (last.across - middle.across) * follow;
      middle.upright += wrap(last.upright - middle.upright) * follow;
    }
    last = { across, screenAngle, time, upright };

    return {
      pitch: clamp(wrap(upright - middle.upright) / FULL_TILT),
      yaw: clamp((across - middle.across) / FULL_TILT),
    };
  };
}
