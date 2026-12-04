// ABI: dkaraush/tinyasr at 58acbfdfd73e31523f4d9ec80b9aae3c0e582f49.
const assets = new URL('./models/tinyasr/', import.meta.url);
const decoder = new TextDecoder();
let wasm;
let model;
let loading;

function emit(type, fields = {}) {
  self.postMessage({ type, ...fields });
}

async function fetchAsset(name, { compressed = false, progress = false } = {}) {
  const response = await fetch(new URL(name, assets));
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  if (!compressed) return response.arrayBuffer();
  const total = Number(response.headers.get('content-length'));
  let received = 0;
  const stream = progress ? response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.length;
      emit('download', { received, total });
      controller.enqueue(chunk);
    }
  })) : response.body;
  return new Response(stream.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

function readString(pointer) {
  const memory = new Uint8Array(wasm.memory.buffer);
  const end = memory.indexOf(0, pointer);
  if (!pointer || end < 0) throw new Error('Invalid TinyASR response');
  return decoder.decode(memory.subarray(pointer, end));
}

function withBytes(bytes, use) {
  const pointer = wasm.tinyasr_alloc(bytes.byteLength);
  try {
    new Uint8Array(wasm.memory.buffer, pointer, bytes.byteLength).set(bytes);
    return use(pointer, bytes.byteLength);
  } finally {
    wasm.tinyasr_dealloc(pointer, bytes.byteLength);
  }
}

async function load() {
  const [binary, weights, vad] = await Promise.all([
    fetchAsset('tinyasr.wasm'),
    fetchAsset('en-fa.tzf.gz', { compressed: true, progress: true }),
    fetchAsset('silero_vad.onnx.gz', { compressed: true })
  ]);
  emit('initializing');
  const { instance } = await WebAssembly.instantiate(binary, { env: { now: () => performance.now() / 1000 } });
  wasm = instance.exports;
  const errorSize = 256;
  const errorPointer = wasm.tinyasr_alloc(errorSize);
  try {
    model = withBytes(new Uint8Array(weights), (weightsPointer, weightsLength) =>
      withBytes(new Uint8Array(vad), (vadPointer, vadLength) =>
        wasm.tinyasr_load(weightsPointer, weightsLength, vadPointer, vadLength, errorPointer, errorSize)));
    if (!model) throw new Error(readString(errorPointer));
  } finally {
    wasm.tinyasr_dealloc(errorPointer, errorSize);
  }
}

function transcribe(audio, id) {
  // The upstream file API runs VAD and full-context decoding on a finished recording.
  const language = new TextEncoder().encode('fa\0');
  const file = withBytes(new Uint8Array(audio), pointer =>
    withBytes(language, languagePointer => wasm.tinyasr_file_new(model, pointer, audio.byteLength / 4, languagePointer, 0)));
  if (!file) throw new Error('TinyASR could not open audio');
  let text = '';
  try {
    for (let result; (result = wasm.tinyasr_file_next(file));) {
      for (const word of JSON.parse(readString(result))) {
        if (text && !word.join) text += ' ';
        text += word.text;
      }
      emit('progress', { id, fraction: wasm.tinyasr_file_progress(file) });
    }
    return text;
  } finally {
    wasm.tinyasr_file_free(file);
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      loading ||= load();
      await loading;
      emit('ready');
    } else if (data.type === 'transcribe' && model) {
      emit('result', { id: data.id, text: transcribe(data.audio, data.id) });
    }
  } catch (error) {
    if (data.type === 'load') loading = null;
    emit(data.type === 'load' ? 'error' : 'job-error', { id: data.id, message: error.message });
  }
};
