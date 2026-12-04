import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('bundles the exact TinyASR weights, VAD and WASM from the pinned upstream commit', async () => {
  const assets = new URL('../public/models/tinyasr/', import.meta.url);
  const hashes = {
    'en-fa.tzf.gz': '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411',
    'silero_vad.onnx.gz': 'cf8770c9376f65ffb8c6667bbca0edb993d9768902b3a0200b1041bcb16adaa4',
    'tinyasr.wasm': '2c9644dbceb1277ccc01d6048120d63ed4a58664c20566be7cae292b7e7b0353'
  };
  for (const [filename, expected] of Object.entries(hashes)) {
    const file = await readFile(new URL(filename, assets));
    assert.equal(createHash('sha256').update(file).digest('hex'), expected, filename);
  }
});
