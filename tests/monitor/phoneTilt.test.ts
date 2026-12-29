import assert from "node:assert/strict";
import test from "node:test";

import { createTiltTracker } from "../../src/utils/phoneTilt.ts";

test("however the phone is held first is the middle", () => {
  const { pitch, yaw } = createTiltTracker()(50, 12, 0, 0);
  assert.ok(Math.abs(pitch) < 1e-9 && Math.abs(yaw) < 1e-9);
});

test("tilting right and up gives positive yaw and pitch, limited to 1", () => {
  const track = createTiltTracker();
  track(40, 0, 0, 0);
  const small = track(45, 8, 0, 16);
  assert.ok(small.yaw > 0.1 && small.yaw < 1 && small.pitch > 0.1 && small.pitch < 1);
  const large = track(85, 80, 0, 32);
  assert.ok(large.yaw <= 1 && large.pitch <= 1);
});

test("does not jump when an upright phone passes 90 degrees", () => {
  const track = createTiltTracker();
  track(89.5, 0, 0, 0);
  // One degree of movement stays one degree of tilt.
  const { pitch, yaw } = track(90.5, 0, 0, 16);
  assert.ok(Math.abs(pitch) < 0.1 && Math.abs(yaw) < 0.1);
});

test("sideways, the axes follow the screen", () => {
  for (const [angle, direction] of [[90, -1], [270, 1]]) {
    const track = createTiltTracker();
    track(0, angle === 90 ? -45 : 45, angle, 0);
    // The phone's top end is on the left at 90 and on the right at 270. Lowering the right side is positive yaw.
    const { yaw } = track(-10 * direction, angle === 90 ? -45 : 45, angle, 16);
    assert.ok(yaw > 0.1, `angle ${angle}: ${yaw}`);
  }
});

test("a new position becomes the middle after a while", () => {
  const track = createTiltTracker();
  track(40, 0, 0, 0);
  assert.ok(track(50, 0, 0, 16).pitch > 0.4);
  assert.ok(track(50, 0, 0, 20000).pitch < 0.05);
});
