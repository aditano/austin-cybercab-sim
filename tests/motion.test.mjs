import test from 'node:test';
import assert from 'node:assert/strict';
import { lightAt, nearestCrossingIndex, signalOffset } from '../src/logic.ts';
import { curbApproach, nearestWalkAnchor } from '../src/motion.ts';

test('the walk search can re-anchor after a distant relocation', () => {
  const routeLength = 1000;
  const sample = (distance) => ({ x: distance, z: 0 });
  const pickup = { x: 118, z: 2 };
  const dropoff = { x: 978, z: 7 };
  const chase = { x: 973, z: 8 };

  assert.equal(nearestWalkAnchor(pickup, routeLength, sample, 118), 118);
  assert.equal(nearestWalkAnchor(dropoff, routeLength, sample, 978), 978);
  assert.equal(nearestWalkAnchor(chase, routeLength, sample), 976);
  assert.equal(nearestWalkAnchor({ x: 992, z: 7 }, routeLength, sample, 978), 992);
});

test('pickup and drop-off curb pulls ramp across their approach windows', () => {
  for (const [stop, leadIn, inset] of [[118, 22, 1.4], [978, 18, 1.6]]) {
    const start = stop - leadIn;
    const end = stop - inset;
    assert.equal(curbApproach(start - 1, stop, leadIn, inset), 0);
    assert.ok(Math.abs(curbApproach((start + end) / 2, stop, leadIn, inset) - 0.5) < 1e-12);
    assert.equal(curbApproach(end, stop, leadIn, inset), 1);
    assert.equal(curbApproach(stop, stop, leadIn, inset), 1);
  }
});

test('pedestrians use the phase of the crossing they are approaching', () => {
  const crossings = [180, 420, 680];
  const time = 10;
  const pedestrianPhase = (distance) => lightAt(time, signalOffset(nearestCrossingIndex(distance, crossings)));
  assert.equal(pedestrianPhase(179), 'green');
  assert.equal(pedestrianPhase(421), 'red');
  assert.equal(pedestrianPhase(682), 'green');
  assert.equal(nearestCrossingIndex(426, crossings), -1);
  assert.equal(nearestCrossingIndex(105, [101, 106]), 1);
});
