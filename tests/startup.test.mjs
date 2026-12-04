import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseStartupModel, modelPreference } from '../public/model-startup.js';

test('no downloaded model requires model selection', () => {
  assert.equal(chooseStartupModel({}, 'persian-base'), null);
});
test('restores last used model when present', () => {
  assert.equal(chooseStartupModel({ 'persian-base': true, 'turbo-q8': true }, 'turbo-q8'), 'turbo-q8');
});
test('falls back to another installed model if preferred is gone', () => {
  assert.equal(chooseStartupModel({ 'persian-base': true }, 'turbo-q8'), 'persian-base');
});
test('ignores unknown or false model entries', () => {
  assert.equal(chooseStartupModel({ unknown: true, 'turbo-q8': false }, 'unknown'), null);
});

test('device recommendation prefers the Persian Base on mobile and low-memory devices', () => {
  assert.equal(modelPreference({ mobile: true, webgpu: true, memory: 8 })[0], 'persian-base');
  assert.equal(modelPreference({ mobile: false, webgpu: true, memory: 2 })[0], 'persian-base');
  assert.equal(modelPreference({ mobile: false, webgpu: false, memory: 8 })[0], 'persian-base');
});
test('capable desktops prefer a heavier model and can still restore a manual choice', () => {
  const order = modelPreference({ mobile: false, webgpu: true, memory: 8 });
  const installed = { large: true, 'persian-base': true };
  assert.equal(chooseStartupModel(installed, null, order), 'large');
  assert.equal(chooseStartupModel(installed, 'persian-base', order), 'persian-base');
  assert.equal(modelPreference({ mobile: false, webgpu: true })[0], 'turbo-fp16');
});
