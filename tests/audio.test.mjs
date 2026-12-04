import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAudio, resampleAudio, audioToMono, formatTime } from '../public/audio-utils.js';
test('merges consecutive buffers', () => {
  assert.deepEqual([...mergeAudio([new Float32Array([1, 2]), new Float32Array([3])])], [1, 2, 3]);
});
test('resampling respects sample count', () => {
  assert.equal(resampleAudio(new Float32Array(48000), 48000).length, 16000);
});
test('mono averages channels', () => {
  const mono = audioToMono({ numberOfChannels: 2, length: 2, getChannelData: i => new Float32Array(i ? [0, 1] : [1, 0]) });
  assert.deepEqual([...mono], [0.5, 0.5]);
});
test('the complete recording is retained when resampled after stop', () => {
  const frames = [new Float32Array(12000).fill(0.1), new Float32Array(12000).fill(0.2)];
  const samples = resampleAudio(mergeAudio(frames), 16000);
  assert.equal(samples.length, 24000);
  assert.ok(samples.at(-1) > 0.19);
  assert.equal(formatTime(65), '01:05');
});
